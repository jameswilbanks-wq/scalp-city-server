# VWAP Wave (bt55): handoff to Claude Code, 2026-12-07

Built in a claude.ai Project session against repo commit 9ad04fc. Nothing was committed, pushed, deployed or run on real market data.

## Files
| File | What it is |
|---|---|
| `docs/vwap-wave-study-spec.md` | Rules, data, pass rule. DRAFT until James approves |
| `studies/vwapwave.js` | The strategy: VWAP bands, regime, level, rejection, delta, entry, stop, target |
| `studies/study_vwap_wave.js` | Arms, matched control, bootstrap, verdict, sensitivity grid |
| `tools/run_vwap_wave_local.js` | Local downloader and runner (`count`, `day`, `run`) |
| `test/vwap_wave.test.js` | 16 tests on synthetic data |

## Verified at build time
`npm test`: 94/94 test files passed on Linux, Node 22, including the 16 new tests (end to end against a fake Alpaca). **Not verified:** real Alpaca SIP responses, SIP trade history depth on this account, download time, and anything on Windows.

## Install (PowerShell)
```powershell
cd C:\Users\james\scalp-city-server
git pull
Expand-Archive "$HOME\Downloads\vwap-wave-claude-code.zip" -DestinationPath . 
npm install
npm test vwap
```
Then set the keys in that same window (paper keys; a second paper account's keys are better because the data limit is per account) and start Claude Code:
```powershell
$env:ALPACA_KEY_ID = Read-Host "Alpaca key id"
$env:ALPACA_SECRET = Read-Host "Alpaca secret"
claude
```

## Prompt to paste into Claude Code
> Read CLAUDE.md, docs/STUDY_PROCESS.md, docs/vwap-wave-handoff.md and docs/vwap-wave-study-spec.md. Review the spec and the four code files against each other and tell me every mismatch or bug before anything else. Show me the spec's choices in plain English and wait for my approval. Only after I approve: change the first line to "spec FROZEN <today> before any data was read", confirm bt55 is still the next free kv number, run npm test, then `node tools/run_vwap_wave_local.js count` and tell me the download size. Then run `day` for 3 dates you pick at random with a seed so I can check them on a chart. When I say go, run `run` once. Report dev and holdout separately with the verdict exactly as the spec defines it. No server.js change, no orders, no change to any book. Ask before committing or pushing.

## Notes for Claude Code
- Pushing anything under `studies/`, `tools/` or `test/` redeploys Render (only `docs/**` and `mockups/**` are filtered). Follow `/deploy`.
- The runner is local only and is not wired into `server.js`.
- It refuses to download on weekdays 09:25 to 16:05 ET and until the spec is frozen. Do not remove either guard.
- After the run: save `harness_local/vwapwave/bt55.json` to kv `bt55`, then record per STUDY_PROCESS Stage 6 (EXPERIMENT_LOG, DECISIONS with James's words, docs/README spec table, kv `notes`, PROJECT_STATE).
- A shadow book or options version is a separate proposal needing James's yes.
