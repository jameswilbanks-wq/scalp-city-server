# 9AM sweep study (bt58) — spec FROZEN 2026-12-09 before any data was read

James, verbatim, 2026-12-09: "1. just means the first hour of trading so 9.30-10.30 2. yes, both directions 3. no 4. both ... go" (answering the questions in docs/9am-spec-DRAFT.md, after "build this strategy out for us to create a new book called 9am. make sure and build out the steps and the entry, stop lose, and take profit").

## The source, as stated (unverified claim from a promotional reel)
@massimotsr (instagram.com/reel/Dgu_RE9OK_z and /reel/DgsZuQ9vA2r): mark the first-hour ("9am") candle's high and low, wait for price to sweep one side and come back, wait for a fair value gap or swing break, enter on the pullback into the gap, stop beyond the sweep, target the other side. The reel shows one chosen winner. The full rules are in a DM guide that was not available; the rules below are our reading (docs/9am-spec-DRAFT.md). **The study tests our reading, not the creator's system.**

## Question
On SPY and QQQ, does the rule below (our reading of the 9AM sweep) have a positive mean net R on the underlying, in dev and in holdout, after costs?

## Data
Regular-session 1-minute bars, SPY and QQQ, from the cache `harness_local/vwapwave/cache/bars_<SYM>_<YEAR>.json.gz` (SIP feed, raw, 09:30-16:00 ET, already downloaded for bt55; this study reads it and downloads nothing). Dev 2021-01-01 to 2024-12-31. Holdout 2025-01-01 to 2026-12-04, opened once, for the primary rule only, after the primary rule and all variants are run on dev. Sessions with fewer than 380 minutes and the listed half days are excluded as in bt55. UNKNOWN until run: how many sessions the cache has and how many have a signal.

## Rule (primary arm A1)
All times ET, minute of the day. A bar is complete when its minute has ended.
1. **Candle.** H and L = highest high and lowest low of the bars 09:30-10:29 (minutes 570-629). At least 55 of the 60 bars must exist. Skip the day if (H-L)/last close of the candle is under 0.15% or over 0.80%.
2. **Sweep.** From 10:30 (minute 630) until 11:59: a bar whose high is at least 1 cent over H (low at least 1 cent under L) starts a sweep. It counts only if a bar closes back at or inside H (L) within 5 minutes, the start bar included. S = the highest high (lowest low) from the start bar to that return bar. Price that stays beyond the level for 5 minutes is a breakout and that side is dead for the day. The first completed sweep of the day, on either side, is the trade's side: a high sweep sells (short), a low sweep buys (long).
3. **Displacement.** The swing is the lowest low (highest high for a long) of the three bars ending at the return bar. Displacement = the first later bar, within 15 minutes of the return bar, that closes below the swing (above it for a long).
4. **Zone.** With A the bar before the displacement bar D and C the bar after it: short: a gap exists when A.low > C.high, zone edge = C.high; long: when A.high < C.low, zone edge = C.low. No gap: edge = the midpoint of D's range. The zone is known only when C is complete.
5. **Entry.** The first bar after C (up to 15 minutes after D, and before 12:00) whose range reaches the edge (high at or over it for a short, low at or under it for a long). Entry price = the edge.
6. **Stop** = S plus 2 cents (short) / minus 2 cents (long). Skip the trade if the stop is more than 0.30% of the entry price away.
7. **Target** = L (short) / H (long). Skip if the target is already behind the entry, or reward over risk is under 1.5.
8. **Exit.** Stop if a bar's high reaches it (short; mirror for long); target if a bar's low reaches it. A bar that reaches both counts as the stop. Otherwise the close of the 12:59 bar (minute 779).
9. One trade per symbol per day. R = (entry-exit)/(stop-entry) for a short, mirrored for a long.

## Cost
2 cents a share round trip is the primary figure, in R as 0.02/risk. Also printed at 6 and 12 cents as stand-ins for option friction. A pass at 2 cents that is negative at 12 cents is not evidence the idea can be traded with options.

## Arms (every one is run and reported; failures included)
- **A1 (primary):** the rule above.
- **A2:** candle 09:30-09:59 only (minutes 570-599), sweep window from 10:00. Everything else the same.
- **A3:** no gap needed: edge is always the midpoint of D.
- **A4:** stop buffer 5 cents.
- **A5:** target = 70% of the way from the entry to the other side of the range.
- **A6 (control, not a strategy):** the same entries and the same stop and target distances, but the opposite side (a high sweep bought, a low sweep sold). If A1 beats nothing but A6 is as good, the sweep adds no information.

## Pass rule (A1, SPY and QQQ pooled)
SUPPORTED only if all hold: (1) at least 100 trades in dev and in holdout, else INCONCLUSIVE; (2) mean net R above 0 in dev and in holdout; (3) dev mean net R at least 0.03 above A6's, and the 95% day-clustered bootstrap interval (2,000 resamples, seed 58585) of A1 minus A6 above 0 in dev, with a positive point estimate in holdout; (4) mean net R still above 0 after dropping the best 5 trades, in both periods. Report also the average dollars per all trading days at 1 share (no-signal days count as zero), SPY and QQQ separately and pooled. A pass means "not rejected on underlying prices". It does not establish options profit.

## Prior expectation
Likely to fail or be inconclusive: it is a discretionary pattern coded into rules, with several free parameters chosen by reading a reel. The forward paper book (docs/9am-spec-DRAFT.md, key `am9k`) is a separate record and is not the evidence for this study.

## Not claimed
No claim about the creator's real system, about options P&L, or about any day-by-day profit. Nothing here changes any other book.

## Stated limits
Bars are 1-minute, so the order of events inside a minute is unknown (same-bar stop and target count as the stop; an entry bar that also reaches the stop is checked from the next bar on). No pre-market bars. Entry at exactly the edge assumes a fill there. Option prices are not in this study.

## Note 2026-12-09, at harness build, before any data was read
Arm A5 keeps A1's trade filter: reward over risk (rule 7) is measured to the full-range target, and only the profit-taking level moves to 70%. Otherwise the filter would remove most of A5's trades and A5 would not be comparable with A1. The live book uses the full range, so it is unaffected.
