/* bt62 ORB discovery study (studies/study_orb_discovery.js): signal, simulation, absorption flag, value area, H2 and the bootstrap on synthetic days. Run: node test/orb_discovery.test.js */
'use strict';
const assert = require('assert'), S = require('../studies/study_orb_discovery.js');
function day(f, over) { const a = []; for (let m = 570; m < 960; m++) { const o = f(m), c = f(m + 1); a.push(Object.assign({ m, o, c, h: Math.max(o, c) + 0.05, l: Math.min(o, c) - 0.05, v: 100 }, over && over[m])); } return a; }
// up day: flat 100 to 9:44, then +0.1 a minute; the 15-minute close breaks, entry at the 10:00 open, target hit later
const up = day(m => m < 585 ? 100 : Math.min(100 + (m - 584) * 0.1, 110)), B = S.build5(up);
const ev = S.orbEvent(B), p = S.orbPlan(B);
assert.deepStrictEqual([ev.dir, ev.k0, ev.k1, B[ev.k1].min], [1, 3, 6, 600]);
assert.ok(Math.abs(p.e - 101.6) < 1e-9 && Math.abs(p.R - 1.65) < 1e-9, 'entry at the 10:00 open, stop at the range low 99.95');
const t = S.sim5(p, B, {}); assert.strictEqual(t.why, 'target'); assert.ok(Math.abs(t.r - (1.25 - 0.01 / 1.65)) < 1e-9, 'target 1.25R minus cost');
assert.strictEqual(S.sim5(p, B, { trail: true }).why !== 'target', true, 'trail variant has no target');
// down-through-stop: break up, then collapse under the range low
const dn = day(m => m < 585 ? 100 : m < 601 ? 100 + (m - 584) * 0.1 : 99), pd = S.orbPlan(S.build5(dn)), td = S.sim5(pd, S.build5(dn), {});
assert.strictEqual(td.why, 'stop'); assert.ok(td.r < -1, 'stopped out is about -1R minus cost');
assert.strictEqual(S.orbPlan(S.build5(day(m => 100))), null, 'no breakout, no plan');
// absorption flag: big volume with a tiny range after 20 normal bars
const ab = day(() => 100, { 600: { v: 300, h: 100.005, l: 100, o: 100, c: 100 }, 601: { v: 300 } }), fl = S.absFlags(ab);
assert.deepStrictEqual([fl[30], fl[31], fl[10]], [true, false, false], 'only high-volume, low-range bars flag, none before 20 bars');
// value area contains the heavy price
const va = S.valueArea([{ h: 100.02, l: 99.98, c: 100, v: 9000 }, { h: 101.02, l: 100.98, c: 101, v: 500 }, { h: 99.02, l: 98.98, c: 99, v: 500 }]);
assert.ok(va.val <= 100 && va.vah >= 100 && va.vah < 101, 'value area is around the POC');
// H2: break up, absorption bar closes back inside, short entered, target = range midpoint
const f2 = m => m < 585 ? 100 : m <= 600 ? 100 + 0.04 * (m - 584) : m === 601 ? 100.04 : Math.max(100.04 - 0.02 * (m - 601), 99.5);
const d2 = day(f2, { 600: { o: 100.03, h: 100.045, l: 100.03, c: 100.04, v: 300 } }), B2 = S.build5(d2), e2 = S.orbEvent(B2), r2 = S.h2(d2, B2, S.absFlags(d2), e2);
assert.ok(r2 && r2.why === 'target' && r2.r > 0, 'H2 fades the absorbed break to the midpoint');
const d2b = day(f2, { 600: { o: 100.03, h: 100.2, l: 100.03, c: 100.04, v: 300 } }); assert.strictEqual(S.h2(d2b, S.build5(d2b), S.absFlags(d2b), S.orbEvent(S.build5(d2b))), null, 'no absorption flag, no H2 trade');
// bootstrap: a hypothesis that always beats the control, same seed same answer
const rows = { SPY: Array.from({ length: 40 }, (_, i) => ({ d: '2022-03-' + String(i + 1).padStart(2, '0'), C0: { r: -0.1 }, H1: { r: 0.2 }, H2: null, H3: { r: -0.1 }, H4: { r: -0.1 }, H5: { r: -0.1 } })) };
const e = S.evaluate(rows, ['2021-01-01', '2023-12-31'], 500, 1), e2b = S.evaluate(rows, ['2021-01-01', '2023-12-31'], 500, 1);
assert.deepStrictEqual(e, e2b); assert.ok(e.H1.diffPerDay > 0.29 && e.H1.pNotBetter === 0 && e.H2.avgRPerDay === 0 && e.H3.pNotBetter === 1, 'better one is outside chance, equal one is not');
assert.strictEqual(e.days, 40); console.log('orb discovery: all passed');
