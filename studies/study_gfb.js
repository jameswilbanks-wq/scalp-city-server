/* GFB Stage 0 (spec docs/gfb-gamma-fly-spec.md; James 2026-12-03: "yes, use the modeled spread and build it"). 1:30pm ET 0DTE iron butterfly on SPY and QQQ. Variants A and B only, plus the random-center control.
   RESEARCH ONLY: reads Alpaca market data into a local cache (gfb_data/), writes nothing to Supabase, no orders, no server.js launcher, not deployed. Run locally: node studies/study_gfb.js fetch SYM [FROM TO] | run
   RULES FROZEN 2026-12-03 BEFORE ANY DATA WAS FETCHED OR RUN (nothing below is tuned to the reel's 64-68% win rate):
   - Window 2024-03-01 to 2026-12-02 (today excluded). Dev = before 2026-01-01, lock = 2026-01-01 on (reported once). Spot = IEX 1-minute underlying. 13:30 ET decision.
   - Look-ahead: the 13:30 decision (and each exit minute) may use only bars that START at least one minute before it (13:29 or earlier). A bar starting exactly at the decision minute is never used.
   - Variant A: center = the listed strike nearest spot (tie to the lower). Variant B: center = the nearest multiple of 5 (tie to the lower), same for QQQ; the max-open-interest form is deferred (OI dated the expiry day would be look-ahead).
   - Wings: SPY 1, 2, 3 dollars. QQQ: 0.135%, 0.27%, 0.405% of spot, rounded to a whole dollar, minimum 1 (listed strikes are $1 apart). Legs: short call and short put at the center, long call at center+W, long put at center-W.
   - Exits: (1530) time exit 15:30 ET; (1545) time exit 15:45 ET; (T50) first minute the cost to close is at most 50% of the entry credit, else 15:45 (checked every minute from 13:31).
   - FILLS = MODELED SPREAD, NOT OBSERVED BID/ASK (Alpaca has no historical option quotes): each leg trades at the last bar close (start within 5 minutes before the decision) plus/minus h: buy at close+h, sell at close-h, on all four legs at entry and at exit. h = $0.01 base, $0.03 stress. Credit = short call + short put - long call - long put - 4h. Cost to close = clamp(same raw value, 0, W) + 4h.
     Commission: $0 base (paper); stress row $0.65 per contract per fill, 8 fills = $5.20 per fly. Hold-to-close (settle at the underlying close, no exit cost) is a labelled reference only.
   - Skips counted by reason, never hidden: early close, no spot, no option bars, no strike, stale entry (any leg without a trade in the 5 minutes before the decision), credit out of range (net credit not in (0, W)). Missing exit price: counted as noexit, excluded from the stats, and its max loss reported.
   - Control: 200 draws, seed 20261201; per draw the center is spot x (1 + u x 0.5%), u uniform in [-1, 1], snapped to a listed strike; same wings, time, exits and fills. The random generator is consumed once per day per draw whether or not the day is tradable.
   - Variants counted: 2 centers x 3 wings x 3 exits = 18 per symbol (+ control, + the reference), at 2 spread sizes. Every cell is printed, not the best.
   - Regime (defined in advance): trend day if |spot at 13:29 / open - 1| >= 0.5%, else range. FOMC/CPI dates are NOT used (not typed from memory): event-day check not done.
   - Pass rule (pre-registered in the spec): n >= 100 per bucket or "Inconclusive"; avg net > 0 in dev AND lock at h = $0.01; positive after drop-best-5; above the 95th percentile of the control; worst day not worse than -$150 (planned live cap; the paper daily limit is currently OFF); positive on SPY AND QQQ. Labels: Rejected / Promising / Inconclusive.
   Day object: { sym, day, split:'T'|'L', open, spot, close, strikes:[ints with both C and P], opt:{ 'C740': [[startMin, close], ...] }, early }. Minutes are ET minutes since midnight (13:30 = 810). */
'use strict';
const fs = require('fs'), path = require('path');
const DEC = 810, STALE = 5, FROM = '2024-03-01', TO = '2026-12-02', SPLIT_END = '2026-01-01', TREND = 0.005;
const EXIT_MIN = { '1530': 930, '1545': 945, T50: 945 }, WINGS = [1, 2, 3], QPCT = [0.00135, 0.0027, 0.00405], H = [0.01, 0.03], FEE_STRESS = 0.65 * 8;
const DRAWS = 200, SEED = 20261201, BOOT = 2000, BSEED = 20261202, MAXLOSS_FLAG = 150;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v)), r2 = x => (x === null || x === undefined || !isFinite(x) ? null : Math.round(x * 100) / 100), sum = a => a.reduce((s, v) => s + v, 0);
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/** What we owe to close a credit fly at underlying price u (center C, width W): 0 at the center, |u-C| inside the wings, W beyond. */
const flyOwed = (u, C, W) => Math.min(Math.abs(u - C), W);
/** Last close of a bar that STARTED before `dec` (at most dec-1) and no more than `stale` minutes earlier. arr = [[startMin, close], ...] sorted by start. */
function pxAt(arr, dec, stale) {
  if (!arr || !arr.length) return null; stale = stale === undefined ? STALE : stale; let lo = 0, hi = arr.length - 1, a = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (arr[mid][0] < dec) { a = mid; lo = mid + 1; } else hi = mid - 1; }
  return a >= 0 && dec - arr[a][0] <= stale ? arr[a][1] : null;
}
/** Nearest value in the list to x; a tie goes to the lower (list is sorted ascending). */
function snap(x, list) { let best = null; for (const s of list) { if (best === null || Math.abs(s - x) < Math.abs(best - x) - 1e-12) best = s; } return best; }
function centerOf(variant, day) {
  if (variant === 'A') return snap(day.spot, day.strikes);
  if (variant === 'B') { const lo = Math.floor(day.spot / 5) * 5, hi = lo + 5, c = day.spot - lo <= hi - day.spot ? lo : hi; return day.strikes.includes(c) ? c : null; }
  throw new Error('unknown variant ' + variant);
}
const wingFor = (sym, w, spot) => (sym === 'QQQ' ? Math.max(1, Math.round(QPCT[w - 1] * spot)) : w);
const bucketOk = n => n >= 100;
/** One fly. Returns { ok, credit, cost, net, reason, exitMin, clamped } | { skip } | { noexit, maxLoss, credit }. fee = dollars per fly (0 base). */
function tradeFly(day, C, W, ex, h, fee) {
  const k = { sc: 'C' + C, sp: 'P' + C, lc: 'C' + (C + W), lp: 'P' + (C - W) };
  if (!day.opt[k.sc] || !day.opt[k.sp] || !day.opt[k.lc] || !day.opt[k.lp]) return { skip: 'no strike' };
  const rawAt = m => { const a = pxAt(day.opt[k.sc], m), b = pxAt(day.opt[k.sp], m), c = pxAt(day.opt[k.lc], m), d = pxAt(day.opt[k.lp], m); return a === null || b === null || c === null || d === null ? null : a + b - c - d; };
  const raw0 = rawAt(DEC); if (raw0 === null) return { skip: 'stale entry' };
  const credit = raw0 - 4 * h; if (!(credit > 0 && credit < W)) return { skip: 'credit out of range' };
  const finish = (m, reason) => { const raw = rawAt(m); if (raw === null) return null; const v = clamp(raw, 0, W), cost = v + 4 * h; return { ok: true, credit, cost, net: (credit - cost) * 100 - fee, reason, exitMin: m, clamped: raw < 0 || raw > W }; };
  if (ex === 'T50') {
    for (let m = DEC + 1; m < EXIT_MIN.T50; m++) { const raw = rawAt(m); if (raw === null) continue; const cost = clamp(raw, 0, W) + 4 * h; if (cost <= 0.5 * credit) return { ok: true, credit, cost, net: (credit - cost) * 100 - fee, reason: 'target', exitMin: m, clamped: raw < 0 || raw > W }; }
    return finish(EXIT_MIN.T50, 'time') || { noexit: true, credit, maxLoss: (credit - W - 4 * h) * 100 - fee };
  }
  return finish(typeof ex === 'number' ? ex : EXIT_MIN[ex], 'time') || { noexit: true, credit, maxLoss: (credit - W - 4 * h) * 100 - fee }; // a number = an exit minute (ET minutes since midnight), added 2026-12-03 for study_gfb_exit.js; the named exits behave exactly as before
}
/** Reference only: settle at the underlying close, no exit cost. */
const holdRef = (day, C, W, h, fee) => { const r = tradeFly(day, C, W, '1545', h, fee); return r.ok || r.noexit ? (r.credit - flyOwed(day.close, C, W)) * 100 - fee : null; };
function stats(nets) {
  const n = nets.length; if (!n) return { n: 0 };
  const wins = nets.filter(x => x > 0), loss = nets.filter(x => x < 0), gw = sum(wins), gl = -sum(loss); let streak = 0, cur = 0;
  nets.forEach(x => { if (x < 0) { cur++; streak = Math.max(streak, cur); } else cur = 0; });
  const desc = nets.slice().sort((a, b) => b - a), rest = desc.slice(5);
  return { n, wins: wins.length, win: wins.length / n, avg: sum(nets) / n, pf: gl > 0 ? gw / gl : null, avgWin: wins.length ? gw / wins.length : null, avgLoss: loss.length ? -gl / loss.length : null, worst: Math.min(...nets), streak, dropBest5: rest.length ? sum(rest) / rest.length : null };
}
function bootCI(nets, seed) { if (nets.length < 2) return null; const r = rng(seed), means = []; for (let b = 0; b < BOOT; b++) { let s = 0; for (let i = 0; i < nets.length; i++) s += nets[(r() * nets.length) | 0]; means.push(s / nets.length); } means.sort((a, b) => a - b); return [means[Math.floor(0.05 * (BOOT - 1))], means[Math.floor(0.95 * (BOOT - 1))]]; }
/** Control: per draw, the mean net over tradable days with a random center near spot. days must all share one symbol. Returns an array of `draws` means (null when a draw priced nothing). */
function control(days, wl, ex, h, fee, draws, seed) {
  const r = rng(seed), out = [];
  for (let d = 0; d < draws; d++) {
    const nets = [];
    days.forEach(day => { const u = r(); if (!day.strikes.length || day.early) return; const C = snap(day.spot * (1 + (2 * u - 1) * 0.005), day.strikes), res = tradeFly(day, C, wingFor(day.sym, wl, day.spot), ex, h, fee); if (res.ok) nets.push(res.net); });
    out.push(nets.length ? sum(nets) / nets.length : null);
  }
  return out;
}
const pctile = (draws, x) => { const v = draws.filter(y => y !== null); if (!v.length || x === null) return null; return 100 * (v.filter(y => y < x).length + 0.5 * v.filter(y => y === x).length) / v.length; };

// ---------------- data: fetch (local cache) ----------------
const DIR = process.env.GFB_DIR || path.join(__dirname, '..', 'gfb_data');
const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const et = ms => { const p = {}; fmt.formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; }); return { day: p.year + '-' + p.month + '-' + p.day, min: (+p.hour % 24) * 60 + +p.minute }; };
const etMs = (day, min) => { let t = Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) + min * 60000 + 5 * 3600000; if (et(t).min !== min) t -= 3600000; return t; };
async function get(url) {
  const id = process.env.APCA_API_KEY_ID, sec = process.env.APCA_API_SECRET_KEY; if (!id || !sec) throw new Error('set APCA_API_KEY_ID and APCA_API_SECRET_KEY in the local environment first');
  for (let a = 0; a < 5; a++) { const r = await fetch(url, { headers: { 'APCA-API-KEY-ID': id, 'APCA-API-SECRET-KEY': sec } }); if (r.ok) return r.json(); if (r.status === 429 || r.status >= 500) { await new Promise(s => setTimeout(s, 2000 * (a + 1))); continue; } throw new Error('data API ' + r.status); }
  throw new Error('data API retries exhausted');
}
const sleep = ms => new Promise(s => setTimeout(s, ms));
async function fetchStock(sym, from, to) {
  const days = {}; let tok = null;
  do {
    const j = await get('https://data.alpaca.markets/v2/stocks/' + sym + '/bars?timeframe=1Min&feed=iex&adjustment=raw&limit=10000&start=' + from + 'T00:00:00Z&end=' + to + 'T23:59:59Z' + (tok ? '&page_token=' + tok : ''));
    (j.bars || []).forEach(b => { const e = et(Date.parse(b.t)); if (e.min < 570 || e.min >= 960) return; const d = days[e.day] = days[e.day] || { bars: [] }; d.bars.push([e.min, b.o, b.c]); }); tok = j.next_page_token; await sleep(300);
  } while (tok);
  const out = {};
  Object.keys(days).sort().forEach(d => { const B = days[d].bars.sort((a, b) => a[0] - b[0]), first = B.find(x => x[0] === 570), before = B.filter(x => x[0] <= DEC - 1 && x[0] >= DEC - STALE), late = B.filter(x => x[0] >= 940); out[d] = { open: first ? first[1] : null, spot: before.length ? before[before.length - 1][2] : null, close: B[B.length - 1][2], early: late.length === 0, n: B.length }; });
  return out;
}
const osym = (sym, day, type, k) => sym + day.slice(2, 4) + day.slice(5, 7) + day.slice(8, 10) + type + String(Math.round(k * 1000)).padStart(8, '0');
async function fetchOptions(sym, day, spot) {
  const lo = Math.floor(spot * 0.995) - 3, hi = Math.ceil(spot * 1.005) + 3, syms = [], idx = {}; for (let k = lo; k <= hi; k++) ['C', 'P'].forEach(ty => { const s = osym(sym, day, ty, k); syms.push(s); idx[s] = ty + k; });
  const opt = {}; let tok = null;
  do {
    const j = await get('https://data.alpaca.markets/v1beta1/options/bars?symbols=' + syms.join(',') + '&timeframe=1Min&limit=10000&start=' + new Date(etMs(day, 800)).toISOString() + '&end=' + new Date(etMs(day, 946)).toISOString() + (tok ? '&page_token=' + tok : ''));
    Object.keys(j.bars || {}).forEach(s => { (opt[idx[s]] = opt[idx[s]] || []).push(...j.bars[s].map(b => [et(Date.parse(b.t)).min, b.c])); }); tok = j.next_page_token; await sleep(400);
  } while (tok);
  Object.keys(opt).forEach(k => opt[k].sort((a, b) => a[0] - b[0])); return opt;
}
function loadDays(sym) {
  const f = path.join(DIR, sym + '_stock.json'); if (!fs.existsSync(f)) return null; const S = JSON.parse(fs.readFileSync(f, 'utf8')), out = [], skipped = {}, sessions = [];
  Object.keys(S).sort().forEach(d => {
    if (d < FROM || d > TO) return; const s = S[d]; sessions.push(d); const sp = d < SPLIT_END ? 'T' : 'L';
    if (s.early) { skipped[d] = 'early close'; return; } if (s.spot === null || s.open === null) { skipped[d] = 'no spot'; return; }
    const of = path.join(DIR, 'opt_' + sym + '_' + d + '.json'); if (!fs.existsSync(of)) { skipped[d] = 'no option bars'; return; }
    const opt = JSON.parse(fs.readFileSync(of, 'utf8')), strikes = Object.keys(opt).filter(k => k[0] === 'C' && opt['P' + k.slice(1)]).map(k => +k.slice(1)).sort((a, b) => a - b);
    if (!strikes.length) { skipped[d] = 'no option bars'; return; } out.push({ sym, day: d, split: sp, open: s.open, spot: s.spot, close: s.close, strikes, opt, early: false });
  });
  return { days: out, skipped, sessions };
}
// ---------------- the table ----------------
function runCell(days, variant, wl, ex, h, fee) { return days.map(d => { const C = centerOf(variant, d); if (C === null) return { d, res: { skip: 'no strike' } }; return { d, res: tradeFly(d, C, wingFor(d.sym, wl, d.spot), ex, h, fee) }; }); }
function table(sym, L) {
  const lines = [], rows = {}; const all = L.days, nSess = { T: L.sessions.filter(d => d < SPLIT_END).length, L: L.sessions.filter(d => d >= SPLIT_END).length };
  const skipTot = {}; Object.values(L.skipped).forEach(r => { skipTot[r] = (skipTot[r] || 0) + 1; });
  lines.push('\n=== ' + sym + ' | sessions dev ' + nSess.T + ' lock ' + nSess.L + ' | days with data ' + all.length + ' | day-level skips ' + JSON.stringify(skipTot) + ' ===');
  lines.push('MODELED SPREAD (not observed bid/ask): base h=$0.01 per leg per fill, stress $0.03; fee stress $5.20/fly. $/day = total net / ALL sessions in the split (days not traded count as 0). 1 contract unless x2, x5 shown.');
  const cells = []; ['A', 'B'].forEach(v => WINGS.forEach(w => ['1530', '1545', 'T50'].forEach(ex => cells.push([v, w, ex]))));
  for (const sp of ['T', 'L']) {
    const days = all.filter(d => d.split === sp);
    lines.push('\n-- ' + sym + ' ' + (sp === 'T' ? 'DEV (before ' + SPLIT_END + ')' : 'LOCK (from ' + SPLIT_END + ', report once)') + ' --');
    lines.push('var W exit |   n  skips(strike/stale/credit/noexit) win%  avg@.01  avg@.03 avg@.01+fee   PF  avgW  avgL worst streak drop5 90%CI(avg@.01) ctrl% $/day x1/x2/x5 | maxloss1c trend/range avg | hold-ref avg');
    const ctrlCache = {};
    cells.forEach(([v, w, ex]) => {
      const a = runCell(days, v, w, ex, 0.01, 0), b = runCell(days, v, w, ex, 0.03, 0), f = runCell(days, v, w, ex, 0.01, FEE_STRESS), ok = a.filter(x => x.res.ok), nets = ok.map(x => x.res.net), st = stats(nets);
      const reasons = { 'no strike': 0, 'stale entry': 0, 'credit out of range': 0 }; a.forEach(x => { if (x.res.skip) reasons[x.res.skip]++; }); const noexit = a.filter(x => x.res.noexit), mean = arr => (arr.length ? sum(arr) / arr.length : null);
      const k = w + '|' + ex; if (!ctrlCache[k]) ctrlCache[k] = control(days, w, ex, 0.01, 0, DRAWS, SEED); const cp = pctile(ctrlCache[k], st.avg === undefined ? null : st.avg), ci = bootCI(nets, BSEED);
      const perDay = nSess[sp] ? sum(nets) / nSess[sp] : null, tr = ok.filter(x => Math.abs(x.d.spot / x.d.open - 1) >= TREND).map(x => x.res.net), rg = ok.filter(x => Math.abs(x.d.spot / x.d.open - 1) < TREND).map(x => x.res.net);
      const med = ok.map(x => x.res.credit).sort((p, q) => p - q), medC = med.length ? med[med.length >> 1] : null, Wd = ok.length ? wingFor(sym, w, ok[0].d.spot) : w, ml = medC === null ? null : (Wd - medC) * 100;
      const hold = mean(days.map(d => { const C = centerOf(v, d); return C === null ? null : holdRef(d, C, wingFor(sym, w, d.spot), 0.01, 0); }).filter(x => x !== null));
      const row = { sym, sp, v, w, ex, n: st.n, bucket: bucketOk(st.n), skips: reasons, noexit: noexit.length, noexitMaxLoss: noexit.length ? r2(Math.min(...noexit.map(x => x.res.maxLoss))) : null, win: st.win, avg01: st.avg, avg03: mean(b.filter(x => x.res.ok).map(x => x.res.net)), avgFee: mean(f.filter(x => x.res.ok).map(x => x.res.net)), pf: st.pf, avgWin: st.avgWin, avgLoss: st.avgLoss, worst: st.worst, streak: st.streak, drop5: st.dropBest5, ci, ctrlPct: cp, perDay, maxLoss1: ml, trend: mean(tr), range: mean(rg), hold };
      (rows[sp] = rows[sp] || []).push(row);
      const f1 = x => (x === null || x === undefined ? '  --' : x.toFixed(1)), f0 = x => (x === null || x === undefined ? '--' : Math.round(x));
      lines.push(v + '   ' + w + '  ' + ex.padEnd(4) + ' | ' + String(st.n).padStart(4) + (bucketOk(st.n) ? ' ' : '*') + ' ' + reasons['no strike'] + '/' + reasons['stale entry'] + '/' + reasons['credit out of range'] + '/' + noexit.length + (noexit.length ? '(maxloss ' + f0(row.noexitMaxLoss) + ')' : '') + '  ' + (st.n ? (100 * st.win).toFixed(0) + '%' : '--') + ' ' + f1(st.avg) + ' ' + f1(row.avg03) + ' ' + f1(row.avgFee) + '  ' + (st.pf === null || st.pf === undefined ? '--' : st.pf.toFixed(2)) + ' ' + f1(st.avgWin) + ' ' + f1(st.avgLoss) + ' ' + f1(st.worst) + ' ' + (st.streak === undefined ? '--' : st.streak) + ' ' + f1(st.dropBest5) + ' [' + (ci ? f1(ci[0]) + ',' + f1(ci[1]) : '--') + '] ' + (cp === null ? '--' : cp.toFixed(0)) + ' ' + f1(perDay) + '/' + f1(perDay === null ? null : 2 * perDay) + '/' + f1(perDay === null ? null : 5 * perDay) + ' | ' + f0(ml) + (ml !== null && ml > MAXLOSS_FLAG ? ' >$' + MAXLOSS_FLAG + ' CAP' : '') + ' ' + f1(row.trend) + '/' + f1(row.range) + ' | ' + f1(hold));
    });
    lines.push('(* = fewer than 100 trades: Inconclusive)');
  }
  return { lines, rows };
}
function labels(R) { // R: { SPY: rows, QQQ: rows } -> label per variant/wing/exit across symbols and splits
  const out = [];
  ['A', 'B'].forEach(v => WINGS.forEach(w => ['1530', '1545', 'T50'].forEach(ex => {
    let inconclusive = false, fail = [], good = true;
    ['SPY', 'QQQ'].forEach(sym => ['T', 'L'].forEach(sp => {
      const r = ((R[sym] || {})[sp] || []).find(x => x.v === v && x.w === w && x.ex === ex); if (!r) { inconclusive = true; return; }
      if (!r.bucket) inconclusive = true; if (!(r.avg01 > 0)) { good = false; fail.push(sym + ' ' + sp + ' avg<=0'); } if (!(r.drop5 > 0)) { good = false; fail.push(sym + ' ' + sp + ' drop5<=0'); } if (!(r.ctrlPct >= 95)) { good = false; fail.push(sym + ' ' + sp + ' ctrl<95'); } if (!(r.worst >= -MAXLOSS_FLAG)) { good = false; fail.push(sym + ' ' + sp + ' worst<-' + MAXLOSS_FLAG); }
    }));
    out.push(v + ' W' + w + ' ' + ex + ': ' + (inconclusive ? 'Inconclusive' : good ? 'Promising' : 'Rejected') + (good ? '' : ' (' + fail.slice(0, 4).join('; ') + (fail.length > 4 ? '; +' + (fail.length - 4) + ' more' : '') + ')'));
  })));
  return out;
}
if (require.main === module) (async () => {
  const [cmd, a, b, c] = process.argv.slice(2);
  if (cmd === 'fetch') {
    fs.mkdirSync(DIR, { recursive: true }); const sym = a, from = b || FROM, to = c || TO, sf = path.join(DIR, sym + '_stock.json');
    let S = fs.existsSync(sf) ? JSON.parse(fs.readFileSync(sf, 'utf8')) : null; if (!S) { S = await fetchStock(sym, from, to); fs.writeFileSync(sf, JSON.stringify(S)); } console.log(sym, Object.keys(S).length, 'sessions in the stock cache');
    let n = 0, miss = 0; for (const d of Object.keys(S).sort()) { if (d < from || d > to || S[d].early || S[d].spot === null) continue; const of = path.join(DIR, 'opt_' + sym + '_' + d + '.json'); if (fs.existsSync(of)) continue;
      try { fs.writeFileSync(of, JSON.stringify(await fetchOptions(sym, d, S[d].spot))); n++; } catch (e) { miss++; console.log(d, 'failed:', String(e.message).slice(0, 80)); } if (n % 50 === 0 && n) console.log(sym, n, 'days fetched'); }
    console.log(sym, 'done:', n, 'new option days,', miss, 'failed (re-run to retry)');
  } else if (cmd === 'run') {
    const R = {};
    for (const sym of ['SPY', 'QQQ']) { const L = loadDays(sym); if (!L) { console.log(sym + ': no cache, run fetch first'); continue; } const t = table(sym, L); R[sym] = t.rows; t.lines.forEach(l => console.log(l)); }
    const lab = labels(R); console.log('\n=== PRELIMINARY LABELS (not recorded; the pass rule is in the header; the event-day and gamma checks are not done) ==='); lab.forEach(l => console.log(l));
    fs.writeFileSync(path.join(DIR, 'gfb_results.json'), JSON.stringify({ rules: { DEC, STALE, H, FEE_STRESS, DRAWS, SEED, SPLIT_END, FROM, TO }, rows: R, labels: lab }, null, 1)); console.log('\nsaved gfb_data/gfb_results.json (local only, nothing uploaded)');
  } else console.log('usage: node studies/study_gfb.js fetch SYM [FROM TO] | run');
})().catch(e => { console.error(e.message); process.exitCode = 1; });
module.exports = { flyOwed, pxAt, snap, centerOf, wingFor, bucketOk, tradeFly, holdRef, stats, bootCI, control, pctile, loadDays, DEC };
