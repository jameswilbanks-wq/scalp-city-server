# AUTO stop-floor replay (bt46) — spec FROZEN 2026-12-04 before any variant was run
James, 2026-12-04, after the AUTO deep dive (-$225 on 10 trades; both SPY 731 puts were stopped out in about 2m20s at the 0.10% stop floor, $0.73 on SPY): "stop floor". Research only, read-only: runs on this PC from the cached bt38 bars (`harness_local/sig/cache`), no network, no keys, no server, no Supabase, no broker. No live rule changes. Any change to the live floor needs its own yes from James.

## Question
Does raising the AUTO stop-distance floor from 0.10% (live and frozen) to a wider value change the stock-history result of the AUTO rules, and by how much per trade and per trading day?

## What is varied (the ONLY difference between variants)
`auto_rules.js` `K.STOP_MIN` (stop distance floor, % of entry price). Stop distance S = nearest level behind + buffer, held between floor and STOP_MAX (0.35%, unchanged); no level behind gives 0.35%.
- F0 control 0.10% (= frozen version; must reproduce bt39)
- F1 0.15%   F2 0.20%   F3 0.25%
Everything else is identical to bt39: same signal and trigger, same levels, room test (nearest level ahead at least 1.5 x S away, so a wider stop SKIPS more trades; counted and reported), same ratchet, trend flip, no-progress, time exits, same frozen limits (4 entries a day, no new entry after 2 losing trades, 2 open, 15 minute wait), same cost (1.0 bp round trip; 0.3 and 2.0 shown). The live book has no daily limits (James 2026-11-30); this study keeps the frozen limits so the control reproduces bt39, and says so.

## Data and periods
Cached bt38 SIP 1-minute bars, SPY and QQQ, 2016-01 to 2026-11-25, periods OLDER 2016-2023 and RECENT 2024-2026-11-25 (both seen by earlier studies; neither is untouched). Results are reported per period, never pooled.

## Control check (required)
F0 must reproduce bt39 exactly: OLDER 4652 trades, mean -1.28 bp per trade; RECENT 1707 trades, mean -1.55 bp per trade, at 1.0 bp cost. If not, every number is labelled UNVERIFIED.

## Measures (per variant, per period)
Trades, trades per day, trades skipped for room, mean net bp per trading day over ALL days (days with no trade count as zero), mean net bp per trade, win rate, average win and loss, share of trades ended by the stop, mean hold, worst day. Paired difference versus F0 in mean per trading day with a 95% day-resample bootstrap interval (2000 draws, fixed seed). 3 comparisons per period (stated).

## Not tested, stated limits
Option prices, option stop (30%), give-back, break-even, the +100% target, premium cap, correlation cap, the 0DTE time decay, spreads. The stock-history version of the rules already FAILED (bt39), so no variant here is a pass test and no random-entry control is run; this is descriptive: does the floor change the stock-history loss. A variant that looks better here is only a candidate for a separate forward-paper shadow and needs James's explicit yes. Results are hypothetical underlying moves, not profits.

## Forward shadow (added 2026-12-04, logging only; James: "yes" to the forward shadow offered after the bt46 result)
`auto_floor_shadow.js` records, on every REAL auto trade and on live option bids and live stock prices, what the same exits would have done with the stock-stop floor at 0.10% (control), 0.20% and 0.25%. It reuses the live exit function (`auto_live.exitReason`), so only the floor differs; the trend-flip exit is not replayed. A variant whose wider stop fails the room test is recorded as SKIPPED (the trade would not have been taken), never as a result. Fills at the bid, before fees, polled every 10 s. Storage: kv `autosh2:YYYY-MM-DD` only. Kill switch `AUTOFLOORSH=0`. No order path, no rule changed; the live floor stays 0.10%. Read it as forward paper, separate from bt46 (historical). First look: Friday weekly review; no verdict before about 100 trading days. Report average over ALL trading days, per variant, with skipped counts.
