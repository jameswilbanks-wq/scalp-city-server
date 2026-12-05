#!/usr/bin/env node
/* Runs every test/*.test.js, one node process each, from the repo root, and prints a pass/fail summary.
   Usage:  npm test            (all)        node test/run_all.js orb     (only files whose name contains "orb")
   Exit code is 1 if any test fails or times out, so it can be used as a pre-push check.
   It only spawns node on the existing test files (no network, no database, no broker). Python tests are not run here:
   run `python test/spy_scalper_tools.test.py` and the Triple RSI suite by hand (see docs/TRIPLE_RSI_README.md). */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const filter = (process.argv[2] || '').toLowerCase();
const files = fs.readdirSync(__dirname).filter(f => f.endsWith('.test.js') && f.toLowerCase().includes(filter)).sort();
const TIMEOUT_MS = 120000;

let failed = [];
const t0 = Date.now();
for (const f of files) {
  const t1 = Date.now();
  const r = spawnSync(process.execPath, [path.join('test', f)], { cwd: root, encoding: 'utf8', timeout: TIMEOUT_MS });
  const secs = ((Date.now() - t1) / 1000).toFixed(1);
  const ok = r.status === 0 && !r.error;
  console.log((ok ? 'PASS ' : 'FAIL ') + f.padEnd(44) + secs + 's' + (r.error && r.error.code === 'ETIMEDOUT' ? '  (timed out)' : ''));
  if (!ok) {
    failed.push(f);
    const out = ((r.stdout || '') + (r.stderr || '')).trim().split('\n').slice(-8).join('\n');
    if (out) console.log(out.replace(/^/gm, '     | '));
  }
}
console.log('\n' + (files.length - failed.length) + '/' + files.length + ' test files passed in ' + ((Date.now() - t0) / 1000).toFixed(0) + 's');
if (failed.length) console.log('FAILED: ' + failed.join(', '));
process.exit(failed.length ? 1 : 0);
