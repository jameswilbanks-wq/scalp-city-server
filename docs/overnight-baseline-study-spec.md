# SPY / QQQ close-to-open baseline study — spec DRAFT 2026-12-05 (not frozen, no data read, nothing run)

James, verbatim, 2026-12-05: "1. yes 2. yes". Item 1 was Claude's proposal to "write the dividend adjustment and the 20-21 vs 21+ split into the baseline study spec (a spec only)". The study itself is item (b) of the order proposed in `docs/OVERNIGHT_23H.md` ("baseline close-to-open study with a frozen spec"). THIS FILE IS A SPEC ONLY: it will be frozen (committed with its SHA-256 before any code or data) only after James reviews it and says go. Until then nothing here is run.

Origin: the overnight drift book idea (long SPY or QQQ from the close to the next open). The close-to-open effect is documented in the literature (Lou, Polk, Skouras, JFE 2019, and a 2026 SPY follow-up) but we found no net-of-cost or post-publication result, so it is a HYPOTHESIS here, not a finding. bt47 found no stock edge at 1 to 10 minute horizons and bt49 found costs dominate fast trading; a once-a-day hold is the only cost-feasible shape.

Research only. Read-only on Alpaca history. No order, book, rule, limit or sizing change. No book is built from this study; a shadow book needs its own spec and James's explicit yes.

## Question
On regular-session history (the old regime, before the Nasdaq 23/5 session starts on 2026-12-06), what is the average close-to-open (overnight) return of SPY and QQQ versus the open-to-close (intraday) return, total-return basis, over ALL trading days, and does a long-only overnight hold keep a positive average after stated costs in both a development period and a holdout period?

## Data (frozen when this spec is frozen)
- Alpaca daily bars for SPY and QQQ, `adjustment=all` (split AND dividend adjusted: the TOTAL-RETURN basis), and the same bars with `adjustment=raw`. Feed `sip` if our key can read it for history, else `iex` (flagged in the output: IEX daily open and close are IEX's own prints, not the official auctions, so the overnight leg is only an approximation). The feed used is printed.
- DIVIDEND ADJUSTMENT (why it is in the spec): SPY and QQQ pay dividends and the price drops by about the dividend on each ex-date morning. A raw close-to-open return is biased down by that amount on ex-dates and a raw open-to-close return is unaffected, so unadjusted numbers would understate the overnight leg and misstate the split between the two legs. PRIMARY = `adjustment=all`; the raw series is reported beside it and the difference is shown as the dividend effect, never hidden. Alpaca also assigns an overnight fill the NEXT trade date and an overnight buy on an ex-date gets no dividend (Alpaca 24/5 docs); this matters for any future live design, not for this historical study, and is noted so it is not forgotten.
- Range: 2016-01-04 to 2026-12-04. Dev = days before 2024-01-01; holdout = 2024-01-01 and later. Dev and holdout are never pooled for a decision. Forward-paper (a future shadow book) is not part of this study and is reported separately when it exists.
- Close-to-open return for day t = open(t) / close(t-1) - 1, using consecutive TRADING days from the data (weekends and holidays included in the overnight gap: a Friday close to Monday open is one overnight observation, labelled as such). Intraday return = close(t) / open(t) - 1.

## Costs (stated assumptions, not measurements)
- Base: round trip = 2 cents per share (1 cent each way) of the share price, about 0.3 basis points at current prices. Stress: 5 basis points per round trip. Both are printed. Neither comes from a measured overnight quote; the real figure needs the recorder data below. A once-a-day book pays the round trip once per day.
- Net return per day = close-to-open return - round-trip cost (in basis points). Gross is always printed beside net.

## Primary comparison and pass rule (to be frozen)
Primary: mean close-to-open total-return net of the BASE cost, in basis points per trading day, averaged over ALL trading days in the period (not only days a rule would trade), per symbol, dev and holdout separately, with a moving-block bootstrap (block 5 days, 2,000 resamples, a fixed seed written into the frozen spec) 95% interval.
SUPPORTED only if, for a symbol: dev mean net > 0 with the 95% lower bound > 0; holdout mean net > 0 with a point estimate at least half the dev estimate; and the net mean is still > 0 at the 5 bp stress cost in both periods. Minimum n: 1,000 dev days and 500 holdout days, else INCONCLUSIVE. Not a pass: the intraday leg being negative (context only). "Supported" would mean a hypothesis worth a shadow book, not a profit, and not a result for the new 23/5 regime.

## Reported, descriptive only
Mean, median, SD, share of positive days for both legs; by weekday (Monday's overnight includes the weekend); by year; split of the dividend effect (raw vs adjusted); the worst 1% of overnight days; the buy-and-hold total return over the same period for context. Every variant tried is listed, including failures; none is added after seeing results (a new variant is a new numbered study).

## Recorder data (separate, later, NOT part of the return study)
Two record-only recorders now collect real quotes: `ovn:YYYY-MM-DD` (overnight 20:00 to 04:00 ET, `src/overnight_rec.js`) and `ext:YYYY-MM-DD` (pre-market 04:00 to 09:25 and after-hours 16:00 to 20:00, `src/extended_rec.js`, built 2026-12-05). When at least 20 sessions exist they are used ONLY to price execution (spreads, quote age, availability), never to compute strategy returns. Frozen analysis rules for them:
- SPLIT the overnight hours: 20:00 to 21:00 ET (the exchanges are paused, only the ATS venues trade) is analysed SEPARATELY from 21:00 to 04:00 (Nasdaq and the other NMS exchanges join on 2026-12-06). Pooling the two would hide the change.
- Report pre-market, after-hours and the two overnight parts separately; `iex` and `sip` rows separately (IEX is one venue's book, not the national best bid and offer; sip rows exist only if the probe showed our key can read them); median, 90th percentile and the share of minutes with spread <= 2 cents and <= 5 cents, per symbol and per session; quote age and the share of minutes with no valid quote.
- The first session proves nothing. No cost number replaces the base assumption above before 20 sessions, and the new regime has no history, so no backtest can cover it.

## Not claimed
Nothing about the 23/5 regime. No short-horizon edge. No claim that the literature effect survived publication or costs. IEX-versus-official-auction price differences if `sip` history is unreadable. Results describe the past, not a profit. Any change to a book needs its own spec and James's explicit yes.
