# Wheel study (bt44) — spec FROZEN 2026-12-04 before any data was pulled or run
James, 2026-12-04: "yes, run 1,2,3 and push now" (step 2 of the wheel plan in `docs/wheel-strategy-draft-2026-12-04.md`). Read-only: reads Alpaca stock and option bars, writes kv `bt44` (and resumable `bt44p`) once. No book, order, rule or limit changed. Rules come from the draft (article-based); every number below was fixed before any data was seen.

## Question
Over the real option history available (from 2024-03), would the article-style wheel on SPY (second underlying QQQ) have beaten simply holding 100 shares, and by how much per trading day, after costs?

## Frozen mechanics (daily-close management; approximation stated)
- Underlying: SPY, then QQQ (reported separately). 1 contract / 100 shares. One position at a time.
- Entry timing: when flat, the next session's 10:00 ET one-minute option bar (last trade print at or before 10:00, no older than 5 minutes).
- Put cycle: expiry = the listed Friday closest to 28 days out inside 21 to 35 days. Candidate strikes: every whole-dollar strike from 5% below to 0% below the 10:00 underlying price (strike inside 5%, article). Delta from Black-Scholes (flat 1% rate, no dividends — article's own method; limits stated) with implied vol solved from the option's trade print. Choose the strike whose put delta is closest to -0.25 inside [-0.30, -0.20]. No candidate inside the band, or no price, means skip that start day (counted, retried next session).
- Credit = print minus $0.03 (bid proxy, the fixed stress also used in bt43). Fee $0.65 per contract per fill plus $0.03 regulatory (Moomoo schedule), min $1.99 per order.
- Management on each daily close (13 steps of the article's `roll_rinse_option`): if option print <= 50% of credit, or |delta| >= 2x entry delta, buy back at (that day's last print + $0.03), "rinse": start the next cycle on the next session. Else hold. Expiry: put in the money at the expiry-day close (underlying close < strike) means assignment (buy 100 at strike, cost basis = strike minus all premium so far); otherwise expires worthless.
- After assignment: covered calls. Delta +0.20 to +0.30 (closest to +0.25), same expiry rule, strike >= max(upper Bollinger band (20-day SMA + 2 population SD of daily closes, known the prior close), cost basis rounded up). Same 50% and delta-doubled exits. Called away if underlying close > strike at expiry (sell 100 at strike, cycle ends). Early close of a call: next session sells a new call while shares are held. No stop on the shares.
- Early assignment and dividends are NOT modelled (article ignores them; stated limit).
- Costs on the stock leg: none beyond the strike (assignment and call-away are at the strike; no commission modelled — a stated limit).

## Variants (all reported, including losers)
- W0 as above.
- W1: W0 plus no new put while the underlying's prior close is below its 200-day average (needs 200 prior daily bars).
- W2: W0 without the 50% take-profit (delta-doubled stop and expiry only).
- W3: after a delta-doubled exit, re-enter the same session close (immediate re-sell next print) instead of the next session — "roll".

## Benchmarks (required)
Buy and hold 100 shares from the first start day; cash (0). Return on capital uses the cash-secured amount (strike x 100 for a put, share cost for stock).

## Measures
Per-day P&L marked to the daily close (premium received less option mark, plus stock P&L), zero on days with no change. Average dollars per trading day over ALL days in the window, reported for train (before 2026-01-01) and lock (2026) separately and combined; cycles, assignments, calls-away, early exits, skipped starts (with reasons), missing-price counts, worst day, worst peak-to-trough drawdown, total fees; benchmark P&L over the same days; wheel minus hold difference per day with a 4000-resample seeded bootstrap interval over days. 4 variants x 2 underlyings = 8 comparisons (stated). Trade prints are not bid/ask; the $0.03 bid proxy is a stress, not a measurement.
Verdict wording is descriptive only. Nothing here is a profit claim; a favourable result over ~20 months of a mostly rising market is weak evidence, and the forward Moomoo paper run is the real test.

## Not tested
Early assignment, dividends, intraday management, other delta bands or tenors, other underlyings, real fills. Those are later variants and need their own spec and James's yes.
