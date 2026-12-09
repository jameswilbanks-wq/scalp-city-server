/* Order flow for the open trade cards (James approved the mockup 2026-11-28). DISPLAY ONLY: nothing here is read by tick(), a stop, an entry or an exit.
   It shares the Alpaca data key with the calls the stops depend on, so it is capped on purpose: one cache per symbol shared by every viewer, a refresh at most every 15 s per symbol,
   at most MAX_PAGES pages per refresh, at most BUDGET requests a minute in total (the free plan allows 200), a 60 s pause for all symbols after any 429, and a timeout on every call.
   Only trades that already happened (no order book). Feed is IEX, one exchange. */
const WINDOW = 30 * 60000, TTL = 15000, MAX_PAGES = 4, BUDGET = 30, PAUSE = 60000, TIMEOUT = 8000, MAX_TRADES = 60000, MAX_BUBBLES = 140, MAX_ROWS = 24;
const STEPS = [0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10];
const r2 = v => Math.round(v * 100) / 100;

/* trades: [{ms,p,s,d}] oldest first, d = +1 price ticked up, -1 ticked down, 0 unknown. Returns the compact picture the page draws. */
function aggregate(trades, now) {
  const from = Math.floor(now / 60000) * 60000 - (WINDOW - 60000), list = trades.filter(x => x.ms >= from && x.ms <= now); // 30 clock-minute columns (the newest still filling), so a column never moves between refreshes
  if (!list.length) return { from, to: now, n: 0, step: null, line: [], bubbles: [], profile: [], poc: null, lo: null, hi: null, last: null };
  let lo = Infinity, hi = -Infinity; for (const x of list) { if (x.p < lo) lo = x.p; if (x.p > hi) hi = x.p; }
  const step = STEPS.find(s => (hi - lo) / s < MAX_ROWS) || STEPS[STEPS.length - 1];
  const prof = new Map(), bub = new Map(), line = new Map();
  for (const x of list) {
    const m = Math.min(29, Math.floor((x.ms - from) / 60000)), b = Math.round(x.p / step), k = m + '|' + b + '|' + x.d;
    prof.set(b, (prof.get(b) || 0) + x.s);
    const g = bub.get(k) || { m, v: 0, pv: 0, d: x.d }; g.v += x.s; g.pv += x.p * x.s; bub.set(k, g);
    line.set(m, x); // the last trade of each minute
  }
  const profile = [...prof].sort((a, b) => a[0] - b[0]).map(([b, v]) => [r2(b * step), v]);
  const poc = profile.reduce((a, c) => c[1] > a[1] ? c : a, profile[0])[0];
  const bubbles = [...bub.values()].sort((a, b) => b.v - a.v).slice(0, MAX_BUBBLES).map(g => [g.m, r2(g.pv / g.v), g.v, g.d]);
  const last = list[list.length - 1];
  return { from, to: now, n: list.length, step, line: [...line].sort((a, b) => a[0] - b[0]).map(([, x]) => [Math.round((x.ms - from) / 6000) / 10, r2(x.p)]), bubbles, profile, poc, lo: r2(lo), hi: r2(hi), last: { ms: last.ms, p: r2(last.p) } };
}

/* HULL BAND (James 2026-12-06, James's page only): Hull MA 55 on 1-minute closes; the band lies between HULL and HULL two bars back (green rising, red falling). Display only.
   bars: [{ms,c}] oldest first. Returns [[column, hull, hull2BarsBack]] for the 30 chart columns that have a value, or null when there are too few bars.
   shortcut: IEX bars skip a minute with no trade and those gaps are ignored, fine for liquid ETFs, a thin stock may look slightly shifted. */
const HULL_LEN = 55;
function wma(a, len, at) { let sum = 0; for (let k = 0; k < len; k++) sum += a[at - k] * (len - k); return sum / (len * (len + 1) / 2); }
function hullBand(bars, from) {
  const L = HULL_LEN, sq = Math.round(Math.sqrt(L)), half = Math.floor(L / 2), c = bars.map(b => b.c), raw = [], hull = [];
  for (let i = L - 1; i < c.length; i++) raw[i] = 2 * wma(c, half, i) - wma(c, L, i);
  for (let i = L - 1 + sq - 1; i < c.length; i++) hull[i] = wma(raw, sq, i);
  const out = [];
  for (let i = L - 1 + sq + 1; i < c.length; i++) { const m = Math.floor((bars[i].ms - from) / 60000); if (m >= 0 && m <= 29) out.push([m, r2(hull[i]), r2(hull[i - 2])]); }
  return out.length ? out : null;
}

/* EMA 9 / VWAP CROSS (James 2026-12-09, from the reel: EMA 9 above VWAP = calls, below = puts, 3-minute chart). James's page only, display only.
   bars: [{ms,h,l,c,v}] 1-minute, oldest first, rebuilt here into clock-aligned 3-minute bars. EMA 9 on closes, seeded with the first close and carried across days like the TradingView default.
   VWAP: TradingView default, source hlc3, restarts each New York day. Returns {pts:[[minute,ema,vwap]], x:[[minute,+1|-1,price]]} for the part inside the 30-minute window, or null.
   shortcut: volume is IEX only (one exchange), so VWAP can sit a little off a consolidated chart; the newest 3-minute bar is still forming and a cross on it can disappear. */
const EMA_LEN = 9, ET_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
function crossLine(bars, from) {
  const g = new Map();
  for (const b of bars) { const k = Math.floor(b.ms / 180000), x = g.get(k); if (!x) g.set(k, { k, h: b.h, l: b.l, c: b.c, v: b.v, last: b.ms, day: ET_DAY.format(b.ms) }); else { x.h = Math.max(x.h, b.h); x.l = Math.min(x.l, b.l); x.c = b.c; x.v += b.v; x.last = b.ms; } }
  const a = 2 / (EMA_LEN + 1), pts = [], x = []; let ema = null, day = '', pv = 0, vv = 0, sign = 0;
  for (const b of [...g.values()].sort((p, q) => p.k - q.k)) {
    ema = ema === null ? b.c : a * b.c + (1 - a) * ema;
    const fresh = b.day !== day; if (fresh) { day = b.day; pv = 0; vv = 0; }
    pv += (b.h + b.l + b.c) / 3 * b.v; vv += b.v; if (!(vv > 0)) continue;
    const vw = pv / vv, s = ema > vw ? 1 : ema < vw ? -1 : 0, t = Math.min(30, (b.last + 60000 - from) / 60000);
    if (!fresh && s && sign && s !== sign && t >= 0) x.push([r2(t), s, r2(ema)]); // a flip against the bar before it, never on the first bar of a day
    if (s) sign = s; if (fresh && !s) sign = 0;
    if (t >= 0) pts.push([r2(t), r2(ema), r2(vw)]);
  }
  return pts.length > 1 ? { pts, x } : null;
}

/* get(path, query) is the server's Alpaca data reader. clock() is injectable for the tests. */
function create(get, clock) {
  const now = clock || Date.now, cache = {}, used = []; let pausedUntil = 0;
  const room = () => { const t = now(); while (used.length && t - used[0] > 60000) used.shift(); return used.length < BUDGET; };
  const timed = p => new Promise((ok, no) => { const h = setTimeout(() => no(new Error('timeout')), TIMEOUT); p.then(v => { clearTimeout(h); ok(v); }, e => { clearTimeout(h); no(e); }); });

  async function refresh(sym, c) {
    const t = now(), floor = t - WINDOW;
    if (c.trades.length && c.trades[c.trades.length - 1].ms < floor) { c.trades = []; c.cursor = null; }
    const startMs = c.cursor ? Math.max(c.cursor.ms, floor) : floor, start = c.cursor && c.cursor.ms >= floor ? c.cursor.t : new Date(startMs).toISOString();
    let token = '', pages = 0;
    do {
      if (now() < pausedUntil || !room()) { c.behind = true; return; }
      used.push(now()); pages++;
      const d = await timed(get('/v2/stocks/trades', { symbols: sym, start, feed: 'iex', limit: 10000, sort: 'asc', page_token: token }));
      for (const z of ((d.trades || {})[sym] || [])) {
        const ms = Date.parse(z.t), p = +z.p, s = +z.s; if (!(ms > 0) || !(p > 0) || !(s > 0)) continue;
        if (c.cursor) { if (ms < c.cursor.ms) continue; if (ms === c.cursor.ms && c.cursor.ids.has(z.i)) continue; }
        const prev = c.trades[c.trades.length - 1], dir = !prev ? 0 : p > prev.p ? 1 : p < prev.p ? -1 : prev.d;
        c.trades.push({ ms, p, s, d: dir });
        if (!c.cursor || ms > c.cursor.ms) c.cursor = { ms, t: z.t, ids: new Set([z.i]) }; else c.cursor.ids.add(z.i);
      }
      token = d.next_page_token || '';
    } while (token && pages < MAX_PAGES);
    c.behind = !!token; // more trades are waiting; the next refresh continues from the last one kept
  }

  async function hullRefresh(sym, c) { // one bars request a minute per symbol, counted in the same budget, never while paused
    if (now() < pausedUntil || !room()) return; used.push(now());
    const d = await timed(get('/v2/stocks/bars', { symbols: sym, timeframe: '1Min', start: new Date(now() - 4 * 86400000).toISOString(), feed: 'iex', limit: 500, sort: 'desc' })); // newest 500 bars: all of today's session (390) plus a tail of the previous one, for the Hull's ~63-bar warm-up and the EMA's
    c.hullBars = (((d.bars || {})[sym]) || []).slice().reverse().map(b => ({ ms: Date.parse(b.t), c: +b.c, h: +b.h || +b.c, l: +b.l || +b.c, v: +b.v || 0 })).filter(b => b.ms > 0 && b.c > 0);
  }

  function drop(c) { const floor = now() - WINDOW; let i = 0; while (i < c.trades.length && c.trades[i].ms < floor) i++; if (c.trades.length - i > MAX_TRADES) i = c.trades.length - MAX_TRADES; if (i) c.trades.splice(0, i); }

  async function view(sym, withHull) {
    const c = cache[sym] = cache[sym] || { trades: [], cursor: null, at: 0, goodAt: 0, busy: null, behind: false, err: '' };
    if (!c.busy && now() - c.at >= TTL && now() >= pausedUntil && room()) {
      c.at = now();
      c.busy = refresh(sym, c).then(() => { c.err = ''; c.goodAt = now(); }, e => { const msg = String((e && e.message) || e); c.err = msg.slice(0, 120); if (/\b429\b/.test(msg)) pausedUntil = now() + PAUSE; }).finally(() => { c.busy = null; });
    }
    if (c.busy) await c.busy;
    if (withHull && !c.hbusy && now() - (c.hAt || 0) >= 60000 && now() >= pausedUntil && room()) {
      c.hAt = now();
      c.hbusy = hullRefresh(sym, c).catch(e => { if (/429/.test(String((e && e.message) || e))) pausedUntil = now() + PAUSE; }).finally(() => { c.hbusy = null; });
    }
    if (withHull && c.hbusy) await c.hbusy;
    drop(c);
    if (c.behind) return { state: 'loading' }; // never show a part of the window as the whole 30 minutes
    if (!c.goodAt) return { state: 'unavailable', err: c.err };
    const stale = now() - c.goodAt > 90000, a = aggregate(c.trades, c.goodAt);
    const out = Object.assign({ state: a.n ? 'ok' : 'empty', stale }, a);
    if (withHull && c.hullBars) { out.hull = hullBand(c.hullBars, a.from); out.cross = crossLine(c.hullBars, a.from); }
    return out;
  }
  return { view, stats: () => ({ requestsLastMinute: (room(), used.length), pausedUntil }), cache };
}
module.exports = { aggregate, create, hullBand, crossLine, WINDOW, TTL, MAX_PAGES, BUDGET, PAUSE, MAX_BUBBLES };
