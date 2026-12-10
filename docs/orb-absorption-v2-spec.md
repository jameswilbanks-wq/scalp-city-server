# ORB absorption, looser flag (`bt64`): spec FROZEN 2026-12-09

Status: FROZEN 2026-12-09. James, verbatim: "freeze bt64 and build it". Never edited after a result is seen (a correction is a dated note beside it, or a new study). Read-only: no live rule, order, sizing or limit change. The ORB15 paper book keeps running unchanged. Any survivor is a proposal for a forward paper test and needs James's explicit yes.

Origin: James, 2026-12-09, "freeze it and start loser absorption spec" (looser). bt62 tested the absorption idea from the Axia/Bookmap/Valentini videos with a flag (volume >= 1.5x and range <= 0.5x the prior-20-bar median) that fires on only 0.19% of 1-minute bars: H1 skipped 3 of 1,458 trades and H2 made 0 trades. That was an empty test, not a refutation.

## What changes and what does not
- ONE number changes: the range limit goes from 0.5x to 1.0x the prior-20-bar median. Volume stays at >= 1.5x. Frequency check, no P&L looked at, on SPY and QQQ 1-minute bars 2021-2023: 0.23% (old) vs 6.38% (new) of bars. Other candidates measured and not used: (v2, r1.0) 3.19%, (v1.5, r0.75) 2.27%, effort/result >= 3 3.76%. The new flag is the plainest loosening of the old one; no further tuning is allowed.
- H1' = bt62 H1 rule with the new flag (skip the C0 break if its last 1-minute bar is flagged). H2' = bt62 H2 rule with the new flag. C0 = ORB15 as live on the underlying. All other bt62 readings (5-minute simulation, 1 cent per share cost, R units, symbol-day unit, first 15 days skipped) are unchanged; the code in studies/study_orb_discovery.js is reused with the flag as a parameter.

## Data (frozen)
- bt62 already used 2021-2023 (development) and 2024-2026 (seen) for these same ideas, so 2021-2026 can no longer be a clean development set. Treat all of 2021-2026 as SEEN.
- New development set: SPY and QQQ 1-minute regular-session bars 2018-01 to 2020-12, fetched read-only from Alpaca (IEX feed). IEX volume is a fraction of consolidated volume, but the flag uses volume relative to its own 20-bar median, so the scale cancels; this is a stated limit. 2020 includes the COVID spike; report 2018-2019 and 2020 separately as well as together.
- Clean confirmation: forward paper only.

## Decision rules (frozen)
- Statistic: average R per symbol-day over ALL days (no trade = 0), and per trade, vs C0 on the same days; day-clustered bootstrap, 10,000 draws, fixed seed 64646.
- A hypothesis passes only if: new-development average beats C0 AND the chance it is no better than C0 is under 0.05 / 2 = 0.025 (two hypotheses) AND the seen set (2021-2026) has the same sign. A pass is NOT a go: it earns a forward paper test.
- Also report: number of flagged breaks, number of H1' skips and H2' trades per period. Fewer than 100 trades in a period for a hypothesis = "too few to judge", reported as such, not as a pass or fail.
- Report new-development, seen and forward separately; list every variant tried (C0, H1', H2'); fees included.

## Limits
- IEX volume on 2018-2020 may be thin in the opening minutes; the 20-bar median needs 20 prior bars, so the first 20 minutes cannot be flagged (same as bt62).
- Order-book absorption (resting orders, iceberg refills) is still unobservable; this is volume-versus-range on one-minute bars only.
- A negative result here still does not refute the videos.

## Build
As built (no local Alpaca keys exist, so the 2018-2020 fetch and run happen on Render once, kv `bt64d`; the seen set runs locally from the cache, kv `bt64`): parameterize the range limit in studies/study_orb_discovery.js (default stays 0.5 so bt62 is reproducible), add a fetch step in tools/ for 2018-2020 bars (read-only, cached to harness_local), a test, run once locally, save kv `bt64`.
