# docs/ index (added 2026-12-05, weekend maintenance)

Start with the core records, in order. Everything else is opened as the task needs. Descriptions are taken from each file's own title line. If this index and a file disagree, the file wins.

## 1. Core records (keep current after every meaningful change)
| File | What it is |
|---|---|
| `PROJECT_STATE.md` | Status and blockers. Read first every session |
| `DECISIONS.md` | Dated decisions, including James's yes/no on each change |
| `book-panel.md` | Live order book panel, its messages, the deck box and the gamma flip strip |
| `auto-v2-v3-spec.md` | AUTO v2 (book rules) and v3 (quick trades) paper books |
| `manual-limit-orders-spec.md` | DRAFT: limit orders James prices himself in the manual book (simulated, Alpaca paper fill rule); not approved, not built |
| `exit-research-2026-12-10.md` | Web research and own-data audit on how to close out trades (Kaminski-Lo stop-loss theory, published 0DTE ORB, 0DTE retail cost evidence); feeds bt66 and later exit studies |
| `orb-premium-stop-study-spec.md` | bt67 (frozen 2026-12-10): ORB15 premium-stop level (-20/-30/-40/-60/-70/-80%) vs the live -50%, from the bt66 cache |
| `auto-exit-grid-study-spec.md` | bt68 (frozen 2026-12-10): AUTO momentum-fade exits and two removal tests, after bt56/bt57 (which cover AUTO targets and trails) |
| `ocs-backtest-spec.md` | bt71 (frozen 2026-12-11): OCS stop choice (none / back inside the range / 2x credit), modeled 2016-2026 + real cached prices |
| `orb15-2-backtest-spec.md` | bt70 (frozen 2026-12-10): ORB15-2's six live entry models on real option prices 2024-2026 (plus underlying R 2016-2023), each and as a book, vs ORB15 |
| `auto-entry-ideas-2026-12-10.md` | IDEAS ONLY (James: "give me ideas for better entries to save for later"): nine AUTO entry ideas, cheapest first; none tested |
| `live-path-exit-audit-spec.md` | bt69 (frozen 2026-12-10): descriptive audit of live trades on the logged bid/ask paths (kv path:*) |
| `FUTURE.md` | Backlog of ideas James wants built later (not approved to build): day-type book selector (2026-12-11) |
| `orb-exit-grid-study-spec.md` | bt66: ORB15 option-exit grid (arm x give-back trails, fixed takes, half-sales) and momentum-fade exits vs the live exits (frozen 2026-12-10); runner `tools/run_orb_exit_grid_local.js` |
| `profit-target-study-spec.md` | bt56: profit targets vs current ORB15 and AUTO exits (frozen 2026-12-08); brief in `profit-target-study-handoff.md` |
| `auto-trail-study-spec.md` | bt57: tighter trailing exits for AUTO (frozen 2026-12-08) |
| `book-auto-shadow-spec.md` | Frozen watch-only test: live book vs AUTO trades |
| `STRATEGY_REGISTRY.md` | Every book and strategy: rules, status, run mode |
| `RISK_POLICY.md` | Risk limits, caps, known gaps (no broker-resident option stops) |
| `EXPERIMENT_LOG.md` | Every study and forward-shadow result, including failures |
| `RUNBOOK.md` | How to operate, deploy, and read each book |
| `IMPROVEMENT_PROCESS.md` | Friday weekly-review process. Proposes changes only |
| `STUDY_PROCESS.md` | Idea to decision: spec frozen before data, harness, run, review, record, live change (needs James's yes) |
| `REAL_TRADING_PLAN.md` | Real-money plan (paper only until James decides otherwise) |

## 2. Study and build specs (frozen before any result was seen; do not edit after the run)
Study ids (`btNN`) are the saved result keys in Supabase `scalp.kv`.

| Topic | Files |
|---|---|
| AUTO book | `auto-trade-spec.md`, `auto-stop-floor-spec.md`, `auto-exit-entry-shadow-spec.md` (autosh3) (bt46), `auto-direction-filter-spec.md` (bt48) |
| CSK call spreads | `csk-order-path-spec.md`, `csk-multiday-study-spec.md` (bt33), `csk-downside-study-spec.md` (bt35), `csk-slot2-study-spec.md` (bt36), `csk-variable-entry-study-spec.md` (bt43) |
| Exhaustion (EXH) | `exhaustion-spec.md` (three reels, which numbers are ours, what is unknown), `exhaustion-study-spec.md` (bt74, FROZEN 2026-12-12, result NOT SUPPORTED) |
| Crypto 4h (CRY) | `crypto-spec.md` (rule, every variant tried, why no edge is claimed), research in `crypto/` |
| ORB / opening range | `orb-exit-study-spec.md` (bt27), `orb-exit-grid-study-spec.md` (bt66), `orb-stop-volume-study-spec.md` (bt54), `rb15-expression-study-spec.md` (bt28), `orpb-signal-study-spec.md` (bt29), `sweep-variants-study-spec.md` (bt30) |
| X9 | `x9-exit-study-spec.md` (bt31), `x9-level-exit-study-spec.md` (bt32) |
| GFB gamma fly | `gfb-gamma-fly-spec.md`, `gfb-hold-expiry-proposal.md` |
| Signals and scalper | `dir-signal-study-spec.md` (bt34), `bb-squeeze-study-spec.md` (bt51), `cdr-entry-position-study-spec.md` (bt52), `cdr-filter-pricing-study-spec.md` (bt53), `signal-confluence-spec.md` + `signal-confluence-results.md` (bt38), `scalper-signal-count-spec.md` (bt45), `scalper-cost-study-spec.md` (bt49), `spy-value-area-study-spec.md` (bt50), `overnight-baseline-study-spec.md` (draft), `intraday-signal-scan-spec.md` (bt47), `mtz-demand-zone-spec.md` |
| Wheel / Moomoo | `wheel-strategy-draft-2026-12-04.md` (draft), `wheel-study-spec.md` (bt44), `moomoo-migration-spec.md`, `moomoo-cloud-plan-draft-2026-12-06.md` (draft) |
| Liquidation hunter | `liquidation-hunter-study-spec-DRAFT.md` (draft, not frozen), `liquidation-hunter-forward-spec.md` (forward shadow test, FROZEN 2026-12-06) |
| Manual trades | `overnight-hold-spec.md` |
| Triple RSI | `TRIPLE_RSI_README.md` |

## 3. `knowledge/` (research notes, not rules)
Algo-lines notes and video summaries (`algo-levels.md`, `algo-lines-*`), CSK reviews (`csk-*`), `cvr-spec-2026-12-02.md`, `gex-usage.md`, and two chart-replay image sets (`replay-sample/`, `replay-v2/`).

## Code layout (changed 2026-12-05; files moved with `git mv`, history preserved)
| Where | What |
|---|---|
| `server.js` | The only JavaScript at the repo root. Render starts `node server.js` |
| `src/` | Live modules loaded by `server.js`: `engine`, `orb15`, `ai_overlay`, `orderflow`, `signals`, `levels_ext`, `man_alerts`, `hold_overnight`, `openlog`, `csk_orders`, `cdr_pricing`, `cdr_orders`, `gfb_shadow`, `spy_scalp_paper`, and the AUTO modules `auto_rules`, `auto_live`, `auto_shadow`, `auto_floor_shadow` |
| `studies/` | Every `study_*.js` and `study0dte*.js` harness, plus their helpers `orpb.js` and `sweepvar.js`. `server.js` launches the server-side ones lazily after boot, once each, and saves to `scalp.kv` |
| `tools/` | Local-only research runners: `node tools/run_<name>_local.js` (read the gitignored `harness_local/` cache) |
| `test/` | Node tests. `npm test` runs all. `require_paths.test.js` guards the layout |
| repo root, Python | `spy_*.py`, `moomoo_*.py`, `requirements-triple-rsi.txt` and the Triple RSI folders stay at the root (see below) |

**Old names:** older docs, frozen specs, EXPERIMENT_LOG entries and commit messages cite the old root names (for example `study_sig.js`, `engine.js`, `run_scan_local.js`). Add the folder: `study_*` and `study0dte*` are in `studies/`, `run_*_local.js` in `tools/`, every other old root `.js` in `src/`. The frozen specs themselves were not edited.
- `OVERNIGHT_23H.md`: Nasdaq 23/5 overnight session (starts 2026-12-06): verified facts, hours gating test, open-gap log, stock-only overnight ideas (nothing built).

## Path-stability notes (read before moving anything)
- Specs stay in `docs/`: dozens of code comments and study headers cite `docs/<name>-spec.md` by path, so moving a spec means updating those in the same commit (not done; they were not moved).
- `tools/run_*_local.js` hash their input files by repo-relative name (for example `src/auto_rules.js`) into the saved result, so a run after 2026-12-05 records the new names.
- The Render cron `triple-rsi-dryrun` runs from the repo root: build `pip install -r requirements-triple-rsi.txt`, start `python -m execution.triple_rsi_paper --once`. The folders `strategies/`, `backtests/`, `execution/`, `config/`, `reports/`, `tests/`, `data/` and the file `requirements-triple-rsi.txt` must stay at the repo root unless the cron's build and start commands are changed in Render first.
- Large local-only data (`harness_local/`, `gfb_data/`, `spy_quotes/`, `.venv-trsi/`, `.playwright-mcp/`) is gitignored and never deployed.

Ordering: `DECISIONS.md` has the newest entry at the bottom; `PROJECT_STATE.md` has the newest at the top. Both are right; do not reorder.

- `gamma-switch-proposal.md` - live-reacting paper book proposal (2026-12-08, not built). `goal-400-a-day-2026-12-08.md` - bot-book daily goal analysis.
