/* bt74 harness (studies/study_exh.js, tools/run_exh_local.js; spec docs/exhaustion-study-spec.md). Synthetic sessions only: no data cache, no network. Run: node test/exh_study.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const S = require('../studies/study_exh.js'), R = require('../tools/run_exh_local.js');
const tests = [], t = (n, f) => tests.push([n, f]);
/* 5 minute groups [o, h, l, c, v] -> five 1 minute bars each, from 09:30 */
const day = groups => { const mins = []; groups.forEach((g, k) => { const m = 570 + 5 * k, [o, h, l, c, v] = g, q = [[o, o, o, o], [o, h, o, h], [h, h, l, l], [l, l, l, c], [c, c, c, c]]; q.forEach((b, i) => mins.push({ m: m + i, o: b[0], h: b[1], l: b[2], c: b[3], v: (v || 1000) / 5 })); }); return { day: '2026-01-05', mins }; };
const flat = n => Array.from({ length: n }, () => [100, 100.05, 99.95, 100]);
const run8 = flat(6).concat(Array.from({ length: 8 }, (_, k) => [100 + 0.1 * k, 100.1 + 0.1 * k + 0.02, 100 + 0.1 * k - 0.02, 100.1 + 0.1 * k]));
const X = [100.82, 101.0, 100.80, 100.82, 3000]; // the rejection candle: edge 100.80, stop 101.01
/* after X: price breaks 100.80 and falls to the VWAP-ish target, or rises through the stop */
const down = run8.concat([X], [[100.82, 100.82, 100.5, 100.55, 1000], [100.55, 100.55, 100.2, 100.25, 1000], [100.25, 100.25, 100.0, 100.05, 1000]]);
const up = run8.concat([X], [[100.85, 101.05, 100.85, 101.0, 1000], [100.9, 100.9, 100.6, 100.65, 1000]]); // the wick high is taken out first, the edge breaks only afterwards
t('short setup, price falls: entry at the edge, target exit, R from the actual risk, nothing before the turn candle completes', () => {
  const r = S.trade(day(down), 'A1'); assert.ok(r, 'a trade'); assert.strictEqual(r.dir, -1); assert.strictEqual(r.entry, 100.8); assert.strictEqual(r.stop, 101.01); assert.strictEqual(r.why, 'target');
  assert.ok(r.exit < 100.8 && r.exit > 100.0 && r.pnl > 0.2, 'exit ' + r.exit); assert.ok(Math.abs(r.risk - 0.21) < 1e-9); assert.ok(S.netR(r, 0.02) > 0.5);
  const early = day(down); early.mins = early.mins.filter(b => b.m < 645); assert.strictEqual(S.trade(early, 'A1'), null, 'X is not complete before 10:40');
});
t('price runs through the stop after the break: the stop is the exit, a loss of one R plus cost', () => {
  const g = run8.concat([X], [[100.82, 100.82, 100.78, 100.79, 1000], [100.79, 101.3, 100.79, 101.2, 1000]]);
  const r = S.trade(day(g), 'A1'); assert.ok(r); assert.strictEqual(r.why, 'stop'); assert.ok(Math.abs(S.netR(r, 0) + 1) < 1e-6, 'about -1R before cost: ' + S.netR(r, 0));
});
t('setup dies when the stop is hit before the break: no trade even if price then breaks the edge', () => {
  const r = S.trade(day(up), 'A1'); assert.strictEqual(r, null);
});
t('control A6: same entry and the same distances, opposite side', () => {
  const a = S.trade(day(down), 'A1'), c = S.trade(day(down), 'A6'); assert.ok(a && c); assert.strictEqual(c.dir, 1); assert.strictEqual(c.entry, a.entry); assert.ok(Math.abs(c.risk - a.risk) < 1e-9);
  assert.ok(Math.abs(c.stop - (a.entry - a.risk)) < 1e-9 && Math.abs(c.target - (a.entry + (a.entry - a.target))) < 1e-9); assert.ok(c.pnl < 0, 'the long loses when the short wins');
});
t('arms: the strict arm (A2) and the volume arms read the same session differently', () => {
  assert.ok(S.trade(day(down), 'A3'), 'no volume rule still trades'); const quiet = day(down); quiet.mins.forEach(b => { if (b.m >= 640 && b.m < 645) b.v = 100; });
  assert.strictEqual(S.trade(quiet, 'A1'), null, 'volume 1x not met'); assert.ok(S.trade(quiet, 'A3'), 'A3 has no volume rule'); assert.strictEqual(S.trade(day(down), 'A4') !== null, true, '3x the run, A4 asks 2x');
});
t('no chase: a gap open far below the edge is not entered', () => {
  const g = run8.concat([X], [[100.3, 100.3, 100.1, 100.15, 1000]]); assert.strictEqual(S.trade(day(g), 'A1'), null);
});
t('run() counts sessions without a signal and respects the period', () => {
  const a = day(down), b = day(flat(60)); b.day = '2026-01-06'; const out = S.run([a, b, Object.assign({}, a, { day: '2030-01-01' })], 'A1', ['2026-01-01', '2026-12-31']);
  assert.strictEqual(out.sessions, 2); assert.strictEqual(out.trades.length, 1);
});
t('runner refuses an unfrozen spec; the harness is pure and the runner has no network or order code', () => {
  assert.ok(R.isFrozen('# x - spec FROZEN 2026-12-12 before any data was read') && !R.isFrozen('# x - DRAFT\nFROZEN 2026-12-12'));
  for (const f of ['studies/study_exh.js', 'tools/run_exh_local.js']) { const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''); assert.ok(!/fetch\(|https?:|process\.env|apTrade|place_|kset|kget|supabase|alpaca/i.test(src.replace(/harness_local[^'"]*/g, '')), f + ' is read-only'); }
  assert.ok(/require\('\.\.\/src\/exh\.js'\)/.test(fs.readFileSync(path.join(__dirname, '..', 'studies/study_exh.js'), 'utf8')), 'uses the live module');
});
for (const [n, f] of tests) { try { f(); console.log('ok   ' + n); } catch (e) { console.error('FAIL ' + n + '\n' + (e && e.stack || e)); process.exitCode = 1; } }
console.log(tests.length + ' tests');
