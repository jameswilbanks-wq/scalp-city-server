# CSK down-day plan (2026-12-11) - read-only analysis and proposal, NOTHING changed live

James, verbatim: "can you dig deep with your advisor and figure out a highly intelligent plan to limit the down days. that is what i want. you figure it out". Context: the CSK call-spread book (the conversation before it was about trading CSK with real money on Moomoo). No rule, size or limit changed. Every item under "Proposed" needs James's yes.

## 1. What the data says (verified: re-scored from kv bt43 rows with the live rule, 11:00 slot, 3x stop, $0.01 per leg per fill, 670 sessions 2024-03-15 to 2026-12-01, SPY + QQQ one spread each; control matches bt43 V0: $5.41 a day against its $5.40)
- Average over all days: +$5.41 a day (both symbols, slot 1 only). 181 of 670 days lose (27%); 87 days lose more than $100; worst day -$310. Gains $24,041, losses $20,415: the edge is thin.
- SPY and QQQ are one bet: on the 135 days SPY lost, QQQ lost too on 115 (85%).
- The 14 worst days are -$247 to -$310; 13 of 14 had a stop on at least one symbol. The open-to-10:55 move on those days was -0.7% to +0.9%, so the damage starts after the 11:00 decision and is not visible in the morning. That is why morning filters (bt35 F, bt43 K1) did not work.
- Losses do not cluster: the day after a loss of $100 or more loses 28% of the time against 27% otherwise, and averages +$8.85 against +$4.79. After a 3-day loss of $150+ the next day averages +$8.94 against +$5.50 (76 days). A "stop after a bad streak" rule would only skip good days.
- At $0.03 per leg per fill the all-days average is negative (bt43: avgDay03 -$1.87 per symbol per day). The edge does not survive wider spreads, so real fees and fills decide whether it exists.
- Live record is far above history: +$65.56 a day over 9 days (12-01 to 12-11, four spreads a day, simulated) against about +$5 a day in the backtest for slot 1. 9 days is a streak, not an expectation.

## 2. Already tested and failed (do not repeat)
bt35: 14 variants (stop at 2.5x, 2x, 1.5x credit; $75 and $100 caps; stops on the underlying; skip when the morning is up 0.5/0.75/1.0%): none keeps 90% of the average and cuts the worst 5% by 15%. bt43: strike distance scaled to volatility (D1, D2) and skips on morning move, morning range and 10-day range (K1 to K3): none. Dollar-floor stop: exploratory, no. Worst-day stats for each are in docs/EXPERIMENT_LOG.md.

## 3. Why the usual fixes cannot work here
A short call spread loses on one kind of day, an up-trend that starts after 11:00. Nothing known at 11:00 separates that day from a good one (above). A tighter stop cuts the tail but 33-74% of stopped spreads would have recovered, so it also cuts the average. So the lever is not another filter; it is (a) information that arrives after 11:00, (b) other books that win on those days, and (c) size.

## 4. Proposed (each needs James's yes; pass marks fixed before any run)
1. **Size and expectation, no code.** Treat SPY + QQQ as one bet. A bad day is about -$250 to -$310 for the pair per slot; slot 2 can double it. Size the account so one such day, and a few in a month, are survivable. Expect 1 losing day in 4.
2. **Slot-2 study (the one untested lever with real information).** There is no 12:30 backtest (bt36 was never saved: its key was overwritten by a GLD study). By 12:30 the 11:00 spread's path is known. Test: slot 2 alone; slot 2 skipped when the slot-1 spread on the same symbol is already stopped or has reached 2x credit. Needs a fresh Alpaca pull, run as a server one-shot after the close. Pass: fewer losing days AND a smaller worst-5% average in both periods (train before 2026, lock 2026), giving up no more than 10% of the all-days average, positive at $0.03.
3. **Hedge check with other books.** Does ORB15 (or another book) win on CSK's losing days? Compute ORB15 daily P&L on the 181 CSK loss days from the saved ORB15 backtest, if its daily series covers the same days; otherwise note it cannot be answered. The goal doc already shows a 0.02 daily correlation, which is promising but not proof.
4. **Real-cost check before any real money.** Moomoo fees per option contract and fill quality are not looked up here. At $0.03 per leg the backtest is negative; the answer decides everything.

Not recommended: more entry filters, streak breakers, or tighter stops; all are covered by section 2 or the loss-clustering result.

## 5. Limits
Historical, trade prints, not bid/ask; stops fill at the triggering bar (optimistic); losing days are only 27% of days and the worst ones are about 14 days in 670, so any rule rests on a few days. The live +$65 a day is not a forecast. AUTO is the largest drag on the whole portfolio (it loses under every entry filter in bt72); that is a separate decision.
