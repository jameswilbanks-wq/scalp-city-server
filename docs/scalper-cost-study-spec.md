# SPY scalper cost-structure study (bt49) — spec, FROZEN 2026-12-05 before any data was read

James, verbatim, 2026-12-05: "yes, do 1 and 2 3. yes, let's start with $30 a day". Context: James asked "what can we do to fix/improve the spy scalper? my goal is that this would make about $100 a day off of quick trades. would it be better to trade stocks instead of options?" Claude's arithmetic (not a result): round-trip cost is about 44% of the +12c target; random entry wins about 40% against a break-even of about 52%.

Research only. Read-only on local files. No orders, no server change, no rule change, no sizing change. Quantity in the live `ssc` / `ssc2` books stays 1 simulated contract. "$30 a day" is a yardstick for judging results (3 to 5 contracts at the measured per-contract figure), not a change to any book.

## Question
What do the scalper's frictions cost on real recorded quotes, and what does a trade with NO directional skill return under the frozen exit (+12c / -8c / 4 min) versus wider alternatives? The gap between that zero-skill return and zero is the edge the signal has to supply.

## Data
Local recorder files `spy_quotes/SPY_<day>_quotes.csv` (header-less, columns `ts,kind,close,high,low,volume,contract,bid,ask,bid_size,ask_size`, kind=quote rows only used), written by `spy_quote_recorder.py record`: Alpaca INDICATIVE option quotes (not OPRA), polled about once a second, a row only when the quote changes, strikes within +/- 4 of spot, same-day expiry, 09:30 to 11:36 ET. Pilot = 2026-12-04 (one session). Each later recorded session is added unchanged. One session proves nothing: no verdict before at least 20 sessions, and results are reported per day and as the average over ALL recorded sessions.

## Frozen execution (copied from `spy_scalper.py`, same units: cents per share = dollars per contract)
- Entry price = ask + 1c at the first quote of the contract at least 1 s after the entry minute boundary. Gate: bid > 0, ask - bid <= 2c, both sizes >= 1. (The $1.50 price cap is NOT applied: it blocked the only 12-04 signal, and its effect is a separate question; entries failing it are counted, not hidden.)
- Trigger on a later quote of the same contract with bid size >= 1: move = bid - entry price; move >= T is a target, move <= -S a stop. Exit at the next quote at least 1 s later with bid > 0 and bid size >= 1, price bid - 1c. Time exit: first quote at or after entry + H, then the same 1 s rule.
- Net per contract = exit price - entry price - 2 x 0.65 (fees). Any entry still unresolved when the file ends is counted and excluded.

## Entries (no signal needed; zero-skill baseline)
Every whole minute 09:45 to 11:29 ET. ATM contract = the recorded strike whose call and put mids (each quote at most 15 s old) are closest, at that minute. Call and put are measured separately and as their average (the average is the zero-skill return when the signal's side is unknown). Entries are independent hypothetical paths, NOT a portfolio: they overlap in time and are never summed into a daily P&L.

## Variants (frozen; no others will be added after seeing results, any addition is a new numbered variant)
| id | target T | stop S | max hold H |
|---|---|---|---|
| V0 | 12c | 8c | 4 min (the live rules) |
| V1 | 25c | 15c | 10 min |
| V2 | 40c | 20c | 15 min |
| V3 | 25c | 25c | 10 min |

## Reported per variant and side
Entries tried; passing the gate; resolved; share target / stop / time; mean net dollars per resolved contract (overall and by outcome); round-trip cost at the median spread (spread + 2c slip + 1.3c fees) as a share of T; the break-even win rate implied by that variant's mean win and mean loss. Also the spread distribution (median, 90th percentile, share <= 2c) by half hour. "Contracts needed for $30 a day" = 30 / (mean net per contract x trades per day), printed only when the zero-skill mean is positive and never with fewer than 20 sessions; otherwise the line says so.

## Not claimed
No signal is tested (the signal fired 1.43 times a day in bt45, 0.8 to 1.4 after the price gate). Indicative quotes polled once a second: lost updates, no queue position, no market impact at size. Costs at 3 to 5 contracts are not modelled. A positive zero-skill number would be a quoting artefact to investigate, not an edge.
