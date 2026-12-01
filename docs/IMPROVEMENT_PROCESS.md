# Signal and exit improvement process

Set up 2026-11-29 at James's request. The Friday reminder is a Google Calendar event on James's calendar (no scheduler, no Render cost). James said there was nothing to review yet, so no first review was run. James's choices: improvements are PROPOSED and James approves each one; focus first on sell signals while a position is open and on entry signals; weekly review, plus a manual review whenever James asks.

## Rules that do not change
- Paper only. No strategy, entry/exit, sizing or risk-limit change reaches server.js without James's explicit yes to that specific change (CLAUDE.md).
- The review is READ-ONLY: it reads `scalp.kv` and writes only to docs/ and a `bt*` study key. It places no orders and changes no server code.
- Order validation and risk enforcement stay deterministic code. No language model decides an order.
- Dev and holdout periods stay separate. A holdout is opened once, with James's approval, and only for a rule that was fixed beforehand.
- Report average over ALL trading days (no-trade days count as zero), fees and bid/ask included, and report historical, out-of-sample, forward-paper and live separately. Never call hypothetical results profits.
- Record every variant tried, including failures, in docs/EXPERIMENT_LOG.md.

## Weekly review (Friday after close, or when James asks "run a review")
1. Read docs/PROJECT_STATE.md, then the Supabase `notes` key (it beats the docs).
2. Pull the week's `rec:YYYY-MM-DD` rows and list, per book (main, orbk, orbnk, csk, x9k, fpk, cdrk, autok, sonk, gfk): trades, pnl, exit `reason`, entry and exit times.
3. Sell-signal checks, per book and exit reason (data: `entryAsk`, `exitBid`, `peakBid`, `reason`, `entryT`, `exitT`, plus the minute path in `path:YYYY-MM-DD`):
   - Give-back: `peakBid` versus `exitBid`. How much of the best open profit was returned before the exit?
   - Exit reason mix: which reasons (stop, target, time, guard stop, guard target, manual) produce the losses and the give-backs?
   - Hold time versus outcome.
   - Stops hit and then price recovered (needs underlying bars; use Alpaca bars, read-only).
4. Entry-signal checks: signals taken versus skipped (notes/skip reasons), by level and time of day; outcome by signal type.
5. Write a dated entry in docs/EXPERIMENT_LOG.md: facts found, what is only a hypothesis, sample sizes. Small samples are descriptive only (project minimum: 100 development and 100 holdout trades for any pass/fail claim).
6. If a candidate change looks worth testing, write a pre-registered test spec in docs/ BEFORE running it (rule, dev window, holdout window, success test, costs). Run it on development data only.
7. Send James a one-page proposal for each candidate that survives: the rule, dev results with fees and bid/ask, what it would change, risks, and whether it should run shadow-only first. Do nothing live until he says yes.

## Data
- CLOSED 2026-11-29 (James's yes): `openlog.js` logs bid and ask of every open option position once a minute into kv `path:YYYY-MM-DD` (details: RUNBOOK 2026-11-29). Use it for give-back, trailing-stop and time-exit tests. Data starts the first market day after deploy, so trailing-stop tests wait for enough logged trades (minimum sample below).
- Not covered: the underlying's price path (use Alpaca bars, read-only), stock positions, and the leg quotes of spread books (CSK, CDR).
- No broker-resident stop exists for options at Alpaca; stops live only while the Render process runs (docs/RISK_POLICY.md).
- No historical option bid/ask exists, so option fills in backtests are estimates (docs/auto-trade-spec.md).

## Manual review
James says "run a review". Same steps, covering the period he names (default: since the last review).

## Review log
| Date | Period | Findings in EXPERIMENT_LOG | Proposals sent |
|---|---|---|---|
| 2026-11-30 (James asked) | 11-30, plus all manual days | 2026-11-30 review entry | Auto exit check every 5 s (offered); questions on 15:59 sale of later expiries |
| 2026-12-01 (James asked) | auto, 11-30 and 12-01 (18 trades) | 2026-12-01 AUTO review entry | Candidates only: no entries in the first minutes, a break-even rule once up 15-30%, 5 s checks. None approved |
