# Crypto scalper, step 1: baseline and data check (2026-12-12)

Nothing here trades. Paper only, public market-data endpoint, no keys used, no orders.

## Baseline
- `baseline/crypto_scalper.py` is an unchanged copy of Downloads/crypto_scalper.py. `--test` passes ("next-bar entry, stop priority, sizing, target, volume and gap checks").
- `--days 30` for BTC/USD and ETH/USD FAILS on real data: `ValueError: Gap, duplicate or unordered bar at 2026-11-21T10:39:00Z`. Its validator requires every minute to exist; the feed omits minutes with no trades. `--csv` replay validates the same way, so it fails too. Raw downloads are archived in baseline_runs/.

## Data (pull_data.py, 365 days to 2026-12-12 15:30Z, data/BTCUSD_1m.csv, data/ETHUSD_1m.csv)
| | BTC/USD | ETH/USD |
|---|---|---|
| 1-minute bars returned | 510,733 of 525,601 | 372,230 of 525,601 |
| missing minutes | 14,868 | 153,371 (29%) |
| bars with zero volume | 333,449 (65%) | 288,898 (78%) |
| 1-min bars with a trade | 34% | 16% |
| 5-min / 15-min / 60-min windows with a trade | 81% / 98% / 100% | 52% / 84% / 99% |
| traded USD per day on this feed | about $208k | about $73k |
| trades per day | about 858 | about 337 |

Missing minutes were not filled. Zero-volume bars are quote-derived, not traded prices.

## What this means
- 1-minute scalping on this feed is not testable honestly: most minutes have no trades, so a stop or target cannot be filled "at the bar". The baseline's own comment says as much ("Quote-only bars cannot fill exits").
- Usable bar size for a real backtest is 5-minute (BTC) or 15-minute (ETH) at the earliest.
- This feed is Alpaca's crypto venue only and it is thin, so the signals may not mean what they would on a deep venue.
- Order-book imbalance (strategy 5) has no historical depth data from this endpoint (only the live book), so it cannot be backtested without recording the live book first. It would have to be forward-paper only after a recording period.
- $25 a day on $2,000 is 1.25% a day. Compounded that is about 90x a year. Treat as not realistic until the out-of-sample numbers say otherwise.

## Step 2: backtest engine and DEV result (2026-12-12; crypto/backtest.py, spec frozen in its docstring; holdout NOT opened)
Dev = first 80% of days (2025-12-12 to 2026-09-29, 292 days). Fee 25 bps a side + 5 bps friction a side, $5 risk, stop -0.6%, target +1.8%, 20-bar time exit. BTC on 5-min bars, ETH on 15-min bars. Buy and hold over the same dev span: BTC -7.9%, ETH -15.2%; cash 0.
| strategy | symbol | trades | win | net | per day | profit factor | max drawdown | fees |
|---|---|---|---|---|---|---|---|---|
| BASE (baseline signal) | BTC | 133 | 12% | -$395 | -$1.35 | 0.14 | 19.7% | $284 |
| BASE | ETH | 143 | 21% | -$398 | -$1.36 | 0.26 | 20.0% | $306 |
| PULL (pullback/reclaim) | BTC | 409 | 9% | -$962 | -$3.29 | 0.09 | 48.1% | $731 |
| PULL | ETH | 236 | 20% | -$598 | -$2.05 | 0.22 | 30.1% | $482 |
Doubled friction makes every row worse. Positive weeks: BASE 2 of 40 (BTC), 6 of 40 (ETH); PULL 0 and 1.
Why: round trip cost is about 0.6% (2 x 25 bps fee + 2 x 5 bps friction), the same size as the 0.6% stop, so every loss is about twice the planned risk and a win needs 3 to 4 losses of cover. Fees alone ($284 on 133 trades) are 1.1x the planned risk total. A scalp with a stop this small cannot beat this fee level; this is arithmetic, not bad luck.
Variants run: BASE, PULL (two, both failed). Nothing tuned. Not done: any larger-move design, maker (limit) fills, order-book signal (no history).

## 2026-12-12 Step 4: gross edge scan for a multi-trade-per-day book (crypto/edge_scan.py, DEV only, holdout NOT opened)
8 signal families x BTC 5-min / ETH 15-min x 1h and 3h forward windows, entry at the signal bar close, BEFORE any fee. James asked for a book that makes $50/day after fees.
- Best sustained gross mean per trade: +0.04% to +0.12% (BB lower 2.5sd, RSI14<20, down 1% in 1h; t-stat 1.7 to 3.0, day-clustered). Best single number +0.24% (down 3% in 4h, 3h hold) but only on 36 days of events.
- Momentum and squeeze-breakout families: about 0 or negative.
- Round-trip cost is 0.60% taker (25+5 bps a side), 0.34% if every order were a maker fill (not guaranteed). Every family is 3 to 15 times too small to pay the fee. No family was taken to a full backtest: there was nothing to trade after fees.
- Reversion after sharp 1h drops shows a small real-looking tilt (ETH t=+2.97) that is a tenth of the fee. Not tradable at Alpaca's 25 bps tier.
- $50/day on $2,000 = 2.5% a day; at ~0.1% gross per trade that is 25+ trades a day at zero cost, which is impossible after a 0.6% cost.
