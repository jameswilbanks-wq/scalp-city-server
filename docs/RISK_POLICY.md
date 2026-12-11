# RISK_POLICY.md — Scalp City

Last updated: 2026-11-14.

Approved limits and suspension rules. Strategy mechanics are in STRATEGY_REGISTRY.md; rationale/dates are in DECISIONS.md.

## Account-level, paper (current)

- 1 contract per paper trade (or 1 spread), regular trading hours only, 0DTE expiry.
- Daily trade/loss limits are **currently OFF for paper** (`ENFORCE_LIMITS=0`) so samples can build without being cut short. `ENFORCE_LIMITS=1` restores: max loss $50/day, max 6 trades/day, max 3 losers/day.
- **This must be revisited before any live trading** — restoring these limits (or setting live-appropriate ones) is a standing item on every morning review.

## Account-level, planned for live (NOT YET ACTIVE)

- Max 3 trades and 2 losers a day.
- Max $150 per contract.
- Weekly loss cap $100; total cap $150.
- Max spread cost 10%.
- **Open issue:** a SPY 0DTE contract typically costs ~$115-230 and a $2-wide spread risks up to $200 — these per-contract/per-spread costs already approach or exceed the planned $150 cap, so the cap needs revisiting before live, not just activating as-is.

## Paper testing: bot $ limits removed (James 2026-12-10, until live)

James: "since we are in data gathering mode and testing mode let's remove all the limits each bot has so that no trade is prevented from executing due to some $ limit we have set. we will set the $ limits later when we go live." He chose: max option price caps, combined open-risk caps, total-loss pauses, CDR's per-trade and daily budget; bots only. **Restore (or set live values) before any live trading.**

| Book | Limit removed | Was | Where (restore here) |
|---|---|---|---|
| AUTO v1, v1a, v2 | max option price (pick + skip) | $400 (`auto_rules.K.MAX_PREM`, kept for the studies) | `src/auto_live.js` pick call and the removed `cost > R.K.MAX_PREM` skip |
| AUTO v1 | SPY/QQQ open-risk cap | $500 (`corrCapBlocks`) | `server.js` `const AUTO = AutoLive.create(... corrBlocks` |
| AUTO v1a, v2 | own open-risk cap | $500 each | `server.js` AUTO1A / AUTO2 `corrBlocks` |
| AUTO v3 | max option price | $400 (`K.PREM`) | `src/book_auto.js` `d.pick` |
| 9AM | max option price | $400 (`K.PREM`) | `src/am9.js` `d.pick` |
| Gamma switch | max option price; total-loss pause | $400; pause at -$500 total or losing on average after 100 trades | `src/gamma_switch.js` `d.pick` and the trade-close line (`K.PAUSE_USD`, `K.PAUSE_N` kept) |
| Gamma Fade | max option price; total-loss pause | $400; same pause | `server.js` `gfdLook` pick (`GFD.PREM`) and close line (`GFD.PAUSE_USD`, `GFD.PAUSE_N` kept) |
| ORB15, ORB15-2 | max option price | $250 (`CFG.maxPrem` via a 0 argument) | `server.js` ORB / ORB2 `pickContract(..., Infinity)` |
| Main bot (Sweep) | max option price; open-risk cap | $250 ($600 extended hours, `EXT_MAXPREM`); $500 | `server.js` main tick `pickContract` and its `corrCapBlocks` line |
| CSK | open-risk cap | $500 | `server.js` cskLook |
| Iron condor (CDR) | per-condor risk; daily budget; open-risk cap | $200 (`CDR.tradeMax`); $400 (`CDR.dailyMax`); $500 | `server.js` cdrLook |
| X9, FP (paused/retired) | max option price; open-risk cap | $250; $500 | `server.js` x9Look / fpLook |

Kept: every daily loss stop (AUTO v3 -$100, 9AM -$150, CDR $280 of losses, SPY scalpers -$40, main bot -$50 when `ENFORCE_LIMITS=1`), trade-count limits, every per-trade exit, the real-order day limits (`CSK_REAL_DAYLIMIT`, `CDR_REAL_DAYLIMIT`), the shadow logs' caps, and ORBN's $150 cap (ORBN is paused). Manual book: its $500 SPY/QQQ cap stays but now counts only James's own manual trades (`manCapBlocks`); bots and the CSK reserve no longer count against it. Manual max cost / max premium unchanged. `ORB_CAP` (env, off) still gates ORB15's old cap.

## Correlation-aware exposure cap across books (added 2026-11-14, $500 confirmed by James same day; bots exempt since 2026-12-10, see above)

Each book below caps its own risk, but before 2026-11-14 nothing capped the *combined* open risk when several books are open on the same correlated symbols at once (SPY and QQQ move together). `server.js` now sums estimated max-loss dollars across sweep/ORB/X9/FP (long single-leg premium) + CSK (credit-spread width minus credit) + CDR (its own pre-computed risk) for symbols in `CORR_GROUPS` (default `SPY,QQQ`), and skips any new entry in any book that would push that group's combined open risk over `CORR_CAP_USD`.

- **`CORR_CAP_USD=500`, confirmed by James 2026-11-14.** Set explicitly as a Render env var (along with `CORR_GROUPS=SPY,QQQ`) the same day, rather than left on the code default. Sized against the planned live per-trade cap ($150) and weekly cap ($100) in this file, scaled up to allow a handful of small concurrent paper positions without being toothless.
- `CORR_CAP_USD=0` disables the cap entirely. `CORR_GROUPS` (comma list) controls which symbols are treated as one correlated bucket — currently just SPY,QQQ, since those are the only two symbols multiple books can trade simultaneously today.
- A skipped entry is logged on the Board (reason: "would push {symbol}-group open risk to $X, over the $Y correlation cap"), not silently dropped.
- This is a soft governor on top of each book's own per-book risk rules below, not a replacement for them.
- Observed 2026-11-18: the cap blocked 2 of 7 ORB signals (QQQ Nov 16, SPY Nov 17). A priority rule so ORB is not routinely blocked is an open question (see DECISIONS.md).

## Per-book risk/suspension rules

**Sweep (main):** -50% premium catastrophic stop per trade; flat before close; one position at a time on the main book; cools down after a stop.

**ORB:** stop at opposite side of the opening range; -50% premium stop; flat before 3:30 PM ET; one trade per symbol per day.

**CSK (call spreads):** loss capped at spread width minus credit received (defined-risk by construction) when held to expiry; 3x-credit buy-back stop (cuts a ~-$200 worst day to roughly -$120-150); one spread per symbol per day caps concurrent exposure to 2 spreads total (SPY+QQQ).
- **Not modeled — real risk at a live broker:** assignment of the short leg if finishing between strikes (a $2,000 account cannot carry 100 shares assigned); Robinhood's unconfirmed early-close behavior in the last 30 minutes, which is exactly when this strategy's profit is earned.
- **Sizing note:** reaching $25/day would need 5-6 spreads, i.e. $1,000-1,200 at risk daily on a $2,000 account — too aggressive for that account size. Two spreads (~$8-10/day average) is a size a $2,000 account could survive a bad day on.

**X9:** -30% premium stop per trade; QQQ take-profit at +70% premium; SPY trailing stop (arm +25%, give back 50% of peak); one open position per symbol.

**FP:** -50% premium stop; stop for the day after 3 losses in a row; flat by 11:30 ET regardless of P&L. (Retired 2026-11-18, `FP_ON=0`.)

**CDR (iron condor):** per-trade risk capped at $200 (incl. $20 fee/slippage reserve) via `CDR_TRADE_MAX`; per-trade stop $140 via `CDR_TRADE_STOP`; **daily reserved risk capped at $400** (`CDR_DAILY_MAX` — realized losses not offset by realized profits, plus open risk); **a $280 combined realized daily loss halts the book for the rest of that day** (`CDR_DAILY_STOP`). This is the most actively risk-budgeted book, appropriate given it has never been backtested. As of 2026-11-14 it also carries a shadow-log-only AI advisory layer with no effect on any of these numbers — see STRATEGY_REGISTRY.md.

**Wheel2 CSP:** defined-risk by construction (put credit spread, 1% width). Currently cannot lose real money — `WHEEL2_CSP_ON=0`, dry-run only.

## General operational risk notes (apply everywhere)

- A stop-loss is not a guaranteed loss cap: gaps, illiquidity, rejected orders, partial fills, and assignment/exercise exposure can all exceed the intended stop. A spread's defined payoff does not eliminate these operational risks.
- **Known gap, confirmed 2026-11-14: there is no broker-resident stop for options at Alpaca.** Checked their own docs directly (`options-trading-overview`): single-leg and multi-leg option orders support market/limit only — no bracket, OTO, OCO, stop, or trailing-stop order type exists for options at all. This means sweep's wick/trailing stop (and any other book's stop) is enforced entirely by the Render app; if the app or its connection to Alpaca goes down, an open position has **no floor at the broker** until the app reconnects. Not fixed — see DECISIONS.md 2026-11-14 and the unresolved question there about how to live with this before any live pilot (external watchdog process, tighter outage alerting, or accepting it as a documented risk).
- Highly correlated positions (e.g. SPY and QQQ moving together) should be treated as shared exposure, not independent risk, when sizing multiple books that could all be open at once. **Enforced in code as of 2026-11-14** — see the correlation-aware exposure cap above.
- Default to avoiding expiration/assignment exposure unless a strategy is specifically designed, tested, and approved to carry it (none currently are — all current books are flat before close or defined-risk by expiry).
- Contract multipliers and whole-contract sizing: if one contract's risk exceeds the approved budget for a book, skip the trade rather than round down.

## AI advisory layer (added 2026-11-14) — not a risk control, note on scope

The CDR AI trade-management overlay (see STRATEGY_REGISTRY.md) is shadow-log only: it has zero authority over any limit, stop, or exposure number in this file. It cannot loosen a limit, skip a stop, or approve risk this file doesn't already allow — by design, it can only ever defer to, or silently agree/disagree with, decisions the deterministic rules above already made. Listed here only so this file's own limits aren't mistaken for something the AI participates in enforcing.

## Security (standing, not a trading rule but enforced the same way)

- Never echo pasted Alpaca/Anthropic API keys or secrets in plaintext anywhere in chat.
- Never write them anywhere outside Render secret environment variables (not in code, not in project docs, not in Supabase).

## Not yet decided / needs James's approval before activating

- Restoring daily trade/loss limits for live (`ENFORCE_LIMITS`, or a live-specific set).
- Revised per-contract/per-spread dollar caps given real option costs.
- Whether/when `WHEEL2_CSP_ON` flips to 1.
- Any real-order pilot for CDR (only after it has a backtest and a sample).
- **How to close the no-broker-stop gap for options** before any live pilot (see "General operational risk notes" above).
- Whether/how to extend the AI advisory overlay beyond CDR shadow-logging, once there's enough shadow-decision history to judge it against CDR's own deterministic outcomes.

**2026-11-20 CSK2:** up to two CSK spreads per symbol per day (one per slot), so up to four open at once. The unchanged $500 correlation cap bounds this: with spreads risking about $140 each, a fourth concurrent SPY/QQQ spread is normally blocked and logged as skipped. No limit was changed. Raising the cap needs James's explicit yes.

**2026-11-20 correlation cap raised $500 -> $800 (James: "change the cap to fit our new strategy").** Value chosen by Claude, not specified by James: four concurrent CSK spreads (two slots x SPY/QQQ) risk about $540-$690 (width $200 minus credit $27-$67 each), so $500 would block most slot-2 entries. $800 leaves about $100-$250 of room for one other position. The cap is shared by ALL books on SPY/QQQ (Sweep, ORB, X9, FP, CSK, CDR), so this raises the combined ceiling for every book, not just CSK; ORB signals blocked by the old cap can now enter more often. Set as Render env `CORR_CAP_USD=800` (explicit, restarts the server). To revert: set `CORR_CAP_USD=500`.

## 2026-11-20 — CSK real orders (paper)
Deterministic checks before every real order: switch on, not halted, qty at most CSK_REAL_QTY (max 5), long strike beyond short, same expiry, options buying power at least max loss x qty (fail closed if the account read fails), daily real loss above -$540 (D3). One-lot limit orders only; ladder floor max($0.03, simulated natural - $0.05). Real stop exits step up $0.02 three times then retry every 30 s until 15:55 ET, then flagged `exit_failed` (still no broker-resident stop: gap remains). D2 pre-close exit at 15:40 ET for spreads at/above or within 0.10% of the short strike. Paper account only; no live key exists in this environment.

## 2026-11-23 — CSK real-order fixes (James: "yes to fixes")
(1) A real spread that shares an option contract with a live real spread is blocked, no order sent (Alpaca nets positions per contract and rejected the SPY slot 2 order 422). (2) After 16:02 ET each real spread's P&L is recomputed from Alpaca FILL activities (catches broker auto-liquidation; the old figure assumed expiry); the journal figure is kept as realPnlJournal. (3) Reconciliation ignores expired spreads (Alpaca lists expired legs until its overnight cleanup) but still halts on a missing or extra leg of an open spread. Not changed (needs James's yes): moving the 15:50 ET D2 pre-close earlier than Alpaca's own 15:45 ET auto-liquidation of near/in-the-money shorts. Correction to the 2026-11-23 review: QQQ slot 2 real P&L is -$4 (not about -$1) and the real day about +$126.
2026-11-23 (James: "if you think 15:40 is better than let's do that"): the D2 pre-close check for real CSK spreads moved from 15:50 to 15:40 ET (checked 15:40-15:44), ahead of Alpaca's own 15:45 ET auto-liquidation of near/in-the-money shorts. Rule itself unchanged (underlying at or above short strike x 0.999). Real orders only; simulated book still holds to expiry.

## 2026-11-24 — Manual close (operator control)
Any open server paper position can be closed by hand from the web page (RUNBOOK 2026-11-24). Safeguards: behind the existing key check, POST only, symbol validated, refused when the market is closed, two-tap confirmation in the UI, one close per position (shared tick lock). A manual exit of a CSK spread with real orders on exits the real spread on the same ladder as a stop. Manual trades carry reason `manual` / `manual close`; exclude them when judging a book's rules.

## 2026-11-24 — Real money (scaffold only, not connected)
Paper only remains the rule. The REAL page and `GET /api/real` report readiness only; every other `/api/real` call returns 403; the build has no live broker URL, no real order path, and never puts credentials in a response (`test/real_page.test.js`). Real-money limits (daily loss, size, quantity, kill switch) must be written here and implemented as deterministic code before step 5 of `REAL_TRADING_PLAN.md` starts.

## 2026-11-24 — Correlation cap raised to $1,200 and CSK given priority (James: "yes, raise the cap to 1200. 2. yes give csk priority")
`CORR_CAP_USD=1200` set in Render env at 12:42 ET (the code default is still $500, so the env var must stay set). Reason: on 2026-11-24 two X9 calls ($456) plus the two 11:00 CSK spreads left no room and both 12:30 CSK spreads were skipped at the $800 cap ("would push SPY-group open risk to $903"). Priority (code, `cskReservedUSD` + `prio` argument of `corrCapBlocks`): every book except CSK sees the room still owed to CSK entries not yet made, one spread's worst case ($160 for a $2 spread) per CSK symbol per slot whose window has not ended and whose done-flag is unset; CSK's own check ignores it; the reserve vanishes once a slot is entered, skipped or past its window. Tests: `test/csk_priority.test.js` (5). The cap must still rise with each size step (about $1,450 at step 4) and each change needs James's yes.

## 2026-12-10 — On-demand limit orders (James's book)
Simulated only, no broker order. A limit buy is checked against every limit below when placed (cost at the limit price) and again at the fill (cost at the fill price); working buys count toward 3 open trades and 9 contracts. Buy prices at most 2x the ask. Working buys expire 15:55 ET; guard/trail stops and the 15:59 flat override a working sell. Only a quote updated in the last 30 s fills an order.

## 2026-11-24 — On-demand paper order limits
(2026-12-01, James's book only: an option that expires after today can be held overnight with a per-trade switch, off by default. While held: no automatic or manual sale while the option market is closed, no automatic stop before 9:35 ET, sold at 15:59 ET on its expiry day at the latest. NO protection while the market is closed; a price can open far past the -30% stop. Details: docs/overnight-hold-spec.md.)
Quantity 1 to 3, at most 3 open, premium cap $400 per contract (worst case $1,200 per order, the full premium; no stop by default), entries 9:30 to 16:00 ET (widened 2026-11-27), forced flat 15:59 ET, counted in the SPY/QQQ correlation cap (so it cannot take the room reserved for CSK). Paper only; deterministic code; no language model involved. Any change to these numbers needs James's yes.

## 2026-11-25 — On-demand guardrails (pending push)
With the switch ON (v2, James 2026-11-27, see DECISIONS 2026-11-27): auto-sell at -30% versus price paid; at +100% a 25% trailing stop is armed (sells 25% below the highest bid after that), no sell at +100% itself; OFF: none; 15:59 ET close sell in both. Replaces "no automatic stop by default" in the 2026-11-24 on-demand limits. Paper only, deterministic code. Changing the percentages needs James's yes.

## 2026-11-27 — Son's manual book (`sonk`) and adjustable guardrails
Simulated journal only, no broker order, outside James's correlation cap, same entry limits as the on-demand book (symbols, 1-3 contracts, 3 open, $1,200 per order, 9:30-16:00 ET entries, 15:59 flat). Guardrail percentages are bounded in server code (stop 5-90, gain 10-1000, trail 5-60); defaults 30 / 100 / 25 unchanged. Stops run only while the server process runs (no broker-resident stop). Changing the bounds or limits needs James's yes.

## 2026-11-28 — gf manual book (`gfk`)
Same standing and limits as the son's book above: simulated journal only, no broker order, outside James's correlation cap, same entry limits, same guardrail bounds and defaults, own settings and own stop flag, stops run only while the server process runs.

## 2026-11-28 — Order-flow chart is not part of risk control
- Display only. `tick()`, stops, entries and exits never read it. It shares the Alpaca data key with them, so its requests are capped at 30 a minute and it pauses for 60 s after a 429. That cap limits only the chart's own requests; total request use by the whole server has not been measured.

## 2026-11-28 — AUTO book (`autok`), James's page, paper only
- Limits (changed 2026-11-30, James): 1 contract, premium at most $400, 1 open per ticker, 15-minute wait per ticker. REMOVED: 4 entries a day, 2 open at once, no new entry after 2 losing trades. There is now no daily entry cap and no daily loss stop for AUTO. AUTO is held to the SPY/QQQ combined cap (set to $1,200 in Render on 2026-11-24; the code default is $500; the live value was not re-read. The version 1 spec says $500, which was wrong about the live setting); other books also count its open risk. Worst case if every stop gapped to zero: up to 10 open x $400 = $4,000 of simulated premium at one time (SPY and QQQ are further held to the combined cap), and later trades can add more; the day's total has no cap. Paper only.
- **Changed 2026-11-30 evening (James):** new AUTO entries are SPY and QQQ only, same-day expiry only. So at most 2 AUTO trades are open at once (one per ticker, at most $800 of premium), and every one counts toward the SPY/QQQ combined cap, shared with James's manual SPY/QQQ trades and other books. This replaces the "up to 10 open" worst case above; there is still no daily entry cap or daily loss stop.
- No new entry when the switch is off, `AUTO_ON=0`, the day is stopped (any reason that sets `rec.shut`), the market is closed, or the closing time or price levels are missing. Switch, stop and limits are checked again after the option quote loads.
- +100%: sells when the bid is at least twice the price paid, with the switch on or off. It is a check about every 20 seconds on a quote no older than 180 s, not a resting order: a brief spike can be missed, and the fill is the bid seen at that check, above or below +100%.
- All exits are software. They stop if the server is down or the main Stop on the classic page halts the loop. No broker holds a stop. A position left open because the server was down at the close stays in that day's record and is not managed the next day (same gap as the other books).
- A stale option quote (over 180 s) blocks automatic price exits; the Close button and the end-of-day sell still act, at that last quote, so such a simulated fill is less reliable.
- Early closes: AUTO reads the Alpaca calendar. The server's general market-hours check does not know early closes, a gap the older books still have.

## 2026-11-28 — Alpaca request time limits
- Before: no time limit set in server.js on the main Alpaca calls (Node waits up to 300 s for headers, and between body chunks). tick() does not start again while its last run is waiting, so exit checks could wait too. Found by reading the code; no incident was looked for.
- After: 15 s on all five (ap, apTradeGet, apTrade, wheelTrade, wheel2Trade), covering response and download. These limit ONE request. A tick makes several in a row, so a slow Alpaca can still delay a tick by more than one limit.
- A timed-out order with a client id is looked up once (up to 15 s more). Remaining gap: if the lookup fails or says not found but the order arrives anyway, the sweep entry and a CSK entry treat it as not sent, leaving a paper position nothing tracks. Log event alpaca_order_unknown carries the client id. A sweep exit in that state is retried next tick with a new id.
- Wheel2 orders have no client id, so they are not looked up (WHEEL2_CSP_ON is recorded as off). Network errors other than timeouts behave as before. Quotes read through the Robinhood connection do not use these limits.

## 2026-11-30 — James's manual trades are checked about every 5 s (James approved)
- Applies to mank only. Before: only on the 20 s tick. After: also by a 5 s loop between ticks, same exit rules and same percentages.
- Effect: a stop or trailing stop can trigger on a price the 20 s tick would not have seen, and the best price (peak) can be higher, which moves the trailing stop. Still a software check of an Alpaca indicative quote, not a resting order: a move between checks is missed and the fill is the bid seen at the check.
- The loop skips while the server is busy, when the next tick is nearly due, and for 60 s after a rate-limit error from its own quote request; the 20 s tick continues. One quote request per pass for all open manual trades (up to about 9 more a minute; Alpaca documents 200 a minute on the Basic plan; total server use is not measured).

## 2026-11-30 — Combined manual trades (James, son, gf; paper only)
- Guard percentages use the average price. Adding at a lower price lowers the loss line in dollars, so the earlier contracts can lose more before the stop.
- A trailing stop already on stays on with its high. Not yet on: the high restarts at the add, so an earlier high cannot arm and sell at once.
- 3 per buy, 9 per combined trade, 3 open trades per book. This allows up to 27 contracts open in one book (before: 9). There is no total contract cap across the 3 trades; the per-order $1,200 limit applies to each buy and the SPY/QQQ combined cap to James's book. Worst case with the code defaults ($800 per non-index contract): 3 trades x 9 x $800 = $21,600 open in one book (before: 3 x $1,200 = $3,600). In James's book SPY/QQQ together stay under the $500 cap; other stocks and both guest books have no total dollar cap. SUPERSEDED the same day: James approved a total cap, see the next line.
- **Total cap (James 2026-11-30, "yes to all three"): 9 contracts open per manual book, counted across all its open trades** (all 9 may be in one trade). Same contract ceiling as before. Stock dollars could still reach 9 x $800 = $7,200 per book. AUTO is not in this count.

## 2026-12-01 — Manual buy contract check (James: "4. yes")
Deterministic check before a manual-page buy is journaled: the contract's call/put type, read from the contract code, must match the button; an unreadable code is refused (`contractMismatch`). It does not apply to AUTO or the strategy books.

**2026-12-04 ORB exemption (James: "remove the cap for this one only").** ORB entries (`orbk`) are not blocked by the $800 correlation cap, and each ORB trade is 5 contracts (about $1,000-$1,200 premium per SPY/QQQ signal, both can fire the same day, so up to about $2,000-$2,400 of ORB premium at once; backtest per-contract worst trade -$293, so about -$1,465 per 5-lot). Other books still obey the cap, and still count an open ORB position as 1 contract. Restore with `ORB_CAP=on` and `ORB_QTY=1` (Render env vars restart the server).

## 2026-12-05 - CDR real orders (paper), James: "move this from simulated only to live with paper money"
Real 4-leg iron-condor mleg limit orders on the Alpaca PAPER account only (`apTrade` is hardcoded to the paper endpoint), off unless `CDR_REAL_ON=1`. Deterministic checks before every real order (`src/cdr_orders.js` riskCheck): switch on, not halted, quantity exactly 1 (hard cap in code, no env override), strikes in order long put < short put < short call < long call, confirmed regular 16:00 close day (unknown calendar = no order), options buying power at least max loss, daily real loss above -$280 (`CDR_REAL_DAYLIMIT`), none of the four contracts held by another real-order book (CSK mirror, Sweep). Entry ladder: mid credit stepping to the natural credit in 3 steps, 15 s each, never below simulated natural - $0.05 (about 60 s, then no fill). Exit ladder: simulated natural debit, +$0.02 per step, capped at the wing width. Exits are simulated-book decisions (50% profit target, $140 trade stop, two 5-minute closes outside the range, 14:50 ET time exit, daily halt, manual close). Reconciliation once a minute against Alpaca positions and open `cdr-` orders; two consecutive mismatches halt new real orders for the day. Known gaps, same as every option book: no broker-resident stop (stops exist only while the Render process runs), paper fills are simulated by Alpaca, a CSK entry on a contract CDR already holds is now blocked too (2026-12-05, James: "yes, add the CSK overlap check too"; the CSK mirror reads the live real CDR condors in `cdrreal.list`). Worst case per condor: wing width x 100 minus credit, at most $200 per trade including the $20 reserve (`CDR_TRADE_MAX`).
## 2026-12-05 - ORB15 trades are checked about every 4 s (James approved: "yes, build 1 and 4 for ORB15")
- Applies to the ORB15 book (`orbk`) only; ORBN and every other book stay on the tick. Before: only on the 20 s tick. After: also by a 4 s loop (`ORB_FAST_MS`, floor 2 s, 0 = off) while an ORB15 trade is open. Same exit rules, same percentages, same code (`manageOrb`).
- Effect: the -50% premium stop and the 15:30 flat act on a bid seen within about 4 s instead of up to 20 s. The stock stop, 1.25R target and break-even read completed 1-minute bars and see a new bar seconds after the minute closes instead of up to 20 s. Still a software check of an Alpaca indicative quote, not a resting order: a move between checks is missed and the fill is the bid seen at the check. A stale quote (over 180 s) still blocks automatic exits (unchanged).
- Guards copy fastMan/fastAuto: skips while the server is busy, when the next tick is nearly due, off-hours, other day, and for 60 s after a 429. Known risk, same as the 5 s manual loop: the loop holds the server's busy lock while it waits for Alpaca; a request that hangs up to its 15 s limit makes the tick skip once, then it recovers.
- Request budget (Alpaca documents 200 a minute on the Basic plan; total server use is not measured): while an ORB trade is open about 15 option-quote requests a minute at 4 s, plus 1 bar request per symbol per completed minute (at most one try per 4 s while the bar is late). That is about 17 to 20 a minute for one trade, about 20 to 25 for two, on top of the tick and any other fast loop or scalper polling at the same time. The 60 s rest after a 429 is the safety valve.
- Journal writes: the fast loop saves only when a trade closed or break-even moved, so it does not add a database write per check.
- Logging: kv `orbq:YYYY-MM-DD`, see RUNBOOK. Logging only, kill switch `ORB_FASTLOG=0`.
