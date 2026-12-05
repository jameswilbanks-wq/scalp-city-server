/* Local runner for bt48, the AUTO direction filter (docs/auto-direction-filter-spec.md, FROZEN 2026-12-05). RESEARCH ONLY: runs on this PC from the cached bt38 bars and the saved bt39 trade rows,
   no network, no keys, no server, no Supabase, no broker.
   node tools/run_dir_local.js check   # control check only (re-derive bt39 numbers, annotate trades, no-lookahead spot check); writes nothing
   node tools/run_dir_local.js run     # the one full run; writes harness_local/auto/out/bt48.json (only after the control check passes) */
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process'), crypto = require('crypto');
const REPO = path.join(__dirname, '..');
const study = require('../studies/study_auto.js'), R = require('../src/auto_rules.js'), D = require('../studies/study_auto_dir.js');
const mode = process.argv[2]; if (mode !== 'run' && mode !== 'check') { console.error('usage: node tools/run_dir_local.js check|run'); process.exit(2); }
const SRC = path.join(REPO, 'harness_local', 'sig', 'cache'), OUT = path.join(REPO, 'harness_local', 'auto', 'out'), CAL = path.join(REPO, 'harness_local', 'ger', 'calendar.json'), BT39 = path.join(OUT, 'bt39.json');
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(path.join(REPO, f))).digest('hex'), log = m => console.log(new Date().toISOString().slice(11, 19) + ' ' + m);
const calendar = JSON.parse(fs.readFileSync(CAL, 'utf8')), bt39 = JSON.parse(fs.readFileSync(BT39, 'utf8'));
function load(sym, years) { const col = { t: [], o: [], h: [], l: [], c: [], v: [] }; for (const y of years) { const d = JSON.parse(fs.readFileSync(path.join(SRC, sym + '_' + y + '.json'), 'utf8')); for (const k of Object.keys(col)) for (let i = 0; i < d[k].length; i++) col[k].push(d[k][i]); } return col; }
const YEARS = [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026], PERIODS = study.PERIODS, byDay = {}, dq = {}, allDays = new Set();
for (const sym of R.K.SYMS) { const P = study.prep(load(sym, YEARS), { calendar }); dq[sym] = P.dq; log(sym + ': ' + P.dq.days + ' sessions'); byDay[sym] = D.buildDayIndex(P); P.days.forEach(d => allDays.add(d.day)); }
// Trading-day denominator = the days bt39 could trade (study_auto.js buildSym): at least 5 earlier sessions AND a prior week and a prior month in the data. Mirrors that rule so the control reproduces bt39's per-day numbers (spec build note B1).
const LX = require('../src/levels_ext.js'), sorted = Array.from(allDays).sort(), days = sorted.filter((d, i) => i >= 5 && LX.monthStart(d) > LX.monthStart(sorted[0]) && LX.weekStart(d) > LX.weekStart(sorted[0])), control = {};
for (const per of PERIODS) {
  const rows = bt39.periods[per.key].tradeRows, a = D.annotate(rows, byDay), dates = days.filter(d => d >= per.from && d <= per.to);
  log(per.key + ': ' + rows.length + ' saved trades, ' + a.missing + ' without session data, ' + dates.length + ' trading days'); control[per.key] = { rows: a.rows, dates, missing: a.missing };
}
const cc = D.controlCheck(control); log('control check: ' + JSON.stringify(cc));
// no-lookahead spot check on real data: recompute each sampled trade's directions from bars truncated at inMin; they must equal the annotated values.
let spot = 0, bad = 0; for (const per of PERIODS) { const rows = control[per.key].rows; for (let i = 0; i < rows.length; i += 37) { const t = rows[i], d = byDay[t.sym][t.day]; if (!d) continue; const cut = d.bars.filter(b => b.min < t.inMin), r = D.dirAt(cut, d.prevClose, t.inMin); spot++; if (r.m1 !== t.m1 || r.m2 !== t.m2 || r.m3 !== t.m3) bad++; } }
log('truncation spot check: ' + spot + ' trades, ' + bad + ' mismatches'); if (bad) { console.error('LOOKAHEAD SUSPECTED'); process.exit(1); }
if (!cc.ok) { console.error('CONTROL CHECK FAILED: every number would be UNVERIFIED; not running.'); process.exit(1); }
if (mode === 'check') { console.log('check ok; nothing written'); process.exit(0); }
const res = D.run(Object.fromEntries(PERIODS.map(p => [p.key, { rows: control[p.key].rows, dates: control[p.key].dates }])), { log });
const hashes = {}; ['docs/auto-direction-filter-spec.md', 'studies/study_auto.js', 'studies/study_auto_dir.js', 'tools/run_dir_local.js'].forEach(f => { hashes[f] = sha(f); });
let commit = 'unknown'; try { commit = cp.execSync('git rev-parse --short HEAD', { cwd: REPO }).toString().trim(); } catch (e) { /* no git */ }
Object.assign(res, { key: 'bt48', ranAt: new Date().toISOString(), commit, sha256: hashes, data: dq, controlCheck: cc, spotCheck: { trades: spot, mismatches: bad }, missingRows: { older: control.older.missing, recent: control.recent.missing } });
fs.mkdirSync(OUT, { recursive: true }); const f = path.join(OUT, 'bt48.json'); fs.writeFileSync(f, JSON.stringify(res));
console.log(JSON.stringify(res.periods, null, 1)); console.log('anyPass=' + res.anyPass + ' ' + JSON.stringify(res.byMeasure)); console.log('saved ' + f);
