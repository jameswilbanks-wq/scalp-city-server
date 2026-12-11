'use strict';
/* ORB CREDIT SPREAD (OCS) rules, pure functions (James 2026-12-11: "can you add this credit spread strategy", then "Paper book now. also add if the price
   breaks below do the same but opposite"). Source: @sniperprosystem reel "One Trade To Rule Them All" (SPX, read from the video frames; no audio transcript).
   Reel: mark the 9:30-10:30 high/low; on a break above the high sell a 10-wide put credit spread, short strike 30 delta; close at 50% of the credit; one trade a day.
   Translation (Claude's, stated in STRATEGY_REGISTRY): SPY and QQQ instead of SPX, $1 wide (about the same % as 10 SPX points); one spread per symbol per day,
   whichever side breaks first; a break below sells a call credit spread (James). Numbers the reel does not give: the break = first completed 1-minute close
   beyond the range from 10:30; a break seen more than LATE minutes after it happened is skipped (server restart); no entries after 13:59; no stop (the stop
   is picked later from data; candidate stops are only logged). */
const K = { FROM: 570, TO: 629, MIN_BARS: 55, LAST: 839, LATE: 5, DELTA: 0.30, WIDTH: 1, TP: 0.5, STOP2X: 2 };
function range(today) {
  const r = (today || []).filter(b => b.min >= K.FROM && b.min <= K.TO);
  return r.length < K.MIN_BARS ? null : { hi: Math.max(...r.map(b => b.h)), lo: Math.min(...r.map(b => b.l)), n: r.length };
}
// first completed 1-minute close beyond the range from 10:30: { dir: 1 up / -1 down, bar } or null
function firstBreak(today, rg) {
  const b = (today || []).filter(x => x.min > K.TO).sort((a, c) => a.t - c.t).find(x => x.c > rg.hi || x.c < rg.lo);
  return b ? { dir: b.c > rg.hi ? 1 : -1, bar: b } : null;
}
// what to do now: null = nothing yet; { skip } = done for the day without a trade; { dir, bar, rg } = sell a spread now
function signal(today, nowMin) {
  if (nowMin <= K.TO) return null;
  const rg = range(today); if (!rg) return { skip: 'not enough 1-minute bars in the 9:30-10:30 range' };
  const f = firstBreak(today, rg); if (!f) return nowMin > K.LAST ? { skip: 'no break of the 9:30-10:30 range by 14:00' } : null;
  if (f.bar.min > K.LAST) return { skip: 'first break came after 14:00' };
  if (nowMin - f.bar.min > K.LATE) return { skip: 'break at minute ' + f.bar.min + ' was seen too late to enter' };
  return { dir: f.dir, bar: f.bar, rg };
}
// short strike: a put below price after an up-break, a call above price after a down-break, |delta| nearest 0.30. cands: [{ id, strike, delta }]
function pickShort(cands, dir, px) {
  const ok = (cands || []).filter(c => Number.isFinite(+c.delta) && +c.delta !== 0 && (dir > 0 ? c.strike < px : c.strike > px));
  return ok.sort((a, b) => Math.abs(Math.abs(a.delta) - K.DELTA) - Math.abs(Math.abs(b.delta) - K.DELTA))[0] || null;
}
const longStrike = (ks, dir) => Math.round((dir > 0 ? ks - K.WIDTH : ks + K.WIDTH) * 100) / 100;
// value of the spread at expiry from the last price, capped at the width
const settle = (dir, ks, width, last) => Math.min(width, Math.max(0, dir > 0 ? ks - last : last - ks));
// take profit: mid at or under half the mid credit on two fresh reads in a row (updates p.tpHits)
function tpHit(p, mid, fresh) { p.tpHits = fresh && mid <= K.TP * Math.max(p.creditMid, 0.01) ? (p.tpHits || 0) + 1 : 0; return p.tpHits >= 2; }
// LOGGING ONLY: the first moment each candidate stop would have fired (closeNat then); the book never acts on these
function shadowStops(p, close, nat, mid, t) {
  const back = p.dir > 0 ? close < p.hi : close > p.lo;
  if (back && !p.sInside) p.sInside = { closeNat: nat, u: close, t };
  if (mid >= K.STOP2X * Math.max(p.creditMid, 0.01) && !p.s2x) p.s2x = { closeNat: nat, u: close, t };
}
module.exports = { K, range, firstBreak, signal, pickShort, longStrike, settle, tpHit, shadowStops };
