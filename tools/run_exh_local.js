/* Local runner for bt74, the Exhaustion (EXH) study (docs/exhaustion-study-spec.md). RESEARCH ONLY: runs on this PC and reads the 1-minute bar cache that bt55 already downloaded
   (harness_local/vwapwave/cache, SIP, regular session, with volume). No network, no server, no Supabase, no orders. Writes harness_local/exh/bt74.json.
   node tools/run_exh_local.js count   # sessions and how many have an A1 trade, DEV only. No returns, holdout untouched.
   node tools/run_exh_local.js run     # the one full run: dev for every arm, then the holdout for A1 and A6 only (the spec's order). Refuses to run unless the spec's first line says FROZEN. */
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const S = require('../studies/study_exh.js');
const REPO = path.join(__dirname, '..'), SPEC = path.join(REPO, 'docs', 'exhaustion-study-spec.md'), CACHE = path.join(REPO, 'harness_local', 'vwapwave', 'cache'), OUT = path.join(REPO, 'harness_local', 'exh');
/* NYSE 13:00 closes inside the study range (same list as bt55 and bt58) */
const HALF_DAYS = new Set(['2021-11-26', '2022-11-25', '2023-07-03', '2023-11-24', '2024-07-03', '2024-11-29', '2024-12-24', '2025-07-03', '2025-11-28', '2025-12-24', '2026-11-27']);
const MIN_MINUTES = 380;
const isFrozen = text => /FROZEN \d{4}-\d{2}-\d{2}/.test(String(text).split(/\r?\n/)[0]);

function load(log) {
  const data = {}, [first, last] = [S.CONST.DEV[0], S.CONST.HOLD[1]];
  for (const sym of S.CONST.SYMS) {
    data[sym] = []; let short = 0;
    for (let y = +first.slice(0, 4); y <= +last.slice(0, 4); y++) {
      const f = path.join(CACHE, 'bars_' + sym + '_' + y + '.json.gz'); if (!fs.existsSync(f)) throw new Error('missing ' + f + ' (run tools/run_vwap_wave_local.js count after the close to download it)');
      const days = JSON.parse(zlib.gunzipSync(fs.readFileSync(f)));
      for (const day of Object.keys(days).sort()) { if (day < first || day > last) continue; if (HALF_DAYS.has(day) || days[day].length < MIN_MINUTES) { short++; continue; } data[sym].push({ day, mins: days[day] }); }
    }
    log(sym + ': ' + data[sym].length + ' full sessions (' + short + ' short sessions excluded), ' + data[sym][0].day + ' to ' + data[sym][data[sym].length - 1].day);
  }
  return data;
}
const pool = list => ({ sessions: list.reduce((a, x) => a + x.sessions, 0), trades: [].concat(...list.map(x => x.trades)) });

function main(argv, log) {
  log = log || console.log;
  const spec = fs.readFileSync(SPEC, 'utf8'); if (!isFrozen(spec)) throw new Error('docs/exhaustion-study-spec.md is not marked FROZEN on its first line; stop.');
  const cmd = argv[0] || 'count', data = load(log), { DEV, HOLD, COSTS, COST } = S.CONST;
  if (cmd === 'count') { for (const sym of S.CONST.SYMS) { const r = S.run(data[sym], 'A1', DEV); log(sym + ' dev: ' + r.sessions + ' sessions, ' + r.trades.length + ' A1 trades'); } return; }
  if (cmd !== 'run') throw new Error('usage: count | run');
  const out = { spec: 'docs/exhaustion-study-spec.md', ran: new Date().toISOString(), dev: {}, hold: {} };
  const runAll = (arm, per) => S.CONST.SYMS.map(sym => S.run(data[sym], arm, per));
  const block = by => ({ SPY: S.summarize(by[0], COST), QQQ: S.summarize(by[1], COST), pooled: S.summarize(pool(by), COST), costs: COSTS.map(c => ({ cost: c, meanR: S.summarize(pool(by), c).meanR })) });
  for (const arm of ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7']) {
    out.dev[arm] = block(runAll(arm, DEV));
    log('dev ' + arm + ' pooled: ' + JSON.stringify(out.dev[arm].pooled) + ' | mean R at 2c/6c/12c: ' + out.dev[arm].costs.map(c => c.meanR).join(' / '));
  }
  /* paired difference A1 - A6 on the same trades (A6 takes exactly A1's entries, so the lists line up), day-clustered bootstrap (dev) */
  const diffRows = per => { const a = pool(runAll('A1', per)).trades, b = pool(runAll('A6', per)).trades; return a.map((t, i) => ({ day: t.day, v: S.netR(t, COST) - S.netR(b[i], COST) })); };
  out.dev.diffCI = S.bootDays(diffRows(DEV), S.CONST.BOOT, S.CONST.SEED);
  log('dev A1 minus A6, 95% day-clustered interval: ' + JSON.stringify(out.dev.diffCI));
  for (const arm of ['A1', 'A6']) { out.hold[arm] = block(runAll(arm, HOLD)); log('HOLDOUT ' + arm + ' pooled: ' + JSON.stringify(out.hold[arm].pooled) + ' | mean R at 2c/6c/12c: ' + out.hold[arm].costs.map(c => c.meanR).join(' / ')); }
  const dev = { A1: out.dev.A1.pooled, A6: out.dev.A6.pooled, diffCI: out.dev.diffCI }, hold = { A1: out.hold.A1.pooled, A6: out.hold.A6.pooled };
  out.verdict = S.verdict(dev, hold); log('VERDICT (underlying prices only, not options): ' + out.verdict.verdict + (out.verdict.why.length ? ' - ' + out.verdict.why.join('; ') : ''));
  fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, 'bt74.json'), JSON.stringify(out, null, 1)); log('written harness_local/exh/bt74.json');
}
if (require.main === module) { try { main(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(1); } }
module.exports = { main, load, isFrozen };
