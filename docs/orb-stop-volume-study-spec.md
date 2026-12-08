# ORB15 midpoint stop and breakout-volume filter study (proposed `bt54`): spec FROZEN 2026-12-07

Status: FROZEN 2026-12-07. James, verbatim: "let's add 2r then freeze it, build and test and then push since it's after market hours now." Never edited after a result is seen (a correction is a dated note beside it, or a new study). No live rule, order, sizing or limit changes. A live change would need its own forward test, spec and James's explicit yes.

James, verbatim, 2026-12-07: "ok, now see if there's anything we can use. particularly i'm interested in the skill for entry and exits", then "draft the spec for those two ideas", then the freeze words above (2R added as S3 at his request).

## Where the ideas come from (claims, unverified)
The `day-trader-skill` plugin (github.com/Jakeschincariol/day-trader-skill, v2.0.0, installed by James 2026-12-07; `entry.py`, `exit.py` and the trader-exit SKILL.md were read in full, the other skills were not). Its opening-range plan puts the stop at the range MIDPOINT (default) and the target at 2R, and offers an optional trigger-bar volume check. It ships no backtest; its own worked example is called "close to a coin flip". Its trigger (first completed bar closing above the range high), long-only rule and Yahoo data are NOT tested here; its 2R default target is tested as S3. Overlap checked 2026-12-07: `bt13` tested the range-size buckets, `bt27` tested premium exits, entry-time cutoffs (V6, V7) and a top-decile range filter (V8); a search of `docs/` for "midpoint" and "volume" found no earlier test of either idea here.

## Questions
1. Q1: does moving ORB15's underlying stop from the opposite side of the opening range to the range midpoint improve results?
2. Q2: does requiring a high-volume breakout candle improve results? (S1 to S3)
Both are asked of the LIVE ORB15 rule set only (SPY and QQQ, same-day options).

## Data
- Underlying price: Alpaca IEX 5-minute stock bars, option price: Alpaca 1-minute option bars (real prints), SPY and QQQ, 2024-03-01 to 2026-11-11, exactly as `bt27`. Sessions from 2026-11-12 are excluded (forward-paper period). Same session filter as `bt27` (at least 70 five-minute bars, first three bars present).
- Volume (Q2 only): Alpaca SIP 5-minute bars, volume field only; prices stay IEX so the control reproduces. Checked 2026-12-07 through the paper MCP key for one day: SPY 2024-03-04 9:30 bar v=1,684,468 on SIP against 27,283 on IEX (about 1.6%), so SIP is reachable and IEX volume is a small, noisy share. Whether the SERVER's data key reads SIP history is NOT verified. The harness tests this on its first call; if it fails, Q2 variants are reported "not run" and there is NO fallback to IEX volume (that would change the variable).
- Periods: dev = 2024-03 to 2025-12, conf = 2026-01 to 2026-11-11. The conf period was already used to choose the live config (and `bt27` read it), so it is NOT an untouched holdout and is labelled that way. Real holdout = forward shadow from the freeze date.

## Control and trades
- L0 = the live rules exactly as `bt27` L0: range 9:30-9:44, first 15-minute close beyond it, entry at the next 5-minute open, stop = other side of the range, target 1.25R, stop to entry at +0.5R (underlying-based), flat 15:30 ET, -50% premium stop on closed 1-minute option bars, one trade per symbol per day, entry premium = open of the entry-minute option bar.
- Reuse: the harness imports `simTrade`, `underlying` and `scan` from `studies/study_orb_exit.js` with one added optional parameter (the stop level kept separate from the R used for target and break-even). A test proves that with the parameter unset the result equals `bt27`'s functions on stub data.
- Control gate: L0 re-simulated must match the saved `bt27p` L0 column per symbol and period (trade count within 3, average within $0.50 at $0.01). If not, every result is reported as unverified.

## Variants (frozen; everything not named is identical to L0; five variants, no others)
- S1, midpoint stop, risk rescaled: stop = (range high + range low) / 2. R' = |entry - stop|. Target = 1.25 R'. Break-even trigger +0.5 R'. This is what the plugin's plan does.
- S2, midpoint stop, distances kept: stop = midpoint, but the target PRICE and the break-even TRIGGER price are the same as L0's (1.25R and +0.5R with the original R). Isolates the effect of the closer stop.
- S3, the plugin's default plan: as S1 (midpoint stop, R' rescaled, break-even +0.5 R') but the target is 2.0 R' instead of 1.25 R'. (The plugin has no break-even; keeping it holds S3 to a single difference from S1, the target.)
- VA, plugin-literal volume rule adapted to 15-minute candles: keep a trade only if the trigger candle's volume (sum of its three 5-minute bars, SIP) is at least 1.0 times the opening-range candle's volume (9:30, 9:35, 9:40 bars). Expected to remove most trades because the opening candle carries the auction (the plugin's own text says 1.0 is already a high bar); a result under 100 trades in a cell is INCONCLUSIVE by the rule below, not a failure.
- VB, slot-relative volume: keep a trade only if the trigger candle's volume is at least 1.0 times the median volume of the candle that starts at the same clock minute on the DEV-period sessions of that symbol (computed from dev sessions only, no outcome used). This removes the time-of-day confound that VA has (late candles are always quieter).
Not tested, by choice: ATR stops, other volume thresholds, a 2R target with the original stop. No thresholds are tuned after seeing results.

## Outcome and cost
- Gross dollars per contract per trade, stored per trade; costs applied afterwards at $0.01 and $0.03 per leg per fill (2 legs), as `bt27`. Real fills pay the ask and receive the bid; the live book now logs entry/exit spreads, but they are not used here. Option prices are trade prints, not quotes: no historical bid/ask exists (stated unknown, same as `bt27`).
- Judged at $0.01 per leg; $0.03 shown beside it. L0 itself was +$8.99 per trade at $0.01 and +$4.99 at $0.03 in `bt27` (n=1330), so a variant that gains $5 or more per trade is also positive at $0.03; the absolute average at $0.03 is reported and a variant at or below zero there is labelled "less bad, not profitable".
- Reported for every variant and L0: trades, per-trade average, win rate, profit factor, average per ALL sessions (no-trade and skipped days count as zero), drop-best-5 average, exit mix, 4 chronological blocks, and for VA/VB the share of survivors that enter by 10:45 ET and the dev-period average by relative-volume tercile (descriptive only, not a decision input).

## Pass rule (frozen; per variant, S1, S2, S3, VA, VB; all five required for SUPPORTED)
1. Per-trade average of the variant's trades minus L0's per-trade average on the same cell is at least $5 at $0.01 in all four symbol x period cells. For VA and VB the comparison is survivors' per-trade average against L0's per-trade average over all trades in the cell (per trade, not per session: a filter that removes a positive average mechanically lowers the per-session total, and a negative baseline would flatter a filter; both are avoided).
2. Pooled paired-by-day bootstrap 95% interval of that per-trade difference excludes zero (2000 resamples of days, both symbols together, fixed seed 54, the `bt27` method).
3. Pooled average after dropping the variant's best 5 trades is above zero at $0.01.
4. Criterion 1 repeated at $0.03 (stated: it cannot fail where criterion 1 passes, as in `bt27`; kept so the table is complete).
5. At least 100 trades in every cell after any filter.
Verdict per variant: criterion 5 fails -> INCONCLUSIVE (descriptive only); else any of 1-4 fails -> NOT SUPPORTED; else SUPPORTED. SUPPORTED means a CANDIDATE for a forward shadow spec, never a live change. Five variants are tested at once; a lone pass among five deserves suspicion (multiple comparisons) and is reported with that caveat. All variants and failures are recorded.

## Stated unknowns and limits
- The L0 baseline is itself thin: `bt13`'s config came from a grid of about 24 variants, drop-best-5 cut it to roughly $3-5 per trade, and the conf period is not clean. Beating a fragile baseline by $5 per trade is a high bar by design.
- A midpoint stop is much closer; on 5-minute bars it can be hit by ordinary noise before the break proves itself, and the closer stop also hits the -50% premium stop less often or more often, depending on the day; the study measures the net effect only.
- IEX versus SIP: prices are IEX, volume is SIP; a candle's volume ratio is a trailing, not a real-time, quantity for the 15-minute candle (the candle must close before entry, as in live).
- Same-bar ordering (stop before target inside a 5-minute bar) is copied from `bt27` and is a pessimistic choice for the target.
- Daily results are correlated across days (one market day moves every trade); intervals use day resampling for that reason.

## Build (after approval only)
`studies/study_orb_stopvol.js` (first comment names this spec and the James quote), launched lazily once from `server.js` about 520 s after boot (after bt53's 460 s), saving kv `bt54` (summary) and `bt54p` (trade rows, resumable) with the SHA-256 of this spec and of the study file; a test (control equals `bt27` functions at the unset parameter, S1/S2/S3 stop and target arithmetic, VA/VB ratios on stub bars, verdict rule, launcher text); docs: `docs/README.md` row, `DECISIONS.md`, `EXPERIMENT_LOG.md` after the result, kv `notes`. The push restarts Render: check open positions first (market hours) and push this spec before or with the code. Expected run time similar to `bt27` (about 1,330 option-bar fetches); it competes with the live server for the Alpaca data rate limit, so it runs after hours or at low priority.
