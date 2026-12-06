# Liquidation hunter study — DRAFT spec for James's review, 2026-12-06 (NOT frozen)

**Status: DRAFT. Nothing is built, connected or approved. Not frozen: James must approve it, and the data check in section 2 must pass first.** Paper/shadow only. No Hyperliquid wallet, key or order, ever, under the current `CLAUDE.md` rules.

James, verbatim, 2026-12-06: "let's build a liquidation hunter trading book based on the math provided in the images". Then, to Claude's question on the first step: "Draft the spec now". The images are a reel screenshot of an X post (author's desk "FABLE 5.2 // HYPERLIQUID DESK"). Everything below marked SOURCE comes from those images; everything marked PROPOSED is Claude's value, chosen before any data was read, for James to approve or change. The source's results (134 fades, 63 skips, 16 pulled; a wallet of +$136,221) are an unverified promotional claim and are not used.

## 1. The rules as the source shows them (SOURCE; each worked example was recomputed and matches)
- Liquidation price, isolated margin, maintenance margin rate (mmr) 0.50%: long = entry x (1 - 1/lev + mmr); short = entry x (1 + 1/lev - mmr). Example: 20x long at 241.24 gives 230.38.
- Pull = cluster $M / (distance % x book depth $M). Example SOL: 41.7 / (3.44 x 6.02) = 2.01.
- Burn = liquidated $ / cluster $. Enter only at burn >= 0.80 and liquidation rate <= 25% of its peak (the "cascade meter": liquidations per minute versus the peak). Example: 36.9 / 41.7 = 0.88, rate 25%.
- Size = equity x 2% x tier. Tier 0.5 under burn 0.85, 1.0 at or above, 1.5 at or above on clusters of $20M or more. Example: $2,094.82 x 2% x 1.5 = $62.84.
- Outcomes per signal: fade (entered), skip (rules not met), pulled (order withdrawn). "Not one order into a running cascade."
- Cluster board: 8 coins ranked by pull. Decision trace: map, pull, burn, gate, size, order.

## 2. Not in the images, and not known (must be settled before freezing)
- How a "cluster" is built (which positions, which price band) and how "distance %" is measured (mark to cluster price?).
- The entry trigger beyond "burn >= 0.80 and rate <= 25% of peak", the fade direction (assumed: trade AGAINST the liquidation move, i.e. buy after a long-liquidation flush), the stop, target and time exit, and what "gate" and "pulled" mean exactly.
- **Data.** Whether Hyperliquid's public API gives per-position liquidation history, position or leverage distribution by price, and order-book depth history deep enough to reconstruct clusters and burn in the past. Unchecked. If history does not exist, there is no backtest and the study becomes a forward shadow log only (STUDY_PROCESS Stage 7).
- Whether Hyperliquid is reachable and permitted from where the server runs, and what it costs (fees, funding, slippage). Unchecked.
- Our systems hold no crypto-perp data today (Alpaca paper, US options, SPY).

## 3. Question (one primary comparison, PROPOSED)
After a liquidation cascade has burned at least 80% of a cluster while the liquidation rate has fallen to 25% or less of its peak, does a fade entry (against the cascade) beat an ordinary entry in the same direction at a matched ordinary time, with the same stop, target and time exit, by enough that mean net result per trade is positive after stated costs?

## 4. Design (PROPOSED; every number is Claude's, not the source's)
- Coins: the 8 on the source's board is unknown; use the 8 most liquid perps by 24h volume at the start of the period, fixed in advance and listed in the result.
- Dev/holdout: dev = earlier two thirds of available history, holdout = latest third, never pooled for a decision. If history is shorter than 12 months, INCONCLUSIVE by design and the forward shadow log is the main evidence.
- Isolated margin, mmr 0.50%, leverage ladder for the cluster map taken from the source's 20x example plus 5x, 10x, 25x, 50x (PROPOSED; the source shows a "leverage stack" without values).
- Entry at the next price after the signal at the best ask (long) or bid (short), never the mid. Stop 1.0 x ATR(20, 5-minute) from entry (PROPOSED), target 2R, time exit 60 minutes. Cost: taker fee and spread stated in the result with the break-even cost printed. Funding is included for any hold past a funding time.
- Size does not matter for the verdict: results are per trade in R and per day per fixed $100 notional. The source's equity x 2% x tier sizing is reported separately as a descriptive scenario.
- Control: every eligible 5-minute bar in the same coins and period, both sides, same stop/target/time exit.

## 5. Pass rule (PROPOSED, same shape as bt50/bt51)
SUPPORTED only if: (1) dev, 95% CI (day-clustered bootstrap, 2,000 resamples, seed fixed at freeze) of fade minus control is above 0; (2) holdout, same sign with a point estimate at least half the dev estimate; (3) mean net result per calendar day over ALL days (no-signal days count as zero) above 0 in dev AND holdout. Minimum 100 signals per period or INCONCLUSIVE. The 6 numbers in section 1 (0.80, 25%, 0.85, 20M, 2%, tier weights) are NOT tuned; a sensitivity grid is descriptive only. Any variant is a new numbered study.

## 6. Forward test (STUDY_PROCESS Stage 7) and live
A SUPPORTED backtest, or no usable history, leads to a shadow book that logs each signal with the real book at signal and exit, no orders, at least 8 weeks and 100 signals, pass rule written first. Paper orders only if James approves. Trading real money anywhere (Hyperliquid or other) is a separate Stage 8 decision and a change to the paper-only rules in `CLAUDE.md`, made by James in writing; nothing here asks for it.

## 7. Next step (needs James's yes)
A read-only data check: look up what Hyperliquid's public info API and any third-party liquidation feed offer, how far back, and at what cost, and report. No wallet, no key, no orders. The spec is frozen only after that and after James approves the open items in section 2.

## 8. Not claimed
Results would describe the past or a paper forward test, not a profit. The source's numbers are unverified and unexplained. Crypto perps carry funding, slippage, exchange and liquidation risks that paper results hide. Earlier work here found no edge in short-horizon stock rules; "not supported" is a plausible outcome and would be reported as plainly as a pass.

## 9. Data check result (read-only, 2026-12-06; James: "yes run the widened data check")
Sources: public docs and provider pages only. No account, wallet, key, order or paid download. Everything below is as those pages state it; none was tested with real downloads.
- **Hyperliquid (positions are public on-chain).** Official info API gives, per wallet address, perp positions with `liquidationPx`, margin and leverage (`clearinghouseState`); per-market funding, open interest and mark price; live book. Official S3 history (`hyperliquid-archive`, `hl-mainnet-node-data`, requester pays) holds hourly L2 books (uploaded about monthly, own perps only) and fills by block. A third party (hydromancer.xyz) lists: liquidation fills from 2025-07-28 (about 1 MB a day), global perp position snapshots at 00:00 UTC daily from 2025-07-29 (about 29 MB a day). Another (dwellir.com) lists fills by block from 2025-07-27, raw order-book diffs from 2026-01-22, book snapshots from 2026-04-14. Bitquery lists liquidations and open positions with about 30 days of history.
- **Meaning for the study (inference, not tested):** real position-level clusters exist only as daily snapshots plus a replay of fills and book diffs. A 5-minute cluster/pull/burn series for the source's rule needs that replay. Usable history is about 5 months of liquidations and 8 months of book diffs, below the 12 months the draft requires for a decision, and at most the roughly last 8 months for full book depth. So a historical backtest would be weak at best: INCONCLUSIVE by the spec's own rule is the likely verdict.
- **Binance / OKX / Bybit.** Liquidation feeds exist but are lossy: Binance's all-market stream pushes only the largest liquidation per symbol per 1,000 ms, and one post found OKX's public feed showed about 40% of liquidations over a 36-minute window (a community post, unverified). No position-level data, so "cluster" would be an estimate from leverage assumptions, not the source's live positions.
- **Moomoo crypto.** API has live crypto trading endpoints; no crypto paper endpoints found; spot only (news pages: 52 coins in Texas, 0.49% fee). No signal data. Not usable here: an API order would be real money.
- **Alpaca crypto.** Spot, paper supported, 24/7, 35+ assets, level-2 book streaming. Spot only: no liquidation data. Candidate for paper execution of fades only. History of the book and spread for a backtest: not checked.
- **Costs and access:** S3 is requester-pays (small AWS bill; a provider quotes 15.5 GB against 100 GB free a month); provider tiers and prices not checked. Not checked: legal or access limits from the US for the data.
- **Conclusion:** a faithful backtest of the source's rule is NOT possible from public history of this depth. A forward shadow log IS possible: poll Hyperliquid public endpoints (positions of the largest wallets or a snapshot feed, book, funding, OI), compute cluster, pull and burn live, log each would-be fade with the real book, no orders. That is Stage 7 evidence and is the path I would propose.
