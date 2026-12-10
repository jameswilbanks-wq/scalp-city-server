/* GAMMA FADE signal (James 2026-12-10: "yes, go", spec docs/gamma-fade-spec.md, from @sniperprosystem's Sniper Pro + GEX levels method).
   PURE and deterministic: bars and levels in, candidate signals out. No orders, no network. The server (server.js gfdLook) owns contracts, fills, exits and the journal.
   Fade a wall: price touches the call wall (resistance) and a 2-minute candle closes back under it with a bearish body, RSI(14) on 2-minute closes has been at 60 or higher and has turned down -> buy a put; mirror at the put wall with RSI 40 or lower turning up -> buy a call.
   RSI 60/40 is Sniper Pro's default "tight" band; the RSI is only a STAND-IN for his proprietary indicator (MACD and EMA parts are not reproduced). All numbers are fixed, not tuned. */
'use strict';
const K = Object.freeze({ SIZE: 2, TOUCH: 0.001, OB: 60, OS: 40, N: 14, LOOK: 3, ONE_SIDED: 20 });

/* Completed SIZE-minute candles from 1-minute bars (sorted by time). A candle counts only once its full window has passed (now >= start + SIZE minutes). */
function candles(bars, size, now) {
  size = size || K.SIZE; const out = []; let cur = null;
  for (const b of bars || []) {
    const key = b.day + ':' + Math.floor(b.min / size);
    if (!cur || cur.key !== key) { cur = { key, t: b.t - (b.min % size) * 60000, day: b.day, min: b.min - (b.min % size), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v || 0 }; out.push(cur); }
    else { cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.v += b.v || 0; }
  }
  return out.filter(c => c.t + size * 60000 <= (now === undefined ? Infinity : now));
}

/* Wilder RSI; entries before the first full window are null. */
function rsi(closes, n) {
  n = n || K.N; const out = new Array(closes.length).fill(null); if (closes.length <= n) return out;
  let g = 0, l = 0; for (let i = 1; i <= n; i++) { const d = closes[i] - closes[i - 1]; if (d > 0) g += d; else l -= d; } g /= n; l /= n;
  const v = () => l === 0 ? 100 : 100 - 100 / (1 + g / l); out[n] = v();
  for (let i = n + 1; i < closes.length; i++) { const d = closes[i] - closes[i - 1]; g = (g * (n - 1) + (d > 0 ? d : 0)) / n; l = (l * (n - 1) + (d < 0 ? -d : 0)) / n; out[i] = v(); }
  return out;
}

/* How many times today's 1-minute closes crossed the session VWAP. Zero over a long stretch means a one-sided (trend) day: Sniper Pro's reversals chop you up there. */
function vwapCrosses(day1m) {
  let pv = 0, vv = 0, side = 0, n = 0;
  for (const b of day1m) { const v = b.v || 0; pv += (b.h + b.l + b.c) / 3 * v; vv += v; if (!(vv > 0)) continue; const s = Math.sign(b.c - pv / vv); if (s && side && s !== side) n++; if (s) side = s; }
  return n;
}

/* lv = { callWall, putWall } (prices or null). Looks at the latest COMPLETED candle only.
   Returns { candle, cands: [{ level: 'call'|'put', dir, wall, candle, rsi, rsiExt, crosses, why }] }. why is null when every rule passes, otherwise the first rule that failed (shown on the deck). A candle that is not a rejection of the wall is not a candidate at all. */
function check(bars, lv, now) {
  const cs = candles(bars, K.SIZE, now), i = cs.length - 1, res = { candle: null, cands: [] };
  if (i < K.N + 2) return res; const c = cs[i], p = cs[i - 1], r = rsi(cs.map(x => x.c), K.N); res.candle = c;
  const today = (bars || []).filter(b => b.day === c.day), cross = vwapCrosses(today);
  for (const [level, W, dir] of [['call', lv && lv.callWall, -1], ['put', lv && lv.putWall, 1]]) {
    if (!(W > 0)) continue; const up = dir < 0; // up: resistance (fade short)
    const touched = up ? Math.max(c.h, p.h) >= W * (1 - K.TOUCH) : Math.min(c.l, p.l) <= W * (1 + K.TOUCH);
    if (!touched || !(up ? c.c < W && c.c < c.o : c.c > W && c.c > c.o)) continue;
    const ext = up ? Math.max(r[i], r[i - 1], r[i - 2]) : Math.min(r[i], r[i - 1], r[i - 2]);
    let why = null;
    if (!(up ? ext >= K.OB : ext <= K.OS)) why = 'RSI ' + ext.toFixed(0) + ' never ' + (up ? 'reached ' + K.OB : 'fell to ' + K.OS) + ' in the last ' + K.LOOK + ' candles';
    else if (!(up ? r[i] < r[i - 1] : r[i] > r[i - 1])) why = 'RSI has not turned yet';
    else if (today.length >= K.ONE_SIDED && cross === 0) why = 'one-sided day: price has not crossed VWAP today';
    res.cands.push({ level, dir, wall: W, candle: c, rsi: Math.round(r[i] * 10) / 10, rsiExt: Math.round(ext * 10) / 10, crosses: cross, why });
  }
  return res;
}

module.exports = { K, candles, rsi, vwapCrosses, check };
