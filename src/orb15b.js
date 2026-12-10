'use strict';
/* ORB15-2 entry filter (James 2026-12-10: "add this as ORB15-2 for live paper book today", skipping the bt65 study; spec docs/orb-slides-spec.md, combination S7).
   Pure function. Takes the ORB15 first-break result from orb15.js find() and today's completed 1-minute bars { t, min, h, l, c, v }.
   The trade is taken only when ALL THREE hold (the slides' momentum model):
     1 VWAP side: break candle close above session VWAP for a long, below for a short (VWAP = cumulative typical price x volume from 9:30 to the candle close).
     2 First hour: the break candle closes by 10:29 ET (the 10:15 candle), i.e. signals by 10:30.
     3 Volume: the 15-minute break candle's volume is at least the opening range's (9:30-9:44) volume.
   Everything else (entry, stop = other side, 1.25R target, +0.5R break-even, 15:30 flat) is ORB15's. Returns { ok, why, vwap, brkVol, orVol }. No volume data = not ok. */
function check(today, found) {
  if (!found || !found.sig || !found.bar) return { ok: false, why: 'no signal' };
  const b = found.bar, dir = found.sig.dir, bars = (today || []).filter(x => x.min >= 570 && x.t <= b.t);
  let pv = 0, vv = 0; bars.forEach(x => { const v = +x.v || 0; pv += (x.h + x.l + x.c) / 3 * v; vv += v; });
  if (!(vv > 0)) return { ok: false, why: 'no volume data' };
  const vwap = pv / vv, vol = (lo, hi) => bars.filter(x => x.min >= lo && x.min <= hi).reduce((s, x) => s + (+x.v || 0), 0), brkVol = vol(b.min - 14, b.min), orVol = vol(570, 584);
  const out = { vwap: Math.round(vwap * 100) / 100, brkVol, orVol };
  if (!(dir > 0 ? b.c > vwap : b.c < vwap)) return Object.assign(out, { ok: false, why: 'break candle closed on the wrong side of VWAP (' + b.c.toFixed(2) + ' vs ' + out.vwap.toFixed(2) + ')' });
  if (b.min > 629) return Object.assign(out, { ok: false, why: 'break came after 10:30 ET' });
  if (!(brkVol >= orVol)) return Object.assign(out, { ok: false, why: 'break volume ' + brkVol + ' under the opening range volume ' + orVol });
  return Object.assign(out, { ok: true, why: null });
}
/* ---- The slides' other entry models (James 2026-12-10: "i want all the slides rules in it, retest, no matter what"). The slides are pictures with no numbers, so the numbers below are Claude's, fixed here and not tuned.
   Common: range = 9:30-9:44 high oH / low oL, W = oH - oL. Candles are completed 5-minute candles (from 9:45) or 15-minute candles (9:45, 10:00, ...). Each model returns null or { model, dir, stopPx, bar } (bar = the candle's closing minute, as orb15.js gives), at most one signal per model per symbol per day (the caller marks it done). Stops are the slides' "other side / beyond the wick"; target 1.25R, +0.5R break-even, 15:30 flat are ORB15's. */
const Orb15 = require('./orb15.js');
function prep(today) {
  const bars = (today || []).slice().sort((a, b) => a.t - b.t).filter(x => x.min >= 570), rng = bars.filter(x => x.min <= 584);
  return rng.length < 15 ? null : { bars, oH: Math.max(...rng.map(x => x.h)), oL: Math.min(...rng.map(x => x.l)), orVol: rng.reduce((q, x) => q + (+x.v || 0), 0) };
}
function candles(bars, size) { // completed candles only: the candle's last minute must be present
  const out = [];
  for (let st = 585; st < 960; st += size) {
    const g = bars.filter(x => x.min >= st && x.min < st + size), last = g[g.length - 1]; if (!last || last.min !== st + size - 1) continue;
    out.push({ start: st, closeMin: st + size - 1, o: g[0].o, h: Math.max(...g.map(x => x.h)), l: Math.min(...g.map(x => x.l)), c: last.c, v: g.reduce((q, x) => q + (+x.v || 0), 0), t: last.t });
  }
  return out;
}
const vwapAt = (bars, t) => { let pv = 0, vv = 0; bars.forEach(x => { if (x.t <= t) { const v = +x.v || 0; pv += (x.h + x.l + x.c) / 3 * v; vv += v; } }); return vv > 0 ? pv / vv : null; };
const asBar = c => ({ t: c.t, min: c.closeMin, c: c.c, h: c.h, l: c.l, v: c.v });
/* RETEST (slides 2, 3, 5, 7-10 and 14: "enter during the break of structure OR THE RETEST of the ORB level", and "above VWAP play the retrace bounce"). After the ORB15 first break, price must STAY beyond the range (no 5-minute close back inside, ever, since the break). The first 5-minute candle that trades back to within 10% of W of the broken edge, closes beyond the edge again and closes on the right side of VWAP is the entry (long on the green line, short on the red). Stop = the other side of the range. Two windows, because the captions describe two: 'am' = first hour (candle closes by 10:29 ET; the momentum slides: "this entry will happen during the first hour"), and 'pm' = after lunch (candle closes 13:04 to 14:59 ET) only once the move was OVER-EXTENDED, meaning price had gone at least 0.5 W beyond the edge since the break (the retest slides: "it needs to be over extended ... this will happen after lunch"). */
function retest(today, mode) {
  const p = prep(today), f = p && Orb15.find(today); if (!f || !f.sig) return null;
  const dir = f.sig.dir, W = p.oH - p.oL, am = mode !== 'pm', model = am ? 'retest_am' : 'retest_pm';
  for (const c of candles(p.bars, 5).filter(x => x.start > f.bar.min && x.closeMin <= 899)) {
    if (dir > 0 ? c.c <= p.oH : c.c >= p.oL) return null; // came back inside: not a stay-beyond retest
    if (am ? c.closeMin > 629 : c.closeMin < 784) continue;
    const prior = p.bars.filter(x => x.min > f.bar.min && x.min < c.start), ext = prior.length ? (dir > 0 ? Math.max(...prior.map(x => x.h)) - p.oH : p.oL - Math.min(...prior.map(x => x.l))) : 0;
    if (!am && ext < 0.5 * W) continue;
    const touch = dir > 0 ? c.l <= p.oH + 0.1 * W : c.h >= p.oL - 0.1 * W, vw = vwapAt(p.bars, c.t);
    if (touch && vw !== null && (dir > 0 ? c.c > vw : c.c < vw)) return { model, dir, stopPx: f.sig.stopPx, bar: asBar(c), vwap: Math.round(vw * 100) / 100 };
  }
  return null;
}
/* SWEEP FLIP (slides 4, 6 and the liquidity-sweep slide): the first 15-minute close beyond an edge by 10:29 ET is the sweep; within the next 3 candles a 15-minute candle closes back inside the range; and that recovery candle is a reversal candle (bearish after an up-sweep, bullish after a down-sweep: the caption's "reversal candlestick at the ORB level"); then by 11:29 ET a 15-minute candle closes beyond the OPPOSITE edge with volume at least the opening range's. Enter that opposite break. Stop = the sweep's extreme (highest high for an up-sweep, lowest low for a down-sweep). */
function sweep(today) {
  const p = prep(today); if (!p) return null;
  const cs = candles(p.bars, 15), beyond = c => (c.c > p.oH ? 1 : c.c < p.oL ? -1 : 0), i = cs.findIndex(c => beyond(c));
  if (i < 0 || cs[i].closeMin > 629) return null;
  const d1 = beyond(cs[i]); let j = -1;
  for (let q = i + 1; q <= i + 3 && q < cs.length; q++) { if (!beyond(cs[q])) { if (d1 > 0 ? cs[q].c < cs[q].o : cs[q].c > cs[q].o) j = q; break; } if (beyond(cs[q]) === d1) continue; return null; } // a break straight to the other side is not a sweep-and-recover
  if (j < 0) return null;
  const ext = d1 > 0 ? Math.max(...p.bars.filter(x => x.min >= cs[i].start && x.min <= cs[j].closeMin).map(x => x.h)) : Math.min(...p.bars.filter(x => x.min >= cs[i].start && x.min <= cs[j].closeMin).map(x => x.l));
  for (const c of cs.slice(j + 1)) {
    if (c.closeMin > 689) return null;
    const b = beyond(c); if (b === d1) return null; // went back beyond the swept side: the sweep did not fail
    if (b === -d1 && c.v >= p.orVol) return { model: 'sweep', dir: -d1, stopPx: ext, bar: asBar(c) };
  }
  return null;
}
/* REJECTION (slides "Rejection Entry" and "Liquidity Sweep -> Momentum Entry" on 5-minute candles): by 10:29 ET a 5-minute candle whose wick pokes beyond an ORB edge but closes back inside the range, with the wick at least half the candle's range, a body against the poke (close below open for a high poke, above for a low poke), and the close on the right side of VWAP (below for a short, above for a long). Enter away from the edge. Stop = the wick's extreme. First qualifying candle only. */
function rejection(today) {
  const p = prep(today); if (!p) return null;
  for (const c of candles(p.bars, 5).filter(x => x.closeMin <= 629)) {
    const rg = c.h - c.l, vw = vwapAt(p.bars, c.t); if (!(rg > 0) || vw === null) continue;
    if (c.h > p.oH && c.c <= p.oH && c.h - Math.max(c.o, c.c) >= 0.5 * rg && c.c < c.o && c.c < vw) return { model: 'rejection', dir: -1, stopPx: c.h, bar: asBar(c), vwap: Math.round(vw * 100) / 100 };
    if (c.l < p.oL && c.c >= p.oL && Math.min(c.o, c.c) - c.l >= 0.5 * rg && c.c > c.o && c.c > vw) return { model: 'rejection', dir: 1, stopPx: c.l, bar: asBar(c), vwap: Math.round(vw * 100) / 100 };
  }
  return null;
}
/* MOMENTUM ON 5-MINUTE CANDLES (captions: "use 5-15 min to monitor", "break of structure"): the first 5-minute candle (from 9:45) that closes beyond the range. Taken only if it closes by 10:29 ET, on the right side of VWAP, with volume at least the opening range's average 5-minute volume (orVol / 3). Stop = the other side. Returns { ..., why } with why set when a filter fails, so the caller can log the skip. */
function momentum5(today) {
  const p = prep(today); if (!p) return null;
  const c = candles(p.bars, 5).find(x => x.c > p.oH || x.c < p.oL); if (!c) return null;
  const dir = c.c > p.oH ? 1 : -1, vw = vwapAt(p.bars, c.t), out = { model: 'momentum5', dir, stopPx: dir > 0 ? p.oL : p.oH, bar: asBar(c), vwap: vw === null ? null : Math.round(vw * 100) / 100, brkVol: c.v, orVol: p.orVol, why: null };
  if (vw === null) out.why = 'no volume data'; else if (c.closeMin > 629) out.why = 'first 5-minute break came after 10:30 ET'; else if (!(dir > 0 ? c.c > vw : c.c < vw)) out.why = 'break closed on the wrong side of VWAP'; else if (!(c.v >= p.orVol / 3)) out.why = 'break volume ' + Math.round(c.v) + ' under the opening range 5-minute average ' + Math.round(p.orVol / 3);
  return out;
}
const models = { momentum5, retest_am: t => retest(t, 'am'), retest_pm: t => retest(t, 'pm'), sweep, rejection };
module.exports = { check, retest, sweep, rejection, momentum5, models };
