# AUTO book (auto trade on James's manual page): rules and test, FROZEN BEFORE ANY RESULT

Approved by James 2026-11-28 ("yes" to the proposed rules, setup and plan). Frozen before the study code was run. The file's SHA-256 is recorded in the study output. Any later change is a new, separately recorded variant.
Not a validated strategy. Related prior evidence: `bt38` (signal agreement, Not supported), `bt34` (daily direction, nothing passed).

## 1. Setup
- Page: James only. Never the son or gf pages.
- Symbols: SPY and QQQ. 1 contract. Same-day expiry.
- Fills: simulated (buy at ask, sell at bid). No broker orders of any kind.
- Switch: OFF by default and OFF again each new day (positive flag: on only when explicitly set on). OFF stops new entries; open trades keep their exits.
- All decisions are deterministic code. No language model.

## 2. Signals
`signals.js` `computeSignals` unchanged, on 1-minute regular-hours bars (the prior 3 sessions plus today up to the last completed bar).
Trend group: VWAP, 30-minute opening range, EMA 9/21, MACD. Direction = +1 when 3 or more are +1, -1 when 3 or more are -1, else 0.
Stretched up: RSI or Bollinger is -1. Stretched down: RSI or Bollinger is +1.

## 3. Entry
- Trigger: direction was not D on the previous completed bar and is D (+1 or -1) on this one. D = +1 buys a call, -1 buys a put.
- If the move is stretched the same way on that bar, the trigger is skipped and used up (no later entry on the same crossing).
- Evaluated on completed bars from the bar starting 10:00 ET. Last entry 14:30 ET, or 90 minutes before an early close, whichever is earlier.
- Fill time in the stock test: the next bar's open. Stop and room are computed from that price.
- If both symbols trigger on the same bar: more trend signals agreeing first, then the larger room divided by stop distance (no level ahead counts as largest), then SPY.

## 4. Levels
Previous day high, low, close; previous calendar week high, low; previous calendar month high, low; previous day volume profile POC, VAH, VAL (`levels_ext.js` definition); today's 9:30-10:00 high and low. All regular hours. "Ahead" = strictly beyond the entry price in the trade direction; "behind" = every other level.
Open interest, GEX, Fibonacci and 4-hour blocks are NOT used.

## 5. Stop and room (underlying)
- Buffer = 0.03% of entry. Stop distance S = (distance to the nearest level behind) + buffer, held between 0.10% and 0.35% of entry. No level behind: S = 0.35%.
- Room: the nearest level ahead (the target level) must be at least 1.5 x S away, else skip. No level ahead: passes.

## 6. Exits, first one that happens
1. Stock stop at entry -/+ S, ratcheting only in the trade's favour:
   - once the best gain reaches S, the stop moves to at least the entry price;
   - once price reaches the target level, the stop trails 0.5 x S behind the best price;
   - with no target level, once the best gain reaches S, the stop trails 1.0 x S behind the best price.
2. Option stop: bid at 70% of the price paid or lower (down 30%).
3. Option give-back: once the bid has reached 150% of the price paid, sell when the gain falls to half the peak gain or less.
4. Trend flip: direction CHANGES to the opposite side on a completed bar.
5. No progress: 30 minutes after entry the best stock gain has never reached 0.5 x S.
6. Time: 15:30 ET, or 30 minutes before an early close.

## 7. Limits
At most 4 entries a day (both symbols together), 2 open, 1 per symbol; no new entries after 2 losing trades that day (after costs); 15-minute wait after an exit before the same symbol; premium at most $400 per contract; live and option test also apply the $500 SPY/QQQ correlation cap.

## 8. Stage 1: stock history (no option prices)
- Data: the cached `bt38` bars (Alpaca SIP, adjustment=all), SPY and QQQ, 2016-01-04 to 2026-11-25. Days before the previous-month levels exist are skipped.
- Periods: OLDER 2016-2023, RECENT 2024-2026. Both have been seen by earlier studies of related signals, so neither is untouched; forward paper trades are the real holdout.
- Exits used: 1, 4, 5, 6. Exits 2 and 3 and the premium cap and correlation cap need option prices and are NOT in this stage.
- Bar handling: exits 4, 5, 6 act at a bar's open. The stop is then checked against the bar (fill at the stop, or at the open if the bar opens beyond it). Only after surviving the bar do its best price and the ratchet update, so a new stop applies from the next bar.
- Result unit: underlying move in basis points (bp) in the trade direction, minus cost. Cost = 1.0 bp per trade round trip (the `bt38` assumption); 0.3 and 2.0 bp shown for information. This ignores time decay and option spreads, so it is likely KIND to the option version.
- Random control: 500 runs. The trigger is replaced by random events with the same per-bar frequency and call/put mix per symbol and period (frequency counted after the stretch skip). Everything else (levels, stop, room, exits including trend flip, limits) is identical. Fixed seed.
- PASS requires, for the combined SPY+QQQ book at 1.0 bp, in BOTH periods:
  (a) mean net result per trading day (days with no trade count as zero) above 0;
  (b) mean net result per trade above the 97.5th percentile of the 500 random runs.
- Also reported, not part of pass/fail: per symbol, calls and puts separately, win rate, exit reasons, worst day, longest losing run, day-level bootstrap 95% interval, results without the 5 best trades.

## 9. Stage 2: real option prices (from 2024)
Same entries and all exits on Alpaca 1-minute option bars. No historical bid/ask exists, so each fill is charged $0.01, $0.03 and $0.05 per share against the bar price (pass judged at $0.03) plus an assumed $0.05 fee per contract per fill. The live tight-spread filter cannot be tested. Contract: nearest strike, same-day expiry. Periods 2024-2025 and 2026. Same pass tests (a) and (b), in dollars. Needs raw (unadjusted) stock bars and option bars; how it is fetched is recorded when run.

## 9a. Amendment A1 (2026-11-28, written BEFORE any result existed)
Stage 2 runs whatever Stage 1 shows (the approved order was stock history first, then option prices). The rules PASS overall only if BOTH stages pass. A Stage 1 fail cannot be rescued by Stage 2. The files are frozen by SHA-256 in the output (no commit was requested).

## 10. Known differences from live
Live signals and levels come from the free IEX feed (one exchange) and Alpaca daily/weekly/monthly bars; the test uses all-exchange bars. Live checks prices about every 20 seconds, the test uses 1-minute bars. Nothing here is a profit; all test results are hypothetical.
