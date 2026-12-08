# Fixed-dollar exit and $400/day analysis (2026-12-08, read-only, partial day)

Source: Supabase `scalp.kv` rec:2026-11-09 .. 2026-12-08 (about 11:58 CT), all simulated/paper fills. No rule, code or limit changed.

## Method
For each bot trade with a recorded peakBid (270 trades; manual, CSK, CDR and rows without a peak excluded): if peak gain per contract reached the target, count (target - $2) x contracts, else the actual result. This tests a take-profit ADDED to existing exits. It does not test removing stops, re-entry effects, or what happens after the real exit. peakBid is sampled, not tick data.

## Per-trade target, net $ (actual -3,457)
$5 -2,729 | $10 -2,572 | $20 -2,362 | $30 -2,698 | $50 -3,053 | $100 -3,231 | 10% -2,468. None positive.
Split: Nov 9-27 improved (-2,928 -> -1,222 at $20); from Nov 30 it was worse (-529 -> -1,140 at $20).
AUTO (51): actual -231; $10 -717; $20 -562; $100 -322.
ORB15 (14, small): actual -1,031; $20 -397.

## Daily "stop at +$X" on bot books (21 days, hindsight over realized trades only)
Actual -3,065; stop at +$50 -1,454; +$100 -1,591; +$200 -1,965; +$400 never reached (-3,065). Best bot day +$197.

## Giveback
184 losing bot trades with data/rows: 72 had been up >= $10 per contract, 49 >= $20, 13 >= $50.

## Per book (net, trades)
CSK +414 (47, avg $8.81, sd $57, 33 wins, worst -164) | manual +300 (189, 10 days) | CDR -13 (2) | AUTO v3 -102 (19, one day) | AUTO -231 (51) | FP -568 (37) | main -643 (125) | X9 -891 (31) | ORB15 -1,031 (14).

## $400/day
No tested rule shows it. CSK is the only positive bot book: 414/17 days = about $24/day at 1 contract per spread. Linear scaling to $400 is about 16x (roughly 30+ spreads at once, several thousand dollars at risk, worst trade about -$2,600 per spread-trade at that size). Not justified on 47 trades; mean is about 1 standard error above zero.

## Proposed next study (not approved)
Backtest on real option bars: pre-registered fixed-dollar and percent targets for AUTO and ORB15 entries, with and without the current stops, bid/ask fills, dev/holdout split.
