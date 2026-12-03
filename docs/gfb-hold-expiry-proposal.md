# GFB follow-up — hold-to-expiry iron butterfly, forward shadow test (PROPOSAL)

Drafted 2026-12-03 after James said "yes to 2, write it up as a proposal". **Status: APPROVED by James 2026-12-03 ("yes to 1, 2 and 3": the shadow test as written, the `server.js` logging build with an after-close push, and the historical exit-time curve). Built as `gfb_shadow.js` (logging only) and `study_gfb_exit.js` (research only); no book, strategy, order or limit is touched. First logged day = the first session after the deploy.** Background: `docs/gfb-gamma-fly-spec.md`, EXPERIMENT_LOG 2026-12-03, kv `bt40`.

## 1. Why this exists (verified from `bt40`)

The Stage 0 reference column (settle at the underlying close, no exit spread) was positive in both dev and lock for the ATM butterflies with wide wings. Average per fly, 1 contract, modeled entry spread h = $0.01:

| Cell | Hold-ref dev / lock | Same cell, exit 15:45 dev / lock | Gap |
|---|---|---|---|
| SPY A W2 | +9.8 / +8.4 | +0.2 / -7.3 | 9.6 / 15.7 |
| SPY A W3 | +17.3 / +14.1 | +3.8 / -5.3 | 13.5 / 19.4 |
| QQQ A W2 | +2.0 / +6.0 | -4.4 / -3.8 | 6.4 / 9.8 |
| QQQ A W3 | +11.2 / +13.2 | -0.6 / -1.9 | 11.8 / 15.1 |

The exit-spread cost is $4 per fly in the model. The rest of the gap is what the market charges to close at 15:45 for the last 15 minutes of risk. B (round-5) cells are mixed and are not proposed.

**Honest limits of that evidence:**
- The reference was one column of 36 cells, looked at after the result. Four cells fit "positive in both periods", so some selection is in it.
- The lock period has been seen once. It cannot be a clean holdout for anything derived from this table. Only data after 2026-12-02 is clean.
- Entry spread is modeled (h = $0.01), not observed. Settlement uses the last IEX bar close, not the official close.
- Not computed: worst day, losing streak, drop-best-5 or bootstrap interval for the hold reference.

## 2. The blocker that decides the design: Alpaca will not let an ATM SPY/QQQ fly ride to the close

Source: Alpaca "Options Expiration & 0 DTE FAQ" (Broker API docs, read 2026-12-03; whether the PAPER account behaves identically is **unconfirmed**).
- Auto-liquidation starts about **3:45 PM ET for broad-based ETFs (SPY, QQQ)**. It closes at-risk options when the account cannot fund exercise or assignment. Best effort.
- At risk means strikes within about **0.5% of the underlying**. A butterfly centered on spot is always inside that band.
- For credit spreads where both legs are within 0.5% of a strike, Alpaca **liquidates the full spread**. It may cancel a working close order and send a market order.
- Exercise and assignment would need buying power for 100 shares per contract; no short stock is allowed.
- Index options (SPXW, XSP) are European and cash-settled and are not in that sellout logic, but Alpaca says index options must be enabled by contacting them. Tradability on this account is unconfirmed. Earlier this session the paper account listed SPXW contracts; that is a listing, not an order test.

**Consequence:** on SPY or QQQ at Alpaca, "hold to the close" would in practice become a market-order exit around 15:45, at a worse price than the modeled 15:45 exit. The positive hold reference therefore is NOT evidence of a tradable strategy at Alpaca. It could only be realized with cash-settled index options, or in a simulated book that settles by formula.

## 3. Proposed test: forward SHADOW book, logging only

Purpose: find out whether the hold-to-expiry payoff exists on new data with OBSERVED prices, without exposing anything to Alpaca's sellout rules. It does not prove it can be traded at Alpaca (section 2 stays open).

**Design (to freeze before the first logged day):**
- Simulated entries only. No orders to any broker, no change to any book, no strategy change. Same pattern as the CDR shadow log.
- Each trading day at 13:30 ET (decision uses data stamped 13:29 or earlier), for SPY and QQQ: iron fly centered on the strike nearest spot (variant A), wings W2 and W3 (SPY $2 and $3; QQQ 0.27% and 0.405% of spot rounded to a whole dollar, same rule as the study, which is about $2 and $3 at QQQ near 666; CORRECTED 2026-12-03, the first draft wrongly said $1 and $2). That is 4 cells.
- Entry at OBSERVED prices: sell the body at the bid, buy the wings at the ask, from the live option quotes the server already fetches. **CAVEAT VERIFIED 2026-12-03 (Alpaca docs, Historical Option Data, Data sources): the free "indicative" options feed is "a free derivative of the original OPRA feed: the quotes are not actual OPRA quotes, they're just indicative derivatives." So these are Alpaca indicative quotes, NOT the real consolidated NBBO. They are better evidence than the modeled h but do not prove real fill costs; real OPRA needs the paid Algo Trader Plus plan (about $99 a month per Alpaca's plan table) and is James's call. Each record stores the feed; a switch to OPRA mid-test is a new counted variant.** Skip and count the day if any leg has no quote, a stale quote (older than 300 s), a crossed or zero quote, or net credit is not between 0 and W. Only data errors (no 13:29 bar yet, request failure, empty snapshot) are retried within 13:30-13:35; a bad quote is a skip on the first tick that gets quotes. Early-close days log as "no spot".
- Two outcomes logged per trade, from the same entry: (H) settled at expiry at the underlying close, intrinsic only, no exit cost; (E) exit at 15:45 at observed bid/ask. Paired, so the gap is measured directly.
- Also log the observed bid/ask of all four legs at entry and at 15:45 for every day. That settles the spread assumption and covers option 3 (forward bid/ask logging) as a by-product.
- Settlement price: the underlying's last trade at or before 16:00 ET; log the source. Check the first week against the official close and report any difference.
- Regime tag per day (trend if |spot at 13:29 / open - 1| >= 0.5%) as in Stage 0. FOMC/CPI dates are not typed from memory; log them only if read from a looked-up calendar.

**Pre-registered judgment (frozen before the first day; James can change the numbers now):**
- No conclusion before **100 logged trading days per cell** (about 5 months; interim reports are descriptive only). 99 is Inconclusive.
- H is Promising only if, per cell: average net per trade is positive; positive after dropping the best 5 days; the 90% bootstrap interval of the average is above zero; positive at the observed spread and at a $0.03 stress half-spread; no single day worse than the one-contract max loss (W minus credit). All reported as dollars per day averaged over ALL trading days, with skips counted.
- Result is also reported for SPY and QQQ separately; one symbol alone is not enough.
- Variants counted from the start: 4 cells x 2 outcomes (H and E) = 8, plus any change made later is a new counted variant.
- Verdict labels: Rejected / Promising / Inconclusive. Nothing here reaches "Proven" without a separate live-path test (section 4).

## 4. What would still be needed before any trade (not proposed now)

1. A tradable route to the close: cash-settled index options (XSP or SPXW) at Alpaca paper, confirmed by an actual paper order test, which needs James's separate yes; or a documented Alpaca setting that lets SPY/QQQ spreads expire. Neither is known.
2. A re-run of the economics on index contracts (bigger multiplier: one SPX 5-point fly risks about $500; an XSP fly about $50 per point of width) against RISK_POLICY.
3. A look at overnight and pin risk after 16:00 for physically settled ETF options (assignment posts about 9 pm ET).

## 5. Optional cheap historical check (needs its own yes, uses seen data)

Re-fetch SPY/QQQ option bars to 15:59 and compute the exit-time curve (15:45, 15:50, 15:55, 15:59). It shows whether the edge appears gradually or only at settlement. It is a descriptive check on already-seen data, adds 3 counted variants, and cannot validate anything. Skippable.

## 6. Build and rollout if approved

- Logging module in `server.js`, display-free, kill switch by env var, default ON only after James's yes. No order path, no sizing, no strategy code touched.
- Tests first: look-ahead (junk quote at 13:30 changes nothing), adverse-side fills on four legs, skip rules, settlement math, restart safety (one record per day), pure-noise and planted-edge synthetic checks as in `test/gfb.test.js`.
- Deploy per CLAUDE.md: after the close, check no book is open, `node --check`, tests, push, confirm Render `status: live`, then the `notes` item and doc updates in the same commit.
- Storage: one compact row per day in the `rec:YYYY-MM-DD` journal (or a dedicated key), no secrets.

## 7. Decisions for James

1. Approve the forward shadow test as written (4 cells, 100-day minimum, pass rule above)? Any number you want changed?
2. Approve the build (`server.js` logging, after-close push)? Separate yes.
3. Run the optional historical exit-time curve (section 5)?
4. Pursue the index-option route check later (a paper order test at Alpaca is outward-facing and needs its own yes)?
