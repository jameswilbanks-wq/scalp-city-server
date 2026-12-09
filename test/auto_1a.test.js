/* AUTO v1a rules. Run: node test/auto_1a.test.js */
'use strict';
const assert = require('assert'), A = require('../src/auto_1a.js');
const p = bid => ({ entryAsk: 2.00, live: { bid } });
assert.deepStrictEqual([2.50, 2.49, 2.00, 1.91, 1.90, 1.70].map(b => A.exit(p(b))), ['took $50', null, null, null, 'cut at $10', 'cut at $10']);
assert.strictEqual(A.gate({ auto1ak: { pnl: 149 } }), null); assert.ok(A.gate({ auto1ak: { pnl: 150 } })); assert.strictEqual(A.gate({}), null);
console.log('auto v1a: all passed');
