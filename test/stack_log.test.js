/* Stack log (log only). Run: node test/stack_log.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), SL = require('../src/stack_log.js');
const row = (o = {}) => Object.assign({ id: 'SPY|sellers|100', t0: 100, at: '2026-12-09T10:30:00-05:00', sym: 'SPY', side: 'sellers', n: 3, peak: 45000, near: 726.05, p0: 725.9, p_end: 725.95, dur_s: 40, pmin: 725.8, pmax: 726, outcome: 'FADED', m60: 0.1, m300: -0.4, m900: null }, o);
assert.deepStrictEqual(SL.clean([row()]), [row()], 'a good row passes unchanged');
assert.strictEqual(SL.clean([row({ sym: 'TSLA' }), row({ side: 'both' }), row({ outcome: 'WON' }), row({ n: 'x' }), row({ id: 'x'.repeat(61) }), null, 5]).length, 0, 'anything odd is dropped');
assert.strictEqual(SL.clean(Array.from({ length: 50 }, (_, i) => row({ id: 'a' + i }))).length, SL.MAX_MSG, 'at most 20 rows a message');
assert.deepStrictEqual(Object.keys(SL.clean([row({ evil: 'x' })])[0]).includes('evil'), false, 'unknown fields are not kept');
assert.strictEqual(SL.clean('nope').length, 0);
const a = SL.merge(null, SL.clean([row()])); assert.strictEqual(a.length, 1);
assert.strictEqual(SL.merge(a, SL.clean([row()])), null, 'a repeat adds nothing, nothing to write');
assert.strictEqual(SL.merge(a, SL.clean([row({ id: 'QQQ|buyers|200', sym: 'QQQ', side: 'buyers' })])).length, 2);
assert.strictEqual(SL.merge(Array.from({ length: SL.KEEP }, (_, i) => row({ id: 'k' + i })), SL.clean([row({ id: 'new' })])).length, SL.KEEP, 'the day keeps at most 500');
const SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
assert.ok(/SL\.clean\(msg && msg\.stacks\)/.test(SRV) && /kset\('stack:' \+ day/.test(SRV), 'the feed handler stores stacks under stack:<day>');
assert.ok(!/stack_log|SL\./.test(SRV.slice(0, SRV.indexOf("const SL = require"))), 'nothing reads the log before it is loaded');
console.log('stack log: all passed');
