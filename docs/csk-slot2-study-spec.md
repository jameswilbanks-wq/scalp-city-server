# CSK slot-2 stress-skip study (`bt36`): should the 12:30 spread be skipped when the morning went against slot 1?

Status: **SPEC FROZEN 2026-12-02 BEFORE ANY DATA IS PULLED OR RUN.** Built and tested on synthetic rows only; not wired into server.js, not deployed, not run. James, 2026-12-02: "ok, let's try 1. and 2." then "build the 12:30 data pull and spec" (research only; read-only market data). Nothing here changes a live rule. A passing variant is only a candidate for a frozen forward-paper test, which needs James's separate yes to that specific change (CLAUDE.md).

## 1. Question
Live CSK sells a second 0DTE call spread at 12:30 (slot 2) in the same direction as slot 1. Live record: slot 2 is +$187 over 9 days and -$202 on 11-25, the day the market rallied through slot 1. Would skipping slot 2 when slot 1 is already in trouble (or the morning is strongly up) keep most of the average and cut the bad days?

## 2. Verified, assumed, unknown
- Verified (live, `csk-review-2026-12-02.md`): 33 trades 11-12 to 12-02, slot 2 = 10 trades, -$15 total, one day carries the loss. Far too few to decide anything; this study is the historical test.
- Assumed: same entry mechanics as bt35/live (short strike = round(price x 1.0045), $2 wide, credit 0.03 to 1.80, fill at the 5-minute option close; stop = value >= 3x credit on two consecutive 5-minute bars, filled at the second bar's value, optimistic). Historical option bars are trade prints, not bid/ask.
- Unknown: real 12:30 fills; the live $1200 correlation cap and the broker's 15:40-15:50 near-the-money close are NOT modelled (same as bt35).

## 3. Setup (same loader as bt35)
IEX 5-minute underlying bars from 2024-03-01, regular hours, sessions with 70+ bars. SPY and QQQ. Per session: slot 1 entered at the 11:00 bar close (the 10:55 bar), slot 2 at 12:30 (the 12:25 bar close), each only if its own credit is in range. Each trade's path to the close is stored (5-minute spread value and underlying) so every variant is re-scored without a refetch. Train = sessions before 2026-01-01, lock = 2026 onward, reported separately. Saved once to kv `bt36`, partial rows in `bt36p` (resumable), run server-side one shot after boot. Day 2026-12-02 and later are excluded from the pull.

## 4. Variants (fixed now; every one reported, failures included)
Every variant trades slot 1 exactly as live (3x stop, hold to expiry). Only slot 2 differs.
| id | slot 2 rule |
|---|---|
| S0 | always trade (control = live) |
| S1 | skip if slot-1 spread value at 12:30 >= 2x its credit (slot 1 is already in the red) |
| S2 | skip if the underlying at 12:30 is at or above 99.8% of slot 1's short strike (price within 0.2% of it, or through it) |
| S3 | skip if the underlying at 12:30 is at or above slot 1's short strike |
| S4 | skip if the underlying is up 0.50% or more from the 9:30 open at 12:30 (needs no slot 1) |
| S5 | skip if up 0.75% or more from the open |
| S6 | never trade slot 2 (reference for what slot 2 adds at all) |
If slot 1 was not traded that day, S1-S3 trade slot 2 (nothing to compare with). Neighbours for the plateau test: S1 alone has none (judged without criterion 7, stated now); S2-S3; S4-S5.

Costs: $0.01 per leg per fill (2 fills to open, 2 more to buy back); stress $0.03.

## 5. Control
S0 restricted to slot 1 (sessions to 2026-11-10) must reproduce `bt35` M3 per symbol and split (count within 2%, average per spread within $0.50). If it does not, every result is reported unverified.

## 6. Decision criteria (per symbol x variant S1-S5; ALL must hold for "forward-paper candidate")
Judged on the per-day total of slot 1 + slot 2 (zero on days with no trade), against S0.
1. Average per trading day at $0.01 is at least 90% of S0's in BOTH train and lock (zero or negative S0 average: the variant must not be lower).
2. Average of the worst 5% of days is better than S0's by at least 15% in BOTH train and lock.
3. Worst single day no worse than S0's in the lock period.
4. At least 100 trading days with a slot-2 trade in each of train and lock for S0, and the variant skips at least 20 slot-2 trades in each of train and lock (a filter that almost never fires proves nothing).
5. Average per trading day at $0.03 over the whole window above zero.
6. Paired bootstrap by day (4000 resamples, seeded, 99% interval) of (variant minus S0) average per day: lower bound above -$1.50.
7. Plateau: a neighbouring variant also meets 1 and 2 (S1 exempt, stated above).
Reported, not judged: slot-2-only average and worst, skipped days' slot-2 outcome (the money given up), win rate, up-day vs other-day averages, and the SPY+QQQ combined per-day worst (the live book trades both, correlated).

## 7. Interpretations fixed before the run
1. Unstopped spreads settle at min(width, max(0, close - short strike)); assignment ignored.
2. Skips by reason counted, never silent. Per-day average divides by all sessions in the split.
3. Historical results only; nothing is called profit; stop fills optimistic. S6 is a reference, not a candidate (removing slot 2 is a bigger change than filtering it; if S6 beats S0 that is reported plainly).
4. Study dates overlap the data bt35 already saw (slot 1). Slot 2 at 12:30 has never been scored historically, so this is its first look; the 2026 lock period doubles as the check, and no variant or threshold is added after seeing results.
5. No server change. Wiring the one-shot into server.js and deploying needs James's go and an after-hours push with no open CSK/AUTO position.

## 8. Amendment 2026-12-11 (storage key only; variants, rules and criteria unchanged)
James, 2026-12-11: "go on step 2" (the 12:30 slot study from docs/csk-down-days-plan-2026-12-11.md). The study was never run: kv `bt36` holds an unrelated GLD study, so the launcher found it and returned. The results are now saved to kv `bt73` (partial rows `bt73p`). No variant, threshold or criterion was added or changed, and no data had been pulled before this amendment. The control window in section 5 is still sessions to 2026-11-10; the pull runs to the last full session before the run.
