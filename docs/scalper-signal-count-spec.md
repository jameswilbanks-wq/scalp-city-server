# SPY scalper signal-count study (bt45) — spec FROZEN 2026-12-04 before any data was pulled
James, 2026-12-04: "why hasn't our scalping strategy traded once.? this is still a huge problem." then, to the offer of a read-only count, "yes, but the point of the scalper is to trade maybe 20 times per session day. 0 is unacceptable." Read-only: reads Alpaca SPY one-minute bars (feed iex, same as the live book) and 0DTE SPY option one-minute trade bars; writes kv `bt45` once. No book, rule or limit changed. Rules replayed are the frozen `spy_scalper.py` / `spy_scalp_paper.js` signal (commit 4512364).

## Question
On every session from 2024-03 to 2026-12-01, how many signals does the frozen rule produce between 09:45 and 11:30 ET, how many of those could become trades under the book's own constraints, and what stops the rest? (The target James stated is about 20 trades per session; the frozen rules cap trades at 6 per day.)

## Replay (exactly the live signal)
Bars: 1-minute SPY, feed iex, session 09:30-16:00; a bar's end minute is start + 1. VWAP is the running (high+low+close)/3 weighted by volume from the first bar. Evaluate at each bar end with the last 6 bars as history: call when VWAP is above the VWAP 6 bars back, previous bar low <= previous VWAP <= previous close, and close > max(previous high, VWAP); put is the mirror. Window: bar end 585 <= minute < 690. Strike = floor(close + 0.5), same-day option.
Live-engine halt rule: the live Node engine stops the whole day at the first missing or invalid minute bar. The study applies it: signals count only before the first gap (gap bar end minute from 09:31 up to 11:35), and days with a gap are counted and reported with the gap minute.

## Counts (all reported)
1. Raw signals per day (no state constraints), over ALL sessions (zero days included): mean, median, share of days with zero, distribution 0,1,2,3,4,5,6+.
2. Sequential trades per day if every signal filled: a trade occupies 4 minutes (the frozen time exit; real exits can be earlier, so this is a LOWER bound on trades per day) then a 3-minute cooldown; no new signal during that time. Reported with the 6-trade daily cap (frozen) and with no cap (hypothetical, to show what the cap costs).
3. Entry price gate: for each signal, the price of the same-day at-the-money option at the first one-minute option bar starting at or after the signal bar end (its open, a trade print, used as the ask proxy). Frozen gate (as the code computes it, `price+2*FEE <= 150` with price in cents and FEE = 0.65, so the fee term is 1.3 cents): ask + 1 cent + 1.3 cents <= 150 cents, i.e. an option print of $1.47 or less (variant ssc2: 300 cents, print of $2.97 or less). Correction made before any data was pulled: the first draft wrongly read the fee as dollars. Share of signals passing each gate, by hour; signals with no option print counted separately.
4. Spread gate (frozen: ask - bid <= 2 cents): historical quotes are not available, so this gate is NOT replayed; the live record is reported instead (ssc:2026-12-04 saw a 4 cent spread). Stated as an unknown, not an assumption.
5. Combined estimate of tradeable signals per day = sequential count restricted to signals passing the price gate (frozen and ssc2 gates), still before the unmeasured spread gate.

## Not tested
Option P&L, wins or losses, any new rule (spread, cap, window, trade cap, signal definition). Any change proposed from this result needs its own spec and James's explicit yes. Trade prints are not quotes; the ask proxy is a stated limitation. Results describe the past, not a profit.

## Capacity note (arithmetic, stated before the data)
The window is 105 minutes (09:45 to 11:30). With the frozen 4-minute maximum hold and 3-minute cooldown one trade needs up to 7 minutes, so at most 15 sequential trades fit in a session; about 20 a day needs an average cycle of about 5 minutes or less (earlier target and stop exits help) or a different window. The study reports the sequential count under the 7-minute occupancy, so it is a lower bound.
