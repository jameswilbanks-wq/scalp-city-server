/* CDR (opening-range iron condor) pricing helpers. Pure functions, no I/O, no env reads.
   Fix 2026-12-05 (James: "yes, make the fix"): the old close debit used the ENTRY-side prices (long asks minus short bids), which is the negative of the entry credit, so it floored at $0.01 and every condor "hit the profit target" within 0.1 s (QQQ 2026-11-30 +$42, SPY 2026-12-04 +$28, both artifacts).
   Closing a condor buys the shorts back at the ASK and sells the longs at the BID. */
'use strict';
const num = x => (x === null || x === undefined || x === '' ? NaN : +x);
// fresh for ENTRY: every leg has a sane bid/ask and an update within maxAgeMs
function quotesFreshForEntry(q, ids, now, maxAgeMs) {
  return ids.every(id => { const z = q && q[id]; return !!(z && z.updated_at && now - Date.parse(z.updated_at) <= maxAgeMs && num(z.bid_price) >= 0 && num(z.ask_price) >= num(z.bid_price)); });
}
// fresh for CLOSE: the fields the close price actually reads: asks on the two shorts, bids on the two longs
function quotesFreshForClose(q, p, now, maxAgeMs) {
  const fresh = id => { const z = q && q[id]; return !!(z && z.updated_at && now - Date.parse(z.updated_at) <= maxAgeMs); };
  const ask = id => fresh(id) && num(q[id].ask_price) >= 0;
  // a long wing with no bid at all (far out of the money) is valued at 0 when its ask is present: that is the conservative direction for a close
  const bidMissing = id => q[id].bid_price === undefined || q[id].bid_price === null || q[id].bid_price === '';
  const longOk = id => fresh(id) && (num(q[id].bid_price) >= 0 || (bidMissing(id) && num(q[id].ask_price) >= 0));
  return ask(p.instSP) && ask(p.instSC) && longOk(p.instLP) && longOk(p.instLC);
}
// natural entry credit (sell shorts at the bid, buy longs at the ask), rounded down to the cent. ids: { sp, lp, sc, lc }
function entryCredit(q, ids) { return Math.floor((num(q[ids.sp].bid_price) + num(q[ids.sc].bid_price) - num(q[ids.lp].ask_price) - num(q[ids.lc].ask_price)) * 100 + 1e-7) / 100; }
// mid entry credit, rounded to the cent
function entryCreditMid(q, ids) { const m = id => (num(q[id].bid_price) + num(q[id].ask_price)) / 2; return Math.round((m(ids.sp) + m(ids.sc) - m(ids.lp) - m(ids.lc)) * 100) / 100; }
// natural close debit (buy shorts at the ask, sell longs at the bid), rounded UP to the cent, floored at $0.01. p: { instSP, instLP, instSC, instLC }
function closeDebit(q, p) { const bid = id => (num(q[id].bid_price) >= 0 ? num(q[id].bid_price) : 0); return Math.max(0.01, Math.ceil((num(q[p.instSP].ask_price) + num(q[p.instSC].ask_price) - bid(p.instLP) - bid(p.instLC)) * 100 - 1e-7) / 100); }
module.exports = { quotesFreshForEntry, quotesFreshForClose, entryCredit, entryCreditMid, closeDebit };
