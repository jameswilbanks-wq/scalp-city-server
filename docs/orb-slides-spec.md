# ORB slide-rules study (`bt65`): spec DRAFT 2026-12-10 (not frozen, not built)

Source: James's 14 TsugiTrades "15Min ORB" slides (2026-12-10). Research only. ORB15 paper book unchanged. Anything that passes is a proposal needing James's explicit yes (improve ORB15, or a separate ORB15-b book).

## What the slides say (rules extracted)
- Range: 15-minute ORB, green = high (resistance), red = low (support).
- Don't trade (slide 1): indecision / price stuck between the lines (range-bound day); low volume as price approaches a level; need momentum and volume on a trend day.
- Momentum entry (slides 2, 7): first hour; bullish/bearish candles, wicks or a small structure break through the ORB; pair with VWAP (long above VWAP, short below); enter on the break of structure or its retest; monitor 5-15 minutes; risk 1% or less.
- Retest entry (slides 3, 5): trend day; price stays beyond the level, is over-extended, then retraces to the line (often after lunch); enter on the retest.
- Sweep / V-shape (slides 4, 6) and liquidity sweep (slide 13): in the first hour price sweeps beyond one side, settles back inside the range with a reversal candle and momentum, then breaks the OPPOSITE side with volume; enter that opposite break.
- Rejection entry (slide 12): wick rejection of a level, enter the move away from it.
- Slides give no stop, target or size beyond "risk 1% or less". Stops and targets here stay the control's, so only the entry filter changes.

## Data and periods
SPY and QQQ 1-minute regular-session bars, local cache `harness_local/vwapwave/cache`. Development 2021-01 to 2023-12; already seen 2024-01 to 2026-11-30 (both periods were already used by bt62: no clean holdout exists, so every pass is discounted and only a forward paper test is clean). Session VWAP = cumulative typical price x volume from 9:30 (IEX volume, a sample of the tape).

## Control
C0 = ORB15 as live and as in bt62 (range 9:30-9:44, first 15-minute close beyond, entry next 5-minute open, stop other side, target 1.25R, stop to entry at +0.5R, flat 15:30), same days, same costs (COST_SH 0.01).

## Hypotheses (one fixed parameter set each, no grids, every variant recorded)
- S1 VWAP side. Take the C0 break only if the break bar's close is on the matching side of session VWAP (long above, short below).
- S2 First hour only. Take the C0 break only if it signals by 10:30 (slide: momentum entry happens in the first hour).
- S3 Volume on the break. Take the C0 break only if the 15-minute break bar's volume is at least the opening range's 15-minute volume (slide: low volume approaching the level means no trade).
- S4 Chop skip. Skip if, from 9:45 to the break, 5-minute closes crossed the range midpoint 2 or more times (price stuck inside).
- S5 Retest entry. After the C0 break, do not chase: wait for price to trade back to within 10% of the range width of the broken edge, then enter at the next 5-minute open once a 5-minute bar closes back beyond the edge. Stop and target as C0 (other side, 1.25R from the new entry's own risk), no entry after 15:00, no retest = no trade.
- S6 Sweep flip. If the first 15-minute close beyond the range closes back inside within 3 bars (45 minutes), and later a 15-minute close beyond the OPPOSITE edge occurs by 11:30, enter that opposite break at the next 5-minute open; stop at the sweep extreme, target 1.25R of that risk, other exits as C0.
- S7 Pre-declared combination (the only combination tested): S1 and S2 and S3 together.

## Decision rules (frozen at freeze)
- Statistic: average R per trading day over ALL days in the period (no-trade days count 0), and per trade; fees included.
- A hypothesis passes only if: development beats C0 on the same days; day-clustered bootstrap (10,000 draws, fixed seed 65656) outside-chance probability under 5% divided by 7 (Bonferroni, 0.7%); and the already-seen period has the same sign and beats C0.
- Passing is NOT a go. It earns an option-expression replay (bt63 method) and a forward paper test as ORB15-b alongside ORB15 (never replacing it without James's yes).
- Report development, already-seen and forward separately. List every variant, including failures. Never call results profits.

## Limits (stated before data)
- Underlying R, not option dollars; the live book's problem may be option-side (bt63).
- No clean holdout; 7 tests on reused data; bt62 found no ORB variant that beat C0, so the prior for a pass is low. A fail is a real answer.
- VWAP and volume are IEX volume; retest and sweep definitions are mine, since the slides are pictures, not rules. Slide advice is educational and unverified.
- "Risk 1% or less" is not tested; it is position sizing, not signal.
