# Bollinger squeeze-breakout study (bt51) — spec FROZEN 2026-12-06 before any data was read

James, verbatim, 2026-12-06: "this is a bollinger band strategy. can you review and build" (a reel screenshot of six rules). Then, to Claude's two questions: parameters "Claude proposes, you approve (Recommended)"; scope "SPY, 5-minute bars (Recommended)". After reading the draft: "approved, build it". Frozen on that approval; the draft was not changed except this title, this paragraph and the "Implementation details" section below, all written before any data was read.

The reel's rules as shown (an unverified claim from a promotional reel; every number is "per system settings" and none was given): wait for a squeeze (bands tighter than usual for a run of candles); then a candle that CLOSES outside the bands (wicks do not count); close above the upper band buys, below the lower band sells, entered at market after the close; fixed-distance stop, target a fixed multiple of the stop; close at a time limit if neither is hit; one position at a time. The numbers below are Claude's proposal, chosen BEFORE any data was read, from common defaults. They are not the reel's.

Research only. Reads Alpaca SPY bars (feed `iex`, the bt45/bt50 loader family); writes kv `bt51` once. No order, book, rule, limit or sizing change. A live or shadow book would need its own spec and James's explicit yes. Not the same as earlier Bollinger tests: the display signal (`src/signals.js`, `signal-confluence-results.md`) and the bt47 F4 fade were MEAN-REVERSION (fade a close outside the bands). This study tests the BREAKOUT direction after a squeeze, which has not been tested here.

## Question
After a Bollinger squeeze, does entering in the direction of a 5-minute close outside the bands beat entering at an ordinary bar in the same time window, with the same stop, target and time exit, by enough that the rule's mean net result per trade is positive after the stated cost?

## Data (frozen on approval)
- SPY 1-minute bars, feed `iex`, adjustment `split`, 2024-03-01 to 2026-12-01 (the bt45/bt50 range), regular session 09:30 to 16:00 ET, aggregated to 5-minute bars (open = first, high = max, low = min, close = last, a bar exists if it holds at least one 1-minute bar).
- Dev = sessions before 2026-01-01; holdout = 2026-01-01 and later. Reported separately, never pooled for a decision. Forward-paper does not exist for this rule and is not part of this run.
- Stated unknown: IEX volume is a small share of consolidated volume, so bar highs, lows and closes can differ from the consolidated tape. Not measured.

## Indicator (frozen)
- Bands: mean and population standard deviation of the last 20 five-minute closes including the current bar; upper = mean + 2 SD, lower = mean - 2 SD (the same arithmetic as `bollinger()` in `src/signals.js`). Bandwidth = (upper - lower) / mean.
- Indicators use only bars of the SAME session (no band window crosses an overnight gap), so the first bar with a full 20-bar window is bar 20 of the day.
- Squeeze at bar k = bandwidth(k) <= the 20th percentile of the previous 100 valid bandwidth values (valid values from earlier sessions count; the current bar is not in its own reference). A signal needs a squeeze on each of the 6 bars before the signal bar, so the first possible signal bar is the 26th of the day (about 11:35 ET).

## Signal and trade (frozen)
- Signal bar t: close(t) > upper(t) = LONG; close(t) < lower(t) = SHORT. Wicks do not count; only the close. Signals from 11:35 to 14:30 ET (signal bar start time).
- Entry = open of bar t+1 (the market entry after the close). Stop = 0.20% of the entry price, rounded to the cent. Target = 2 x stop. Time limit = 12 bars (60 minutes) after the entry bar opens: exit at the close of that bar. Hard flat: no trade is held past the 15:55 bar close.
- If the stop and the target are both inside one bar, the STOP is assumed hit first (conservative). Stop and target fill at their prices (no gap slippage modelled; stated as optimistic for stops).
- One position at a time: a signal that fires while a trade is open is ignored (counted). A trade is excluded and counted if any 5-minute bar is missing between the start of its 20-bar window and its exit.
- Shorting is assumed available at no extra cost (stated assumption).

## Outcome (primary, frozen)
- Result in R = (exit - entry) x side / stop distance, where side is +1 long, -1 short. Gross R is always printed beside net R.
- Stated cost assumption (NOT an outcome): 2 cents per share round trip. At a stop of about 120 cents this is about 0.017 R. The break-even cost (cost per share at which the mean result is zero) is also printed, so the reader can swap in a different assumption.

## Control (frozen, part of the primary comparison)
For every eligible bar in the same 11:35 to 14:30 window (all days, not only signal bars), enter both a long and a short with the same stop, target, time exit and rules. The control mean is the average over both sides, so market drift cancels. Control trades are scored with the same cost.

## Primary comparison and pass rule (frozen)
One primary comparison: mean net R per trade of the signal trades minus the control mean, per period.
**SUPPORTED only if ALL hold:**
1. Dev: the 95% CI of (signal - control) is above 0 (day-clustered bootstrap, 2,000 resamples, seed 51515, percentile interval).
2. Holdout: same sign, with a point estimate at least half the dev estimate.
3. All-days average: the mean net result per day in dollars per 100 shares, over ALL sessions in the period (days with no trade count as zero), is above 0 in dev AND in holdout.
**Minimum n:** at least 100 signal trades in each of dev and holdout. If dev has fewer, the verdict is INCONCLUSIVE (not a fail). Verdicts: SUPPORTED (1-3 hold, n ok); NOT SUPPORTED (dev n ok and any of 1-3 fails); INCONCLUSIVE (n too small in dev, or dev passes and holdout n is too small).

## Reported, descriptive only (no decisions from these)
Per period and side: trades, excluded and ignored counts, mean gross and net R, share winners, exit-reason mix (stop, target, time, end of day), average hold in bars, trades per day, by hour. Squeeze-run length of each signal. Days skipped and why. The control by side. Sensitivity grid, every cell printed, none used in the verdict: squeeze percentile {10, 20, 30}, squeeze run {4, 6, 8}, stop {0.15, 0.20, 0.30}%, target multiple {1.5, 2, 3}, time limit {6, 12, 24} bars (one factor changed at a time from the frozen setting). Output carries SHA-256 of this spec and of the study file.

## Variants (frozen; none added after seeing results)
One frozen setting is the test. Any rule picked from the grid, any other instrument (QQQ), timeframe (1-minute), band length, or an options expression is a NEW numbered study, and since the holdout will have been seen it could only be confirmed on forward-paper data.

## Implementation details (fixed at approval, before any data; they only make the rules above exact)
- Bar index k = 0..77 for 5-minute bars starting 09:30 + 5k minutes. The first signal bar is k = 25 (11:35); the last is k = 60 (start 14:30). The last bar a trade may exit on is k = 76 (15:50 to 15:55), reason `eod`.
- "20th percentile of the previous 100 valid bandwidth values" means: sort those 100 values ascending and take the 20th smallest; squeeze if bandwidth <= that value. Needs 100 prior valid values (carried across sessions, in time order); until then there is no squeeze. The 10th and 30th percentile cells use the 10th and 30th smallest.
- The squeeze run is the 6 bars k-6 .. k-1 before the signal bar k, each with a squeeze flag.
- Time limit 12 bars = bars t+1 .. t+12 (the entry bar is bar 1); exit at the close of bar t+12. Stop and target are checked on every bar from the entry bar on, using that bar's high and low; stop first if both.
- One position: a signal on a bar before the open trade's exit bar is ignored (counted); a signal on the exit bar or later is allowed. A trade excluded for a missing bar occupies nothing.
- Excluded for a missing bar: any 5-minute bar missing among the bars needed up to the exit.
- Control: every bar k from 25 to 60 with bars k and k+1 present, long and short both, same rules, overlapping allowed; mean over all those trades.
- Dollars per 100 shares of a trade = (gross R x stop distance in dollars - 0.02) x 100. The per-day mean divides by ALL sessions in the period.
- Verdict order: dev n below 100: INCONCLUSIVE; dev item 1 or the dev part of item 3 fails: NOT SUPPORTED; holdout n below 100: INCONCLUSIVE; otherwise item 2 and the holdout part of item 3 decide.
- Sensitivity grid cells: the frozen setting plus each listed alternative with the other four settings at the frozen value (11 cells).

## Not claimed
Results describe the past, not a profit. IEX bars, an assumed cost, assumed shorting and stops filled at their price are stated limits. Earlier work (`signal-confluence-results.md`, bt47) found no stock edge at short horizons, so "not supported" is a likely outcome and would be reported as plainly as a pass. Any change to a live book needs its own spec and James's explicit yes.
