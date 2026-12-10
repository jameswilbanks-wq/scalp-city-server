# Exit audit on the live bid/ask paths (`bt69`) - FROZEN 2026-12-10 (James: "add 20% and 30% then freeze"), no data read

James, verbatim, 2026-12-10, to the three follow-up studies offered after bt66 (same grid on AUTO, exit audit on the real bid/ask paths, the -50% premium stop level): "yes to all three".

Status: FROZEN 2026-12-10 (James: "add 20% and 30% then freeze"). Research only. Descriptive: the sample is far too small for a verdict, and the spec says so before any data is read.

## 1. Why
Every backtest so far (bt27, bt66) used trade prices; the live books sell at the bid. The server has logged each open position's bid and ask about every 60 s since 2026-11-30 (kv `path:YYYY-MM-DD`, 9 sessions to 2026-12-10, labelled by book). This audit measures, on what actually happened: how far each trade ran in its favour and against it on the real bid, how much of the peak the live exit kept, and what the bt66 exits would have done on the same real bid paths.

## 2. Data
- kv `path:*` rows from 2026-11-30 through the session before the run, joined to the closed trades in `rec:*` (book, entry ask, exit bid, reason) by book, symbol and entry time. Trades with no path or fewer than 2 points are counted and listed, not guessed.
- Stated limits: one point about every 60 s (moves between points are missed); paths exist only while the server ran; books differ in rules, so results are shown per book.

## 3. Measures, per trade and per book
1. Peak bid and worst bid as % of the entry ask (best and worst point the trade reached on a sellable price).
2. Captured = (exit bid - entry ask) / (peak bid - entry ask) when the peak was above the entry ask.
3. Spread at entry and at exit (ask - bid), in $ and % of the mid, versus the $0.01-$0.03 per leg the backtests assumed.
4. Replay on the real bid path, sampled points only: L0 (what happened) versus bt66 Grid A arm +30/+50/+75/+100% with give-back 30/40%, Grid B +50/+100%, and D3 stall 10 minutes. Exit = the first sampled bid that triggers, else the actual exit.

## 4. Reporting rule (fixed now)
Descriptive only: no SUPPORTED or NOT SUPPORTED verdict below 100 closed trades per book. Results are averages per trade and per all trading days the book was on, never called profits. Forward paper, separate from every backtest.

## 5. Output
kv `bt69` (re-run monthly by James's say-so as the paths grow; each run a new dated row, never overwriting), EXPERIMENT_LOG entry. Runs locally or on the server read-only from kv; no market data needed.
