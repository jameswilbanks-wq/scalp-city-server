# SPY scalper location study (bt50): inside vs outside prior-day value — spec FROZEN 2026-12-05 before any data was read

James, verbatim, 2026-12-05: "is there anything we can learn for our scalping book from this video https://youtu.be/tvERE-Beu2U" (a Chart Fanatics interview with a futures order-flow scalper), then, after Claude listed five ideas and proposed testing the first: "yes, run the study on idea 1".

Idea 1 as the video states it (an unverified claim, from auto-generated captions, read selectively): trade only when the market is OUT of balance (price has left the prior day's value area, in the direction of the trade); inside value the same pattern "keeps getting stopped out"; waiting for imbalance lifts win rate "by at least 20 to 30%". Nothing about it has been tested on our data. The video's trigger (order-flow aggression) is NOT tested here; only the location filter is.

Research only. Reads Alpaca SPY one-minute bars (feed `iex`, the same feed and loader family as bt45); writes kv `bt50` once. No order, book, rule, limit or sizing change. Quantity stays as it is in the live books.

## Question
Do SPY scalper signals that fire OUT of balance WITH their direction (call above the prior-day value-area high, put below the prior-day value-area low) move more in their favour over the frozen 4-minute hold than signals that fire INSIDE prior-day value, by enough that a scalper taking only the first kind would do better, after the stated cost, than the unfiltered scalper?

## Data (frozen)
- SPY 1-minute bars, feed `iex`, adjustment `split`, 2024-03-01 to 2026-12-01 (the bt45 range), ALL regular-session bars 09:30 to 16:00 ET with timestamps in milliseconds (bt45 kept only 09:30 to 11:35; the same paginated pull covers the full day).
- Sessions = days with data up to 2026-12-01. Dev = days before 2026-01-01; holdout = 2026-01-01 and later (bt45's split). Dev and holdout are reported separately and never pooled for a decision. Forward-paper (live `ssc` signals) is not in this run and will be reported separately when it exists.
- Feed note (stated unknown): the live volume profile (`levels_ext.js`) asks for `sip` first and falls back to `iex`; this study uses `iex` volume for both the signal and the profile. IEX is a small share of consolidated volume, so the profile shape may differ from the live one. Not measured.

## Signals and trades (frozen, imported from bt45, not re-implemented)
- Signal = the frozen scalper signal as replayed by `signalsForDay` in `studies/study_spy_signal_count.js` (window 09:45 to 11:30 ET, only before the first missing or invalid minute bar, the halt rule).
- Trades = bt45's `sequence` rules: a trade occupies 4 minutes plus a 3 minute cooldown, at most 6 a day. The FILTERED book is `sequence` re-run on the OUT_WITH signals only (a skipped inside signal frees the slot for a later one); the UNFILTERED book is `sequence` on all signals.

## Location (frozen)
- Prior session = the previous session in the dataset. Profile = `volProfile(bars, priorDay, 960)` from `src/levels_ext.js` (volume at each bar's typical price (h+l+c)/3, bin width max(0.05, round(0.0003 x price / 0.05) x 0.05), 70% value area grown from the POC). VAH and VAL come from the prior session only (no look-ahead). Days where `volProfile` returns null (under 30 bars with volume) or there is no prior session are skipped and counted.
- Class by the close `c` of the signal bar: **OUT_WITH** = call and c > VAH, or put and c < VAL. **OUT_AGAINST** = call and c < VAL, or put and c > VAH. **INSIDE** = VAL <= c <= VAH (both boundaries count as inside).

## Outcome (primary, frozen)
- Gross signed SPY move in cents: entry = open of the bar that STARTS at the signal's end minute m; exit = close of the bar that ends at m + 4 (so the four bars ending m+1 to m+4 must all exist; otherwise the signal is excluded from outcomes and counted, matching the halt rule). signed = (exit - entry) x 100 x (+1 call, -1 put).
- Stated cost assumptions (NOT outcomes): round-trip cost 5.3 cents per contract (44% of the +12c target, from the bt49 spec, ONE recorded session, indicative quotes) and an at-the-money option delta of 0.5. Net dollars per contract = 0.5 x signed - 5.3. Break-even SPY move = 5.3 / 0.5 = 10.6 cents. Gross is always printed beside net. The delta and cost are assumptions; 0DTE gamma and spread changes mean the real figure differs.
- The scalper's actual +12c / -8c option exit is NOT emulated from SPY bars (the mapping is wrong in size and symmetry for 0DTE options); only the time exit is used.

## Primary comparison and pass rule (frozen)
One primary comparison: mean gross signed move of OUT_WITH minus INSIDE, on ALL raw signals (largest n), per period.
**SUPPORTED only if ALL hold:**
1. Dev: the 95% CI of (OUT_WITH - INSIDE) is above 0 (day-clustered bootstrap, 2,000 resamples, seed 50505, percentile interval).
2. Holdout: same sign and a point estimate at least half the dev estimate.
3. Book level, in dev AND holdout: the filtered book's mean net dollars per contract per day, averaged over ALL sessions with a profile (zero-signal days included), is higher than the unfiltered book's.
**Minimum n:** at least 100 signals in each of OUT_WITH and INSIDE in a period, otherwise that period is INCONCLUSIVE (not a fail). Verdict: SUPPORTED (1-3 hold, n ok), NOT SUPPORTED (n ok in dev and any of 1-3 fails; or dev n ok and item 1 fails), INCONCLUSIVE (n too small in dev). Separately and not part of the verdict: whether the filtered book is itself positive per day net of cost (the idea can help without making the scalper profitable).

## Reported, descriptive only (no decisions from these)
Per class and side (call/put), per period: signals, excluded, mean and SD of signed move, standard error, share with signed move > 0, share above the 10.6c break-even, mean net $. OUT_AGAINST. Mean signed move at 1, 2, 3 and 4 minutes. By hour (9, 10, 11). Days skipped and why, signals excluded for hold-window gaps. Control: the same outcome and classes for EVERY minute 09:45 to 11:29 before the first gap, both sides, so a class difference can be compared with what any entry gets (context only; not in the pass rule). Book-level per-day means for filtered and unfiltered, and sequenced trade counts. Output carries SHA-256 of this spec and of the study file.

## Variants (frozen; none added after seeing results, any addition is a new numbered study)
One location definition (prior-day 70% value area), one outcome (4-minute time exit), one primary comparison. Not tested: today's developing value, overnight or two-day composite value, the first-hour range, any other horizon as a decision, option P&L, spreads, the price gate, QQQ, the video's order-flow trigger, live fills at size.

## Not claimed
Results describe the past, not a profit. IEX bars, a cost taken from one session and an assumed delta are stated limits. bt47 found no stock edge at 1 to 10 minute horizons, so "not supported" is the likely outcome and would be reported as plainly as a pass. Any change to a live book needs its own spec and James's explicit yes.
