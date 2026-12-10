# Manual book: limit orders you price yourself (simulated) - APPROVED (James 2026-12-10: "yes, build it") and BUILT

James, verbatim, 2026-12-10: "is there a way to make buying and selling more like real where you pick the price you want and see if it gets accepted?", then "a" (option A: our own simulated limit orders, not Alpaca paper orders).
Scope: James's manual book on the deck only (Claude's recommendation; James did not pick another reading). The bots, the son's and gf's books are unchanged.

## 1. Today (verified in server.js)
- Buy (`/api/ondemand` -> `manualEnterB`): picks the contract and fills AT ONCE at the ask. Every order is accepted.
- Close (`/api/closebook`): marks the trade; the 5 s manual loop (`fastMan` -> `manageManB`) sells it at the bid. Partial close sells n contracts at the bid.
- Quotes: Robinhood option quotes, read-only, every 5 s while a trade is open. No broker order exists anywhere in this book.

## 2. The rule (same as Alpaca's paper account, per docs.alpaca.markets/us/docs/paper-trading)
- A BUY at limit L fills when a fresh quote has ask <= L. Fill price = that ask (never worse than L).
- A SELL at limit L fills when a fresh quote has bid >= L. Fill price = that bid (never worse than L).
- Otherwise the order waits ("working") until it fills, James cancels it, or it expires.
- A limit at or through the market (buy L >= ask, sell L <= bid) fills on the next check, exactly as today.

## 3. What James sees and does
- Buy panel: symbol, call/put, contracts as now, plus a price box. On open it shows the contract the server would pick with its bid / mid / ask; the box starts at the mid; a "Market" choice keeps today's instant fill.
- Each open trade's Close button gets the same choice: "Market" (today) or a price.
- A "Working orders" list under the open trades: contract, buy/sell, limit, current bid/ask, how long it has waited, Cancel.
- When an order fills it becomes a normal open trade (or a closed trade row) and the list says "filled at $x after N s". Cancelled and expired orders show for the rest of the day.

## 4. Rules fixed in advance
1. Contract: chosen when the order is placed (same picker as today) and kept; the order never switches strikes.
2. All of today's checks run when the order is placed AND again at the fill: market hours, the book's stop flag, max 3 open trades, 9 contracts, $1,200 per order (priced at the limit when placed, at the fill price when filled), premium cap, correlation cap. A working buy counts toward the open-trade and contract limits so two orders cannot overfill. If a check fails at the fill, the order is cancelled with the reason.
3. Quote freshness: only a quote updated in the last 30 s can fill an order (today's loop already skips quotes older than 180 s for stops).
4. Expiry: buy orders expire at 15:55 ET (market entries still run to 16:00); sell orders are cancelled at 15:59 ET when the trade is flattened as today. All orders are day orders; nothing carries overnight.
5. Guardrails keep working: if the guard stop, trail stop or 15:59 flat fires while a sell order is working, the guard sells at the bid and the order is cancelled ("replaced by guard stop").
6. One working sell per open trade; a partial sell (n of the contracts) is allowed, the rest stays open.
7. Prices are whole cents, from $0.01. A buy price may be at most 2x the current ask (typo guard); a sell price at most $1000 (a high sell price simply waits).
8. Journal: buy orders live in `r.mank.orders` (status w working, f filled + fillPx, c cancelled + why, x expired); a working sell is `p.lim = {px, n, t}` on the open trade. A limit-sell trade row has reason `limit sell` and `limit`, `orderT`, `waitS`; a guard or trail stop that replaced a working sell adds `limCancelled`. Signal list: `limit placed` when placed, `entered` (with the limit and wait) only at the real fill.

## 5. Known limits (stated, not fixed)
- No queue position, no partial fills, no size check: like Alpaca's paper account. A real limit resting between bid and ask often fills when a market maker steps in; here it fills only if the quote reaches it, so mid-price orders will fill LESS often than in real life.
- The 5 s check can miss a quote that touches the limit between checks (also pessimistic).
- Robinhood quotes are the price source; a stale or missing quote never fills an order.

## 6. Not changed
Bots and strategy books, the son's and gf's books, guardrail settings, the 15:59 flat, contract picking, sizing limits. Paper only, no broker order.

## 7. Tests (before any push)
Fill rules (buy and sell, at, through and away from the market, stale quote), every check re-run at the fill, working orders counted toward limits, expiry times, guard stop replacing a working sell, partial sell, cancel, the deck rendering of working orders with escaped text, and that no broker order function is called.

## 8. As built (2026-12-10)
- Code: `src/manlimit.js` (fill rules), `server.js` `manualEnterB` opt {quote | limit+inst | fill}, `manageManB` (fills, expiry), `manLimitSell`, `manCancel`, routes `/api/ondemand?...&quote=1|&limit=&inst=`, `/api/manlimit`, `/api/mancancel` (James's key only). `fastMan` also runs while a buy is working.
- Deck: "Price: market" (default, today's instant buy) / "Price: your pick" toggle under Contracts; in pick mode the double tap shows the contract with bid/mid/ask and a price box (starts at the mid). Each open trade card: "Sell at a price". "Your orders" list under the open trades with Cancel.
- Not built (not in this spec): a price on Add contracts (refused, it buys at the ask) and on Close all. The correlation cap is checked at placement for the order itself and again at the fill; working buys do not count toward the cap of other orders until they fill.
- If the server restarts, working orders survive in today's journal row (saved with it); a restart after the session simply expires them.
- Tests: `test/man_limit.test.js` (10). Rendered check with a stubbed payload in a headless browser on 2026-12-10, no live order yet: first real check is James's first order.
