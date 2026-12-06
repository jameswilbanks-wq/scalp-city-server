# Moomoo cloud trading plan — APPROVED 2026-12-06 (James); Phase 0 allowed, later phases need his yes

**Status: APPROVED by James 2026-12-06 ("approve the plan, allow phase 0 and yes to all other decisions"). Only Phase 0 (no orders, read-only token) is allowed; each later phase needs its own yes.** All five decisions in section 8 were answered yes: Phase 0, refresh token as a Render env var for paper only, the monthly re-approval, and the Moomoo cloud rule now in `CLAUDE.md` (added beside the older OpenD rule, which stays). Paper only still holds; real money is Phase D and a separate written decision. This plan extends `moomoo-migration-spec.md` (its "Option 1") and follows `STUDY_PROCESS.md` Stage 7 and 8. It does not change `REAL_TRADING_PLAN.md`, which still names Alpaca live (decided 2026-11-24); moving real money to Moomoo needs James's written decision there.

James, verbatim, 2026-12-06: "yes draft the plan for review", after: "i think so far we have been testing out the basic concepts. making sure our executions are as quick as possible and as true to live money as possible. i think we are close to going live using moomoo but we need to use their 'cloud' so the live trading isn't dependent on my computer being online or not."

## 1. The goal in one sentence
Our Render server places and manages Moomoo orders itself, calling Moomoo's web service (`webapi.moomoo.com`), so nothing depends on James's computer. No OpenD, no bridge program, no home machine.

## 2. What Moomoo's docs say (read 2026-12-06; links are on open.moomoo.com/api)
- Two ways to sign in (`overview/getting-started`). **OAuth 2.1 + PKCE** (recommended): James approves once in a browser; the server then refreshes its own access by itself. **API key** (compatible): signed requests for server jobs.
- Access token lasts 2 hours. **Refresh token lasts 14 days by default, 3 hours to 30 days when the OAuth client is created, and is NOT replaced when used.** So James must approve again in a browser at least every 30 days. "No daily login" is true; "never again" is not.
- Scopes: `quote:read`, `quote:write`, `trade:read` (assets, positions, orders), `trade:write` (place, modify, cancel, order confirm). The sample token shows account-level entries (`accid:<id>`), so access may be granted per account. Not confirmed.
- Paper trading has its own endpoints: `GET /api/v1.0/sim-trade/accounts`, `POST /api/v1.0/sim-trade/{acc_id}/orders` (`sim-trade/input-order`). US stocks, ETFs and options share the paper US margin account (`market_id` 100). Limit (1) and market (3) orders only. Remark `text` up to 100 bytes. **Order placement is not idempotent**: check today's orders before any retry. No stop-order type, so every stop stays in our server's code.
- **The paper order endpoint requires `trade:write`, the same scope that allows real orders.** That is the central safety problem (section 4).
- Rate limit: about 100 requests a minute per IP for each of quote, trading and paper trading (`moomoo-migration-spec.md`, not re-read today). Render's outbound IP may be shared; unchecked.

## 3. Design
- **Server module** `src/moomoo_paper.js` (name proposed): the only code that talks to Moomoo. Orders come only from our server's own trade events (James's tap, or an existing exit rule). No language model decides an order. Order validation and risk limits stay deterministic.
- **Code-level fence:** the client may call only an allowlist: `GET/POST /api/v1.0/sim-trade/...` and quote reads. Any other path, including every real-account trading path, is refused in code and covered by a test. Built to fail closed, like `moomoo_paper_guard.py` for OpenD.
- **Token handling:** the refresh token is never replaced, so it can live as one Render environment variable (James sets it himself; I never see or echo it) and the 2-hour access token stays in memory and is refetched at boot. This fits our "secrets only in Render env vars" rule; Moomoo's own advice is an encrypted store instead. James decides (section 8). Never in code, docs, logs, Supabase or chat.
- **Duplicates:** every order carries our request id in `text`. Before sending, and before any retry after a timeout or unknown result, look up today's orders for that id.
- **Mirror first:** as in `moomoo-migration-spec.md`, the simulation keeps running; Moomoo paper receives the same orders. A Moomoo problem never blocks or delays the simulation.
- **Measure execution:** log request-to-acknowledgement time and the quoted bid/ask at order time, so "as quick and as true to live as possible" becomes numbers, not a feeling.

## 4. The paper-only problem and how to handle it
Because the paper endpoint needs `trade:write`, a token that can place paper orders may also be able to place real ones, unless Moomoo lets James grant it for chosen accounts only. Layers, strongest first:
1. **Find out before granting anything:** James approves a first token with `trade:read` only (and quotes), no `trade:write`. Looking at the consent page and the token's returned `scope` answers whether accounts can be chosen and whether the paper account appears. No orders, no write access.
2. **Grant write only if it can be limited to the paper account.** If the consent page cannot leave out the real accounts, stop here and James decides with that risk stated (a stolen token or a code mistake could reach the real account; code checks would be the only barrier).
3. **Startup self-check:** the server compares the token's `scope` account ids with the paper account list and refuses to start trading if any account id is not a paper account.
4. **Code fence** from section 3, with tests.
5. **Separate credentials later:** any real-money token is a different OAuth client and a different approval, never the paper token.

## 5. The 30-day approval and what happens if it lapses
- Calendar reminder at day 25 (James's calendar); the server also reports days left on the page and alerts below 5.
- Each re-approval means updating the env var, which restarts the server: do it outside market hours.
- If the refresh token expires: no new orders; the page shows "Moomoo link expired". Open paper positions have no broker-held stop, so a lapse with open positions is unprotected. Acceptable for paper (as in the earlier plan); for real money it is a blocking issue to solve first (flatten before expiry, or broker-held protection).

## 6. Phases (each needs James's yes before it starts; numbers are proposals)
- **Phase 0, no orders (ALLOWED 2026-12-06; progress is logged in `PROJECT_STATE.md`):** needs James's yes to register an OAuth client (set the refresh lifetime to 30 days) and to approve a read-only token himself in his browser. Answer: can paper be granted alone; is paper in the scope; does our US account work with this service; do same-day options trade in paper; can an order be found by its remark; are US option quotes included for our tier; is Render's IP limit shared. Also: which registration field sets the refresh-token lifetime (not on the getting-started page). Phase 0 uses a read-only token with `trade:read` and `quote:read` only, never `trade:write`; account ids are never written to docs. Pass: each answered from the docs or a read-only call.
- **Phase A, prices only, 5 trading days:** record Moomoo bid/ask for contracts in the manual book beside ours. Pass: at least 99% present, every outage logged, differences and delay reported including bad cases.
- **Phase B, mirror manual trades into Moomoo paper:** first one 1-contract buy and sell with James watching. Pass (at least 5 days and 20 orders): zero duplicates, zero orders without a server event, positions match every day, drills pass (server restart, token expired, Moomoo down, unknown order result).
- **Phase C, forward test (STUDY_PROCESS Stage 7), at least 20 trading days:** forward spec written first. Reported separately from simulation: fill rate, missed and late orders, price difference per trade, latency, averages over ALL trading days. Proposed bar, borrowed from CSK Phase 1: at least 90% of entries filled, median slippage within $0.03, no unresolved mismatch or duplicate, exits executed. Paper fills are simulated and do not show real fills.
- **Phase D, real money:** not part of this plan. Needs James's written decision, a changed `CLAUDE.md` rule, an update to `REAL_TRADING_PLAN.md` (broker change from Alpaca), a written real-money risk policy, real-account fees, margin and day-trade rules checked, stops that survive a restart, a kill switch tested, and a first day of 1 contract with James watching.

## 7. When something breaks (paper)
| Problem | Behaviour |
|---|---|
| Render restarts | Access token refetched at boot from the refresh token; pending orders looked up by request id before any send |
| Moomoo down or rate-limited (-11) | Back off for `Retry-After`; simulation carries on; buys marked missed; page shows the link down |
| Unknown result after a timeout | Look up today's orders by id; never blindly retry |
| Refresh token expired | No new orders, alert James, see section 5 |
| Our records and Moomoo's disagree | Stop new mirrored buys until James has seen it; sells stay allowed |
| Kill switch | One setting stops all Moomoo orders; the simulation is unaffected |

## 8. Decisions James needs to make
1. Approve this plan, or change it.
2. Allow Phase 0: registering an OAuth client and approving a read-only token in his own browser (I do not log in or enter anything). **Recommended: yes.**
3. Refresh token storage: a Render env var (fits our rule; Moomoo advises an encrypted store) or something else. **Recommended: env var for paper only; revisit before any real money.**
4. Accept the 30-day re-approval routine (calendar reminder at day 25).
5. Proposed `CLAUDE.md` wording to replace the OpenD-specific Moomoo rule (NOT applied): "Moomoo: paper only. The Moomoo client may call only the sim-trade and quote endpoints. Never request or use a token that can reach a real account, never save a Moomoo password, token or account number outside the Render env var James sets, never unlock trading."

## 9. Not known, not claimed
Whether paper can be approved without any real account; whether a US account is eligible; same-day option behaviour in paper; whether paper fills say anything about real fills (they do not). The doc pages were read, nothing was tried against James's account.
