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
module.exports = { check };
