# GEX (gamma exposure): how a trader says to use it

Added 2026-11-29 at James's request. Reference only. This is NOT a strategy, a rule, or a test result. Nothing in the server uses it. Any use in trading logic needs James's explicit yes (CLAUDE.md).

## Source
- Video: "Once You Understand GEX, Trading Becomes EASY", Jesse Rogers (Casper Trading), uploaded 2026-11-22, 33:01. https://www.youtube.com/watch?v=-WAWVvlKbiI
- Read from the video's transcript (YouTube caption text, auto-generated, may have small errors). Summarised in my own words.
- Type of source: a trading educator who sells a mentorship and GEX reports (the description links to both). Educational talk, not research. The video itself says results are not guaranteed.

## What the video says (claims, not verified by us)

**Why it matters.** Options market makers sell options to customers and then hedge by trading the underlying (futures in the video; shares or ETFs for SPY). The nearer price gets to a strike where they hold a lot of exposure, the more they must trade on each move. "Gamma" is how fast that hedge has to change. GEX adds the gamma up across all strikes, giving a ladder of price levels with the size of expected hedging at each.

**Two kinds of day.**
1. Positive total gamma: dealers hedge against the move (sell rallies, buy dips). Expect choppy, range-bound trading; breakouts tend to fail. Analogy used: a working thermostat.
2. Negative total gamma: dealers hedge with the move (buy as price rises, sell as it falls). Expect faster trending days; breakout strategies work better. Analogy: a broken thermostat.
3. Mixed or near zero (total and flip disagree): treat as a mixed day; sit out or risk less.

**What he reads each morning.**
- Is total gamma positive or negative?
- Where is price relative to the gamma flip (zero-gamma) level, the price where the total changes sign? Above it, calmer; below it, faster. He treats it as a zone, not a line, because it moves during the day.
- Call wall: strike with the most call gamma, usually above price.
- Put wall: strike with the most put gamma, usually below price.
- The same wall can hold one day and break the next. A wall is "a price to watch"; the gamma regime says whether it is more likely to hold or break. He says walls do not usually mark the high or low of the day.
- Round numbers matter because options only list at round strikes, so gamma piles up there. In positive gamma, price tends to get pulled back toward a big strike ("pinning").
- He uses all-expiry GEX as the main view and watches 0DTE levels too, which change more during the day. He says there is no single right way to compute it.

**How he says he uses it.**
- Sizing: risk more when the gamma regime agrees with the trade (for example a breakout on a negative-gamma day, or a reversal at support on a positive-gamma day). Risk less or skip when it disagrees or price sits near the flip. He notes this is the opposite of the common advice to cut size in negative gamma.
- Entries: negative gamma, enter breakouts quickly when volume jumps at a level. Positive gamma, wait for a visible reversal at the level instead of fading the first touch; stops a bit wider, at the far point of the reversal.
- Management: negative gamma, trail stops aggressively and re-enter if stopped; positive gamma, take profits sooner, do not hold all day.
- Framework: condition (direction and volatility) -> zone (level) -> trigger (execution signal such as order-flow absorption).
- Other tools combined with it: previous-day value area and low-volume nodes, order-flow footprint/heat-map for absorption.

**Numbers he cites (unverified).**
- His own count over 100 NQ sessions: negative-gamma days had about 40% bigger high-to-low range than positive-gamma days. He admits negative gamma tends to appear when the market is already volatile, so this is not a clean cause.
- Two hand-picked example days (one calm in September, one trending in October, over three times the distance). He says they were chosen as clear examples.
- Two studies mentioned in passing, not named precisely: a Journal of Financial Economics paper on 60+ futures markets (day direction tends to carry into the last 30 minutes, strongest in negative gamma), and a study using CBOE market-maker data on ES (after a drop in positive-gamma conditions, buying followed, but mostly faded within 30 minutes to an hour). We have not checked either.

## Caveats for us
- Everything above is the presenter's view. No out-of-sample or forward results are shown, only two worked examples and one profitable trade.
- His GEX comes from a report built on index options (Nasdaq) and shifted to futures prices. Real dealer positioning is not public. Any GEX number, his or ours, rests on assumptions (for example that customers are net long calls and short puts).
- Our server's GEX lines are estimates, shown on the decks for display only (docs/DECISIONS.md 2026-11-27; docs/PROJECT_STATE.md 2026-11-27). docs/auto-trade-spec.md says GEX is not used in the AUTO rules.
- The video trades futures (NQ). Our paper book trades SPY/QQQ shares and options. The mapping is not proven.

## Ideas this suggests (NOT approved, NOT started)
Research questions only. Each would need a pre-written test and James's yes, with development and holdout kept separate and fees and bid/ask included.
1. Does a positive or negative gamma label (or above/below the flip) predict the day's range or whether breakouts hold, on SPY/QQQ, using only data available at the open?
2. Do level touches at the estimated call/put wall behave differently by regime?
3. Does the last-30-minute continuation claim show up in our own days?

Historical gamma cannot be rebuilt faithfully (open interest and dealer positioning by date are not available to us), so a test would need a forward log first.
