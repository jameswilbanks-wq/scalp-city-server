/* 9AM book: the pure rules (analyze) and the paper book. Run: node test/am9.test.js */
'use strict';
const assert = require('assert'), A = require('../src/am9.js');
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-6, (m || '') + ' ' + a + ' vs ' + b);
const bar = (min, h, l, c) => ({ min, h, l, c });
/* a first hour around 100: H 100.50 at 600, L 99.80 at 610 */
function candle() {
  const out = [];
  for (let m = 570; m <= 629; m++) out.push(bar(m, 100.40, 100.10, 100.25));
  out[30] = bar(600, 100.50, 100.10, 100.25); out[40] = bar(610, 100.40, 99.80, 100.25); out[59] = bar(629, 100.40, 100.30, 100.35);
  return out;
}
/* high sweep, displacement through the swing, a gap */
const sweepDay = () => candle().concat([bar(630, 100.45, 100.30, 100.40), bar(631, 100.52, 100.40, 100.45), bar(632, 100.42, 100.15, 100.20), bar(633, 100.25, 100.10, 100.15)]);
const flip = bars => bars.map(b => bar(b.min, 200 - b.l, 200 - b.h, 200 - b.c)); // the mirror image: a low sweep and a buy

// waiting, incomplete, range
assert.strictEqual(A.analyze(candle().slice(0, 50)).stage, 'wait', 'before 10:30 nothing is known');
assert.strictEqual(A.analyze(candle().filter((b, i) => i % 6 !== 0 || i === 59)).stage, 'incomplete', 'fewer than 55 first-hour bars');
const flat = []; for (let m = 570; m <= 629; m++) flat.push(bar(m, 100.05, 100.00, 100.02));
assert.strictEqual(A.analyze(flat).stage, 'skip', 'range under 0.15% of price');
assert.ok(/outside 0.15% to 0.80%/.test(A.analyze(flat).why));
const wide = candle(); wide[10] = bar(580, 101.5, 100.10, 100.25);
assert.strictEqual(A.analyze(wide).stage, 'skip', 'range over 0.80%');

// the short setup
let a = A.analyze(sweepDay());
assert.strictEqual(a.stage, 'ready'); const s = a.sig;
assert.strictEqual(s.dir, -1); assert.strictEqual(s.side, 'high'); assert.strictEqual(s.kind, 'fvg');
near(s.H, 100.5); near(s.L, 99.8); near(s.S, 100.52); near(s.swing, 100.30); near(s.edge, 100.25); near(s.stop, 100.54); near(s.target, 99.8);
assert.ok(s.reward / s.risk >= 1.5 && s.risk / s.edge <= 0.003); assert.strictEqual(s.deadline, 647);

// no lookahead: the same answer on every prefix once it exists
assert.strictEqual(A.analyze(sweepDay().slice(0, -1)).stage, 'swept', 'displacement seen, still waiting for the gap bar');
assert.strictEqual(A.analyze(sweepDay().slice(0, -2)).stage, 'swept', 'sweep done, no displacement yet');
assert.strictEqual(A.analyze(sweepDay().slice(0, -3)).stage, 'watching', 'before the sweep bar closes back');
const more = sweepDay().concat([bar(634, 101.9, 98, 99)]);
assert.deepStrictEqual(A.analyze(more).sig, s, 'later bars never change a finished setup');

// the mirror: a low sweep is a buy
a = A.analyze(flip(sweepDay()));
assert.strictEqual(a.stage, 'ready'); assert.strictEqual(a.sig.dir, 1); assert.strictEqual(a.sig.side, 'low');
near(a.sig.edge, 99.75); near(a.sig.stop, 99.46); near(a.sig.target, 200 - 99.8);

// a breakout (5 minutes beyond the level) is not a sweep, and that side is dead
const brk = candle().concat([630, 631, 632, 633, 634, 635].map(m => bar(m, 100.70, 100.52, 100.60)));
assert.strictEqual(A.analyze(brk).stage, 'watching');
assert.strictEqual(A.analyze(brk.concat([bar(719, 100.4, 100.3, 100.35)])).stage, 'nosweep', 'window over, no sweep');
// a sweep with no displacement within 15 minutes
const lazy = candle().concat([bar(630, 100.45, 100.30, 100.40), bar(631, 100.52, 100.40, 100.45)]); for (let m = 632; m <= 650; m++) lazy.push(bar(m, 100.46, 100.40, 100.44));
assert.strictEqual(A.analyze(lazy).stage, 'expired');
// no gap: the middle of the displacement bar
const nogap = candle().concat([bar(630, 100.45, 100.30, 100.40), bar(631, 100.52, 100.40, 100.45), bar(632, 100.42, 100.15, 100.20), bar(633, 100.45, 100.18, 100.30)]);
a = A.analyze(nogap); assert.strictEqual(a.sig.kind, 'mid'); assert.ok(Math.abs(a.sig.edge - (100.42 + 100.15) / 2) <= 0.005 + 1e-9, 'middle of the displacement bar, to the cent');
// a stop too far, and reward under 1.5
const far = candle().concat([bar(630, 100.45, 100.30, 100.40), bar(631, 100.90, 100.40, 100.45), bar(632, 100.42, 100.15, 100.20), bar(633, 100.25, 100.10, 100.15)]);
assert.strictEqual(A.analyze(far).stage, 'toofar');
const lowrr = candle(); lowrr[40] = bar(610, 100.40, 100.00, 100.25);
assert.strictEqual(A.analyze(lowrr.concat(sweepDay().slice(60))).stage, 'norr');
// study arms: middle only, 70% target
assert.strictEqual(A.analyze(sweepDay(), { MID_ONLY: true }).sig.kind, 'mid');
assert.ok(Math.abs(A.analyze(sweepDay(), { TARGET_FRAC: 0.7 }).sig.target - (100.25 - 0.45 * 0.7)) <= 0.0051, '70% of the way, to the cent');

// touched
assert.ok(!A.touched(s, 100.24) && A.touched(s, 100.25) && A.touched(s, 100.40) && !A.touched(s, 100.54) && !A.touched(s, 99.8));
const l = A.analyze(flip(sweepDay())).sig; assert.ok(A.touched(l, 99.75) && !A.touched(l, 99.76) && !A.touched(l, 99.46));

/* the book */
(async () => {
  let now = Date.parse('2026-12-09T15:40:00Z'), mn = 640, px = 100.0, bid = 1.0, ask = 1.02, qa = 1.01, bars = sweepDay(), on = null; const sigs = [];
  const r = { day: '2026-12-09' };
  const mk = () => A.create({ now: () => now, rec: () => r, save: () => {}, minOf: () => mn, on: () => on, bars: s => s === 'SPY' ? bars : [], price: () => ({ p: px, t: now }),
    pick: async () => ({ inst: 'SPY261209P00101000', type: 'put', strike: 101, exp: '2026-12-09', ask, bid }), quotes: async () => ({ SPY261209P00101000: { bid_price: String(bid), ask_price: String(qa) } }), logSignal: (...x) => sigs.push(x) });
  let x = mk();
  await x.tick(); assert.strictEqual(r.am9k.open.length, 0, 'price is not at the edge yet'); assert.strictEqual(r.am9k.st.SPY.stage, 'ready');
  px = 100.25; now += 2000; await x.tick();
  assert.strictEqual(r.am9k.open.length, 1, 'touching the edge buys the put at the middle'); assert.strictEqual(r.am9k.open[0].entryAsk, 1.01); assert.strictEqual(r.am9k.done.SPY, 'taken');
  assert.deepStrictEqual([r.am9k.open[0].stopU, r.am9k.open[0].targetU, r.am9k.open[0].dir], [100.54, 99.8, -1]);
  bid = 1.2; ask = 1.22; px = 100.1; now += 2000; await x.tick(); assert.strictEqual(r.am9k.open.length, 1, 'between the stop and the target: hold');
  bid = 1.5; ask = 1.52; px = 99.79; now += 2000; await x.tick();
  assert.strictEqual(r.am9k.trades[0].reason, 'target'); assert.strictEqual(r.am9k.trades[0].pnl, 49); assert.strictEqual(r.am9k.pnl, 49); assert.strictEqual(r.am9k.open.length, 0);
  px = 100.25; bid = 1.0; ask = 1.02; now += 2000; await x.tick(); assert.strictEqual(r.am9k.open.length, 0, 'one trade per symbol per day');

  // stop, premium stop, time, missed fill, deadline, switch, daily loss
  const fresh = () => { Object.keys(r).forEach(k => delete r[k]); r.day = '2026-12-09'; mn = 640; px = 100.0; bid = 1.0; ask = 1.02; qa = 1.01; on = null; bars = sweepDay(); return mk(); };
  const enter = async () => { px = 100.25; now += 2000; await x.tick(); };
  x = fresh(); await x.tick(); await enter(); px = 100.54; bid = 0.8; now += 2000; await x.tick(); assert.strictEqual(r.am9k.trades[0].reason, 'stop');
  x = fresh(); await x.tick(); await enter(); px = 100.3; bid = 0.6; now += 2000; await x.tick(); assert.strictEqual(r.am9k.trades[0].reason, 'premium stop', '35% under the fill');
  x = fresh(); await x.tick(); await enter(); mn = 780; px = 100.3; bid = 1.1; now += 2000; await x.tick(); assert.strictEqual(r.am9k.trades[0].reason, 'time', 'out at 13:00');
  x = fresh(); await x.tick(); ask = 1.30; bid = 1.28; qa = 1.30; await enter(); assert.strictEqual(r.am9k.open.length, 0); now += 11000; await x.tick(); assert.strictEqual(r.am9k.missed.length, 1, 'ask never came to the middle: missed, not bought');
  x = fresh(); mn = 650; await x.tick(); await enter(); assert.strictEqual(r.am9k.open.length, 0, 'zone not retested within 15 minutes'); assert.ok(/not retested/.test(r.am9k.done.SPY));
  x = fresh(); on = 'off'; await x.tick(); await enter(); assert.strictEqual(r.am9k.open.length, 0, 'follows the AUTO switch'); on = null;
  x = fresh(); await x.tick(); r.am9k.pnl = -150; await enter(); assert.strictEqual(r.am9k.open.length, 0, 'closed day at -$150: no entry');
  x = fresh(); bars = sweepDay().concat([bar(634, 100.5, 100.2, 100.3)]); await x.tick(); await enter(); assert.strictEqual(r.am9k.open.length, 1, 'a later bar does not stop the book entering on the live touch');
  console.log('am9: all passed');
})().catch(e => { console.error(e); process.exit(1); });
