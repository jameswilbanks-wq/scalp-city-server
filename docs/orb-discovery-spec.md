# ORB discovery study (`bt62`): spec FROZEN 2026-12-09

Status: FROZEN 2026-12-09. James, verbatim: "freeze". Never edited after a result is seen (a correction is a dated note beside it, or a new study). Read-only research: no live rule, order, sizing or limit change. The ORB15 paper book keeps running unchanged. Any survivor comes back to James as a proposal needing his explicit yes.

Origin: James, 2026-12-09, "we need to find an orb strategy that works so do whatever the best brains think is the way forward", and "yes" to adding the absorption test from the three order-flow videos (Valentini, Axia, Bookmap). Honest possible outcome: no variant survives.

## Why a new study
bt5, bt13 (about 24 variants), bt24, bt27 (V1-V9), bt28, bt54 all failed to beat ORB15 or were tied to conditions. bt59 (frozen) shows the forward book far below the historical +$8.99 per contract; the +$9 was selected from many variants, so it is not the bar. This study tests a small number of structurally different ideas on data never used for ORB.

## Data and periods (frozen before any result)
- Development: SPY and QQQ 1-minute regular-session bars, 2021-01 to 2023-12, from the local cache (`harness_local/vwapwave/cache`; format and volume field to be verified before freezing). Never used for ORB work.
- "Already seen": 2024-03 to 2026-11. Reported separately and labeled seen: earlier ORB work used it, so it cannot confirm anything.
- Clean confirmation: forward paper only, from the freeze date.
- Signal on the underlying only, results in R (stop distance) per trade, minus a cost proxy of 1 cent per share round trip on the underlying. Option expression is a second study, only for survivors, building on bt28.

## Control
C0: ORB15 as live (range 9:30-9:44, first 15-minute close beyond, entry next 5-minute open, stop other side, target 1.25R, stop to entry at +0.5R, flat 15:30). Same days, same costs.

## Hypotheses (one fixed parameter set each; no grids; every variant recorded)
- H1 Break not absorbed (Axia: absorption is confirmation of a planned level, not a trigger). Take the C0 break only if the break bar is NOT a high-effort, low-result bar: volume at least 1.5x the trailing 20-bar median while range is at most 0.5x the trailing median range counts as absorption, and the trade is skipped.
- H2 Failed break with absorption, fade. If price closes beyond the range edge, the next two 1-minute bars show absorption (same definition) and price closes back inside, enter against the break at the next open, stop at the extreme of the excursion, target the range midpoint. Opposite structure to C0.
- H3 Value-migration bias (Valentini). Prior-day value area (70% of volume, 1-minute profile). Take C0 breaks only in the direction of migration: today's open outside the prior value area and the break pointing away from it, or inside the area with value rising/falling versus the day before.
- H4 Chop regime filter (matches bt61's idea on a different book). Skip C0 when the 15-minute range is under 0.25x the 14-day average daily range, or the prior 3 days' range is inside the prior-prior day.
- H5 Trail instead of fixed target (Valentini: partials cost the big moves). C0 entry and stop; no 1.25R target; trail the stop 1 five-minute bar below the last higher-low (above the last lower-high for shorts) after +0.5R; flat 15:30. bt27 tried exit variants without a win, so this is a secondary test.

## Decision rules (frozen)
- Statistic: average R per trading day over ALL days in the period (days with no trade count as 0), and per trade.
- A hypothesis passes only if: development average beats C0 on the same days; day-clustered bootstrap (10,000 draws, fixed seed 62626) outside-chance probability under 5% divided by 5 hypotheses (Bonferroni, 1%); and the "already seen" period has the same sign. Passing all three is NOT a go: it earns a forward paper test and an option-expression study.
- Report development, already-seen and forward separately; list every variant tried including failures; fees included.

## Limits
- No order-book depth: absorption is proxied by volume-versus-range on 1-minute bars, which is weaker than the footprint or depth data the videos use. A fail here does not refute the videos.
- The videos are educational and unverified. Futures ticks and commissions differ from SPY/QQQ options.
- 3 years of development data and about 750 days: effects under about 0.1R per trade will not be detectable.

## Frozen notes
Cache verified 2026-12-09: `harness_local/vwapwave/cache/bars_<SYM>_<YEAR>.json.gz` is a dict date -> list of 1-minute bars `{m (minutes since midnight ET, 570 = 9:30), o, h, l, c, v}`. Next: build `studies/study_orb_discovery.js`, a local runner and a test, then run once.
