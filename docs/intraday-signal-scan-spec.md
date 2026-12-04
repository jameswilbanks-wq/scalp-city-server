# Intraday signal scan (bt47) — spec FROZEN 2026-12-04 before any result existed
James, 2026-12-04, after the scalper count (bt45) and the cost research: "let's do 1,2,3,4 and 5 but with 5 instead of $10 per trade let's shoot for something higher if we're going to have less trades per day." Research only, read-only: runs on this PC from the cached bt38 SIP 1-minute bars (`harness_local/sig/cache`), no network, no keys, no server, no Supabase, no broker, no live change. Any trade, rule or book that comes out of this needs James's explicit yes and its own spec.

## Question
On SPY and QQQ, does any simple intraday signal family (traded one position at a time, held a few minutes, over a WIDE window 09:45-15:30 ET) earn a gross edge per trade large enough to cover realistic costs and reach a per-trade target of $25, $50 or $100 net, at fewer trades a day than the failed 20-30 aim? Also: how many trades a day does each family give, and what does the wide window add over the 09:45-11:30 window?

## Target (James's change to item 5)
No longer $10 a trade at 20-30 trades. Tiers: $25, $50, $100 net per trade. For SHARES: net dollars = shares x entry price x net bp / 10,000, reported for 100, 300 and 500 shares; the table also gives the gross bp each tier needs (tier dollars / (shares x price) x 10,000, plus the cost line).

## Data and periods
Cached bt38 SIP 1-minute bars (adjusted), SPY and QQQ, regular hours, early-close days handled by the calendar, short days dropped (same `prep` as bt39). Periods OLDER 2016-02 to 2023-12, RECENT 2024-01-02 to 2026-11-25 (both already seen by earlier studies; neither is untouched; forward paper is the real holdout). Periods are never pooled.

## Mechanics (all variants)
A signal is decided at the CLOSE of a 1-minute bar (bar start minute m); entry at the OPEN of the next bar (start m+1, must exist); exit at the OPEN of the bar starting m+1+h, h in {1,3,5,10} minutes (must exist and start before the close, else the trade is dropped and counted). One position at a time: a new signal is ignored until the exit minute; no other cooldown. Decision bars: start minute 585 (09:45) to 925 (15:25). Gross bp = side x (exit/entry - 1) x 10,000 on bar opens (trade prints, NOT bid/ask: no historical quotes exist). Side +1 long shares / -1 short shares (the option-equivalent is a call / put; options are not modelled).

## Signal families (parameters frozen; no tuning; every variant listed is run and reported)
- F1 VWAP pullback continuation: the live scalper rule over the whole window. VWAP = running sum((high+low+close)/3 x volume) / sum(volume) from the session's first bar. Long when VWAP is above the VWAP 6 bars earlier, the previous bar's low <= previous VWAP <= previous close, and this close > max(previous high, VWAP); short is the mirror.
- F2 Opening-range retest (15-minute range): ORH/ORL from bars starting 09:30-09:44 (at least 12 present). Armed long when a bar starting >= 09:45 closes above ORH; signal on the first LATER bar with low <= ORH and close > ORH; once per side per day; short is the mirror.
- F3 Range and volume thrust, continuation: bar range >= 2.0 x the mean range of the prior 20 session bars and volume >= 2.0 x their mean volume; side = sign(close - open) (zero body: none).
- F4 Bollinger stretch fade: 20-bar mean and population SD of closes including this bar; close below mean - 2 SD goes long, above mean + 2 SD goes short.
- F5 Intraday momentum (Gao, Han, Li, Zhou 2018 idea): one trade a day. d = sign(close of the bar starting 09:59 / previous session's last close - 1). Entry at the open of the 15:30 bar, exit at the last bar's close; early-close days skipped. Horizon is fixed (about 30 minutes); not run at h.
- Momentum-direction filter "m" on F1-F4: keep only signals whose side equals d, and only decisions at or after 10:00 (d is known then). Variants: F1, F1m, F2, F2m, F3, F3m, F4, F4m (8) x 4 horizons = 32 cells, plus F5 = 33 cells per symbol per period.
- R coin-flip tester check (not a candidate): at each eligible decision bar a seeded random draw (probability 0.02) with a random side, same mechanics. Its drift-adjusted mean must be inside its own 95% interval around zero; if not, the tester is broken and every result is UNVERIFIED.

## Measures (per symbol, period, variant, horizon)
Trades, trades per trading day (ALL days, zero-trade days count), mean gross bp, DRIFT-ADJUSTED mean (each trade's return minus side x the unconditional mean long return over all eligible decision bars at the same horizon, symbol and period), win rate, 95% day-resample bootstrap interval of the drift-adjusted mean (2000 draws, fixed seed), mean entry price, the same stats for the 09:45-11:30 subset (entries before 11:30) and by entry hour, dollars per trade and per day at 100/300/500 shares.
Cost lines (round trip, bp): SHARES base = 1 cent / price (about 0.14 SPY, 0.15 QQQ); SHARES stress = 0.5 bp flat (covers 3x spread and small sell-side regulatory fees, which were NOT looked up); 0DTE OPTION-EQUIVALENT = 2.0 bp (AUTO's 40 real paper trades paid a $6.13 quoted round-trip spread; with an assumed $1.30 fees that is $7.43 a contract, or about $0.149 of SPY at 0.5 delta).

## Candidate rule (pre-registered)
A cell is a CANDIDATE only if, in all four symbol-period cells (SPY and QQQ, OLDER and RECENT): (a) drift-adjusted mean minus the shares stress cost is above 0; (b) the lower end of the 95% interval of the drift-adjusted mean is above 0; (c) at least 200 trades. Tier T25 / T50 / T100: additionally the drift-adjusted mean minus stress cost is at least the gross bp that tier needs at 300 shares, in all four cells. 33 cells x 2 symbols are compared (stated); the four-cell requirement is the guard against a lucky single pass, and the number of cells with any one favourable interval is reported so luck can be judged. Nothing here is a profit claim.

## Not tested, stated limits
Option prices and spreads, real bid/ask and queue position for shares, latency, locate/short availability (shorting shares on paper is assumed possible), commissions beyond zero, taxes, partial fills, news days, the volatility filter (Gao's stronger-when-volatile result; a later variant), other horizons, other symbols, exits other than a fixed time (no stop or target), trade-print noise (bar opens are not mid prices). A candidate is only a candidate for a forward paper shadow. Results are hypothetical, historical, and use both periods that earlier studies already saw.
