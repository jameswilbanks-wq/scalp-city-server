# Exhaustion (EXH) study (bt74) — spec DRAFT, waiting for James to approve; it becomes FROZEN only when he says yes, and nothing runs before that

James, verbatim, 2026-12-12: "exhaustion run the study" (answering the list of weekend items; earlier: "build this strategy out. exhaustion ..." and "yes" to loosening the rules).

## The source, as stated (unverified claim from promotional reels)
Four reels by one creator ("Exhaustion Mean Theory"): a long run away from the 9 EMA and the VWAP, a rejection candle with a long wick and a volume spike, enter on the break of that candle, stop beyond the wick, target back to the VWAP. The full checklist is a DM guide that was not available. Every number in the rule below is OUR choice (docs/exhaustion-spec.md, marked P). **The study tests our reading, not the creator's system.**

## Question
On SPY and QQQ, does the live Exhaustion rule (src/exh.js at commit 3fa4c38, the loosened settings James approved 2026-12-11) have a positive mean net R on the underlying, in dev and in holdout, after costs, and does it beat its mirror image?

## Data
Regular-session 1-minute bars with volume, SPY and QQQ, from the cache `harness_local/vwapwave/cache/bars_<SYM>_<YEAR>.json.gz` (SIP feed, raw, 09:30-16:00 ET, already downloaded for bt55; this study reads it and downloads nothing). Dev 2021-01-01 to 2024-12-31. Holdout 2025-01-01 to 2026-12-04, opened once, for A1 and A6 only, after every arm has been run on dev. Sessions with fewer than 380 minutes and the listed half days are excluded, as in bt55 and bt58. UNKNOWN until run: how many sessions have a trade.
**Disclosure (seen before this spec):** to tune how often the live book fires, the setup COUNTS (not returns) of the live rule and its loosened variants were looked at on 23 recent sessions (2026-11-09 to 2026-12-10, IEX 5-minute bars) and on 670 older 5-minute sessions without volume. The 23 sessions overlap the holdout's last month. No trade outcome was computed from any of them. The loosening itself was chosen to make the book fire more often, not because it looked profitable.
**Different feed:** the live book gets its bars from the server's data feed; the study uses SIP volume. The volume rule is a ratio (the candle against the average of the 8 bars before it), so the feed matters little, but it is not proven to be identical.

## Rule (primary arm A1 = the live code)
The study calls the live functions: `analyze()` on the completed 1-minute bars of the day, minute by minute (only minutes inside a usable setup's entry window), and `touched()`. So every setting is whatever src/exh.js says: 5-minute bars with the session VWAP and a 9 EMA; a long run (5 of the 8 bars before the turn candle X in one direction, the bar before X on the far side of both lines); X's extreme at least 0.15% from the VWAP and 0.075% from the 9 EMA; X's far-side wick at least 30% of its range; X's volume at least 1x the average of the 8 bars before it; stop 1 cent beyond X's extreme and at most 0.30% of price from the entry; target the VWAP at X; reward over risk at least 1.5; X completes between 10:15 and 14:35; the setup is dead if price trades through its stop before the break; entry within 15 minutes of X's completion, before 15:00.
1. **Entry.** The first minute m at which `analyze()` on the bars up to m-1 says ready and the bar m's range reaches the edge (low at or under it for a short, high at or over it for a long). Fill = the edge, or the bar's open if it opened already beyond the edge; `touched()` then applies the no-chase test (not more than 25% of the risk past the edge) and the not-past-stop-or-target test.
2. **Exit.** Stop if a bar's high reaches it (short; mirror for a long), target if a bar's low reaches it, a bar that reaches both counts as the stop, a gap through the stop fills at the open, the entry bar counts if it reaches the stop. Otherwise the close of the 15:30 bar.
3. One trade per symbol per day. R = (entry-exit)/(stop-entry) for a short, mirrored for a long, with the actual entry.
Not in the study: the book's option choice (1 dollar in the money, spread limit), the 35% premium stop, the $150 daily loss limit, the 2-trades-a-day cap (SPY and QQQ together can make two a day anyway). Those are option-level rules; this tests the underlying signal.

## Cost
2 cents a share round trip is the primary figure, in R as 0.02/risk. Also printed at 6 and 12 cents as stand-ins for option friction. A pass at 2 cents that is negative at 12 cents is not evidence the idea can be traded with options.

## Arms (every one is run and reported; failures included)
- **A1 (primary):** the live rule.
- **A2:** the first strict settings (run 6 of 8, stretch 0.30% / 0.15%, wick 50%, volume 1.5x).
- **A3:** no volume rule.
- **A4:** volume at least 2x.
- **A5:** reward over risk at least 3.
- **A6 (control, not a strategy):** the same entries and the same stop and target distances, but the opposite side (what the exhaustion candle fades is bought instead). If A1 beats nothing but A6 is as good, the pattern adds no information.
- **A7:** stop distance at most 0.15% of price.
Direction splits (short-only, long-only) are printed for A1 as description only.

## Pass rule (A1, SPY and QQQ pooled; the same rule as bt58)
SUPPORTED only if all hold: (1) at least 100 trades in dev and in holdout, else INCONCLUSIVE; (2) mean net R above 0 in dev and in holdout; (3) dev mean net R at least 0.03 above A6's, and the 95% day-clustered bootstrap interval (2,000 resamples, seed 74747) of A1 minus A6 above 0 in dev, with a positive point estimate in holdout; (4) mean net R still above 0 after dropping the best 5 trades, in both periods. Report also the average dollars per all trading days at 1 share (no-signal days count as zero), SPY and QQQ separately and pooled. A pass means "not rejected on underlying prices". It does not establish options profit.

## Prior expectation
Likely to fail or be inconclusive: a discretionary pattern coded into rules with many free parameters chosen by reading short reels, and settings loosened to fire more often. The forward paper book (key `exhk`) is a separate record and is not the evidence for this study.

## Not claimed
No claim about the creator's real system, about options P&L, or about any day-by-day profit. Nothing here changes any book or any live rule.

## Stated limits
Bars are 1-minute, so the order of events inside a minute is unknown (same-bar stop and target count as the stop). The live book reacts to tick prices, the study to minute bars. No pre-market bars. Fills at exactly the edge assume a fill there. No option prices.

## How it runs
`node tools/run_exh_local.js count` (dev counts, no returns) then `node tools/run_exh_local.js run` (the one run), writing `harness_local/exh/bt74.json`. The runner refuses to run unless this file's first line says FROZEN with a date. Harness: studies/study_exh.js (tests: test/exh_study.test.js, 8 of 8 pass).
