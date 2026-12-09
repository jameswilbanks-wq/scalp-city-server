# Strategy candidates (running list; James 2026-12-08: "keep looking for more strategies to build")

Bar for building: a live record (not a backtest), published rules, buildable as a paper book with what we have. Add every candidate looked at, including rejects.

## 1. Breakeven iron condor (best so far; PROPOSED, not built)
Source: John Einar Sandvand, thetaprofits.com, "After 9,000 trades, the 0DTE Breakeven Iron Condor is still my most profitable strategy" (updated Feb 2026). Author's own report of about 9,100 live SPX trades, May 2021 to Jan 2026: net about 0.28% of risk per trade, 5.65% of premium kept, about 6 in 10 sides-trades lose, wins over twice the losses, both stops hit 8.6% of the time. NOT third-party verified; the site sells promotions.
His rules: SPX same day, short strikes 10-15 delta, about 30-point wings, equal credit each side, one entry about hourly (never under 30 minutes apart), stop on each side equal to the total premium, take profit near zero, stops tightened by hand through the day.
Paper version proposed here: SPY, 1 contract, entries 10:00, 11:00, 12:00, 13:00, 14:00 ET; short strikes near 12 delta, $3 wings, call side chosen for credit closest to the put side; skip under $0.20 total credit; close a side when its cost to close reaches the total credit; close what is left at 15:55 (SPY options deliver shares); no hand tightening. Pause at -$500 total. Own risk limit (5 open condors are about $1,400 at worst, above the $800 shared cap).
Differences that matter: SPY premiums are about a tenth of SPX, so bid-ask costs weigh more; his hand adjustments are not copied.

## Looked at, not proposed
- SPY noise-band intraday momentum (Zarattini et al.): failed its independent re-test (SSRN 7290621).
- Order-book resting orders (arXiv 2502.18625, live on Bitcoin): resting orders that fill tend to fill as price moves against them. Not a rule to copy; a warning for the midpoint fills and a thing to check in fillIn=mid trades.
- Platform bot pages (Option Alpha, options auto-trader sites): no record found yet that could be checked. Search not exhausted.
