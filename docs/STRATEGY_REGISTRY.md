# STRATEGY_REGISTRY.md — Scalp City

Last updated: 2026-11-19 (ORPB `bt29` and RB15 `bt28` results; Sweep variants study `bt30` noted).

Specifications, versions, status, and results for every strategy. Rationale/approval dates are in DECISIONS.md; backtest detail is in EXPERIMENT_LOG.md; limits/suspension rules are in RISK_POLICY.md.

---

## Cross-book risk governor — correlation-aware exposure cap (added 2026-11-14)

Not a strategy of its own — a gate that applies to every book below before it opens a new position. Sweep, ORB, X9, FP (now retired), CSK, and CDR each have their own per-book risk rules, but SPY and QQQ move together, so several books being open on them at once creates combined exposure that no individual book's own cap sees. `server.js` sums each open position's estimated max-loss dollars by symbol group (`CORR_GROUPS`, default `SPY,QQQ`) across all books, and skips a new entry in **any** of them if it would push that group's combined open risk over `CORR_CAP_USD` (default $500 — a reasoned placeholder, flagged for James's confirmation, see RISK_POLICY.md). `CORR_CAP_USD=0` disables it. See RISK_POLICY.md for the full rationale and DECISIONS.md (2026-11-14) for the approval trail.

## AI trade-management overlay — shadow-log only, CDR only (added 2026-11-14)

Not a strategy or a trading authority — an advisory layer James asked to add, built from a Python prototype he supplied (`ai_trade_overlay.py`, saved in the project docs and ported to `ai_overlay.js` in the server repo). For each CDR entry candidate and each open CDR position, it asks Claude (via the Anthropic API) for an ENTER/WAIT/HOLD/REDUCE/EXIT opinion given a fact snapshot, and **only logs that opinion** to `cdrk.aiShadow` — nothing in any book's entry/exit/risk code reads it. It cannot invent or resize a trade, cannot override the deterministic exit engine (`base_exit` always wins without consulting the model), and fails safe to `DEFER` on any staleness, timeout, schema problem, invented-evidence citation, or logging failure. 7/7 safety tests pass without needing a live API key.

Scope was James's explicit choice on 2026-11-14: CDR only (not Sweep or CSK), shadow-log only (not acted on). Deployed commit `816c6de`, live but **inert** — `AI_OVERLAY_ON=0` by default and `ANTHROPIC_API_KEY` is not yet set on Render, so no shadow decisions have actually been logged yet. As of 2026-11-18, this is also explained by CDR having fired zero live trades in 8+ days (see the CDR section below) — there's been nothing to shadow regardless of the key. See RUNBOOK.md for the env vars and DECISIONS.md (2026-11-14) for why this design is compatible with the project's standing "deterministic code for order validation and risk enforcement, no unconstrained LLM as sole order authority" rule. Before any extension beyond CDR or any real effect, this needs the same validation discipline as any other strategy change — enough shadow decisions to judge against CDR's own deterministic calls.

## IB / "Levels" — Initial Balance Failed Auction & Trend Continuation — STAGE 0 FAILED, NOT ADVANCING

**Status: Stage 0 signal study complete (2026-11-14) and did NOT pass. No Stage 1 options backtest should be built on this signal as currently specified. Dormant unless re-specified with new evidence or a materially different rule set.**

**Source:** a YouTube video James shared. This session could not reach YouTube directly (hard network block in this container, confirmed via yt-dlp, WebFetch, and a third-party tool, all independently blocked) — a different Claude session with working video access watched it and wrote the proposal (`claude/ib-strategy-spec.md`). This session reviewed that spec critically rather than adopting it wholesale, and surfaced its flagged open decisions to James for approval before building anything.

**Hypothesis:** the first 60 minutes of trading (9:30-10:30 ET) sets an "Initial Balance" (IB) — a high (IBH), low (IBL), and midpoint (IBM) — that the rest of the day tends to interact with predictably. Two setups:
- **Failed Auction (FA):** price breaks outside the IB, fails to hold, closes back inside → trade reverts toward IBM.
- **Trend Continuation (TC):** the IB itself trended one direction; price later pulls back to IBM with an anchored-VWAP (AVWAP, from the 9:30 open) confluence and rejects → trade continues toward the IB extreme.

**James's approvals (2026-11-14), all three decisions the spec flagged as needing his sign-off:**
1. Build Stage 0 (the no-cost, no-options, no-trading-effect underlying-price signal study) — approved and built.
2. If Stage 0 passes and the project moves to an options expression later, use single-leg long calls/puts (same expression as Sweep), not a spread — approved, now moot since Stage 0 failed.
3. Block new IB entries that would oppose an already-open position in the same symbol — approved, now moot since Stage 0 failed.

**What was built:** `study_ib.js`, deployed commit `f54f31b`, kv key `bt24`, ran against real 5-minute Alpaca stock bars for SPY/QQQ (NOT options, no money, zero effect on any book). Computed IBH/IBL/IBM and an AVWAP, applied an IB-width-band filter and an AVWAP-chop-count filter, ran both setups with a stop-first tie-break, recorded outcomes as R-multiples with a flat 0.05R haircut, split dev (2024-03-01 to 2026-07-13) vs. holdout (2026-07-14 to 2026-11-13), and ran a ±25% parameter-sensitivity sweep plus a drop-best-5-trades robustness check.

**Result (see EXPERIMENT_LOG.md, `bt24`, for full numbers): FAILS the pre-registered pass criteria.** Dev expectancy is negative in all 4 setup/symbol combinations (avgR -0.007 to -0.294). Holdout looks positive on its face but every bucket falls short of the ≥40-signal minimum (n=7-38) and the apparent edge disappears when the best 5 trades are dropped from the combined sample (all 4 buckets go negative). The parameter-sensitivity sweep shows fragility (TC swings from strongly positive to strongly negative depending on which single parameter moves) rather than robustness. This is the same shape of false positive as `bt5` and `bt23`: a short, recent window with a few outsized winners dressed up as an edge.

**Explicitly not implemented for this run:** economic-event/holiday filters (CPI/PPI/FOMC/NFP) — doesn't change the verdict, since dev was already negative before that gap could help or hurt it.

**What would need to change before revisiting this:** either new evidence the FA/TC mechanical rules were mis-specified (e.g., the IB-width-band or chop-cross filter parameters are wrong in a way that's fixable, not just tuned-to-fit), or a genuinely different hypothesis — not re-running the same rules on more data. See `claude/brt-strategy-spec.md` for a related but distinct "levels family" hypothesis (break-and-retest, successful breaks rather than failed ones) currently under review — not yet approved or built.

## BRT — Break & Retest of Critical Levels — PROPOSAL ONLY, NOT APPROVED, NOT BUILT

**Status: a full spec exists (`claude/brt-strategy-spec.md`) but nothing has been built and James has not yet approved any of it. Same "levels family" as IB above (level-based, SPY/QQQ, early-session reference points) but a distinct, partly opposite hypothesis — IB fades failed breaks, BRT trades successful ones that hold through a retest.**

**Source:** a YouTube video ("I quit my job as a Teacher with this beginner friendly strategy," channel Bossupwiththehayes) that a different Claude session (without video access to this session, same situation as IB) watched and transcribed into a spec. That session explicitly could not reach this project's GitHub repo or Render deployment either, so it correctly scoped itself to writing the proposal only and flagged that the actual build has to happen in a session that has repo access (see RUNBOOK.md — this is a structural fact about which chat surfaces carry which tools, not a bug to "fix").

**Hypothesis:** support/resistance levels (pre-market high/low, previous-day high/low, hourly pivot highs/lows) that price breaks through and then successfully retests (old resistance holds as new support, or vice versa) tend to continue in the breakout direction. Two target levels, with 50% scaled out at the first and a runner toward the second.

**Full spec, pre-registered validation plan, and the open decisions below are in `claude/brt-strategy-spec.md`** — not duplicated here since nothing has been approved yet. Key points:
- Explicitly sequenced to read `bt24` (IB) first, which is now done — see above. IB's Stage 0 failure doesn't by itself disqualify BRT (it's a different, partly opposite hypothesis — successful breaks vs. failed ones), but the two should be tracked as one "levels family" for multiple-comparisons purposes per the spec's own section 7/section 11 item 5.
- Three ambiguous transcript readings flagged as needing confirmation (close-based break confirmation, entry-bar trigger rule, stop-to-breakeven after first target).
- Contract-count/scale-out economics flagged as depending on the same pending live-cap revision that gates IB's sizing.
- Would reuse the Stage 0 harness pattern from `study_ib.js`, as `study_brt.js` / kv `bt25`.

**Nothing moves on this until James answers the open decisions in the spec's section 11.** Still unstarted as of 2026-11-18 — attention this week went to the live-trading review (FP trend filter, CDR backtest) instead, at James's direction.

## Sweep (main book) — ACTIVE, real-order pilot — ⚠ lock-period backtest flag (2026-11-18)

**Hypothesis:** price poking through a recent range with a rejection wick tends to reverse.
**Underlyings:** SPY, QQQ. **Expiry:** 0DTE.
**Entry:** price pokes through the low or high of the prior 20 one-minute bars with a long wick, then closes back inside. A sweep of the low buys a call, of the high a put. Entries 9:45 AM-3:30 PM ET.
**Exit:** stop just beyond the wick on the underlying, then trails one stop-distance behind the best price (the "run" exit, adopted 2026-11-10). No profit target. Safety: -50% premium stop, flat before close.
**Execution:** since 2026-11-12, places **real market orders against Alpaca's own paper account** (not simulated fills) — a pilot to test fill-assumption realism. Hardcoded to `paper-api.alpaca.markets`; `SWEEP_REAL_ORDERS=0` reverts to simulated fills. **Known gap, confirmed 2026-11-14: Alpaca supports market/limit orders only for options — no broker-resident stop/bracket order exists to protect this position if the Render app itself goes down.** See RISK_POLICY.md "Known gap."
**Status:** the only active main-book trigger as of 2026-11-13 (EMA/VWAP/15-min-break retired, see below). One position at a time on the main book; cools down after a stop. Subject to the cross-book correlation cap above. 2026-11-18 live review: healthy, no change proposed or made.
**Per-symbol split (`bt8`, the live "run" exit, read 2026-11-18):** QQQ train n=863 avg $0.18/trade PF 1.02 → lock n=308 avg **-$2.67**/trade PF 0.81. SPY train n=1083 avg $0.70/trade PF 1.08 → lock n=473 avg **-$3.44**/trade PF 0.63. **Both symbols go negative in the lock/holdout period under the exit currently live.** QQQ is "less negative" than SPY, so there's no case here for isolating toward SPY, but neither symbol shows a real edge in this split — flagged as a blocker (see PROJECT_STATE.md) for a closer look, not yet investigated further.
**Results:** see EXPERIMENT_LOG.md (bt, bt3, bt4, bt8).
**Live forward paper, 2026-11-11 to 2026-11-19 (main-book "run" trades, read from the `rec:` rows; small sample):** 41 trades, 15 winners (37%), -$208 (avg win +$26.7, avg loss -$23.4); 0DTE calls 22 trades -$328, puts 16 trades +$111; 2026-11-19 alone 6 trades, 1 winner, -$216 (wider wicks: stop distances $0.65-$1.72 vs $0.10-$0.50 earlier, so larger dollar losses at one contract). **2026-11-19:** James asked how to improve it; he approved the read-only study `bt30` (fade, wick-size cap, with-trend filters; `sweep-variants-study-spec.md`) and chose to leave the live pilot as is for now. No rule change.

**SWEEPX improvement pack (added 2026-11-19, live 2026-11-20, strategy version `sweep-run-2`; original = `sweep-run-1`).** Applies only to Sweep entries; the signal, the wick stop, the 1R trail and all exits are unchanged. Rules, each with its own switch (default on; `SWEEPX_ON=0` = old behavior): `SWEEPX_LIMIT` limit entry at the mid rounded up to the cent, capped at the ask, canceled after `SWEEPX_LIMIT_MS` (30000) and not chased, never a market fallback; `SWEEPX_SPREAD` skip if quoted spread > `SWEEPX_MAXSPREAD` ($0.03); `SWEEPX_TIME` signal bar 10:00-14:59 ET only; `SWEEPX_LEVEL` sweep bar must also poke through and close back across the prior-day high/low or the opening-range high/low (the prior day must be a complete session, the opening range needs 13+ bars); `SWEEPX_RVOL` volume >= `SWEEPX_RVOL_MIN` (1.5) x the prior-20-bar mean. Missing data fails open. Journal: `r.sweepx` (features, blocks, `fill` = filled/timeout/canceled, `fillPx`, `limitPx`). **Status: three untested hypotheses switched on together by James's choice; attribution is by the journal, not by A/B.** Judge forward-paper only, separately from `bt8`/`bt30`.

## EMA cross (main book) — RETIRED 2026-11-13

**Hypothesis:** a 1-minute close crossing the 50 EMA signals a new short-term direction.
**Entry (as last configured):** crosses agreeing with both EMA slope and VWAP side skipped (`EMA_FILTER`).
**Exit (as last configured):** dollar exits (+$25 target, -$20 stop, trail, 15-min time stop, 1 ATR underlying stop, EMA-recross exit, flat before close).
**Status:** still coded (`TRIGGERS=ema` or `all` would re-enable), but retired by James's decision after three separate studies (`bt`, `bt2`/`bt3`, `bt23`) found no profitable entry/exit/timeframe/filter combination on SPY or QQQ. `bt23` specifically tested 60 combinations (5 EMA period/timeframe pairs × fresh-cross filter on/off × 3 exits × 2 symbols) and cleared breakeven on zero of them. Also specifically checked and rejected the idea that EMA does better on QQQ than SPY (statistically indistinguishable average PF over the full backtest, despite a live 5-day sample looking that way). No path back to being trusted without new evidence.

## VWAP cross (main book) — RETIRED 2026-11-13

Never had a real edge in any study (`bt`, `bt2`). Retired alongside EMA.

## 15-minute-break (main book trigger) — RETIRED 2026-11-13

**Not the same thing as the separate ORB book below** — this was a main-book trigger variant, superseded functionally by the dedicated ORB book anyway. Retired alongside EMA/VWAP.

## ORB — opening-range breakout (own book) — ACTIVE

**Hypothesis:** a decisive break of the opening range tends to continue.
**Underlyings:** SPY, QQQ. **Expiry:** 0DTE. One trade per symbol per day.
**Entry:** range = 9:30-9:44 ET (15-minute version, adopted 2026-11-12 over the original 5-minute version). First 15-minute candle close beyond the range (candles starting 9:45, 10:00, ..., last one starting 15:00) buys a call (above) or put (below).
**Exit:** stop at the opposite side of the range; target 1.25R; stop moves to entry once +0.5R (underlying-based, "breakeven" exit reason); flat before 3:30 PM ET; -50% premium stop.
**Size (2026-12-08):** 1 contract, `ORB_QTY=1` on Render (5 from 2026-12-04 to 12-08).
**Env:** `ORB_ON` (on/off), `ORB_MODE` (5 or 15, currently 15), `ORB_R` (1.25), `ORB_BE` (0.5).
**Timing (2026-12-05, James: "yes, build 1 and 4 for ORB15"):** open ORB15 trades are now also checked every 4 s by `fastOrb` (`ORB_FAST_MS`, 0 = off) instead of only on the 20 s tick; every rule above is unchanged (timing only, see RISK_POLICY and DECISIONS of that date). Trade rows carry `via` (`fast` or `tick`); every price check is logged in kv `orbq:DAY` (`ORB_FASTLOG=0` off). ORB entries still wait for the tick.
**Signal detection (changed 2026-11-18, commit `7d78f9b`):** `orb15.js` returns the first closed 15-minute candle beyond the range, so a slow tick or restart no longer loses the day; stale signals and incomplete opening ranges are logged as skips. Trade rows now also record `entryBid`, `exitAsk`, `spreadIn`, `spreadOut`, `delta`, `iv`. Entry/exit rules unchanged.
**Results:** `bt13` — positive in 2024-25 and 2026 on both symbols, ~+$7.50-9/trade, PF 1.11-1.19 (edge fragile: ~$3-5/trade without the best single trade; config chosen from a ~24-variant grid). Subject to the cross-book correlation cap above. 2026-11-18 live review: 7 live trades net -$279; statistically consistent with the thin backtest edge. 2026-11-20: live ORB 1 win in 9 trades (net -$485, 6 of 9 ended on the -50% premium stop). Exit study `bt27` approved by James and queued (read-only): see `orb-exit-study-spec.md`.
**Queued study (2026-12-07):** `bt54` (spec `orb-stop-volume-study-spec.md`, FROZEN): midpoint stop (S1, S2, S3 = 2R plan from the day-trader-skill plugin) and breakout-volume filter (VA, VB) against the live rules above; research only, no change to this book.
**Per-symbol split (`bt13`, LIVE config `e15|t1.25|be0.5` = 1.25R target, break-even at +0.5R; re-read 2026-11-19):** QQQ train n=449 avg $9.49/trade PF 1.18 → lock n=214 avg $9.07/trade PF 1.11. SPY train n=452 avg $7.50/trade PF 1.19 → lock n=215 avg $8.99/trade PF 1.17. QQQ is ahead in train, essentially equal in lock ($9.07 vs $8.99) — a much smaller QQQ-vs-SPY split than CSK or X9 show.
**Correction (2026-11-19):** the 2026-11-18 version of this line quoted the `e15|t1|be1` row (QQQ lock $6.00 PF 1.07, SPY lock $5.49 PF 1.08; train QQQ $6.39 PF 1.11, SPY $3.53 PF 1.07). In `bt13` keys `t1`/`be1` are VALUES (1R target, break-even at +1R), not indices, so that row is a different config from live. Live ORB-day trade rows confirm live is 1.25R / +0.5R (rows of 2026-11-12 and 2026-11-18 show target = 1.25R; stops moved to entry on break-even exits). Same caveats still apply: `bt13` has no premium stop and a $0.01/fill cost.

## RB15 — ORB15 options-expression study `bt28` — STUDY ONLY, NOT A BOOK

**Status (2026-11-19):** read-only study approved by James, built and run (finished 2026-11-19 21:23Z, 0 errors). **FAILED the pre-registered criteria; no advance, no book, ORB15 continues unchanged.** Control reproduced `bt13` exactly; B (debit vertical) is negative at $0.03 in train and lock on both symbols; C (next-expiry single leg) is slightly positive but its intervals include zero and it fails PF >= 1.10 on QQQ lock, beating A, and the drop-best-5 check. Numbers in EXPERIMENT_LOG `bt28`. No book exists, no live behavior changes. "RB15" is a placeholder name. Spec: `rb15-expression-study-spec.md`.
**Why a study, not a book:** a second ORB book on the same signal, symbols and time would just double the same bet. The only new question is the options expression of the same trades.
**Variants (signal, entry, stop, 1.25R target, +0.5R break-even and 15:30 flat identical, copied from `bt13`'s e15 path):** A (control) ATM single leg, same-day expiry. B 0DTE debit vertical: buy ATM, sell the strike $2 further out in the trade direction. C ATM single leg, next listed weekday expiry (Friday uses Monday), still flat 15:30 the same day. SPY and QQQ, 2024-03-01 to latest.
**Costs:** $0.01, $0.03, $0.05 per leg per fill (B pays 4 fills); pass judged at $0.03. Historical option bars have no bid/ask.
**Control gate:** A must reproduce `bt13` `e15|t1.25|be0.5` (same n, avg within $0.50) on sessions through 2026-11-11; if not, B and C are not trusted.
**Splits:** train < 2026-01-01, lock >= 2026-01-01 (already seen for the ORB signal, not virgin), also 2026-07-14 onward. Forward paper is the real holdout.
**Cap handling (Claude's choice, James delegated 2026-11-19):** `RISK_POLICY.md`'s $150 per-contract cap is "planned for live, not active", so every result is shown on all trades and on the subset whose max loss (debit) is <= $150. Pass is judged on the subset, so a variant cannot pass by relying on trades over the planned cap; both sets are saved.
**Pass criteria (pre-registered, all required):** control reproduces; at $0.03 avg > 0 and PF >= 1.10 in train and lock on both symbols; beats A in both periods on both symbols; lock n >= 100 per symbol; positive with the best 5 trades removed; fits the cap (above). A pass whose bootstrap interval includes zero is "unproven": at most forward paper shadow, never live. If neither passes, both are recorded as failed and ORB15 continues unchanged.
**Not authorized by this study:** any new book, env flag, sizing or live change.

## ORPB — opening-range breakout + 2-minute 20-EMA pullback (`bt29`) — STAGE 0 FAILED 2026-11-19, NOT ADVANCING

**Status: approved by James 2026-11-19 as a read-only underlying-price Stage 0 study (SPY/QQQ, no options, no money, no effect on any live book). Built, deployed and run (finished 2026-11-19 21:50Z, 0 errors): FAILED Stage 0 on both symbols (criteria 1-5 all false; criterion 6 not raised). No Stage 1, no book.** Numbers in EXPERIMENT_LOG `bt29` and kv `bt29`; the primary config lost in dev and holdout on both symbols after costs, and the naive same-trigger baseline beat it in dev. Working name "ORPB" is a placeholder. Source: a short Instagram reel (flexingjoetrades, Nasdaq futures); its payout banners are social proof, not evidence, and no backtest was shown. Spec: `orpb-signal-study-spec.md`. Harness: `orpb.js` (pure) + `study_orpb.js`; test `test/orpb_smoke.test.js` (synthetic data only).

**Rule as pre-registered (inferred pieces flagged in the spec):** range = 9:30-9:59 ET high/low (needs 25 of 30 minute bars); trigger = first 10-minute candle (starting at or after 10:00, last start 14:30) closing beyond the range; entry = first 2-minute candle (ending by 15:00) that touches the 20 EMA and, in "hold" mode, closes on the trade side; entry at that candle's close; stop = that candle's low (long) / high (short); stop distance under $0.10 skips the day (counted); flat 15:30 ET; stop checked before target; shorts mirror longs (assumed). Primary config `hold_t2` (2R target); baseline `naive_t2` (enter at the trigger close, stop at the range's other side). 20 configs per symbol (hold/touch/naive x 1.5R/2R/3R/none, 7 sensitivity rows, 1 floor-0.20 info row).

**Costs and splits:** $0.02 and $0.04 per share round trip, converted to R as cost / stop distance. Dev = sessions before 2026-07-14, holdout = 2026-07-14 to 2026-11-13 (same as `bt24`; a weak holdout, already seen by earlier studies). Forward paper from 2026-11-19 is the untouched final test and only after a frozen version exists.

**Pass criteria (set before results; primary config, both symbols):** (1) dev avg R > 0 after costs; (2) holdout avg R > 0 and n >= 40; (3) positive with the best 5 trades removed; (4) no sign flip across the six neighbor configs; (5) beats the naive baseline in dev and holdout; (6) median stop under $0.20 = "likely cost-dominated", reported separately. Fail on any = recorded as failed, no Stage 1, no book. All configs count toward the opening-range / levels family tally with `bt13`, `bt24` (and `bt25`/BRT if built).

**Overlap and prior:** same underlying idea as ORB15 and the BRT proposal; on days it fires it will usually agree with ORB, so the correlation cap would treat it as shared exposure, not diversification. Closest tested relative `bt24` failed Stage 0; skeptical prior.

**Not authorized:** options expression (Stage 1), a book, any live or sizing change. A pass means a separate James decision.

## ORBN — ORB15 on the next-expiry option (own simulated book) — ACTIVE, FORWARD DATA ONLY (added 2026-11-19)

**Source:** `bt28` variant C. **bt28 verdict: C FAILED the pre-registered criteria** (lock, $0.03 per leg per fill: QQQ +$2.97 n=211, interval -$26.27 to +$34.54, fails PF >= 1.10; SPY +$6.13 n=214, interval -$12.66 to +$27.14). Deployed at James's request purely to collect forward paper data; it is not a validated strategy.
**Rules:** identical to ORB (above) except the option is the next listed expiry (about 1DTE): ORB15 signal, enter on the first closed 15-minute candle beyond the 9:30-9:44 range, stop = other side of the range, target 1.25R, stop to entry at +0.5R, flat 15:30 ET, -50% premium stop; one trade per symbol per day, 1 contract, skip if ask x 100 > $150 (`ORBN_MAXPREM`).
**Execution:** simulated (buy at ask, sell at bid), own journal list `orbnk` in `rec:YYYY-MM-DD`; not in and not blocked by the correlation cap; trades tagged `trig:'orbn'`, `book:'orbn'`. `ORBN_ON=0` turns it off. Test `test/orbn.test.js`.
**Compare with:** ORB's `orbk` trades the same day on the same signal. Report forward-paper results separately from the backtest, including spreads.

## OCS: ORB credit spread (own book): ACTIVE, UNTESTED (added 2026-12-11)

**Source:** @sniperprosystem reel "One Trade To Rule Them All" (SPX). Read from the video frames only; the audio had no transcript. James: "can you add this credit spread strategy", then "Paper book now. also add if the price breaks below do the same but opposite"; stop: "test a few, pick by data".
**Reel rules:** mark the 9:30-10:30 high and low; on a break above the high sell a 10-wide put credit spread, short strike 30 delta; close at 50% of the credit; one trade a day.
**As built (src/orb_cs.js, server ocsLook/ocsManage):**
- **Captions re-read word by word 2026-12-11** (James: "make sure you have every detail right"): "One trade and then we're done for the day"; the chart is a 2-minute SPX chart. So: **SPY only** (stand-in for SPX), $1 wide (10 SPX points), same-day expiry, **one spread a day**.
- Break = first completed **2-minute candle** (10:30-10:31, ...) closing beyond the range. Above the high: sell a put credit spread. Below the low: sell a call credit spread (James), whichever breaks first. (First build 2026-12-11 used 1-minute closes and SPY+QQQ, one per symbol; corrected the same night before any trade.)
- Short leg: the put below / call above price whose |delta| (Alpaca greeks) is nearest 0.30; long leg $1 further out. No delta = skipped and logged, no %-OTM fallback.
- Entries 10:30-13:59 ET (the cutoff is Claude's; the reel gives none), only on regular 16:00-close days; a break seen more than 5 minutes late is skipped.
- Take profit: when the spread's mid is at or under half the mid credit on two fresh quotes in a row, bought back at the natural price. Otherwise held to the close and settled like CSK (last price, capped at the width).
- **No stop** (the reel shows none; the most it can lose is width minus credit, about $60-$80). Candidate stops are logged on each trade, never acted on: `sInside` (first 1-minute price back inside the range) and `s2x` (mid at 2x the credit), each with the P&L it would have given.
- Simulated fills (sell at the bid, buy at the ask), 1 spread, no broker order. Own journal `ocsk`, own try/catch. `OCS_ON=0` stops entries; `OCS_SYMS` (SPY).
**Results:** `bt71` (docs/ocs-backtest-spec.md, frozen before any P&L; James: "you run the backtest and pick the one that is the best in your opinion"). **Stop decision: NO STOP** (both candidate stops lost money vs holding, in dev and confirmation). The strategy itself was negative on average in every cut: modeled SPY 2016-2026 -$3.47/trade (-$2.95/day over all sessions), real cached prices -$9.67/trade (47 trades, check only). Hypothetical, not profits. Kept on paper as James asked; see EXPERIMENT_LOG 2026-12-11.

## GPF: Gamma pin fly (own book): ACTIVE, UNTESTED (added 2026-12-11)

**Source:** @sniperprosystem reel "One SPX trade at 1:30 PM. Then we walk away." Captions read word by word twice (James: "study it once, then again to make sure you get all the details of this new book correct then build and push. I'm walking away so do it without my input").
**Reel script (captions, paraphrased):** one 0DTE SPX trade at 1:30 PM Eastern, then walk away; it is an iron butterfly, a bet on where SPX closes rather than its direction; at 1:30 the gamma levels update, he finds the Absolute Gamma level and sells a call credit spread and a put credit spread with the same sold strike there; then theta does the work as premium melts through the afternoon and price tends to drift back toward that level; he calls it a low-risk lotto pin trade he posts daily. On screen: SPX 1:30 PM ET chart, Absolute Gamma 7400 (also Call Resistance), +GEX levels 7405/7410/7375, Zero Gamma 7300.
**Reel rules:** one trade a day at 1:30 PM ET; 0DTE iron butterfly centered on the Absolute Gamma strike; no exit (hold, let theta work); no stop, no target stated.
**As built (src/gamma_fly.js, server gpfLook/gpfManage):**
- SPY stands in for SPX (Claude's choice, as for OCS). One fly a day, same-day expiry, regular 16:00-close days only.
- From 13:30 ET the book waits for the first gamma reading taken at or after 13:30 (the levels loader refreshes about every 10 minutes); given up at 13:45 with a logged reason (Claude's).
- **Absolute Gamma (Claude's definition; the reel does not define it):** the strike with the largest UNSIGNED gamma x open interest x 100 x S^2 x 1%, calls plus puts, Black-Scholes gamma from Alpaca's implied vols and the previous day's open interest, **same-day expiry only**. `kAll` (same measure over the loader's 0-7 day window) is logged on each trade for comparison.
- Sells short call + short put at that strike, buys the call and put **$2** away (wing width is Claude's; `GPF_WING`). Credit at the natural price (bids of the shorts minus asks of the wings) must be at least $0.03 and under the wing.
- **No profit target, no stop** (the reel: "sit back and let theta do the work"). Held to the close and settled at SPY's last price: cost = min(wing, |last - strike|). Max loss = wing - credit.
- Simulated fills, 1 fly, no broker order. Own journal `gpfk`, own try/catch. `GPF_ON=0` stops entries.
**Results:** none. No backtest: the level needs historical open interest per strike, which this project does not have (the daily `gex:`/`oid:` logs started 2026-12-08). Forward paper only; see EXPERIMENT_LOG 2026-12-11.

## CSK — call credit spreads (own book) — ACTIVE

**The only 0DTE idea with a full real-price validation so far.**
**Hypothesis:** selling a same-day call spread well out of the money and holding to the close captures premium decay with a defined, capped loss.
**Underlyings:** SPY, QQQ. **Expiry:** 0DTE. One spread per symbol per day.
**Entry:** at 11:00 ET, sell the call nearest 0.45% above price, buy the call $2 higher. Fill at the natural price (sell at bid, buy at ask); mid also recorded.
**Exit:** held to the close, settled on last price capped at the width; OR bought back if the spread mid reaches 3x the entry credit on two consecutive fresh reads (3x stop, adopted after `bt9`).
**Not modeled:** assignment of the short leg; Robinhood's early-close behavior in the last 30 minutes (open question, see PROJECT_STATE.md).
**Env:** `CSK_ON`, `CSK_SYMS`, `CSK_PCT` (0.0045), `CSK_WIDTH` (2), `CSK_MIN` (660 = 11:00 ET), `CSK_STOP` (3).
**Results:** `bt6`, `bt7`, `bt9` — positive in both tuning and locked periods on both symbols; SPY $2-wide +$4.36/+$3.60 per spread/day (train/lock), QQQ $2-wide +$5.66/+$4.62; 85-91% win rate; worst day ~-$120-150 with the 3x stop. Subject to the cross-book correlation cap above (risk measured as width minus credit received). 2026-11-18 live review: healthy, no change proposed or made. **Per-symbol verdict (read again 2026-11-18): QQQ clearly ahead of SPY in both the tuning and locked periods** — the largest, most consistent symbol split of any active book.

## X9 — EMA9×VWAP crossover (own book) — ACTIVE, per-symbol exit split

**2026-11-20 exit review:** QQQ exit = flat +70% take-profit only (no trail); SPY exit = trail (arm +25%, keep half the peak gain). Live Nov 12-20: 18 trades, net -$236; 7 trades peaked at +$42 or more and gave back most of it. Exit study `bt31` approved and queued (read-only, 12 variants, criteria fixed in `x9-exit-study-spec.md`). No rule change.


**Hypothesis:** from a creator reel (@austin.daytrades). EMA9 crossing above/below a VWAP-like average signals direction.
**Underlyings:** SPY, QQQ (falls back to `CFG.syms`, so inherits the IWM exclusion). **Expiry:** 0DTE.
**Entry:** EMA9 crossing above VWAP → buy same-day ATM call; crossing below → buy put. Entries 9:45-15:30 ET, one open position per symbol.
**Exit:**
- **QQQ:** flat **70% take-profit** on the premium (env `X9_TP_SYMS=QQQ`, `X9_TP_PCT=70`) — adopted 2026-11-13 after `bt22` showed this beats the trail on QQQ specifically (avg $9.14/trade, PF 1.33 vs. trail's $5.53/PF1.25).
- **SPY (and any symbol not in `X9_TP_SYMS`):** original trailing stop — arm once up `X9_TRAIL_ARM` (25%), give back `X9_TRAIL_GIVE` (50%) of the peak. Every flat-TP level tested lost on SPY.
- Other exits regardless of symbol: 1-minute close back through EMA9 against the trade (level), opposite cross (reverse), -30% premium stop, flat before close.
**Env:** `X9_ON`, `X9_SYMS`, `X9_STOP` (30), `X9_TF` (5), `X9_TRAIL_ARM` (25), `X9_TRAIL_GIVE` (0.5), `X9_TP_SYMS` (QQQ), `X9_TP_PCT` (70).
**Results:** `bt11`, `bt15` (entry verification), `bt22` (exit redesign, led to the split). Subject to the cross-book correlation cap above. 2026-11-18 live review: too little live data yet to act on, no change. **Per-symbol verdict (re-confirmed 2026-11-18): QQQ clearly ahead of SPY even when each symbol uses its own individually-optimized exit** — avg $9.14/trade PF 1.33 (QQQ, flat TP) vs. avg $5.53/trade PF 1.25 (SPY, trail) — this is exactly why the per-symbol exit split exists.

## FP — fair pricing theory (own book) — RETIRED 2026-11-18

**Hypothesis:** from a JJ Simon video (NQ futures). The 9:30 ET open is treated as "fair price"; the market tends to either continue away from it or revert back to it depending on the first candle's shape.
**Underlyings:** SPY, QQQ. **Expiry:** 0DTE.
**Entry (as last configured):**
- *Continuation:* once per day, off the first 1-minute candle's color, only if it agrees with the overnight-gap bias.
- *Reversion:* a displacement candle back toward the open (body bigger than previous, close beyond previous wick).
**Exit (as last configured):** continuation — underlying stop 0.10%/target 0.15% (doubled if first candle is wide); reversion — stop 0.10%, target = the open (only if ≥1.5x the stop away); stop for the day after 3 losses in a row. Window 9:31-11:00 ET entries, flat by 11:30 ET, -50% premium stop.
**Env:** `FP_ON` (now `0`), `FP_SYMS`, `FP_STOP` (0.10), `FP_TGT` (0.15), `FP_BIAS`.
**Results:** `bt14` (original pre-live check). Subject to the cross-book correlation cap above while it was active.

**2026-11-18 live-trading review finding:** James observed FP "does well in up markets, does horrible in down swings." Reading raw trade-level JSON confirmed a concrete mechanism, not just a correlation: the continuation leg (which bets *with* intraday direction) stops firing on strongly trending days, while the reversion leg keeps firing and is structurally a bet *against* a sustained trend (betting price snaps back to the day's open). During the observed Nov 13-18 downtrend this meant repeated losing "bet it bounces up" reversion trades. Separately, some trades tagged `"reason":"target"` still showed negative option P&L — not a bug: FP's targets are tiny (0.10-0.15% of the underlying), which can be smaller than real bid/ask spread + theta on a 0DTE contract, so the underlying hitting its target line doesn't guarantee the option trade made money.

**`bt26` (study_fp_trend.js, deployed 2026-11-18, James-approved) tested a trend-filter fix for the first finding:** a trend filter computed only from closed prior days (no look-ahead) that can suppress a reversion trade, or block all reversion on a confirmed-trend day. Variants: `base` (reproduces live), `trend3`/`trend5` (skip a reversion trade whose direction opposes a confirmed 3-/5-day trend), `contOnly3`/`contOnly5` (skip *all* reversion on a confirmed-trend day, direction-blind). **Result: none of the four filtered variants clear breakeven across the full 2024-2026 history, on either symbol, in either the dev or lock period.** The reversion leg's edge is negative on its own terms — a trend filter changes *which* losing trades get skipped, not whether the underlying edge is positive. This rules out "it only loses in trends, filter the trends and it's fine" as a fix.

**Decision (James, 2026-11-18): retire/pause FP rather than attempt further fixes** — "it doesn't sound like any fix will help." `FP_ON=0` set as a Render env var; confirmed to leave any already-open FP position unaffected (exits still run through `fpManage()`, which was already independent of the `FP_ON` gate — only new entries via `fpLook()` are blocked), and confirmed to go out with zero open FP positions at the time of the change. No code change — the gate already existed. The book stays dormant (`FP_ON=1` would re-enable it with the unchanged, un-fixed logic) unless a materially different hypothesis emerges.

## CDR — opening-range iron condor (own book) — ACTIVE LIVE, FIRST BACKTEST RUN, LEFT RUNNING AS-IS

**Hypothesis:** ported faithfully from a prototype James provided (`bot.py`). A choppy opening hour sets up a range-bound midday that an iron condor can monetize.
**Underlyings:** SPY, QQQ. **Expiry:** 0DTE. One attempt per symbol per day.
**Entry condition:** first opening hour (9:30-10:30 ET) must look choppy — range width 0.15%-1% of midpoint, crossed ≥3 times, rejection wicks near both edges.
**Entry:** 70-180 minutes after open, while price is back in the middle half of the range, sell an iron condor: short strikes beyond the range by $0.50 or 10% of range width (whichever larger); wing width ($1/$2/$3) chosen for best credit-to-width ratio (credit ≥$0.20 and ≥20% of wing width).
**Exit:** 50% profit target; $140/trade stop (incl. $20 fee/slippage reserve); two consecutive 5-min closes outside the original range; time exit 70 min before close.
**Execution:** simulated fills (unlike the prototype's real paper orders) — deliberate, since CDR is unvalidated and every other book started on simulated fills before any real-order pilot.
**Env:** `CDR_ON`, `CDR_SYMS`, `CDR_FEE` (20), `CDR_TRADE_MAX` (200), `CDR_DAILY_MAX` (400), `CDR_TRADE_STOP` (140), `CDR_DAILY_STOP` (280).
**2026-11-18 live-trading review finding:** zero CDR trades had fired in 8+ live-paper days (Nov 9-18). Surfaced independently of James's original question and prioritized for a first-ever backtest to answer whether this silence is expected rarity (the chop-gate genuinely is this strict/rare) or a likely bug in the gate/signal logic.
**`bt16` (study_cdr.js, deployed 2026-11-18, James-approved) is CDR's first dedicated backtest.** Replicates the live chop-gate + condor-selection logic on real historical 1-minute SPY/QQQ bars and real historical option-bar closes (close stands in for both sides of the fill — same approximation precedent as every other options backtest in this project; Alpaca's historical options-bars endpoint has no bid/ask history). Includes diagnostic gate-pass/fire-rate counters (`out.gate`). **Result: thin/inconsistent** — not a clean pass or a clean fail on the gate-rarity-vs-bug question. A general 0DTE condor failed in `bt6`, but that was a plain fixed-time condor, not this chop-gated design — doesn't settle the question either way.
**Decision (James, 2026-11-18): leave CDR running live-paper exactly as-is, no action.** "Let's leave CDR alone for now and let it run. It's not hurting anything." Zero trades means zero cost either way; revisit once more live days accumulate or the backtest is redone with tighter gate diagnostics.
**AI overlay (added 2026-11-14):** CDR is the first (and so far only) book with the shadow-log AI trade-management overlay attached — see the "AI trade-management overlay" section above. Still inert as of 2026-11-18 — partly the pending API key, but also still explained by CDR having zero live positions to shadow.
**2026-12-05 (James: "move this from simulated only to live with paper money"):** the simulated exit pricing was wrong (see EXPERIMENT_LOG 2026-12-05): fixed (shorts bought at the ask, longs sold at the bid). CDR now also places real 4-leg paper orders when `CDR_REAL_ON=1` (1 lot, mirror of the simulated decisions, risk limits in RISK_POLICY). Entries only on a confirmed regular 16:00 close day; the time exit is 70 minutes before the calendar close. Entry, strike, wing, stop and target rules are unchanged. The two earlier journal trades were invalid and are removed: there are no valid CDR results before 2026-12-05.

## Wheel2 CSP — monthly QQQ put credit spread — DRY-RUN ONLY (not trading)

**Hypothesis:** classic monthly premium-selling, defined-risk version (spread instead of naked CSP) so it fits a smaller account, built off the best-looking `bt21` bucket.
**Underlying:** QQQ (env `WHEEL2_CSP_SYM`). **Cycle:** monthly, 1 contract (env `WHEEL2_CSP_QTY`).
**Structure:** short put 2% OTM (env `WHEEL2_CSP_OTM`), long put 1% further out (env `WHEEL2_CSP_WIDTH`).
**Execution:** decision logic runs every trading day regardless; result logged to Supabase `wheel2_csp_dryrun`. **`WHEEL2_CSP_ON=1` required to place real orders** against the isolated Wheel2 Alpaca paper account ($4,000) — **currently 0 (off)**. Not yet wired into the cross-book correlation cap (it's a monthly cycle, not an intraday book, and is still dry-run only).
**Status:** approved by James 2026-11-13 as a dry-run to *watch*, explicitly despite thin evidence — see EXPERIMENT_LOG.md (`bt21`) for the data-quality caveat (only 12 monthly cycles, study's own run never reached "done", 286 errors). First dry-run signal: QQQ short $665 put / long $660 put, Dec 18 expiry, credit $1.45.
**Open decision:** whether/when to flip `WHEEL2_CSP_ON=1` (see DECISIONS.md unresolved questions).

## Wheel (first wheel-research account) — INACTIVE

Separate Alpaca paper account (`WHEEL_ALPACA_KEY_ID`/`WHEEL_ALPACA_SECRET`), read-only boot check only. `WHEEL_ON=1` would be required for real orders — no entry/exit logic has been written for this account; Wheel2 (above) is the one with an actual signal. Not yet decided whether Wheel2 replaces this account or the two sit alongside each other.

## Shadow test (not a real strategy)

Every main-book entry also opens a 1-contract hypothetical copy with tight percent exits (-12% stop, +40% target, trail arms at +5%) for comparison. Never affects anything real. (Not to be confused with the CDR AI overlay's "shadow-log" mode above — different mechanism, same spirit: observe without affecting real trades.)

## Day-type (chop/trend) regime router — IDEA ONLY, NOT BUILT

Raised by James 2026-11-12: use the existing `CHOP_MAX` chop proxy to automatically pause/enable individual strategies by market regime, rather than as a single global on/off gate. Needs an offline study segmenting existing backtests by regime before any live wiring. Not started.

## Per-symbol (SPY vs. QQQ) performance — cross-book summary (added 2026-11-18)

James asked whether the active strategies do meaningfully better on SPY or QQQ, as groundwork for eventually isolating capital/strategies by symbol once live with real money. Answered from each book's own large-sample backtest (hundreds of trades per symbol, train/lock split) rather than the 8-day live sample (n=3-22/bucket across all books — far too thin to be the basis for this). Summary (see each book's own section above for the numbers):

- **CSK:** QQQ clearly ahead of SPY, both periods (bt6/bt7/bt9).
- **X9:** QQQ clearly ahead of SPY, even using each symbol's own best exit (bt22) — the reason the per-symbol exit split exists.
- **ORB15:** QQQ modestly ahead, gap converges further in the lock period (bt13).
- **Sweep:** both symbols show a *negative* average and PF<1 in the lock/holdout period under the live "run" exit (bt8) — QQQ is "less negative" but neither shows a real edge; this is a red flag about Sweep's exit robustness, not a usable symbol split.

**No case emerged for isolating capital toward SPY anywhere.** QQQ is at or ahead of SPY in every active book studied. **Nothing has been implemented from this** — it's evidence for a future live-trading capital-isolation decision, not a change to any book's current configuration.

## Triple RSI — daily mean reversion, SPY/QQQ shares — DRY-RUN ONLY (added 2026-11-19)

**Rules (baseline, unchanged):** Wilder RSI(5) on adjusted daily closes < 30, three strictly lower RSI sessions, RSI three days ago < 60, close > SMA(200); exit when RSI crosses back above 50. Long shares only; no stop in the baseline. Decide on the completed daily bar, fill at the next open (Model B).
**Backtest (historical, not profits; `docs/TRIPLE_RSI_README.md`):** 150 trades 1999-2026, Model B win rate 77%, +0.95%/trade, but in the market ~8% of days and +32.7% total on $2,000 vs buy-and-hold far higher; recent weaker (2026: 9 trades, 44% wins). Worst trade -9.8% with no stop.
**Run mode:** Render cron `triple-rsi-dryrun`, `python -m execution.triple_rsi_paper --once`, config `config/triple_rsi.yaml` (`mode: DRY_RUN`). No broker calls, no keys. Not subject to the correlation cap (shares, no orders). Ephemeral state caveat in PROJECT_STATE.md. PAPER mode needs persisted state first and James's separate approval.

## Retired/rejected candidates

- Single-stock 0DTE (PLTR, NVDA, TSLA) — lost $5-9/trade under every sweep exit tested (`bt8`).
- Put credit spreads and iron condors at a fixed time of day (general 0DTE form) — failed the locked period (`bt6`); doesn't settle CDR's narrower design.
- Extended-hours scanning (`EXT_SYMBOLS`) — never produced a trade, no usable pre-market option quotes on the free feed.
- **IB / "Levels" (Failed Auction / Trend Continuation)** — Stage 0 failed `bt24` (2026-11-14): negative dev expectancy across all setup/symbol combinations; holdout's apparent edge was driven by a handful of oversized winners, not a real pattern. See the dedicated section above for full detail. Not re-tried without new evidence.
- **FP (fair pricing theory)** — retired 2026-11-18: live review found the reversion leg losing repeatedly in a sustained downtrend; `bt26` showed this is a structural negative edge across all history, not fixable with a trend filter (4 variants tested, none clear breakeven). See the dedicated section above for full detail.
- **GFB (1:30 pm ET 0DTE iron butterfly, SPY/QQQ, A ATM / B round-5)** — Stage 0 `bt40` (2026-12-03): all 36 cells Rejected on the modeled spread; no cell positive on the 2026 lock. Not built.
- **GFB hold-to-expiry forward shadow log** (2026-12-03): NOT a strategy and not a book. `gfb_shadow.js` logs simulated SPY/QQQ butterflies at observed (indicative-feed) quotes, outcomes E (15:45 exit) and H (held to expiry), to kv `gfb:YYYY-MM-DD`. Logging only; no verdict before 100 logged days per cell.

**CSK2 (added 2026-11-20, UNTESTED, forward paper only):** second entry window for the CSK rules at 12:30 ET (`CSK2_MIN`, `CSK2_ON`), done-key `SYM@2`, spread and trade records carry `slot` (1 or 2). Hypothesis: a later entry gives more observations per day; no backtest of 12:30 exists. Less time to decay means smaller credits; the 3-cent minimum-credit gate and the $500 SPY/QQQ correlation cap both still apply, so slot 2 will often be partly blocked while the 11:00 spreads are open (each spread risks about $140; four open is about $560 > $500). Judge slot 1 vs slot 2 separately, average over all trading days, no conclusion below about 30 trades per slot.

## 2026-11-20 — CSK real execution (paper), not a strategy change
Entry, strikes, width, stop and slots are unchanged and still decided by the simulated book. The real layer only mirrors them with orders. One behavioural difference, approved as D2: real spreads near the money are closed at 15:40 ET instead of held to expiry. Off until `CSK_REAL_ON=1`.

## 2026-11-24 — MAN (on-demand order) is not a strategy
Discretionary paper trades by James (call or put, SPY or QQQ, 1 to 3 contracts, same-day, buy at ask, sell at bid; since 2026-12-10 he can also set a price: a simulated limit order that fills only when the ask/bid reaches it). No backtest, no edge claim, excluded from every strategy evaluation. Listed here so its trades are never mistaken for book results.

## 2026-11-24 — PAUSED: X9, ORB, ORBN (James)
No new entries (`X9_ON=0`, `ORB_ON=0`, `ORBN_ON=0` in Render env). Rules and journals unchanged; to be fixed or re-specified first. Resume only with James's yes.

## 2026-11-27 — RESEARCH (not a strategy): signal-board confluence (`bt38`) — Not supported
Seven display signals (VWAP, 30-min ORB, RSI14 5-min, EMA 9/21, first-half-hour, MACD 12/26/9, Bollinger 20/2 5-min), light at 4 of 7. Tested as a mechanical entry on SPY/QQQ underlying moves 2016-2026: below cost and chance (`docs/signal-confluence-results.md`). Not traded, not proposed. Board is display only.

## 2026-11-27 — CSK per-day default now OFF
CSK itself is unchanged (entries, exits, sizing). Only its daily switch default changed: every new day record starts with `cskOff: true`; turning it on for the day is a deliberate act (deck CSK switch or `POST /api/cskday?on=1`). James's explicit yes, 2026-11-27. Consequence: forward-paper evidence for CSK Phase 1 accrues only on days it is switched on.

## 2026-11-28 — AUTO (signals plus levels, 0DTE) — `bt39` Stage 1 FAILED, not live, not built into the server
Rules: `docs/auto-trade-spec.md`; pure code `auto_rules.js` (research use only so far). Result in EXPERIMENT_LOG `bt39`: lost per trading day after assumed cost in 2016-2023 and 2024-2026 and did not beat random entries with the same exits.

## 2026-11-28 — AUTO version 2 — LIVE paper book `autok` on James's page. NOT VALIDATED
Supersedes the "not live, not built into the server" status of version 1 above. Version 1 FAILED `bt39` Stage 1. Version 2 reuses its signals, levels and exits with wider hours and tickers; it has no test of its own, so there is no evidence it makes money. Code: `auto_live.js` (rules reused from `auto_rules.js`, which is unchanged, as is the frozen spec `docs/auto-trade-spec.md`). Fills are simulated (buy ask, sell bid); no broker order is sent.
- Switch: on James's page, OFF unless turned on that day (`rec.autoOn === true`). OFF blocks new entries; open trades keep every exit.
- Tickers: SPY, QQQ, AAPL, MSFT, GOOGL, AMZN, NVDA, META, TSLA, PLTR. 1 contract. Nearest listed expiry (same day when there is one). **Superseded 2026-11-30 (James): new entries are SPY and QQQ only, same-day expiry only.**
- Entry: 3 or more of VWAP, opening range, EMA 9/21, MACD point one way, NEWLY on the latest finished minute (the first reading of the day only sets the start); skipped if RSI or Bollinger says the move is already stretched; signal no older than 150 s. Before 10:00 ET the opening range is blank, so the other three must all agree. Room to the next level at least 1.5 stop distances (levels: prior day/week/month, prior-day volume POC and value area, 9:30-10:00 range after 10:00). No entry without today's higher-timeframe levels and the prior-day volume profile.
- Order when several qualify in the same minute: most of all seven signals in the trade's direction, then trend count, then room, then list order. The first-half-hour signal exists for SPY and QQQ only, which gives them one extra possible vote.
- Hours: from the first signal change after 9:30 ET to 5 minutes before the close; sell all 1 minute before the close (Alpaca calendar; no entries if it cannot be read).
- Exits, first one: James's Close button; bid at +100% of the price paid; end of day; option -30%; after +50%, half the best gain given back; stock stop (0.10%-0.35% behind the nearest level, ratcheting); trend flip; no progress after 30 minutes.
- Limits (2026-11-30, James: trade as much as possible for bugs and data; takes effect from the first session after the push): removed 4 entries a day, 2 open at once, and no new entry after 2 losing trades. Report trades before and after this change separately; `auto_rules.js` keeps its frozen numbers. Still: premium at most $400, 1 open per ticker, 15-minute wait per ticker, the SPY/QQQ combined cap (set to $1,200 in Render on 2026-11-24; the code default is $500; the live value was not re-read. The version 1 spec says $500, which was wrong about the live setting). Many stock options cost more than $400, so some tickers will rarely or never be bought; the page shows the latest skip reason.
- Records: trades tagged `trig:"auto"` in `rec.autok`. Forward paper trades are the first evidence for this version; report them over all days the switch was on, separately from `bt39`.

## 2026-12-01 — AUTO version 3 (live paper variant, picked from 18 trades, NOT a test). Takes effect from the first session after the push
James: "a yes, b. yes c. yes" (to the three candidates in the 2026-12-01 AUTO review), then 9:45 ET and "Arm at +15%". Same signals, levels, stops, limits and tickers as version 2, plus three changes in `auto_live.js` / `server.js`:
- (a) First entry 9:45 ET (was 9:30). Reason: the 5 entries before 9:38 ET went 1 won, -$160 (11-30 and 12-01).
- (b) New exit `break-even`: once the bid has been at or above 115% of the price paid, sell if the bid falls to the price paid or lower. Sits after the option stop and the +50% give-back (those fire first) and before the stock stop. The 15% came from the same 18 trades, so it is in-sample; it would have caught 2 of 3 losers that were up first (SPY 739 at 10:04 CT, QQQ 667).
- (c) Option and stock prices are also checked every 5 s while an auto trade is open (`fastAuto`, `AUTO_FAST_MS`, 0 = off). Trend flip and no-progress stay on the tick. `AUTO.manage` now refuses to run twice at once.
- Report version 2 trades (11-30 to 12-01: 18 trades, -$5) and version 3 trades separately, over all days the switch was on. Risk: break-even can cut a winner that dips first and would have run.

## 2026-12-03 — SPY scalper (`spy_scalper.py` rules) — FORWARD PAPER BOOK `ssc`, simulated fills, NO ORDERS. NOT VALIDATED, no result exists yet
James, verbatim: "can we just push the spy scalper to live now. let's get some data going." Asked what "live" means, James chose "Both": (1) record quotes, (2) paper-trade it on the server.
- Rules FROZEN (same as `spy_scalper.py`, commit 4512364; a change is a new counted variant): 1-minute SPY bars, VWAP from the 09:31 bar; call when VWAP rising vs 6 bars ago, previous bar low <= prev VWAP <= prev close and close > max(prev high, VWAP), put mirrored; signals 09:45 to 11:29 ET; same-day option at strike int(close + 0.5); fill at the first quote 1 to 5 s after the bar end at ask + 1c with spread <= 2c, both sizes >= 1, price + fees <= $1.50, cash <= $20; exit at +12c, -8c or 4 minutes, at the next quote >= 1 s later at bid - 1c; fee $0.65 per side; 3 minute cooldown; max 6 trades and no new signal once the day is <= -$40.
- What "paper" means here: SIMULATED fills at observed quotes (same as GFB shadow). `spy_scalp_paper.js` has no order function and does not touch Alpaca's trading API, so no real Alpaca paper order exists. Routing real Alpaca paper orders would be a separate decision.
- DATA VARIANTS (stated, not hidden): bars are Alpaca IEX 1-minute (the replay dataset used SIP); option quotes are Alpaca INDICATIVE latest quotes (not real OPRA), POLLED about once a second only while a signal is pending or a position is open, so updates between polls are lost; a quote older than 15 s, crossed, missing a field or not a whole cent is dropped and counted. A signal found more than 5 s after its bar end expires (counted). A missing bar minute stops new signals that day (recorded). A position open after 11:41 ET is recorded unresolved, never guessed.
- Storage: kv `ssc:YYYY-MM-DD` (engine state, trades each with its own polled quote path, counts of signals, expired signals, each rejection reason, fills, dropped quotes, gaps). Kill switch `SPYSCALP=0`. Heartbeat: `open.ssc`, `bookErr.ssc`; boot line `spyScalpPaper: true`.
- Tests: `node test/spy_scalp_paper.test.js` 16/16 (six self-test scenarios, a differential run of 60 random sessions through BOTH `spy_scalper.py` and the Node engine with identical trades, rejection and expiry counts, restart safety, no-order-path check).
- Judgment rule (set now): no verdict before at least 100 trading days or James says otherwise; report averages over ALL trading days (days with no signal count as $0), forward-paper results separate from the historical replay (none exists yet). Sample feed check 2026-12-03 13:54 ET: ATM SPY 0DTE indicative quotes had 1c spreads and sizes 79 to 412 (one sample, not a statistic).
- Companion, local (James's PC, before 09:30 ET): `python spy_quote_recorder.py record` (Alpaca) and optionally `python spy_moomoo_compare.py record` (Moomoo quote context only), then `merge` / `compare` after the close. These give the full-chain record that the server book does not store.

- Wheel v1 (SPY/QQQ, article-based; DRAFT 2026-12-04, research and Moomoo PAPER only, not a Render book): rules in `docs/wheel-strategy-draft-2026-12-04.md`, frozen study spec `docs/wheel-study-spec.md` (kv bt44). Forward paper = by-hand one-contract cycles on the Moomoo paper account via the guarded drill. No verdict before the study result and a forward record; nothing automated.

- SPY scalper note 2026-12-04: James's stated aim is about 20 trades a session; the frozen rules allow at most 6 a day, a 150 cent entry price cap (ssc) and a 2 cent spread limit. One full session so far: 1 signal, 0 fills. bt45 (kv) measures how often the signal fires and how often the price gate passes; no rule has changed.

- AUTO stop floor 2026-12-04: live floor unchanged at 0.10%. bt46 (stock history) showed 0.15-0.25% cut the loss but every variant stayed negative; a logging-only forward shadow (0.20%, 0.25%, 0.10% control) runs from the next deploy. Candidate only; any live change needs James's explicit yes.

## 2026-12-04 — ORB15 (`orbk`) size 5 contracts, no correlation cap
Same rules as before; only size (5 contracts, `ORB_QTY`) and cap exemption (`ORB_CAP=on` to restore) changed, James's explicit yes 2026-12-04. Paper, simulated fills at ask/bid. See DECISIONS.md. Compare forward results per contract (pnl / qty) with bt27 and with the earlier 1-contract live rows (12 trades, -$826 net), reported separately.
- SPY scalper variant `ssc3` / `ssc3q` (added 2026-12-05, James: "yes, build ssc3 with the full session and QQQ"): ssc2 (price cap 300) with the signal window 09:45 to 15:29 ET and a second engine on QQQ. Own kv keys `ssc3:YYYY-MM-DD` (SPY) and `ssc3q:YYYY-MM-DD` (QQQ), same fields as `ssc:` plus `eng.rejected` (last quote seen for rejected signals, up to 100). Everything else frozen as in `ssc`; simulated fills, no orders, not on the deck. Kill switch `SPYSCALP3=0`. Purpose: more observations for the bt49 study and the $30 a day yardstick; NOT validated, no result yet.

## 2026-12-07 - AUTO version 4: extended-hours option sessions (James: "let's leave 'auto' open during these new hours", then "manage orders until 16:15 and let's open trades during the early session also if rules are met and auto is turned on.")
Trigger: Alpaca opened extended-hours equity options (early 7:30-9:25 ET, after hours 4:00-4:15 pm ET); SPY and QQQ are on the list and already trade to 16:15. Two changes, auto book only, paper, simulated fills, forward data only (NOT VALIDATED):
(1) HOLD TO 16:15: on a regular 16:00 close, open auto trades keep every exit (+100% sell, option stop, give-back, break-even, stock stop, no-progress) and are sold at 16:14 (`flatMin` 974, was 15:59). Entries still stop 5 minutes before the close. An early-close day is unchanged (close - 1). Exits run 9:25-9:30 and 16:00-16:15 without needing the switch, the 5-second loop covers those hours, and James's Close button works on auto trades then. Stock price after 16:00 comes from IEX, so a stock stop can be stale (the existing 120 s freshness rule applies).
(2) EARLY ENTRIES 7:30-9:25 ET: only with the server switch (AUTO_ON) and today's page switch on. A separate early board computes the SAME seven signals on extended-hours bars (Robinhood bounds 'extended'; VWAP runs from the first bar of the day; the opening range and first-half-hour signal are blank before 10:00, so VWAP, EMA and MACD must all agree, the existing rule for before 10:00). The early board keeps its own last-direction store (`autok.lastE`) so the 9:30 handoff to the regular board can never look like a new signal. 9:25-9:45 stays closed to entries (the 2026-12-01 rule). Entry rules otherwise unchanged: stale bars (5 min), stale option quotes (120 s), missing levels, room to next level, premium cap, 15-minute wait and the SPY/QQQ cap all skip as before. Early trades carry `early: true`.
Not checked: whether extended-hours IEX/Robinhood bars and option quotes are live and tight enough to produce any early signal (fails closed if not); the first early session is Tuesday 2026-12-08 7:30 ET at the earliest. Report early entries, regular entries and the 16:00-16:15 exits separately. Code: `src/auto_live.js`, `server.js` (`autoOffHours`, `autoEarlySignals`, tick hook, `fastAuto`, `manualCloseBook`), tests `test/auto_live.test.js` (31/31).

## 2026-12-07 - ORB15 (`orbk`) RESUMED (James: "can you turn on orb15 and make sure we have all the updates we needed for that one")
Render env `ORB_ON=1` set after the close (was off since the 2026-11-24 pause; ORBN and X9 stay paused, `ORBN_ON` and `X9_ON` untouched). No rule change: 5 contracts, no correlation cap, 15-minute range, 1.25R target, stop to entry at +0.5R, flat 15:30, -50% premium stop, fast 4 s loop and price log all as already deployed. First possible entry Tuesday 2026-12-08 9:45 ET.

## 2026-12-08 - AUTO v2 (`auto2k`) and AUTO v3 (`auto3k`): forward paper, simulated fills, NOT VALIDATED
Live-book rules, built on James's "build both"; AUTO unchanged. Rules: `auto-v2-v3-spec.md`. Need the panel on James's PC and `BOOK_FEED_KEY`. Switch: the AUTO switch; `BOOKAUTO=0` kills both.

## Gamma switch (paper, forward only, from 2026-12-09)
Live-reacting book on the gamma side and the live order book. Rules and pause: docs/gamma-switch-proposal.md. No backtest exists (the live book has no history). Journal `gswk`, kv `gswitch`.

## AUTO v1a (paper, forward only, from 2026-12-09)
Since 2026-12-10: AUTO v1's entries and exits plus bt68's "two bars against" exit (once the option bid is up 20%+, sell after two finished 1-minute closes against the trade). No daily shut-off. Compared head to head with AUTO v1 (`autok`). Backtest (bt68): -$3.29 vs v1's -$4.04 per trade, still a loss, NOT SUPPORTED. Journal `auto1ak`. See DECISIONS 2026-12-10. Before: +$50 take, -$10 cut, +$150 daily shut-off (2026-12-08 to 2026-12-10).

## 9AM sweep book `9am` (paper, forward only, from 2026-12-09 pushed after the close)
First-hour (09:30-10:30 ET) range sweep then displacement, both directions, SPY and QQQ. Rules and entry/stop/target: docs/9am-spec-DRAFT.md. Journal `am9k`. Study bt58 (docs/am9-study-spec.md): NOT SUPPORTED on 2021-2026 underlying prices (see EXPERIMENT_LOG). Not in the correlation cap. Off switch `AM9=0`.

**ORB15-2 (added 2026-12-10, UNTESTED, forward paper only):** all the TsugiTrades slide models as six entries (momentum, momentum5, retest_am, retest_pm, sweep, rejection), definitions in src/orb15b.js and DECISIONS 2026-12-10, 1 contract each, same-day, simulated fills, journal list `orb2k` (trades carry `model`). ORB15 unchanged.

## Gamma Fade (GFD) (paper, forward only, from 2026-12-10, UNTESTED)
Fades the gamma call and put walls with a 2-minute RSI 60/40 reversal stand-in for Sniper Pro, +30% / -20% on the option, flat 15:30. Rules, numbers and limits: docs/gamma-fade-spec.md. Journal `gfdk`, kv `gfdstate`. No backtest exists (wall data starts 2026-12-08).

## Exhaustion (EXH) (paper, forward only, from 2026-12-11, UNTESTED)
"Exhaustion Mean Theory" from three reels: a long run away from the 9 EMA and VWAP, a rejection candle with a long wick and a volume spike, entry on the break of that candle, stop past the wick, target the VWAP, flat 15:30. Rules, which numbers are ours, and what is unknown: docs/exhaustion-spec.md. Journal `exhk`.

## Crypto 4h (CRY) (paper, forward only, from 2026-12-12, NO PROVEN EDGE)
Long-only 4-hour breakout on BTC/USD and ETH/USD (20-bar high, above the 50-bar mean, stop 2 ATR, exit on a close under the last 6 lows or 10 days), $5 planned risk, one position, daily -$20, 3-loss pause, 5% drawdown emergency stop. Simulated fills. Dev backtest: BTC -$19, ETH +$1.93 over 292 days (profit factor 0.77 / 1.02), negative at doubled friction; holdout unopened. Spec docs/crypto-spec.md.
