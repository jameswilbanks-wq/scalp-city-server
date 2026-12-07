# CDR entry-position study (bt52): spec FROZEN 2026-12-07 (James: "approve as written")

James, verbatim, 2026-12-07: "yes, build that study" (after "why didn't our iron condor do well today?"). The question came from today's SPY condor: entered at 10:40 ET with SPY near the bottom of its opening range, then closed on a range break for -$19.

Research only. Re-runs the bt16 logic (`studies/study_cdr.js`, unchanged rules) and ALSO saves one row per condor with the entry features below. No order, book, rule, limit or sizing change. Any live change would need its own spec and James's yes.

## Question (one primary comparison)
Among condors the CURRENT rules open, does entering with the signal bar's close away from the middle of the range predict a range-break exit (and a lower average P&L) compared with entering near the middle?

## Data
- Same as bt16: SPY and QQQ 1-minute bars (feed `sip`, adjustment `split`), real Alpaca option 5-minute bar closes, 2024-03-01 to the run date. Dev = before 2026-01-01, holdout = 2026-01-01 on, reported separately, never pooled for a decision.
- Stated unknowns, same as bt16: option legs are priced at bar close, not bid/ask (optimistic); the live book's daily budget, correlation cap and fee are not modelled; the 12-05 pricing fix in the live book has no counterpart here.

## Features, frozen before data is read (per condor)
1. `pos` = (signal-bar close - range low) / range width, 0 to 1. `off` = |pos - 0.5|. Buckets of `off`: centred (< 0.10), middle (0.10 to 0.20), edge (0.20 to 0.25, the most the rule allows).
2. Secondary, for context only: `drift` = (signal-bar close - 10:30 close) / range width.
3. Also saved: day, symbol, wing width, credit, exit reason, pnl, minutes held.

## Outcome and pass rule (frozen)
- Primary: share of condors exiting on "range-break", centred vs edge bucket, per symbol and period.
- Also reported: average P&L per condor and profit factor per bucket, and the average per ALL sessions (no-signal days count as zero).
- Verdict: SUPPORTED only if, in BOTH periods and for BOTH symbols, the edge bucket's range-break share is at least 15 points higher than the centred bucket's and its average P&L is lower, with at least 10 condors per cell. Fewer than 10 in a cell is INCONCLUSIVE for that cell. Anything else is NOT SUPPORTED.
- Every bucket and the secondary feature are reported, including failures. A rule such as "enter only near the centre" would be a new spec; this study only measures.

## Run and code
- `studies/study_cdr.js` gets an option `rows: true` that adds the per-condor rows (default off, so bt16 is unchanged). Saved to kv `bt52` once; spec and code hashes saved with it.
- The study launches server-side, so the push restarts Render (check open positions first; the liquidation poller loses a short stretch of data).
- Test: offline, with stubbed bars, to check the bucket maths and that the default run is identical to bt16.
