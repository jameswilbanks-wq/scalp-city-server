# ORB15 option-side study (`bt63`): spec FROZEN 2026-12-09

Status: FROZEN 2026-12-09. James, verbatim: "freeze it and start loser absorption spec". Never edited after a result is seen (a correction is a dated note beside it, or a new study). Read-only: no live rule, order, sizing or limit change. The ORB15 paper book keeps running unchanged. A live change needs its own spec, a forward test and James's explicit yes.

Origin: James, 2026-12-09, "yes" to a separate study of the option side after bt62 showed the ORB15 signal on the underlying is slightly positive (+0.06 to +0.07 R per symbol-day, both periods, before option costs; nothing tested improved it) while the live book is -$68 per contract on 16 trades (bt59). Question: where does the money go between the signal and the paper P&L?

## Questions (descriptive, fixed in advance)
- Q1 Premium stop source. On every forward ORB trade with a saved bid/ask path (kv `path:YYYY-MM-DD`, from 2026-11-30): minute the -50% premium stop first fires on the live bid path vs on closed 1-minute option trade prints (bt27 method). Report counts and the gap in seconds. Extends bt59 Part B2 with more days.
- Q2 What the premium stop costs or saves. Replay each forward trade on its saved bid path under exactly three exit sets: (a) as live; (b) underlying stop, target and time exit only (no premium stop), valued at the bid path at that time; (c) the bt27 -35% stop. No other variants. Report net per contract. Paths have a point about every 60 seconds, so replays are approximate; say so.
- Q3 Friction. Per trade: entry ask vs signal-time ask, spread at entry and at exit, exit price vs mid, fill delay. Report the average dollars per contract lost to each.
- Q4 Size. Share of total P&L from trades with qty above 1 (12-08 had two 5-contract trades). Report per contract and per trade.
- Q5 Historical premium stop value (no new data). From kv `bt27p` (1,330 rows): exit mix and average net per contract with and without the premium stop (L0 vs V1), by period (dev before 2026, confirmation 2026), and the share of premium-stop exits that the underlying would later have recovered (V1 result above the stop).

## Window and review
- Forward set: all ORB trades from 2026-11-09; Q1-Q3 use those with a saved path (about 4 now). Review once when at least 30 paths exist, or on 2027-01-31 if sooner, and report n plainly. Until then no verdict.
- Report forward, historical and any live results separately; fees and bid/ask included; average over all trading days alongside per trade.

## Decision rule
Descriptive only. Any variant that looks better than (a) in Q2 is a hypothesis for a NEW frozen forward test, never a rule change. No chance test is claimed at this sample size.

## Limits
- Few trades with bid paths today; 60-second path resolution; the live stop sees quotes the paths may miss (bt59 found two trades whose saved path never crossed the stop).
- Q5 is the only part with real sample size, and it uses 1-minute trade prints, which understate quote-based stops.
- A better stop will not fix a thin signal: bt62 says the signal is only about +0.06 R per day.

## Build (after freezing)
studies/study_orb_option_side.js (pure functions plus a Render lazy launch like bt59, because paths and prints live in Supabase and Alpaca), test, kv `bt63`; push after the close.
