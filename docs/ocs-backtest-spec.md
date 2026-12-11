# bt71: OCS (ORB credit spread) stop backtest: FROZEN SPEC (2026-12-11, before any P&L was computed)

**Ask (James 2026-12-11):** "you run the backtest and pick the one that is the best in your opinion. i'm going to sleep. just get this ready to go for tomorrow morning book paper." Earlier: stop "test a few, pick by data".
**Question:** which stop the live OCS book should use: none (as built), back inside the range, or 2x the credit. Read-only research; the only live change allowed is the winning stop, and only if it passes the rule below.

## Data (no network: Alpaca keys are not on this machine)
- Underlying: `harness_local/sig/cache` 1-minute SPY/QQQ 2016-2026 (dividend-adjusted; multiplied by the real 9:30 open / cached 9:30 open factor from bt56's `rawopen_<sym>` cache where it exists, as in bt70).
- Real option prices: only contracts already cached by earlier studies (trade bars: open/close of minutes with trades; no bid/ask, no greeks).
- Coverage, counted before this spec was frozen (`node tools/run_ocs_local.js check`): 4,979 signals 2016-2026; in the real-price window 2024-03-01..2026-11-11, 1,245 signals of which only **101 have both legs cached** (SPY put 26, SPY call 25, QQQ put 24, QQQ call 26). The cached contracts were picked by other studies, so this sample is biased.

## Signal and strikes (the live book's rules, src/orb_cs.js)
Range 9:30-10:29; first 1-minute close beyond it from 10:30, by 13:59; up-break = put credit spread, down-break = call credit spread; one per symbol per day; entry at the break bar's close.
Short strike: whole-dollar strike on the right side whose Black-Scholes |delta| is nearest 0.30, with volatility = the prior day's realized volatility of 1-minute closes (annualized, r = 0), time = trading minutes to 16:00. Long strike $1 further out. Realized volatility usually runs below implied, so this "30 delta" sits nearer the money than the live book's; stated, not corrected.

## Two layers
- **Layer B (decides): modeled prices, 2016-01-04 to 2026-11, all signals.** Spread value each minute = Black-Scholes put/call difference at that minute's close, same volatility all day. No skew (puts priced too cheap, calls too dear): credit levels are off, the comparison between stops on the same path is the point. Put and call sides reported separately. Dev = 2016-2022, confirmation = 2023-2026.
- **Layer A (check only): real cached trade prices, 101 spreads.** Spread value at a minute = short leg's last trade - long leg's last trade, counted only when both legs printed within the last 5 minutes. Entry = first valid value within 10 minutes of the break, else skipped. Reported; cannot decide (fewer than 200 trades and biased).

## Exits (every variant, checked each minute in this order)
1. Take profit: value at or under 50% of the entry value on two consecutive valid readings; exit at the second.
2. Stop, by variant: **none**; **inside** = first 1-minute underlying close back inside the range (below the high after an up-break, above the low after a down-break), exit at that minute's value (Layer A: first valid value within 5 minutes after); **2x** = value at or above 2x the entry value on two consecutive valid readings.
3. Otherwise held to the close: settled at max(0, distance in the money) capped at $1 from the 15:59 close.

## Costs
1 cent per leg each way (entry and any buy-back) plus $0.65 per contract per leg per side; no buy-back cost at expiry. Also reported at 2 cents.

## Decision rule (frozen)
Per trade, paired difference = P&L(stop variant) - P&L(none) on the same trade, Layer B, 1-cent costs. Bootstrap 95% interval of the mean difference, 5,000 resamples, seed 7171.
A stop replaces "none" only if ALL hold: (a) full-period mean difference > 0 with the interval above 0; (b) mean difference > 0 in dev AND in confirmation; (c) Layer A mean difference is not below 0; (d) still > 0 at 2-cent costs. If both stops pass, the larger full-period mean difference wins. Otherwise the book keeps **no stop**. Ties go to no stop.
Reported for each variant, whatever wins: trades, average $ per trade, average $ per trading day over all sessions, win rate, worst trade, worst day, put/call sides, dev/confirmation, Layer A. Hypothetical results, not profits.
