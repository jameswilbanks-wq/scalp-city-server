/* bt52 harness checks (docs/cdr-entry-position-study-spec.md): bucket maths, frozen verdict rule, launcher wiring, bt16 launcher unchanged. Offline. */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const S = require('../studies/study_cdr.js');
const mk = (sym, split, off, why, pnl, n) => Array.from({ length: n }, () => ({ sym, split, off, why, pnl }));
const n = { SPY: { sessions: 100 }, QQQ: { sessions: 100 } };
let rows = [];
['SPY', 'QQQ'].forEach(s => ['train', 'lock'].forEach(p => { rows = rows.concat(mk(s, p, 0.05, 'target', 15, 10), mk(s, p, 0.05, 'range-break', -5, 5), mk(s, p, 0.22, 'range-break', -8, 12), mk(s, p, 0.22, 'target', 15, 3)); }));
const r = S.summarize(rows, n);
assert.strictEqual(r.cells['SPY|train|centred'].rbPct, 33.33); assert.strictEqual(r.cells['SPY|train|edge'].rbPct, 80);
assert.strictEqual(r.verdict, 'SUPPORTED', 'edge +46.7 points and lower average in all four cells');
assert.strictEqual(S.summarize(rows.filter(x => !(x.sym === 'QQQ' && x.split === 'lock')).concat(mk('QQQ', 'lock', 0.05, 'target', 1, 4)), n).verdict, 'INCONCLUSIVE', 'a cell under 10 condors is inconclusive');
assert.strictEqual(S.summarize(rows.map(x => Object.assign({}, x, { why: 'target', pnl: 10 })), n).verdict, 'NOT SUPPORTED');
assert.strictEqual(S.summarize(mk('SPY', 'train', 0.1, 'target', 1, 1), n).cells['SPY|train|middle'].n, 1, 'off 0.10 is middle, not centred');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8').replace(/\r\n/g, '\n');
assert.ok(SRC.includes("await kset('bt52', await require('./studies/study_cdr.js')(ap, kset, { rows: true, key: 'bt52' }))"), 'bt52 launcher');
assert.ok(SRC.includes("await kset('bt16', await require('./studies/study_cdr.js')(ap, kset));"), 'bt16 launcher unchanged: rows off');
console.log('ok');
