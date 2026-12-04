# Wheel strategy — DRAFT for James (2026-12-04). NOT FROZEN, NOT BUILT, NOT RUN. Paper only.
James, verbatim: "can you use this paper and learn how to create us a possible wheel strategy to run?" Source: Alpaca Learn, "The Options Wheel Strategy" (tutorial with Python; it contains no backtest and no results, so it is a rule source, not evidence). Nothing here changes a live book. Any rule below needs James's explicit yes before it is frozen; any order needs a separate yes.

## What the article says (the rules it uses)
- Wheel = sell a cash-secured put (CSP) -> if assigned, own 100 shares at strike minus premium -> sell covered calls (CC) against them -> if called away, start again.
- Underlying: something you are happy to own, affordable for 100 shares, moderate volatility (article ranks by 14-day ATR).
- CSP filter: short put delta -0.18 to -0.42 (text says -0.20 to -0.40), 14 to 35 days to expiry (code allows 7 to 35), strike within 5% of price, open interest above a threshold (text 500, code 200), uses at most 10% of buying power. Prices options at the mid.
- CC filter: delta +0.18 to +0.42, strike at or above the put strike and above the upper Bollinger band (20-day SMA + 2 SD).
- Exits (its `roll_rinse_option` code; CORRECTED 2026-12-04, my first reading said a price stop at 2x credit, which is wrong): act when the option's price has FALLEN to 50% of the credit received (take profit) OR when the option's absolute delta has reached 2x its delta at entry (the stop). "Act" means rinse (buy it back, no re-entry) or roll (buy it back and sell a new one, in the sample code a new cash-secured put). Applies to both the put and the call. Prices at the mid; fees ignored.
- Sizing hint: risk 1-2% of the account per trade.
- Inconsistencies in the article itself (text vs code: DTE 14 vs 7, open interest 500 vs 200) show the numbers are illustrative, not tuned.

## What we already have
Wheel2 CSP (docs/STRATEGY_REGISTRY.md): a monthly QQQ put CREDIT SPREAD (2% OTM, 1% wide), dry-run only, `WHEEL2_CSP_ON=0`, from a 12-cycle study (bt21) that did not finish cleanly. That is not a true wheel (no shares, no covered calls). Two isolated Alpaca paper accounts exist (Wheel, Wheel2; Wheel2 documented at $4,000); the first has no logic.

## The big constraint: capital
A real CSP must be fully cash-secured: strike x 100. SPY (about $730) needs about $73,000 per contract and QQQ (about $659) about $66,000, far above the documented $4,000 paper account. Options: (a) a paper wheel account funded to match (a paper decision, not real money), (b) an underlying cheap enough that 100 shares is at most about 25% of the account, (c) keep the defined-risk spread version. To verify before anything: actual equity of the Wheel / Wheel2 paper accounts, options approval level for CSP and CC, which underlyings have liquid chains.

## Proposed v1 ("W0", article-faithful but conservative; every number is a proposal, none frozen)
- Underlying: ONE broad liquid ETF or large-cap stock James would hold; 100 shares at most 25% of the wheel account; chain must have open interest of at least 500 and bid/ask spread of at most 10% of mid at the chosen strike.
- CSP: delta -0.20 to -0.30 (narrower than the article), 21 to 35 days, 1 contract, one position per underlying, 100% cash-secured. Entry priced at the BID, not the mid.
- CSP exit (article's rule): buy back when the price has fallen to 50% of the credit, or when the put's delta has doubled versus its entry delta; else hold to expiry. v1 uses rinse (close, no re-entry that day); rolling is variant W3.
- Assignment: accepted; cost basis = strike minus all premium collected.
- CC: delta +0.20 to +0.30, 21 to 35 days, strike at or above BOTH the upper Bollinger band (20-day SMA + 2 SD of closes) and the cost basis (the article only requires above the put strike, which can lock in a loss); same exits as the put (50% of credit, or delta doubled); called away ends the cycle.
- No stop on the shares in v1 (the wheel's real risk is a falling stock); a drawdown pause is a variant, below.

## Study before any order (read-only, frozen first, like bt35/bt43)
Real Alpaca option bars (trade prints, from 2024-03), train before 2026 / lock 2026. Variants: W0 as above; W1 = W0 plus "no new CSP while the underlying is below its 200-day average"; W2 = hold to expiry (no 50% take-profit); W3 = roll (put and call) out for a net credit instead of rinsing or accepting assignment. REQUIRED benchmarks: buy-and-hold the same underlying, and cash. Delta is not in historical bars, so it must be computed (Black-Scholes from the trade price) and the study must say so. Costs: modelled spread $0.03 per leg per fill plus the per-contract fee; trade prints are not bid/ask. Report all trading days (zero on days with no change), per-cycle results separately, assignment count, worst drawdown, and whether the wheel beat plain holding. Expect about 20 cycles in 21 months in a mostly rising market, so a favourable result would be weak evidence; the real test is a forward paper run.

## Then, only with James's yes at each step
1) Verify the facts above. 2) Freeze the study and run it. 3) If a variant is a candidate, forward-paper it in dry-run (log only, like Wheel2). 4) Orders on the isolated wheel paper account only after a separate yes. Never the live accounts.

## Addendum 2026-12-04: run it on the Moomoo paper account? (James: "why don't we use the paper account in moomoo since it has a million in it. this will also give us a chance to test out moomoo's paper account.")
Read today from Moomoo's paper-trading rules page (https://www.moomoo.com/us/support/topic3_966; re-check before building): initial virtual assets $1 million; US stocks, ETFs, stock options, ETF options and index options supported; a stock or ETF option that expires with at least $0.01 of intrinsic value is settled into stock (so assignment at expiry is simulated; any 1-cent in-the-money put is assigned); multi-leg limited to covered calls and covered puts, limit orders only; market and limit orders otherwise (no stop orders); T+0 settlement; fees $0.65 a contract above $0.10 premium ($0.15 at or below), minimum $1.99 an order, plus $0.02915 regulatory fee a contract; it is a MARGIN paper account, so Moomoo will not enforce full cash-securing (our code must); forced liquidation if equity falls below maintenance margin; paper matching is simulated.
Still unknown (to verify with a read-only probe): sell-to-open short puts and calls allowed in the paper account; what assigned shares look like through the API; whether early assignment is ever simulated (not mentioned); fill realism versus real bid/ask; delta is available in Moomoo's option quote data (would replace computing it from trade prints).
Fit with existing rules: Moomoo is paper only (CLAUDE.md, James 2026-11-30): never unlock trading, never select a real account, refuse to start unless the account is SIMULATE, OpenD stays on 127.0.0.1, no passwords or full account numbers saved. Only quote reads have run so far; placing paper orders is a new step needing James's explicit yes and the safety checks in docs/moomoo-migration-spec.md. A wheel needs about one order a week, so a PC that is sometimes off matters far less than for 0DTE books.
What this does NOT replace: the historical study (Moomoo paper tests mechanics and simulated fills, not whether the wheel has an edge).

## Checklist: what the article teaches and where it is applied (added 2026-12-04, James: "make sure we've applied all that we learned from todays wheel strategy paper")
| Article point | Status in this draft |
|---|---|
| Choose something you would hold; 100 shares affordable | Applied (25% concentration cap; on Moomoo's $1M this allows SPY/QQQ) |
| ATR (14-day, averaged over 90 days) to gauge volatility; RSI mentioned but not coded | Applied as a RECORDED measure per cycle; the article gives no threshold, so no filter is invented in v1 |
| Strike within 5% of price | Applied (filter) |
| Delta bands (put -0.18/-0.42 in code, text -0.20/-0.40; call +0.18/+0.42) | Applied but narrower (0.20 to 0.30), flagged as my choice |
| DTE 14-35 (text) vs 7-35 (code); open interest 500 (text) vs 200 (code) | Applied: 21-35 days, open interest at least 500 |
| Per-trade cap: strike x 100 below 10% of buying power; risk 1-2% of the account | Applied: per-trade cash-secured cap 10% of the wheel account; the 1-2% risk hint cannot be met by an undefined-loss CSP, so the cap is by notional (stated plainly) |
| 50% take-profit; delta-doubling stop; roll or rinse for puts AND calls | Applied (corrected above); roll is variant W3 |
| Covered call strike above upper Bollinger band and above put strike | Applied and tightened (also above cost basis) |
| Option Greeks via Black-Scholes with a flat 1% rate, no dividends | Not applied: use Moomoo's own delta when available; in the historical study delta must be computed and the flat-rate/no-dividend limit stated |
| Prices at the mid; fees ignored | Deliberately NOT applied: bid for sells, ask for buys, fees included (CLAUDE.md) |
| American-style options can be assigned early; watch ex-dividend dates for short calls | Applied as a rule to design: no short ITM call held across an ex-dividend date; whether Moomoo paper simulates early assignment is unknown (docs silent) and must be probed |
| Expiration-day order cut-offs and auto-liquidation (Alpaca-specific: 3:15 pm stocks, 3:30 pm broad ETFs) | Not carried over: Moomoo settles at expiry (ITM by $0.01 or more becomes stock); our rule is to act before expiry day |
| Code ignores market hours; not for 0DTE | Applied: orders only in regular hours; 0DTE excluded |
| Backtest and paper-trade before committing | Applied (study, then Moomoo paper) |
| Wheel profit/loss diagram does not show upside opportunity cost or large downside | Applied: buy-and-hold benchmark and worst-drawdown reporting required |

## Phase 0 probe result, 2026-12-04 12:47 ET (read-only, `moomoo_wheel_probe.py`, James: "yes, start with step 1"; guard `moomoo_paper_guard.py`, test `test/moomoo_paper_guard.test.js` 4/4)
- Moomoo paper account found through the guard: simulated, US, MARGIN, sim type STOCK_AND_OPTION, ACTIVE. Virtual funds: $1,000,000 total and cash, buying power $2,000,000 (so Moomoo will NOT enforce full cash-securing; our code must), 0 positions. OpenD lists 2 other (non-simulated) accounts; the guard dropped them unseen and no query touched them. No order of any kind was sent.
- Moomoo's own option data works: SPY $729.88, expiries 21-35 days out: 2026-12-31 (27 days) and 2027-01-08 (35 days). The 12-31 put chain shows bid, ask, last, delta, implied volatility (about 18% to 23%), open interest and volume. Delta -0.30 is about the 713 strike (bid 7.81, ask 7.99, open interest 1,910); delta -0.20 is about the 698 strike (bid 5.04, ask 5.18, open interest 1,905). 32 of 40 puts fell in the article's -0.42..-0.18 band. Quoted spread is about 2% to 3% of mid; some strikes have open interest under 500 (the proposed filter would skip those).
- One cash-secured SPY put at about 713 ties up about $71,300, about 7% of the account, inside the 10% per-trade cap.
- STILL UNKNOWN (needs an order, so needs James's yes): whether sell-to-open of a put and of a call is accepted in paper; how assigned shares appear; whether early assignment is simulated; fill realism versus the quoted bid/ask.
- Nothing committed or pushed.
