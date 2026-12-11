/* bt71 OCS backtest logic (studies/study_ocs.js, spec docs/ocs-backtest-spec.md; James 2026-12-11: "you run the backtest and pick the one that is the best in your opinion").
   Proves the Black-Scholes pieces, the per-variant exits (50% take profit, back-inside-range stop, 2x stop, settle), costs, and that the real-price readings need both legs fresh. Run: node test/ocs_backtest.test.js */
'use strict';
const assert = require('assert'), M = require('../studies/study_ocs.js'), tests = [], t = (n, f) => tests.push([n, f]);
t('Black-Scholes: put-call parity at r = 0, deltas in range, expiry is intrinsic', () => {
  const T = 200 / (390 * 252), p = M.bs(true, 500, 498, 0.2, T), c = M.bs(false, 500, 498, 0.2, T);
  assert.ok(Math.abs((c.px - p.px) - 2) < 1e-3); assert.ok(p.delta < 0 && p.delta > -0.5 && c.delta > 0.5 && c.delta < 1);
  assert.strictEqual(M.bs(true, 500, 502, 0.2, 0).px, 2); assert.strictEqual(M.bs(false, 500, 502, 0.2, 0).px, 0);
});
// put spread 99/98 after an up-break of a 101/99 range; readings = spread values each minute
const X = { day: 'D', dir: 1, ks: 99, kl: 98, hi: 101, lo: 99, em: 631, path: [] };
const R = (vals, ucs, end) => { const r = vals.map((v, i) => ({ min: 632 + i, v, uc: ucs ? ucs[i] : 101.5 })); return { x: Object.assign({}, X, { path: r.map(z => ({ min: z.min, t: z.min, c: z.uc })).concat([{ min: 959, t: 959, c: end === undefined ? 101.5 : end }]) }), R: { v0: 0.40, i0: -1, r } }; };
t('exits: take profit on the second reading at half, 2x stop on two readings, inside stop on the first close back inside, settle at the close; costs', () => {
  let s = R([0.3, 0.2, 0.19]); assert.deepStrictEqual(M.sim(s.x, s.R, 'none', 0.01), { pnl: 14.4, why: 'tp', min: 634 }); // (0.38 - 0.21) x 100 - 4 x 0.65
  s = R([0.2, 0.5, 0.2, 0.2]); assert.strictEqual(M.sim(s.x, s.R, 'none', 0.01).min, 635);
  s = R([0.8, 0.85, 0.9], null, 101.5); assert.deepStrictEqual(M.sim(s.x, s.R, '2x', 0.01), { pnl: -51.6, why: 'stop', min: 633 }); assert.deepStrictEqual(M.sim(s.x, s.R, 'none', 0.01), { pnl: 36.7, why: 'close', min: 960 }); // held: (0.38 - 0) x 100 - 2 x 0.65
  s = R([0.45, 0.6], [101.2, 100.8], 98.4); assert.deepStrictEqual(M.sim(s.x, s.R, 'inside', 0.01), { pnl: -26.6, why: 'stop', min: 633 }); assert.strictEqual(M.sim(s.x, s.R, 'none', 0.01).pnl, -23.3); // settle 0.6
  s = R([0.45, 0.6], [101.2, 100.8], 90); assert.strictEqual(M.sim(s.x, s.R, 'none', 0.02).pnl, -65.3); // credit 0.36, settle capped at 1
});
t('real readings: a value only when both legs printed in the last 5 minutes; no entry within 10 minutes = skipped', () => {
  const x = { em: 631, path: [631, 632, 633, 640].map(m => ({ min: m, t: m * 60000, c: 101 })) };
  const S = [{ t: 631 * 60000, c: 0.6 }, { t: 640 * 60000, c: 0.5 }], L = [{ t: 626 * 60000, c: 0.2 }];
  const r = M.realReadings(x, S, L); assert.strictEqual(+r.v0.toFixed(2), 0.4); assert.strictEqual(r.i0, 0); assert.strictEqual(r.r[3].v, null);
  assert.strictEqual(M.realReadings({ em: 631, path: [{ min: 650, t: 650 * 60000, c: 1 }] }, [{ t: 650 * 60000, c: 1 }], [{ t: 650 * 60000, c: 1 }]), null);
});
t('bootstrap: seeded and repeatable', () => { const d = [1, 2, 3, -1, 0, 4]; assert.deepStrictEqual(M.boot(d, 7171), M.boot(d, 7171)); });
(async () => { let ok = 0; for (const [n, f] of tests) { try { await f(); ok++; console.log('ok   ' + n); } catch (e) { console.log('FAIL ' + n + '\n' + (e.stack || e)); } } console.log(ok + '/' + tests.length + ' passed'); if (ok !== tests.length) process.exit(1); })();
