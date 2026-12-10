'use strict';
/* Simulated limit orders for James's manual book (docs/manual-limit-orders-spec.md, James 2026-12-10 "yes, build it").
   Same fill rule as Alpaca's paper account: a buy fills when the ask is at or below the limit, a sell when the bid is at or above it,
   at that ask/bid. Pure functions, no I/O, no broker call. */
const FRESH_MS = 30000, BUY_END_MIN = 955; // only a quote updated in the last 30 s fills; working buys expire at 15:55 ET
const EPS = 1e-9;
const fresh = (qMs, now) => Number.isFinite(qMs) && now - qMs <= FRESH_MS;
function checkPx(px, maxPx) { // null = ok, else the reason
  const v = +px;
  if (!Number.isFinite(v) || v < 0.01 || Math.abs(v * 100 - Math.round(v * 100)) > 1e-6) return 'price must be whole cents, at least $0.01';
  if (maxPx > 0 && v > maxPx + EPS) return 'price $' + v.toFixed(2) + ' is more than 2x the ask ($' + maxPx.toFixed(2) + '); check for a typo';
  if (v > 1000) return 'price must be $1000 or less';
  return null;
}
function buyStep(o, q, now, min, inSession) { // {expire: why} | {fill: ask} | {}
  if (!inSession) return { expire: 'market closed' };
  if (min >= BUY_END_MIN) return { expire: 'expired at 3:55 PM ET' };
  if (!q) return {};
  const ask = +q.ask_price, qMs = q.updated_at ? Date.parse(q.updated_at) : NaN;
  return ask > 0 && ask <= o.limit + EPS && fresh(qMs, now) ? { fill: ask } : {};
}
function sellHit(lim, bid, qMs, now) { return !!lim && bid > 0 && bid >= lim.px - EPS && fresh(qMs, now); }
module.exports = { FRESH_MS, BUY_END_MIN, checkPx, buyStep, sellHit };
