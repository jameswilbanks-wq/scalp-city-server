/* bt70 ORB15-2 backtest harness (studies/study_orb15_2.js). Run: node test/orb15_2_backtest.test.js */
'use strict';
const assert = require('assert'), S = require('../studies/study_orb15_2.js');
const T0 = Date.parse('2025-03-03T14:30:00Z'); // 9:30 ET (EST)
const bar = (min, o, h, l, c, v) => ({ t: T0 + (min - 570) * 60000, min, o, h, l, c, v: v === undefined ? 1000 : v });
function rnd(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function day(seed) { const r = rnd(seed), drift = (r() - 0.5) * 0.06, out = []; let p = 500; for (let m = 570; m < 960; m++) { const o = p; p = p + drift + (r() - 0.5) * 0.9; const h = Math.max(o, p) + r() * 0.3, l = Math.min(o, p) - r() * 0.3; out.push(bar(m, o, h, l, p, 500 + Math.floor(r() * 3000))); } return out; }

/* 1. one call on the whole day = the live book's first answer from minute-by-minute calls (each model once per day, taken or skipped) */
const key = s => [s.model, s.skip ? 'skip' : s.dir, s.skip ? '' : s.bar.t, s.skip ? '' : s.stopPx].join('|');
function progressive(today) {
  const first = {};
  for (let m = 585; m < 960; m++) { const part = today.filter(x => x.min <= m); for (const s of S.signals(part)) if (!(s.model in first)) first[s.model] = key(s); }
  return first;
}
let compared = 0, fired = 0;
for (let seed = 1; seed <= 40; seed++) {
  const d = day(seed), full = {}; S.signals(d).forEach(s => { full[s.model] = key(s); });
  assert.deepStrictEqual(full, progressive(d), 'day ' + seed + ': full-day signals differ from minute-by-minute'); compared++; fired += Object.keys(full).length;
}
assert.ok(fired > 40, 'the synthetic days produce signals (' + fired + ')');

/* 2. underlying exits: stop, target, +0.5R break-even, same-bar stop before target, 15:30 flat */
const flat = (from, to, px) => { const a = []; for (let m = from; m <= to; m++) a.push(bar(m, px, px + 0.05, px - 0.05, px)); return a; };
const sig = { dir: 1, stopPx: 99, bar: bar(599, 100, 100, 100, 100) }; // long from 100, R = 1, target 101.25
let D = flat(600, 959, 100.2); D[5] = bar(605, 100, 100.1, 98.9, 99.2);
assert.deepStrictEqual([S.underExit(D, sig).why, S.underExit(D, sig).r], ['stop', -1]);
D = flat(600, 959, 100.2); D[5] = bar(605, 100, 101.3, 100, 101.2); assert.deepStrictEqual([S.underExit(D, sig).why, S.underExit(D, sig).r], ['target', 1.25]);
D = flat(600, 959, 100.2); D[3] = bar(603, 100, 100.6, 100.1, 100.5); D[8] = bar(608, 100, 100.1, 99.95, 100);
assert.deepStrictEqual([S.underExit(D, sig).why, S.underExit(D, sig).r], ['breakeven', 0], '+0.5R moves the stop to entry; a later touch of entry exits at 0');
D = flat(600, 959, 100.2); D[3] = bar(603, 100, 100.6, 99.95, 100.5); assert.strictEqual(S.underExit(D, sig).why, 'eod', 'the move to entry applies from the NEXT bar');
D = flat(600, 959, 100.2); D[4] = bar(604, 100, 101.5, 98.5, 100); assert.strictEqual(S.underExit(D, sig).why, 'stop', 'same bar: stop first');
D = flat(600, 959, 100.4); const ue = S.underExit(D, sig); assert.strictEqual(ue.why, 'eod'); assert.strictEqual(ue.xt, T0 + 360 * 60000); assert.ok(Math.abs(ue.r - 0.4) < 1e-9);
assert.strictEqual(S.underExit(D, { dir: 1, stopPx: 100.5, bar: sig.bar }).skip, 'no usable stop distance');
const shortSig = { dir: -1, stopPx: 101, bar: bar(599, 100, 100, 100, 100) }; D = flat(600, 959, 99.8); D[2] = bar(602, 100, 100, 98.7, 98.8);
assert.strictEqual(S.underExit(D, shortSig).why, 'target', 'short target 98.75');

/* 3. option side: entry = open of the first bar within 3 minutes after the candle ends; -50% stop on closes before the exit; else sold at the exit time */
const end = sig.bar.t + 60000, ob = (k, o, c) => ({ t: end + k * 60000, o, c });
const u = { xt: end + 20 * 60000, why: 'target' };
let o = S.optTrade(sig, u, [ob(1, 2.0, 2.1), ob(5, 2.5, 2.6), ob(20, 3.0, 3.1)]); assert.strictEqual(o.pin, 2.0); assert.ok(Math.abs(o.g - 110) < 1e-9, 'sold at the exit-minute bar close 3.10 (bt27 sellAt), got ' + o.g);
o = S.optTrade(sig, u, [ob(0, 2.0, 2.0), ob(4, 1.2, 0.95), ob(20, 3, 3)]); assert.strictEqual(o.why, 'premium stop'); assert.ok(Math.abs(o.g + 105) < 1e-9);
assert.strictEqual(S.optTrade(sig, u, [ob(4, 2, 2)]).skip, 'no usable entry price'); assert.strictEqual(S.optTrade(sig, u, []).skip, 'no option price');
assert.strictEqual(S.occOf('SPY', '2025-03-03', -1, 571.6), 'SPY250303P00572000');

/* 4. decisions */
const sess = { dev: Array.from({ length: 42 }, (_, i) => '2025-x' + i), conf: Array.from({ length: 40 }, (_, i) => '2026-x' + i) };
const mk = (model, g, days) => days.map((d, i) => ({ sym: 'SPY', day: d, model, g: typeof g === 'function' ? g(i) : g }));
const rows = mk('orb15', 5, sess.dev).concat(mk('orb15', 5, sess.conf)).concat(...S.MODELS.map(m => mk(m, i => 20 + (i % 3), sess.dev).concat(mk(m, i => 20 + (i % 3), sess.conf))));
const rB = Object.fromEntries(['orb15'].concat(S.MODELS).map(m => [m, [0.2, 0.1]]));
let A = S.analyze(rows, rB, sess, 300);
assert.strictEqual(A.results.momentum.verdict, 'WORKS'); assert.strictEqual(A.book.verdict, 'BEATS ORB15'); assert.strictEqual(A.results.orb15.verdict, 'control');
A = S.analyze(rows, Object.assign({}, rB, { momentum: [-0.1] }), sess, 300); assert.strictEqual(A.results.momentum.verdict, 'DOES NOT WORK', 'Layer B below zero fails (6)');
A = S.analyze(rows.filter(r => !(r.model === 'sweep' && r.day.startsWith('2026'))), rB, sess, 300); assert.strictEqual(A.results.sweep.verdict, 'INCONCLUSIVE', 'under 30 confirmation trades');
assert.strictEqual(A.gate.ok, false, 'C0 at $3/trade on 82 trades is not bt27');
console.log('orb15-2 backtest: all passed (' + compared + ' days compared, ' + fired + ' first signals)');
