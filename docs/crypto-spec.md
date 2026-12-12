# Crypto 4-hour breakout book (CRY): spec, 2026-12-12

James, verbatim, 2026-12-12: "i want to have one cryto running 24/7. my goal is to make $50 per day. i will allow you to use your best brains to figure this out and pick the best strategy to start with. but i want this running today." Earlier: "i want this new crypto book to be part of my books just like every other one and to be paper tested in alpaca and live asap (with paper account not real money)."

## What it is
PAPER ONLY. Simulated fills at the live Alpaca crypto bid/ask (ask plus 2 bps slip to buy, bid minus 2 bps to sell), 25 bps fee each side charged in the journal. NO broker order of any kind (the Alpaca paper account is not used for fills, like the other books). Code `src/cry.js`, wired in `server.js` (`CRY=0` turns it off), state in kv `cry` (positions last days), deck card and Books card "Crypto 4h". Data: Alpaca public crypto bars and quotes through the server's timed `ap()` helper.

## Rule (variant G of crypto/backtest2.py, long only because Alpaca spot crypto cannot be shorted)
BTC/USD and ETH/USD, 4-hour bars (UTC aligned, same as the backtest). Entry on a newly closed bar when: close at or above the highest high of the prior 20 bars; close above the mean of the last 50 closes; no gap in the last 50 bars; stop distance (2 x ATR(14)) at least 0.4% of price. Entry within 20 minutes of the bar closing, at the ask. Stop 2 ATR below, checked on the live bid. Exit: bid at or under the stop; or a 4-hour close under the lowest low of the previous 6 bars (once 6 bars have passed); or 60 bars (10 days). Size: planned loss $5 including fees and slip, never more than the equity (no leverage, no averaging, no martingale).
Account guards (whole book): one position at a time across both coins; stop for the day at -$20 (UTC day); pause after 3 losses in a row until the next UTC day; at most 6 entries a day; EMERGENCY STOP when equity is 5% under its peak, persisted in kv `cry` (`halted`), stays stopped until someone clears it (edit kv `cry`, set halted to null). `CRY=0` on Render also stops it. Equity starts at $2,000 (simulated).

## Evidence, all of it (crypto/FINDINGS_01_data.md)
- Data: 365 days of 1-minute bars to 2026-12-12. 65% (BTC) and 78% (ETH) of minutes have no trade; ETH is missing 29% of minutes. 1-minute scalping cannot be tested honestly on this feed. About $208k (BTC) and $73k (ETH) traded per day. Only 0.3 BTC traded in the last 4-hour bar, so real fills at size are doubtful.
- Dev = first 80% of days (2025-12-12 to 2026-09-29, 292 days; buy and hold BTC -7.9%, ETH -15.2%). Costs 25 bps fee + 5 bps friction a side. Holdout (last 20%) NOT opened: nothing earned it.
- Variants run, every one, all lost or broke even in dev: BASE (baseline signal, 5/15-min) BTC -$395 / ETH -$398 (profit factor 0.14 / 0.26); PULL (pullback/reclaim) BTC -$962 / ETH -$598; A 1h 24-bar breakout, 3R target BTC -$210 / ETH -$208; B 1h 48-bar BTC -$157 / ETH -$143; C 1h trail BTC -$174 / ETH -$119; D 1h 48-bar, 2.5 ATR, trail 24 BTC -$69 / ETH -$70; E 15-min BTC -$374 / ETH -$300; F 15-min trail BTC -$322 / ETH -$220; G 4h trail BTC -$19 / ETH +$1.93 (profit factor 0.77 / 1.02; negative at doubled friction for both); H 4h with 3R target BTC -$41 / ETH -$71.
- G was chosen because it lost least and traded least (29 and 37 trades in 292 days), not because it won.

## What is NOT claimed
No edge is demonstrated. This is a long-only trend rule tested in a falling market (BTC -7.9%, ETH -15.2% over the dev period), so it says little about a rising one. It trades about once every 8 to 10 days per coin: 30 days of forward paper gives roughly 6 to 8 trades, far too few to judge. Missed fills and latency are not modelled in the backtest; the forward book assumes a fill at the quote.
**$50 a day is not reachable by this book:** that is 2.5% a day on $2,000 (about 30,000x a year compounded) and the $5 per trade risk limit means one winning trade makes about $10 to $25. Treat the target as unsupported until 30 or more days of forward results say otherwise. Nothing here is forced toward it.

## Review
First look in about 30 days or 15 trades, whichever is later. No tweak without James's yes. Promotion to anything but paper is not on the table (paper only; the 30-day forward and out-of-sample positive-expectancy requirements are not met).
