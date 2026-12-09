# ORB15 forward vs historical reconciliation (proposed `bt59`): DRAFT for James's approval, 2026-12-09

Status: DRAFT. Not frozen, nothing built. It becomes FROZEN only when James says so, and is never edited after a result is seen. Read-only research: no live rule, order, sizing or limit change. A live change would need its own spec and his yes.

James, verbatim, 2026-12-09: "4. yes" (to scoping ORB15) and "yes on orb reframe question". The reframe I proposed: not another stop variant, because bt54 already found every stop/volume variant NOT SUPPORTED, but find out why the forward book (-$1,259 over 24 logged days) looks so different from the historical live-rule baseline (+$8.99 per trade at $0.01 per leg, n=1330, bt27/bt54).

## What is known (checked 2026-12-09, from kv `rec:*` `orbk.trades` and kv `bt54`)
- Forward ORB15 paper book, 2026-11-09 to 2026-12-09: 16 trades on 10 trading days, total -$1,259, average -$79 a trade, -$52 per logged day (24 days). 12 of 16 ended at the premium stop (-$93 to -$127 each, plus one -$575 on 12-08), 2 at break-even (-$76, -$38), 2 winners (+$263 on 11-17, +$370 on 12-08).
- Where the logged fields exist (12-09, two trades) the P&L at the mid price (`mktPnl`) and the real P&L differ by only $6 to $9 per trade. Friction on those two is small next to the loss itself. Earlier trades did not log it.
- Historical baseline L0 (bt54, SPY and QQQ, 2024-03-01 to 2026-11-11, 670 sessions each): +$8.99 per trade at $0.01 per leg, +$4.99 at $0.03, built on real 0DTE option TRADE PRINTS (no historical bid/ask), entry at the next 5-minute open after a 15-minute close beyond the range. bt54's own spec says L0 is thin: its config came from a grid of about 24 variants, and drop-best-5 cut it to roughly $3 to $5 a trade.
- The live ORB15 rules were not constant over the forward window (the `fast` entry path and the `orbV` tag appear from 12-08; earlier rows have `via` empty). Rule versions are not recorded per trade.

## Questions
1. Is the forward result inside what the historical L0 trades would produce by chance for 16 trades (sampling noise), or outside it?
2. Day by day, does the study's L0 replay take the same trades as the live book (same symbol, direction, entry within 5 minutes), and where it does, why do the prices and outcomes differ (entry timing, ask vs trade print, exit rule or version)?
3. Of the forward loss, how much is execution (spread and fill delay) and how much is the trade outcome itself?

## Method (frozen once approved)
- Part A, chance check: from the saved L0 per-trade list (bt54 rows, $0.01 per leg), draw 16 trades at random with replacement 10,000 times (seed 59595) and report the share of draws with an average at or below the forward average, and at or below the forward average without the single -$575 trade. Also repeat with draws of 16 from the dev-period trades only. If bt54 stored no per-trade rows, the harness recomputes them with the same imported functions (`simTrade`, `scan` from `studies/study_orb_exit.js`) and the control gate from bt54 (trade count within 3 and average within $0.50 of the saved L0 column) must pass first, otherwise Part A is unverified.
- Part B, matched replay: run the bt54 L0 replay on every forward trading day (2026-11-09 to the last day before the run). For each live trade list: day, symbol, direction, live entry time and premium, replay entry time and premium, live exit reason and P&L, replay exit reason and P&L. Count days where live and replay agree on whether a trade happened. No rule is changed; mismatches are listed, not fixed.
- Part C, friction: from forward trades that log `signalAsk`, `entryAsk`, `fillInMs`, `spreadIn`, `trigBid`, `exitBid` and `mktPnl` (from 12-09 on, growing daily), report signal-to-fill slippage, spread paid in and out, and mid-price P&L minus real P&L. Descriptive only; it grows as days are added.
- Everything is reported for all trading days, including no-trade days as zero, with the sample size next to every number.

## Decision rule (frozen once approved)
- Part A: if fewer than 5% of draws are at or below the forward average, the forward book is OUTSIDE historical chance and the question becomes a version, fill or data difference (Parts B and C). If 5% or more, the gap is CONSISTENT WITH CHANCE at n=16 and no change is justified by it.
- Nothing in this study proposes a trading change. A change would be a new spec with its own holdout.

## Stated unknowns
- Replays use trade prints, not quotes, so they cannot show the true cost of crossing the spread on the replay side.
- The live rule version per forward trade is not stored; early rows may follow older rules. Part B will show, not fix, that.
- 16 forward trades is a small sample. The -$575 trade on 12-08 is larger than one contract's premium, which suggests more than 1 contract or a gap through the stop; the cause is not verified.
- bt54 stopped at 2026-11-11, so days after it are new to the harness and need option prints fetched.

## Build (after approval only)
`studies/study_orb_reconcile.js` (pure functions, new), `tools/run_orb_reconcile_local.js` or a lazy Render launch like bt54 if option prints must be fetched from Alpaca, `test/orb_reconcile.test.js`, results in kv `bt59`, notes item, and a docs entry. Spec pushed before or with the code that reads it.
