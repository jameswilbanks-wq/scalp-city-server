/* Local runner for bt39, the AUTO book Stage 1 (docs/auto-trade-spec.md). RESEARCH ONLY: runs on this PC, reads the cached bt38 bars, no network, no keys, no server, no Supabase, no broker.
   node tools/run_auto_local.js check   # structure only on 2025 (days built, levels present, trigger counts, time). Computes NO trade and NO result.
   node tools/run_auto_local.js run     # the one full run; writes harness_local/auto/out/bt39.json */
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process'), crypto = require('crypto');
const REPO = path.join(__dirname, '..');
const study = require('../studies/study_auto.js'), R = require('../src/auto_rules.js');
const cmd = process.argv[2];
if (!['check', 'run'].includes(cmd)) { console.error('usage: node tools/run_auto_local.js check|run'); process.exit(2); }
const SRC = path.join(REPO, 'harness_local', 'sig', 'cache'), DIR = path.join(REPO, 'harness_local', 'auto'), OUT = path.join(DIR, 'out'), CAL = path.join(REPO, 'harness_local', 'ger', 'calendar.json');
fs.mkdirSync(OUT, { recursive: true });
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(path.join(REPO, f))).digest('hex');
const FILES = ['docs/auto-trade-spec.md', 'src/auto_rules.js', 'studies/study_auto.js', 'tools/run_auto_local.js', 'src/signals.js', 'src/levels_ext.js', 'studies/study_sig.js'];
let calendar = null; try { calendar = JSON.parse(fs.readFileSync(CAL, 'utf8')); } catch (e) { /* handled below */ }
if (!calendar || !calendar.length) { console.error('missing exchange calendar ' + CAL); process.exit(2); }
const log = m => console.log(new Date().toISOString().slice(11, 19) + ' ' + m);
function load(sym, years) {
  const col = { t: [], o: [], h: [], l: [], c: [], v: [] };
  for (const y of years) { const f = path.join(SRC, sym + '_' + y + '.json'); if (!fs.existsSync(f)) throw new Error('missing cached bars ' + f); const d = JSON.parse(fs.readFileSync(f, 'utf8')); for (const k of Object.keys(col)) for (let i = 0; i < d[k].length; i++) col[k].push(d[k][i]); }
  return col;
}
const YEARS = cmd === 'check' ? [2025] : [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026];
const hashes = {}; FILES.forEach(f => { hashes[f] = sha(f); });
const data = {}, dq = {};
for (const sym of R.K.SYMS) {
  const t0 = Date.now(), P = study.prep(load(sym, YEARS), { calendar }); dq[sym] = P.dq;
  log(sym + ': ' + P.dq.days + ' sessions ' + P.dq.firstDay + ' to ' + P.dq.lastDay + ', short days dropped ' + P.dq.shortDays + '; building signal states');
  data[sym] = study.buildSym(P, { keepLevels: true });
  const ds = Object.values(data[sym]), allLv = ds.filter(d => R.LEVEL_KEYS.every(k => d.lv[k] > 0)).length;
  log(sym + ': ' + ds.length + ' days built, all levels present on ' + allLv + ', early-close days ' + ds.filter(d => d.close < 960).length + ', ' + Math.round((Date.now() - t0) / 1000) + ' s');
}
if (cmd === 'check') { const dates = Object.keys(data.SPY).sort(), rt = study.rates(dates, data); R.K.SYMS.forEach(s => log(s + ' triggers per day ' + (rt[s].triggers / dates.length).toFixed(2) + ', call share ' + (rt[s].upShare * 100).toFixed(0) + '%')); process.exit(0); }
const res = study.run(data, { keepTrades: true, log });
let commit = 'unknown', dirty = true; try { commit = cp.execSync('git rev-parse --short HEAD', { cwd: REPO }).toString().trim(); dirty = cp.execSync('git status --porcelain', { cwd: REPO }).toString().trim().length > 0; } catch (e) { /* no git */ }
Object.assign(res, { key: 'bt39', stage: 1, ranAt: new Date().toISOString(), commit, dirtyTree: dirty, sha256: hashes, data: dq });
const f = path.join(OUT, 'bt39.json'); fs.writeFileSync(f, JSON.stringify(res));
for (const k of Object.keys(res.periods)) { const p = Object.assign({}, res.periods[k]); delete p.tradeRows; console.log('\n=== ' + k.toUpperCase() + ' (hypothetical, underlying move in bp after ' + res.cost + ' bp cost) ===\n' + JSON.stringify(p, null, 1)); }
console.log('\nPASS (both periods, both tests): ' + res.pass + '\nsaved ' + f);
