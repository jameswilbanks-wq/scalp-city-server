# ORB15 option-exit grid and momentum-fade study (`bt66`) - FROZEN 2026-12-10

James, verbatim, 2026-12-10: "if a trade is up 88% we need to have some sort of trailing stop. the loss on this is huge at this point (the open trades). or we need another strategy because waiting for it to fall all the way back to zero is ridiculous", then "why don't you run a test of all the trades and what would have been the best exit strategy with the most gains. run a variety of %. but also, look at some sort of indicator that would show that the momentum is dying and it's better to just sell now instead of wait for a trailing stop."

Status: **FROZEN 2026-12-10 (James: "freeze and build and test")**, written before any bt66 data was read. Research only: no order, book, rule or sizing change. Paper only. Never edited after a result (a correction is a dated note or a new study). Section 8 fixes the interpretations before the run.

## 1. What is already known (verified, from `bt27`, EXPERIMENT_LOG 2026-11-20)
- `bt27` ran L0 (live ORB15 rules) and V1-V9 on 1,330 trades, SPY and QQQ, Mar 2024 to 2026-11-11, real same-day option prices. **No variant beat L0.** The three premium exits tested: V3 lock to entry at +30% (not better), V4 lock at +50% (-$3.82 per trade vs L0, significantly worse), V5 trail to 50% of peak gain after +25% (-$6.39 per trade, significantly worse).
- L0: avg +$8.99 per trade at $0.01 per leg, +$4.99 at $0.03. Exit mix: premium stop 41% (avg -$86.56), breakeven 25% (-$23.42), target 22% (+$201.66), time 8% (+$127.06), underlying stop 4% (-$60.64). Without the premium stop the same trades average -$87.37 with 9% winners: the stop is not what loses money, the entries are.
- Why a trail lost: ORB winners are few and big (the target trades average +$202). A trail cuts them short more often than it rescues the trades that peak and fade.
- Live forward paper (Nov 11 to Dec 10, 18 closed ORB15 trades): 2 winners, 16 losers; 11 of the 16 never reached +40%. Peak-only arithmetic (not a path replay) suggests a +40% / 40% trail would have rescued 2 trades and risked one winner. That is a small sample and is NOT evidence against `bt27`.
- Unknown: whether a different arm/give-back combination, a partial sell, or a momentum-fade signal beats L0. `bt27` tested only three premium exits. Whether the bid, not the trade price, would have filled the exits (live sells at the bid).

## 2. Question (one primary comparison)
Does any exit in the grids below beat L0 (live ORB15 exits) per trade, in all four symbol x period cells, after costs? Secondary: how much of the available move does each capture (diagnostic only).

## 3. Data
- The `bt27` entries (same signals, `study_orb_exit.js` imported, not re-implemented), 1-minute option bars, plus 1-minute SPY and QQQ bars for the momentum signals. Rows from kv `bt27p` give the L0 control.
- Periods as `bt27`: development 2024-03 to 2025-12; confirmation 2026-01 to 2026-11-11 (not an untouched holdout, as in `bt27`). Sessions from 2026-11-12 are forward paper and are reported separately and descriptively.
- Costs: $0.01 and $0.03 per leg per contract, as `bt27`. Entry price = open of the entry-minute bar. Exit on a CLOSED 1-minute bar (bar.t + 60 s), price = that bar's close. Stated limit: trade prices, not live bid/ask; the live book sells at the bid, so real results are lower. The live forward rows measure the real spread.

## 4. Variants (all keep the live underlying stop, the -50% premium stop and the 15:30 flat; they ADD an exit)
Grid A, premium trail (peak = highest closed-bar close since entry): arm at +20, +30, +40, +50, +75, +100%; exit when the close gives back 20, 30, 40 or 50% of the peak gain. 24 cells.
Grid B, fixed profit take: sell everything at +30, +50, +75, +100%. 4 cells.
Grid C, partial: sell half at +50% (or +75%), trail the other half with the best Grid A give-back on dev only. 2 cells.
Grid D, momentum-fade (each active only once the option is up at least +20% from entry; one signal at a time, plus one combination of the best two on dev):
  D1 two consecutive 1-minute underlying closes against the trade direction.
  D2 underlying 1-minute close back through the 9-period 1-minute EMA against the trade direction.
  D3 option stall: no new high close for 5, 10 or 15 minutes after the peak (3 cells).
  D4 1-minute RSI(14) of the underlying leaving its extreme (calls: crosses down through 70 after being above it; puts: up through 30).
  D5 volume fade: 1-minute volume under 50% of its prior 10-bar average for 3 bars in a row.
Reference (not a variant): the oracle exit at each trade's peak close. It is hypothetical and unattainable; it only shows the ceiling of what any exit could capture.
Total about 40 variants; every one is reported, failures included.

## 5. Criteria, fixed in advance (same shape as `bt27`)
1. Variant avg per trade minus L0 avg per trade >= $5 in all four symbol x period cells at $0.01 per leg.
2. Pooled paired-by-day bootstrap 95% interval of that difference excludes zero (2000 resamples, fixed seed).
3. Pooled average after dropping the variant's best 5 trades is above zero.
4. Criterion 1 repeated at $0.03 per leg.
5. At least 100 trades per cell.
Selection guard: with about 40 variants one will look good by luck. Parameters are chosen on development only and judged on confirmation; a variant that passes only because it was the best of the grid in-sample is reported as exploratory, not SUPPORTED. Verdict per variant: SUPPORTED, NOT SUPPORTED, INCONCLUSIVE.

## 6. Outputs
kv `bt66` once (rows saved for re-checks), plus an EXPERIMENT_LOG entry: grid table (avg per trade, win rate, worst, per cell), average per all trading days, comparison with the oracle ceiling, the live forward trades listed separately. Nothing changes automatically; any ORB exit change is James's decision.

## 7. Not tested
Entries, sizing, the -50% stop level, other books. AUTO has its own exit studies.

## 8. Interpretations fixed before the run (2026-12-10, before any bt66 result existed)
1. Every variant ADDS an exit to L0. L0's exit price and time come from the `bt27` control exactly as `study_profit_target.js` `orbTrade` builds it (premium stop, underlying stop, +0.5R break-even, target, 15:30 flat). A variant is checked on each CLOSED 1-minute option bar from the entry bar until L0's exit time; if it fires first it sells at that bar's close, otherwise the L0 result stands.
2. Peak = highest closed-bar close since entry, starting at the entry price, and a bar's own close counts for its peak and for the trigger.
3. Grid A fires when peak >= entry x (1 + arm) and the close <= peak - giveback x (peak - entry). Grid B fires at the first close >= entry x (1 + take).
4. Grid C (per contract): half sells at the first close >= +50% (C1) or +75% (C2); the other half exits at the Grid A cell with the best pooled development average at $0.01 per leg, chosen once on development rows only. If that cell fires before the half-sale, the whole position leaves there. Result = 0.5 x half-sale + 0.5 x Grid A result when the half-sale came first, else the Grid A result.
5. Grid D "active once up at least +20%": the signal counts only when the CURRENT closed option bar's close is >= entry x 1.2. Signals use the underlying 1-minute bar with the same open time as the option bar. D1: two consecutive closes against the trade direction (each lower than the one before for a call, higher for a put). D2: close crosses from the favourable side of the 9-period EMA (seeded with the day's first close) to the other side. D3: bars since the last new peak close >= N (5, 10, 15). D4: Wilder RSI(14) from the 9:30 bar; call: previous > 70 and now <= 70; put: previous < 30 and now >= 30. D5: volume < 50% of the mean of the previous 10 bars for 3 bars in a row. D6: whichever of the two D signals with the best pooled development average fires first (chosen on development rows only).
6. The underlying 1-minute bars are the cached `harness_local/sig/cache` files (dividend-adjusted, feed as cached); the signals above are scale-free, so adjustment does not matter. Volume feed is whatever those files hold (unknown, stated).
7. Oracle = highest option close between entry and L0's exit, gross $ per contract. Reference only, never a verdict.
8. Criteria use `bt27`'s arithmetic: criterion 1 and 4 compare each cell's average with L0's average in the same cell ($5 margin; $0.01 and $0.03 per leg); criterion 2 uses ALL development and confirmation rows pooled with sessions as the resampling unit (2000 resamples, fixed seed) and needs the lower 95% bound of the difference above zero; criterion 3 is the pooled average after dropping the variant's best 5 trades at $0.01; criterion 5 counts trades per cell. Variants chosen on development (the best Grid A cell, the best two D signals) are flagged `selectedOnDev`.
9. Control gate: L0 must reproduce the four `bt27` cells (trade count within 3, average within $0.50, same table as `study_profit_target.js` `BT27`). If it does not, every result is reported as unverified.
10. Forward paper (sessions from 2026-11-12, 18+ live ORB15 and ORB15-2 trades) is listed separately and descriptively, never pooled.
11. Runs locally after 16:15 ET with market-data GET requests only (`tools/run_orb_exit_grid_local.js`); James supplies the data keys in his own window. Result file `harness_local/orb_exit_grid/bt66.json`, then saved to kv `bt66` by James's say-so.
