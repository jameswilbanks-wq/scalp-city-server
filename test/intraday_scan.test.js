/* bt47 intraday signal scan (docs/intraday-signal-scan-spec.md; James 2026-12-04: "let's do 1,2,3,4 and 5 ..."): offline tests of the pure parts. Run: node test/intraday_scan.test.js */
'use strict';
const assert = require('assert'), X = require('../studies/study_intraday_scan.js'), tests = [], t = (n, f) => tests.push([n, f]);
// build a one-day P from a bar generator g(min, k) -> { o, h, l, c, v } or null; days = [{ day, gen }]
function mk(days, closeMin) {
  const bars = [], dl = [];
  days.forEach(d => { const start = bars.length; for (let m = 570; m < (d.end || 960); m++) { const k = m - 570, b = d.gen(m, k); if (b) bars.push(Object.assign({ t: Date.parse(d.day + 'T14:30:00Z') + k * 60000, day: d.day, min: m }, b)); } dl.push({ day: d.day, start, end: bars.length - 1 }); });
  return X.sessions({ bars, days: dl, closeMin: closeMin || {} });
}
const flat = (px, v) => (m, k) => ({ o: px, h: px + 0.02, l: px - 0.02, c: px, v: v || 100 });
t('F2 opening-range retest: break above the range, later bar dips to the range and closes back above, gives one long signal', () => {
  const S = mk([{ day: '2025-03-03', gen: (m, k) => m < 585 ? { o: 500, h: 501, l: 499, c: 500, v: 100 } : m === 600 ? { o: 501, h: 502.6, l: 501, c: 502.5, v: 100 } : m === 610 ? { o: 502, h: 502.2, l: 500.9, c: 501.6, v: 100 } : { o: 500, h: 500.2, l: 499.8, c: 500, v: 100 } }])[0];
  const f = X.signalsOf(S); assert.deepStrictEqual(f.F2, [{ m: 610, side: 1 }]);
});
t('F2 short mirror', () => {
  const S = mk([{ day: '2025-03-03', gen: (m, k) => m < 585 ? { o: 500, h: 501, l: 499, c: 500, v: 100 } : m === 600 ? { o: 499, h: 499, l: 497.4, c: 497.5, v: 100 } : m === 610 ? { o: 498, h: 499.1, l: 497.8, c: 498.4, v: 100 } : { o: 500, h: 500.2, l: 499.8, c: 500, v: 100 } }])[0];
  assert.deepStrictEqual(X.signalsOf(S).F2, [{ m: 610, side: -1 }]);
});
t('F3 thrust: a wide-range, high-volume up bar after quiet bars signals long; a zero-body thrust gives none', () => {
  const g = (body) => (m, k) => m === 700 ? { o: 500, h: 503, l: 499, c: 500 + body, v: 500 } : { o: 500, h: 500.2, l: 499.9, c: 500, v: 100 };
  assert.deepStrictEqual(X.signalsOf(mk([{ day: '2025-03-03', gen: g(2) }])[0]).F3, [{ m: 700, side: 1 }]);
  assert.deepStrictEqual(X.signalsOf(mk([{ day: '2025-03-03', gen: g(-2) }])[0]).F3, [{ m: 700, side: -1 }]);
  assert.deepStrictEqual(X.signalsOf(mk([{ day: '2025-03-03', gen: g(0) }])[0]).F3, []);
});
t('F4 Bollinger fade: a close far below the band after flat bars goes long, far above goes short', () => {
  const g = c => (m, k) => m === 700 ? { o: 500, h: 500, l: c - 0.1, c, v: 100 } : { o: 500, h: 500.1, l: 499.9, c: 500 + (k % 2 ? 0.05 : -0.05), v: 100 };
  assert.deepStrictEqual(X.signalsOf(mk([{ day: '2025-03-03', gen: g(497) }])[0]).F4.map(s => [s.m, s.side]), [[700, 1]]);
  assert.deepStrictEqual(X.signalsOf(mk([{ day: '2025-03-03', gen: g(503) }])[0]).F4.map(s => [s.m, s.side]), [[700, -1]]);
});
t('F1 VWAP pullback gives a long on a rising day with a dip bar, nothing on a smooth trend', () => {
  const up = dip => (m, k) => { const c = 500 + 0.05 * k; return { o: c - 0.01, h: c + 0.02, l: dip === m ? c - 1.0 : c - 0.02, c, v: 100 }; };
  const a = X.signalsOf(mk([{ day: '2025-03-03', gen: up(600) }])[0]).F1; assert.ok(a.length >= 1 && a[0].side === 1 && a[0].m === 601); assert.strictEqual(X.signalsOf(mk([{ day: '2025-03-03', gen: up(-1) }])[0]).F1.length, 0);
});
t('sequence: one position at a time, exit at the open h minutes after entry, dropped when the exit bar is missing or after the close', () => {
  const S = mk([{ day: '2025-03-03', gen: (m, k) => { const c = 500 + 0.1 * k; return { o: c, h: c + 0.05, l: c - 0.05, c, v: 100 }; } }])[0];
  const q = X.sequence(S, [{ m: 600, side: 1 }, { m: 602, side: 1 }, { m: 605, side: -1 }], 3);
  assert.deepStrictEqual(q.trades.map(x => [x.m, x.e]), [[600, 601], [605, 606]]); assert.ok(Math.abs(q.trades[0].gross - (S.slots[604 - 570].o / S.slots[601 - 570].o - 1) * 1e4) < 1e-9); assert.ok(q.trades[1].gross < 0);
  assert.strictEqual(X.sequence(S, [{ m: 957, side: 1 }], 3).dropped, 1);
});
t('drift adjustment: on a steadily rising day, long and short trades both have adjusted mean 0 against the drift', () => {
  const sess = mk([{ day: '2025-03-03', gen: (m, k) => { const c = 500 + 0.1 * k; return { o: c, h: c + 0.05, l: c - 0.05, c, v: 100 }; } }, { day: '2025-03-04', gen: (m, k) => { const c = 500 + 0.1 * k; return { o: c, h: c + 0.05, l: c - 0.05, c, v: 100 }; } }]);
  const U = X.drift(sess, 5), q = X.sequence(sess[0], [{ m: 600, side: 1 }, { m: 620, side: -1 }], 5).trades; assert.ok(U > 0); assert.ok(Math.abs(q[0].rl - U) < 0.5); const c = X.cell(q, U, 2, 5, 200); assert.ok(Math.abs(c.meanAdj) < 0.5);
});
t('bootstrap interval is deterministic and brackets a known mean', () => {
  const tr = []; for (let d = 0; d < 80; d++) for (let k = 0; k < 3; k++) tr.push({ day: 'd' + d, side: 1, rl: 2 + ((d * 7 + k * 3) % 5 - 2) });
  const a = X.bootCI(tr, 0, 9, 500), b = X.bootCI(tr, 0, 9, 500); assert.deepStrictEqual(a, b); assert.ok(a[0] < 2 && a[1] > 2 && a[1] - a[0] < 1.5);
});
t('F5: long when the first half hour is up, short when down, early-close days skipped, no prior close gives no trade', () => {
  const day = (d, up) => ({ day: d, gen: (m, k) => ({ o: m < 600 ? (up ? 505 : 495) : 505, h: 506, l: 494, c: m < 600 ? (up ? 505 : 495) : (m >= 930 ? 506 : 500), v: 100 }) });
  const sess = mk([{ day: '2025-03-03', gen: flat(500) }, day('2025-03-04', true), day('2025-03-05', false)]);
  const f = X.f5Trades(sess); assert.deepStrictEqual(f.trades.map(x => [x.day, x.side]), [['2025-03-04', 1], ['2025-03-05', -1]]);
  const sess2 = mk([{ day: '2025-03-03', gen: flat(500) }, day('2025-03-04', true)], { '2025-03-04': 780 }); assert.strictEqual(X.f5Trades(sess2).trades.length, 0);
});
t('R coin-flip tester on a driftless random walk: adjusted mean is inside its own 95% interval for most cells', () => {
  const r = X.rng(42), days = []; for (let d = 0; d < 60; d++) { let c = 500; const noise = []; for (let k = 0; k < 390; k++) { c += (r() - 0.5) * 0.2; noise.push(c); } days.push({ day: '2025-' + String(1 + (d / 28 | 0)).padStart(2, '0') + '-' + String(1 + d % 28).padStart(2, '0'), gen: (m, k) => ({ o: noise[k], h: noise[k] + 0.05, l: noise[k] - 0.05, c: noise[k], v: 100 }) }); }
  const sess = mk(days), res = X.run({ SPY: sess }, [{ key: 'older', from: '2025-01-01', to: '2025-12-31' }], { draws: 300 }); assert.ok(res.testerCheck.cells === 4); assert.ok(res.testerCheck.outsideZeroInterval <= 2); assert.strictEqual(res.candidates.length, 0);
});
t('evaluate requires all four cells and at least 200 trades; neededBp scales with shares and tier', () => {
  const n = X.neededBp(700); assert.ok(n[300]['$50'] > n[300]['$25'] && n[100]['$25'] > n[300]['$25']); assert.ok(Math.abs(n[300]['$25'] - (25 / (300 * 700) * 1e4 + 0.5)) < 0.01);
  const mkc = (per, sym, adj, lo, nn) => ({ per, sym, v: 'F9', h: 3, n: nn, meanAdj: adj, netStressBp: adj - 0.5, ci95: [lo, adj + 1], px: 700 });
  const good = { 'older|SPY|F9|3': mkc('older', 'SPY', 3, 1, 300), 'older|QQQ|F9|3': mkc('older', 'QQQ', 3, 1, 300), 'recent|SPY|F9|3': mkc('recent', 'SPY', 3, 1, 300), 'recent|QQQ|F9|3': mkc('recent', 'QQQ', 3, 1, 300) };
  const P = [{ key: 'older' }, { key: 'recent' }], S = { SPY: [], QQQ: [] };
  assert.strictEqual(X.evaluate({ cells: good }, P, S).candidates.length, 1); const bad = Object.assign({}, good, { 'recent|QQQ|F9|3': mkc('recent', 'QQQ', 3, -0.1, 300) }); assert.strictEqual(X.evaluate({ cells: bad }, P, S).candidates.length, 0);
  const few = Object.assign({}, good, { 'older|SPY|F9|3': mkc('older', 'SPY', 3, 1, 50) }); assert.strictEqual(X.evaluate({ cells: few }, P, S).candidates.length, 0);
});
(async () => { let f = 0; for (const [n, fn] of tests) { try { await fn(); console.log('ok -', n); } catch (e) { f++; console.log('FAIL -', n, '\n   ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n    ') : e); } } console.log(f ? 'FAILED ' + f : 'all passed (' + tests.length + ')'); process.exit(f ? 1 : 0); })();
