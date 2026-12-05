# Scalp City — working rules for Claude Code

Node paper-trading server (`server.js`) on Render, journal in Supabase `scalp.kv`. Paper trading only. James approves every strategy or trading-logic change.

## Read first, every session
1. `docs/PROJECT_STATE.md` (status, blockers), then `docs/DECISIONS.md`. Open the others as the task needs: `STRATEGY_REGISTRY.md`, `RISK_POLICY.md`, `EXPERIMENT_LOG.md`, `RUNBOOK.md`. `docs/README.md` indexes every doc and lists the path constraints to check before moving files.
2. Supabase `scalp.kv` key `notes` (project `rmktbayxhplkuonifxfw`): newest strategy changes. It beats the docs when they disagree.
3. Facts about the world (prices, broker rules, who holds what) get looked up, not recalled.

## Hard rules
- Paper only. Never place orders on the Robinhood account or the Alpaca live account. Do not connect the Alpaca live connector in this environment.
- Moomoo (James 2026-11-30, until further notice): paper only. Never unlock trading, select a real account, make OpenD reachable from outside this computer, or save Moomoo passwords or full account numbers.
- No strategy, entry/exit, sizing or risk-limit change without James's explicit yes. Research and backtests are read-only unless he approves otherwise.
- Never claim a test passed, a deploy is live, or an order executed without showing the evidence (command output, Render deploy status, Supabase row).
- Never put secrets in code, docs, commits, chat or Supabase. They live only in Render environment variables and local env vars. Never echo a key.
- Order validation and risk enforcement stay deterministic code. No language model is ever the sole authority for an order decision (the CDR AI overlay is shadow-log only).
- Backtests: report historical, out-of-sample, forward-paper and live results separately. Include fees and bid/ask. Record every variant tried, including failures. Dev and holdout periods stay separate. Never call hypothetical results profits.
- Report the average over all trading days. Explain plainly, separate verified facts from assumptions and unknowns.

## Deploy procedure (push to `main` = auto-deploy, ~1 min restart)
1. `node --check server.js` and run the relevant `node test/<name>.test.js` files.
2. During market hours (9:30-16:00 ET), first check no book has an open position: main `pos`, `orbk.open`, `orbnk.open`, `csk.open`, `x9k.open`, `fpk.open`, `cdrk.open`, `mank.open` (James's manual trades), `autok.open` (AUTO), `sonk.open` and `gfk.open` (guest books) in today's `rec:YYYY-MM-DD` row. The server's heartbeat log line has an `open` count for each of these. Soft rule: if one is open, tell James before pushing. Get the time from the Alpaca clock (`get_clock`), not `date`: Git Bash reads UTC.
3. Commit with a clear message, push to `main`.
4. Confirm the Render deploy reached `status: live` (service `srv-dbov0erl550s73avgqp0`, workspace `tea-d9s84elbedkc73d2q9ig`). If the push touched only paths Render ignores (see the build-filter note below), no deploy is expected: say that instead of waiting for one.
5. Add an item to the Supabase `notes` key after any strategy or code change, and update the relevant `docs/` files in the same commit.
- Render build filters ignore `docs/**` and `mockups/**` (James set them 2026-12-05; read back from the service). A push that touches only those paths does not redeploy or restart, and no deploy is expected. Anything else (including `CLAUDE.md`, `.claude/`, `test/`) does deploy. Manual deploys and env-var changes also restart. Studies read their spec from `docs/` at runtime on Render (for example `studies/study_spy_value_area.js` stamps `docs/spy-value-area-study-spec.md`), so push a spec BEFORE or WITH the code that reads it, never after.
- Render env-var changes (`update_environment_variables`) need `workspaceId` and also restart the server. There is no tool to read current values, so set values explicitly rather than trusting code defaults.

## Approvals
- "go" = build it, test it, and push after the close unless he says "now". "push now" = push immediately (check the Alpaca clock; in market hours check open positions first and tell him).
- Mockups, designs and specs are shown for approval before they touch a live page or code.
- A short "yes" answers only the question just asked, not anything wider.
- If a request has two reasonable readings with different results (for example "push": the mockups, or the real page), ask once with the options.

## Deck pages
- `public/deck.html` serves three pages (James at `/`, `/son`, `/gf`) through `window.__WHO__`. Guest pages change only when James says so.
- Restyles go in a layer scoped to `body.v3` (added by the page script for James only; `&old=1` in the address shows the previous look). `test/deck_page.test.js` reads from the first `<script>` in the file, so never add a script tag before the main one.
- Unless `docs/RUNBOOK.md` describes a way to view the deck, say "not checked by eye" for any visual change.

## Plugins and tools
- James installs plugins himself with `/plugin`. Claude may read a repo's README and describe what it would run, but does not install it.
- Plugin skills (ponytail, unslop, watch and others) never override this file: tests, docs, frozen specs, notes and the James-approves rules still apply.
- Live-money tools (Alpaca Live MCP, Robinhood order, cancel and exercise tools) are denied in `.claude/settings.json`. Do not remove those rules without James's explicit yes.
- New files go in `src/` (live modules), `studies/` (`study_*.js`), `tools/` (`run_*_local.js`), `test/` (`*.test.js`) and `mockups/` (static design mocks, not served). No `.js` at the repo root except `server.js`.

## Records (`docs/`)
Keep these current after meaningful changes: PROJECT_STATE, DECISIONS, STRATEGY_REGISTRY, RISK_POLICY, EXPERIMENT_LOG, RUNBOOK. Edit in place, dated entries. If a note exists only in Supabase or only in a doc, fix that.

## Pointers
- Signal and exit improvement: follow `docs/IMPROVEMENT_PROCESS.md` (weekly review on Fridays after close, or on James's request). It proposes changes only; nothing goes live without James's yes to that specific change. Open-position bid/ask path is in kv `path:YYYY-MM-DD`.
- Saved studies live in `scalp.kv` as `bt*` keys; study harnesses are `studies/study_*.js`, run server-side after boot and saved once (launched lazily from `server.js`). Code layout (2026-12-05): `server.js` is the only JS at the repo root; live modules are in `src/`, study harnesses in `studies/`, local research runners in `tools/` (`node tools/run_<name>_local.js`). `test/require_paths.test.js` fails if any relative `require` path breaks or a stray `.js` appears at the root. Older docs and commit messages cite the old root names.
- Tests are plain Node scripts: `node test/<name>.test.js`. `npm test` (`test/run_all.js`) runs all of them and exits 1 on any failure; `npm test orb` runs only files whose name contains "orb". Run `npm test` for the current count (87 files on 2026-12-05). `server.js` and `public/deck.html` are CRLF on Windows checkouts, so source-text tests must match `\r?\n`, not `\n` (`csk_path_log.test.js` was fixed for this).
- Known gap: no broker-resident stop exists for options at Alpaca, so stops exist only while the Render process runs (see `docs/RISK_POLICY.md`).
