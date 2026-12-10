'use strict';
/* ORB15-2 filter (src/orb15b.js) and its wiring in server.js. */
const assert = require('assert'), fs = require('fs'), path = require('path'), Orb15 = require('../src/orb15.js'), B = require('../src/orb15b.js');
let pass = 0; const tests = []; const t = (n, f) => tests.push([n, f]);
// range 9:30-9:44 = 100.0-101.0 at 100 shares a bar; bars 9:45-9:58 as given in o.mid; the 10:00 candle closes at minute 599
function day(o) {
  const bars = []; const add = (min, h, l, c, v) => bars.push({ t: bars.length * 60000, min, h, l, c, v });
  for (let m = 570; m <= 584; m++) add(m, 101, 100, 100.5, 100);
  const mid = Object.assign({ h: 100.8, l: 100.2, c: 100.5, v: 100 }, o.mid || {});
  for (let m = 585; m <= 598; m++) add(m, mid.h, mid.l, mid.c, mid.v);
  add(599, 102, 100.9, o.close, o.lastVol || 100);
  return bars;
}
const run = (d) => B.check(d, Orb15.find(d));
t('long above VWAP, in the first hour, with enough volume is taken', () => { const r = run(day({ close: 101.5, mid: { v: 200 }, lastVol: 3000 })); assert.strictEqual(r.ok, true, r.why); assert.ok(r.brkVol >= r.orVol); });
t('low-volume break is skipped', () => { const r = run(day({ close: 101.5, mid: { v: 10 }, lastVol: 10 })); assert.strictEqual(r.ok, false); assert.ok(/volume/.test(r.why)); });
t('long that closes under VWAP is skipped', () => { const r = run(day({ close: 101.1, mid: { h: 102, l: 101.8, c: 101.9, v: 1000 } })); assert.strictEqual(r.ok, false); assert.ok(/VWAP/.test(r.why), r.why); });
t('short below VWAP is taken', () => { const d = day({ close: 99.5, mid: { v: 200 }, lastVol: 3000 }); const r = B.check(d, Orb15.find(d)); assert.strictEqual(r.ok, true, r.why); });
t('a first break after 10:30 is skipped', () => {
  const d = day({ close: 100.5 }); // 10:00 candle inside the range
  for (let m = 600; m <= 643; m++) d.push({ t: d.length * 60000, min: m, h: 100.8, l: 100.2, c: 100.5, v: 100 });
  d.push({ t: d.length * 60000, min: 644, h: 102, l: 101.5, c: 101.9, v: 9000 }); // the 10:30 candle closes at 644
  const f = Orb15.find(d); assert.strictEqual(f.bar.min, 644); const r = B.check(d, f); assert.strictEqual(r.ok, false); assert.ok(/10:30/.test(r.why), r.why);
});
t('no volume data and no signal are not ok', () => { assert.strictEqual(B.check([], null).ok, false); const d = day({ close: 101.5 }); d.forEach(x => { x.v = 0; }); assert.strictEqual(B.check(d, Orb15.find(d)).why, 'no volume data'); });
t('server wires the ORB15-2 book (key orb2k) from the same first-break signal', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.ok(/async function orb2Look\(\)/.test(src) && /r\.orb2k/.test(src) && /Orb15B\.check\(/.test(src) && /ORB2_ON/.test(src), 'orb2 wiring');
});
// ---- the slides' other models: candle-by-candle synthetic days (cand = one candle of `size` minutes with the given o/h/l/c and total volume v)
function cand(out, st, size, o, h, l, c, v) { for (let k = 0; k < size; k++) { const cc = k === size - 1 ? c : o + (c - o) * (k + 1) / size, oo = k === 0 ? o : o + (c - o) * k / size; out.push({ t: out.length * 60000, min: st + k, o: oo, h: k === 1 ? h : Math.max(oo, cc), l: k === 2 ? l : Math.min(oo, cc), c: cc, v: v / size }); } }
const base = (o, c) => { const d = []; cand(d, 570, 15, o, 101, 100, c, 1500); return d; }; // range 100-101, volume 1500
t('retest: long break, stays beyond, retests the green line and holds above VWAP -> entry with the other side as stop', () => {
  const d = base(100.5, 100.5); cand(d, 585, 15, 100.6, 101.8, 100.6, 101.6, 3000); cand(d, 600, 5, 101.6, 101.9, 101.55, 101.8, 300); cand(d, 605, 5, 101.8, 101.85, 101.05, 101.5, 400);
  const r = B.retest(d, 'am'); assert.ok(r, 'a retest'); assert.strictEqual(r.dir, 1); assert.strictEqual(r.stopPx, 100); assert.strictEqual(r.bar.min, 609); assert.strictEqual(r.model, 'retest_am');
  const d2 = base(100.5, 100.5); cand(d2, 585, 15, 100.6, 101.8, 100.6, 101.6, 3000); cand(d2, 600, 5, 101.6, 101.9, 100.7, 100.9, 400); cand(d2, 605, 5, 100.9, 101.2, 101.0, 101.5, 400);
  assert.strictEqual(B.retest(d2), null, 'a 5-minute close back inside the range voids the retest');
  const d3 = base(100.5, 100.5); cand(d3, 585, 15, 100.6, 101.8, 100.6, 101.6, 3000); cand(d3, 600, 5, 101.6, 101.9, 101.55, 101.8, 300); assert.strictEqual(B.retest(d3), null, 'no pullback yet, no entry');
});
t('sweep flip: sweep above in the first hour, recover inside, then break the low with volume -> short, stop at the sweep high', () => {
  const d = base(100.5, 100.5); cand(d, 585, 15, 100.6, 101.6, 100.6, 101.4, 1000); cand(d, 600, 15, 101.4, 101.5, 100.4, 100.6, 1000); cand(d, 615, 15, 100.6, 100.7, 99.2, 99.4, 2000);
  const r = B.sweep(d); assert.ok(r, 'a sweep flip'); assert.strictEqual(r.dir, -1); assert.strictEqual(r.stopPx, 101.6); assert.strictEqual(r.bar.min, 629);
  const d2 = base(100.5, 100.5); cand(d2, 585, 15, 100.6, 101.6, 100.6, 101.4, 1000); cand(d2, 600, 15, 101.4, 101.5, 100.4, 100.6, 1000); cand(d2, 615, 15, 100.6, 100.7, 99.2, 99.4, 500);
  assert.strictEqual(B.sweep(d2), null, 'weak volume on the flip break');
  const d3 = base(100.5, 100.5); cand(d3, 585, 15, 100.6, 101.6, 100.6, 101.4, 1000); cand(d3, 600, 15, 101.4, 101.9, 101.3, 101.7, 1000); assert.strictEqual(B.sweep(d3), null, 'no recovery, no sweep');
});
t('rejection: wick above the high that closes back inside, bearish, under VWAP -> short at the wick high; the mirror long', () => {
  const d = base(100.9, 100.9); cand(d, 590, 5, 100.85, 101.6, 100.6, 100.7, 500);
  const r = B.rejection(d); assert.ok(r, 'a rejection'); assert.strictEqual(r.dir, -1); assert.strictEqual(r.stopPx, 101.6); assert.strictEqual(r.bar.min, 594);
  const d2 = base(100.1, 100.1); cand(d2, 590, 5, 100.15, 100.35, 99.4, 100.3, 500);
  const r2 = B.rejection(d2); assert.ok(r2, 'a long rejection'); assert.strictEqual(r2.dir, 1); assert.strictEqual(r2.stopPx, 99.4);
  const d3 = base(100.9, 100.9); cand(d3, 590, 5, 100.85, 101.6, 100.6, 101.2, 500); assert.strictEqual(B.rejection(d3), null, 'closes outside the range: that is a breakout, not a rejection');
  const d4 = base(100.9, 100.9); cand(d4, 645, 5, 100.85, 101.6, 100.6, 100.7, 500); assert.strictEqual(B.rejection(d4), null, 'after 10:30 it is not taken');
});
t('retest_pm: only after lunch and only once over-extended (0.5 W beyond the edge); not in the morning', () => {
  const mk = (retestAt, lv) => { const d = base(100.5, 100.5); cand(d, 585, 15, 100.6, 101.8, 100.6, 101.6, 3000); for (let st = 600; st < retestAt; st += 5) cand(d, st, 5, lv, lv + 0.05, lv - 0.05, lv, 100); cand(d, retestAt, 5, 101.6, 101.65, 101.05, 101.5, 300); return d; };
  const r = B.retest(mk(785, 101.6), 'pm'); assert.ok(r, 'a pm retest'); assert.strictEqual(r.model, 'retest_pm'); assert.strictEqual(r.dir, 1); assert.strictEqual(r.bar.min, 789);
  assert.strictEqual(B.retest(mk(785, 101.3), 'pm'), null, 'price never went 0.5 W beyond the edge: not over-extended');
  assert.strictEqual(B.retest(mk(700, 101.6), 'pm'), null, 'a midday retest before 13:04 is not an after-lunch retest');
});
t('momentum5: first 5-minute break in the first hour, right side of VWAP, with volume; reports why when a filter fails', () => {
  const d = base(100.5, 100.5); cand(d, 585, 5, 100.6, 101.7, 100.6, 101.5, 900);
  const r = B.momentum5(d); assert.ok(r && r.why === null, r && r.why); assert.strictEqual(r.dir, 1); assert.strictEqual(r.stopPx, 100); assert.strictEqual(r.bar.min, 589);
  const d2 = base(100.5, 100.5); cand(d2, 585, 5, 100.6, 101.7, 100.6, 101.5, 100); assert.ok(/volume/.test(B.momentum5(d2).why));
  const d3 = base(100.5, 100.5); cand(d3, 645, 5, 100.6, 101.7, 100.6, 101.5, 900); assert.ok(/10:30/.test(B.momentum5(d3).why));
  assert.strictEqual(B.momentum5(base(100.5, 100.5)), null, 'no break yet');
});
t('sweep needs a reversal candle on the recovery (the caption: reversal candlestick at the level)', () => {
  const d = base(100.5, 100.5); cand(d, 585, 15, 100.6, 101.6, 100.6, 101.4, 1000); cand(d, 600, 15, 100.4, 101.5, 100.4, 100.6, 1000); cand(d, 615, 15, 100.6, 100.7, 99.2, 99.4, 2000);
  assert.strictEqual(B.sweep(d), null, 'the recovery candle closed inside but was bullish after an up-sweep');
});
t('server runs all six models once per symbol per day', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.ok(/Object\.keys\(Orb15B\.models\)/.test(src) && /r\.orb2k\.done\[dk\]/.test(src) && /model: c\.model/.test(src), 'all models wired with a done key per model');
});
(async () => { for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.error('FAIL ' + n + '\n' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
