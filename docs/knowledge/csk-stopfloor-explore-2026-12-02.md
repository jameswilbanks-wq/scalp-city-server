# CSK candidates 1 and 2: first look at saved data (2026-12-02, read-only, nothing changed)

James, 2026-12-02: "ok, let's try 1. and 2." (after my CSK review, `csk-review-2026-12-02.md`). This is the first look; it is exploratory, NOT the frozen test, and it used the same data a frozen test would use, so its numbers cannot count as holdout evidence. New file; supersedes nothing; linked from the review doc.

## Candidate 1: stop with an absolute-dollar floor (re-scored from saved `bt35` rows, 11:00 slot only)
Rule tried: buy back when spread value >= max(3 x credit, credit + FLOOR) on two consecutive 5-minute bars (FL25 = $0.25 ... FL100 = $1.00). FL25 to FL100 are all the floors tried; none dropped. Costs $0.01 per leg per fill, stop fills at the triggering bar's value (optimistic, as in bt35). Train = before 2026-01-01, lock = 2026 on. Average per spread, all sessions.

| | train avg | train worst-5% avg | lock avg | lock worst-5% avg | lock worst |
|---|---|---|---|---|---|
| SPY hold | 4.82 | -155 | 6.82 | -158 | -198 |
| SPY 3x (control) | 2.25 | -115 | 4.18 | -99 | -131 |
| SPY FL25 | 2.62 | -115 | 4.11 | -99 | -131 |
| SPY FL50 | 3.33 | -118 | 4.30 | -110 | -198 |
| SPY FL75 | 3.07 | -119 | 5.29 | -122 | -198 |
| SPY FL100 | 3.60 | -125 | 6.76 | -135 | -198 |
| QQQ hold | 4.43 | -156 | 8.47 | -169 | -189 |
| QQQ 3x (control) | 1.46 | -134 | 6.92 | -125 | -146 |
| QQQ FL25 | 1.45 | -134 | 6.84 | -125 | -146 |
| QQQ FL50 | 1.35 | -134 | 5.91 | -123 | -146 |
| QQQ FL75 | 2.05 | -134 | 6.08 | -134 | -185 |
| QQQ FL100 | 2.69 | -138 | 5.49 | -137 | -185 |

Plain reading: a bigger floor behaves like a looser stop. It raises the average a little and makes the bad days worse, moving toward hold-to-expiry. It does not give "same downside, more profit"; it trades one for the other, and the lock-period worst day goes from -$131/-$146 to -$198/-$185 once the floor reaches $0.50 to $0.75. On the 3x credit stop the average per spread is only $1.5 to $7, so the whole question is small money either way. No frozen criteria were applied; nothing here is a pass or a fail, and none of it is a forward-paper or live result.

## Candidate 2: skip slot 2 when slot 1 is under stress
Cannot be tested on `bt35` (11:00 slot only). Live slot 2 has 10 trades; 9 of them are fine and one day (11-25) is the whole loss, too few to judge. A fair test needs 12:30 entries over the same 2024-2026 window: option bars at 12:30 for about 650 sessions per symbol. That is a new data pull and a new study with its own frozen spec; not started.

## What is needed from James before anything goes live
"Try" is read here as: run the tests. It is NOT read as approval to change the live 3x stop or the slot-2 rule. A live change needs a frozen spec, a passing result and his separate yes to that specific change (CLAUDE.md).
