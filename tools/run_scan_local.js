/* Local runner for bt47, the intraday signal scan (docs/intraday-signal-scan-spec.md). RESEARCH ONLY: runs on this PC from the cached bt38 bars, no network, no keys, no server, no Supabase, no broker.
   node tools/run_scan_local.js run   # the one full run; writes harness_local/scan/out/bt47.json */
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process'), crypto = require('crypto');
const REPO = path.join(__dirname, '..');
const SIG = require('../studies/study_sig.js'), SC = require('../studies/study_intraday_scan.js');
if (process.argv[2] !== 'run') { console.error('usage: node tools/run_scan_local.js run'); process.exit(2); }
const SRC = path.join(REPO, 'harness_local', 'sig', 'cache'), OUT = path.join(REPO, 'harness_local', 'scan', 'out'), CAL = path.join(REPO, 'harness_local', 'ger', 'calendar.json');
fs.mkdirSync(OUT, { recursive: true });
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(path.join(REPO, f))).digest('hex'), log = m => console.log(new Date().toISOString().slice(11, 19) + ' ' + m);
const calendar = JSON.parse(fs.readFileSync(CAL, 'utf8'));
function load(sym, years) { const col = { t: [], o: [], h: [], l: [], c: [], v: [] }; for (const y of years) { const d = JSON.parse(fs.readFileSync(path.join(SRC, sym + '_' + y + '.json'), 'utf8')); for (const k of Object.keys(col)) for (let i = 0; i < d[k].length; i++) col[k].push(d[k][i]); } return col; }
const YEARS = [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026], sess = {}, dq = {};
for (const sym of ['SPY', 'QQQ']) { const P = SIG.prep(load(sym, YEARS), { calendar }); dq[sym] = P.dq; sess[sym] = SC.sessions(P); log(sym + ': ' + P.dq.days + ' sessions ' + P.dq.firstDay + ' to ' + P.dq.lastDay); }
const PERIODS = [{ key: 'older', from: '2016-01-01', to: '2023-12-31' }, { key: 'recent', from: '2024-01-01', to: '2026-11-25' }];
const res = SC.run(sess, PERIODS, { log });
const hashes = {}; ['docs/intraday-signal-scan-spec.md', 'studies/study_intraday_scan.js', 'tools/run_scan_local.js', 'studies/study_sig.js'].forEach(f => { hashes[f] = sha(f); });
let commit = 'unknown'; try { commit = cp.execSync('git rev-parse --short HEAD', { cwd: REPO }).toString().trim(); } catch (e) { /* no git */ }
Object.assign(res, { key: 'bt47', ranAt: new Date().toISOString(), commit, sha256: hashes, data: dq });
const f = path.join(OUT, 'bt47.json'); fs.writeFileSync(f, JSON.stringify(res));
console.log('candidates:', JSON.stringify(res.candidates)); console.log('comparisons:', res.comparisons, 'cells with any favourable interval:', res.cellsWithAnyFavourableInterval); console.log('tester:', JSON.stringify(res.testerCheck)); console.log('saved ' + f);
