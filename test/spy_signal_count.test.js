/* bt45 SPY scalper signal-count study (spec docs/scalper-signal-count-spec.md; James 2026-12-04: "the point of the scalper is to trade maybe 20 times per session day. 0 is unacceptable."): offline tests of the pure parts. Run: node test/spy_signal_count.test.js */
'use strict';
const assert = require('assert'), S = require('../studies/study_spy_signal_count.js'), tests = [], t = (n, f) => tests.push([n, f]);
const mkBars = (opts) => { opts = opts || {}; const b = []; for (let m = 571; m <= 695; m++) { if (m === opts.missing) continue; const c = 500 + 0.05 * (m - 571); b.push({ m, c, h: c + 0.02, l: opts.dip === m ? c - 1.0 : c - 0.02, v: 100 }); } return b; };
t('a pullback bar touching VWAP then a close above it gives a call signal inside the window only', () => {
  const r = S.signalsForDay(mkBars({ dip: 600 })); assert.strictEqual(r.gap, null); assert.ok(r.signals.length >= 1, 'no signal'); assert.ok(r.signals.every(s => s.m >= 585 && s.m < 690), 'outside window'); assert.strictEqual(r.signals[0].side, 'C'); assert.strictEqual(r.signals[0].m, 601); assert.strictEqual(r.signals[0].strike, Math.floor(r.signals[0].close + 0.5));
});
t('a smooth trend with no pullback gives no signal', () => { assert.strictEqual(S.signalsForDay(mkBars()).signals.length, 0); });
t('live-engine halt rule: a missing minute stops the day, so later signals are not counted and the gap minute is reported', () => {
  const a = S.signalsForDay(mkBars({ dip: 600, missing: 590 })); assert.strictEqual(a.gap, 590); assert.strictEqual(a.signals.length, 0);
  const b = S.signalsForDay(mkBars({ dip: 600, missing: 640 })); assert.strictEqual(b.gap, 640); assert.ok(b.signals.length >= 1 && b.signals.every(s => s.m < 640));
});
t('sequence: 4 minute hold plus 3 minute cooldown, cap respected', () => {
  const sg = [600, 602, 607, 608, 614, 621].map(m => ({ m })); assert.strictEqual(S.sequence(sg, Infinity), 4); assert.strictEqual(S.sequence(sg, 2), 2); assert.strictEqual(S.sequence([], 6), 0);
});
t('analyze: all days counted (zero days too), price gates use the print in dollars, missing prints counted, train/lock split', () => {
  const rows = [{ day: '2025-05-01', gap: null, sigs: [{ m: 600, px: 1.2 }, { m: 620, px: 2.5 }, { m: 640, px: null }] }, { day: '2025-05-02', gap: 600, sigs: [] }, { day: '2026-03-02', gap: null, sigs: [{ m: 650, px: 3.5 }] }];
  const a = S.analyze(rows); assert.strictEqual(a.all.sessions, 3); assert.strictEqual(a.all.rawMean, 1.33); assert.strictEqual(a.all.zeroShare, 0.33); assert.strictEqual(a.all.gapDays, 1); assert.strictEqual(a.all.noOptionPrint, 1);
  assert.strictEqual(a.all.gate_frozen.signalsPassing, 1); assert.strictEqual(a.all.gate_ssc2.signalsPassing, 2); assert.strictEqual(a.train.sessions, 2); assert.strictEqual(a.lock.sessions, 1); assert.deepStrictEqual(a.gapSample, [['2025-05-02', 600]]);
});
(async () => { let f = 0; for (const [n, fn] of tests) { try { await fn(); console.log('ok -', n); } catch (e) { f++; console.log('FAIL -', n, '\n   ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n    ') : e); } } console.log(f ? 'FAILED ' + f : 'all passed (' + tests.length + ')'); process.exit(f ? 1 : 0); })();
