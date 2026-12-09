# VWAP Wave System study (bt55) — spec FROZEN 2026-12-07 before any data was read

James, verbatim, 2026-12-07: "Build this strategy and package it for Claude code" (with a 40-second screen recording of an Instagram reel by @traderdrysdale, "My entire VWAP Wave System in 60 seconds").

**To freeze:** James approves, then the first line is changed to `spec FROZEN <date> before any data was read`. The runner refuses to read market data until the first line contains the word FROZEN followed by a date. After a result is seen this file is not edited.

Research only. Reads Alpaca historical SPY and QQQ bars and trades. No order, book, rule, limit, sizing, server or deploy change.

## The source, as stated (unverified claim from a promotional reel; it plugs a book)
Read from the on-screen captions and charts (audio not transcribed). Chart shown: NQ futures, 5-minute, VWAP with one band each side.
1. Check the VWAP bands: is the market in balance or price discovery? Acceptance = price outside the bands, "building candles and spending time out there": trade only that direction. Rotating inside the bands = balance: only fade the edges.
2. Wait for price to come to the level: the band or the VWAP.
3. Behaviour there: is the market accepting the price or rejecting it?
4. Order flow (delta and tape): are buyers or sellers really stepping in?
5. Enter on the first sign of strength or weakness, stop just past that candle, target VWAP on a balance day, new highs or lows on a trend day.

No results, sample, costs, band multiplier, session anchor, time window, delta threshold or minimum reward are given. **Every number below is our choice.** A result tests our version on SPY and QQQ, not the author's discretionary trading of NQ.

## Question
Does the full five-step rule (arm C) make money after cost, and beat entries at the same time of day with the same side, stop distance and target distance on other days?

## Data
- SPY and QQQ, feed `sip`, adjustment `raw`. 1-minute bars for the regular session 09:30 to 16:00 ET. Trades only for the 5-minute bars that produce a price signal.
- Dev: 2021-01-01 to 2024-12-31. Holdout: 2025-01-01 to 2026-12-04. Never pooled for a decision.
- A session with fewer than 380 one-minute bars is excluded and counted (half days, gaps).
- Unknown until the first pull: whether this account's SIP trade history covers the whole range. If it does not, stop and tell James; do not switch feeds or move the split after seeing returns.

## Indicator
- VWAP anchored at 09:30, from 1-minute bars, typical price (H+L+C)/3 weighted by volume.
- Bands = VWAP ± 1.0 x volume-weighted standard deviation of the same typical prices.
- 5-minute bars are built from the 1-minute bars. A level used while a bar is forming is the value at the close of the bar BEFORE it.

## Step 1: regime (updated at each completed 5-minute close)
- **Discovery up:** 3 consecutive 5-minute closes above the upper band. Discovery down is the mirror.
- Discovery ends on a 5-minute close on the other side of VWAP, or after 6 consecutive closes inside the bands, or when the opposite discovery triggers.
- **Balance:** not in discovery, and at least 5 of the previous 6 closes were inside the bands.
- Otherwise: no trade.
The regime for a signal bar is the one in force BEFORE that bar closed.

## Steps 2 and 3: level and rejection (signal bar)
| Regime | Level touched | Rejection | Trade |
|---|---|---|---|
| Balance | upper band (high >= level) | close < level and close < open | short |
| Balance | lower band (low <= level) | close > level and close > open | long |
| Discovery up | VWAP, else upper band (low <= level) | close > level and close > open | long |
| Discovery down | VWAP, else lower band (high >= level) | close < level and close < open | short |

A bar that qualifies both ways in balance gives no trade. A close beyond the level is acceptance and gives no trade. In discovery the VWAP is checked first; the band is used only if VWAP was not touched.

## Step 4: order flow
- Trades inside the signal bar are signed by the tick rule (up tick = buy, down tick = sell, unchanged = previous sign). The first trade is compared with the bar's open. Average-price, derivatively priced, contingent, cash, next-day, seller, extended-hours, out-of-sequence, open/close and corrected prints are excluded (codes in `studies/vwapwave.js`).
- Delta ratio = (buy volume - sell volume) / (buy + sell). Arm C needs the ratio at least 0.05 in the trade's direction.
- Limit: the tick rule is a proxy. This is not a futures footprint, a depth-of-book tape or an NBBO-signed delta.
- "Tape" is reported only: the same ratio for prints of 1,000 shares or more. It is not part of any decision.

## Step 5: entry, stop, target, exit
- Signal bars start 10:00 to 14:55 ET. Entry = open of the first 1-minute bar after the signal bar.
- Stop = $0.02 beyond the signal bar's high (short) or low (long).
- Target, fixed at entry: balance = VWAP at the signal bar's close; discovery = the session high (long) or low (short) up to the signal bar.
- Skip if the entry is already at or past stop or target, or if target distance is less than 1.0 x stop distance. (The reel states no minimum; this is ours.)
- Exits are checked on 1-minute bars. Stop first if both fall in one bar. A bar that opens beyond the stop fills at its open. Targets fill at the target price. Flat at the close of the 15:54 bar.
- One position per symbol; a signal while a trade is open is ignored. In arm C a signal rejected by order flow occupies nothing.

## Cost (assumption)
2 cents a share round trip, the primary figure. Also printed at 6 and 12 cents, as rough stand-ins for option friction. **A pass at 2 cents that is negative at 12 cents is not evidence the idea can be traded with options.**

## Arms
- **B:** steps 1, 2, 3 and 5 (price only).
- **C (primary):** B plus step 4. The full system.
- **Control:** for each trade, 200 random other sessions of the same symbol and period, same start slot, same side, same stop and target distance as a percent of price, same exits and cost. Excess = trade net R minus its control mean. Seed 54545.

## Pass rule (arm C, SPY and QQQ pooled)
**SUPPORTED only if all hold:**
1. At least 100 trades in dev and in holdout (otherwise INCONCLUSIVE).
2. Mean net R above 0 in dev and in holdout.
3. Mean excess over control: 95% day-clustered bootstrap interval (2,000 resamples) above 0 in dev, and a positive point estimate in holdout.
4. Mean net R still above 0 after dropping the best 5 trades, in both periods.

**Order flow adds value** is a separate statement, true only if C's mean net R is above the 95th percentile of 2,000 random same-size subsets of B's trades in dev, AND above B's mean in holdout. (bt53 lesson: a filter on a losing baseline can look good just by trading less, so compare per trade against random removal.)

A pass means "not rejected on underlying prices". It does not establish options profit.

## Descriptive only (no decisions)
Per period: balance fades and discovery continuations separately, per symbol, long and short, exit mix, trades per day, average reward-to-risk, hold minutes, worst trade, longest losing streak, max drawdown in R, break-even cost, tape agreement. Net dollars per 100 shares averaged over ALL symbol-sessions (no-signal sessions count as zero).

Sensitivity, one factor at a time, every cell printed: band multiplier {1.5, 2.0}, acceptance closes {2, 4, 6}, minimum reward {0, 1.5}, delta threshold {0, 0.10}.

## Variants
One frozen setting is the test (arms B and C, plus 9 sensitivity cells). Anything else (other symbols, 1-minute signals, NBBO signing, ES/NQ data, an options expression) is a new numbered study.

## Prior expectation: likely to fail
VWAP crosses never showed an edge here (`bt`, `bt2`); the bt47 VWAP pullback scan, bt50 value-area location and signal-confluence found no short-horizon stock edge; IB and the candle-at-levels study found level touches close to coin flips. What is new here is the regime switch plus delta confirmation.

## Only if supported (each needs James's yes)
Forward shadow book first (Stage 7: log signals with real option bid/ask, no orders; at least 60 trading days and 100 trades). Options expression: one long call or put, 0DTE compared with 1 DTE; premium is the maximum loss; skip if over the approved cap; the SPY/QQQ correlation cap applies; flat before 15:30 for options; no broker-resident stop exists at Alpaca.

## Not claimed
No profit, no estimate of dollars per day, and nothing about the author's own results.

## Stated limits and a numbering note (added at freeze, 2026-12-07, before any data was read; James approved the review items)
- Numbering: this study was drafted as bt54, but bt54 was taken the same day by the ORB midpoint-stop and volume study (`orb-stop-volume-study-spec.md`), so this one is **bt55**.
- Holdout: it is untouched for this exact rule only. Earlier VWAP-related studies (bt, bt2, bt47, bt50) may have looked at overlapping SPY dates; their ranges were not checked.
- Arm C is not strictly a subset of arm B: a signal rejected by order flow frees the slot, so C can take a trade B skipped as busy. The random-subset comparison is still the reference.
- Entry uses the first 1-minute bar at or after the next 5-minute slot start; if that minute printed nothing, a later bar is used (no cap).
- Tick rule: a first print equal to the bar's open, with no earlier sign, stays unsigned.
- Excluded sale-condition codes are as listed in `studies/vwapwave.js`; they were NOT checked against Alpaca's condition table before freezing (unknown).
- A signal bar with no valid trades stops the run (the cache lets it resume); it is never filled in.
- The `day` check prints a few gross results; its dates are drawn from DEV only so the holdout stays unseen.

## Amendment 2026-12-08, before any study result existed (James: "yes")
The first full download stopped on SPY 2021-11-26, a 13:00 close: its after-hours bars passed the 380-minute filter that was meant to exclude half days. The runner now excludes all 11 NYSE early-close days in the range by date, for both symbols. No rule, level, threshold or pass test changed.
