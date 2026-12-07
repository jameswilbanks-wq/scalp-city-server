# AUTO exits and late entries: forward shadow (autosh3): spec FROZEN 2026-12-07

Status: FROZEN 2026-12-07. James, verbatim: "approved as written, build it". No live rule, order, sizing or limit changes. A live change would need its own spec and his yes.

James, verbatim, 2026-12-07: "ok analyse auto again. another rough day." then "yes, draft that spec". Today: 9 real auto trades, -$144 (simulated fills). Six trades that peaked 18-35% above the price paid were sold at break-even for a net -$24; three option stops cost -$120; four trades opened after 14:45 lost a net -$91.

## Why forward, not a replay
The hypotheses below come from today's trades, so today cannot confirm them. The saved auto trades keep only entry, peak, exit and reason; the bid/ask path between them is not stored (checked 2026-12-07: no `path:` rows for the auto book), so the exit variants cannot be replayed from history. Therefore: a forward shadow that records every real auto trade's quote path and what each variant would have done, using the same mechanism as the stop-floor shadow (`auto_floor_shadow.js`, kv `autosh2`).

## Questions
1. Does the break-even exit (live: once the bid has been up 15%, sell when it falls back to the price paid) cost more than it saves?
2. Do late entries, or entries soon after an option stop, lose money compared with skipping them?

## Exit variants (replayed by the shadow on each real trade; the only difference between variants)
All other live exits are unchanged and replayed with the live function `auto_live.exitReason` (+100% target, time, option stop 30%, give-back, stock stop with ratchet, no-progress). The trend-flip exit is not replayed (as in autosh2). Fills at the bid, before fees.
- E0 control: live rules (break-even arm 15%, exit at the price paid). The shadow's own error is E0 vs the real trade.
- E1: no break-even exit.
- E2: break-even arm 30% (instead of 15%), exit at the price paid.
- E3: break-even arm 15%, exit when the bid falls to 90% of the price paid (a 10% band instead of zero).

## Entry variants (computed from the real trade list after the fact; no replay needed)
- G0 control: all real entries.
- G1 `late`: drop any real trade entered at or after 15:30 ET.
- G2 `after stop`: drop any real trade entered within 30 minutes after an 'option stop' exit (either symbol).
Dropping a trade ignores knock-on effects (a skipped trade could have changed later signals or open-position limits). That is stated, not modelled.

## Logging added (frozen, logging only)
For every real auto trade the shadow stores the path: time, option bid, option ask and stock price every 10 s while open (hard cap 400 points per trade), plus entry and exit rows. Any later variant can then be replayed without another shadow. Storage: kv `autosh3:YYYY-MM-DD` only. Kill switch `AUTOEXITSH=0`. No order path: it is handed a quote reader, a stock reader, levels, the key-value store and a clock, and nothing else. Nothing reads its output to decide anything.

## Measures (per variant, forward trades only)
Trades, total P&L, mean per trade, mean per trading day over ALL days (days with no trade count as zero), win rate, share of exits by reason, worst trade, and the paired difference versus the control in total P&L. Early-session entries (7:30-9:25 ET) and the 16:00-16:15 exits are reported separately and not pooled with the regular session. Each trade's real result, E0 result and the E0-minus-real difference are shown, so the shadow's error is visible.

## Run and decision rule (frozen)
- Window: from the first regular session after the push until at least 40 real auto trades are recorded and at least 5 trading days have passed, whichever is later. Read once at the end, not daily.
- A variant is a CANDIDATE only if, over the window, its total P&L beats the control's by more than the control's own error (sum of |E0 - real|) AND it beats the control in both halves of the window (first half and second half by trade order). Otherwise NOT SUPPORTED. Fewer than 40 trades is INCONCLUSIVE, not a pass.
- Seven comparisons (E1, E2, E3, G1, G2, plus both halves) are stated up front. A candidate is only a candidate: it justifies its own spec and James's explicit yes before any live change. Results are simulated paper fills and are not profits.

## Stated unknowns
The shadow polls every 10 s while the live book checks every 5 s, so small timing differences are expected. The sample is small and the days are correlated (one market day moves every trade). Quotes can be stale or wide, especially near the close and in the early session. No fee model beyond what the live book uses.

## Build (after approval only)
`src/auto_exit_shadow.js` (new, modelled on `auto_floor_shadow.js`), one block in `server.js`, a test that E0 reproduces the live exit function on stubbed paths and that each variant differs only in its parameter, docs, notes. The push restarts Render (check open positions first).
