# MTZ: Multi-timeframe demand zone pullback

Written 2026-11-28. **PROPOSAL, v1 rules frozen for testing. Not approved, not built, not backtested.** Read-only research: no orders, no server, book, risk-limit or live-config changes.

## 1. Source
A 14-second Instagram reel (@tradingelder) James recorded. Read from on-screen captions; audio not transcribed. As stated: 4-hour going up; wait for the 30-minute to come down into a demand zone; look for a 5-minute structure shift; check Bookmap/footprint for absorption or exhaustion; target VWAP; stop at the swing low. No definitions, instrument, size, hours, results or short side. The "$10K a day" claim is unsupported.

**Everything in sections 3 to 7 is our definition, not the creator's.** A result tests our version of the idea.

## 2. Hypothesis
In an established uptrend, the first return to the origin of a strong up-move is bought, so once the 5-minute turns, price is likelier to recover to session VWAP than to break the pullback low, by enough to pay costs.

## 3. Data and bars
- SPY and QQQ, regular session, SIP 1-minute bars, adjustment=all. Half days excluded.
- Checked 2026-11-28 through the paper-account connector: test requests returned SIP 1-minute bars for 2016-01-04 and SIP trades and quotes for 2017-03-01. Full coverage and gaps not checked.
- 30-minute and 5-minute bars aligned to 9:30. "4-hour" = two bars a day: 9:30-13:30 and 13:30-16:00.
- A bar or pivot is used only after it has closed and been confirmed. A pivot high/low needs 2 lower highs / higher lows on each side.

## 4. Frozen v1 rules (long only)
**Step 1, trend (4h):** the last two confirmed pivot highs are rising, the last two confirmed pivot lows are rising, and the last 4h close is above the last pivot low.

**Step 2, zone (30m):**
- Displacement bar: up bar, range >= 1.5 x ATR(14) of prior bars, close in its top 25%, close above the highest high of the prior 10 bars.
- Zone = low to high of the last down bar within the 3 bars before it. None = no zone.
- Live from the displacement close; first touch only; expires after 20 sessions; dead if a 30m bar closes below it.
- Touch = a 5m low at or below the zone high. If zones overlap, use the most recent.

**Step 3, shift (5m):** within 60 minutes of the touch, a 5m close above the most recent confirmed 5m pivot high that sits above the pullback low. Cancel on a 5m close below the zone low.

**Entry:** next 1-minute open, 10:00 to 15:00 ET.

**Stop:** lowest low since the touch, minus 0.02%.

**Target:** session VWAP (1-minute, from 9:30), updated each minute using completed minutes only.

**Skip** unless VWAP at entry is above price and (VWAP - entry) / (entry - stop) >= 1.5.

**Exit:** stop, target, or 15:30 ET. Stop first if both occur in one minute; gaps fill at the open. One position per symbol, one trade per zone.

## 5. Step 4: order-flow trigger (second pass)
Sign SIP trades against the prevailing NBBO (method and condition filters as in `ofi-strategy-spec.md`). Pull ticks only from 30 minutes before the touch to entry. Before entry, either:
- **Absorption:** a 1-minute bar after the touch with sell volume >= 2 x the median of the prior 30 minutes (minimum 15 bars), closing in its upper half, and no lower low in the next 3 minutes.
- **Exhaustion:** sell volume in the 3 minutes ending on the pullback-low minute <= 50% of the largest 3-minute sell volume since the touch (needs an earlier non-overlapping window).

Report each alone and either. Bookmap's resting-order heatmap is **not** reproduced: it needs depth of book, and this uses best bid/ask only.

## 6. Tests
**Order of work**
1. Build with no-look-ahead tests; plot 15 random setups for James to compare with what he thinks a zone is.
2. Count signals only (no returns). Report the count before outcomes. Do not loosen rules after seeing returns.
3. Stage A: steps 1 to 3 on bars.
4. Stage B: step 4, only if Stage A average R **before** costs is above 0 in dev and validation combined.

**Splits:** dev 2016-2021; validation 2022-2024; holdout 2025-01-01 to 2026-11-25, opened once.

**Costs:** $0.12 of underlying movement per trade (OFI/CLT assumption, lenient for options). Also report gross and $0.20.

**Does each step earn its place?**
| Arm | Rules |
|---|---|
| A1 | Zone touch only, no trend filter (stop under zone) |
| A2 | Trend + zone touch (stop under zone) |
| A3 | Trend + zone + shift (**primary**) |
| A4 | A3 + order flow |
| A5 | Zone + shift, no trend filter |

A1 and A2 enter on the next minute after the touch, with the same target and R filter.

**Controls (1,000 draws each)**
- C0: random entries in the same 4h uptrend, below VWAP, matched time of day and stop %, same exits.
- C1: placebo zones from random down bars with no displacement, matched in count and distance from price, then the same shift rule.

**Sensitivity (descriptive only; none can be promoted):** trend = rising EMA20 with close above; displacement 1.2 and 2.0; pivot width 3; reward filter off and 1.0; VWAP frozen at entry; 2R target instead of VWAP. Log all in EXPERIMENT_LOG.

## 7. Pass rules (set now)
**Stage A, primary A3, SPY+QQQ pooled**
- At least 100 trades in dev+validation and 100 in holdout; otherwise **inconclusive**.
- Average net R above 0 in dev, validation and holdout.
- Profit factor >= 1.2 pooled.
- Still positive without the best 5 trades.
- Above the 95th percentile of both C0 and C1.
- No sign flip at displacement 1.2/2.0 or pivot width 3.
- Report 90% day-clustered bootstrap interval, drawdown, losing streak, win rate, results by year and symbol. An interval including zero is "Promising" at most.

**Stage B:** average R of A4 trades, minus average R of the A3 trades the trigger rejected, has a 90% day-bootstrap interval above zero, and A4 meets the positive-R tests. If A4 has under 100 trades per split group, inconclusive.

**Fail = record and stop.** No rescue tuning.

## 8. If it passes
- Options study: SPY/QQQ 0DTE long call, 1 contract, premium within the approved cap, else skip. Alpaca historical options lack bid/ask history (per project notes), so this is approximate.
- Forward paper: 60 trading days and 100 closed trades at least.
- Live-trade gaps: no broker-resident option stop at Alpaca; real-time SIP for step 4 costs $99/month (per OFI spec).
- Suspend rules and live pilot need James's approval.

## 9. Known weaknesses
- Zones may be rare; two correlated symbols give fewer independent trades than the count suggests.
- The 1.5 reward filter selects wide gaps to VWAP, which tend to occur in weak sessions.
- Related project results are not encouraging (IB failed Stage 0; level touches looked like coin flips). DPB, a daily pullback, passed only narrowly.

## 10. Prompt for Claude Code
> Read docs/mtz-demand-zone-spec.md, docs/ofi-strategy-spec.md, docs/eval-harness-spec.md, docs/EXPERIMENT_LOG.md and docs/DECISIONS.md. I approve this research study only: read-only market data, no orders, no deploy, no changes to live or paper books. Do section 6 steps 1 and 2 first (no-look-ahead tests, 15 plotted setups, signal counts), then stop and show me. Do not compute returns until I say go.

---

## 11. v1 build notes (Claude, 2026-11-28, written BEFORE any signal count was run)
Sections 1-10 are unchanged. These settle points the rules leave open. For James to confirm or change. Changing one after seeing counts or returns counts as a new variant and must be logged.

**Data**
- N1. Source: the cached `bt38` Alpaca SIP 1-minute bars (adjustment=all). Regular session only. Half days (calendar close before 16:00) are removed entirely: no trades, and not part of any higher-timeframe bar, pivot, ATR or high.
- N2. 5m, 30m and 4h bars are built from the 1m bars. A bar is usable only from its scheduled end. All series run across sessions (pivots, ATR, prior-10 high and the 3 bars before may reach into earlier days). True range uses the prior bar's close, so overnight gaps count.
- N3. Steps 1-2 here read nothing after 2024-12-31 (hard cutoff before any computation). The holdout is not counted.

**Trend (4h)**
- N4. Pivot high = strictly higher than the highs of the 2 bars before and the 2 after (low: mirror). "Rising" = strictly higher.
- N5. Trend is judged once, at the close of the 5m touch bar, using 4h bars closed by then. A morning touch therefore uses the prior afternoon's bar. If the trend fails, the zone is still used up (first touch only).

**Zone (30m)**
- N6. Up bar = close > open. Down bar = close < open. "Top 25%" = close >= high - 0.25 x range. ATR(14) = Wilder, through the bar before the displacement bar.
- N7. One zone per base bar (a second displacement bar with the same base adds nothing).
- N8. "Overlap": when a new zone goes live, any older untouched zone whose price range overlaps it is retired. If one 5m bar touches several remaining zones, all are used up and the most recent is traded.
- N9. 20 sessions: usable on the formation day and the 20 trading days after it (half days not counted).
- N10. A zone can be touched by 5m bars that start at or after the displacement bar's close, including later the same day.
- N11. The 30m "dead" rule is coded, but any 30m close below a zone is also a 5m close there, whose low has already touched it. It should never change anything.

**Shift (5m, arms A3 and A5)**
- N12. The shift bar must come after the touch bar and close no more than 60 minutes after the touch bar's close, same session.
- N13. Pullback low = lowest low from the touch bar through the bar being tested. The pivot is the newest confirmed 5m pivot high priced above that low.
- N14. A 5m close below the zone low cancels, including the touch bar's own close.
- N15. The first qualifying shift decides. If its entry is outside 10:00-15:00 or fails the filter, the setup ends.

**Entry, stop, filter**
- N16. Entry = open of the first 1m bar at or after the signal bar's end, same day. 10:00 and 15:00 are both allowed. For A1/A2 the signal bar is the 5m touch bar.
- N17. Stop = reference low x (1 - 0.0002): the pullback low (A3, A5) or the zone low (A1, A2).
- N18. VWAP = volume-weighted (high+low+close)/3 of that day's 1m bars that closed before the entry minute. Skip if the entry is at or below the stop, VWAP is at or below the entry, or reward/risk is under 1.5.

**Counting**
- N19. "One position per symbol" cannot be applied without knowing when trades exit, which is outcome information. Every exit is same-day (15:30), so counts are shown as a range: the most (every signal) and the fewest (one per symbol per day).
- N20. Counted arms: A1, A2, A3, A5. A4 needs tick data (Stage B). No sensitivity variant is counted or run.
- N21. Plots: 15 A3 setups drawn at random (recorded seed) from dev only. Each chart stops at the entry minute.
- N22. So that one chart's history cannot show what happened after another chart's entry, a drawn setup is skipped if it is within 45 trading days of one already picked (either symbol, since SPY and QQQ move together). Each chart shows at most about 40 trading days of history.
- **N23 (2026-11-28, written AFTER the signal counts were seen; changes which charts are drawn, no rule and no count).** N21 cannot be met: there are no A3 setups in dev. The 15 charts are instead drawn from dev zone touches that happened in a 4h uptrend (the part of A3 up to the touch), and each stops at the close of the touch bar. No later price and no rule result is shown, so none of the later A1/A2 or A3 history is revealed. The single A3 signal (validation) is added as a separate chart that stops at its entry. N22 spacing applies to all 16.
