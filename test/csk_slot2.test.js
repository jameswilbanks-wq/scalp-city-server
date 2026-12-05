/* bt36 CSK slot-2 study logic on synthetic rows (spec: docs/csk-slot2-study-spec.md). No network, no keys. Run: node test/csk_slot2.test.js */
'use strict';
const assert = require('assert'), S = require('../studies/study_csk_slot2.js');
const tests = [], t = (n, f) => tests.push([n, f]);
const sp = (credit, ks, uEntry, vals) => ({ credit, ks, uEntry, path: vals.map((v, i) => [700 + 5 * i, v, uEntry]) });
t('trade: expires worthless keeps the credit; 3x on two consecutive bars stops at the second bar; one bar is not enough', () => {
  const a = S.trade(sp(0.2, 670, 666, [0.1, 0.1]), 666); assert.ok(Math.abs(a.g - 20) < 1e-9 && a.fills === 2 && !a.fired);
  const b = S.trade(sp(0.2, 670, 666, [0.1, 0.6, 0.7, 0.1]), 666); assert.ok(b.fired && Math.abs(b.g - (0.2 - 0.7) * 100) < 1e-9 && b.fills === 4);
  const c = S.trade(sp(0.2, 670, 666, [0.6, 0.1, 0.6, 0.1]), 666); assert.ok(!c.fired);
  const d = S.trade(sp(0.2, 670, 666, [0.1]), 675); assert.ok(Math.abs(d.g - (0.2 - 2) * 100) < 1e-9, 'settle capped at the width');
});
t('s1ValueAt1230 uses the last bar ending at or before 12:30 (minute 750)', () => {
  const s1 = { credit: 0.3, ks: 1, uEntry: 1, path: [[740, 0.2, 1], [750, 0.9, 1], [755, 5, 1]] }; assert.strictEqual(S.s1ValueAt1230(s1), 0.9);
});
const R = (o) => Object.assign({ openU: 100, closeU: 100, s1: sp(0.3, 101, 100, [0.2, 0.9]), s2: sp(0.2, 102, 100.5, [0.1, 0.1]) }, o || {});
t('slot2Allowed: S0 always, S6 never', () => { assert.ok(S.slot2Allowed('S0', R())); assert.ok(!S.slot2Allowed('S6', R())); });
t('S1 skips when slot 1 value at 12:30 is at least 2x its credit; trades when no slot 1', () => {
  assert.ok(!S.slot2Allowed('S1', R({ s1: { credit: 0.3, ks: 101, uEntry: 100, path: [[750, 0.6, 100]] } })), 'exactly 2x skips');
  assert.ok(S.slot2Allowed('S1', R({ s1: { credit: 0.3, ks: 101, uEntry: 100, path: [[750, 0.59, 100]] } })));
  assert.ok(S.slot2Allowed('S1', R({ s1: null })));
});
t('S2 within 0.2% of slot-1 strike skips, S3 only at or above it; no slot 1 means trade', () => {
  const r = R({ s2: sp(0.2, 102, 100.9, [0.1]) }); // strike 101: 100.9 >= 100.798 (S2 skip), 100.9 < 101 (S3 trade)
  assert.ok(!S.slot2Allowed('S2', r)); assert.ok(S.slot2Allowed('S3', r));
  assert.ok(!S.slot2Allowed('S3', R({ s2: sp(0.2, 102, 101, [0.1]) })));
  assert.ok(S.slot2Allowed('S2', R({ s1: null })) && S.slot2Allowed('S3', R({ s1: null })));
});
t('S4 and S5 use the rise from the open: 0.50% skips S4 only, 0.75% skips both', () => {
  const a = R({ s2: sp(0.2, 102, 100.5, [0.1]) }); assert.ok(!S.slot2Allowed('S4', a)); assert.ok(S.slot2Allowed('S5', a));
  assert.ok(!S.slot2Allowed('S5', R({ s2: sp(0.2, 102, 100.75, [0.1]) })));
});
t('day(): totals both slots, counts costs, marks skipped', () => {
  const r = R({ closeU: 100 }); const d0 = S.day(r, 'S0'); assert.strictEqual(d0.s2, 'traded'); assert.ok(Math.abs(d0.n01 - ((30 - 2) + (20 - 2))) < 1e-9);
  const d6 = S.day(r, 'S6'); assert.strictEqual(d6.s2, 'skipped'); assert.ok(Math.abs(d6.n01 - 28) < 1e-9);
});
t('analyze: deterministic, S6 is a reference without criteria, combined day sums both symbols, control skipped when no bt35 given', () => {
  const days = { SPY: [], QQQ: [] }, rows = [];
  for (let i = 0; i < 260; i++) { const dy = '2025-01-01x' + String(i).padStart(3, '0'), sps = i < 130 ? 'T' : 'L'; ['SPY', 'QQQ'].forEach(s => { days[s].push([dy, sps]); rows.push([s, dy, sps, 100, i % 17 === 0 ? 103 : 100, sp(0.3, 101, 100, [0.2, 0.2]), sp(0.2, 102, i % 5 === 0 ? 101.5 : 100.5, [0.1, 0.1])]); }); }
  const a = S.analyze(rows, days, { reps: 200 }), b = S.analyze(rows, days, { reps: 200 }); assert.deepStrictEqual(a, b);
  assert.strictEqual(a.res.SPY.cells.S6.crit, undefined); assert.ok(a.res.SPY.cells.S2.crit && 'c7_plateau_neighbour_meets_c1_and_c2' in a.res.SPY.cells.S2.crit);
  assert.strictEqual(a.control.ok, null); assert.strictEqual(a.res.combined.S0.days, 260);
  assert.ok(Math.abs(a.res.combined.S0.avgDay - 2 * a.res.SPY.cells.S0.all.avgDay) < 0.02);
  assert.ok(S.verdict(a).length > 10);
});
t('source guard: only reads market data (two GET paths via ap, no order, broker, network or secret of its own), saves only kv bt36/bt36p, launched exactly once from server.js after bt35', () => {
  const fs = require('fs'), path = require('path'), SRC = fs.readFileSync(path.join(__dirname, '..', 'studies/study_csk_slot2.js'), 'utf8'), SERVER = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const code = SRC.replace(/\/\*[\s\S]*?\*\//g, ''); assert.ok(!/rh\(|apTrade|\/v2\/orders|place_|fetch\(|https?:\/\/|process\.env|api[_-]?key|secret/i.test(code), 'no order, network or secret access of its own');
  assert.deepStrictEqual([...code.matchAll(/ap\('([^']+)'/g)].map(m => m[1]).sort(), ['/v1beta1/options/bars', '/v2/stocks/']);
  assert.ok(/opts\.key \|\| 'bt36'/.test(code)); assert.strictEqual((SERVER.match(/study_csk_slot2\.js/g) || []).length, 1);
  const l = SERVER.split('\n').find(x => /study_csk_slot2\.js/.test(x)); assert.ok(/kget\('bt36'\)/.test(l) && /kget\('bt35'\)/.test(l) && /kset\('bt36'/.test(l));
});
(async () => { let ok = 0; for (const [n, f] of tests) { try { await f(); ok++; console.log('ok - ' + n); } catch (e) { console.log('FAIL - ' + n + '\n  ' + ((e && e.stack) || e)); process.exitCode = 1; } } console.log(ok + '/' + tests.length + ' passed'); })();
