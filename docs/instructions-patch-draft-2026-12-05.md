# Draft: instruction and context-file improvements (2026-12-05)

James, verbatim: "yes, do the drafts and walk me through how to do number 5" (after Claude listed eight suggestions; the drafts cover items 1, 3, 4, 5 and 8). STATUS 2026-12-05 (James: "apply everything. i have updated render number 5"): sections 1, 2a, 2b, 2d, 2e, 2f, 2g and 3 are APPLIED. (UPDATE: Render filter corrected and read back; 2c applied in the next commit.) Section 2c was HELD: Render's build filter was saved with `docs/**` under Included Paths, which would stop code pushes from deploying; apply 2c only after it is moved to Ignored Paths and a docs-only push is seen not to deploy. ORIGINAL DRAFT NOTE: Nothing below was applied when written: `CLAUDE.md`, `.claude/settings.json` and the docs are unchanged. Apply a section only after James says so. Items 6 (hook friction) and 7 (memory and template cleanup) were not asked for and are not drafted.

## 1. Deny the live-money tools (new file `.claude/settings.json`, project level)

Why: `CLAUDE.md` says "do not connect the Alpaca live connector", but this session lists Alpaca Live MCP and Robinhood order tools as available. A sentence cannot stop a call; a deny rule can. Tool names below were taken from the tools listed in the 2026-12-05 session. After saving, open `/permissions` in Claude Code and confirm the rules show as denied (the rule syntax is the part to verify; a server name alone is meant to cover every tool of that server).

```json
{
  "permissions": {
    "deny": [
      "mcp__claude_ai_Alpaca_Live_MCP",
      "mcp__claude_ai_Robinhood__place_equity_order",
      "mcp__claude_ai_Robinhood__place_option_order",
      "mcp__claude_ai_Robinhood__place_crypto_order",
      "mcp__claude_ai_Robinhood__place_advanced_order",
      "mcp__claude_ai_Robinhood__cancel_equity_order",
      "mcp__claude_ai_Robinhood__cancel_option_order",
      "mcp__claude_ai_Robinhood__cancel_crypto_order",
      "mcp__claude_ai_Robinhood__cancel_advanced_order",
      "mcp__claude_ai_Robinhood__exercise_option",
      "mcp__claude_ai_Robinhood__cancel_option_exercise"
    ]
  }
}
```
Read-only Robinhood tools (quotes, option chains, positions) stay allowed. The Alpaca PAPER tools are not denied (paper orders need James's yes by `CLAUDE.md` rule). `.claude/settings.local.json` already has an allow list; leave it alone. Optional, not drafted: deny Gmail `send_message` / `forward` / `reply` and Drive `share_file`.

## 2. `CLAUDE.md` edits

**2a. Deploy step 2, add at the end:** `Get the time from the Alpaca clock (get_clock), not date: Git Bash reads UTC.`

**2b. Deploy step 4, replace with:** `4. Confirm the Render deploy reached status: live (service srv-dbov0erl550s73avgqp0, workspace tea-d9s84elbedkc73d2q9ig). If the push touched only paths Render ignores (see below), no deploy is expected: say that instead of waiting for one.`

**2c. Replace the "A docs-only push..." bullet (ONLY after James has set the Render build filters, section 5):**
`- Render build filters ignore docs/** and mockups/** (set by James, date). A push that touches only those paths does not redeploy or restart. Manual deploys and env-var changes still do. Studies read their spec from docs/ at runtime on Render (for example studies/study_spy_value_area.js stamps docs/spy-value-area-study-spec.md), so push a spec BEFORE or WITH the code that reads it, never after.`

**2d. Tests bullet:** delete "All 73 files pass as of 2026-12-05 (...)" and write: `Run npm test for the current count (87 files on 2026-12-05). server.js and public/deck.html are CRLF on Windows checkouts, so source-text tests must match \r?\n, not \n.` (keep the csk_path_log CRLF history in docs if wanted).

**2e. New section "Approvals" (what James's short words mean):**
```
## Approvals
- "go" = build it, test it, and push after the close unless he says "now". "push now" = push immediately (check the Alpaca clock; in market hours check open positions first and tell him).
- Mockups, designs and specs are shown for approval before they touch a live page or code.
- A short "yes" answers only the question just asked, not anything wider.
- If a request has two reasonable readings with different results (for example "push": the mockups, or the real page), ask once with the options.
```

**2f. New section "Deck pages":**
```
## Deck pages
- public/deck.html serves three pages (James at /, /son, /gf) through window.__WHO__. Guest pages change only when James says so.
- Restyles go in a layer scoped to body.v3 (added by the page script for James only; &old=1 in the address shows the previous look). test/deck_page.test.js reads from the first <script> in the file, so never add a script tag before the main one.
- Unless RUNBOOK describes a way to view the deck, say "not checked by eye" for any visual change.
```

**2g. New section "Plugins and tools":**
```
## Plugins and tools
- James installs plugins himself with /plugin. Claude may read a repo's README and describe what it would run, but does not install it.
- Plugin skills (ponytail, unslop, watch and others) never override this file: tests, docs, frozen specs, notes and the James-approves rules still apply.
- New files go in src/ (live modules), studies/ (study_*.js), tools/ (run_*_local.js), test/ (*.test.js) and mockups/ (static design mocks, not served). No .js at the repo root except server.js.
```

## 3. Doc fix (item 4, ordering)
Add one line to `docs/README.md`: `DECISIONS.md: newest entry at the bottom. PROJECT_STATE.md: newest entry at the top. (Both are right; do not reorder.)`

## 4. Render build filters (item 5)
Walkthrough is in the chat reply for this request. Settings: Render Dashboard, service `scalp-city-server`, Settings, Build, Build Filters, add Ignored Paths `docs/**` and `mockups/**`. Verified against https://render.com/docs/monorepo-support (build filters are glob paths relative to the repo root; ignored paths win over included paths; manual deploys and config changes always deploy).
