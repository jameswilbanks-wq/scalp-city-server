# Scalp City — working rules for Claude Code

Node paper-trading server (`server.js`) on Render; journal in Supabase `scalp.kv` (project `rmktbayxhplkuonifxfw`). Paper trading only. James approves every strategy or trading-logic change.

## Read first, every session
1. `docs/PROJECT_STATE.md` (newest entry at the top), then the latest entries of `docs/DECISIONS.md` (newest at the bottom). Open `STRATEGY_REGISTRY.md`, `RISK_POLICY.md`, `EXPERIMENT_LOG.md`, `RUNBOOK.md` as the task needs. `docs/README.md` indexes every doc and lists the path constraints to check before moving files.
2. Supabase `scalp.kv` key `notes`: newest strategy changes. It beats the docs when they disagree.
3. Facts about the world (prices, broker rules, who holds what) get looked up, not recalled.

## Hard rules
- Paper only. Never place orders on the Robinhood account or the Alpaca live account. Live-money tools are denied in `.claude/settings.json`; do not remove those rules without James's explicit yes.
- Moomoo (James 2026-11-30, until further notice): paper only. Never unlock trading, select a real account, make OpenD reachable from outside this computer, or save Moomoo passwords or full account numbers.
- Moomoo cloud (James 2026-12-06, plan `docs/moomoo-cloud-plan-draft-2026-12-06.md`): paper only. The Moomoo client may call only the sim-trade and quote endpoints. Never request or use a token that can reach a real account, never save a Moomoo password, token or account number outside the Render env var James sets, never unlock trading. Phase 0 (read-only token, no orders) is allowed; every later phase needs James's yes.
- No strategy, entry/exit, sizing or risk-limit change without James's explicit yes. Research and backtests are read-only unless he approves otherwise.
- Never claim a test passed, a deploy is live, or an order executed without showing the evidence (command output, Render deploy status, Supabase row).
- Never put secrets in code, docs, commits, chat or Supabase. They live only in Render environment variables and local env vars. Never echo a key.
- Order validation and risk enforcement stay deterministic code. No language model is ever the sole authority for an order decision (the CDR AI overlay is shadow-log only).
- Backtests: report historical, out-of-sample, forward-paper and live results separately. Include fees and bid/ask. Record every variant tried, including failures. Dev and holdout periods stay separate. Never call hypothetical results profits.
- Report the average over all trading days. Explain plainly, separate verified facts from assumptions and unknowns.

## Deploy (push to `main` = auto-deploy, ~1 min restart; full checklist: `/deploy`)
1. `node --check server.js` and the relevant tests (`npm test`; `npm test orb` runs files whose name contains "orb").
2. 9:30-16:00 ET: get the time from the Alpaca clock (`get_clock`), not `date` (Git Bash reads UTC). Check no book has an open position: today's `rec:YYYY-MM-DD` row (`pos`, and `.open` of orbk, orbnk, orb2k, ocsk, gpfk, gfdk, csk, x9k, fpk, cdrk, mank, autok, auto1ak, auto2k, auto3k, gswk, am9k, exhk, sonk, and kv `cry` `open[]` and kv `crd` `open[]` (crypto books, 24/7, state not in the rec row), gfk; a missing key means none), plus the SPY scalp books `ssc`, `ssc2`, `ssc3`, `ssc3q` (heartbeat log `open` counts). If one is open, tell James before pushing.
3. Commit with a clear message, push to `main`.
4. Confirm Render `status: live` (service `srv-dbov0erl550s73avgqp0`, workspace `tea-d9s84elbedkc73d2q9ig`). Build filters ignore `docs/**` and `mockups/**` (set and verified 2026-12-05): a push touching only those paths deploys nothing, so say that instead of waiting. Everything else deploys, including `CLAUDE.md`, `.claude/`, `test/`.
5. After any strategy or code change add an item `{t, change, judge}` to the `items` array of kv `notes`, and update the relevant `docs/` files in the same commit. Studies read `docs/<spec>.md` at runtime on Render, so push a spec BEFORE or WITH the code that reads it.
- Env vars: `update_environment_variables` needs `workspaceId` and restarts the server. `list_environment_variables` shows names only, never values, so set values explicitly rather than trusting code defaults.

## Approvals
- "go" = build it, test it, and push after the close unless he says "now". "push now" = push immediately (check the Alpaca clock; in market hours check open positions first and tell him).
- Mockups, designs and specs are shown for approval before they touch a live page or code.
- A short "yes" answers only the question just asked, not anything wider.
- If a request has two reasonable readings with different results, ask once with the options.

## Plugins
- James installs plugins himself with `/plugin`. Claude may read a repo's README and describe what it would run, but does not install it.
- Plugin skills never override this file: tests, docs, frozen specs, notes and the James-approves rules still apply.

## Layout and tests
- `server.js` is the only `.js` at the repo root. New files: `src/` (live modules), `studies/` (`study_*.js`), `tools/` (`run_*_local.js`), `test/` (`*.test.js`), `mockups/` (static mocks, not served). `test/require_paths.test.js` guards this.
- Studies are saved as kv `bt*` keys and launched lazily from `server.js`. Process from idea to decision: `docs/STUDY_PROCESS.md`.
- `server.js` and `public/deck.html` are CRLF on Windows checkouts, so source-text tests must match `\r?\n`, not `\n`. When writing that text from a Python heredoc, backslashes turn into real CR/LF: write it from a script file.
- Windows: use `python`, not `python3`. The GateGuard hook denies the first creation of a new file until a Grep or Glob ran in an earlier call.
- Signal and exit improvement: `docs/IMPROVEMENT_PROCESS.md` (proposes only; nothing goes live without James's yes). Open-position bid/ask path is in kv `path:YYYY-MM-DD`.
- Deck page rules are in `public/CLAUDE.md`.
- The Books tab shows a card for every LIVE book and lists paused and retired books at the bottom (James 2026-12-10); the status comes from `rosterOut` in `server.js`, so a new book also needs a line there.
- Every new paper book gets a scoreboard card on the deck and a Books-page card in the same commit (James 2026-12-10: "make sure and add scoreboard cards for any new book"), display only, in the shape of the ORB15 card (`orbOut`/`orbScore`, ORB15-2: `orb2Out`/`orb2Score`), with its own card test. Add the book's key to the deploy open-position check above too.
- Known gap: no broker-resident stop exists for options at Alpaca, so stops exist only while the Render process runs (see `docs/RISK_POLICY.md`).
