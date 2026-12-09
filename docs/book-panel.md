# Order-book panel (manual trading only)

James, 2026-12-08: "yes build it. opend is open." Idea from an Instagram reel (@capitalzeroone) about reading the order book at a level; the reel gives no rules or results. Every definition below is our own choice and is **not tested**.

- Run: `python tools/book_panel.py`, open http://127.0.0.1:8765. Test: `--selftest`. Needs OpenD open and logged in on the same PC.
- Quote connection only. No trade connection, no orders, nothing sent to Render or Supabase. Changes no book or rule.
- Price is grouped into 5 cent bands; price = midpoint of best bid and ask. Crossed books are ignored.
- **Large:** within 30c, at least 3x the median band on its side, for 10 s.
- **Pulled:** down to under 30% of its peak while price is more than 5c away, for 1 s.
- **Holding:** price within 3c for 5 s, not through, at least 50% of peak still there.
- **Eaten:** price through the band for 1 s.
- A 5 s gap in updates forgets all walls. Calls only 09:30-16:00 ET weekdays (holidays and half days not handled).
- Calls are appended to `harness_local/bookpanel/calls-YYYY-MM-DD.jsonl` (this PC only, gitignored).
- Trades are not used (the Moomoo stock trade feed carried about half the volume on 2026-11-30), so "eaten" does not prove the shares traded.
- Settle the thresholds before grading any calls; a changed threshold starts a new sample.

## Action messages (James approved 2026-12-08)
Display only; the triggers above and the call log are unchanged. **Untested ideas, not advice.** Buyers' wall holding = BUY OPPORTUNITY; sellers' holding = PUT OPPORTUNITY; sellers' eaten = BREAKOUT: BUY SIDE; buyers' eaten = SUPPORT BROKE; buyers' pulled = FAKE FLOOR: DO NOT BUY; sellers' pulled = FAKE CEILING: NO PUTS. Large walls are labelled SUPPORT or CEILING. The message guide is collapsed at the top of the page.

## Side in control (James, 2026-12-08)
Buyers' share of all resting shares within 30c of price, averaged over 10 s. 45-55% = EVEN (grey); beyond that green (buyers) or red (sellers), darkest at 75% or more. It counts waiting orders, which can be cancelled; it does not use trades. Untested. Recorded with each logged call (`control`). Hidden outside regular hours.

## On the trade deck (James, 2026-12-08)
A collapsible "Live book" box on James's light page only (not `/son`, `/gf`, `&old=1` or narrow screens) frames `http://127.0.0.1:8765/?mini`. The data stays on the PC; Render serves only the empty box. Works only on the PC running the panel, after Chrome's one-time "access apps on this device" permission (not yet verified on the deck).

## Gamma flip strip (James approved 2026-12-08)
On James's deck page, above the Live book: SPY and QQQ above or below the estimated flip, the GEX put and call walls, and the time of the reading. The Live book tags the flip price "GAMMA FLIP" (the deck passes it in the frame address after `#`). Same numbers and method as the level line (`src/levels_ext.js`: dealers assumed opposite to customers long calls and short puts, often wrong; strikes within 6%, expiries within 7 days). Gamma is now also read 08:00-09:30 ET on weekdays. kv `gex:YYYY-MM-DD` keeps the first pre-open and first in-session reading for SPY and QQQ (log line `gex_day`). Display and logging only; **untested**. To test later: do days that open below the flip have a wider range than days above it, compared on all days.

## Recording (2026-12-08)
During 09:30-16:00 ET the panel saves `snaps-DATE.jsonl` every 5 s per stock, used only by the watch-only test in `book-auto-shadow-spec.md`.

## Stacks (James approved 2026-12-09, log only)
3+ walls on one side, neighbours at most 10c apart, 15,000+ shares together (same as AUTO v2/v3). The panel labels it on the book and logs how it ended and where price went 1, 5 and 15 minutes later: file stacks-DATE.jsonl here, and kv `stack:DATE` on the server. Nothing reads it for trading. Needs a panel restart to start.
