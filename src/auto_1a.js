/* AUTO v1a rules (James 2026-12-08), added on top of AUTO's own exits. Dollars are per 1 contract, measured from the price paid to the bid. */
'use strict';
const K = Object.freeze({ TAKE: 50, CUT: -10, CUT_AFTER_MS: 30000, DAY: 150 }); // James 2026-12-08: the $10 cut waits 30 s after purchase
const gain = p => Math.round((p.live.bid - p.entryAsk) * 10000) / 100;
const exit = p => gain(p) >= K.TAKE ? 'took $50' : gain(p) <= K.CUT && p.live.t - p.t0 >= K.CUT_AFTER_MS ? 'cut at $10' : null;
const gate = r => r && r.auto1ak && r.auto1ak.pnl >= K.DAY ? 'reached $150 today, off until tomorrow' : null;
module.exports = { K, exit, gate };
