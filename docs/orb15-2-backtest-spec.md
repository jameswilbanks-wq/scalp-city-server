# ORB15-2 backtest (`bt70`): spec FROZEN 2026-12-10

James 2026-12-10, after ORB15-2's first live day (+$982 on 2 trades vs ORB15 +$181): "yes test and freeze". Research only, read-only. The live ORB15-2 paper book is not changed by this study; any change to it (for example dropping a model) needs James's explicit yes.

Question: do ORB15-2's six entry models, exactly as the live book runs them, make money on past days, each and together, and does the book beat ORB15 on the same days?

## Trades (the live rules, nothing tuned)
- Signals come from the live code itself, unchanged: `src/orb15b.js` (`models`: momentum5, retest_am, retest_pm, sweep, rejection) and `src/orb15.js` `find()` + `orb15b.check()` (momentum). The study records both files' sha256.
- Input: each ET day's 1-minute bars 9:30-15:59 `{ t, min, o, h, l, c, v }` from `harness_local/sig/cache` (IEX feed). The models are called once on the whole day; they scan candles in time order and decide from earlier candles only, so this gives the same first signal as the live book's repeated calls. A test checks this against minute-by-minute calls on sampled days.
- A signal with a `why` (failed filter) is a skip, as live. Each model at most once per symbol per day; models are independent and may overlap, as live.
- Entry: underlying price = the signal candle's close (live `entryU`); option = same-day expiry, call for long / put for short, strike = the candle close rounded to the nearest $1 (live picks the nearest strike; no price cap since 2026-12-10); option entry price = the open of the first 1-minute option bar starting within 3 minutes after the signal candle ends. No usable price (missing or under $0.05) = skipped and counted.
- Risk R = |candle close - stop|. Skipped (as live) if R <= 0.0001 x close or the stop is on the wrong side.
- Exits (live `exitReason` for `trig 'orb5'` and `manageOrbN`), on the underlying's 1-minute bars after the signal candle, in time order:
  1. a bar that reaches the current stop exits at the stop ('stop', or 'breakeven' after the move);
  2. else a bar that reaches entry + 1.25R exits ('target');
  3. else a bar that reaches +0.5R moves the stop to the entry price from the next bar on;
  4. 15:30 ET flat ('eod').
  The exit time is that bar's end. The option is sold at bt27's `sellAt` (study_orb_exit.js) at that time. Before it, the -50% premium stop is checked on closed 1-minute option bars exactly as bt27 `scan` (mode p50): exit at the close of the first bar closing at or below half the entry price.
- Costs: $0.01 and $0.03 per contract per leg, 2 legs, 1 contract (bt27).

## Control
C0 = ORB15 (the `find()` first break, no filters) through this same harness. Gate: C0's pooled average per trade at $0.01 within $3 of bt27 L0 on the same period, and its trade count within 10% of bt27's. If the gate fails, every result is labelled unverified. (Expected small differences, stated now: this harness enters at the 15-minute candle close and exits on 1-minute bars; bt27 enters at the next 5-minute open and exits on 5-minute bars.)

## Data and periods
- Layer A, option dollars (primary): SPY and QQQ, 2024-03-01 to 2026-11-11 (bt27's period). Development 2024-03-01 to 2025-12-31, confirmation 2026-01-01 to 2026-11-11. Both were used by earlier ORB studies (bt27, bt62, bt66, bt67), never for ORB15-2's rules, which were written from the slides on 2026-12-10 without data.
- Layer B, underlying R only (no option prices, no costs): SPY and QQQ 2016-01-01 to 2023-12-31, same entries and underlying exits; R per trade = exit move / R (eod at the 15:30 bar's close). Never used for ORB15-2.
- 1-minute option bars come from the earlier caches (`harness_local/orb_exit_grid/cache`, `harness_local/profit_target/cache`) and, when missing, from Alpaca market data (GET only, after 16:15 ET, James's keys in his own window, never saved), cached in `harness_local/orb15_2/cache`.

## Reported (every model and the book, nothing dropped)
Per model and for the BOOK (all six together, P&L summed per day): trades, average per trade at $0.01 and $0.03, development and confirmation separately, average over ALL trading days (no-trade days count 0), win rate, worst trade and worst day, average after dropping the best 5 trades (book: best 5 days), and a day-clustered bootstrap interval (4,000 draws, seed 7070). Layer B: trades and average R per trade per model, 2016-2023. Skips by reason.

## Decision rules (frozen now)
Seven tests (six models + the book), so intervals are 99.3% (Bonferroni 0.05 / 7).
- A model WORKS only if all hold: (1) at least 30 trades in development and 30 in confirmation, else INCONCLUSIVE; (2) average per trade at $0.01 above 0 in development and in confirmation; (3) pooled average per trade at $0.03 above 0; (4) the pooled 99.3% interval of the average per trade is above 0; (5) the average after dropping its best 5 trades is above 0; (6) Layer B average R per trade above 0. Otherwise DOES NOT WORK.
- The BOOK BEATS ORB15 only if: its all-days average minus C0's is above 0 at $0.01 in development and in confirmation, and pooled at $0.03; the 99.3% day-clustered interval of that daily difference is above 0; and the difference stays above 0 after dropping the book's best 5 days.
- A pass is not a go. It is a proposal to James. A fail changes nothing live by itself either; ORB15-2's forward judgement (30 trades per model or 2027-02-28, DECISIONS 2026-12-10) still stands.

## Limits (stated before data)
- Volume filters use IEX volume (a sample of the tape); the live book uses Robinhood's minute volume. Ratios should be similar but some filter decisions will differ.
- Option prices are 1-minute bar opens and closes, not bid/ask quotes; costs stand in for the spread.
- Strike = rounded price, not the live spread-filtered pick. Live also skips signals seen more than 2 minutes late; the backtest never does.
- Seven tests on periods partly used before; the earlier ORB study bt62 found no ORB variant that beat ORB15. A fail is a real answer.
- Hypothetical results are not profits.
