# AUTO option-exit grid (`bt68`) - FROZEN 2026-12-10 (James: "add 20% and 30% then freeze"), no data read

James, verbatim, 2026-12-10, to the three follow-up studies offered after bt66 (same grid on AUTO, exit audit on the real bid/ask paths, the -50% premium stop level): "yes to all three".

Status: FROZEN 2026-12-10 (James: "add 20% and 30% then freeze"). Research only: no order, book, rule or sizing change. Paper only. Never edited after a result.

## 1. Already known
- AUTO v1 (`bt39`, stock history, no option prices) FAILED: it lost per trading day after cost in 2016-2023 and 2024-2026 and did not beat random entries. AUTO v2/v3/v1a are live paper variants with no test of their own.
- `bt66` (ORB15, 2026-12-10): none of 38 added exits (trails, fixed takes, partial sells, momentum-fade signals) beat the live ORB exits; every one lowered the average. ORB and AUTO exits differ (AUTO already sells at +100%, -30%, gives back half after +50%, break-even after +15% in v3), so the ORB result does not answer this question.
- OVERLAP FOUND while drafting: `bt56` (profit targets, ORB15 and AUTO) and `bt57` (four AUTO trails) were frozen and built on 2026-12-08 on real option bars but NEVER RUN (no result in EXPERIMENT_LOG, no `harness_local/profit_target`). They already answer the fixed-take and trail part of this question for AUTO. So this study runs AFTER bt56/bt57 and covers only what they do not: the momentum-fade exits and the two removal tests. It reuses bt56's AUTO entries, option picks and cached bars unchanged, so the control is bt56's AUTO control.
- Unknown and stated now: whether AUTO entries have any edge on real option prices at all. If the baseline is negative, a better exit can only make it lose less; the report says so plainly.

## 2. Question
On real same-day option prices, does any added exit beat the AUTO v3 live exits per trade, after costs, in all four symbol x period cells?

## 3. Data
- Entries: exactly bt56's AUTO trades (`studies/study_profit_target.js`; signals from 10:00 ET as bt56, because earlier entries would need the 9:30-10:00 range, which is look-ahead; bt56 section 3). Built from the `bt39` AUTO signals (`studies/study_auto.js`, `src/auto_rules.js`, imported, not re-implemented), SPY and QQQ only (the live list since 2026-11-30), entries until 5 minutes before the close, the v2 limits (no daily entry cap, 1 open per ticker, 15-minute wait per ticker).
- Option: same-day expiry, the strike the live picker would choose (nearest at-the-money in the trade direction, premium at most $400), 1-minute bars from Alpaca (same fetch and cache as bt66). Entry = open of the entry-minute bar; exits on closed bars at the close. Trades whose option has no bars are counted and skipped.
- Periods: development 2024-03 to 2025-12; confirmation 2026-01 to 2026-11-11 (as bt66). Costs $0.01 and $0.03 per leg.
- Stated limits: trade prices, not bid/ask; the stock stop, trend flip and no-progress exits are checked on 1-minute bars, not every 5 s.

## 4. Baseline and variants
- L0 = bt56's AUTO control, which is the AUTO v3 exits in their live order: +100% sell, -30% option stop, after +50% half the best gain given back, break-even after +15%, stock stop, trend flip, no progress after 30 minutes, end of day.
- Variants (each ADDS one exit to L0, as bt66): Grid D the five bt66 momentum-fade signals D1-D5 with the same definitions and the same +20% activation (5); and two REMOVALS to test what is already there: L0 without break-even (= v2) and L0 without the +50% give-back (2). 7 variants. Trails and fixed takes are NOT repeated here (bt56/bt57 cover them).
- Reference: oracle exit at the peak close (ceiling only).

## 5. Criteria
Same five criteria, bootstrap and selection guard as bt66 (sections 5 and 8 of `orb-exit-grid-study-spec.md`), against L0. Control gate: L0 must reproduce bt56's AUTO control cells exactly (same trades, same average). Also reported: L0's own average per all trading days with its bootstrap interval, so the reader sees whether AUTO makes money at all.

## 6. Output and run
kv `bt68`, EXPERIMENT_LOG entry, every variant listed. Local runner `tools/run_auto_exit_grid_local.js`, reading bt56's cache only (no new download), after bt56 has run. Nothing changes live.
