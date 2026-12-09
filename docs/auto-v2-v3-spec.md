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

## Change 1, 2026-12-08 about 12:10 ET (James: "yes, let's add it", and the three-walls rule: "you may add it")
Trades from here carry `v: 2` (v3); judge them apart from the three before.
- v3 breaks: an EATEN signal waits 5 s and trades only if price is still at least 2c past the level. Shaped on those three trades, so only later trades test it.
- Stack: 3 or more tracked walls on one side, neighbours at most 10c apart, 15,000+ shares together. (14 separate times in 56 minutes today.)
- v3: price within 10c of a stack is a new signal to trade the hold (buyers = call, sellers = put), at most once a minute per stock and side; control and all limits still apply. No v3 entry toward a stack on the other side.
- v2: no wall-broke exit while a stack on its own side stands. (v2 already refuses to buy toward any wall.)

## Change 2, 2026-12-08 about 12:20 ET (James; v3 only; trades carry `v: 3`)
James: "if it reaches $5 it trails that... that way we always have a min gain of $5", then "yes" to the version below and "Yes, both" to the volume changes. His aim for v3: high volume, in and out quickly for small gains.
- The fixed +6% sell is gone. Once the bid has been up $7 (7c): sell if it falls to +$5, or $3 under the best, whichever is higher. A locked trade has no 2-minute limit (anything still open is sold at 15:55). The $5 is not guaranteed: sold at the bid seen at a 2 s check.
- Not locked: 6% stop and 2 minutes as before. Each trade saves `peakBid`.
- Wall size 3,000 (was 5,000); 10 s between trades (was 60); 100 trades a day (was 30). The -$100 daily stop stays.

## Known limits
A server restart forgets which walls broke, so B3 can miss one. Half days are not special-cased for v3. After a quote rate limit v2/v3 pause 5 minutes.

## Reading the results
Journal keys `auto2k`, `auto3k` in `rec:DATE`. Dollars per trading day over all days, with and without an assumed $0.05 fee per contract per fill, against AUTO on the same days; v3 holds and breaks separately. Simulated limit fills are optimistic: real orders queue. No rule change without James's yes. The watch-only test (`book-auto-shadow-spec.md`) is unchanged.

## Change 3 (2026-12-08 evening, James: "yes on both fixes and push")
- v2: only 3+ stacked walls (the v3 rule) refuse an entry; the single-wall refusal blocked every v2 entry on day one.
- v3: new exit "level lost": sell at the bid when the live book price is 2c beyond the traded wall (or beyond the price at purchase if already further). The 6% stop, profit lock and time exit are unchanged. Trades carry v = 4 and cut.
