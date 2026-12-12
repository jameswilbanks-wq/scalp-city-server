# PROJECT_STATE.md — Scalp City

Last updated: 2026-12-05 (see the dated entries further down; the rest of this line is the 2026-11-19 state): after `bt28` (ORB15 options expression) and `bt29` (ORPB Stage 0) finished and both failed their pre-registered criteria, and `bt30` (Sweep variants) was approved and deployed; previously 2026-11-18, ORB15 detection fix and the move to Claude Code.

## 2026-12-12 (late night) - Crypto dip 1h book (CRD) added beside the 4h book
James asked for the dip-buying book so he can watch a negative baseline with fees shown plainly. src/crd.js, kv `crd`, own deck card and Books card, Crypto tile counts both books. Edge scan (crypto/edge_scan.py): gross +0.04% to +0.12% per trade vs 0.60% fees, expected to lose. Judge after 30 closed trades. docs/crypto-spec.md.

## 2026-12-12 (night) - Crypto 4h book places real Alpaca PAPER orders; Crypto tile, open-trades rows, stop button
James asked for real paper orders. Order path in `server.js` (`cryOrder`, hard-coded paper base), book in `src/cry.js` (d.buy/d.sell injected). Production order path unproven until the first signal; smoke test through the paper tools worked (docs/crypto-spec.md).

## 2026-12-12 (late) - Crypto 4h book (CRY) built and deployed, paper
James asked for one crypto book running 24/7 and left the strategy to me. Baseline crypto_scalper.py cannot run on real data (gaps); 1-minute is untestable (65 to 78% zero-volume minutes). 12 designs tried on dev, none profitable after fees; picked 4-hour breakout (G), least bad. Paper only, simulated fills, kv `cry`, `CRY=0` off, emergency stop at 5% drawdown in the state. Open-position check for deploys: kv `cry` `open[]` (not in the rec row). Honest status: no edge shown, $50 a day unsupported. Files: src/cry.js, crypto/ (research, data gitignored), docs/crypto-spec.md, tools/place_crypto_baseline.py.

This file is the "where are we right now" snapshot. For strategy specs see STRATEGY_REGISTRY.md, for why decisions were made see DECISIONS.md, for limits see RISK_POLICY.md, for backtest results see EXPERIMENT_LOG.md, for how to run/deploy/pick this up see RUNBOOK.md.

## 2026-12-11 - Exhaustion book built (paper, untested)
New paper book EXH from three reels (docs/exhaustion-spec.md): src/exh.js, journal exhk, card on the deck and Books page, test/exh.test.js. Reel details were frames only; every number is our guess. Forward paper only. Also today: CDR and all four scalpers paused (env CDR_ON=0, SPYSCALP=0); bt72 AUTO entry study (nothing supported); bt73 CSK 12:30 slot study running on the server (read kv bt73).

## 2026-12-08 - Live book panel, deck box and gamma flip strip (James)
Panel `python tools/book_panel.py` (this PC only). Deck box and flip strip push after the close. To check after deploy: James clicks Chrome's Allow once and the box loads (not verified); on 2026-12-09 about 08:05 ET a `gex_day` log line and kv `gex:2026-12-09` with `pre` (real option IV before the open is not verified). See `book-panel.md`. Exclude market holidays when the gamma record is studied.

## 2026-12-08 - Deployed: deck live book, gamma flip, AUTO v2/v3 (James: "push now")
Commit 6d358e2 live 11:42 ET; `BOOK_FEED_KEY` set by James; panel reported "feed to the server: ok"; first v3 trade 11:43 ET (-$16). Still unchecked: the deck boxes by eye, Chrome's Allow for the live book, a pre-open `gex_day` line (2026-12-09), a v2 entry.

## 2026-12-08 - Live book vs AUTO, watch-only (James "yes" to recording)
Panel snapshots recording since 11:08 ET. `book-auto-shadow-spec.md` approved and frozen. AUTO v2 and v3 built (`auto-v2-v3-spec.md`); they trade only after James sets `BOOK_FEED_KEY` in Render and on this PC and turns Auto on, with the panel running. A day counts only if OpenD and the panel run through market hours.

## 2026-12-11 - Cloud order-book feed built (shadow), waits for James's token
So AUTO v2/v3, the live-book box and the stack log can stop depending on James's PC. Server reads the SPY/QQQ order book from Moomoo's cloud and runs the panel's rules on it; log only (kv bookcmp:), nothing trades on it. James's steps: `node tools/run_moomoo_token_local.js`, approve market data read only, paste MOOMOO_REFRESH and set MOOMOO_CLIENT_ID on Render. Then compare a few days with the PC running; switching AUTO v2/v3 needs his yes. See DECISIONS 2026-12-11 and RUNBOOK.

## 2026-12-08 - Moomoo cloud Phase 0 started (James: "start phase 0")

`tools/run_moomoo_phase0_local.js` built and run. Result 2026-12-08 08:30 ET (pre-market): token scope quote:read, 1 account (the one chosen), no trade scope. US stocks LV3 with Nasdaq TotalView and Arca; US options LV1; subscription quota 1000. Cloud stream over 60 s: SPY 6.75 and QQQ 7.9 order-book messages a second, up to 60 levels a side (both exchanges arrive as separate messages and were counted together). HTTP snapshot: 21-42 levels a side per exchange. OpenD still returned 60 levels a side afterwards. The approval page lists only real accounts and forces a choice (seen by James), so cloud paper orders are blocked. Also local and uncommitted: order-book panel (`docs/book-panel.md`). Phase 0 questions the program does NOT answer: same-day options in paper, finding an order by its remark, whether Render's IP rate limit is shared, which registration field sets the refresh-token lifetime (the app registered now has the 14-day default; later phases need a new registration).

## Phase

**Paper trading only.** No live trading has started anywhere. Two things place real orders, but only against paper accounts:
- Sweep (main book) → Alpaca's own paper account.
- Wheel2 CSP → currently **off** (`WHEEL2_CSP_ON=0`); dry-run signal logging only.

Overall plan stage: Stage 1 of 5 — "prove something works" (see the goal ladder below). The call-spread book (CSK) is still the only 0DTE idea that has passed a proper real-price backtest with the full project's dev/holdout discipline; CDR now has its first backtest too (see below).

## The goal (set by James, 2026-11-11)

Income of about $4,000/month from options, reached step by step. 0DTE options only in the trading account; long-term/premium-selling strategies (the wheel) are a separate bucket for once the account is larger. Working target capital: about $300,000 at ~15%/year. Stages:

1. **Now to ~$5,000:** prove something works (CSK book, 30-60 trades, then go live small).
2. **$5,000-$25,000:** scale what's proven, worst day under ~5% of account.
3. **$25,000-$100,000:** start the wheel small as a side book (early groundwork started Nov 13 — two paper accounts, four backtests, one dry-run signal, see STRATEGY_REGISTRY.md "Wheel2 CSP").
4. **$100,000-$300,000:** shift weight toward premium selling.
5. **$300,000:** the $4,000/month target (15% ≈ $45k/year, uneven).

Contribution amount not yet set by James. Yields are historical/estimated, not promised.

## 2026-12-06 - Liquidation hunter shadow poller built + Hull band layer on the order flow chart (James: "let's add the hull band as another layer on our chart for open orders and preview. and yes, build the real shadow poller.")
SHADOW POLLER (`studies/study_liqhunt_shadow.js`, launched from server.js 330 s after boot, kill switch env `LIQHUNT_OFF=1`). Implements the frozen spec; refuses to run if the spec file's LF-normalised SHA-256 is not 5d0173a5...c19e. Public Hyperliquid reads only (hosts: api.hyperliquid.xyz/info, stats-data.hyperliquid.xyz leaderboard; types l2Book, metaAndAssetCtxs, clearinghouseState, userFillsByTime, candleSnapshot). No orders, key, wallet or account; nothing is read by tick(). Writes kv `liqhunt:run` (header with spec hash and coin list), `liqhunt:state`, `liqhunt:YYYY-MM-DD` (rows + day stats), `liqboard:YYYY-MM-DDTHH` (minute board rows for the control and the cluster board).
Choices the spec left open (all logged here, none changes a frozen value): (1) Coins fixed at BTC, ETH, SOL, HYPE, ZEC, STRK, XRP, XMR, read from metaAndAssetCtxs ~22:15 UTC 2026-12-06 by 24h volume (ZEC $332M, STRK $102M, XRP $49M, XMR $37M); STRK and XMR have thin open interest, so coverage per coin-day may fail the >=25% item there and that is a result, not a bug. (2) One shared weight limiter at 800 of the 1,200/min IP limit, sub-caps scan 400 and validation 120. Hyperliquid docs weight metaAndAssetCtxs, userFillsByTime and candleSnapshot at 20 (the probe assumed 2), l2Book and clearinghouseState at 2. (3) Validation and recall use `userFillsByTime` (not `userFills`) so one call covers the minutes around an inferred event; the fill's `liquidation` marker is the check. (4) Cascade starts at the first inferred liquidation after 10 quiet minutes on that coin and side, ends after 10 quiet minutes. (5) Pull depth uses the 20 book levels the API returns; a cluster deeper than that is flagged `depthTrunc` and its pull is an upper bound. (6) Liquidation-price cross-check (mismatch <5% item) is only for isolated positions, tolerance 2%; cross-margin counted separately. (7) Funding approximated from the current hourly rate at exit. (8) Recall is estimated from a 20-wallet daily sample and scaled by pool size; it is an estimate. (9) Stops and targets are checked on the one-minute book path, so a touch inside a minute is not seen (stated limitation). (10) Leaderboard is parsed as a stream (39 MB file, small instance). (11) Every Render restart or push leaves a data gap; gaps over 10% in any two weeks trigger the spec's early stop, so pushes during the run should be few. State is saved to kv every 5 cycles and resumes after a restart.
HULL BAND: Hull MA 55 on 1-minute closes (IEX bars, ~100 minutes fetched, one bars request a minute per symbol inside the existing 30/min Alpaca budget). Band between HULL and HULL two bars back, green rising, red falling, drawn under the bubbles on the open-card and preview chart, clipped to the box, not tappable, legend in both languages. Server sends it to James's page only (`FLOW.view(sym, !cfg.guest)`); `/son` and `/gf` unchanged. Display only, not a signal. Supertrend overlay from the mockup was NOT requested and is not built. Not checked by eye (market closed, no live data); tests check the maths and the budget.

## 2026-12-06 - Liquidation hunter: spec frozen, build step 1 (Render probe) pushed (James)
Forward shadow-test spec `liquidation-hunter-forward-spec.md` FROZEN (James approved all five items). Step 1 pushed on "push now. crypto markets are 24/7": `studies/study_liqhunt_probe.js` starts 5 minutes after boot, runs one hour against the PUBLIC Hyperliquid read endpoints (one book and one asset-context call a minute, a 60-call burst, a headers-only check of the leaderboard), and writes kv `liqprobe` only (latency p50/p95/max, failures, 429s, memory). No signals, no orders, no keys, no account. The run clock of the study starts only when the real shadow poller first logs (not built). Next: read `liqprobe`, then the poller (tracked-wallet scan must stream the 39 MB leaderboard, not parse it whole). Test: `test/liqhunt_probe.test.js`; 89/89 test files pass.

## 2026-12-06 - bt51 Bollinger squeeze-breakout study built (James)
James: "approved, build it". Research only, no book or rule change. Spec frozen `docs/bb-squeeze-study-spec.md`; harness and test added; `server.js` launches it once, 7 minutes after boot, saving kv `bt51` (error key `bt51e`). Pushed outside market hours. RESULT: NOT SUPPORTED (dev 140 trades, signal minus control -0.0385 R, 95% CI -0.165 to +0.096; holdout 72 trades, -0.028 R). Details in EXPERIMENT_LOG. Closed; no book proposed. See `docs/STUDY_PROCESS.md`.

## 2026-12-05 - Trade Deck light look pushed (James)
Light-only restyle of James's deck (`public/deck.html`), display only. Switch: class `v3` on the body, added for James's page only; `/?key=...&old=1` shows the previous look; `/son` and `/gf` unchanged. Tests: `deck_light` (5) plus all 87 files pass. James looked at it on 2026-12-05 and approved ("new deck is good"). Guest pages still wait for his yes. Open: guest pages wait for his yes; mockups kept in `mockups/`.

## 2026-12-05 - CDR condor: exit bug fixed, journal cleaned, real paper mirror built (James)
CDR's simulated exit was priced on the wrong side and booked every condor as an instant profit; both live trades (2026-11-30, 2026-12-04) were artifacts and are removed. Fixed, and a real 4-leg Alpaca PAPER order mirror added (1 lot, `CDR_REAL_ON=1`, see DECISIONS, RISK_POLICY, RUNBOOK). No valid CDR result exists yet. Watch: the first real condor (rare, about 2 entries in 4 days), its `cdrreal.list` fill, slip and state, and whether Alpaca accepts the 4-leg order as built (the first real send is the proof). A CSK real entry on a contract a live real CDR condor holds is blocked too (added the same day).

## 2026-12-05 - bt50 value-area location study queued (James)
James: "yes, run the study on idea 1". Read-only study of whether SPY scalper signals outside the prior day's value area (with their direction) do better than signals inside it. Spec frozen first (`docs/spy-value-area-study-spec.md`). RESULT 2026-12-05: NOT SUPPORTED (dev difference -0.29c, 95% CI -11.09 to +11.45; holdout -2.74c; every class slightly negative gross; the filter only loses less by trading less). Full table in EXPERIMENT_LOG. Idea 1 closed, no trading change.

## 2026-12-05 - 23-hour video reviewed; extended-hours recorder built; close-to-open baseline spec drafted (James)
James sent a Timothy Sykes video on 23-hour trading to study for our 23/5 plan. Reviewed: a retail penny-stock primer with promotional links; nothing changes our plan (it supports record-first and paper-only for the first week). Checked against Alpaca's 24/5 docs: a `day` order placed overnight carries through pre-market, regular and after-hours and cancels at 20:00 ET, an after-hours order does not carry into overnight, `gtc` lasts 90 days, overnight is limit-only, overnight fills take the NEXT trade date, and an overnight buy on an ex-date gets no dividend.
James: "1. yes 2. yes". (1) `docs/overnight-baseline-study-spec.md` drafted (DRAFT, not frozen, nothing run): close-to-open study of SPY and QQQ on total-return (dividend-adjusted) daily bars, dev before 2024, holdout after, costs stated, and the recorder analysis rule that 20:00-21:00 ET (exchanges paused, ATS only) is analysed apart from 21:00-04:00. (2) `src/extended_rec.js` built, record only: pre-market 04:00-09:25 and after-hours 16:00-20:00 ET quotes for SPY and QQQ (iex always, sip once a probe shows our key can read it) and extended-minute bars after 20:20, kv `ext:YYYY-MM-DD`, kill switch `EXT_REC=0`. First real rows: Monday 2026-12-07 04:00 ET. Next: James reviews the baseline spec and says when to freeze it; read `ovn:` and `ext:` rows from Monday.

## 2026-12-05 - SPY scalper: $30 a day yardstick, bt49 cost study piloted (James)
James: "and the original problem, not getting any actual trades ... we need volume right" -> "yes, build ssc3 with the full session and QQQ". `ssc3` (SPY) and `ssc3q` (QQQ) built: ssc2 rules, signals 09:45 to 15:29 ET, simulated only. First possible trades Monday 2026-12-07. Watch: signals and fills per day per engine, the `reject` counts and `eng.rejected` samples, whether the 6-trade cap binds.
James: "yes, do 1 and 2 3. yes, let's start with $30 a day". Study only, no rule or sizing change. bt49 pilot on the 2026-12-04 recording: zero-skill entries lose about $4 to $7 per contract under every tested exit; the live +12c/-8c rule hit its stop 77% of the time. No verdict before 20 recorded sessions. To do each trading day: start `python spy_quote_recorder.py record` before 09:30 ET with the Alpaca keys in that window's environment (not set machine-wide on this PC), then `node tools/run_scalper_cost_local.js`.

## 2026-12-04 (afternoon) — Wheel on Moomoo paper: guard, drill started, study bt44 queued
- Moomoo paper account (simulated, $1,000,000) is reachable through `moomoo_paper_guard.py`; first paper orders sent (see EXPERIMENT_LOG). Study bt44 starts 15 minutes after the next boot. James approved all three steps ("yes, run 1,2,3 and push now"). Open: assignment of the 0DTE 733 put after the close, covered-call test next session, the unfilled 12-31 713 put (cancel at 15:50 ET if still open), bt44 result.

## 2026-12-03 (afternoon) — SPY scalper forward paper book `ssc` built, push after the close
James: "can we just push the spy scalper to live now. let's get some data going." -> "Both". Built and tested locally (16/16, differential vs `spy_scalper.py`); first possible trades are 2026-12-04 09:45 ET. No result and no trade count exist yet. Needs from James: start `python spy_quote_recorder.py record` before 09:30 ET on his PC (optional `spy_moomoo_compare.py record`).

## 2026-12-03 — GFB Stage 0 finished: Rejected (research only)
`bt40`: all 36 butterfly cells fail; nothing built, nothing pushed. Local, unpushed: `study_gfb.js`, `test/gfb.test.js`, doc entries. Open decisions for James: hold-to-expiry variant (forward paper only), forward bid/ask logging. See `docs/EXPERIMENT_LOG.md`. Hold-to-expiry forward shadow log APPROVED ("yes to 1, 2 and 3") and built (`gfb_shadow.js`, logging only, kill switch `GFB_SHADOW=0`); deploys after the close, first logged day the next session. Exit-time curve (`study_gfb_exit.js`) waits for James to run the tail fetch locally. See `docs/gfb-hold-expiry-proposal.md`.

## 2026-12-01 (night) — CSK scoreboard, running totals, Auto and CSK in the calendar (display only)
- James's page: a CSK scoreboard card (same shape as the AUTO card), a "Running totals" strip at the top (Manual, Auto, CSK, each over every day on record plus today), and in the month calendar each day, each week box and the month line now show Auto and CSK on their own lines. The bold day figure and the month headline stay the manual book. Details: DECISIONS 2026-12-01 (night). Tests: node test/deck_scoreboards.test.js (5 cases); 51 test files exit 0. Not yet seen on the live page with real rows.

## 2026-12-01 (midday) — Update: peak-price fix, buy contract check, fresher price on James's cards, CSK P&L
- The main book's best/worst bid was not recorded from the 11-29 change until this update (no main trades on 11-30 or 12-01). Details: DECISIONS 2026-12-01. Deploy proof is in the Supabase `notes` key.
- Checked: James's 10:20 CT SPY 738 put was a put (log and code; closed rows did not yet save the contract code). The card's stock price could trail the option price by 1-2 minutes.

## 2026-11-19 (night) — Sweep improvement pack (SWEEPX) live from 2026-11-20; strategy version sweep-run-2

James approved ideas 1, 2 and 4 from the Sweep discussion, all live at once for 2026-11-20 ("we can see which of these improves or not and adjust"). **Untested hypotheses, not a validated edge.** Basis: bt30 showed the live rule beats a coin flip by only about $0.50-$2 per trade and loses after costs at both $0.01 and $0.03 per fill. (1) Cost: entry is a limit order at the quote mid rounded up to the cent (never above the ask), canceled after 30 s and not chased (exits stay market); skip if the quoted spread is above $0.03; signal bars only 10:00-14:59 ET. (2) Levels: the sweep bar must also poke through and close back across the prior-day high/low or the 9:30-9:44 opening-range high/low (a filter on the existing signal; premarket levels are not in the feed). (4) Volume: sweep-bar volume at least 1.5x the mean of the prior 20 bars. Thresholds fixed in advance, missing data fails open. Every sweep signal (taken, blocked, no contract) is journaled in `r.sweepx` of the day's `rec:` row with its features, the blocking gates and the limit-fill outcome, so each idea can be judged separately later. `SWEEPX_ON=0` restores the old behavior exactly (original data and `sweep-run-1` rows are untouched). Expect far fewer trades than before: the gates stack. Test `test/sweepx.test.js` (21 pass, two deliberate breakages caught).

## 2026-11-19 (night) — ORBN (bt28 variant C) deployed as a simulated paper book; Sweep variants NOT built

James asked to deploy bt28 for tomorrow morning. `bt28` variant C (the ORB15 signal on the NEXT listed expiry, about 1DTE) is now a simulated paper book, **ORBN** (`orbnk` in the day's `rec:` row), so forward data at real quotes accumulates. **bt28 C failed its pre-registered criteria** (QQQ lock +$2.97, 95% interval -$26.27 to +$34.54; SPY +$6.13, -$12.66 to +$27.14, at $0.03 per leg per fill), so this is data collection, not a validated edge; bt28 B (debit vertical) was not built (negative on both symbols). Same ORB15 signal/entry/stop/1.25R/+0.5R break-even/15:30 flat as ORB, 1 contract, $150 premium cap, simulated fills (sell at bid, buy at ask). It is NOT counted in or blocked by the correlation cap, never touches ORB/Sweep/other books, fails open, `ORBN_ON=0` turns it off. Code: `orbnLook`/`manageOrbN` block in `server.js` plus an optional `dteOverride` argument on `pickContract` (no existing caller passes it). Test: `test/orbn.test.js` (13 pass). Sweep variants (bt30): **none built**. At $0.03 per fill every variant AND the live control S0 lose in both dev and holdout on both symbols (holdout avg -$4.53 to -$10.07/trade, PF 0.34-0.72); the live Sweep pilot and all its data are untouched. Awaiting James's decision on whether to run any Sweep variant as a shadow book.

## 2026-11-19 (night) — Triple RSI added as a DRY-RUN-only Render cron (James approved dry run)

Daily-bar RSI(5) mean-reversion on SPY/QQQ (Python, independent of `server.js`; see `TRIPLE_RSI_README.md`). Deployed as a separate Render cron job (`triple-rsi-dryrun`), weekdays after the close, `mode: DRY_RUN`: it records would-be decisions in the Render job log and **sends no orders and holds no broker credentials**. James first chose paper orders on the main Alpaca paper account, then chose dry run instead. Known limitation: a Render cron's disk is ephemeral, so the executor's state file (positions, idempotency) does not survive between runs; the decision for each day is still logged, but a hypothetical position is not carried to the next run, so exit signals will not appear. Persisting state (Supabase `scalp.kv`) is the prerequisite for PAPER mode and is not built. First local dry run showed a SPY entry signal on the 2026-11-18 bar; the data source (yfinance) had no 2026-11-19 bar at 20:00 ET. 60 Python tests pass. No effect on any Node book.

## 2026-11-18 (night) — eval-harness Part 2, step 1: richer trade-log fields on the MAIN (Sweep) book, deployed alone (cherry-picked from branch `eval-harness`)

Main-book trade rows (`closePaper`) now also carry, as optional fields: `quotedBid`, `quotedAsk` (kept separate from the fill price, because with `SWEEP_REAL_ORDERS` on the fill overwrites `entryAsk`/`entryBid`), `spreadIn`, `slippageVsMid`, `exitAsk`, `spreadOut` (same names ORB rows already use), `holdMinutes`, `mfe`, `mae` (option dollars, full position, from monitoring-tick bids, so approximate), `strategyVersion` (`sweep-run-1`; other triggers `main-<trig>-1`; bump on any material change) and `signalId` (`sym|trig|signal time`; signal rows do not carry it yet, so reconciliation is still by time). Additive only and fail open: no entry, exit, sizing or risk change; a helper returns `{}` on any error. Tested against the original `closePaper` on 48 cases (identical rows once the new fields are stripped) in `test/trade_row_extras.test.js`. Deployed with no position open in any book, market closed. **Not yet done:** ORB, X9, FP, CSK, CDR and the shadow book (one at a time); acceptance criteria 4 and 5 stay open until live rows are checked for nulls and a before/after trade-count comparison is made. The rest of the harness (branch `eval-harness`) is not merged.

## 2026-11-18 — workflow change: moving code work to Claude Code

James decided (afternoon of Nov 18) to move code, deploy and records work from chat into Claude Code, with this `docs/` folder and a repo-root `CLAUDE.md` as the source of truth, and to keep chat for research, video-spec handoffs and quick questions. Setup steps were given to him; the first Claude Code session should verify it can read Supabase `notes`, list Render deploys, and run `node --check server.js` plus the tests. The Alpaca Live and Robinhood connectors are deliberately not to be connected in Claude Code. `RUNBOOK.md` and the morning-review prompt still describe the chat-based setup and need repointing.

## 2026-11-19 — bt28 (ORB15 options-expression study) approved and built

James approved the read-only study `bt28` (spec `rb15-expression-study-spec.md`): same ORB15 trades expressed as A ATM 0DTE (control), B $2 0DTE debit vertical, C ATM next-expiry single leg, at $0.01/$0.03/$0.05 per leg per fill. It runs once after boot on Render and saves to Supabase `bt28` (progress `bt28p`). No live behavior changes; no new book. Control numbers in this study and the docs now use the live-config `bt13` row (`e15|t1.25|be0.5`); the earlier `t1|be1` figures were a different config. Results pending: see EXPERIMENT_LOG.md. Same day: observability logging (heartbeat, per-book scan state, dashboard status pill, quote-age sampler and `quote_check`) deployed after the Alpaca key regeneration incident; see RUNBOOK.md and Supabase `notes`.

## 2026-11-19 — bt29 (ORPB Stage 0 underlying signal study) approved, built and deployed

James approved the read-only Stage 0 study `bt29` (spec `orpb-signal-study-spec.md`; approval covers `bt29` only): SPY/QQQ 1-minute IEX stock bars, 30-minute opening range, first 10-minute candle closing beyond it, entry on the first 2-minute candle touching the 20 EMA, 20 configs per symbol, dev/holdout split at 2026-07-14. It runs once after boot (about 185 s) and saves to Supabase `bt29` (progress `bt29p`). Pushed after 16:00 ET and after `bt28` finished (21:23Z). No live behavior change, no options, no new book. Results are read out separately against the pre-registered criteria and labelled historical, underlying-only: not forward, not live, not profit. Run time and Render memory for this study are unmeasured.

## 2026-11-19 — bt28 and bt29 results (both failed); bt30 (Sweep variants study) approved and deployed

`bt28` (finished 21:23Z): control reproduced `bt13` exactly; B (debit vertical) negative at $0.03 in both periods on both symbols; C (next-expiry single leg) slightly positive with intervals that include zero and fails the pre-registered criteria. No advance, ORB15 unchanged. `bt29` (finished 21:50Z): ORPB primary config lost after costs in dev and holdout on both symbols, naive same-trigger baseline beat it in dev, criteria 1-5 all false; no Stage 1, no book. Numbers in EXPERIMENT_LOG. Both are historical, not forward, not profit.

Sweep: the live book is down -$208 over 41 run trades since 2026-11-11 (-$216 on 2026-11-19). James approved the read-only study `bt30` (spec `sweep-variants-study-spec.md`: fade, wick-size cap, with-trend filters on real 0DTE option prices, judged at $0.03 per fill, weak holdout) and chose to leave the live Sweep pilot as is for now. `bt30` runs once after boot (about 195 s; it waits for any running `bt28`/`bt29`) and saves to kv `bt30` (progress `bt30p`). No live behavior change.

## 2026-11-18 — ORB15 review and fixes

James asked why ORB has so few profitable trades. 7 live ORB trades (Nov 11-18) net -$279; the 5 on the 15-minute version net -$51, statistically consistent with `bt13`'s thin edge (~$9/trade vs ~$150 per-trade SD; ~1,000 trades needed to separate it from zero). Findings and a pre-registered exit study (`bt27`, not approved, not built) are in `orb-exit-study-spec.md`. Two approved code changes deployed (commit `7d78f9b`, live 18:34Z): first-breakout signal detection (`orb15.js`) with logged skips for stale signals and incomplete opening ranges, and bid/spread/delta/iv fields on ORB trade rows. ORB entry and exit rules are unchanged. Supabase `notes` updated.

## 2026-11-18 — first live-trading performance review, then FP retirement + per-symbol analysis

James asked for a full review of live performance across all books after 8 trading days of live-paper data (Nov 9-18), specifically flagging that FP "does well in up markets, does horrible in down swings." Full detail (per-book P&L table, market backdrop, FP's continuation-vs-reversion mechanism, the CDR-zero-trades finding) is in EXPERIMENT_LOG.md's "Live-trading performance review (2026-11-18)" section. James approved all five resulting proposals:

1. **Build an FP trend filter, offline/backtest first.** Done: `study_fp_trend.js` (kv `bt26`), deployed commit `1c758d1`. Tests base (reproduces live) vs. trend3/trend5 (skip a reversion trade that opposes a confirmed 3-/5-day trend) vs. contOnly3/contOnly5 (skip all reversion on a confirmed-trend day), on real 1-minute Alpaca option bars. **Result: none of the four filtered variants clear breakeven** — the reversion leg's edge is negative across the full 2024-2026 history on both symbols, in both the dev and lock periods, trend-filtered or not. **Decision: FP retired, not fixed** (see below).
2. **Investigate why some FP trades tagged `"reason":"target"` still show negative dollar P&L.** Resolved, not a bug: the exit reason is determined purely from the underlying crossing a line; realized option P&L is computed independently as `(exitBid - entryAsk) * 100`. FP's targets are deliberately tiny (0.10-0.15% of the underlying), smaller than real bid/ask spread + theta decay on a 0DTE contract.
3. **Run a real backtest on CDR.** Done: `study_cdr.js` (kv `bt16`), deployed commit `1c758d1`. James's decision: **leave CDR running live-paper exactly as-is, no action** — it isn't hurting anything (zero trades, zero cost) and the backtest result was thin/inconsistent enough that a change either way wasn't clearly justified.
4. **Sweep/CSK:** no change, acknowledged healthy.
5. **X9/ORB15:** no change, acknowledged — too little live data yet to act on (ORB since reviewed separately, see above).

**New analysis, same day:** James asked whether the active strategies do better on SPY or QQQ, as groundwork for eventually isolating capital/strategies by symbol once live with real money (not implemented — just evidence-gathering). Pulled the real per-symbol splits out of each book's own large-sample backtest, not the 8-day live sample:

| Book | QQQ (lock/holdout) | SPY (lock/holdout) | Verdict |
|---|---|---|---|
| CSK (bt6/bt7/bt9) | +$4.62/spread/day | +$3.60/spread/day | QQQ ahead in both periods |
| X9 (bt22, each symbol's own best exit) | $9.14/trade, PF 1.33 (flat 70% TP) | $5.53/trade, PF 1.25 (trail) | QQQ clearly ahead — why the exit split exists |
| ORB15 (bt13, live config 1.25R/+0.5R; corrected 2026-11-19, earlier $6.00/$5.49 was the 1R/+1R row) | $9.07/trade, PF 1.11 | $8.99/trade, PF 1.17 | QQQ ahead in train ($9.49 vs $7.50), about equal in lock |
| Sweep (bt8, live "run" exit) | avg -$2.67/trade, PF 0.81 | avg -$3.44/trade, PF 0.63 | **Both negative in holdout** — QQQ "less negative," not a real edge |

**Takeaway:** QQQ is at least as good as SPY everywhere, and clearly ahead on CSK and X9 — there is no case in this project's backtests for isolating toward SPY. But Sweep's own live exit ("run") shows a *negative* average and PF <1 for both symbols in the lock/holdout period — that's a flag about Sweep's current exit robustness, not a symbol story, and deserves its own look before any capital-isolation decision leans on it. No action taken on this yet — James said to start thinking about it for when real money goes live, not to implement isolation now.

## Status by book (as of Nov 18)

| Book | Status | Since |
|---|---|---|
| Sweep (main) | **Active**, real orders at Alpaca paper (pilot). Backtest (`bt8`) shows negative avg/PF<1 for both SPY and QQQ in the lock/holdout period — flagged for review, not yet acted on | Nov 9 built, real-order pilot Nov 12 |
| EMA (main) | **Paused** — no profitable variant found in 3 studies | Retired Nov 13 |
| VWAP (main) | **Paused** — never had an edge | Retired Nov 13 |
| 15-min-break (main) | **Paused** — superseded by the ORB book | Retired Nov 13 |
| ORB (opening-range breakout) | **Active**, 15-min version, rules unchanged. Detection fix and spread logging deployed Nov 18; exit study `bt27` approved 2026-11-20, built and queued (read-only), result pending | Nov 10, switched to 15-min Nov 12 |
| CSK (call credit spreads) | **Active** — only strategy with a full real-price validation; QQQ ahead of SPY both periods | Nov 11 |
| X9 (EMA9×VWAP) | **Active**, per-symbol exit split (QQQ flat TP, SPY trail); QQQ clearly ahead of SPY even with each symbol's own best exit | Nov 12, split Nov 13 |
| FP (fair pricing theory) | **RETIRED (`FP_ON=0`), Nov 18.** `bt26`'s trend filter does not fix the reversion leg in any of 4 tested variants. Any open FP position at the time of the change is still managed to its normal exit; only new entries are blocked | Nov 12 live; retired Nov 18 |
| CDR (opening-range iron condor) | **Active live, zero trades fired in 8+ days.** First backtest (`bt16`) run; James's decision: leave running live-paper as-is, no action | Nov 12 live; `bt16` run Nov 18 |
| Wheel2 CSP (monthly QQQ put spread) | **Dry-run only**, not placing real orders | Nov 13 |
| Wheel (first wheel research account) | Read-only boot check only, no logic | Nov 13 |
| IB / "Levels" (Failed Auction / Trend Continuation) | **Stage 0 FAILED (Nov 14).** No edge found; dormant, not advancing. Never traded anything. | Built, run, and failed Nov 14 |
| BRT ("Break & Retest of Critical Levels") | **Proposal only, not approved, nothing built.** Related but distinct "levels family" hypothesis. | Spec received Nov 14 |

IWM is excluded from every book as of Nov 13. A cross-book correlation-aware exposure cap (SPY+QQQ, $500) gates every book's entries as of Nov 14. An AI trade-management overlay (shadow-log only, CDR only) was armed Nov 14 — still unconfirmed, since CDR continues to fire zero live entries, so there's nothing yet for it to shadow.

## The "levels family" — IB (failed) and BRT (proposed)

Both IB and BRT arrived the same way: James shared a YouTube video, a *different* Claude session (one with working video access but no repo/Render access) watched it and wrote a critically-reviewable spec doc, and the build session (which has repo/Render access but can't reach YouTube — hard sandbox network block, not a bug) read that spec, questioned it, and either built from it (IB) or asked James for approval (BRT). This division of labor is intentional — see RUNBOOK.md.

**IB result:** `bt24` ran clean (44 seconds, 0 errors) and **failed** — negative dev expectancy across all 4 setup/symbol buckets, and holdout's apparently strong numbers (PF up to 8.3) turned out to be a handful of oversized winners in an undersized sample, confirmed by the drop-best-5 check going negative everywhere. No Stage 1 built. Dormant.

**BRT status:** full spec exists (`claude/brt-strategy-spec.md` in the Project), explicitly proposal-only. Its own section 11 lists five decisions for James, partly answered (see DECISIONS.md 2026-11-14) — nothing built pending answers. Still unstarted as of Nov 18.

## Current blockers

1. **Sweep's live "run" exit shows negative average/PF<1 for both symbols in its own lock/holdout backtest period (`bt8`)** — surfaced during the Nov 18 per-symbol analysis, not yet raised as its own review item.
2. **Robinhood's handling of expiring call spreads in the last 30 minutes is unconfirmed** with Robinhood support — this matters for whether CSK can actually go live at Robinhood.
3. **Live-broker choice undecided**: Robinhood "BOT Trading" vs. the connected (unfunded) Alpaca live brokerage account.
4. **No broker-resident stop exists for options at Alpaca (confirmed Nov 14)** — sweep's real-order pilot (and any future options real-order pilot) has no floor at the broker if the Render app itself goes down. Needs a decision before any live pilot: external watchdog, tighter outage alerting, or accept as documented risk.
5. **AI overlay is armed but still unconfirmed** — CDR continues to fire zero live trades, so there's nothing yet for the overlay to have shadowed.
6. **BRT's open decisions are unanswered** (DECISIONS.md 2026-11-14) — nothing can be built until James responds.
7. **ORB exit study `bt27` approved 2026-11-20 and running read-only on the server (result in kv `bt27`)**; the $500 correlation cap blocked 2 of 7 ORB signals and has no ORB priority rule.

## Next steps

- Finish the move to Claude Code: verify connectors, repoint `RUNBOOK.md` and the morning-review prompt at the repo, commit `CLAUDE.md` and `docs/` outside market hours.
- **Read the ORB `bt27` result when it lands** (spec in `orb-exit-study-spec.md`, section 7 fixes the interpretations); meanwhile ORB keeps running unchanged. After about 15 live ORB trades, compare the new `spreadIn`/`spreadOut` data with the backtest's $0.01/fill assumption.
- **Look into Sweep's lock-period backtest showing negative avg/PF<1 on both symbols.**
- **Get James's answers on BRT's open decisions** and, if approved, build `study_brt.js` (kv `bt25`) using the `study_ib.js` harness pattern.
- Confirm Robinhood's early-close behavior for spreads.
- Decide whether/when to flip `WHEEL2_CSP_ON=1` (watch the dry-run log a while longer first; consider re-running bt21 cleanly).
- Add a monthly account-growth tracker once live.
- Build the day-type (chop/trend) regime-matching backtest (not started).
- Decide how to live with the no-broker-stop gap before any live pilot (blocker 4 above).
- When James is ready to go live with real money: revisit the per-symbol capital-isolation question with fresh eyes (and, ideally, more live-paper days by then) before acting on it — nothing has been implemented, this is evidence-gathering only.

## 2026-11-20 — X9 exit study `bt31` (read-only) queued
James's observation that X9 runs up about +$100 and fades (QQQ has no trail; flat +70% target never reached by a +40% run) led to `bt31` (spec `x9-exit-study-spec.md`, 12 variants per symbol vs the current live rules). Runs once on the server after boot (about 215 s; waits for any running `bt27`), result in kv `bt31` (progress `bt31p`). No live X9 behavior change. `bt27` (ORB exit study) finished the same day; its analysis is saved and not yet reviewed with James.

## 2026-11-20 — `bt27` ORB15 exit study result
Control reproduced `bt13` exactly. Live rules (L0) in the backtest: +$8.99 per trade at $0.01 per leg and +$4.99 at $0.03 (n=1330, Mar 2024 to 2026-11-11). None of V1-V9 beat them (all fail the pre-registered criteria); the -50% premium stop is neutral on average, not the cause of the live losses. Live ORB (9 trades, -$485) is statistically consistent with the thin backtest edge. ORB rules unchanged. Edge remains thin and fragile (config chosen from a grid; confirmation period not a clean holdout).

## 2026-11-20 — `bt31` X9 exit study result
Control reproduced `bt22` within tolerance. No variant passed for QQQ or SPY; X9 exit rules unchanged. QQQ's flat +70% target beat every trail/hybrid/lock tested (by $2.61-$7.61 per trade, intervals spanning zero); a trail banks more of the +40% runs (94-99% finish positive vs 79%) but lowers the average. SPY X9 (trail reference) is about -$0.83 per trade at $0.01 and -$4.83 at $0.03 over the last year and no exit variant makes it profitable at $0.03; whether to keep SPY X9 running is a question for James, not changed.

## 2026-11-20 — `bt32` X9 level-exit study built, awaiting push
Approved by James; code `study_x9_level.js`, launcher in `server.js` (one-shot after boot, delay 225 s), test passes 11/11 with three mutation checks caught. Local only: push deferred because a CSK position was open at 11:54 ET. Pending local commits: `0d25ddf` (docs) and the bt32 commit. Push after 16:00 ET or with James's OK; then confirm Render `live` and read kv `bt32`.

## 2026-11-20 — `bt32` X9 level-exit study result
Pushed (7566dde, Render live 17:24 UTC), ran once, 0 errors. Control E0L reproduced bt31 exactly. No variant passed for QQQ or SPY; live X9 rules unchanged. Only lead: QQQ E4 (exit on a close through VWAP instead of EMA9) +$2.4 per trade over E0 in both train and lock, below the +$3 bar, interval spans zero; hypothesis only. SPY X9 has no edge under any exit tested (all negative at $0.03). Open question for James: keep SPY X9 running?

## 2026-11-20 — CSK live review and CSK2 added
Live CSK Nov 12-19: 10 closed trades, +$278, 9 winners (winners avg about +$46, one -$134 QQQ 3x stop), $46.33 average over 6 closed days; no fees deducted; far above the backtest per-spread figure (unexplained, small sample). Added CSK2, a second entry window at 12:30 ET with the same rules (see DECISIONS). Test `test/csk2.test.js` (5). bt32 result docs ride in the same push.

## 2026-11-20 — `bt33` CSK multi-day study built
Code `study_csk_multiday.js`, launcher in `server.js` (one-shot, 245 s after boot, runs 30-60 minutes), test 10/10 with six mutation checks caught, runner dry-run clean on a fake feed. Local until pushed. Result lands in kv `bt33`.

## 2026-11-20 — go-live planning
Draft spec `docs/csk-order-path-spec.md` (Phase 1: real multi-leg paper orders for CSK, `CSK_REAL_ON` default off). Awaiting James's review and decisions D1-D4. Phase 2 (real money) not started; the paper-only rule stands. James to apply for Alpaca live options (Level 3) approval early and ask Alpaca the open questions (section 8 of the spec). `bt33` multi-day study still running/awaiting review.

## 2026-11-20 — `bt33` CSK multi-day study result
Control reproduced `bt9` exactly. No multi-day cell passed; the only passing cells are 0DTE hold: SPY 0.45% (live CSK) and QQQ 0.75% (a possible variant, hypothesis only). 0DTE edge at $0.03 per leg per fill is only about +$1.4-$1.7 per spread, so real fill quality is the key risk for going live. Multi-day spreads: no case for a book. 0DTE CSK stays; no live change.

## 2026-11-20 — CSK real order path built, switched OFF
Code deployed (`csk_orders.js`, CSK-REAL block in `server.js`), tests: `test/cskreal.test.js` (18), `test/cskreal_wire.test.js` (12), all other test files still pass. Nothing sends orders until `CSK_REAL_ON=1` is set in Render (needs James's yes). Next: enable on paper at 1 lot, judge per spec section 6 after 20 trading days. Open unknowns (need a market-hours fill): fill price vs mid/natural, stop/market support on mleg, in-the-money expiry handling, fees.

## 2026-11-20 evening — CSK real orders (paper) ENABLED
James said yes. Render env set explicitly (merge): CSK_REAL_ON=1, CSK_REAL_QTY=1, CSK_REAL_DAYLIMIT=540; deploy dep-dc0eenjm8hqs73e88ijg live 00:36Z (commit 557b633). First real paper orders expected Mon 2026-11-23 11:00 ET (slot 1) and 12:30 ET (slot 2). Check Monday: callSpreads.real on the status endpoint, Alpaca paper orders/positions, slippage vs simulated natural. Kill switch: CSK_REAL_ON=0 (then check Alpaca paper positions by hand).

## 2026-11-20 — bt34 daily-direction Stage 0 queued
Read-only study runs once ~4.5 minutes after the next boot (kv `bt34`, progress `bt34p`). Nothing trades. Result decides whether a daily-direction call/put book is worth a Stage 1 (real option prices) test.

## 2026-11-20 — bt34 result
No daily-direction indicator passed Stage 0 on SPY or QQQ (best SPY fade-the-gap +5.4 bps, CI [-3.1,+15.4], sign flips in holdout; a coin flip beat every QQQ indicator). No Stage 1, no book. Direction stays with the existing books (ORB15, X9, Sweep) and CSK (which does not need a direction call).

## 2026-11-24 — Manual close buttons for all books
Built and tested locally (`test/manual_close.test.js` 10, plus a CSK real-mirror case in `cskreal_wire.test.js`; all test files pass; mutation check caught a removed X9 hook). Not pushed during market hours per James's instruction; push after the 16:00 ET close, then confirm Render `live` and add the notes item. Open: after the first real use, confirm the journal row (reason `manual`) and, for CSK with real orders on, the real exit in Alpaca.

## 2026-11-24 — PAPER / REAL toggle built (not pushed yet)
Toggle plus REAL page (readiness only, nothing connected) built and tested locally: `test/real_page.test.js` 5/5, all test files pass. Pushed only after the 16:00 ET close (James's earlier instruction), together with the CSK close-button fix `ea6c4c8`. Plan and open decisions: `REAL_TRADING_PLAN.md`.

## 2026-11-24 — Slot 2 skipped by the cap, fixed and re-run
Both 12:30 CSK spreads were skipped (cap); cap raised to $1,200 via Render env; CSK priority built (`test/csk_priority.test.js`); slot 2 re-run at 12:44 ET (late entry, labelled in DECISIONS). The four commits plus manual close, Real page and docs push after the 16:00 ET close. Note for slot-2 evaluation: before today it also skipped whenever other books filled the cap, a selection effect.

## 2026-11-24 — On-demand 0DTE order built (local commit, deploys after the close)
See DECISIONS 2026-11-24. Awaiting James: keep "no automatic stop" or set `MAN_STOP`, and confirm the $400 premium cap and 15:45 flat.

## 2026-11-24 — X9, ORB, ORBN paused; on-demand adds Mag 7 + PLTR
See DECISIONS 2026-11-24. Active strategy books now: CSK (sim + real-paper mirror), Sweep (main), CDR; FP retired. Open: confirm ORBN should be paused too; confirm $800 stock premium cap and $1,200 per-order limit.

## 2026-11-27 — Trade Deck and son's page (pushed and live)
New `public/deck.html` replaces the main page at `/`; old page at `/city`; son's page at `/son` (own book `sonk`, own key `SON_KEY`, paper-only simulated journal, stats separate). CSK now defaults OFF on every new day row (James's explicit yes). Guardrail %s, partial close and levels added. Details and limits: DECISIONS 2026-11-27, RUNBOOK 2026-11-27. Open items for James: set `SON_KEY` in Render before sharing the link; decide whether he wants CSK switched on each morning (Phase 1 evidence only accrues on days it is on); the 15:59 flat vs the 13:00 early close is still open.
- 2026-11-27 (later): month calendar added to both decks (this deck's own book; manual book for James). Pushed and live.
- 2026-11-27 (later): extended support/resistance levels (prior day/week/month high-low, prior-day Fibonacci, 4-hour blocks, volume POC and value area, open-interest walls, estimated GEX) added to both decks, display only. Pushed and live. Bar-based levels were logged for all 10 tickers after deploy; gamma/OI live behaviour needs a market-hours check. See DECISIONS 2026-11-27.
- 2026-11-27 (later still): level ticks drawn on the horizontal price line with hover/tap tooltip and size by significance (see DECISIONS). Pushed and live (commit b89538a, deploy confirmed live 2026-11-28 03:55 UTC).
- 2026-11-28: third page `/gf` (own book `gfk`, own key `GF_KEY`, on screen in Latin American Spanish). Built and tested locally (37 test files exit 0), checked in a browser against mock data. Pushed and live (cf2746d, deploy dep-dc5fh4mtlv9c739asml0, 2026-11-28 15:52 UTC). Open for James: confirm `GF_KEY` is set in Render and the link loads (see RUNBOOK 2026-11-28). Manual-trading guides in English and Spanish are Claude Docs, private until he shares them.
- 2026-11-28: James set both guest keys and reports both pages work. Trading guide button and guide pages added for the son and gf pages; pushed.
- 2026-11-28: nine annotated pictures added to each guide (made-up numbers); pushed and live (9e8b5e1).
- 2026-11-28: order-flow chart on open trade cards. On for James; son and gf charts built but off (`FLOW_GUESTS`), pending James's call on Alpaca's data terms (see DECISIONS). To check Monday 2026-11-30: the chart with live data.

## 2026-11-29 — Improvement process and open-position price log
James asked for a standing way to improve entry and sell signals. Chosen: improvements are proposed and James approves each one; sell signals while open and entry signals first; Friday-after-close review plus on-demand reviews (docs/IMPROVEMENT_PROCESS.md; Google Calendar reminder). Gap closed with James's yes: `openlog.js` keeps the bid and ask of every open option position once a minute in kv `path:YYYY-MM-DD` (logging only, no new API calls, never read by any rule). No entry, exit, sizing or risk-limit rule changed. First data arrives on the next market day with an open position (check Monday 2026-11-30).

## 2026-11-28 — AUTO trade toggle: stock-history test failed
bt39 Stage 1 FAILED (EXPERIMENT_LOG). Stage 2 (real option prices) not run; it needs a data fetch with a paper-account key typed by James, and cannot rescue the fail. Nothing in server.js or the page. Files are local, not committed or pushed.

## 2026-11-28 — AUTO version 2 built for James's page (paper, simulated)
- On James's explicit request, after version 1 failed `bt39`. This supersedes "nothing in server.js" above. Version 2 is untested.
- Checked offline: all 40 test files passed (new `test/auto_live.test.js`, 20 cases); the page was drawn locally with made-up data (switch, two auto cards, close button, son and gf show nothing). NOT yet seen with live market data.
- Watch on the first live session (Monday 2026-11-30): switch it on; read the auto line for skip reasons (levels not loaded, over $400, stale); confirm entries come from finished minutes, exits fill and no `auto_error` appears; look for Alpaca rate-limit (429) errors.
- Open: Stage 2 option-price test never run; James to confirm the build choices listed in DECISIONS.

## 2026-11-28 — Alpaca time limits: 15 s on every call (James: "push it")
- All 41 test files passed, including new test/alpaca_timeout.test.js (11 cases, real Node fetch against a fake local server). Not run against Alpaca before the push; deploy evidence is in the Supabase notes item.
- Watch the first session for alpaca timed out, alpaca_order_adopted and alpaca_order_unknown.
- Record for the earlier AUTO push (a88bcfe, 67af939): Render deploy dep-dc5j8t0ae00c73et5ol0 reached live 2026-11-28T20:07:39Z.

## 2026-11-30 — Order-flow footnote shortened (James: "push now", market open)
- public/deck.html: removed the first footnote sentence under the order-flow chart (English and Spanish). Text only; no trading rule changed.
- Six deck page tests exited 0 (auto_live, deck_calendar, deck_levels, deck_page, gf_page, order_flow); node --check server.js ok.
- Pre-push open-trade check: every book in rec:2026-11-30 was empty. Manual trades are stored under mank, which the CLAUDE.md checklist does not list; check it too.

## 2026-11-30 — Chart preview before a trade (James: "yes build the preview"). pushed during market hours (James: "push even with open trades")
- Tapping a ticker name on James's page opens the order flow chart above Open trades, with CALL and PUT under it (same two-tap buy function as the signal list). Closes on X or after a successful buy. Display only; no trading rule changed.
- server.js flowOut: James may now ask for any MAN.syms ticker; guests are unchanged (their own open symbols only, and off unless FLOW_GUESTS=1). The 30-a-minute chart request budget is unchanged.
- Checked in a browser against a local mock with made-up prices (desktop and 390 px phone). Not yet checked with live data.

## 2026-11-30 — Manual trades checked every 5 s; breakeven label; open-trade checklist (James: "yes on all three and push even with open trades")
- fastMan() in server.js re-prices James's manual book (mank) and runs its guardrails every 5 s between ticks. Guest, AUTO and strategy books stay on the 20 s tick. Off with MAN_FAST_MS=0. Heartbeat field manFast {n,last,paused}.
- Trade page: "breakeven" now sits under the real breakeven point (clamped inside the card at extreme settings; checked at 1200 and 390 px, English and Spanish, settings 30/100, 5/1000, 90/10, no overlap).
- CLAUDE.md open-position check now lists mank, autok, sonk, gfk.
- Compare with care: manual-trade results from this change onward are checked about four times as often (peaks, trailing stop and stop fills can differ) than before it.

## 2026-11-30 — Open-trade card same width as the chart preview (James: "push"). Pushed during market hours with 1 manual trade open
- `.cards` in public/deck.html is now one column (was auto-fill, 310 px minimum). Measured in the local test copy with made-up data: at a 1320 px window the card went from 410 to 833 px, matching the preview. Several open trades now stack. Applies to the shared page (James, son, gf). No change at 390 px.

## 2026-11-30 — Trade buttons above the order flow (James: "push"). Pushed during market hours with 2 manual trades open
- Open-trade card: the sell-how-many / close block now sits above the order flow (shared page: James, son, gf). Preview: CALL, PUT and the tap-twice line sit above the chart. Order only; no change to what the buttons do. Checked in the local test copy with made-up data at 1320 and 390 px.

## 2026-11-30 — AUTO: daily limits removed (James: "no limit trading"; "yes" to the table)
- Removed in `auto_live.js`: 4 entries a day, stop after 2 losing trades, 2 open at once. Kept: 1 open per ticker, 15-minute wait, 1 contract up to $400, SPY/QQQ combined cap. Entry and exit rules unchanged. The switch still starts OFF each day.
- Why: on 2026-11-30 AUTO's two losses had closed by 9:38 ET, so the 2-loss stop blocked new auto entries for the rest of the session (3 trades, simulated -$40 at the 13:15 ET read).
- Watch on the first session after the push: `auto_error`, Alpaca 429 or timeouts, skipped ticks, duplicate rows, and the skip notes. AUTO sends no broker order, so this does not test broker orders.

## 2026-11-30 — One open trade per option on the manual books (James: "combine those two into one open trade, not two"; "all recommended")
- Shared by James, son and gf. Same contract (stock, call/put, strike, expiry) = one trade at the contract-weighted average price; each buy kept in `lots` (open position and closed row). "Add contracts" on the card buys exactly the held contract (pick a number, then confirm). A normal CALL/PUT buy combines only if it picks that same contract. AUTO and strategy books unchanged.
- Limits: 3 per buy, 9 per combined trade, 3 open trades, and 9 contracts open in total per book (James, "yes to all three"). Add uses the first-buy checks (fresh quote, per-contract premium cap, spread, per-order $ limit, SPY/QQQ cap, stop-for-day, hours).
- Tested offline (`test/combine.test.js`, 45 files pass) and in a local mock page (390 px, English and Spanish). NOT yet tested against live quotes. Watch the first live add.
- The guest guide pages were not changed.

## 2026-11-30 after close: LIVE
AUTO no-daily-limits and combined manual trades (commit aa868dd) are live: Render deploy dep-dc6ud83bc2fs73cqq6eg, status live 21:12:25 UTC; all 11 books had 0 open before the push; today's record intact after restart; Supabase note added. Not yet seen on live quotes: adding to a trade; AUTO without limits (first session 2026-12-01). Moomoo test plan drafted for James's review: docs/moomoo-migration-spec.md (planning only).

## 2026-11-30 (evening) — AUTO limited to SPY/QQQ same-day; expiry shown on James's page
- AUTO new entries: SPY and QQQ, same-day expiry only. Manual picking unchanged.
- James's page shows each stock's nearest expiry before a buy; later dates highlighted. First live check of both: 2026-12-01 session.
- Overnight holding: rules approved (docs/overnight-hold-spec.md), NOT built. Manual trades are still sold at 15:59 ET.
- AUTO entries now all count toward the SPY/QQQ combined cap (shared with James's manual SPY/QQQ trades), so the cap may skip AUTO entries.

## 2026-11-30 (night) — Open-trade tabs on James's page
- Page-only change (public/deck.html), see DECISIONS. New test test/trade_tabs.test.js. Checked on a local practice page with made-up trades at phone and desktop width; first use with real open trades is the 2026-12-01 session.

## 2026-12-01 (night) — Overnight hold built for James's manual book
- James: "1. yes build and push". Rules and what was built: docs/overnight-hold-spec.md. Per-trade "Hold overnight" switch (two taps, off by default, later expiry only). Tests: 49 test files exit 0 (new test/overnight_hold.test.js, 14 cases; four older harnesses got two extra stub names). Watch the first real overnight: `hold_carry` log line, the carried card ("Held from ..."), nothing sold before 9:35 ET except by hand, the expiry-day 15:59 sale.

## 2026-12-01 (evening) — AUTO version 3 (9:45 ET start, break-even at +15%, 5 s exit checks)
- See DECISIONS and STRATEGY_REGISTRY 2026-12-01. Tests: node --check server.js ok; 48 test files exit 0 (auto_live 27 cases, 4 new). Takes effect from the next session.
- Watch on the first session: no AUTO entry before 9:45 ET; `break-even` rows; heartbeat `autoFast.n` rising while an auto trade is open; no 429 or `auto_error`; no duplicate trade rows. Overnight hold is a separate build (docs/overnight-hold-spec.md).

- 2026-12-04 evening: AUTO -$225 today (39 trades since 11-30, -$54 total). bt46 stop-floor replay done (see EXPERIMENT_LOG); forward shadow `autosh2` built, goes live on the after-close push. bt45 scalper count was due to run after the 14:21 ET deploy (read kv bt45). No live rule changed.
## 2026-12-05 - Nasdaq 23/5 overnight (starts Sun 2026-12-06)
Hours gating pinned by test (no book trades 21:00 to 04:00 ET or on weekends). New logging-only `rec.gap` (prior regular close to 09:30 open) from the first trading day after deploy; compare gaps before and after 12-06. Stock-only overnight strategy: ideas only, awaiting James (docs/OVERNIGHT_23H.md). Watch Monday 12-07: first 09:30 bars, `rec.gap`, `extBarsPrior`/`extBarsToday` counts.
## 2026-12-05 - Overnight recorder live
`ovn:YYYY-MM-DD` rows start with Sunday 2026-12-06 21:00 ET (trade date Monday 12-07). Read them Monday: `sum` spreads, `probe` (is sip/boats visible to our key?), `bars` volume, `counts.errs`/`lastErr`. Then decide with James: baseline close-to-open study, shadow book, or neither.
## 2026-12-05 - ORB15 scoreboard card
New display-only ORB15 card on James's trade deck (`S.orb`, `H.orb`). First live view Monday 2026-12-07 (first 5-lot ORB trade watch). If the card looks wrong on Monday, the book itself is unaffected; check `orbOut` in server.js and `orbScore` in public/deck.html.
## 2026-12-05 - ORB15 fast loop and price log built (timing only)
Built and tested locally (`test/orb_fast.test.js` 14/14): `fastOrb` (4 s check of open ORB15 trades, bars reloaded through the tick's own loader) and the `orbq:` price log. See DECISIONS and RISK_POLICY of the same date. Push timing is James's call (Saturday push is safe; otherwise after Monday's close). Watch on the first ORB trade: heartbeat `orbFast.n` rises, the trade row has `via`, `orbq:DAY` has a row.
## 2026-12-05 - Wheel card headline now the account change
Wheel card headline = account balance minus start (was open positions only). The Moomoo paper account has no option fees (James 2026-12-05); an unexplained -$5.62 between our marks and the account's total is shown, not called fees. Snapshot is still hand-written; update `wheelk` after each session.
