# ORB15 premium-stop level study (`bt67`) - FROZEN 2026-12-10 (James: "add 20% and 30% then freeze"), no bt67 data read

James, verbatim, 2026-12-10, to the three follow-up studies offered after bt66 (same grid on AUTO, exit audit on the real bid/ask paths, the -50% premium stop level): "yes to all three".

Status: FROZEN 2026-12-10 (James: "add 20% and 30% then freeze"). Research only: no order, book, rule or sizing change. Paper only. Never edited after a result (a correction is a dated note or a new study).

## 1. Already known (verified, EXPERIMENT_LOG `bt27`)
- L0 (live ORB15, -50% premium stop): 1,330 trades, +$8.99 per trade at $0.01 per leg, +$4.99 at $0.03.
- No premium stop at all (bt27 V1): +$4.66 at $0.03, not significantly different from L0. A -35% stop (V2): +$2.59 at $0.03, worse.
- So: tighter than -50% looked worse, none looked about the same. Untested: -20%, -30%, -40%, and levels between -50% and none.
- Expectation stated before the run: a large improvement is unlikely; the value of the study is to fix the stop level with evidence instead of a guess.

## 2. Question
Does any premium-stop level beat the live -50% per trade, after costs, in all four symbol x period cells?

## 3. Data
Exactly the bt66 data and harness (`studies/study_orb_exit_grid.js`, same 1,330 bt27 entries, same cached 1-minute option bars, same periods: development 2024-03 to 2025-12, confirmation 2026-01 to 2026-11-11, costs $0.01 and $0.03 per leg). The stop is checked as in bt27 (`study_orb_exit.js` `premiumExit`): on a closed 1-minute option bar, exit at its close when close <= (1 - level) x entry. Trade prices, not bid/ask (stated limit, as bt66).

## 4. Variants (only the stop level changes; underlying stop, +0.5R break-even, 1.25R target, 15:30 flat unchanged)
S20, S30, S40, S60, S70, S80 = stop at -20, -30, -40, -60, -70, -80% (S20 and S30 added by James at the freeze). Re-reported for reference (already in bt27): S35, none, L0 = S50. 6 new variants.

## 5. Criteria (same as bt27 / bt66)
1. Variant minus L0 >= $5 per trade in all four cells at $0.01 per leg. 2. Pooled paired-by-session bootstrap 95% interval of the difference above zero (2000 resamples, fixed seed). 3. Pooled average after dropping the variant's best 5 trades > 0. 4. Criterion 1 at $0.03. 5. At least 100 trades per cell. Control gate: L0 must reproduce the bt27 cells (n within 3, average within $0.50). Verdict per variant: SUPPORTED, NOT SUPPORTED, INCONCLUSIVE. Also reported (diagnostic): worst single trade and worst day per level, since a looser stop risks more per trade.

## 6. Output and run
kv `bt67`, EXPERIMENT_LOG entry, all variants listed. Runs locally from the bt66 cache, no new data download (`tools/run_orb_exit_grid_local.js` gains a `bt67` mode). Nothing changes live; a stop change is James's decision.
