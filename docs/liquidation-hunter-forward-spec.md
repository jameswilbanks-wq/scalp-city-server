# Liquidation hunter — forward shadow-test spec — FROZEN 2026-12-06 (approved by James), before any signal was logged

**Status: FROZEN 2026-12-06. James approved all five items of section 10 ("yes approve all five and freeze it"). Every value marked PROPOSED below is now the approved, fixed value for this run; none changes during the run, and a change restarts the count (STUDY_PROCESS Stage 7). Nothing is built yet; the build is a separate step (section 6, each push after the close).** The earlier text "Nothing is built, connected or approved" described the draft. STUDY_PROCESS Stage 7. Follows from section 9 of `liquidation-hunter-study-spec-DRAFT.md` (a faithful backtest is not possible; a forward shadow log is). **SHADOW ONLY: no order is ever placed, no wallet, key, account or login is used.** Only public, unauthenticated read endpoints. Paper orders, if ever wanted, are a separate proposal needing James's yes; real money is a Stage 8 decision and a change to `CLAUDE.md` by James.

James, verbatim, 2026-12-06: "let's build a liquidation hunter trading book based on the math provided in the images"; "Draft the spec now"; "yes run the widened data check"; "yes draft the forward-test spec". Every number marked PROPOSED is Claude's, chosen before any data was logged, for James to approve or change. The formulas marked SOURCE come from the reel's X post (unverified promotional claims; its results are not used).

## 1. Rules, frozen at approval (SOURCE formulas, PROPOSED where marked)
- Liquidation price (isolated, mmr 0.50%): long = entry x (1 - 1/lev + mmr); short = entry x (1 + 1/lev - mmr). For a wallet position the API's own `liquidationPx` is used when present and the formula is logged beside it as a cross-check (a mismatch is counted).
- Cluster (PROPOSED, the source does not define it): the summed notional $ of open positions, in one direction, whose liquidation price falls inside a 0.5% price band; clusters are formed from the positions of the largest wallets the endpoints expose (see section 5). A cluster counts only if >= $5M (PROPOSED).
- Distance % = |mark - cluster price| / mark x 100.
- Pull = cluster $M / (distance % x book depth $M), book depth = resting $ within the distance on the side the price must travel through (PROPOSED; the source gives only the ratio).
- Burn = liquidated $ / cluster $, where liquidated $ = liquidation fills inside the cluster's band since the cascade began. Rate = liquidation $ per minute over the last 1 minute; peak = the highest such value since the cascade began.
- Gate (SOURCE numbers): signal only when burn >= 0.80 AND rate <= 25% of peak. Skip otherwise; "pulled" = a would-be signal withdrawn because the gate failed again before the logged entry time. Never a signal while rate is above 25% of peak ("not one order into a running cascade").
- Fade direction (PROPOSED): against the cascade: after long liquidations flush price down, logged side = LONG; after short liquidations, SHORT.
- Hypothetical entry: next 1-minute boundary at the best ask (long) or best bid (short) read from the live book, never the mid. Hypothetical stop 1.0 x ATR(20, 5-minute) (PROPOSED), target 2R, time exit 60 minutes; the exit is logged from the book bid/ask path at the logged exit time. Taker fee 0.045% each side (PROPOSED; the actual Hyperliquid tier is looked up in Phase 0 and the used value written in the result), funding included for any hold across a funding time.
- Scenario sizing (descriptive only): equity $250 (the source's label, PROPOSED) x 2% x tier; tier 0.5 under burn 0.85, 1.0 at or above, 1.5 at or above on clusters of $20M or more. The verdict uses per-trade R and per fixed $100 notional, not this sizing.
- Coins (PROPOSED): BTC, ETH, SOL, HYPE and four more perps chosen by 24h volume on the freeze date, listed in the first log row; the list does not change during the run.

## 2. What is logged (kv key `liqhunt:YYYY-MM-DD`, one row per signal or skip, no orders)
Time (UTC), coin, mark, cluster price/side/$/band, distance %, book depth $, pull, burn, rate, peak, gate result (fade / skip with reason / pulled), tier and scenario size, entry book bid/ask, then at exit the book bid/ask, exit reason, R gross and net, fee and funding used. Also logged every minute for the 8 coins (separate key, cheap): the cluster board (pull ranking), so skips and quiet days are real data. Data reachability: each poll's latency and failures are logged; a gap over 2 minutes marks the affected signals "data gap" and excludes them from the verdict (counted, shown).
Control (same period, PROPOSED): for every logged 5-minute bar of the same coins, a hypothetical entry on both sides with the same stop, target, time exit and cost, computed from the same minute-book log; mean over both sides.

## 3. Run length and early stop
Minimum 8 weeks (56 calendar days) AND at least 100 fade signals (PROPOSED). There is no per-coin minimum; per-coin results are descriptive only. If 100 signals is not reached in 16 weeks the verdict is INCONCLUSIVE. Early stop (PROPOSED): if data gaps exceed 10% of poll minutes in any 2 weeks, stop and report; a rule stopped early is never called a pass. The rule does not change during the run; any change restarts the count.

## 4. Pass rule (frozen with the spec)
PASSED only if ALL hold, on non-gap signals: (1) mean net R per signal minus the control mean has a 95% day-clustered bootstrap CI above 0 (2,000 resamples, seed fixed at freeze); (2) mean net result per calendar day over ALL days in the run (no-signal days count as zero) above 0 in dollars per fixed $100 notional; (3) the share of net R from the single best coin is below 50% (PROPOSED, to stop one coin carrying the result); (4) data-gap rate below 10%; (5) liquidation-price cross-check mismatches below 5% of positions. NOT PASSED if the run is complete (length and count) and any of 1-5 fails. INCONCLUSIVE otherwise. A PASSED result still only means the shadow rule would have been positive after the stated costs; a book read at one instant can be better than real fills, and size is untested.

## 5. Phase 0 (needs James's yes; no orders, no account)
Confirm that Render (or this computer) can reach `api.hyperliquid.xyz/info` and the chosen history source; measure latency and the documented rate limit; confirm which endpoint exposes enough wallets to build clusters (the info API is per-wallet, so the source of the wallet list, such as a position snapshot feed, is chosen and priced here; any paid provider needs James's yes and goes in Render env vars, never in code, docs or chat); look up the current taker fee and funding rule; write what is found into this spec before freezing. If cluster building cannot be done honestly (too few wallets visible), the result is reported and the study stops.

## 6. Build and deploy (after freeze; each needs James's yes)
Module `src/liqhunt_shadow.js` (name proposed) and test; a lazily started poller like the other shadow logs; one kv key per day; a card on the deck only with James's approval. A code push restarts the server: check open positions first in market hours. The shadow code cannot place orders: it has no broker import, and a test asserts that.

## 7. Not claimed
Hyperliquid positions seen through public endpoints are not the whole market. Crypto perps carry funding, slippage, exchange and liquidation risks that a shadow log hides. A positive result is not a profit. The source's claims (134 fades, +$136,221) are unverified and not evidence. Earlier work here found no short-horizon stock edge; "not passed" is a plausible outcome and would be reported as plainly as a pass.

## 8. Phase 0 result (2026-12-06; James: "start phase 0"; read-only, public endpoints, this computer, no account or key)
Measured from James's computer, NOT from Render (Render reachability is untested).
- **Reachable and fast:** `api.hyperliquid.xyz/info` answered `metaAndAssetCtxs` (235 perps) in 331 ms, `l2Book` (20 levels a side) in 238 ms, `clearinghouseState` in about 210 ms.
- **Wallet list source (free):** `stats-data.hyperliquid.xyz/Mainnet/leaderboard` returned 47,617 wallets with account value (39 MB a fetch, 0.9 s). No key. Fetch about once a day.
- **Rate limit (docs):** 1,200 weight a minute per IP; `clearinghouseState` and `l2Book` weigh 2, so at most about 600 such calls a minute shared across everything.
- **Fee (docs):** base perp tier taker 0.045%, maker 0.015%, matching the PROPOSED 0.045% (a real account's tier would depend on its own volume).
- **Coverage test:** the top 300 wallets by account value (300 calls in 142 s, 0 errors) held 28% of BTC open interest ($654M of $2,370M), 29% of ETH, 32% of HYPE and 35% of SOL. Wallet #1 holds $12.9B (probably a vault or system account; not identified), #300 holds $9M. Some positions had no `liquidationPx` (17 of 55 for BTC), reason not checked.
- **Meaning:** a cluster map built from the biggest wallets is a LOWER BOUND covering roughly a third of open interest, and misses smaller wallets that liquidate first at high leverage. Pull and burn computed from it would be biased low and are not the source's numbers. Larger wallet sets cost more calls (1,000 wallets at weight 2 is 2,000 weight, about 1.7 minutes of the whole budget per refresh); gain in coverage not measured.
- **Unresolved, blocking:** `liquidated $` for the burn formula. The info API gives liquidations per wallet only (the `liquidation` field on fills); a free global real-time liquidation feed was not found in what was read. Options: infer liquidations from position drops of tracked wallets; use a paid provider (needs James's yes); use S3 fills with hours of lag (cannot trade a live gate, fine for scoring afterwards). Not decided.
- **Verdict on Phase 0:** reachability, latency, fee and a free wallet list are confirmed; honest clusters and live burn are NOT yet possible at the source's fidelity. The spec cannot be frozen until James chooses how to handle partial coverage and the liquidation feed.

## 9. Chosen approach and final design (James, 2026-12-06: "yes go with your recommendation", then "yes finish the spec")
Decision recorded: infer liquidations from position drops of tracked wallets on a bigger wallet set; run as a shadow log first; report coverage honestly; no cost, no paid feed, no account. This section SUPERSEDES the burn definition in section 1 ("liquidation fills inside the band"). Everything else in sections 1-7 stands. Values marked PROPOSED are still Claude's and need James's approval before the spec is frozen.

**Coverage measured (one moment, 2026-12-06, public endpoints):** wallets with any position, and share of open interest held by the top N leaderboard wallets by account value:
| Top N wallets | with a position | BTC | ETH | HYPE | SOL | ZEC | XRP |
|---|---|---|---|---|---|---|---|
| 300 | 83 | 27.5% | 28.4% | 31.8% | 35.4% | 28.0% | 36.8% |
| 500 | 120 | 32.3% | 37.3% | 38.6% | 38.4% | 29.1% | 39.3% |
| 1,000 | 258 | 44.8% | 54.1% | 48.6% | 48.8% | 41.1% | 46.5% |
| 2,000 | 566 | 55.0% | 65.1% | 58.8% | 56.1% | 49.7% | 50.9% |
(2,000 calls took 715 s, 0 errors. The last wallet scanned held $1.16M.) Coverage is a lower bound; whale or vault wallets are included and unidentified.

**Tracked set (PROPOSED):** once a day at 00:05 UTC, fetch the leaderboard, take the top 2,000 by account value, read each one's positions (4,000 weight, about 12 minutes spaced), and keep the wallets holding a position in any of the 8 coins as the tracked set (about 570 on the day measured). Tracked wallets are re-read every 60 seconds, ordered by total notional; the poll budget is capped at 800 weight a minute in total (positions, 8 books at weight 2 each, asset contexts), leaving 400 for safety. If the tracked set needs more than the cap, the largest wallets are read every minute and the rest every 5 minutes, and that is logged.

**Inferred liquidation (PROPOSED):** between two reads, a tracked wallet's position in a coin drops by at least 25% of its size, AND the mark price at the second read is within 1.0% of the wallet's last-known `liquidationPx` on the adverse side. Liquidated $ = size drop x mark. Positions with no `liquidationPx` are excluded from clusters (counted and logged by coin). Voluntary closes far from the liquidation price are not counted.

**Validation, free (PROPOSED):** for every inferred event, read that wallet's recent fills (userFills, weight 20); the fill carries a `liquidation` marker. Precision = events confirmed as liquidations / events inferred. Recall is checked on a daily random sample of 20 tracked wallets with no inferred event (any liquidation fill in the day that was not inferred counts as a miss). Both are logged per day.

**Pilot gate (PROPOSED):** the first 14 days of the run are a pilot inside the same run. If by day 14 there are fewer than 20 inferred events, precision is below 80%, or recall on the daily samples is below 50%, the study stops and the result is "burn cannot be tracked credibly from public data"; nothing is called a pass. If it passes, the run continues to the full length with no rule changes.

**Added pass-rule items (PROPOSED):** (6) precision at least 80% over the whole run; (7) average tracked coverage of open interest reported per coin, and signals on a coin whose coverage that day was under 25% are excluded and counted.

**Cluster size note:** the $5M minimum applies to tracked notional only (a lower bound of the real cluster); real clusters are larger. Logged per signal: tracked cluster $, and coverage of that coin's open interest that day.

**Request budget check:** 570 wallets x 2 weight = 1,140 a minute is over the 800 cap, so the tiering above will operate on a day like the one measured. Worst-case daily weight about 800 x 1,440 = 1.15M, inside the 1,200-a-minute limit by design. Render IP reachability is untested; the first build step is a one-hour reachability and rate probe from Render with no signal logic.

## 10. Items James must approve to freeze (nothing is frozen until he says yes)
1. The PROPOSED rule values in section 1: cluster band 0.5% and $5M minimum, fade direction, entry at the best ask/bid, stop 1.0 x ATR(20, 5-minute), target 2R, 60-minute exit, taker fee 0.045% (base tier confirmed), the 8-coin list chosen on the freeze date.
2. Section 3: at least 8 weeks and 100 fade signals, 16-week cap.
3. Section 4 pass rule plus the added items 6 and 7 above.
4. Section 9: the tracked-set rule, the inferred-liquidation test (25% drop, within 1.0% of liquidation price), the validation sampling and the 14-day pilot gate.
5. That the build is shadow-only: no orders, no keys, no wallet, no paid provider.
Freezing means: after "yes", the spec is stamped with the date and its SHA-256, the values above do not change during the run, and the build starts (each push after the close, with tests and a test asserting no order code). A change after that restarts the count.

## 11. Freeze record
Frozen 2026-12-06 on James's words: "yes approve all five and freeze it". The SHA-256 of this file (line endings normalised to LF) is recorded in `DECISIONS.md` beside the freeze entry, not inside this file. The run starts when the shadow poller first logs; its first row records this hash. Shadow only: no orders, keys, wallet, account or paid provider.
