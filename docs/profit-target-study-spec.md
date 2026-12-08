# bt56: sell at a set profit target (spec FROZEN 2026-12-08 before any option data was read)

James, verbatim, 2026-12-08: "Run docs/profit-target-study-handoff.md. Read-only study, don't push until after the close." The handoff and `profit-target-analysis-2026-12-08.md` are the brief. Read-only: no rule, order, limit or sizing change.

Already known when this was frozen: the handoff's analysis of recorded paper trades, and the saved bt27 control averages (used only for the control gate).

## Question
Does selling at a fixed profit target beat each book's current exits?

## Entries (the same for every variant, so the comparison is trade by trade)
- **ORB15**: bt27's entries and option contract, unchanged (SPY, QQQ).
- **AUTO**: signals rebuilt without look-ahead from the cached 1-minute SIP bars (`study_auto.buildSym`), live trigger and room test, one open trade per ticker, 15-minute wait after the control exit, no daily limits. Same-day option at the whole-dollar strike nearest the price, bought at the open of the entry minute; skipped if above $4.00.
- Not replayed for AUTO, so these are not the live book's exact entries: entries before 10:00 ET (the study's levels use the 9:30-10:00 range, which would be look-ahead), early-session entries, the SPY/QQQ combined cap, live quote filters.
- AUTO v2 and v3 are not tested: no order-book history exists.

## Exits
- **Control**: ORB15 = bt27 L0 (live rules with the -50% premium stop, out by 15:30). AUTO = the live exit function (+100% target, 30% stop, give-back, break-even, trend flip, no progress), the stock stop against each 1-minute bar's low or high, out at 15:59 (live holds to 16:14).
- **Targets**: $10, $20, $30, $50, $100 per contract, and 10%, 25%, 50% of the premium paid.
- **(a) added**: control, except sell at the first closed 1-minute option bar whose close reaches the target, if that comes no later than the control exit. A stop on the same bar goes first.
- **(b) replacing**: only the target, a -50% premium stop (both books, as the handoff says; AUTO's own is 30%) and the flat time.
- 8 targets x 2 modes = 16 variants per book, 32 in all.

## Prices and costs
Option 1-minute TRADE bars (Alpaca). There is no historical bid/ask here: a fill is the bar's close, less $0.01 per leg (2 legs), with $0.03 per leg beside it as the stress case. A target fills at that close, which can be above the target; a stop likewise fills at its close.

## Periods
2024-03-01 to 2026-11-11 (bt27's). Dev = before 2026-01-01, holdout = 2026. Never pooled for the verdict.

## Pass rule (each book and variant)
SUPPORTED only if, at $0.01 per leg, the average per trade is above zero AND above control in all four symbol x period cells, with at least 100 trades in each. Under 100: INCONCLUSIVE. Otherwise NOT SUPPORTED. A pass only makes a candidate for forward paper. 32 variants are tried, so a lone pass deserves suspicion.

## Reported (descriptive)
Per trade and per trading day (days without a trade count as zero), 95% interval (resampling days) of the average and of the difference from control, profit factor, average without the best 5 trades, worst day, the $0.03 stress. +$400 days at 1 contract, and if the per-day average is positive the number of contracts that would average $400, the premium that ties up, and the worst day at that size.

## Control gate
ORB15 control must match saved bt27 L0 per cell: count within 3, average within $0.50. If not, every result is unverified.

## Not claimed
Hypothetical history on trade prices. Not profits, not fills.
