# Exhaustion book (EXH) - "Exhaustion Mean Theory" (EMT), BUILT 2026-12-11, paper only, UNTESTED

James, verbatim: "build this strategy out. exhaustion https://www.instagram.com/reel/Dg0wx7iCSES/ make sure and watch and learn the details closely. double check your code to match exactly what he's saying. then build and push. check for bugs bc you created some last night that had bugs." Then two more reels to refine it: DglM1D2PW0z ("another version of the same thing so you can double check your work") and DgiiGJayQR8 ("more details to refine the strategy").

## What the reels say, and what they do not (all four by the same creator; no audio or captions were available, only frames and on-screen words)
The creator's name for it is "Exhaustion Mean Theory" (EMT). The full 5-step checklist is sent by DM only ("comment EMT"), so it was NOT available. Seen on screen:
1. Chart: a 5 minute chart (one example is a 4 hour ES chart for context), a 9 EMA on the close (the settings box shows length 9, source close) and a slower line the second reel labels VWAP.
2. A "blowout move": a long run of candles in one direction, far from both lines ("stretched from the mean"). A small pullback of a few small candles near the lines with no volume spike is "profit taking", trend continuation, NOT a reversal.
3. The exhaustion candle at the end of the run: a long wick (the tail) with "trapped volume", the tallest volume bar. Late buyers (after an up run) or late sellers (after a down run) are trapped and forced out.
4. "Enter on the BREAK of the candle": short when price breaks below the exhaustion candle's low, long when it breaks above its high (shown for both directions). The stop sits just past the wick; the target on the chart is back toward the mean (the long example runs up to the slow line).
5. Claims on the reels (funded accounts, "can retire your 9 to 5") are marketing, not evidence.

## As built (every number is OUR choice, marked P, because the reels state none)
Code `src/exh.js` (pure `analyze`, same file runs the paper book), journal `r.exhk`, env `EXH=0` turns it off, SPY and QQQ, paper only, simulated fills, no broker order. 1-minute bars are grouped into completed 5 minute bars with the session VWAP (volume weighted from 09:30) and the 9 EMA (seed = average of the first 9 closes).
- Run (P): at least 5 of the 8 bars before X closed in the run direction, and the bar before X closed on the far side of BOTH the 9 EMA and the VWAP.
- Stretch (P): X's extreme is at least 0.15% from the VWAP and 0.075% from the 9 EMA.
- Exhaustion candle X (P): wick on the far side at least 30% of its range; volume at least 1x the average of the 8 bars before it. No volume data = no trade.
- Entry: on the break of X's low (short, buy a put) or high (long, buy a call), within 15 minutes after X completes, at most 25% of the stop distance past the edge (no chasing), and not already past the stop or the target.
- Stop (P): 1 cent past X's extreme (checked on the underlying); the stop distance must be at most 0.30% of price. Target (P): the VWAP at X; reward over risk at least 1.5.
- Window (P): X completes from 10:15 to 14:35 ET, entries until 15:00, flat at 15:30. One trade per symbol per day, 2 a day, daily loss stop -$150 (the 9AM book's numbers).
- Option: same as the 9AM book: 1 contract, 1 dollar in the money, same-day, bid-ask at most 2 cents, limit at the mid, 10 seconds to fill, also a 35% premium stop and a time exit.
Not in the SPY+QQQ correlation cap. Scoreboard card on the deck and the Books page (`exh`).

## What is NOT known
Whether any of it works: nothing was backtested and no profit is claimed. Real-bar frequency check (not a result, no P&L): 23 recent sessions of IEX 5 minute bars (2026-11-09 to 12-11), the full rule including the volume spike: a ready setup on 3 SPY sessions and 1 QQQ session, break touched on 2 SPY sessions. Without the volume rule 11 SPY and 9 QQQ sessions had a setup. So expect roughly one trade a week at these settings; that is too few to judge quickly. A setup is also dropped once price trades through its stop before the break (the wick must still be intact). The fourth reel (Dgsdmd-iBUY) only shows a 9 EMA plus VWAP chart setup and a footprint chart; it added no number. The reels' own parameters (run length, stretch size, wick size, volume size, stop and target) are unknown; those in the P list are guesses and need a study before any real money. Judge forward results over all trading days, no conclusion below about 30 trades.

## 2026-12-11 loosened (James: yes)
The first settings (run 6 of 8, stretch 0.30% / 0.15%, wick 50%, volume 1.5x) fired about once a week: 4 setups in 46 symbol-sessions of real IEX bars. James said that is not how it should be built and approved the loosened set above (volume 1x, wick 30%, stretch halved, run 5 of 8); stop cap and risk/reward minimum unchanged. Same data: 69 setups, a setup on 38 of 46 symbol-days. This counts setups only, not winners; whether they win is unknown and untested.
