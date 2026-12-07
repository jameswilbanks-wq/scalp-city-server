# CDR trend-day filters and realistic pricing (bt53): spec FROZEN 2026-12-07

Status: FROZEN 2026-12-07. James, verbatim: "draft the second spec now", then "approved as written"; he then chose the wick version of F3 (below) when I found the first F3 could never fire, before any data was read. Research only: no order, book, rule, limit or sizing change. A live change would need its own spec and his yes.

Context: today's SPY condor (-$19) and QQQ condor (+$6) were a trend day. bt16 shows 70-90% of exits are range-breaks (win 20-34%) and a profit factor near 1 with optimistic bar-close pricing. bt52 (frozen 2026-12-07) measures one feature, entry position in the range. This study is the follow-up: a small fixed set of trend-day filters, tested under pricing that charges the bid/ask.

## Questions
1. Baseline: with realistic pricing, is the CURRENT CDR rule set positive at all?
2. Do any of three fixed trend-day filters raise the average P&L per ALL sessions, under that same pricing?

## Data
Same as bt16/bt52: SPY and QQQ 1-minute bars (sip, split-adjusted), real Alpaca option 5-minute bar closes, 2024-03-01 to the run date. Dev = before 2026-01-01, holdout = 2026-01-01 on, reported separately, never pooled for a decision. Entry, exit and condor-selection rules are exactly bt16's (no change).

## Pricing (the part bt16 lacks)
- P0 = bt16 pricing (bar close both sides). Reported for comparison only.
- P1 = P0 with a haircut per leg per side: every leg's fill is worse than its bar close by h (shorts sold at close - h, longs bought at close + h at entry, reversed at exit). Four legs in, four legs out = 8h per condor.
- h per symbol is MEASURED BEFORE any outcome is read: the median half-spread ((ask - bid) / 2) of the legs' entry quotes (lAsk/lBid/sAsk/sBid) stored on the closed csk and cdrk trades in kv `rec:YYYY-MM-DD` on the days available. (The `path:` rows checked hold the manual book's single-option quotes, not condor-like legs, so they are not used. When this was written csk held about 40 leg quotes per symbol, so the fallback is expected to apply.) The calibration table (n, median, 25th and 75th percentile) is saved with the result. If a symbol has fewer than 200 recorded leg quotes, h falls back to 0.02 and the report says so.
- Sensitivity, reported not decisive: h at half and double the measured value.
- Stated unknowns: bar-close prices are last trades, not mid; the half-spread in the recorded paths is from 0DTE legs near the money and may differ from the legs a historical day would have chosen; no fee model beyond bt16's $20 reserve in condor selection; the live book's budget and correlation cap are not modelled.

## Filters (thresholds fixed now, never tuned)
All are decided at the signal bar, using only information up to it. `W` = opening-range width.
- F1 `drift`: skip if |signal-bar close - 10:30 close| > 0.5 x W.
- F2 `gap`: skip if |today's open - prior session's close| > 1.0 x W.
- F3 `wick broke earlier`: skip if any 5-minute HIGH above the range high or LOW below the range low occurred between 10:30 and the signal bar. (The first draft used closes outside the range; the existing rule already cancels the day on any such close, so that version could never fire. Changed to wicks by James's choice before any data.)
- F4 `any`: skip if F1 or F2 or F3.
No other filters. A threshold change or a new filter is a new study.

## Outcomes and rules (frozen with the spec)
Per symbol and period, for baseline and for each filter's surviving condors, under P1:
- average P&L per condor, profit factor, range-break share, count;
- average P&L per ALL sessions (days with no condor, or skipped by the filter, count as zero). This is the primary measure, because a filter that only removes trades can flatter the per-trade average.

Verdict 1, BASELINE: VIABLE only if under P1 the holdout average P&L per all sessions is above zero for BOTH symbols. Otherwise NOT VIABLE. A dev-only positive result is not viable.
Verdict 2, per filter: SUPPORTED only if, under P1, in BOTH periods and for BOTH symbols, the filter's average P&L per all sessions is higher than the baseline's, AND the surviving condors number at least 15 in each cell. A cell under 15 is INCONCLUSIVE for that filter. Anything else is NOT SUPPORTED. Across the four cells: any NOT SUPPORTED cell makes the filter NOT SUPPORTED; otherwise any INCONCLUSIVE cell makes it INCONCLUSIVE; otherwise SUPPORTED.
Four filters are tested; consistency across all four cells is the guard against a lucky filter. Every filter, cell and failure is reported, and the result is read once.

## Run and code
- Extends `studies/study_cdr.js` behind a new option; default off, so the bt16 and bt52 runs are unchanged. Saved to kv `bt53` once, with spec and code hashes.
- The spec is pushed before or with the code. The study launches server-side, so the push restarts Render (check open positions first).
- Offline test with stubbed bars: haircut arithmetic (8h per condor), each filter boundary, per-all-sessions maths, and that default output equals bt16.

## What a good result would still not prove
A SUPPORTED filter would only justify a separate spec and a forward paper test. Backtest results are not profits, and the holdout is small.
