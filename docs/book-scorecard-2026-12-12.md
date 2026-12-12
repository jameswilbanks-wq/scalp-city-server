# Book scorecard, 2026-12-12 (read-only; paper, simulated, before fees)

James, verbatim: "1. yes" to "Book scorecard ... average per all trading days, worst day, win rate".
Source: Supabase kv rows `rec:2026-11-09` to `rec:2026-12-11` (26 trading days), summing each book's closed `trades[].pnl`. These are FORWARD PAPER results from the live server, separate from every backtest. Nothing here is a profit.

## How to read it
- "Avg per trading day" divides by ALL trading days since the book's first trade (days with no trade count as zero), not just the days it traded.
- Many books are only 2 to 5 days old and many had their rules changed during the period (CSK slots and stop rule, ORB size 1 to 5 contracts on 12-04, bot dollar limits removed 12-10), so old days are not the same strategy as today. A young book's number is a streak, not an average. Under about 30 trades nothing here is a conclusion.
- The journal is the paper book's own fills: the natural bid/ask side at the logged quote, no commissions.

| Book (journal key) | First trade day | Trading days since | Trades | Total | Avg per trading day | Worst day | Down days |
|---|---|---|---|---|---|---|---|
| ORB15-2 (orb2k) | 12-10 | 2 | 4 | +$660 | +$330.0 | -$322 | 1 |
| AUTO v2 (auto2k) | 12-09 | 3 | 10 | +$174 | +$58.0 | -$59 | 1 |
| CSK (csk) | 11-12 | 23 | 58 | +$682 | +$29.7 | -$503 | 4 |
| AUTO (autok, v1) | 11-30 | 10 | 81 | +$47 | +$4.7 | -$305 | 5 |
| Gamma Fade (gfdk) | 12-10 | 2 | 1 | +$3 | +$1.5 | $0 | 0 |
| CDR iron condor (cdrk) | 12-07 | 5 | 2 | -$13 | -$2.6 | -$13 | 1 |
| Shadow trades (sh) | 11-09 | 26 | 125 | -$316 | -$12.2 | -$122 | 6 |
| FP (fpk) | 11-12 | 23 | 37 | -$568 | -$24.7 | -$269.9 | 4 |
| ORB15 (orbk) | 11-11 | 24 | 20 | -$913 | -$38.0 | -$228 | 9 |
| X9 (x9k) | 11-12 | 23 | 31 | -$891 | -$38.7 | -$317 | 6 |
| Gamma switch (gswk) | 12-09 | 3 | 30 | -$231 | -$77.0 | -$114 | 3 |
| Manual (mank) | 11-24 | 15 | 244 | -$1,171 | -$78.0 | -$1,402.1 | 7 |
| AUTO v1a (auto1ak) | 12-09 | 3 | 24 | -$245 | -$81.7 | -$306 | 2 |
| AUTO v3 (auto3k) | 12-08 | 4 | 63 | -$413 | -$103.3 | -$106 | 4 |

No trades yet (rows exist, zero trades): 9AM (am9k, 2 days), ORBN (orbnk, 3 days), OCS (ocsk, 1 day), Gamma pin fly (gpfk, 1 day). Exhaustion (exhk) starts Monday 2026-12-14. Retired or paused with no recent rows: the scalpers (paused 12-11), CDR (paused 12-11).

## What stands out (observations, not decisions)
- Only CSK has a real sample (58 trades, 23 days) and it is positive: +$29.7 a day, but the backtest says about +$5 a day per slot and it turns negative at $0.03 per leg, so the live streak is ahead of the history (docs/csk-real-cost-check-2026-12-12.md).
- ORB15 (20 trades, 9 down days of 24) and X9 and FP have 20 to 37 trades each and are clearly negative so far. ORB15-2 (+$660) has 4 trades in 2 days: nothing can be said. The planned ORB15-2 versus ORB15 comparison is on/after 2027-02-28.
- The Manual book has 244 trades and is the most negative (-$1,171, including one -$1,402 day). It is James's own trading, not a bot book; the daily goal in his notes ($400) is far from this average.
- AUTO v1/v1a/v2/v3 are 3 to 10 days old with different results; the entry-filter study (bt72) supported nothing, so these are being watched forward only.
- Gamma Fade, 9AM, OCS, GPF have too few trades to say anything.

## Not checked
Open positions at the time of reading, fees, and rule changes inside each book's period (see the note above). The `sh` key is the shadow log for the Sweep book (openShadow in server.js); shadow P&L is not a trading result.
