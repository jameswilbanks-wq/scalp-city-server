/* Local runner for bt62 (docs/orb-discovery-spec.md, FROZEN). Reads harness_local/vwapwave/cache/bars_<SYM>_<YEAR>.json.gz ({date: [{m,o,h,l,c,v}]}), runs studies/study_orb_discovery.js once,
   writes harness_local/bt62_result.json. Read-only: no network, no database, no orders. Run: node tools/run_orb_discovery_local.js */
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib'), S = require('../studies/study_orb_discovery.js');
const dir = path.join(__dirname, '..', 'harness_local', 'vwapwave', 'cache'), data = {};
for (const sym of ['SPY', 'QQQ']) { data[sym] = {}; for (let y = 2021; y <= 2026; y++) { const f = path.join(dir, `bars_${sym}_${y}.json.gz`); if (fs.existsSync(f)) Object.assign(data[sym], JSON.parse(zlib.gunzipSync(fs.readFileSync(f)))); } }
const out = S.run(data), file = path.join(__dirname, '..', 'harness_local', 'bt62_result.json');
out.cacheDays = { SPY: Object.keys(data.SPY).length, QQQ: Object.keys(data.QQQ).length };
fs.writeFileSync(file, JSON.stringify(out, null, 1)); console.log(JSON.stringify(out, null, 1));
