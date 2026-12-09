/* bt58 9AM study harness: replay of the rule on a made-up session, the control, statistics and the frozen spec. Run: node test/am9_study.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), S = require('../studies/study_am9.js'), R = require('../tools/run_am9_local.js');
const bar = (m, h, l, c) => ({ m, o: c, h, l, c, v: 1000 });
function session(day, tail) {
  const mins = [];
  for (let m = 570; m <= 629; m++) mins.push(bar(m, 100.40, 100.10, 100.25));
  mins[30] = bar(600, 100.50, 100.10, 100.25); mins[40] = bar(610, 100.40, 99.80, 100.25); mins[59] = bar(629, 100.40, 100.30, 100.35);
  mins.push(bar(630, 100.45, 100.30, 100.40), bar(631, 100.52, 100.40, 100.45), bar(632, 100.42, 100.15, 100.20), bar(633, 100.25, 100.10, 100.15));
  return { day, mins: mins.concat(tail) };
}
const fall = session('2026-01-05', [bar(634, 100.26, 100.15, 100.20), bar(635, 100.20, 100.05, 100.10), bar(636, 100.10, 99.79, 99.85)]);
let t = S.trade(fall, 'A1');
assert.deepStrictEqual([t.dir, t.entry, t.why], [-1, 100.25, 'target']); assert.ok(Math.abs(t.risk - 0.29) < 1e-9 && Math.abs(t.pnl - 0.45) < 1e-9);
assert.ok(Math.abs(S.netR(t, 0.02) - (0.45 - 0.02) / 0.29) < 1e-9, 'net R = (price gain - cost) / risk');
// the control: the opposite side with the same distances, so the same fall is a stop-out
const c = S.trade(fall, 'A6'); assert.deepStrictEqual([c.dir, c.entry, c.why], [1, 100.25, 'stop']); assert.ok(Math.abs(c.pnl + 0.40) < 1e-9, 'the bar opens at 99.85, under the 99.96 stop: a gap fills at the open');
// a rise through the stop, and the same bar reaching both stop and target counts as the stop
t = S.trade(session('d', [bar(634, 100.26, 100.15, 100.20), bar(635, 100.60, 100.20, 100.55)]), 'A1'); assert.strictEqual(t.why, 'stop'); assert.ok(Math.abs(t.pnl + 0.30) < 1e-9, 'opens at 100.55, over the 100.54 stop: filled at the open');
t = S.trade(session('d', [bar(634, 100.26, 100.15, 100.20), bar(635, 100.60, 99.70, 100.00)]), 'A1'); assert.strictEqual(t.why, 'stop', 'stop and target in one bar: the stop');
// an entry bar that also reaches the stop is not judged on the stop (the spec's stated limit), and no retest means no trade
t = S.trade(session('d', [bar(634, 100.60, 100.15, 100.20), bar(635, 100.20, 99.70, 99.80)]), 'A1'); assert.strictEqual(t.why, 'target');
assert.strictEqual(S.trade(session('d', [bar(634, 100.20, 100.10, 100.15), bar(635, 100.15, 100.05, 100.10)]), 'A1'), null, 'zone never retested');
// time exit at the 12:59 bar close
const slow = []; for (let m = 634; m <= 780; m++) slow.push(bar(m, 100.20 + (m === 634 ? 0.06 : 0), 100.15, 100.18));
t = S.trade(session('d', slow), 'A1'); assert.strictEqual(t.why, 'time'); assert.ok(Math.abs(t.exit - 100.18) < 1e-9);
// arms
const fall2 = session('2026-01-07', [bar(634, 100.30, 100.15, 100.20), bar(635, 100.20, 100.05, 100.10), bar(636, 100.10, 99.79, 99.85)]); // reaches the middle of the displacement bar, not the gap edge
assert.strictEqual(S.trade(fall2, 'A3').kind, 'mid'); assert.ok(Math.abs(S.trade(fall2, 'A3').entry - 100.285) <= 0.0051); assert.strictEqual(S.trade(fall, 'A3'), null, 'A3 needs the retest to reach the middle'); assert.ok(S.trade(fall, 'A5').target > S.trade(fall, 'A1').target);
// period split and per-day average over ALL sessions
const calm = session('2026-01-06', []); calm.mins = calm.mins.slice(0, 60); // no signal
const res = S.run([fall, calm], 'A1', ['2026-01-01', '2026-12-31']); const sm = S.summarize(res, 0.02);
assert.deepStrictEqual([sm.n, sm.sessions, sm.targets], [1, 2, 1]); assert.ok(Math.abs(sm.perDay - (0.45 - 0.02) / 2) < 1e-3, 'dollars per share per session, no-signal days count as zero');
assert.strictEqual(S.run([fall], 'A1', ['2027-01-01', '2027-12-31']).sessions, 0);
// bootstrap: same seed, same answer; days travel together
const rows = [1, 2, 3, 4, 5, 6].map(i => ({ day: 'd' + (i % 3), v: i / 10 })); assert.deepStrictEqual(S.bootDays(rows, 200, 5), S.bootDays(rows, 200, 5));
const ci = S.bootDays(rows, 400, 5); assert.ok(ci.lo <= ci.hi && ci.lo >= 0.1 && ci.hi <= 0.6);
// the pass rule
const ok = { A1: { n: 150, meanR: 0.2, meanRdrop5: 0.1 }, A6: { meanR: -0.1 }, diffCI: { lo: 0.1, hi: 0.5 } };
assert.strictEqual(S.verdict(ok, ok).verdict, 'SUPPORTED');
assert.strictEqual(S.verdict(Object.assign({}, ok, { A1: { n: 50, meanR: 0.2, meanRdrop5: 0.1 } }), ok).verdict, 'INCONCLUSIVE');
assert.ok(/A6/.test(S.verdict(Object.assign({}, ok, { A6: { meanR: 0.19 } }), ok).why.join()), 'no better than the opposite side: not supported');
assert.strictEqual(S.verdict(ok, Object.assign({}, ok, { A1: { n: 150, meanR: -0.01, meanRdrop5: 0.1 } })).verdict, 'NOT SUPPORTED');
// the frozen spec: first line says so and the runner refuses otherwise
const spec = fs.readFileSync(path.join(__dirname, '..', 'docs', 'am9-study-spec.md'), 'utf8');
assert.ok(R.isFrozen(spec), 'spec is marked FROZEN on its first line'); assert.ok(!R.isFrozen('# draft'));
assert.ok(/seed 58585/.test(spec) && S.CONST.SEED === 58585 && /2,000 resamples/.test(spec) && S.CONST.BOOT === 2000, 'spec and code agree on seed and resamples');
assert.ok(/2021-01-01 to 2024-12-31/.test(spec) && S.CONST.DEV[0] === '2021-01-01' && S.CONST.DEV[1] === '2024-12-31' && /2025-01-01 to 2026-12-04/.test(spec) && S.CONST.HOLD[1] === '2026-12-04');
console.log('am9 study: all passed');
