# CSK variable-entry study (`bt43`): should the 11:00 call spread's strike distance or the decision to trade depend on the day's conditions?

Status: **SPEC FROZEN 2026-12-04 BEFORE ANY DATA IS PULLED OR RUN.** Research only; reads market data, writes kv `bt43` (partial rows `bt43p`, resumable). Nothing here changes a live rule. A passing variant is only a candidate for a frozen forward-paper test, which needs James's separate yes to that specific change (CLAUDE.md).
James, 2026-12-04: "here's another thought on csk book. would it improve things if we made the entries variable based on market conditions of the day?" then, after both families were offered (volatility-scaled distance and skip filters), "yes, let's test it". Taken to mean BOTH families.

## 1. Question
Live CSK sells, at 11:00 ET, the call nearest 0.45% above price, $2 wide, 3x-credit stop, held to expiry. The 0.45% is the same on a calm day and a violent one. Would (a) scaling the distance to that day's volatility, or (b) skipping some days, keep most of the average and cut the bad days?

## 2. Verified, assumed, unknown
- Verified (live record, `csk-review-2026-12-02.md`): 33 simulated trades 2026-11-12 to 12-02; 5 stops at 3x credit lost $585; 11-25 (rally day) lost $503 across four spreads; small credits ($0.13 to $0.19) appeared on 12-01 and 12-02. Far too few days to decide anything; this study is the historical test.
- Assumed: same mechanics as `bt35`/live slot 1 (short strike = round(price x (1 + d/100)), $2 wide, credit 0.03 to 1.80, fill at the 5-minute option trade price, stop = value >= 3x credit on two consecutive 5-minute bars filled at the second bar's value, else settle at min(width, max(0, close - short strike)), assignment ignored). Historical option bars are trade prints, not bid/ask, so stop fills are optimistic.
- Unknown / NOT modelled: real fills, the live $1200 correlation cap, the per-day switch, the broker's 15:40 close of near-the-money spreads, slot 2 (12:30 stays as live and is not studied here), the economic calendar (no event-day filter).
- Overlap, stated: the live rule (0.45%, 3x stop, 11:00) was chosen from this same 2024-2026 history. The 2026 "lock" is therefore not clean for the control; it only checks that a change does not hurt on the later part. All variants share this.

## 3. Setup
IEX 5-minute underlying bars from 2024-03-01 (open, high, low, close), regular hours, sessions with 70+ bars. SPY and QQQ. Window ends 2026-12-01 (2026-12-02 and later excluded). **The first 10 sessions are dropped for every variant including the control** (the volatility measure needs 10 prior sessions). Train = sessions before 2026-01-01, lock = 2026 onward, reported separately.
Inputs, all known at the 10:55 bar close (the entry decision; no lookahead): entry price p = close of the 10:55 bar; open = first bar's open; M = (highest high - lowest low over the 09:30 to 10:55 bars) / p x 100; Up = (p / open - 1) x 100; A10 = average over the previous 10 sessions of (day high - day low) / day close x 100.
Saved once to kv `bt43`, partial rows in `bt43p` (resumable), run server-side one shot, started after the close and left to run over the weekend (many Alpaca calls). Each day stores every distinct strike's path (5-minute spread value and underlying) so every variant is re-scored without a refetch.

## 4. Variants (fixed now, constants not tuned on any data; every one reported, failures included)
Entry decision at the 10:55 close. d = distance above price in percent, strike = round(p x (1 + d/100)), skipped with the reason counted if the strike is not above p.
| id | rule |
|---|---|
| V0 | d = 0.45 always trade (control = live slot 1) |
| D1 | d = clamp(0.5 x A10, 0.30, 0.90) (distance scaled to the recent daily range) |
| D2 | d = clamp(1.0 x M, 0.30, 0.90) (distance scaled to this morning's range) |
| K1a | d = 0.45, skip if Up >= +0.50 |
| K1b | d = 0.45, skip if Up >= +0.75 |
| K2a | d = 0.45, skip if M >= 0.60 |
| K2b | d = 0.45, skip if M >= 0.80 |
| K3a | d = 0.45, skip if A10 >= 1.20 |
| K3b | d = 0.45, skip if A10 >= 1.50 |
Neighbours for the plateau test: D1 with D2; K1a with K1b; K2a with K2b; K3a with K3b. Every variant keeps the credit range 0.03 to 1.80, the 3x stop and hold to expiry. Costs: $0.01 per leg per fill (2 fills to open, 2 more to buy back); stress $0.03.

## 5. Control
V0 on the common sessions (sessions to 2026-11-24, first 10 dropped on BOTH sides) must reproduce `bt35` M3 per symbol and split (count within 2%, average per spread within $0.50). If it does not, every result is reported as unverified.

## 6. Decision criteria (per symbol x variant, ALL must hold for "forward-paper candidate")
Judged on the per-session total (zero on sessions with no trade), against V0.
1. Average per session at $0.01 is at least 90% of V0's in BOTH train and lock (V0 average zero or negative: the variant must not be lower).
2. Average of the worst 5% of sessions is better than V0's by at least 15% in BOTH train and lock (V0 worst-5% average negative: improvement of at least 15% of its size).
3. Worst single session in lock no worse than V0's.
4. Fires: V0 trades at least 100 sessions in each of train and lock; a skip variant skips at least 20 V0 trades in each of train and lock; a distance variant uses a different strike from V0 on at least 100 sessions in each of train and lock.
5. Average per session at $0.03 over the whole window above zero.
6. Paired bootstrap by session (4000 resamples, seeded, 99% interval) of (variant minus V0) average per session: lower bound above -$1.50.
7. Plateau: a neighbour also meets 1 and 2.
Label **IMPROVES** (stronger than candidate) only if all seven hold and the lower bound in 6 is above zero. Reported, not judged: share of sessions traded (next to every average, so "it traded less" cannot pass as better), skips and no-price counts by reason for every variant, win rate, the stop count, the average and worst of the sessions the variant skipped or re-struck (the money given up), SPY+QQQ combined per-day worst (the live book trades both, correlated).

## 7. Interpretations fixed before the run
1. Skips and missing prices are counted by reason for every variant, never silent. Per-session averages divide by all sessions in the split. Wider strikes have sparser prints, so more "no price at entry" and "credit out of range" outcomes are expected for D1/D2; they stay in the denominator as zero.
2. Multiple testing: 8 variants x 2 symbols = 16 comparisons. At a 1% level per test there is roughly a 15% chance that at least one passes by luck alone; the seven joint criteria are stricter than that, but a pass is evidence for a forward test, not proof.
3. Historical results only; nothing is called profit; stop fills are optimistic; trade prints are not bid/ask.
4. No variant, constant or threshold is added after seeing results. Anything new is a new counted study.
5. No server change before the run: wiring the one-shot into server.js and deploying needs an after-hours push with no open CSK or AUTO position. The storage key `bt43` was checked free on 2026-12-04; `bt36` is taken by an unrelated study, so `study_csk_slot2.js` must not run under its default key.
