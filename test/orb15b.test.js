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
(async () => { for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.error('FAIL ' + n + '\n' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
