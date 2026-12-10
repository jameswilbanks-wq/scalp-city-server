/* bt67 ORB15 premium-stop levels (studies/study_orb_premium_stop.js, docs/orb-premium-stop-study-spec.md FROZEN 2026-12-10; James: "add 20% and 30% then freeze"): offline checks on stub data. No network, no orders. Run: node test/orb_premium_stop.test.js */
'use strict';
const assert = require('assert');
const X = require('../studies/study_orb_exit.js'), T = require('../studies/study_orb_premium_stop.js');
const T0 = Date.parse('2026-03-02T14:30:00Z'), M = 60000;
const mkB = () => { const B = []; for (let i = 0; i < 78; i++) B.push({ t: T0 + i * 5 * M, min: 570 + i * 5, o: 100.8, h: 101, l: 100.6, c: 100.8 }); return B; }; // no stop, no target: the underlying exit is 15:30
const P = { dir: 1, k1: 6, e: 100.5, stop0: 98, R: 2.5 }; P.tIn = T0 + 6 * 5 * M;
// option: 2.00 at entry, then 1.50 (-25%), 1.10 (-45%), 0.70 (-65%), 0.50 (-75%) for the rest of the day
const px = m => m < 612 ? 2 : m < 620 ? 1.5 : m < 630 ? 1.1 : m < 640 ? 0.7 : 0.5;
const arr = []; for (let m = 570; m < 960; m++) arr.push({ t: T0 + (m - 570) * M, o: px(m), c: px(m) });

const r = T.stopTrade(Object.assign({}, P), mkB(), arr), g = name => Math.round(r.g[T.NAMES.indexOf(name)]);
assert.strictEqual(r.pin, 2);
assert.strictEqual(g('control'), -130, 'live -50%: first close <= 1.00 is 0.70');
assert.strictEqual(Math.round(X.simTrade(Object.assign({}, P), mkB(), arr).g[0]), -130, 'control equals bt27 L0');
assert.strictEqual(g('S20 stop at -20%'), -50, 'first close <= 1.60 is 1.50');
assert.strictEqual(g('S30 stop at -30%'), -90, 'first close <= 1.40 is 1.10');
assert.strictEqual(g('S35 stop at -35% (bt27 V2)'), -90);
assert.strictEqual(Math.round(X.simTrade(Object.assign({}, P), mkB(), arr).g[2]), -90, 'S35 equals bt27 V2');
assert.strictEqual(g('S40 stop at -40%'), -90);
assert.strictEqual(g('S60 stop at -60%'), -130, 'first close <= 0.80 is 0.70');
assert.strictEqual(g('S70 stop at -70%'), -150, 'first close <= 0.60 is 0.50');
assert.strictEqual(g('S80 stop at -80%'), -150, 'never hit: sold at 15:30 at 0.50');
assert.strictEqual(g('none (no premium stop, bt27 V1)'), -150);
assert.strictEqual(Math.round(X.simTrade(Object.assign({}, P), mkB(), arr).g[1]), -150, 'none equals bt27 V1');
assert.strictEqual(T.stopTrade(Object.assign({}, P), mkB(), null).skip, 'no option price');

/* analyze: verdict labels; the references are not judged; a variant equal to control fails criterion 1 */
const rows = [], days = [];
for (let i = 0; i < 240; i++) { const day = (i < 120 ? '2025-0' : '2026-0') + (1 + (i % 9)) + '-' + String(10 + (i % 18)).padStart(2, '0'); days.push(day); ['SPY', 'QQQ'].forEach(sym => rows.push({ sym, day, pin: 2, g: T.LEVELS.map(() => (i % 3 ? 20 : -30)) })); }
const ds = [...new Set(days)].sort(), a = T.analyze(rows, { dev: ds.filter(d => d < '2026-01-01'), conf: ds.filter(d => d >= '2026-01-01') }, 200);
assert.strictEqual(a.results.control.verdict, 'control'); assert.strictEqual(a.results['S20 stop at -20%'].verdict, 'NOT SUPPORTED');
assert.strictEqual(a.results['none (no premium stop, bt27 V1)'].verdict, 'reference (bt27)'); assert.strictEqual(a.results['S35 stop at -35% (bt27 V2)'].verdict, 'reference (bt27)');
assert.strictEqual(T.NAMES.length, 9);
console.log('orb_premium_stop: all checks passed');
