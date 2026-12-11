'use strict';
/* ORB CREDIT SPREAD (OCS) rules, pure functions (James 2026-12-11: "can you add this credit spread strategy", then "Paper book now. also add if the price
   breaks below do the same but opposite"). Source: @sniperprosystem reel "One Trade To Rule Them All" (SPX, read from the video frames; no audio transcript).
   Reel: mark the 9:30-10:30 high/low; on a break above the high sell a 10-wide put credit spread, short strike 30 delta; close at 50% of the credit; one trade a day.
   Captions re-read word by word 2026-12-11 (James: "make sure you have every detail right"): "One trade and then we're done for the day", and the chart is a
   2-minute SPX chart. So: SPY only (the S&P 500 stand-in for SPX), $1 wide (10 SPX points), ONE spread a day, whichever side breaks first; the break = first
   completed 2-minute candle (10:30-10:31, 10:32-10:33, ...) closing beyond the range; a break below sells a call credit spread (James). Not in the reel (Claude's):
   a break seen more than LATE minutes after its candle closed is skipped (server restart); no entries after 13:59. No stop (bt71: no stop kept; candidate stops logged only). */
const K = { FROM: 570, TO: 629, MIN_BARS: 55, LAST: 839, LATE: 5, TF: 2, DELTA: 0.30, WIDTH: 1, TP: 0.5, STOP2X: 2 };
function range(today) {
  const r = (today || []).filter(b => b.min >= K.FROM && b.min <= K.TO);
  return r.length < K.MIN_BARS ? null : { hi: Math.max(...r.map(b => b.h)), lo: Math.min(...r.map(b => b.l)), n: r.length };
}
// first completed 2-minute candle from 10:30 closing beyond the range: { dir: 1 up / -1 down, bar } (bar = the candle's last 1-minute bar) or null
function firstBreak(today, rg) {
  const by = {}; (today || []).forEach(x => { if (x.min > K.TO) by[x.min] = x; });
  for (let st = K.TO + 1; st < 960; st += K.TF) { const b = by[st + K.TF - 1]; if (!b) continue; if (b.c > rg.hi || b.c < rg.lo) return { dir: b.c > rg.hi ? 1 : -1, bar: b }; }
  return null;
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
// 2026-12-11 fix: Alpaca's option snapshots carry NO delta or IV (journal quotes show null), so pickShort never had a candidate and OCS could not enter.
// Delta is now worked out from the quote itself: implied vol solved from the bid/ask mid (Black-Scholes, rates ignored, bisection), then N(d1) for a call, N(d1)-1 for a put.
const cdf = x => { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989423 * Math.exp(-x * x / 2), p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; };
function impliedDelta(type, S, Kx, mid, T) {
  if (!(S > 0 && Kx > 0 && mid > 0 && T > 0)) return NaN;
  const px = v => { const sd = v * Math.sqrt(T), d1 = (Math.log(S / Kx) + 0.5 * v * v * T) / sd, d2 = d1 - sd; return type === 'call' ? S * cdf(d1) - Kx * cdf(d2) : Kx * cdf(-d2) - S * cdf(-d1); };
  let lo = 0.01, hi = 5; if (!(px(hi) > mid) || !(px(lo) < mid)) return NaN;
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (px(m) < mid) lo = m; else hi = m; }
  const v = (lo + hi) / 2, d1 = (Math.log(S / Kx) + 0.5 * v * v * T) / (v * Math.sqrt(T)); return type === 'call' ? cdf(d1) : cdf(d1) - 1;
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
module.exports = { K, impliedDelta, range, firstBreak, signal, pickShort, longStrike, settle, tpHit, shadowStops };
