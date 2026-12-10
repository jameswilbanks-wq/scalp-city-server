/* bt66 ORB15 exit grid and momentum-fade study: offline checks of the pure functions (studies/study_orb_exit_grid.js). No network. */
'use strict';
const assert = require('assert');
const S = require('../studies/study_orb_exit_grid.js');
const T0 = Date.parse('2026-03-02T14:30:00Z'), bar = (m, c) => ({ t: T0 + m * 60000, o: c, c }), at = n => S.NAMES_RAW.indexOf(n);
const bars = (cs, vs) => cs.map((c, i) => ({ t: T0 + i * 60000, c, v: vs ? vs[i] : 1000 }));

(async () => {
  /* features: a steady climb has RSI 100 and price above EMA9; RSI needs 14 changes first */
  const up = S.features(bars(Array.from({ length: 30 }, (_, i) => 100 + i)));
  assert.strictEqual(up.rsi[13], null); assert.strictEqual(up.rsi[14], 100); assert.ok(up.c[29] > up.ema[29]);

  /* exits on a call: 1.00 up to 1.60 then back. A arm +30% give back 40%: peak 1.60, fires at the first close <= 1.36 */
  const arr = [bar(0, 1.0), bar(1, 1.3), bar(2, 1.6), bar(3, 1.4), bar(4, 1.2), bar(5, 0.9)], ctl = { g: -10, t: T0 + 6 * 60000 };
  const r = S.exits(arr, 0, 1.0, ctl, 1, null), g = n => Math.round(r.x[at(n)][0]);
  assert.strictEqual(g('control'), -10);
  assert.strictEqual(g('A arm +30% give back 40%'), 20, 'sells at the 1.20 close');
  assert.strictEqual(g('A arm +30% give back 20%'), 40, 'peak 1.60, 20% give back = 1.48, first close below is 1.40');
  assert.strictEqual(g('A arm +100% give back 20%'), -10, 'never armed: control result');
  assert.strictEqual(g('B sell all at +50%'), 60); assert.strictEqual(g('B sell all at +100%'), -10);
  assert.strictEqual(Math.round(r.x[at('hit +50%')][0]), 60); assert.strictEqual(r.x[at('hit +75%')], null); assert.strictEqual(Math.round(r.orc), 60, 'oracle = best close');
  assert.strictEqual(r.x[at('A arm +30% give back 40%')][1], T0 + 5 * 60000, 'sold when the bar closed');
  /* a bar that closes after the control exit is never used */
  const r2 = S.exits(arr, 0, 1.0, { g: -10, t: T0 + 3 * 60000 }, 1, null); assert.strictEqual(Math.round(r2.x[at('B sell all at +50%')][0]), 60); assert.strictEqual(r2.x[at('A arm +30% give back 40%')][0], -10);

  /* fade signals, call side (dir 1) */
  const U = S.features(bars([100, 100.5, 101, 100.8, 100.6, 100.4], [1000, 1000, 1000, 1000, 1000, 1000]));
  assert.strictEqual(S.fades(U, 4, 1, 0)[0], true, 'two lower closes');
  assert.strictEqual(S.fades(U, 3, 1, 0)[0], false, 'only one');
  assert.strictEqual(S.fades(U, 4, -1, 0)[0], false, 'a put wants two higher closes');
  const Ue = S.features(bars([100, 101, 102, 103, 102, 101, 100, 99]));
  const cross = Ue.c.map((c, i) => i > 0 && (c - Ue.ema[i]) < 0 && (Ue.c[i - 1] - Ue.ema[i - 1]) >= 0).indexOf(true); assert.ok(cross > 0); assert.strictEqual(S.fades(Ue, cross, 1, 0)[1], true); assert.strictEqual(S.fades(Ue, cross, -1, 0)[1], false);
  assert.deepStrictEqual(S.fades(U, 4, 1, 12).slice(2, 5), [true, true, false], 'stall 5 and 10 minutes, not 15');
  const rs = Array.from({ length: 40 }, (_, i) => i < 25 ? 100 + i : 124 - (i - 24)), Ur = S.features(bars(rs)), k = Ur.rsi.findIndex((x, i) => i > 25 && x !== null && Ur.rsi[i - 1] > 70 && x <= 70);
  assert.ok(k > 0); assert.strictEqual(S.fades(Ur, k, 1, 0)[5], true); assert.strictEqual(S.fades(Ur, k, -1, 0)[5], false);
  const vol = bars(Array(20).fill(100), Array(10).fill(1000).concat([400, 400, 400], Array(7).fill(1000))), Uv = S.features(vol);
  assert.strictEqual(S.fades(Uv, 12, 1, 0)[6], true, 'three weak bars'); assert.strictEqual(S.fades(Uv, 11, 1, 0)[6], false);

  /* a fade signal only counts while the option is up 20% or more, and sells at that bar's close */
  const Ut = S.features(bars([100, 101, 102, 101.5, 101, 100.5]));
  const arr2 = [bar(0, 1.0), bar(1, 1.1), bar(2, 1.4), bar(3, 1.35), bar(4, 1.3), bar(5, 0.8)], rr = S.exits(arr2, 0, 1.0, { g: -20, t: T0 + 6 * 60000 }, 1, Ut);
  assert.strictEqual(Math.round(rr.x[at('D1 two bars against')][0]), 30, 'bar 4 (two lower closes) while 1.30');
  const rr2 = S.exits([bar(0, 1.0), bar(1, 1.05), bar(2, 1.1), bar(3, 1.1), bar(4, 1.1)], 0, 1.0, { g: 7, t: T0 + 6 * 60000 }, 1, Ut); assert.strictEqual(Math.round(rr2.x[at('D1 two bars against')][0]), 7, 'never up 20%: no signal');

  /* derive and analyze on made-up rows: selections come from development only; criteria and the control gate work */
  const rows = [], days = { dev: [], conf: [] }, T = T0 + 3600000;
  for (const [pr, y] of [['dev', '2025'], ['conf', '2026']]) for (let i = 0; i < 100; i++) {
    const d = y + '-' + String(1 + (i / 25 | 0)).padStart(2, '0') + '-' + String(1 + i % 25).padStart(2, '0'); days[pr].push(d);
    for (const sym of ['SPY', 'QQQ']) {
      const x = S.NAMES_RAW.map(() => [5, T]); x[at('A arm +20% give back 20%')] = [20, T - 600000]; x[at('B sell all at +30%')] = [4, T - 600000];
      x[at('D2 through EMA9')] = [30, T - 900000]; x[at('D4 RSI leaves extreme')] = [25, T - 300000]; x[at('hit +50%')] = [60, T - 1200000]; x[at('hit +75%')] = null;
      rows.push({ sym, day: d, pin: 1, x, orc: 100 });
    }
  }
  const A = S.analyze(rows, days, 50);
  assert.strictEqual(A.selected.bestA, 'A arm +20% give back 20%'); assert.deepStrictEqual(A.selected.bestD, ['D2 through EMA9', 'D4 RSI leaves extreme']);
  const R = A.results;
  assert.strictEqual(R['A arm +20% give back 20%'].verdict, 'SUPPORTED'); assert.strictEqual(R['A arm +20% give back 20%'].selectedOnDev, true);
  assert.strictEqual(R['B sell all at +30%'].verdict, 'NOT SUPPORTED', 'below control');
  assert.strictEqual(R['A arm +30% give back 20%'].verdict, 'NOT SUPPORTED', 'same as control: no $5 margin');
  assert.strictEqual(R['D6 first of best two D'].pooled.avg01, 30 - 2, 'D2 fires first (earlier time), 30 gross less $2 cost');
  assert.strictEqual(R['C1 half at +50% then best A'].pooled.avg01, 0.5 * 60 + 0.5 * 20 - 2, 'half-sale came first');
  assert.strictEqual(R['C2 half at +75% then best A'].pooled.avg01, 20 - 2, 'no +75% hit: the best A result');
  assert.strictEqual(A.oracle['SPY|dev'].avg01, 98); assert.strictEqual(A.gate.ok, false, 'made-up control does not match bt27');
  assert.strictEqual(S.analyze(rows.slice(0, 40), days, 50).results['A arm +20% give back 20%'].verdict, 'INCONCLUSIVE', 'under 100 trades per cell');
  /* selection uses development only: making the confirmation period favour another cell must not change it */
  const rows2 = rows.map(r => r.day >= '2026' ? Object.assign({}, r, { x: r.x.map((a, k) => k === at('A arm +50% give back 50%') && a ? [999, a[1]] : a) }) : r);
  assert.strictEqual(S.analyze(rows2, days, 50).selected.bestA, 'A arm +20% give back 20%');
  /* the bt27 control path: the control of every variant equals bt56's ORB15 control on the same trade */
  const PT = require('../studies/study_profit_target.js');
  const px5 = [100, 100.2, 100.1, 100.4, 100.9, 101.3, 101.8, 102.2, 102.9, 103.2, 102.5, 101.9].concat(Array(66).fill(101.5));
  const B = px5.map((c, i) => ({ t: T0 + i * 300000, min: 570 + i * 5, o: i ? px5[i - 1] : c, h: Math.max(c, i ? px5[i - 1] : c) + (i < 3 ? 0.4 : 0.05), l: Math.min(c, i ? px5[i - 1] : c) - (i < 3 ? 0.4 : 0.05), c }));
  const orH = Math.max(B[0].h, B[1].h, B[2].h), orL = Math.min(B[0].l, B[1].l, B[2].l), plan = { dir: 1, k1: 4, e: B[4].o, tIn: B[4].t, stop0: orL }; plan.R = plan.e - plan.stop0;
  const opt = []; for (let m = 15; m < 400; m++) opt.push({ t: T0 + m * 60000, o: 1 + Math.min(m - 15, 40) * 0.03 - Math.max(0, m - 70) * 0.02, c: 1 + Math.min(m - 15, 40) * 0.03 - Math.max(0, m - 70) * 0.02 });
  const tr = S.orbExitTrade(plan, B, opt, null), pt = PT.orbTrade(plan, B, opt);
  assert.ok(!tr.skip && !pt.skip && orH > orL); assert.strictEqual(tr.pin, pt.pin); assert.strictEqual(tr.x[0][0], pt.g[0], 'same L0 control as bt56 / bt27'); assert.strictEqual(tr.x.length, S.NAMES_RAW.length); assert.ok(tr.x.slice(0, 1 + 24 + 4 + 7).every(a => a && Number.isFinite(a[0]) && a[1] > 0));
  assert.strictEqual(S.NAMES.length, 1 + 24 + 4 + 7 + 3); assert.strictEqual(S.NAMES_RAW.length, 38);
  console.log('orb_exit_grid: all checks passed');
})().catch(e => { console.error(e); process.exit(1); });
