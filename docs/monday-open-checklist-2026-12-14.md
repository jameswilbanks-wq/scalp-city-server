# Monday 2026-12-14 open checklist (what to look at, nothing to change)

James, verbatim: "3. yes" (checklist for Monday's open). Times are ET. Each item names where to look. Nothing here is verified yet; it is the list of things that were pushed or changed on Friday and have never run on a market day.

## Before 9:30
1. Render service `scalp-city-server` shows `live` (last deploy 3fa4c38) and no restart loop in the logs.
2. Deck: hard refresh (Ctrl+F5). The Exhaustion scoreboard box and the Books-page Exhaustion card show. If either is missing, check the browser console and tell Claude.
3. Books-page roster says: CDR and the four scalpers are paused (env CDR_ON=0, SPYSCALP=0); Exhaustion, 9AM, Gamma Fade, ORB15, ORB15-2, ORBN, X9, FP, OCS, GPF, AUTO v1a/v2/v3, CSK live. Compare with the live list; a book that says live but should be paused is a bug.

## 9:30 to 10:15
4. Exhaustion shows "first setups from 10:15" and then "watching for an exhaustion candle". It cannot enter before 10:15 ET.
5. 9AM has made no trades in its 2 days so far (the reasons were explained on 12-11). Look at its signal line, not only the P&L.
6. OCS and GPF have rows for 12-11 only and zero trades; the Gamma switch has traded since 12-09 (30 trades, down 3 days of 3). Look at their state lines for a reason string. A silent "watching" all day with no reason would be the same kind of bug as the earlier ones (no delta, no gamma reading).

## During the day
7. First Exhaustion signal: the line should read ready or skipped with a reason (stop too wide, no volume spike, stop hit before the break). A trade should show on the card with the entry ask, the bid, and open P&L; the journal row is `rec:2026-12-14` key `exhk`.
8. CSK: slots at 11:00 and 12:30; the daily average reference is about +$5 a slot in the backtest, so one -$250 day is normal at 1 in 4.

## After 16:00
9. Supabase `rec:2026-12-14`: every book key present; `exhk.trades` and `exhk.missed`; `exhk.st` for each symbol.
10. Egress: recheck the pg_stat_statements delta after this trading day (the follow-up noted after the 12-09 fix).
11. Tuesday 12-15 and 12-16: guard replay re-run and the stack-log judge are due on or after 12-16.

If anything above is off, do not change code during market hours: write down the time and the line and bring it to Claude after 16:00.
