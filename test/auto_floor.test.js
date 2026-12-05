/* bt46 stop-floor replay (docs/auto-stop-floor-spec.md; James 2026-12-04: "stop floor"): offline tests. Run: node test/auto_floor.test.js */
'use strict';
const assert = require('assert'), R = require('../src/auto_rules.js'), F = require('../studies/study_auto_floor.js'), tests = [], t = (n, f) => tests.push([n, f]);
t('planWith(0.10%) equals R.plan on a spread of inputs (control is the frozen rule)', () => {
  const p0 = F.planWith(R.K.STOP_MIN); let n = 0;
  for (let e = 100; e < 700; e += 37.3) for (const side of [1, -1]) for (const lv of [[], [e - 0.4], [e + 5, e - 0.2], [e - 3, e + 0.5], [e + 0.3]]) { assert.deepStrictEqual(p0(side, e, lv), R.plan(side, e, lv)); n++; }
  assert.ok(n > 100);
});
t('a wider floor widens the stop when the level is close, and can fail the room test', () => {
  const e = 700, lv = [e - 0.1, e + 2.0]; const a = R.plan(1, e, lv), w = F.planWith(0.0025)(1, e, lv);
  assert.ok(a.ok && Math.abs(a.S / e - 0.0010) < 1e-9); assert.ok(Math.abs(w.S / e - 0.0025) < 1e-9); assert.strictEqual(w.ok, false); assert.strictEqual(w.why, 'not enough room to the next level');
});
t('the floor never exceeds STOP_MAX and no-level-behind stays at STOP_MAX', () => { const w = F.planWith(0.0025)(1, 500, [510]); assert.ok(Math.abs(w.S / 500 - 0.0035) < 1e-9); });
t('simulateWithFloor restores R.plan, even when the simulation throws', () => {
  const orig = R.plan; F.simulateWithFloor([], {}, 0.002, true); assert.strictEqual(R.plan, orig);
  assert.throws(() => F.simulateWithFloor(['2025-01-02'], { SPY: { "2025-01-02": {} } }, 0.002, true)); assert.strictEqual(R.plan, orig);
});
t('describe counts all days, win rate and exit mix on a tiny synthetic run', () => {
  const sim = { trades: [{ day: 'd1', gross: 11, reason: 'stop', inMin: 600, outMin: 610, stopBp: 10 }, { day: 'd1', gross: -9, reason: 'time', inMin: 620, outMin: 640, stopBp: 12 }], skips: { 'not enough room to the next level': 3 } };
  const d = F.describe(sim, ['d1', 'd2'], null); assert.strictEqual(d.trades, 2); assert.strictEqual(d.tradesPerDay, 1); assert.strictEqual(d.meanPerDay, 0); assert.strictEqual(d.skippedRoom, 3); assert.strictEqual(d.winPct, 50); assert.strictEqual(d.stopSharePct, 50); assert.strictEqual(d.worstDay, 0);
});
(async () => { let f = 0; for (const [n, fn] of tests) { try { await fn(); console.log('ok -', n); } catch (e) { f++; console.log('FAIL -', n, '\n   ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n    ') : e); } } console.log(f ? 'FAILED ' + f : 'all passed (' + tests.length + ')'); process.exit(f ? 1 : 0); })();
