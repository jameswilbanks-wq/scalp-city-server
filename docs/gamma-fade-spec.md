# Gamma fade (GFD): proposed paper book from the @sniperprosystem reel. DRAFT 2026-12-10, not approved, not built

Source: Instagram reel https://www.instagram.com/reel/Dgu9dwOBqKr/ ("One Setup to Rule them all", @sniperprosystem, Nate G, posted 2026-12-09). The spoken transcript was read (the on-screen chart was not). James asked (2026-12-10): "use this to improve our gamma book." Paper only. The Gamma switch book (journal `gswk`) is NOT changed by this draft.

## What the reel says (transcript, 46 s)
- Every morning, mark the gamma exposure levels ("where the big options positions sit and where price tends to find support and resistance").
- When price runs into a level, watch his own indicator ("Sniper Pro"): overbought and a sell signal right at resistance. Take the short.
- Take profit at 25 to 35% on the option, then wait for the next setup. "Hope is not a strategy."
- Claims, self-reported and unverified: "over 2,000 trades this past year, 63% winners", an October profit (the transcript garbles the amount: "over $10"). No stop, no sizing, no time rules are given. The indicator is proprietary and not described.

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
