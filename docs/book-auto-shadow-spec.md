# Live book vs the AUTO book: watch-only test. FROZEN: James approved 2026-12-08 ("yes, let's try it"), before any result

James: "can you use the live book to enhance your auto book strategy?", then "yes" to recording. Nothing here changes a trade. A pass only makes a proposal; James decides.

## Data
- Panel snapshots every 5 s, 09:30-16:00 ET: `harness_local/bookpanel/snaps-DATE.jsonl` (price, buyers' share within 30c = "control", tracked walls). Calls: `calls-DATE.jsonl`.
- AUTO book real paper trades, SPY and QQQ, entered 09:30-16:00 ET, from 2026-12-09. Rules in force: AUTO version 4 (2026-12-07). A later AUTO rule change starts a new, separately reported group.
- A trade counts only if a snapshot of its symbol is at most 10 s older than its entry. Count and report the trades left out.

## The three rules (each judged alone)
- B1 wall ahead: skip a call when a sellers' wall is tracked above price at entry; skip a put when a buyers' wall is tracked below. (Walls are tracked only within 30c.)
- B2 control: take a call only when control is 0.55 or higher, a put only when 0.45 or lower; otherwise skip.
- B3 wall breaks: leave a call at the first EATEN buyers' wall after entry, a put at the first EATEN sellers' wall, at the first option bid saved at or after that moment (kv `autosh3:DATE`, the per-trade path of about every 10 s). Only before the book's own exit. No bid within 30 s: trade left as it was, and counted.

## Judging
- Once, at 100 or more counted trades AND 15 or more trading days. No peeking at results before then.
- Dollars per trading day, all recorded days, a day with no trade counts as zero. Fills as the book recorded them (buy at ask, sell at bid). A skipped trade is zero; a freed slot is not refilled.
- A rule passes only if all hold: (a) it beats the unchanged book per day; (b) it still does without its 3 best days of improvement; (c) B1/B2: better than skipping the same number of trades at random, above the 98.3rd percentile of 10,000 draws; B3: the 98.3% lower bound of a day bootstrap of the improvement is above zero. (98.3 because three rules are tried.) Fixed seed.
- Report all three, passes and failures. Hypothetical results are not profits.

## Limits
The saved option path holds 400 points, about 66 minutes: B3 can only act inside it. Report how many trades had path coverage. If the `autosh3` logging is switched off, B3 has no price source.
One computer, one data source, a few weeks of one market. Snapshots are 5 s apart. Days or hours when the panel or OpenD was off drop out, and those may not be random. 100 trades can only show a large effect.
