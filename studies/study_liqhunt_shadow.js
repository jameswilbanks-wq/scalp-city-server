/* Liquidation hunter SHADOW poller (docs/liquidation-hunter-forward-spec.md, FROZEN 2026-12-06, James: "yes, build the real shadow poller").
   SHADOW ONLY: reads public Hyperliquid endpoints, writes kv rows, places NO orders, holds NO key, wallet or account. Display/log only; nothing here is read by tick().
   Fence: two hosts, five read-only info request types, one shared weight limiter (cap 800 of the 1,200/min IP limit). Kill switch: env LIQHUNT_OFF=1.
   Implementation choices the spec leaves open are listed in docs/DECISIONS.md (entry "liquidation hunter shadow poller built"). */
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const SPEC_FILE = path.join(__dirname, '..', 'docs', 'liquidation-hunter-forward-spec.md');
const SPEC_SHA = '5d0173a529e95036a13abaa3b02917d28cc7e45797c2ad7757e72a9c7351c19e'; // SHA-256 of the spec with LF line endings, recorded in DECISIONS at the freeze
/* BTC, ETH, SOL, HYPE + the next four perps by 24h volume, read from metaAndAssetCtxs on the freeze date 2026-12-06 ~22:15 UTC (ZEC $332M, STRK $102M, XRP $49M, XMR $37M). Fixed for the run. */
const COINS = ['BTC', 'ETH', 'SOL', 'HYPE', 'ZEC', 'STRK', 'XRP', 'XMR'], COINS_READ_AT = '2026-12-06T22:15Z';
const HOSTS = { info: 'https://api.hyperliquid.xyz/info', board: 'https://stats-data.hyperliquid.xyz/Mainnet/leaderboard' };
const ALLOWED_TYPES = new Set(['l2Book', 'metaAndAssetCtxs', 'clearinghouseState', 'userFillsByTime', 'candleSnapshot']);
const WT = { l2Book: 2, clearinghouseState: 2, metaAndAssetCtxs: 20, userFillsByTime: 20, candleSnapshot: 20 }; // docs: "all other info requests 20"
const R = { band: 0.005, minCluster: 5e6, burn: 0.8, rate: 0.25, drop: 0.25, near: 0.01, fee: 0.00045, stopAtr: 1, target: 2, exitMin: 60, quiet: 600000, equity: 250, mmr: 0.005 };
const CAP = 800, SCAN_CAP = 400, VAL_CAP = 120, TOP_N = 2000, SAVE_EVERY = 5, FLUSH_EVERY = 10;
const day = ms => new Date(ms).toISOString().slice(0, 10), hour = ms => new Date(ms).toISOString().slice(0, 13);
const r4 = v => Math.round(v * 1e4) / 1e4, r2 = v => Math.round(v * 100) / 100;
const pct = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const bandKey = (side, liq) => (side === 'long' ? 'L' : 'S') + Math.floor(Math.log(liq) / Math.log(1 + R.band));

/* ---- one shared limiter: every request, whatever its class, counts against CAP; scan and validation also have their own sub-caps ---- */
function makeLimiter(now, sleep) {
  const used = []; let pausedUntil = 0;
  const sum = cls => { const t = now(); while (used.length && t - used[0][0] >= 60000) used.shift(); let a = 0; for (const x of used) if (!cls || x[2] === cls) a += x[1]; return a; };
  return { sum, pause(ms) { pausedUntil = Math.max(pausedUntil, now() + ms); },
    async take(w, cls) {
      const lim = cls === 'scan' ? SCAN_CAP : cls === 'val' ? VAL_CAP : CAP;
      for (let i = 0; i < 400; i++) { if (now() >= pausedUntil && sum() + w <= CAP && (!cls || cls === 'poll' || sum(cls) + w <= lim)) { used.push([now(), w, cls || 'poll']); return true; } await sleep(1000); }
      return false; } };
}
function makeClient({ fetchFn, now, lim, st }) {
  return async function hl(body, cls) {
    if (!body || !ALLOWED_TYPES.has(body.type)) throw new Error('liqhunt fence: request type not allowed');
    if (!(await lim.take(WT[body.type], cls))) { st.fails++; return null; }
    const t = now(); let status = 0, out = null;
    try { const r = await fetchFn(HOSTS.info, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) }); status = r.status; if (r.ok) out = await r.json(); }
    catch (e) { const n = (e && e.name) || 'error'; st.errors[n] = (st.errors[n] || 0) + 1; }
    st.calls++; st.lat.push(now() - t); if (st.lat.length > 600) st.lat.splice(0, 300);
    if (out === null) { st.fails++; st.codes[status] = (st.codes[status] || 0) + 1; if (status === 429) { st.r429++; lim.pause(60000); } }
    return out;
  };
}

/* ---- leaderboard: STREAMED (39 MB; the instance is small). Keeps the top n wallets by account value, never the whole file in memory. ---- */
async function topWallets(fetchFn, n) {
  const r = await fetchFn(HOSTS.board, { headers: { 'user-agent': 'scalp-city-shadow' }, signal: AbortSignal.timeout(180000) });
  if (!r.ok || !r.body) throw new Error('leaderboard ' + r.status);
  const dec = new TextDecoder(); let keep = [], depth = 0, inStr = false, esc = false, inObj = false, seenArr = false, cur = '', rows = 0;
  const push = o => { const v = +o.accountValue; if (o && o.ethAddress && v > 0) { keep.push([o.ethAddress, v]); if (keep.length > n * 2) { keep.sort((a, b) => b[1] - a[1]); keep.length = n; } } };
  for await (const chunk of r.body) {
    const s = typeof chunk === 'string' ? chunk : dec.decode(chunk, { stream: true }); let from = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (inStr) { if (esc) esc = false; else if (c === 92) esc = true; else if (c === 34) inStr = false; continue; }
      if (c === 34) inStr = true;
      else if (c === 123 || c === 91) { depth++; if (c === 91 && depth === 2) seenArr = true; else if (c === 123 && depth === 3 && seenArr) { inObj = true; from = i; cur = ''; } }
      else if (c === 125 || c === 93) { if (c === 125 && depth === 3 && inObj) { cur += s.slice(from, i + 1); try { push(JSON.parse(cur)); rows++; } catch (e) { /* skip a bad row */ } inObj = false; cur = ''; } if (c === 93 && depth === 2) seenArr = false; depth--; }
    }
    if (inObj) cur += s.slice(from);
  }
  keep.sort((a, b) => b[1] - a[1]); return { wallets: keep.slice(0, n), rows };
}

/* ---- pure rules ---- */
function parsePos(cs, coins) {
  const o = {};
  for (const ap of (cs && cs.assetPositions) || []) {
    const p = ap && ap.position; if (!p || !coins.includes(p.coin)) continue; const szi = +p.szi; if (!szi) continue;
    o[p.coin] = { szi, liq: p.liquidationPx == null ? null : +p.liquidationPx, entry: +p.entryPx, lev: p.leverage ? +p.leverage.value : null, iso: !!(p.leverage && p.leverage.type === 'isolated') };
  }
  return o;
}
/* inferred liquidation: size fell by >= 25% AND the mark is within 1.0% of the last-known liquidationPx on the adverse side (spec section 9) */
function detectDrops(prev, next, marks) {
  const ev = [];
  for (const coin of Object.keys(prev || {})) {
    const a = prev[coin], b = (next || {})[coin], m = marks[coin] && marks[coin].mark; if (!m || !(a.liq > 0)) continue;
    const left = b && Math.sign(b.szi) === Math.sign(a.szi) ? Math.abs(b.szi) : 0, drop = Math.abs(a.szi) - left;
    if (drop < R.drop * Math.abs(a.szi) - 1e-12) continue;
    const long = a.szi > 0, near = long ? m <= a.liq * (1 + R.near) : m >= a.liq * (1 - R.near);
    if (near) ev.push({ coin, side: long ? 'long' : 'short', sz: drop, usd: drop * m, liq: a.liq, mark: m, band: bandKey(long ? 'long' : 'short', a.liq) });
  }
  return ev;
}
/* clusters: summed tracked notional per direction whose liquidation price falls in one 0.5% band, on the side price can still reach (longs below the mark, shorts above) */
function buildClusters(pos, coin, mark) {
  const bands = new Map();
  for (const addr of Object.keys(pos)) {
    const q = pos[addr].p[coin]; if (!q || !(q.liq > 0)) continue; const long = q.szi > 0; if (long ? q.liq >= mark : q.liq <= mark) continue;
    const side = long ? 'long' : 'short', k = bandKey(side, q.liq), usd = Math.abs(q.szi) * mark, b = bands.get(k) || { side, band: k, usd: 0, pw: 0, n: 0 };
    b.usd += usd; b.pw += usd * q.liq; b.n++; bands.set(k, b);
  }
  return [...bands.values()].map(b => ({ side: b.side, band: b.band, usd: b.usd, px: b.pw / b.usd, n: b.n }));
}
/* resting $ the price must travel through to reach the cluster (20 book levels only: trunc = true means the cluster is deeper than the book shown, so depth is a lower bound and pull a ceiling) */
function depthUsd(book, side, clusterPx) {
  const lv = (book && book[side === 'long' ? 'bids' : 'asks']) || []; let usd = 0, reached = false;
  for (const l of lv) { const px = +l.px; if (side === 'long' ? px < clusterPx : px > clusterPx) { reached = true; break; } usd += px * +l.sz; }
  return { usd, trunc: !reached };
}
const pull = (clusterUsd, dist, depth) => (clusterUsd / 1e6) / (Math.max(dist, 1e-6) * Math.max(depth / 1e6, 0.01));
const gateOk = (burn, rate, peak) => burn >= R.burn && peak > 0 && rate <= R.rate * peak;
const tierOf = (burn, usd) => (burn >= 0.85 ? (usd >= 20e6 ? 1.5 : 1) : 0.5);
function atr5(candles, n = 20) { // simple mean of the last n true ranges of 5-minute candles
  const c = (candles || []).map(x => ({ h: +x.h, l: +x.l, c: +x.c })).filter(x => x.h > 0 && x.l > 0); if (c.length < n + 1) return null;
  const tr = []; for (let i = 1; i < c.length; i++) tr.push(Math.max(c[i].h - c[i].l, Math.abs(c[i].h - c[i - 1].c), Math.abs(c[i].l - c[i - 1].c)));
  const t = tr.slice(-n); return t.reduce((a, b) => a + b, 0) / t.length;
}
function pickReads(list, B, minute) { // largest wallets every minute, the rest in 5 slices (one slice a minute), all within B reads
  const n = list.length; if (n <= B) return { read: list, k1: n, over: false };
  const k1 = Math.max(0, Math.floor((5 * B - n) / 4)), rest = list.slice(k1).filter((_, i) => i % 5 === minute % 5);
  return { read: list.slice(0, k1).concat(rest).slice(0, B), k1, over: k1 <= 0 };
}

/* ---- state ---- */
const fresh = () => ({ state: 'running', tracked: [], pos: {}, lastRead: {}, casc: {}, prevCl: {}, pend: {}, open: [], valQ: [], val: { inferred: 0, confirmed: 0, unconfirmed: 0 }, ev: {}, run: null, cycles: 0, scanAt: 0, lastCycleAt: 0, recallDay: '', marks: {}, books: {} });
const freshStats = () => ({ calls: 0, fails: 0, r429: 0, codes: {}, errors: {}, lat: [] });
const dayStats = () => ({ cycles: 0, missedMin: 0, failedCycles: 0, events: 0, confirmed: 0, unconfirmed: 0, noLiq: {}, covSum: {}, covN: {}, liqChecked: 0, liqBad: 0, cross: 0, tier: null, wallets: 0, fades: 0, skips: 0, pulled: 0 });

async function runPoller(opts = {}) {
  const { fetchFn = fetch, kget, kset, now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)), coins = COINS, maxCycles = Infinity, intervalMs = 60000, specSha = SPEC_SHA, readSpec = () => fs.readFileSync(SPEC_FILE, 'utf8') } = opts;
  if (process.env.LIQHUNT_OFF === '1') return { state: 'off' };
  let sha; try { sha = crypto.createHash('sha256').update(readSpec().replace(/\r\n/g, '\n')).digest('hex'); } catch (e) { sha = 'unreadable'; }
  if (sha !== specSha) { await kset('liqhunt:state', { state: 'refused', why: 'spec hash does not match the frozen spec', got: sha, want: specSha, at: new Date(now()).toISOString() }); return { state: 'refused' }; }
  const saved = await kget('liqhunt:state'); if (saved && saved.state === 'stopped_pilot') return saved;
  const S = Object.assign(fresh(), saved || {}, { state: 'running' }), st = freshStats(), lim = makeLimiter(now, sleep), hl = makeClient({ fetchFn, now, lim, st });
  const C = { S, st, lim, hl, now, sleep, kset, kget, fetchFn, coins, rows: {}, bd: {}, dirty: new Set(), dstats: {}, scanning: false, scanDone: null };
  if (!S.run) { S.run = { startedAt: new Date(now()).toISOString(), specSha, coins, coinsReadAt: COINS_READ_AT }; await kset('liqhunt:run', S.run); }
  for (let i = 0; i < maxCycles; i++) {
    const t0 = now();
    try { await cycle(C); } catch (e) { S.err = String((e && e.message) || e).slice(0, 200); }
    if (S.state === 'stopped_pilot') break;
    await sleep(Math.max(0, intervalMs - (now() - t0)));
  }
  if (C.scanDone) await C.scanDone;
  await save(C, true);
  return S;
}

async function loadDay(C, d) {
  if (!C.rows[d]) { const row = await C.kget('liqhunt:' + d); C.rows[d] = (row && row.rows) || []; C.dstats[d] = (row && row.stats) || dayStats(); }
  return C.rows[d];
}
const ds = (C, t) => C.dstats[day(t)] || (C.dstats[day(t)] = dayStats());
function logRow(C, t, row) { const d = day(t); (C.rows[d] || (C.rows[d] = [])).push(Object.assign({ t: new Date(t).toISOString() }, row)); C.dirty.add('r:' + d); }
async function save(C, force) {
  const { S, kset } = C;
  for (const k of [...C.dirty]) {
    if (k.startsWith('r:')) { const d = k.slice(2); await kset('liqhunt:' + d, { day: d, specSha: S.run.specSha, coins: C.coins, rows: C.rows[d], stats: C.dstats[d] || null, updatedAt: new Date(C.now()).toISOString() }); }
    else if (k.startsWith('b:')) { const h = k.slice(2); await kset('liqboard:' + h, { hour: h, rows: C.bd[h] }); }
    C.dirty.delete(k);
  }
  if (force || S.cycles % SAVE_EVERY === 0) {
    const { marks, books, ...rest } = S; // marks and books are rebuilt every cycle; not saved
    await kset('liqhunt:state', Object.assign({}, rest, { updatedAt: new Date(C.now()).toISOString(), latencyMs: { p50: pct(C.st.lat, 0.5), p95: pct(C.st.lat, 0.95) }, calls: C.st.calls, fails: C.st.fails, r429: C.st.r429, rssMB: Math.round(process.memoryUsage().rss / 1048576) }));
  }
}

function applyRead(C, addr, cs, t) {
  const { S } = C, next = parsePos(cs, C.coins), prev = S.pos[addr] && S.pos[addr].p, d = ds(C, t), evs = prev ? detectDrops(prev, next, S.marks) : [];
  for (const co of Object.keys(next)) { const q = next[co]; // cross-check of the API liquidation price against the isolated-margin formula (cross-margin positions are not comparable and are only counted)
    if (q.liq == null) { d.noLiq[co] = (d.noLiq[co] || 0) + 1; continue; }
    if (!q.iso) { d.cross++; continue; }
    const f = q.szi > 0 ? q.entry * (1 - 1 / q.lev + R.mmr) : q.entry * (1 + 1 / q.lev - R.mmr); d.liqChecked++; if (Math.abs(f - q.liq) / q.liq > 0.02) d.liqBad++; }
  const prevT = S.lastRead[addr]; evs.forEach(e => { e.prevT = prevT; }); S.pos[addr] = { t, p: next }; S.lastRead[addr] = t; return evs;
}
const notional = (S, a) => { const p = S.pos[a] && S.pos[a].p; let v = 0; if (p) for (const c of Object.keys(p)) v += Math.abs(p[c].szi) * ((S.marks[c] && S.marks[c].mark) || 0); return v; };

/* ---- daily scan: top 2,000 wallets by account value -> keep those holding a position in the coins (spec section 9). Runs beside the poll under its own 400/min share. ---- */
async function scan(C) {
  const { S, hl, now } = C; const t0 = now();
  const { wallets, rows } = await topWallets(C.fetchFn, TOP_N); const keep = [];
  for (let i = 0; i < wallets.length; i += 10) {
    const part = wallets.slice(i, i + 10), res = await Promise.all(part.map(w => hl({ type: 'clearinghouseState', user: w[0] }, 'scan')));
    res.forEach((cs, j) => { if (!cs) return; const a = part[j][0], tNow = now(), evs = applyRead(C, a, cs, tNow); handleEvents(C, a, evs, tNow); if (Object.keys(S.pos[a].p).length) keep.push([a, part[j][1]]); else delete S.pos[a]; });
  }
  const set = new Set(keep.map(k => k[0])); for (const a of Object.keys(S.pos)) if (!set.has(a)) { delete S.pos[a]; delete S.lastRead[a]; }
  S.tracked = keep; S.scanAt = now(); const d = ds(C, now()); d.wallets = keep.length; d.scanned = wallets.length; d.scanSecs = Math.round((now() - t0) / 1000); d.lbRows = rows; C.dirty.add('r:' + day(now()));
}

function handleEvents(C, addr, evs, t) {
  const { S } = C; if (!evs.length) return; const d = ds(C, t);
  for (const e of evs) { d.events++; S.val.inferred++; S.ev[addr + '|' + e.coin + '|' + day(t)] = 1; S.valQ.push({ addr, coin: e.coin, t, prevT: e.prevT || t - 120000, usd: e.usd }); if (S.valQ.length > 200) S.valQ.shift();
    (C.evsNow || (C.evsNow = [])).push(e); }
}

/* ---- the cycle: marks and books, wallet reads, inferred liquidations, cascades, clusters, gate, shadow fades, exits, logs ---- */
async function cycle(C) {
  const { S, hl, now, coins } = C, t = now(); await loadDay(C, day(t)); const d = ds(C, t);
  if (S.lastCycleAt && t - S.lastCycleAt > 120000) { d.missedMin += Math.floor((t - S.lastCycleAt) / 60000) - 1; S.open.forEach(s => { s.dataGap = true; }); Object.values(S.pend).forEach(p => { p.dataGap = true; }); }
  const meta = await hl({ type: 'metaAndAssetCtxs' });
  if (!meta || !Array.isArray(meta) || !meta[0] || !meta[1]) { d.failedCycles++; S.lastFail = t; C.dirty.add('r:' + day(t)); S.cycles++; await save(C); return; }
  S.lastCycleAt = t; S.cycles++; d.cycles++;
  const marks = {}; meta[0].universe.forEach((u, i) => { if (coins.includes(u.name)) { const c = meta[1][i]; marks[u.name] = { mark: +c.markPx, oiUsd: +c.openInterest * +c.markPx, fund: +c.funding || 0 }; } }); S.marks = marks;
  const books = {}; await Promise.all(coins.map(async co => { const b = await hl({ type: 'l2Book', coin: co }); if (b && b.levels && b.levels.length === 2) books[co] = { bids: b.levels[0], asks: b.levels[1] }; })); S.books = books;
  /* wallet reads, tiered under the poll share of the cap */
  const B = Math.floor((CAP - 36 - VAL_CAP - (C.scanning ? SCAN_CAP : 0)) / 2), order = S.tracked.slice().sort((a, b) => notional(S, b[0]) - notional(S, a[0])), pk = pickReads(order, B, Math.floor(t / 60000));
  d.tier = { n: order.length, B, k1: pk.k1, over: pk.over };
  for (let i = 0; i < pk.read.length; i += 10) { const part = pk.read.slice(i, i + 10), res = await Promise.all(part.map(w => hl({ type: 'clearinghouseState', user: w[0] }))); res.forEach((cs, j) => { if (cs) { const evs = applyRead(C, part[j][0], cs, t); handleEvents(C, part[j][0], evs, t); } }); }
  /* clusters, coverage, pull, cascades, gate */
  const board = {}, cl = {};
  for (const co of coins) {
    const m = marks[co], bk = books[co]; if (!m || !(m.mark > 0)) continue;
    let tr = 0; for (const a of S.tracked) { const q = S.pos[a[0]] && S.pos[a[0]].p[co]; if (q) tr += Math.abs(q.szi) * m.mark; }
    const cov = m.oiUsd > 0 ? tr / m.oiUsd : null; if (cov != null) { d.covSum[co] = (d.covSum[co] || 0) + cov; d.covN[co] = (d.covN[co] || 0) + 1; }
    const cs = buildClusters(S.pos, co, m.mark).filter(c => c.usd >= R.minCluster).map(c => { const dist = Math.abs(m.mark - c.px) / m.mark * 100, dp = depthUsd(bk, c.side, c.px); return Object.assign(c, { dist, depth: dp.usd, trunc: dp.trunc, pull: pull(c.usd, dist, dp.usd) }); });
    cl[co] = cs; const top = side => cs.filter(c => c.side === side).sort((a, b) => b.pull - a.pull)[0];
    board[co] = { cov, L: top('long'), S: top('short') };
  }
  const evAll = (C.evsNow || []).splice(0);
  /* cascades: a cascade starts at the first inferred liquidation after 10 quiet minutes on that coin and side and ends after 10 quiet minutes */
  for (const co of coins) for (const side of ['long', 'short']) {
    const key = co + '|' + side, evs = evAll.filter(e => e.coin === co && e.side === side); let cs = S.casc[key];
    if (evs.length) {
      if (!cs || t - cs.last > R.quiet) cs = S.casc[key] = { start: t, last: t, peak: 0, rate: 0, bands: {} };
      cs.last = t; cs.rate = evs.reduce((a, e) => a + e.usd, 0); cs.peak = Math.max(cs.peak, cs.rate);
      for (const e of evs) { const b = cs.bands[e.band] || (cs.bands[e.band] = { liq: 0, base: ((S.prevCl[co] || []).find(c => c.band === e.band) || {}).usd || 0, px: e.liq }); b.liq += e.usd; }
    } else if (cs) { if (t - cs.last > R.quiet) delete S.casc[key]; else cs.rate = 0; }
  }
  /* pending fades from the previous cycle: still passing -> shadow entry at THIS cycle's book; failed again -> pulled */
  for (const co of Object.keys(S.pend)) {
    const p = S.pend[co]; if (p.t >= t) continue; delete S.pend[co]; const cs = S.casc[p.key], b = cs && cs.bands[p.band], bk = books[co];
    const burn = b && b.base > 0 ? b.liq / b.base : 0;
    if (!cs || !gateOk(burn, cs.rate, cs.peak) || !bk || !bk.bids.length || !bk.asks.length) { d.pulled++; logRow(C, t, { type: 'pulled', coin: co, key: p.key, band: p.band, burn: r4(burn), rate: cs ? r2(cs.rate) : null, peak: cs ? r2(cs.peak) : null, dataGap: !!p.dataGap }); continue; }
    const cd = await hl({ type: 'candleSnapshot', req: { coin: co, interval: '5m', startTime: t - 26 * 300000, endTime: t } }, 'val'), a = atr5(cd);
    if (!a) { d.skips++; logRow(C, t, { type: 'skip', coin: co, reason: 'no 5-minute ATR', key: p.key, band: p.band }); continue; }
    if (cs.bands[p.band]) cs.bands[p.band].done = true;
    const dir = p.side === 'long' ? 1 : -1, entry = dir === 1 ? +bk.asks[0].px : +bk.bids[0].px, risk = R.stopAtr * a;
    const sig = { id: co + '|' + t, coin: co, dir, entryT: t, entry, risk, stop: entry - dir * risk, target: entry + dir * R.target * risk, atr5: r4(a), dataGap: !!p.dataGap };
    S.open.push(sig); d.fades++;
    logRow(C, t, { type: 'fade', id: sig.id, coin: co, side: dir === 1 ? 'long' : 'short', mark: marks[co].mark, cluster: { px: r4(p.cl.px), side: p.cl.side, usd: Math.round(p.cl.usd), band: p.band, n: p.cl.n }, distPct: r4(p.cl.dist), depthUsd: Math.round(p.cl.depth), depthTrunc: p.cl.trunc, pull: r4(p.cl.pull), burn: r4(burn), rate: r2(cs.rate), peak: r2(cs.peak), tier: tierOf(burn, p.cl.usd), scenarioUsd: r2(R.equity * 0.02 * tierOf(burn, p.cl.usd)), entryBid: +bk.bids[0].px, entryAsk: +bk.asks[0].px, entry, stop: r4(sig.stop), target: r4(sig.target), atr5: sig.atr5, coverage: board[co] ? board[co].cov : null, dataGap: sig.dataGap });
  }
  /* new would-be signals (gate passes now) */
  for (const co of coins) for (const side of ['long', 'short']) {
    const key = co + '|' + side, cs = S.casc[key]; if (!cs || S.pend[co] || S.open.some(s => s.coin === co)) continue;
    for (const band of Object.keys(cs.bands)) { const b = cs.bands[band]; if (b.done || b.base < R.minCluster) continue; const burn = b.liq / b.base, c = (S.prevCl[co] || []).find(x => x.band === band) || { px: b.px, usd: b.base, side, n: 0, dist: 0, depth: 0, trunc: true, pull: 0 };
      if (gateOk(burn, cs.rate, cs.peak)) { S.pend[co] = { t, key, band, side, cl: c, dataGap: false }; break; }
      if (burn >= R.burn && !b.skipLogged) { b.skipLogged = true; d.skips++; logRow(C, t, { type: 'skip', coin: co, reason: 'rate running', key, band, burn: r4(burn), rate: r2(cs.rate), peak: r2(cs.peak) }); } }
  }
  /* exits from the 1-minute book path (a stop or target touched inside a minute is not seen: stated limitation) */
  S.open = S.open.filter(s => {
    const bk = books[s.coin]; if (!bk || !bk.bids.length || !bk.asks.length) return true;
    const px = s.dir === 1 ? +bk.bids[0].px : +bk.asks[0].px, held = (t - s.entryT) / 60000;
    const hitStop = s.dir === 1 ? px <= s.stop : px >= s.stop, hitTgt = s.dir === 1 ? px >= s.target : px <= s.target, reason = hitStop ? 'stop' : hitTgt ? 'target' : held >= R.exitMin ? 'time' : null; if (!reason) return true;
    const fund = (marks[s.coin] ? marks[s.coin].fund : 0) * s.dir * s.entry * (held / 60), gross = s.dir * (px - s.entry), feeP = R.fee * (s.entry + px), net = gross - feeP - fund;
    logRow(C, t, { type: 'exit', id: s.id, coin: s.coin, reason, exitBid: +bk.bids[0].px, exitAsk: +bk.asks[0].px, exit: px, heldMin: r2(held), rGross: r4(gross / s.risk), rNet: r4(net / s.risk), feeUsdPer100: r4(feeP / s.entry * 100), fundingUsdPer100: r4(fund / s.entry * 100), netUsdPer100: r4(net / s.entry * 100), dataGap: !!s.dataGap }); return false; });
  /* validation: every inferred event is checked against the wallet's own fills (the fill carries a `liquidation` marker); a bounded number a cycle under the validation share */
  for (let n = 0; n < 6 && S.valQ.length; n++) {
    const q = S.valQ.shift(), f = await hl({ type: 'userFillsByTime', user: q.addr, startTime: q.prevT - 120000, endTime: t + 60000 }, 'val'); if (!f) { S.valQ.push(q); break; }
    const ok = (Array.isArray(f) ? f : []).some(x => x && x.liquidation && x.coin === q.coin); if (ok) { S.val.confirmed++; d.confirmed++; } else { S.val.unconfirmed++; d.unconfirmed++; }
  }
  S.prevCl = cl;
  /* board row per coin each minute (raw book path for the control and the cluster board) */
  const h = hour(t); (C.bd[h] || (C.bd[h] = [])); for (const co of coins) { const m = marks[co], bk = books[co]; if (!m) continue; const L = board[co] && board[co].L, Sx = board[co] && board[co].S, c = x => x ? [r4(x.px), Math.round(x.usd), r4(x.dist), r4(x.pull)] : null;
    C.bd[h].push({ t: Math.floor(t / 1000), c: co, m: m.mark, b: bk && bk.bids[0] ? +bk.bids[0].px : null, a: bk && bk.asks[0] ? +bk.asks[0].px : null, cov: board[co] && board[co].cov != null ? r4(board[co].cov) : null, f: m.fund, L: c(L), S: c(Sx) }); }
  C.dirty.add('b:' + h);
  /* daily jobs: scan at start and at 00:05 UTC; recall sample at 00:10 UTC for the day just ended; pilot gate at day 14 */
  const utcMin = new Date(t).getUTCHours() * 60 + new Date(t).getUTCMinutes();
  if (!C.scanning && (!S.scanAt || (day(t) !== day(S.scanAt) && utcMin >= 5))) { C.scanning = true; C.scanDone = scan(C).catch(e => { S.err = 'scan: ' + String((e && e.message) || e).slice(0, 150); }).finally(() => { C.scanning = false; }); }
  if (S.recallDay !== day(t) && utcMin >= 10 && S.tracked.length) { S.recallDay = day(t); await recall(C, t); await pilot(C, t); }
  if (S.cycles % FLUSH_EVERY === 0) C.dirty.add('r:' + day(t));
  await save(C);
}

async function recall(C, t) { // 20 random tracked wallets with no inferred event yesterday: any liquidation fill in the day that was not inferred is a miss
  const { S, hl } = C, y = day(t - 86400000), pool = S.tracked.filter(w => !Object.keys(S.ev).some(k => k.startsWith(w[0] + '|') && k.endsWith('|' + y))), samp = [];
  const a = pool.slice(); while (samp.length < 20 && a.length) samp.push(a.splice(Math.floor(Math.random() * a.length), 1)[0]);
  let misses = 0, got = 0; for (const w of samp) { const f = await hl({ type: 'userFillsByTime', user: w[0], startTime: t - 86400000, endTime: t }, 'val'); if (!f) continue; got++; misses += (Array.isArray(f) ? f : []).filter(x => x && x.liquidation && C.coins.includes(x.coin)).length; }
  if (!C.rows[y]) await loadDay(C, y);
  const dy = C.dstats[y]; dy.recall = { sampled: got, poolSize: pool.length, misses, scaledMisses: got ? r2(misses * pool.length / got) : null, confirmedEvents: dy.confirmed }; C.dirty.add('r:' + y);
  if (got) { const rt = S.recallTot || (S.recallTot = { conf: 0, miss: 0 }); rt.conf += dy.confirmed || 0; rt.miss += dy.recall.scaledMisses; }
}
async function pilot(C, t) { // 14-day pilot gate (spec section 9); a failed pilot stops the study and nothing is called a pass
  const { S } = C, days = (t - Date.parse(S.run.startedAt)) / 86400000; if (days < 14 || S.run.pilot) return;
  const v = S.val, prec = v.inferred ? v.confirmed / v.inferred : null; const rt = S.recallTot || { conf: 0, miss: 0 }, conf = rt.conf, miss = rt.miss;
  const rec = conf + miss > 0 ? conf / (conf + miss) : null, pass = v.inferred >= 20 && prec != null && prec >= 0.8 && rec != null && rec >= 0.5;
  S.run.pilot = { at: new Date(t).toISOString(), inferred: v.inferred, precision: prec, recall: rec, pass };
  await C.kset('liqhunt:run', S.run); if (!pass) { S.state = 'stopped_pilot'; S.why = 'pilot gate failed: burn cannot be tracked credibly from public data'; }
}
module.exports = { runPoller, topWallets, parsePos, detectDrops, buildClusters, depthUsd, pull, gateOk, tierOf, atr5, pickReads, makeLimiter, bandKey, ALLOWED_TYPES, HOSTS, COINS, SPEC_SHA, R, WT, CAP };
