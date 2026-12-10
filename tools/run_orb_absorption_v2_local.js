/* Local runner for bt64 (docs/orb-absorption-v2-spec.md, FROZEN). Seen set 2021-2026 from harness_local/vwapwave/cache/bars_<SYM>_<YEAR>.json.gz ({date: [{m,o,h,l,c,v}]}) -> harness_local/bt64_seen.json.
   With --dev <file> (the kv bt64d JSON from Render saved to a file) also applies the frozen pass rule. Read-only: no network, no database, no orders.
   Run: node tools/run_orb_absorption_v2_local.js [--dev harness_local/bt64d.json] */
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib'), A = require('../studies/study_orb_absorption_v2.js');
const dir = path.join(__dirname, '..', 'harness_local', 'vwapwave', 'cache'), data = {};
for (const sym of ['SPY', 'QQQ']) { data[sym] = {}; for (let y = 2021; y <= 2026; y++) { const f = path.join(dir, `bars_${sym}_${y}.json.gz`); if (fs.existsSync(f)) Object.assign(data[sym], JSON.parse(zlib.gunzipSync(fs.readFileSync(f)))); } }
const seen = A.runSeen(data), out = { spec: 'docs/orb-absorption-v2-spec.md', ran: new Date().toISOString(), rl: A.RL, seen };
const j = process.argv.indexOf('--dev'); if (j > 0) { const dev = JSON.parse(fs.readFileSync(process.argv[j + 1], 'utf8')); out.dev = dev; out.verdict = A.verdict(dev.dev, seen); out.anyPass = Object.values(out.verdict).some(v => v.pass); }
fs.writeFileSync(path.join(__dirname, '..', 'harness_local', 'bt64_seen.json'), JSON.stringify(out, null, 1)); console.log(JSON.stringify(out, null, 1));
