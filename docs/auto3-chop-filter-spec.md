# AUTO v3 chop filters (`bt61`, forward, read-only): spec FROZEN 2026-12-09

Status: FROZEN 2026-12-09. James, verbatim: "yes to all and push now" (freeze bt60 and bt61). Nobody looked at the data these read before freezing. Never edited after a result is seen (a correction is a dated note beside it, or a new study). No live rule, order, sizing or limit change; a live change needs its own spec and his yes. It reads the saved AUTO v3 trades only: no new logging.

James, verbatim, 2026-12-09: "5. yes" (a chop filter study for AUTO v3) and "yes" (draft the specs).

## Where the idea comes from (one day, so it cannot confirm itself)
On 2026-12-09 AUTO v3 (`auto3k`) made 17 trades for -$106. Ten exits were "level lost" (-$106 together, held seconds), six were "locked" (+$25 together), one "stop" (-$25). Between 10:57 and 11:35 it flipped between puts and calls within minutes (put 10:57, put 10:59, call 11:00, put 11:06, put 11:10, call 11:16, call 11:18, put 11:21, call 11:28, call 11:34, call 11:35). The hypothesis: re-entering soon after a level was lost, or flipping direction within minutes, costs money. Today's trades produced the hypothesis, so today and 12-08 are NOT in the confirmation window.

## Questions
1. Do v3 trades that follow a recent direction flip, or a recent "level lost" exit, do worse than the others?
2. Would skipping them have improved v3's total and per-day result?

## Filters (computed after the fact from the real trade list; frozen once approved; nothing else is tried)
Trades are ordered by entry time within a day. "Previous trade" means the previous v3 trade the same day on the same symbol.
- H0 control: all real v3 trades.
- H1 `flip`: drop a trade if the previous trade was entered 10 minutes or less earlier in the OPPOSITE direction.
- H2 `cooldown`: drop a trade entered 2 minutes or less after the previous trade's exit if that exit reason was "level lost".
- H3 `same level`: drop a trade whose `level` is within 5 cents of a level that already produced a "level lost" exit the same day in the last 15 minutes.
Dropping a trade ignores knock-on effects (a skipped trade could have changed later signals or open limits). That is stated, not modelled. A minimum-hold exit rule is NOT tested here because v3 trades store only entry, peak and exit, not the bid/ask path between; testing it would need a separate approved logging change.

## Window and measures
- Window: trades from 2026-12-10 forward. Read once, after at least 60 v3 trades and at least 5 trading days, whichever is later. Fewer is INCONCLUSIVE.
- Per filter: trades kept and dropped, total P&L, mean per trade, mean per trading day over ALL days (no-trade days count as zero), win rate, exit mix, worst trade, and the P&L of the DROPPED trades alone (what skipping would have saved or cost).

## Decision rule (frozen once approved)
A filter is a CANDIDATE only if the dropped trades' total is negative, the kept set beats the control's mean per trade, and the same holds in both halves of the window (first half and second half by trade order). Otherwise NOT SUPPORTED. Three filters are stated up front, so a candidate is weak evidence and only justifies its own spec and James's yes before any live change. Results are simulated paper fills with bid and ask, not profits.

## Stated unknowns
- Small sample; trades cluster on chop days, so a few days dominate.
- Whether the live "level lost" exit would behave the same with a filter in front is not known.
- AUTO v3's `missed` list (orders not filled) is not included; only trades that filled count.

## Build (after approval only)
`studies/study_auto3_chop.js` (pure, new), a local runner or read-only kv query, `test/auto3_chop.test.js`, results in kv `bt61`, notes item and docs entry. Spec pushed before or with the code that reads it.
