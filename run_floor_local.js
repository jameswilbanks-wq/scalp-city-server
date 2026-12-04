/* Local runner for bt46, the AUTO stop-floor replay (docs/auto-stop-floor-spec.md). RESEARCH ONLY: runs on this PC from the cached bt38 bars, no network, no keys, no server, no Supabase, no broker.
   node run_floor_local.js run   # the one full run; writes harness_local/auto/out/bt46.json */
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process'), crypto = require('crypto');
const study = require('./study_auto.js'), R = require('./auto_rules.js'), FL = require('./study_auto_floor.js');
if (process.argv[2] !== 'run') { console.error('usage: node run_floor_local.js run'); process.exit(2); }
const SRC = path.join(__dirname, 'harness_local', 'sig', 'cache'), OUT = path.join(__dirname, 'harness_local', 'auto', 'out'), CAL = path.join(__dirname, 'harness_local', 'ger', 'calendar.json');
fs.mkdirSync(OUT, { recursive: true });
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, f))).digest('hex'), log = m => console.log(new Date().toISOString().slice(11, 19) + ' ' + m);
const calendar = JSON.parse(fs.readFileSync(CAL, 'utf8'));
function load(sym, years) { const col = { t: [], o: [], h: [], l: [], c: [], v: [] }; for (const y of years) { const d = JSON.parse(fs.readFileSync(path.join(SRC, sym + '_' + y + '.json'), 'utf8')); for (const k of Object.keys(col)) for (let i = 0; i < d[k].length; i++) col[k].push(d[k][i]); } return col; }
const YEARS = [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026], data = {}, dq = {};
for (const sym of R.K.SYMS) { const P = study.prep(load(sym, YEARS), { calendar }); dq[sym] = P.dq; log(sym + ': ' + P.dq.days + ' sessions, building signal states'); data[sym] = study.buildSym(P, { keepLevels: true }); }
const res = FL.run(data, { log });
const hashes = {}; ['docs/auto-stop-floor-spec.md', 'auto_rules.js', 'study_auto.js', 'study_auto_floor.js', 'run_floor_local.js'].forEach(f => { hashes[f] = sha(f); });
let commit = 'unknown'; try { commit = cp.execSync('git rev-parse --short HEAD', { cwd: __dirname }).toString().trim(); } catch (e) { /* no git */ }
Object.assign(res, { key: 'bt46', ranAt: new Date().toISOString(), commit, sha256: hashes, data: dq });
const f = path.join(OUT, 'bt46.json'); fs.writeFileSync(f, JSON.stringify(res));
console.log(JSON.stringify(res.periods, null, 1)); console.log('saved ' + f);
