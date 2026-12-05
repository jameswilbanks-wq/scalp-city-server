/* CVR study logic on synthetic bars (spec: docs/knowledge/cvr-spec-2026-12-02.md). Plain Node: node test/cvr.test.js */
'use strict';
const assert = require('assert'), C = require('../studies/study_cvr.js');
const tests = [], t = (n, f) => tests.push([n, f]);
const bar = (i, o, h, l, c, v, day) => ({ day: day || '2023-03-01', min: 570 + 15 * i, o, h, l, c, v: v || 1000 });
/* 20 quiet bars, then climax (up) at 20, bearish confirmation at 21, entry bar 22 opens 102.0; short, stop 103, risk 1.0, target 100.5 */
function day(extra, n, climax, conf) {
  const b = []; for (let i = 0; i < 20; i++) b.push(bar(i, 100, 100.2, 99.8, 100, 1000));
  b.push(climax || bar(20, 100, 103, 99.9, 102.5, 4000)); b.push(conf || bar(21, 102.4, 102.5, 101.9, 102.0, 1500));
  b.push(bar(22, 102.0, 102.5, 101.0, 101.5, 1000)); (extra || []).forEach(x => b.push(x));
  while (b.length < (n || 26)) b.push(bar(b.length, 101.5, 101.6, 101.4, 101.5, 1000)); return b;
}
t('short fade hits the 1.5R target: gross 1.5, net 1.5 - 0.02/1.0', () => {
  const r = C.setups(day([bar(23, 101.5, 101.6, 100.4, 100.6, 1000)]), {}); assert.strictEqual(r.length, 1); assert.strictEqual(r[0].side, -1); assert.strictEqual(r[0].why, 'target');
  assert.ok(Math.abs(r[0].gross - 1.5) < 1e-9); assert.ok(Math.abs(r[0].net - 1.48) < 1e-9); assert.ok(Math.abs(r[0].dist - 1.0) < 1e-9);
});
t('stop at the climax high is -1R; a bar touching both stop and target counts the stop', () => {
  const s = C.setups(day([bar(23, 101.5, 103.1, 101.4, 102, 1000)]), {}); assert.strictEqual(s[0].why, 'stop'); assert.ok(Math.abs(s[0].gross + 1) < 1e-9);
  const both = C.setups(day([bar(23, 101.5, 103.2, 100.0, 101, 1000)]), {}); assert.strictEqual(both[0].why, 'stop');
});
t('no volume above 3x (exactly 3x does not count), no confirmation, no trade; doji climax skipped', () => {
  assert.strictEqual(C.setups(day(null, 26, bar(20, 100, 103, 99.9, 102.5, 3000)), {}).length, 0, 'exactly 3x');
  assert.strictEqual(C.setups(day(null, 26, null, bar(21, 102.4, 102.9, 102.3, 102.8, 1500)), {}).length, 0, 'confirmation closes up');
  assert.strictEqual(C.setups(day(null, 26, bar(20, 100, 103, 99.9, 100, 4000)), {}).length, 0, 'doji');
});
t('two-hour clock: exits at the close of the 8th bar after entry; day end closes the rest', () => {
  const long = day(null, 40); const r = C.setups(long, {}); assert.strictEqual(r[0].why, 'clock'); // bars 22..29, exit 101.5 (the flat close), short from 102.0 closed at 101.5: gross +0.5
  assert.ok(Math.abs(r[0].gross - 0.5) < 1e-9);
  const shortDay = C.setups(day(null, 26), {}); assert.strictEqual(shortDay[0].why, 'close'); // bar 22 is the 23rd bar: runs to the last bar of the day
});
t('entry is the open after the confirmation bar; no setup when entry is already beyond the stop', () => {
  const b = day(); b[22] = bar(22, 103.5, 103.6, 103.4, 103.5, 1000); assert.strictEqual(C.setups(b, {}).length, 0);
});
t('long fade after a down climax', () => {
  const b = []; for (let i = 0; i < 20; i++) b.push(bar(i, 100, 100.2, 99.8, 100, 1000));
  b.push(bar(20, 100, 100.1, 97, 97.5, 4000)); b.push(bar(21, 97.6, 98.1, 97.5, 98.0, 1500)); b.push(bar(22, 98.0, 99.7, 97.9, 99.6, 1000)); while (b.length < 26) b.push(bar(b.length, 99.6, 99.7, 99.5, 99.6, 1000));
  const r = C.setups(b, {}); assert.strictEqual(r[0].side, 1); assert.strictEqual(r[0].why, 'target'); assert.ok(Math.abs(r[0].dist - 1.0) < 1e-9);
});
t('variants: mirror trades the climax direction; beyond-close confirmation; no-volume-filter finds more candidates', () => {
  const b = day([bar(23, 101.5, 101.6, 100.4, 100.6, 1000)]);
  assert.strictEqual(C.setups(b, { mirror: true }).length, 0, 'confirmation was against the climax, so the mirror has no setup');
  assert.strictEqual(C.setups(b, { confirm: 'beyond' }).length, 1); // 102.0 < 102.5
  assert.ok(C.setups(b, { noVolFilter: true }).length >= 1);
});
t('summarize and baseline run and are deterministic', () => {
  const s = C.summarize([{ day: '2023-01-02', gross: 1.5, net: 1.48, dist: 1, why: 'target' }, { day: '2023-01-03', gross: -1, net: -1.02, dist: 1, why: 'stop' }]);
  assert.strictEqual(s.n, 2); assert.strictEqual(s.winRate, 0.5); assert.strictEqual(s.pf, 1.45);
  const bars = day(null, 26).concat(day(null, 26).map((x, i) => Object.assign({}, x, { day: '2023-03-02' })));
  const a = C.baseline(bars, [1], 3, 50, 1), b = C.baseline(bars, [1], 3, 50, 1); assert.deepStrictEqual(a, b);
});
t('regular(): converts UTC to ET and keeps only 9:30 to 15:45 bars', () => {
  const r = C.regular([{ t: '2023-03-01T14:30:00Z', o: 1, h: 1, l: 1, c: 1, v: 1 }, { t: '2023-03-01T14:15:00Z', o: 1, h: 1, l: 1, c: 1, v: 1 }, { t: '2023-03-01T21:00:00Z', o: 1, h: 1, l: 1, c: 1, v: 1 }]);
  assert.strictEqual(r.length, 1); assert.strictEqual(r[0].min, 570); assert.strictEqual(r[0].day, '2023-03-01');
});
(async () => { let ok = 0; for (const [n, f] of tests) { try { await f(); ok++; console.log('ok - ' + n); } catch (e) { console.log('FAIL - ' + n + '\n  ' + ((e && e.stack) || e)); process.exitCode = 1; } } console.log(ok + '/' + tests.length + ' passed'); })();
