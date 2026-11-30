# Moomoo paper trading: test plan (DRAFT for James's review, 2026-11-30)

**Status: planning only. Nothing here is built or approved to build. Real money is a separate, later decision.**

## What James decided (2026-11-30)
- OpenD (Moomoo's connection program) runs on James's computer.
- Start with only James's manual trades. The current simulation keeps running beside Moomoo paper.
- Guest books, AUTO and the strategy books do not change.

## How it connects
Our server is on Render. OpenD is on James's computer. Render never connects in to the computer, and OpenD is never exposed to the internet.

A small **bridge** program on the computer talks to OpenD locally (127.0.0.1) and calls our server outward over HTTPS:
1. asks the server for waiting mirror requests,
2. sends the matching order to Moomoo **paper**,
3. reports what happened back to the server, which saves it beside the simulated trade.

The bridge gets its own key that can only read that queue and post results. It does not get the database key or the page key. James puts the key in Render and on the computer himself. No password, unlock code or account number is stored in code, logs or the database.

## Safety rules (all enforced in code, all tested before Phase B)
The time limits and retry count below (15 seconds, 20 seconds, 3 retries) are **proposed** values for James to approve or change.

1. **Paper only.** Every trade call is fixed to Moomoo's paper environment. The code has no real-account option and never calls unlock_trade. It refuses to start if the selected account is not a paper account. Trading stays locked in OpenD.
2. **Orders come only from our server's trade events:** James's tap, or an existing exit rule on one of those trades. No language model decides an order.
3. **No late buys.** A buy request older than 15 seconds (proposed) is dropped and recorded as missed.
4. **Sells only reduce.** A sell is never larger than what Moomoo paper actually holds of that contract.
5. **No duplicates.** Each request has an ID, written into the order's remark. Before sending, the bridge checks Moomoo's order list for it. If a send result is unknown, it looks up the order before any retry.
6. **Size limits are checked again** in the bridge: 3 per buy, 9 per contract, 9 open in total.
7. **Rate limit:** stay under 15 order requests per 30 seconds, at least 0.02 seconds apart (Moomoo's documented limit).
8. **Off switch:** one setting stops all mirroring. The simulation is unaffected.
9. **A Moomoo problem never blocks or delays the simulation.**

## What happens when something breaks
| Problem | Behaviour |
|---|---|
| Computer asleep, OpenD logged out or bridge stopped | Simulation carries on. Buys are marked missed. The page shows "Moomoo link down". |
| Link returns and Moomoo still holds a contract the simulation sold | Send one reduce-only sell, mark it late, and keep it out of price comparisons. If the market is closed, flag it for James. |
| Buy order not filled in 20 seconds (proposed) | Cancel it and record "not filled". A partial fill is recorded at the filled amount. |
| Sell order not filled in 20 seconds (proposed) | Cancel, re-price at the current bid, retry up to 3 times (proposed), then alert James. |
| Moomoo and our records disagree | Stop new mirrored buys until James has seen the difference. Sells stay allowed. |

**Important:** all stops stay in our server's code. Moomoo's paper rules list only market and limit orders, no stop orders. While the link is down, a Moomoo paper position has no protection.

## Phases
Pass marks below are proposals; James can change them. A phase starts only after James says yes to it.

### Phase 0: answer the unknowns (no orders)
- Which Moomoo software kit to use for the bridge (Python or JavaScript). Confirm against current docs.
- Does OpenD stay logged in after a computer restart, sleep, or a few days?
- Can paper trading buy same-day (0DTE) options for all 10 symbols, and what happens to one held at expiry?
- How are paper order status, partial fills and fees returned?
- Can an order carry our request ID in its remark, and can we search for it? (Safety rule 5 assumes so; not yet checked. If not, rule 5 needs another design before Phase B.)
- **Pass:** each item answered with a doc link or a read-only test. Anything only an order can answer moves to the first Phase B check.

### Phase A: watch prices only (no orders)
- The bridge records Moomoo bid and ask for contracts open in James's manual book, beside the prices our server used.
- **Length:** 5 trading days with the computer on for the full session.
- **Pass:** Moomoo prices present for at least 99% of checks while the link is up; every link outage logged with its length; no matching mistake between our contract and Moomoo's; price differences and delay reported, including bad cases, not only averages.

### Phase B: copy manual trades into Moomoo paper
- First check: one 1-contract buy and sell while James watches both screens.
- Buys use a limit at the current ask; sells use a limit at the current bid.
- **Pass (at least 5 trading days and 20 mirrored orders):** zero duplicates; zero orders without a matching server event; every simulated buy and sell has a recorded Moomoo outcome; positions match at the end of every day; these drills pass: bridge stopped during an open trade, OpenD logged out, computer restarted, add contracts, partial sell, end-of-day sell.

### Phase C: compare
- **Length:** at least 20 trading days.
- **Report, kept separate:** simulation results and Moomoo paper results; fill rate; missed and late orders; fill price difference per trade; fees; averages over all trading days, including days with no trades.
- Paper fills do not show what real fills would be. Moomoo's rules page describes simulated matching.
- Strategy books are added one at a time, each with James's yes. Two-leg spread orders (CSK and wheel2) will not work as built: paper multi-leg is limited to covered calls and covered puts.

### Phase D: real money
Not part of this plan. It needs its own written decision. Before that: confirm whether Moomoo real accounts support a stop for options held at the broker; confirm James's account type and the margin and day-trading rules that apply to it at that time; a separate review of the code and limits.

## Known facts (looked up 2026-11-30)
- Paper rules: https://www.moomoo.com/us/support/topic3_966 (market and limit orders; multi-leg only covered calls and covered puts, limit only; simulated fees of $0.65 a contract when premium is over $0.1, minimum $1.99 an order). Re-check before building.
- Moomoo's API docs say US option paper trading is supported, OpenD runs on Windows, and paper orders need no unlock.
- Read-only tests from James's computer worked: option trades and a stock order book. The SPY and QQQ stock trade feed carried only about half of the day's share volume (cause unknown), so it is not used for volume signals.
- Not yet checked: everything in Phase 0.

## Needs from James before building
1. Approve or change this plan and its pass marks.
2. Can the computer stay on, awake and online 8:30 AM to 3:00 PM Central on test days?
3. If the link is down, buys still go into the simulation and are marked missed on Moomoo. **Recommended: yes.**
4. Approve adding this rule to `CLAUDE.md` (not added yet):
   > Moomoo: paper (SIMULATE) only. Never call unlock_trade, never select a real account, never expose OpenD beyond 127.0.0.1, and never store Moomoo passwords or full account numbers.
