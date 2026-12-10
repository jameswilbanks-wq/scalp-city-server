/* bt68 AUTO fade exits and removals (studies/study_auto_exit_grid.js, docs/auto-exit-grid-study-spec.md FROZEN 2026-12-10; James: "2. build it"): offline checks. No network. */
'use strict';
const assert = require('assert');
const T = require('../studies/study_auto_exit_grid.js'), L = require('../src/auto_live.js'), R = require('../src/auto_rules.js'), G = require('../studies/study_orb_exit_grid.js');

/* with both switches off, exit68 is the live exitReason on every combination below */
const mk = (peak, flip) => ({ entryAsk: 2, peak, flatMin: 959, flip, tr: R.openTrade(1, 100, { S: 1, target: 102, room: 2 }, 600) });
let n = 0;
for (const peak of [2, 2.2, 2.4, 3.2]) for (const bid of [0, 1.3, 1.5, 1.99, 2, 2.05, 2.3, 2.7, 4.1]) for (const min of [601, 640, 959]) for (const fresh of [true, false]) for (const flip of [false, true]) {
  const o = { bid, u: null, min, fresh };
  assert.strictEqual(T.exit68(mk(peak, flip), o, {}), L.exitReason(mk(peak, flip), o), JSON.stringify({ peak, bid, min, fresh, flip })); n++;
}
assert.strictEqual(n, 432);
/* the removals: no break-even keeps a trade that was up 15% and is back at the price paid; no give-back keeps a trade that gave back half its +60% */
const o = (bid) => ({ bid, u: null, min: 601, fresh: true });
assert.strictEqual(T.exit68(mk(2.4, false), o(2), {}), 'break-even'); assert.strictEqual(T.exit68(mk(2.4, false), o(2), { noBE: true }), null);
assert.strictEqual(T.exit68(mk(3.2, false), o(2.5), {}), 'option give-back'); assert.strictEqual(T.exit68(mk(3.2, false), o(2.5), { noGive: true }), null);
assert.strictEqual(T.exit68(mk(3.2, false), o(1.3), { noGive: true }), 'option stop', 'the -30% stop stays');
assert.strictEqual(T.exit68(mk(2, false), o(4.1), { noGive: true, noBE: true }), 'auto target 100%', 'the +100% sale stays');
/* names line up with the flags: control, the seven bt66 fade signals, two removals */
assert.strictEqual(T.NAMES.length, T.FLAGS.length); assert.strictEqual(T.NAMES.length, 1 + G.D_NAMES.length + 2);
assert.deepStrictEqual(T.FLAGS[1], { d: 0 }); assert.deepStrictEqual(T.FLAGS[T.FLAGS.length - 1], { d: -1, noGive: true });
console.log('auto_exit_grid: all checks passed');
