---
name: deploy
description: Push scalp-city-server changes to main and confirm the Render deploy. Use when James says go, push, or push now.
---

# Deploy checklist

James: "go" = build, test, push after the close. "push now" = push immediately.

1. `node --check server.js`; run the relevant `node test/<name>.test.js` files (or `npm test`).
2. Get the time from the Alpaca clock (`get_clock`), not `date`. If 9:30-16:00 ET, read today's `rec:YYYY-MM-DD` row in Supabase `scalp.kv` (project `rmktbayxhplkuonifxfw`) and check `pos` and `.open` for orbk, orbnk, csk, x9k, fpk, cdrk, mank, autok, sonk, gfk (missing = none), plus the heartbeat `open` counts for ssc, ssc2, ssc3, ssc3q. If any is open, tell James before pushing.
3. `git add` the files, commit with a message file (`git commit -F`), `git push origin main`.
4. If every changed path is under `docs/` or `mockups/`, no deploy is expected: say so. Otherwise check Render (service `srv-dbov0erl550s73avgqp0`, workspace `tea-d9s84elbedkc73d2q9ig`) with `list_deploys` until `status: live`; show the status.
5. Add `{t, change, judge}` to the `items` array of kv `notes`; update the relevant `docs/` files in the same commit (push specs before or with code that reads them).
6. Report evidence only: command output, deploy status, Supabase row.
