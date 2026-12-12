# CSK real-cost check (2026-12-12), read-only

James, verbatim: "By book csk let's check the 'real cost check'" (item 4 of docs/csk-down-days-plan-2026-12-11.md). Nothing live changed.

## Why it matters
The backtest (bt43, bt73) earns about +$5 a day per slot at $0.01 per leg per fill and turns negative at $0.03 per leg. So the real cost per fill decides whether the book has an edge.

## 1. Fill cost in the paper journal (verified: 58 closed CSK trades, 2026-11-11 to 2026-12-11, kv rec rows, fields creditMid/creditNat/pnlMid/pnl)
The journal prices every fill on the natural side (sell at the bid, buy back at the ask) from the logged quotes, and also keeps the mid, so the gap is measured, not assumed.
- Entry: the natural credit is lower than the mid by $2.38 a spread on average (48 trades that were not stopped) and $2.00 (10 stopped trades). Two legs, so about $0.010 to $0.012 per leg. That matches the backtest's $0.01 per leg.
- Non-stop trades (expired worthless or closed by hand): total cost against the mid $2.90 a spread on average, worst $13.00.
- Stopped trades (3x credit): total cost against the mid $8.40 a spread on average, worst $34.50. Subtracting the $2.00 entry leaves about $6.40 on the exit, roughly $0.03 per leg: three times the backtest's $0.01. The exit happens in a fast move, when the market is wide.
- By symbol and slot (entry cost per spread): QQQ $2.25 / $2.42 (slots 1 / 2), SPY $2.04 / $1.70. QQQ is a little wider. The worst single entry cost was $5.00 (one slot-1 trade for each symbol), $6.50 on an early QQQ trade.

## 2. Rough effect on the average
Assumption: 10 of 58 trades were stopped (17%). The backtest charged about $4 on a stopped trade ($0.01 x 2 legs x 2 fills) and the journal shows $8.40, so a stopped trade costs about $4.40 more than the backtest assumed. With four spreads a day that is about 0.17 x 4 x $4.40 = about $3 a day of extra cost. bt73's S0 (both slots) averaged $12.10 a day at $0.01 per leg, so the rough adjusted figure is about $9 a day. This is a back-of-envelope estimate, not a re-run: the stop rate in the journal comes from 12 days, and the backtest fills stops at the triggering bar value (optimistic) while the journal fills them at the next quote.

## 3. Moomoo fees (source: Moomoo Financial Inc. fee schedule for U.S. residents, https://www.moomoo.com/us/support/topic4_66, read 2026-12-12; the page has no date and the account's own schedule must be checked)
- Stock and ETF options: commission $0, contract fee $0, platform fee $0.
- Regulatory: Options Regulatory Fee $0.0122 a contract, OCC fee $0.025 a contract: $0.0372 a contract.
- A spread is two contracts at entry and two more if it is closed by a stop (expiry worthless costs nothing to close): about $0.07 at entry and $0.15 for a stopped trade, so under $0.50 a day for four spreads. Fees are small next to the fill cost.
- Not checked: the SEC fee on option sales, any exercise or assignment fee (0DTE call spreads that finish in the money would be assigned or settled), and margin interest. Moomoo's US margin rule for a vertical spread (long leg's market value plus the strike width, credit not netted) is in the earlier account-size answer.

## 4. What this does not tell us
- Paper fills are not real fills: they assume the natural price is always available at the moment of the signal, with no queue and no partial fills. A real limit order at the mid might fill better but could miss; a marketable order fills at the natural price.
- The sample is 58 trades and 10 stops. It is enough to see the entry cost is steady; the stop cost is the uncertain part, and it moves the answer most.
- No real order was placed anywhere (Moomoo stays paper only).

## 5. Read
Entries cost what the backtest assumed. Stop exits cost about three times as much per leg, which pulls the rough all-days average from about $12 a day to about $9 for both slots, still positive but thin, and still exposed to the $0.03-per-leg stress being closer to the truth for stopped trades. What would settle it: log the bid/ask at the stop decision and at the actual exit for each stopped trade over more weeks (the journal already has closeMid/closeNat; 10 stops is too few), and later compare to real Moomoo fills once James approves a phase that allows them.
