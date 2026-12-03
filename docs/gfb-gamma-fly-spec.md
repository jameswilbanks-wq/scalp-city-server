# GFB — 1:30pm gamma-pin iron butterfly, one trade a day (PROPOSED)

Drafted 2026-12-03. **Status: proposal only. Not approved, not built, not backtested.** Nothing here changes any live or paper book. After James approves Stage 0, add short entries to STRATEGY_REGISTRY.md and DECISIONS.md (same procedure as ib-strategy-spec.md, brt-strategy-spec.md and qs-daily-strategies-spec.md). Repo records live in `docs/` of `scalp-city-server` (James's Windows PC, PowerShell, repo cloned under `C:\Users\james`), so any commands must be PowerShell, not bash.

**Source:** Instagram reel https://www.instagram.com/reel/DgdbcetS2UQ/ by @sniperprosystem ("Nate G | 0DTE Options Trader"), posted 2026-12-02, caption "One trade every day", 50.8 s, spoken with word-by-word captions. The scraper only returned the caption, so this session opened the reel in Chrome and read it **frame by frame from the screen (muted)**. Only the on-screen captions and graphics were read; **the audio was not heard**, so the caption words are fragments, not a transcript. Everything below is what is visible on screen. Treat all performance numbers as unverified claims from a promotional account ("Link in bio" call to action on the last slide).

Cross-session note: same division of labor as IB/BRT/QS. This spec is a critically-reviewable draft written without repo or Render access. The session with the repo should question it before building anything.

---

## 1. What the reel shows (read off the frames)

| Time | On screen |
|---|---|
| 0-4 s | Headline card: **"ONE TRADE AT 1:30pm AND WALK AWAY"**, checklist: One trade / 1:30 PM / Walk away. |
| 5-12 s | P&L calendar screenshots (October 2026, August 2026, March 2026) from some journaling tool. |
| 13-16 s | Graphic **"IRON BUTTERFLY"** (tent-shaped payoff), the peak circled in red; captions "SPX ... closes ... goes". |
| 18-22 s | Chart of SPX-scale prices (7,400-7,440) with horizontal levels labelled **"+GEX 4: 7410"**, **"+GEX 2: 7405"**, and a blue band **"Call Resistance & Absolute Gamma: 7400"**. Caption "gamma ... find". |
| 24-28 s | Slide: IRON BUTTERFLY = **CALL CREDIT SPREAD + PUT CREDIT SPREAD**, then **"SAME SOLD STRIKE"**. |
| 30-37 s | "THETA", "DTE" (0DTE), then a chart with an arrow rising into the afternoon and a drop into the blue gamma band, circled. Caption words "afternoon ... generally ... absolute". |
| 38-42 s | Slide: **"Low Risk / Big Potential"**. |
| 43-50 s | **"Link in bio"** circled. Caption "... find my ...". |

**Reconstructed hypothesis (my reading, not stated outright):** the SPX index tends to be pulled toward / pinned near a large "absolute gamma" strike in the afternoon. At 1:30pm, sell a 0DTE iron butterfly (short call and short put at the **same strike**, long wings above and below) centered on that strike, collect theta into the close, and do not manage it.

## 2. Performance claims on screen (the part to distrust)

Calendar tiles are small. Headers read as follows (my reading of a 488-px zoom; digits in the small tile text are not reliable):

| Month | Net | "Gain" | Win rate | Days |
|---|---|---|---|---|
| Oct 2026 | +$11,061 | +19.7% | 68% | 17 green / 5 red |
| Aug 2026 | +$10,042 | +26.1% | 64% | 14 green / 7 red |
| Mar 2026 | about +$8,250 (low confidence) | about +15.7% | about 66% | about 15 / 5 |

**Observations (verified from the frames):**
- **"One trade every day" does not match the tiles.** Daily tiles show several trades per day (for example "3W 2L", "10W 3L", "4W 1L") and weekly boxes show trade counts. Either each day contains multiple fly legs/entries, or the headline is marketing. This is unresolved and it changes the whole strategy definition.
- Daily P&L swings are large and constant: typical days are +/-$1,000 to +/-$2,800 with several -$1,000+ days in each month. That is not "low risk" on any reasonable account.
- Implied account base (arithmetic, assumes "Gain" = return on account): $11,061 / 19.7% is about $56k, and $10,042 / 26.1% is about $38k. The two months imply different bases, so either the account grew/shrank, the "gain" is defined differently, or sizing changed. Contract count and sizing are **never shown**.
- Win rate of 64-68% together with losers about as large as winners (tiles of -$1,000 to -$2,850 against wins of similar size) means the expectancy is not obvious from the win rate.
- The three months shown are the best-looking examples the author chose. No losing month, drawdown, or all-year equity curve is shown. No costs, fills, or slippage are shown.

**Judgment, not verified:**
- Promotional source, sells a gamma-level tool ("Link in bio"). Strategy details that would let anyone reproduce it (wing width, how the strike is chosen, exits, time zone, number of entries, sizing) are withheld.
- Gamma-pinning is a real market idea (dealer hedging flows near large open-interest strikes). Whether it gives a tradable edge after the bid/ask cost of **four option legs** is the open question. A butterfly's 4-leg spread cost is large relative to its small credit on liquid ETFs.
- A single 0DTE fly held into the close has well-known payoff asymmetry: small frequent gains against occasional full-width losses. A good-looking three months is consistent with positive expectancy and also with ordinary variance.

## 3. How this fits the project

- **Fits:** 0DTE only (DECISIONS.md standing rule), defined risk, a time-of-day entry like James's other books, one idea to test.
- **Does not fit as shown:** the reel trades **SPX**. The project's brokers are Alpaca and Robinhood. **Alpaca's support for index options (SPX/XSP) is unverified** (Alpaca is known for equity/ETF options, so SPY and QQQ are the safe assumption). Robinhood's index option support is also **unverified**. Do not assume SPX is tradable here. Claude Code should check current broker docs before any SPX design.
- **Proxy:** SPY (about 1/10 of SPX) and QQQ are the project's existing instruments with real Alpaca 1-minute option bars (bt6-bt27 work). IWM stays excluded from every book (Nov 13 decision), though a research study may note it.
- **SPX vs SPY mechanics differ and must be stated in the study:** SPX is European and cash-settled (no early assignment). SPY/QQQ options are American-style and physically settled, so a short leg that finishes in the money carries assignment risk and an overnight share position. Project policy is to avoid expiration/assignment exposure, so the test exit should be a **time exit well before the close** (see section 5), not "hold to expiry".
- **Sizing:** one SPX fly with 5-point wings has max loss near $500 less the credit. One SPY fly with $1 wings is about $100 less the credit. Whole-contract sizing must fit RISK_POLICY.md (skip the trade if one contract exceeds the risk budget). At James's current paper size this means SPY/QQQ, not SPX.
- **Economics:** the project's first milestone is $25/day average after costs. Stage 0 must report expected dollars per day at 1, 2 and 5 contracts after costs, next to the existing books, before any build.

## 4. Open ambiguities in the source (declare defaults, count each as a variant)

1. Time zone of "1:30pm" is not stated. SPX trades are quoted in Eastern, so **1:30pm ET (12:30pm CT)** is the reading. [interp]
2. How the center strike is chosen: the "Call Resistance & Absolute Gamma" level is the only named anchor. When spot is far from it (the chart shows spot 7,412 against 7,400) the reel does not say whether to center on the level or on spot. [interp, test both]
3. Wing width: not shown.
4. Exit: "walk away" suggests no management and settlement at close. Contradicts project policy on expiration exposure, so test both hold-to-close (SPX-style, for reference) and a pre-close time exit.
5. Number of entries per day: headline says one, the tiles suggest several.
6. How the gamma levels are computed (open interest weighting, +GEX N numbering, call resistance definition) is a proprietary tool.

## 5. Stage 0 proposal (research only, zero trading effect)

**Goal:** find out whether a 1:30pm ET 0DTE iron butterfly on SPY and QQQ has positive net expectancy after realistic fills, and whether *any* gamma-style strike selection beats a plain at-the-money butterfly. The reel's claim is that the strike choice matters, so the baseline comparison is the point of the study.

**Data (check first, report before coding):**
- Real Alpaca 1-minute option bars for SPY and QQQ 0DTE, same source as `study_*.js` (2024-2026 history the project already uses). Verify bid/ask availability at 13:30 ET for all four legs, and the strike grid.
- **Historical open interest and gamma by strike are the likely blocker.** Alpaca's contracts endpoint exposes current open interest, not a daily history, so a true "absolute gamma" level cannot be reconstructed for past days unless the daily OI snapshot is available some other way. If it is not, **do not manufacture a gamma backtest**. Say so, run Variants A and B only, and start a forward log (collect OI/greeks snapshots each morning from now on) so a gamma variant can be tested later on forward data.

**Variants (freeze before running; each counts toward the variant counter):**
- **A. ATM fly:** center on the strike nearest spot at 13:30 ET. Wings W in {1, 2, 3} dollars on SPY, equivalent % on QQQ. The baseline.
- **B. Round-number / max-OI proxy:** center on the nearest round strike (multiples of 5 on SPY) to spot, or the strike with the highest same-day open interest if available that morning. [interp proxy for "gamma wall"]
- **C. Gamma-level (conditional on data):** center on a computed absolute-gamma strike (sum of |gamma x OI| by strike, using the morning OI snapshot). Only if section 5 data exists. Also record whether spot is within X% of that strike at 13:30 and only trade when it is.
- **Random-center control:** same wings and time, center drawn at random within +/-0.5% of spot. If A/B/C do not beat this, the strike selection adds nothing.
- **Exits (each variant):** (i) time exit at 15:30 ET, (ii) time exit at 15:45 ET, (iii) 50% of max credit target with 15:45 time stop. Hold-to-close is logged only as an informational reference and never recommended for SPY/QQQ (assignment).
- **Fills:** all four legs at the adverse side (buy at ask, sell at bid) as the primary assumption; mid minus one tick as an optimistic reference. $0.65/contract style commission only if the target broker charges it; record the assumption. No midpoint-fill claims.

**Tests, in order:**
1. Mechanics: no look-ahead (the entry uses only data at or before 13:30, exits after), strikes exist, legs have quotes, rejected trades counted not hidden.
2. Reproduction sanity: does a plain ATM fly show anything near the reel's claimed 64-68% win rate? If not, report how far off and do not tune to match.
3. Net expectancy, PF, average win/loss, worst day, longest losing streak, per symbol, **dev vs lock split** exactly like the existing studies (dev period for choosing nothing, lock period reported once).
4. Random-center control percentile; drop-best-5 trades; 90% bootstrap interval on average trade.
5. Parameter sensitivity: wing width and exit time at their neighbors as a full table, not the best cell.
6. Regime check: trend days vs range days (reuse the day-type work from STRATEGY_REGISTRY.md if built), and event days (FOMC, CPI, quarter ends).
7. Cost stress: adverse-side fills plus one extra tick per leg.
8. Tester checks: planted-edge and pure-noise checks from `daily-bar-study.py` to prove the engine does not flatter results.
9. Variant counter stamped on every result; full table of tested variants, including failures, logged in EXPERIMENT_LOG.md.

**Pre-registered pass rule** (aligned with eval-harness-spec.md if built by then): n >= 100 trades per bucket or the bucket is "inconclusive"; average net trade positive after adverse-side fills in dev **and** lock; positive after drop-best-5; above the 95th percentile of the random-center control; no single day above the approved daily-loss limit in RISK_POLICY.md; positive on both SPY and QQQ. Labels: **Rejected / Promising / Proven**. "Promising" means not rejected, not that it makes money. Note that at one trade per day the 60-trading-day forward-paper floor is reachable (unlike QS), so Stage 1 forward paper would be realistic if Stage 0 gives Promising.

## 6. Failure modes and suspension

- Four-leg spread cost eats the whole credit (the most likely outcome on SPY/QQQ).
- Pin edge is a small-sample artifact of a few calm months; breaks on trend days and event days.
- Assumption that SPX behavior transfers to SPY/QQQ (it is the same index but a different contract, strike grid and settlement).
- Late-day gap risk: a trending afternoon makes one side of the fly a full-width loss. A time exit does not cap this.
- Assignment on the short leg of an in-the-money SPY/QQQ spread near the close; no broker-resident stop exists for options at Alpaca (RUNBOOK.md known gap), so a Render outage leaves the position unmanaged.
- Gamma data unavailable historically, so the headline "gamma" claim is untestable in the past (see section 5).
- Selection bias in the reel: three chosen good months, a vendor tool for sale.

## 7. Engineering plan (nothing built)

- Read-only study `study_gfb.js` (Node, matches the repo's `study_*.js` pattern), run locally with `node study_gfb.js`, reading cached Alpaca option bars the existing studies already pull. Write a full variant table plus JSON; upload to Supabase `scalp.kv` under the next free `bt` key only after James reviews the local output. **Verify the free key in the repo** (docs show bt1-bt27 used, and bt29 appears in the ORB handoff).
- No server, order, or live-config changes. No broker order calls. Alpaca keys only via env vars, never in the repo or chat.
- Reuse helpers from `study_ib.js` (harness), `daily-bar-study.py` (random baseline, tester checks) and the day-type code if built. New: 4-leg fill model, fly payoff at exit, wing/center selection, optional gamma-by-strike from OI snapshots.
- Unit tests first: payoff of a fly at known prices (max profit at center, max loss at wings, breakevens), no-look-ahead, adverse fills, skip-if-quote-missing, a bucket of exactly 100.
- Forward data collection (cheap, start early if James agrees): a morning job that saves SPY/QQQ OI and greeks by strike to Supabase so Variant C can be tested on forward data later. This is logging only.
- Record results in `docs/EXPERIMENT_LOG.md`, strategy entry in `docs/STRATEGY_REGISTRY.md`, decisions in `docs/DECISIONS.md`.

## 8. Open decisions for James

1. Approve Stage 0 (offline, no cost, no trading effect) on SPY and QQQ, variants A and B first?
2. Approve a morning OI/greeks snapshot job (logging only) so a gamma variant can be tested on forward data? Without it Variant C is untestable.
3. Broker: confirm whether SPX/XSP options are reachable at Alpaca or Robinhood for you, or confirm SPY/QQQ only.
4. Do you have the tool or levels the author sells ("Link in bio")? If you have access to the gamma levels or the author's definition of the strike choice, send them; they would replace guesses in section 4. We should not pay for it before Stage 0 shows the baseline is worth improving.
5. Variant accounting: separate counts for A/B/C (same as IB and BRT).
6. Confirm the [interp] readings in section 4 or correct them.
7. Anything in the reel I could not hear: if you remember wing width, exits or how many trades per day, add it. The audio was not heard.

## 9. Paste-ready kickoff for Claude Code (PowerShell, repo root)

> Read `docs/PROJECT_STATE.md`, `docs/DECISIONS.md`, `docs/EXPERIMENT_LOG.md`, `docs/RISK_POLICY.md` and `docs/gfb-gamma-fly-spec.md`. This is a Stage 0 research study only: no server, order, or live-config changes, no broker order calls. First check (a) which `bt` keys are used, (b) whether cached or fetchable Alpaca 1-minute option bars with bid/ask exist for SPY and QQQ 0DTE at 13:30 ET, (c) whether historical open interest by strike is available at all, and (d) whether Alpaca or Robinhood support SPX/XSP options. Report that before writing code. Then build `study_gfb.js` for Variants A and B only (plus the random-center control), with unit tests first, using adverse-side fills on all four legs and the dev/lock split. Do not tune any parameter to match the reel's win rate. Show me the variant table and the random-center control before anything is uploaded or recorded.
