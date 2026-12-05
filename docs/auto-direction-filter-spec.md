# AUTO direction filter (bt48) — spec FROZEN 2026-12-05 before any variant was run
Frozen on James's approval, verbatim: "yes, freeze it and build the study" (2026-12-05). After this line the rules, measures, pass mark and variant list are not edited; the SHA-256 of this file is stored in the saved result. The forward check on real AUTO trades needs Alpaca 1-minute bars, so it is a separate read-only step done by hand after the historical run (the local runner has no network); it is never pooled with the historical numbers.
James, 2026-12-05, after the AUTO improvement review (Friday 2026-12-04: real -$252 on 11 trades; the hold-only shadow showed puts winning and calls losing on a down day): "let's push 1 and 4 but with 4 explain how you would come to that decision on direction", then "yes, draft the spec". This is candidate 4 (direction filter). Candidate 1 (wider stock-stop floor) is already covered by bt46 and the `autosh2` forward shadow (docs/auto-stop-floor-spec.md).

Research only, read-only: runs on this PC from the cached bt38 bars (`harness_local/sig/cache`) and the saved bt39 trade rows (`harness_local/auto/out/bt39.json`, `periods.older|recent.tradeRows`: 4652 and 1707 rows with day, sym, side, inMin, outMin, gross, reason). No network, no keys, no server, no Supabase, no broker. No live rule change. Friday's pattern is the motivation only; it is NOT evidence and is not used to choose any definition below.

## Question
Do AUTO's stock-history trades do better when the trade side agrees with the direction of the day measured at entry, and is the difference larger than chance and larger than simply taking fewer trades?

## Direction measures (3, fixed before any run; each uses only 1-minute bars that completed BEFORE the entry minute `inMin`, so nothing at or after entry is read)
- **M1 day move:** sign of (last completed close minus the prior session's final close). Zero gives 0.
- **M2 VWAP:** sign of (last completed close minus session VWAP from 09:30; typical price (h+l+c)/3 weighted by volume). Zero gives 0.
- **M3 opening range:** +1 if the last completed close is above the 09:30-10:00 range high, -1 if below the low, 0 inside. Entries before 10:00 are not allowed by the AUTO rules, so the range is complete.
Side convention: call = +1, put = -1. **Agree** = trade side equals the measure's direction. **Not-agree** = opposite or 0. Both subsets are reported (they partition the control trades), so a result cannot hide in one half.

## What is varied
Only which of the control trades are kept. Control = the saved bt39 trade list, unchanged: OLDER 4652 trades (1993 days), RECENT 1707 (729 days), 1.0 bp round trip (0.3 and 2.0 shown).
**Approximation, stated:** removing a trade in the live rules would also change later trades (daily limit, open-position cap, 15 minute wait, the 2-loss stop that the live book no longer has). Primary analysis ignores that and subsets the fixed list. If any measure passes, a second run with the veto inside the simulation is required before anything else (it changes `study_auto.js`, so it needs James's yes).

## Control checks (required)
1. Re-derive the control from the saved rows: OLDER mean -1.28 bp per trade at 1.0 bp, RECENT -1.55; all-days per-day mean -2.99 and -3.62. If they do not match, every number is labelled UNVERIFIED.
2. No-lookahead test (`test/auto_dir.test.js`): for sampled trades, truncate the bars at `inMin` and recompute M1-M3; the values must be identical; planted-leak variants (read the entry bar, read the next bar) must each be caught.

## Measures (per measure, per period, per subset)
Trades, share of control trades, trades per day, mean net bp per trading day over ALL days (days with no kept trade count as zero), mean net bp per trade, win rate, average win and loss, stop-exit share, worst day. Report call-side and put-side separately inside each subset. Day-resample bootstrap 95% interval (2000 draws, fixed seed) for the per-trade mean and for the per-day difference versus control.

## Chance and size control (required)
Dropping trades changes the per-day mean mechanically. For each measure and period, draw 500 random subsets of the control trades with the same number of trades as the Agree subset (seed fixed) and report where the Agree result sits among them (percentile of per-day mean and of per-trade mean).

## Pass mark (written before any run)
A measure PASSES only if, in BOTH periods:
1. the Agree subset's mean net bp per trade at 1.0 bp is above 0 with the 95% interval above 0;
2. its per-trade mean and its per-day mean are above the 97.5th percentile of the equal-size random subsets;
3. it keeps at least 300 trades in the period;
4. it is not worse than the Not-agree subset in either period.
3 measures x 2 periods = 6 cells; no multiple-comparison correction (stated), which is why both periods must agree. Both periods were already seen by bt39, bt46 and bt47, so neither is untouched: this is a screen, not a confirmation.
**A PASS** only opens (a) the inside-the-simulation re-run, (b) a Stage 2 test with real option prices (which bt39 never had), and (c) a logging-only forward flag on live AUTO trades ("would the filter have blocked this?"), each needing James's explicit yes. **No pass** is recorded as a failed screen and the idea is closed unless James reopens it.

## Variants counted (all reported, including failures)
M1, M2, M3 = 3 variants, plus the random-subset control. No threshold, deadband or time-window tuning: any extra variant is added to this count before it is run.

## Forward check (descriptive, separate)
The real AUTO trades since 2026-11-30 (about 40, 5 trading days) are split by the same three measures computed from Alpaca 1-minute bars up to each entry minute, and reported as forward paper, before fees, never pooled with the historical numbers and never as evidence by themselves.

## Not tested, stated limits
Option prices, option stop, give-back, break-even, +100% target, spreads, time decay, the live book's removal of daily limits. The signal already FAILED bt39 (91% of random runs as good), so no result here makes AUTO profitable; this asks only whether a direction condition separates better trades from worse ones. Results are hypothetical underlying moves in basis points, not profits.

## Build notes (added during the build, before any result; they clarify, they change no rule, measure, pass mark or variant)
- **B1 trading-day denominator.** "All days" means the days bt39 could trade: at least 5 earlier sessions and a prior week and a prior month in the data (the study_auto.js buildSym rule). That is 1993 OLDER days (2016-02-01 on) and 729 RECENT days, as the control check requires. The first control-check attempt used every cached session (2012 OLDER days, per-day mean -2.96 against the saved -2.99); the per-trade mean already matched, so it was a denominator difference only. No variant result had been computed. The runner now applies the bt39 rule.
- **B2 control check on real data (2026-12-05, `node tools/run_dir_local.js check`, writes nothing):** OLDER 4652 trades, 1993 days, -1.28 per trade, -2.99 per day; RECENT 1707, 729, -1.55, -3.62: all match bt39. Truncation spot check on 173 real trades (every 37th): 0 mismatches. 0 saved trades lacked session data.

## Build list (after James approves and the spec is frozen)
`studies/study_auto_dir.js` (pure functions, no I/O), `tools/run_dir_local.js` (reads `harness_local`, writes `harness_local/auto/out/bt48.json` with SHA-256 of spec and code), `test/auto_dir.test.js`. Local only; no `server.js` change, no push beyond docs until the result is reviewed.
