# Nasdaq 23/5 overnight session (starts Sunday 2026-12-06): what we checked and what we did

Asked by James 2026-12-05: "on dec 6 the market will be open 23 hours a day. what are we doing to adjust to that. the nasdaq". Then: "yes, do 1 and 2 and let's think of a stock only trading book strategy that can take advantage of this since options aren't traded on these hours."

## Verified facts (looked up 2026-12-05, not recalled)
- Nasdaq, NYSE Arca, Cboe EDGX, MEMX and 24X join the overnight session on Sunday 2026-12-06 (Alpaca's own notice). Overnight venues before that were ATSs only (Blue Ocean, Bruce, Moon). Nasdaq's page said the date was pending SIP readiness and a follow-on SEC filing; Alpaca's notice, written by the broker that routes our paper account, states 12-06 as the go-live. The first Sunday night is the proof.
- Hours (Alpaca): overnight 8:00 PM to 4:00 AM ET, NMS exchanges paused 8 to 9 PM ET (ATSs stay open), then pre-market 4:00 to 9:30, regular 9:30 to 16:00, after-hours 16:00 to 20:00. Sunday 8 PM to Friday 8 PM.
- Alpaca overnight orders: limit orders only, TIF day or gtc, fractional allowed, no day-trade buying power, 2x margin max. SPY carries the `overnight_tradable` asset attribute.
- Alpaca overnight data: free plan = feed `overnight` (latest quote real-time indicative, latest trade 15 min delayed), historical via feed `boats` is 15 minutes delayed. The SIP extends overnight from 9 PM. NMS and ATS data stay separate feeds at launch; a combined 24/5 historical bar is planned with no date.
- Real overnight liquidity today (Alpaca `boats` feed, SPY 1-minute bars, 2026-12-04 01:00 ET): about 150 to 1,650 shares a minute, 7 to 21 trades a minute. Thin. This is before the exchanges join.
- Options do not trade overnight (James's premise; SPY's asset record lists extended-hours options only). Every option book here is therefore unaffected.

## Our code, verified by test (`test/open_gap.test.js`)
- `marketOpen` (09:30 to 16:00 ET weekdays) and `extSession` (07:30 to 09:25 and 16:00 to 16:15 weekdays, NVDA and AAPL only) return closed/null for Sunday evening, 21:00 to 04:00 ET on every day, and weekends. No book trades overnight. The test evaluates the real function text from `server.js`, so a change fails it.
- Open-gap log (`src/open_gap.js`, wired in `tick()`): once per trading day after 09:31 ET, `rec.gap[SYM]` = previous REGULAR close (15:59 bar), today's 09:30 open, gap in dollars and percent, and how many extended-hours bars were mixed into the bar lists. LOGGING ONLY, no signal reads it. It lets us compare opening gaps before and after 12-06.
- Not verified: whether every bar source excludes overnight bars (the live loader asks Robinhood for `regular` bounds while open; the log records the count of stray bars so we will see it). FP's overnight-reversion bias and the opening-range signals take the previous day's last bar as prior close; with regular-session bars nothing changes.

## Stock-only overnight ideas (nothing built; James approves any strategy first)
Constraint from our own work: bt47 found no stock edge at 1 to 10 minute horizons and bt49 found costs dominate fast trading. Overnight spreads and volume are worse. So only slow, low-turnover ideas are cost-feasible.
1. Overnight drift book (ON): long SPY or QQQ from about 15:55 to 09:35, simulated at bid/ask. The close-to-open effect is documented (Lou, Polk, Skouras, JFE 2019, and a 2026 SPY follow-up) but we found no net-of-cost or post-publication result, so it is a hypothesis. A baseline on old-regime daily data can be run read-only.
2. Open-gap fade or follow, once the gap log shows whether gaps shrank under 23/5.
3. Cross-sectional overnight-versus-intraday tug of war: needs many stocks and long history; later.
4. After-hours earnings reactions on single names: needs an earnings calendar and overnight quotes; later.
5. Not recommended: overnight scalping (limit-only, thin, wide spreads, indicative quotes).
Proposed order: (a) record overnight quotes and bars for SPY and QQQ so spreads and volume are measured, not assumed; (b) baseline close-to-open study with a frozen spec; (c) only then a pre-registered shadow book. No backtest can cover the new regime because it has no history.
## Overnight recorder (built 2026-12-05, James: "yes, item 1")
`src/overnight_rec.js`, wired in `server.js` (const `OVR`, 5 s tick, boot flag `overnightRec`). RECORD ONLY: GETs on Alpaca's data host, no order path, nothing reads it. Kill switch `OVERNIGHT_REC=0` (restarts the server).
- Window: 20:00 ET Sun..Thu through 04:00 ET Mon..Fri. One kv row per TRADE date, key `ovn:YYYY-MM-DD` (Sunday 21:00 belongs to Monday's row).
- Every 15 s: free `overnight` latest quote for SPY and QQQ, folded into a per-minute row `m[SYM]['HH:MM']` = polls, last bid/ask/sizes, quote age in seconds, min and max spread, bad (crossed, zero or missing) count.
- Every 5 min: probe whether our key gets `sip`, `iex` and `boats` quotes overnight (`probe[]`: ok, error text, bid/ask, age). This answers whether the NMS exchange quotes that join on 12-06 are visible to us at all.
- After 04:20 ET: the whole session as 1-minute `boats` bars (`bars[SYM]` = [t,o,h,l,c,v,n]), 15 min delayed on the free plan; up to 3 tries, 5 min apart, then it gives up and records the error.
- `sum[SYM]`: polls, minutes, valid minutes, median and p90 spread, share of minutes with spread <= 2c and <= 5c.
- First real look: Sunday 2026-12-06 21:00 ET onward; read `ovn:2026-12-07` Monday morning. Nothing about it is validated until real rows exist.
- Caveat seen before building: one free `overnight` quote read (the last stamp of the 2026-12-04 session, 04:00 ET) was extremely wide, SPY 728.14 bid / 735.69 ask and QQQ 621.44 / 673.75, so this feed is indicative and may not show the true spread. The boats bars and the sip/boats probes are there to check that. Do not take a spread from this feed alone.

## Extended-hours recorder and the Sykes video (2026-12-05, James: "1. yes 2. yes")
- `src/extended_rec.js` (const `EXR` in `server.js`, 5 s tick, boot flag `extRec`, kill switch `EXT_REC=0`): RECORD ONLY, kv `ext:YYYY-MM-DD`, SPY and QQQ, pre-market 04:00-09:25 ET and after-hours 16:00-20:00 ET, Mon-Fri. It sits beside the overnight recorder and shares nothing with it. Same per-minute row shape as `ovn:`; adds `s` (sip) rows once a probe shows our key can read sip, and extended-minute bars after 20:20 ET. First real rows Monday 2026-12-07 04:00 ET.
- Video (Timothy Sykes, 27 min, reviewed 2026-12-05): retail penny-stock primer. Nothing added to our plan except confirmation of the caution. Checked against Alpaca's 24/5 docs (verified, not recalled): overnight is limit-only; `day` orders placed overnight carry through pre-market, regular and after-hours and cancel at 20:00 ET; an after-hours order does not carry into overnight; `gtc` lasts 90 days; overnight fills take the NEXT trade date and an overnight buy on an ex-date gets no dividend. Exchange overnight trading starts at 21:00 ET (the video's figure) while ATS venues trade from 20:00 (Alpaca's figure): analyse 20:00-21:00 apart from 21:00-04:00.
- Baseline study spec drafted, not frozen: `docs/overnight-baseline-study-spec.md` (dividend-adjusted total-return close-to-open, dev before 2024, holdout after).
