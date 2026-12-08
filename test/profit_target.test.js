/* bt56 profit-target study: offline checks of the pure functions. */
'use strict';
const assert = require('assert');
const S = require('../studies/study_profit_target.js');
const T0 = Date.parse('2026-03-02T15:00:00Z'), bar = (m, c, o) => ({ t: T0 + m * 60000, o: o === undefined ? c : o, c });

(async () => {
  /* first close reaching the level; a stop ends it first when asked */
  const arr = [bar(0, 1.0), bar(1, 0.4), bar(2, 1.25)];
  assert.strictEqual(S.firstClose(arr, 0, T0 + 10 * 60000, 1.2), 1.25);
  assert.strictEqual(S.firstClose(arr, 0, T0 + 10 * 60000, 1.2, 0.5), 0.4, '-50% before the target');
  assert.strictEqual(S.firstClose(arr, 0, T0 + 2 * 60000, 1.2), null, 'a bar not closed by the end does not count');

  /* variants: control sold at 0.90 after minute 3; price had been up 15 cents */
  const a2 = [bar(0, 1.0, 1.0), bar(1, 1.15), bar(2, 0.9), bar(3, 2.2)];
  const g = S.variants(a2, 0, 1.0, 0.9, T0 + 3 * 60000, T0 + 4 * 60000), at = n => Math.round(g[S.NAMES.indexOf(n)]);
  assert.strictEqual(g.length, S.NAMES.length); assert.strictEqual(S.NAMES.length, 17);
  assert.strictEqual(at('control'), -10);
  assert.strictEqual(at('add $10'), 15, 'fills at that bar close');
  assert.strictEqual(at('add $20'), -10, 'never reached before the control exit');
  assert.strictEqual(at('replace $100'), 120, 'replacing holds past the control exit');

  /* bt57 trails: up 40 cents, back to +25: keeping 70% sells, keeping 50% does not */
  const tr = S.trails([bar(0, 1.0), bar(1, 1.4), bar(2, 1.25), bar(3, 1.0)], 0, 1.0, 1.0, T0 + 4 * 60000).map(v => Math.round(v));
  assert.deepStrictEqual(tr, [0, 0, 25, 25, 25]);

  /* AUTO control: the live 30% option stop, and the stock stop */
  const day = prices => ({ close: 960, levels: [], bars: prices.map((p, k) => ({ t: T0 + k * 60000, min: 600 + k, o: p, h: p, l: p, c: p })), st: prices.map(() => ({ dir: 1, n: 3, ext: null })) });
  const plan = { S: 1, target: null, room: Infinity };
  let t = S.autoTrade(day([700, 700, 700, 700]), 0, 1, plan, [bar(0, 1.0, 1.0), bar(1, 0.69), bar(2, 0.69), bar(3, 0.69)]);
  assert.strictEqual(Math.round(t.g[0]), -31); assert.strictEqual(t.end, T0 + 2 * 60000);
  t = S.autoTrade(day([700, 698.5, 698.5, 698.5]), 0, 1, plan, [bar(0, 1.0, 1.0), bar(1, 0.9), bar(2, 0.8), bar(3, 0.8)]);
  assert.strictEqual(Math.round(t.g[0]), -10, 'stock stop at the close of that minute');
  assert.strictEqual(S.autoTrade(day([700]), 0, 1, plan, [bar(0, 4.5, 4.5)]).skip, 'premium over $400');

  /* AUTO entries: a new signal, one at a time */
  const o = day([700, 700, 700, 700, 700, 700]); o.st[0] = { dir: 0, n: 0, ext: null };
  const out = await S.autoDay(o, async () => [bar(0, 1), bar(1, 1), bar(2, 1), bar(3, 1), bar(4, 1), bar(5, 1)], () => {});
  assert.strictEqual(out.length, 1);

  /* verdicts: positive and above control in every cell with 100+ trades */
  const rows = [], days = { dev: [], conf: [] };
  for (const [pr, y] of [['dev', '2025'], ['conf', '2026']]) for (let i = 0; i < 100; i++) {
    const d = y + '-' + String(1 + (i / 25 | 0)).padStart(2, '0') + '-' + String(1 + i % 25).padStart(2, '0'); days[pr].push(d);
    for (const sym of ['SPY', 'QQQ']) rows.push({ book: 'orb15', sym, day: d, pin: 1, g: S.NAMES.map((n, v) => v === 0 ? 5 : n === 'add $10' ? 10 : 4) });
  }
  const res = S.analyze(rows, days, 50).orb15;
  assert.strictEqual(res['add $10'].verdict, 'SUPPORTED'); assert.strictEqual(res['add $20'].verdict, 'NOT SUPPORTED');
  assert.strictEqual(res['add $10'].periods.dev.perDay01, 16); assert.strictEqual(res['add $10'].periods.dev.for400.contracts, 25);
  assert.strictEqual(S.controlGate({ orb15: res }).ok, false);
  assert.strictEqual(S.analyze(rows.slice(0, 40), days, 50).orb15['add $10'].verdict, 'INCONCLUSIVE');
  console.log('profit_target: all checks passed');
})().catch(e => { console.error(e); process.exit(1); });
