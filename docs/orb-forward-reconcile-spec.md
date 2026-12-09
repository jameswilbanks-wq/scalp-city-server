# ORB15 forward vs historical reconciliation (`bt59`): spec FROZEN 2026-12-09

Status: FROZEN 2026-12-09. James, verbatim: "we need to find an orb strategy that works so do whatever the best brains think is the way forward." Never edited after a result is seen (a correction is a dated note beside it, or a new study). Read-only research: no live rule, order, sizing or limit change; the ORB15 paper book keeps running unchanged. A live change would need its own spec and his yes. A possible honest outcome is that no ORB rule survives.

James, verbatim, 2026-12-09: "4. yes" (to scoping ORB15) and "yes on orb reframe question". The reframe I proposed: not another stop variant, because bt54 already found every stop/volume variant NOT SUPPORTED, but find out why the forward book (-$1,259 over 24 logged days) looks so different from the historical live-rule baseline (+$8.99 per trade at $0.01 per leg, n=1330, bt27/bt54).

## What is known (checked 2026-12-09, from kv `rec:*` `orbk.trades` and kv `bt54`)
- Forward ORB15 paper book, 2026-11-09 to 2026-12-09: 16 trades on 10 trading days, total -$1,259 (-$1,095 per CONTRACT, about -$68 a trade, because the two 12-08 trades were 5 contracts each and all others 1), -$52 per logged day (24 days). 12 of 16 ended at the premium stop (75%), 2 at break-even, 2 winners (+$263 per contract on 11-17, +$74 per contract on 12-08). The -$575 on 12-08 was 5 contracts stopped at -52% of premium (ask 2.23, exit bid 1.08): not a gap.
- Historical L0 exit mix (bt27): premium stop 41% of exits (avg -$86.56), break-even 25%, target 22%, time 8%, underlying stop 4%. The historical premium stop was scanned on CLOSED 1-MINUTE OPTION TRADE-PRINT BARS; the live book applies it to the live BID. Forward premium-stop share 75% vs 41% is the main suspect for the gap.
- Where the logged fields exist (12-09, two trades) the P&L at the mid price (`mktPnl`) and the real P&L differ by only $6 to $9 per trade. Friction on those two is small next to the loss itself. Earlier trades did not log it.
- Historical baseline L0 (bt54, SPY and QQQ, 2024-03-01 to 2026-11-11, 670 sessions each): +$8.99 per trade at $0.01 per leg, +$4.99 at $0.03, built on real 0DTE option TRADE PRINTS (no historical bid/ask), entry at the next 5-minute open after a 15-minute close beyond the range. bt54's own spec says L0 is thin: its config came from a grid of about 24 variants, and drop-best-5 cut it to roughly $3 to $5 a trade.
- The live ORB15 rules were not constant over the forward window (the `fast` entry path and the `orbV` tag appear from 12-08; earlier rows have `via` empty). Rule versions are not recorded per trade.

## Questions
1. Is the forward result inside what the historical L0 trades would produce by chance for 16 trades (sampling noise), or outside it?
2. Day by day, does the study's L0 replay take the same trades as the live book (same symbol, direction, entry within 5 minutes), and where it does, why do the prices and outcomes differ (entry timing, ask vs trade print, exit rule or version)?
3. Of the forward loss, how much is execution (spread and fill delay) and how much is the trade outcome itself?

## Method (frozen once approved)
- Part A, chance check (per contract; forward trades are divided by qty): from the saved L0 per-trade list (bt54 rows, $0.01 per leg), draw 16 trades at random with replacement 10,000 times (seed 59595) and report the share of draws with an average at or below the forward average, and at or below the forward average without the best and without the worst forward trade. Also repeat with draws of 16 from the dev-period trades only. If bt54 stored no per-trade rows, the harness recomputes them with the same imported functions (`simTrade`, `scan` from `studies/study_orb_exit.js`) and the control gate from bt54 (trade count within 3 and average within $0.50 of the saved L0 column) must pass first, otherwise Part A is unverified.
- Part B, matched replay: run the bt54 L0 replay on every forward trading day (2026-11-09 to the last day before the run). For each live trade list: day, symbol, direction, live entry time and premium, replay entry time and premium, live exit reason and P&L, replay exit reason and P&L. Count days where live and replay agree on whether a trade happened. No rule is changed; mismatches are listed, not fixed.
- Part B2, stop trigger (frozen addition): for every forward trade that has a saved bid/ask path (kv `path:YYYY-MM-DD`, exists from 2026-11-30, so currently the four trades of 12-08 and 12-09 and all later ones), find the minute the -50% premium stop would first fire (a) on the live bid path as the book does, and (b) on closed 1-minute option trade-print bars as bt27 does. Report per trade the two minutes, whether (b) ever fires before the real exit, and the P&L each would give. Descriptive; no rule changes. If (a) fires clearly earlier or far more often than (b), the historical baseline did not model the live stop, which is the leading explanation of the gap.
- Part C, friction: from forward trades that log `signalAsk`, `entryAsk`, `fillInMs`, `spreadIn`, `trigBid`, `exitBid` and `mktPnl` (from 12-09 on, growing daily), report signal-to-fill slippage, spread paid in and out, and mid-price P&L minus real P&L. Descriptive only; it grows as days are added.
- Everything is reported for all trading days, including no-trade days as zero, with the sample size next to every number.

## Decision rule (frozen once approved)
- Part A: if fewer than 5% of draws are at or below the forward average, the forward book is OUTSIDE historical chance and the question becomes a version, fill or data difference (Parts B and C). If 5% or more, the gap is CONSISTENT WITH CHANCE at n=16 and no change is justified by it.
- Nothing in this study proposes a trading change. A change would be a new spec with its own holdout.

## Stated unknowns
- Replays use trade prints, not quotes, so they cannot show the true cost of crossing the spread on the replay side.
- The live rule version per forward trade is not stored; early rows may follow older rules. Part B will show, not fix, that.
- 16 forward trades is a small sample, 10 days, and 4 of them (the ones with a bid path) can be used for Part B2 today.
- bt54 stopped at 2026-11-11, so days after it are new to the harness and need option prints fetched.

## Build (after approval only)
`studies/study_orb_reconcile.js` (pure functions, new), `tools/run_orb_reconcile_local.js` or a lazy Render launch like bt54 if option prints must be fetched from Alpaca, `test/orb_reconcile.test.js`, results in kv `bt59`, notes item, and a docs entry. Spec pushed before or with the code that reads it.
