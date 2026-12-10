# AUTO entry ideas (saved for later), 2026-12-10

James, 2026-12-10, after bt56/bt57 showed the AUTO entries lose on real option prices: "keep and monitor but also give me ideas for better entries to save for later".

Status: IDEAS ONLY. Nothing here is a spec, a test or a change. Each idea needs James's yes, then a frozen spec (docs/STUDY_PROCESS.md) before any data is read for it. AUTO books stay live on paper unchanged and are monitored.

## What we know (verified)
- Backtest on real option prices (bt56, 2024-03 to 2026-11, 4,625 trades, $0.01 per leg): AUTO loses -$3.54 per trade in development and -$5.01 in confirmation; both 95% intervals are below zero. 26% winners. No exit tested (16 targets, 4 trails, bt68 fades) turns it positive, so the problem is which trades it takes.
- bt39 (stock prices, 2016-2026): AUTO v1 did not beat random entries.
- ORB15 is the only tested entry with a positive average on real option prices (+$9 per trade, bt27/bt56/bt66), but its interval still includes zero.
- Live paper so far (forward, tiny, NOT evidence): AUTO 72 trades in 9 days +$4.90/trade, 31% winners; AUTO-2 7 trades +$17.40; AUTO-1a 15 trades +$4.10; AUTO-3 43 trades -$7.20. Hints only (each group under 20 trades): entries 10:00-11:00 ET +$35.70 (9 trades) and 12:00-13:00 +$43.40 (10), while 11:00, 13:00 and 14:00 lost; all 7 trades with 5 signals agreeing lost (-$27.40 avg); calls +$8.20 vs puts +$1.20.

## Ideas, cheapest to test first
Most can reuse the bt56 harness (real option bars, same costs, same dev/confirmation split). Each must also beat random entries at the same times, as bt39 required.

1. **Trade with ORB15, not against it.** Take an AUTO signal only after the ORB15 breakout of the day and only in its direction. It uses the one entry with a positive record as a regime filter. Cheap: both are already simulated on the same days.
2. **Time window.** Test entries by hour of day on the 4,625 backtest trades (bt56 rows need the entry minute added). Choose the window on development only, then check it on confirmation. The live hint (10-11 and 12-13 better) is too small to trust alone.
3. **Skip the most stretched signals.** "5 agree" lost every live trade: maybe the move is already spent. Test a cap on agreement or on the existing `ext` (stretched) flag, which the signal board already computes.
4. **Pullback entry instead of chasing.** Wait for the price to come back to the broken level, VWAP or the 9-EMA after the signal, and enter there; skip the trade if it never comes back within N minutes. A better entry price matters a lot on 0DTE options.
5. **Trend-day filter.** Trade only on days that show trend: the first hour's range above its 20-day median, the price on one side of VWAP for 30+ minutes, or the ORB15 range broken. Skip choppy days, where most stock stops and break-evens happen.
6. **Fewer, better trades.** First signal per ticker per day only, or stop a ticker after its first loss. The data has many repeat entries on the same day.
7. **Higher-timeframe agreement.** Require the 15-minute trend (and/or the prior day's close vs open) to point the same way as the 1-minute signal.
8. **Option-side filters.** Skip entries when the spread is over X% of the mid or the premium is far above the day's typical one for that strike distance; or choose a strike one step in the money (higher delta, less decay). bt56 already skipped 79 trades for a premium over $400.
9. **Reverse check (diagnostic only).** Simulate the opposite direction on the same signals. If the opposite also loses, the cost and option decay are the problem; if it wins, the signal is real but backwards. Not a trading idea on its own.

## Suggested order
1 and 2 first (no new data download, one study each), then 3 and 6 (also on cached data), then 4, 5, 7 and 8 (some need new option bars). Re-check the live AUTO books in about 4 weeks (around 2027-01-07, with the next automatic bt69 run, which will also include AUTO trades on real bid/ask paths).
