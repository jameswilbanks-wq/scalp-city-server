/* Local runner for bt49, the SPY scalper cost-structure study (docs/scalper-cost-study-spec.md, FROZEN 2026-12-05). RESEARCH ONLY: reads local files in spy_quotes/, no network, no keys, no server, no Supabase, no broker.
   node tools/run_scalper_cost_local.js          # every spy_quotes/SPY_<day>_quotes.csv; prints the tables; writes harness_local/scalper_cost/out/bt49.json (with SHA-256 of spec and code) */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const REPO = path.join(__dirname, '..'), Q = path.join(REPO, 'spy_quotes'), OUT = path.join(REPO, 'harness_local', 'scalper_cost', 'out');
const S = require('../studies/study_scalper_cost.js');
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(path.join(REPO, f))).digest('hex');
const files = fs.existsSync(Q) ? fs.readdirSync(Q).filter(f => /^SPY_\d{4}-\d{2}-\d{2}_quotes\.csv$/.test(f)).sort() : [];
if (!files.length) { console.error('no spy_quotes/SPY_<day>_quotes.csv files'); process.exit(1); }
const sessions = files.map(f => S.runSession(f.slice(4, 14), fs.readFileSync(path.join(Q, f), 'utf8'))).filter(s => { if (s.error) console.log('skipped ' + s.day + ': ' + s.error); return !s.error; });
const res = S.study(sessions), f = x => x === null || x === undefined ? '--' : x;
console.log('sessions: ' + res.sessions + ' (' + sessions.map(s => s.day + ' ' + s.quotes + ' quotes').join(', ') + ')\n' + res.note);
Object.keys(res.variants).forEach(id => { const v = res.variants[id], r = v.rule; console.log('\n' + id + '  target ' + r.T + 'c  stop ' + r.S + 'c  hold ' + r.H + ' min');
  [['call', v.call], ['put', v.put], ['both', v.both]].forEach(([n, x]) => console.log('  ' + n.padEnd(5) + ' tried ' + x.tried + ' gated ' + x.gated + ' resolved ' + x.resolved + ' | tgt/stop/time ' + [x.share.target, x.share.stop, x.share.time].map(y => y === null ? '--' : Math.round(y * 100) + '%').join('/') + ' | mean net $' + f(x.meanNet) + ' per contract | median spread ' + f(x.medianSpread) + 'c, round trip cost ' + f(x.roundTripCostC) + 'c = ' + (x.costShareOfTarget === null ? '--' : Math.round(x.costShareOfTarget * 100) + '%') + ' of target | break-even win rate ' + (x.breakEvenWinRate === null ? '--' : Math.round(x.breakEvenWinRate * 100) + '%')));
  console.log('  mean of per-day means $' + f(v.meanOfDayMeans) + ' | $30 a day: ' + v.contractsFor30); });
console.log('\nspread by half hour (ATM entries, cents): ' + JSON.stringify(res.spreadByHalfHour));
fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, 'bt49.json'), JSON.stringify({ spec_sha256: sha('docs/scalper-cost-study-spec.md'), code_sha256: sha('studies/study_scalper_cost.js'), ran: new Date().toISOString(), result: res }, null, 1));
console.log('\nsaved harness_local/scalper_cost/out/bt49.json (local, not committed)');
