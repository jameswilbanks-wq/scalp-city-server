# docs/ index (added 2026-12-05, weekend maintenance)

Start with the core records, in order. Everything else is opened as the task needs. Descriptions are taken from each file's own title line. If this index and a file disagree, the file wins.

## 1. Core records (keep current after every meaningful change)
| File | What it is |
|---|---|
| `PROJECT_STATE.md` | Status and blockers. Read first every session |
| `DECISIONS.md` | Dated decisions, including James's yes/no on each change |
| `STRATEGY_REGISTRY.md` | Every book and strategy: rules, status, run mode |
| `RISK_POLICY.md` | Risk limits, caps, known gaps (no broker-resident option stops) |
| `EXPERIMENT_LOG.md` | Every study and forward-shadow result, including failures |
| `RUNBOOK.md` | How to operate, deploy, and read each book |
| `IMPROVEMENT_PROCESS.md` | Friday weekly-review process. Proposes changes only |
| `REAL_TRADING_PLAN.md` | Real-money plan (paper only until James decides otherwise) |

## 2. Study and build specs (frozen before any result was seen; do not edit after the run)
Study ids (`btNN`) are the saved result keys in Supabase `scalp.kv`.

| Topic | Files |
|---|---|
| AUTO book | `auto-trade-spec.md`, `auto-stop-floor-spec.md` (bt46) |
| CSK call spreads | `csk-order-path-spec.md`, `csk-multiday-study-spec.md` (bt33), `csk-downside-study-spec.md` (bt35), `csk-slot2-study-spec.md` (bt36), `csk-variable-entry-study-spec.md` (bt43) |
| ORB / opening range | `orb-exit-study-spec.md` (bt27), `rb15-expression-study-spec.md` (bt28), `orpb-signal-study-spec.md` (bt29), `sweep-variants-study-spec.md` (bt30) |
| X9 | `x9-exit-study-spec.md` (bt31), `x9-level-exit-study-spec.md` (bt32) |
| GFB gamma fly | `gfb-gamma-fly-spec.md`, `gfb-hold-expiry-proposal.md` |
| Signals and scalper | `dir-signal-study-spec.md` (bt34), `signal-confluence-spec.md` + `signal-confluence-results.md` (bt38), `scalper-signal-count-spec.md` (bt45), `intraday-signal-scan-spec.md` (bt47), `mtz-demand-zone-spec.md` |
| Wheel / Moomoo | `wheel-strategy-draft-2026-12-04.md` (draft), `wheel-study-spec.md` (bt44), `moomoo-migration-spec.md` |
| Manual trades | `overnight-hold-spec.md` |
| Triple RSI | `TRIPLE_RSI_README.md` |

## 3. `knowledge/` (research notes, not rules)
Algo-lines notes and video summaries (`algo-levels.md`, `algo-lines-*`), CSK reviews (`csk-*`), `cvr-spec-2026-12-02.md`, `gex-usage.md`, and two chart-replay image sets (`replay-sample/`, `replay-v2/`).

## Path-stability notes (read before moving anything)
- Dozens of code comments (including in `server.js`) and the study headers cite `docs/<name>-spec.md` by path. Moving a spec means updating those in the same commit.
- The Render cron `triple-rsi-dryrun` runs from the repo root: build `pip install -r requirements-triple-rsi.txt`, start `python -m execution.triple_rsi_paper --once`. The folders `strategies/`, `backtests/`, `execution/`, `config/`, `reports/`, `tests/`, `data/` and the file `requirements-triple-rsi.txt` must stay at the repo root unless the cron's build and start commands are changed in Render first.
- Large local-only data (`harness_local/`, `gfb_data/`, `spy_quotes/`, `.venv-trsi/`, `.playwright-mcp/`) is gitignored and never deployed.
