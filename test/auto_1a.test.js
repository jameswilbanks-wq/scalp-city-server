/* AUTO v1a rules since 2026-12-10 (James: "keep v1s exits and add the two bar exit"; $50 take, $10 cut and $150 shut-off removed). Run: node test/auto_1a.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), A = require('../src/auto_1a.js'), G = require('../studies/study_orb_exit_grid.js');
const T0 = Date.parse('2026-12-10T15:00:00Z'), bars = cs => cs.map((c, i) => ({ t: T0 + i * 60000, c, day: i < 0 ? 'x' : '2026-12-10' }));
const now = T0 + 10 * 60000;
const call = bid => ({ dir: 1, type: 'call', entryAsk: 2, live: { bid } }), put = bid => ({ dir: -1, type: 'put', entryAsk: 2, live: { bid } });
const down = bars([100, 101, 100.5, 100.2]), up = bars([100, 99, 99.5, 99.8]);
assert.strictEqual(A.exit(call(2.4), down, now), 'two bars against', 'call up 20%, two lower closes');
assert.strictEqual(A.exit(call(2.39), down, now), null, 'not yet up 20%: v1 exits only');
assert.strictEqual(A.exit(call(2.4), up, now), null, 'two higher closes are with a call');
assert.strictEqual(A.exit(put(2.4), up, now), 'two bars against', 'put: two higher closes');
assert.strictEqual(A.exit(put(2.4), down, now), null);
assert.strictEqual(A.exit(call(2.4), bars([100, 101, 100.5, 100.5]), now), null, 'a flat close is not against');
assert.strictEqual(A.exit(call(2.4), down, T0 + 3.5 * 60000), null, 'the last bar is not finished yet: only 100, 101, 100.5 count');
const twoDays = [{ t: T0 - 864e5, c: 105, day: '2026-12-09' }, { t: T0 - 864e5 + 60000, c: 104, day: '2026-12-09' }].concat(bars([100]));
assert.strictEqual(A.exit(call(2.4), twoDays, now), null, 'yesterday\'s bars never count');
assert.strictEqual(A.exit(call(2.4), null, now), null); assert.strictEqual(A.exit({ entryAsk: 2 }, down, now), null);
/* same rule as bt68's D1 (study_orb_exit_grid fades()[0]) on the same closes */
const U = G.features(down.map(b => ({ t: b.t, c: b.c, v: 1 })));
assert.strictEqual(G.fades(U, 3, 1, 0)[0], true); assert.strictEqual(G.fades(G.features(up.map(b => ({ t: b.t, c: b.c, v: 1 }))), 3, -1, 0)[0], true);
/* the server wires it as an extra exit with the ticker's 1-minute bars, and the old gate is gone */
const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
assert.ok(src.includes('extraExit: p => A1A.exit(p, P.bars[p.sym], Date.now())')); assert.ok(!src.includes('A1A.gate'));
assert.strictEqual(A.gate, undefined);
console.log('auto v1a: all passed');
