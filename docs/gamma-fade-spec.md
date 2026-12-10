# Gamma fade (GFD): paper book from the @sniperprosystem reel. APPROVED AND BUILT 2026-12-10 (James: "yes, go")

As built: src/gamma_fade.js (signal), server.js gfdLook/manageGfd/gfdOut, journal `gfdk`. The rules below were built as written, with the 2026-12-10 changes (RSI 60/40 on a 2-minute chart, VWAP day filter, walls only). The original draft header follows.

## (draft header) proposed paper book, not approved, not built

Source: Instagram reel https://www.instagram.com/reel/Dgu9dwOBqKr/ ("One Setup to Rule them all", @sniperprosystem, Nate G, posted 2026-12-09). The spoken transcript was read (the on-screen chart was not). James asked (2026-12-10): "use this to improve our gamma book." Paper only. The Gamma switch book (journal `gswk`) is NOT changed by this draft.

## What the reel says (transcript, 46 s)
- Every morning, mark the gamma exposure levels ("where the big options positions sit and where price tends to find support and resistance").
- When price runs into a level, watch his own indicator ("Sniper Pro"): overbought and a sell signal right at resistance. Take the short.
- Take profit at 25 to 35% on the option, then wait for the next setup. "Hope is not a strategy."
- Claims, self-reported and unverified: "over 2,000 trades this past year, 63% winners", an October profit (the transcript garbles the amount: "over $10"). No stop, no sizing, no time rules are given. The indicator is proprietary and not described.

## What Sniper Pro is (added 2026-12-10 from his beginner lesson video, https://www.youtube.com/watch?v=4CZO0qS84do, transcript read; the sniper-pro.com page would not load)
- A TradingView-style oscillator built from RSI, MACD and EMAs, drawn as a histogram. Exact formula and default lengths are not stated; he says the defaults are best.
- Overbought/oversold uses RSI bands: default "tight" 60 and 40 (also "moderate" and "classic", wider, fewer signals).
- Signal: histogram goes bright (overbought or oversold), then a signal prints and the histogram colour changes. That colour change is the confirmation; it can come on the same candle or one or two candles later. Then buy a put (overbought) or call (oversold). The signal must still be on when the candle closes.
- Modes: reversal (default), trend up, trend down (continuation), and a scalper mode with everything. Reversals chop you up on trend days; on a day above VWAP all day use trend-up signals only, below VWAP all day trend-down only; reversals work best on days that cross VWAP often. He judges trend days from VWAP, volume, ticks, advance-decline and VIX.
- Levels: take reversal signals only where there is confluence: the call/put wall (example: call resistance at SPX 6,900), VWAP, a double top or bottom, or a break and retest of a level. "Not every signal is perfect."
- Trade: at-the-money 0DTE option bought on SPX/SPY, target 15-30% (the reel says 25-35%), charts about 2-minute.

## Changes this makes to the proposal below
1. RSI bands 60/40 (his default "tight") instead of 70/30, on a 2-minute chart, with the signal bar needing a confirming colour change. RSI length is unknown, so RSI(14) stays as an assumption. This is still a stand-in: MACD and EMA parts are not reproduced.
2. Add his day filter: fade only on days that keep crossing VWAP; on a day that stays on one side of VWAP skip fades at the wall (the Gamma switch already covers continuation).
3. Allow VWAP and a break-and-retest of a wall as extra levels only if James wants them; start with the walls only.

## How it differs from the Gamma switch
- Gamma switch (docs/gamma-switch-proposal.md): decides by the sign of net gamma at the price and the live order book (wall breaks below the flip, stacked-wall bounces above it); it never fades a wall; it does not use the call or put wall levels at all. Its pause rule and "change nothing else" are fixed, so improving it in place would reset its evidence (10 trades so far, -$25, all on 12-09).
- The reel is a level fade: sell resistance, buy support, confirmed by an overbought or oversold reading, with a fixed 25-35% profit target.
- So the reel adds something the Gamma switch lacks (the wall levels as entry points and a premium target). It is best tested as a SEPARATE book.

## Proposed rules (every number is Claude's, fixed, not tuned; the reel gives only the target range)
- Symbols SPY and QQQ, same-day option, 1 contract, simulated fills (buy ask, sell bid), entries 9:45 to 15:00 ET, flat 15:30.
- Levels (read at the first reading of the day, from the same data the deck's levels strip uses, kv `gex:DAY` and `oid:DAY`): resistance = the call wall, support = the put wall (gamma-weighted, `gex`; if missing, the plain open-interest wall from `oid`). The gamma flip is not a fade level.
- Touch: the 1-minute high comes within 0.10% of the call wall (or the low within 0.10% of the put wall), and does not close more than 0.30% beyond it.
- Overbought/oversold stand-in for the proprietary indicator: 5-minute RSI(14) at 70 or higher at the call wall, 30 or lower at the put wall.
- Signal candle: a 1-minute bar that pokes into the zone and closes back on the inside of the level with a body against the poke (bearish at resistance, bullish at support).
- Entry: next bar. At resistance buy a put (the "short"), at support buy a call, about $1 in the money, premium up to $400, bid-ask at most 2 cents (the Gamma switch's own contract pick).
- Exit: sell at +30% of the premium (the middle of the reel's 25-35%); stop -20% of the premium (the Gamma switch's value; the reel gives none); never give back below +5% once up 10% (same as the Gamma switch); flat 15:30.
- One entry per level per day (so at most 2 per symbol per day). After an exit, wait for the next level or the next day ("wait for the next one").
- Pause (same style as the Gamma switch): pause at -$500 total, or if the average is below zero after 100 trades. Nothing else changes before then.

## Evidence and limits (stated before any data)
- No backtest is possible now: wall levels only exist from 2026-12-08 (`gex:`) and 2026-12-10 (`oid:`), so history is 2 days. This is a forward paper test only.
- The reel's win rate and trade count are unverified marketing numbers. If they were true, a 63% win rate with +30% targets and -20% stops would average about +11% of premium per trade before spreads; we cannot check that.
- RSI is not his indicator. If his edge is the indicator, this proxy may not carry it.
- Frequency is low: perhaps 0 to 4 trades a day across both symbols; 30 trades may take 2 to 6 weeks.
- Wall levels from open interest are a day old and approximate.

## Build and judge (if approved)
- Build: pure signal module `src/gamma_fade.js`, server book `gfdk` (journal list, 1 contract, own try/catch, `GFD_ON=0` switch), scoreboard card (deck and Books page, display only) with its test, DECISIONS and notes entries, push after the close.
- Judge after at least 30 trades or 2027-02-28: average per trade and per all trading days, bid/ask included, against the Gamma switch and ORB15 over the same days. Pause rule as above.
