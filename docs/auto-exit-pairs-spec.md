# AUTO exits on matched entries (`bt60`, forward, read-only): spec FROZEN 2026-12-09

Status: FROZEN 2026-12-09. James, verbatim: "yes to all and push now" (freeze bt60 and bt61). Nobody looked at the data these read before freezing. Never edited after a result is seen (a correction is a dated note beside it, or a new study). No live rule, order, sizing or limit change; a live change needs its own spec and his yes. No new logging: it reads the saved books only.

James, verbatim, 2026-12-09: "3. yes" (compare the AUTO exit rules) and "yes" (draft the specs). He also said the AUTO variations exist because "we're trying to find one auto trade that stands out", so the books stay separate and this study does not merge them.

## Why this study and not another replay
The frozen forward shadow `autosh3` (docs/auto-exit-entry-shadow-spec.md) replays exit variants only for the main AUTO book (`autok`), and the saved trades of other books have no bid/ask path to replay. But AUTO v1 (`autok`), AUTO v1a (`auto1ak`) and AUTO v2 (`auto2k`) are fed by the same signal and often enter in the same minute, with different exit rules. That is a natural paired experiment: same entry, different exit. On 2026-12-09 the 11:50 signal made +$62 in `autok` (held 10 minutes) and -$11 and -$6 in `auto1ak` and `auto2k` (cut within 30 seconds); the 14:01 and 14:49 signals lost in all three. One day generated the idea, so today is NOT in the confirmation window.

## Questions
1. On matched entries, does one book's exit rule earn more per trade than another's?
2. Is the difference in winners (let them run) or in losers (cut them)? Is the "cut at $10" exit of v1a really capping losses (today it exited at -$55 and -$28 on two trades)?

## Matching (frozen once approved)
- Data: kv `rec:YYYY-MM-DD` `autok.trades`, `auto1ak.trades`, `auto2k.trades` (and `auto3k` shown separately, not matched, because it has its own level-based entries).
- A pair is two trades in different books on the same day with the same symbol, same option type and entry times within 10 seconds. A trade can be in one pair per partner book. Trades with no partner are listed, not used.
- Windows: pairs from 2026-12-10 forward. Read once, after at least 40 pairs for the A-vs-B comparison and at least 8 trading days, whichever is later. Fewer pairs is INCONCLUSIVE.

## Measures (per book pair, all days, no-trade days count as zero)
Pairs, mean paired P&L difference per trade (book A minus book B, real simulated fills with bid and ask), total, win rate of each book on the pairs, mean hold time, mean peak-over-entry reached, exit reason mix, worst pair, and the share of pairs where the two books' P&L differ by less than $10 (same outcome). Early and late session (before 9:45, after 15:30 ET) reported separately.

## Decision rule (frozen once approved)
- A book's exit rule is a CANDIDATE only if the mean paired difference is positive, a day-clustered bootstrap 95% interval (2,000 resamples, seed 60606) excludes zero, AND the sign is the same in both halves of the window (first half and second half by date). Otherwise NOT SUPPORTED. A candidate only justifies its own spec and James's yes before any live change.
- Reports separate real forward paper results from anything hypothetical. Nothing here is profit.

## Stated unknowns
- Books may have different fill timing, limits or quote reads, so a gap may be a fill difference and not an exit difference. Part of that is visible through entry price differences between matched trades, which are reported.
- Matched pairs are not independent (one market move hits both), hence day-clustered resampling.
- Small sample: v1a and v2 each have only one trading day of trades so far.

## Build (after approval only)
`studies/study_auto_pairs.js` (pure, new), a local runner or a read-only query against kv, `test/auto_pairs.test.js`, results saved to kv `bt60`, notes item and docs entry. Spec pushed before or with the code that reads it.
