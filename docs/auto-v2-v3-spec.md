# AUTO v2 and v3: live-book paper books (James approved 2026-12-08, "build both")

Paper only, simulated fills, no broker order. AUTO (v1) is unchanged. Untested; forward paper is the only evidence. Both follow the AUTO switch on James's page and are off when it is off. `BOOKAUTO=0` in Render turns both off.

## Book feed
`tools/book_panel.py` on James's PC posts SPY and QQQ price, "control" (buyers' share of shares within 30c, 10 s average), tracked walls and new HOLDING/EATEN calls every 2 s to `POST /api/bookfeed`, header `x-feed-key` = `BOOK_FEED_KEY`. Older than 8 s = no book: no new v2 or v3 entry, and the v2 wall exit waits. All other exits keep working.

## v2: AUTO plus three book rules
Same signals, plan, contract, hours (regular session only), exits, cooldown and $400 limit as AUTO (its own $500 SPY+QQQ cap, not shared with AUTO; no 7:30-9:25 entries; anything open is sold at 15:59, not 16:14), with:
- B1: no call with a sellers' wall tracked, no put with a buyers' wall tracked.
- B2: call only if control >= 0.55, put only if <= 0.45.
- B3: sell a call when a buyers' wall is EATEN after entry, a put when a sellers' wall is.

## v3: quick small wins
- Signal: a HOLDING or EATEN call, wall peak 5,000+ shares, 5 s old at most. Buyers holding or sellers eaten = call; the reverse = put. Control must agree (B2 numbers).
- 09:45-15:00 ET. One open or pending order at a time. 60 s between. 30 filled entries a day. No more after the day's closed result is -$100 or worse.
- Contract: same-day, about $1 in the money, bid-ask at most $0.02, premium at most $400, 1 contract.
- Buy: limit at the middle (rounded down to the cent). Filled only if the ask comes down to it within 10 s, else cancelled.
- Target: resting sell at +6% of the fill; counts only when the bid reaches it.
- Stop: bid down 6% from the fill, sell at the bid. Time: 120 s, sell at the bid.
- Also recorded: `mktPnl` (bought at the ask at the signal, sold at the exit bid), and for unfilled orders the same after 120 s (`missed`).

## Known limits
A server restart forgets which walls broke, so B3 can miss one. Half days are not special-cased for v3. After a quote rate limit v2/v3 pause 5 minutes.

## Reading the results
Journal keys `auto2k`, `auto3k` in `rec:DATE`. Dollars per trading day over all days, with and without an assumed $0.05 fee per contract per fill, against AUTO on the same days; v3 holds and breaks separately. Simulated limit fills are optimistic: real orders queue. No rule change without James's yes. The watch-only test (`book-auto-shadow-spec.md`) is unchanged.
