# Study process: from idea to a decision (added 2026-12-06)

James, verbatim, 2026-12-06: "write the study process doc". This page ties together rules that already exist (CLAUDE.md, `IMPROVEMENT_PROCESS.md`, the frozen specs, bt45 to bt50). It adds no new rule. The model for every stage is `spy-value-area-study-spec.md` (bt50) and `studies/study_spy_value_area.js`. If this page and a frozen spec disagree, the spec wins.

Every stage has the same shape: Inputs, Process, Outputs, Gate. Do not start a stage until the gate of the one before it is met.

## Rules that hold at every stage
- Research is read-only: no order, book, rule, sizing or risk-limit change. Paper only.
- Dev and holdout periods stay separate and are never pooled for a decision. A holdout is opened once, for a rule fixed beforehand.
- Report the average over ALL trading days (no-signal days count as zero), with fees and bid/ask or the stated cost, and report historical, out-of-sample, forward-paper and live separately. Never call hypothetical results profits.
- Record every variant tried, failures included. Unknowns are written down as unknowns.

## Stage 1: Idea
- Inputs: a video, article or James's own idea; the notes in `docs/knowledge/`.
- Process: state the claim as the source states it and mark it unverified. Name what will NOT be tested (for example the video's trigger). Check `STRATEGY_REGISTRY.md` and `EXPERIMENT_LOG.md` so an old result is not rerun.
- Outputs: a short proposal to James: the question, the data it needs, the likely cost.
- Gate: James says yes to running a study (bt50: "yes, run the study on idea 1"). A yes to the study is not a yes to any live change.

## Stage 2: Spec, frozen before any data is read
- Inputs: the approved idea.
- Process: write `docs/<name>-study-spec.md`. Sections, in the bt50 order: James's verbatim words; Question (one primary comparison); Data (source, feed, range, dev/holdout split, stated unknowns); Signals and trades (imported from existing frozen code, not re-implemented); Outcome and stated cost assumptions; Pass rule (every condition, minimum sample of 100 per class and period, what counts as INCONCLUSIVE versus NOT SUPPORTED); Reported-but-descriptive items; Variants (frozen; any later variant is a new numbered study); Not claimed. The title line says "spec FROZEN <date> before any data was read".
- Outputs: the spec file, shown to James.
- Gate: James approves the spec. After a result is seen the spec is never edited (a correction is a dated note beside it, or a new study).

## Stage 3: Harness
- Inputs: the frozen spec.
- Process: `studies/study_<name>.js` (local-only runners go in `tools/run_<name>_local.js`). The file's first comment names the spec and the James quote. It reads data only, applies the spec's rules exactly, saves ONE result to kv `bt<NN>`, and stamps the SHA-256 of the spec and of the study file into the result. Pick the next free study number by listing the kv `bt*` keys first (bt36 once collided). Add a test in `test/` and run `node --check server.js` and `npm test`.
- Outputs: the harness and its test; `server.js` launches server-side studies lazily after boot, once.
- Gate: tests pass (show the output). Push the spec BEFORE or WITH the code: a study reads `docs/<spec>.md` at runtime on Render. A push touching only `docs/` deploys nothing; a push with code restarts the server (check open positions first in market hours, see `/deploy`).

## Stage 4: Run
- Inputs: the pushed harness.
- Process: it runs once, read-only. Do not rerun with changed rules to get a better answer; a changed rule is a new study.
- Outputs: kv `bt<NN>` with both periods, the verdict from the frozen pass rule, and the spec and code hashes.
- Gate: the row exists in Supabase (show it).

## Stage 5: Review
- Inputs: the `bt<NN>` row.
- Process: report dev and holdout separately, gross and net, with sample sizes. State the verdict exactly as the spec defines it (SUPPORTED, NOT SUPPORTED, INCONCLUSIVE). Say what is verified, what is assumed, what is unknown. A small sample is descriptive only.
- Outputs: a plain-language summary to James.
- Gate: none; this stage only reports.

## Stage 6: Record
In the same commit: a dated entry in `EXPERIMENT_LOG.md` (failures included); `STRATEGY_REGISTRY.md` if a book's status changes; a `DECISIONS.md` entry with James's words; a row in the `docs/README.md` spec table; an item `{t, change, judge}` in kv `notes`; the `PROJECT_STATE.md` status line.

## Stage 7: Forward test (shadow or paper) — added 2026-12-06
James, verbatim, 2026-12-06: "doing backtesting doesn't really tell you the true story of trading until you run it live. we need to rely less on the backtesting and more on live testing." then "yes add that stage". A backtest is the cheap filter; the forward test is the main evidence.
- Inputs: a rule worth more time: a SUPPORTED backtest, or an option idea where no historical bid/ask exists (there the spec says the backtest is only a quick sanity check and the forward test is the real one).
- Process: write a forward spec BEFORE the run: the frozen rule, the minimum number of trades, the minimum number of weeks, the pass rule (mean net result over ALL trading days, using the bid/ask actually logged at entry and exit, with an interval), and any early-stop rule. A shadow book logs each signal and the real bid/ask at signal and exit with no order (as `openlog` does for open positions); a paper book places paper orders only if James approves that. The rule does not change during the run; a change restarts the count.
- Outputs: a kv log of the forward run, reported separately from historical and out-of-sample results, with the real fills compared against the costs the backtest assumed.
- Gate: the pre-set count is reached, the pass rule is met, and James reviews it. Paper and shadow results are not live-money results: paper fills can be better than real ones, so say so.

## Stage 8: Live change (only if the forward test supports it)
- Inputs: a passed forward test.
- Process: a separate proposal for the live rule: size, limits, broker and account, what could go wrong, how it is stopped. Real-money broker connections follow the hard rules in `CLAUDE.md`.
- Gate: James's explicit yes to that specific change. Nothing reaches `server.js` before it.

## Related
`IMPROVEMENT_PROCESS.md` (Friday review; feeds Stage 1), `RISK_POLICY.md`, `EXPERIMENT_LOG.md`, `STRATEGY_REGISTRY.md`, `RUNBOOK.md`, `/deploy` skill, `docs/README.md` (spec index).
