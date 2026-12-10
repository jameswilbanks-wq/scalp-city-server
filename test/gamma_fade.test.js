/* Gamma Fade signal (src/gamma_fade.js), James 2026-12-10. Run: node test/gamma_fade.test.js */
'use strict';
const assert = require('assert'), G = require('../src/gamma_fade.js'), tests = [], t = (n, f) => tests.push([n, f]);
const T0 = Date.UTC(2026, 11, 10, 14, 30); // 9:30 ET
/* 2-minute candles [o,h,l,c] -> 1-minute bars starting 9:30 */
function bars(cs, vol) {
  const out = []; cs.forEach(([o, h, l, c], i) => { const m = 570 + i * 2, mid = (o + c) / 2;
    out.push({ t: T0 + i * 120000, min: m, day: '2026-12-10', o, h, l: Math.min(l, o, mid), c: mid, v: vol || 1000 });
    out.push({ t: T0 + i * 120000 + 60000, min: m + 1, day: '2026-12-10', o: mid, h: Math.max(c, mid), l, c, v: vol || 1000 }); }); return out;
}
const END = n => T0 + n * 120000; // all n candles complete
/* an early dip (price crosses VWAP once), then a steady rise: RSI high. Returns the candles and the last close. */
function rise() { const cs = []; let p = 600; for (let i = 0; i < 6; i++) { const c = p - 0.5; cs.push([p, p + 0.1, c - 0.1, c]); p = c; } for (let i = 0; i < 24; i++) { const c = p + 0.5; cs.push([p, c + 0.1, p - 0.1, c]); p = c; } return { cs, last: p }; }
function fall() { const r = rise(); return r.cs.map(([o, h, l, c]) => [1200 - o, 1200 - l, 1200 - h, 1200 - c]); }
t('candles: groups 1-minute bars into 2-minute candles and only counts finished ones', () => {
  const b = bars([[10, 12, 9, 11], [11, 13, 10, 12]]); const all = G.candles(b, 2, END(2)); assert.strictEqual(all.length, 2); assert.deepStrictEqual([all[0].o, all[0].h, all[0].l, all[0].c], [10, 12, 9, 11]); assert.strictEqual(all[0].t, T0);
  assert.strictEqual(G.candles(b, 2, END(2) - 1).length, 1); assert.strictEqual(G.candles(b, 2, T0 + 119999).length, 0);
});
t('rsi: all rises is 100, all falls is 0, flat-up-down is in between, early values are null', () => {
  const up = G.rsi(Array.from({ length: 20 }, (_, i) => 100 + i), 14); assert.strictEqual(up[13], null); assert.strictEqual(up[14], 100); assert.strictEqual(up[19], 100);
  assert.strictEqual(G.rsi(Array.from({ length: 20 }, (_, i) => 100 - i), 14)[19], 0); const m = G.rsi(Array.from({ length: 30 }, (_, i) => 100 + (i % 2)), 14)[29]; assert.ok(m > 30 && m < 70);
});
t('call wall fade: touch, close back under with a bearish body, RSI was 60+ and turned down, price crossed VWAP -> clean put signal', () => {
  const r = rise(), W = r.last + 0.1, cs = r.cs.concat([[W - 0.05, W + 0.1, W - 0.5, W - 0.4]]), res = G.check(bars(cs), { callWall: W, putWall: W - 50 }, END(cs.length));
  assert.strictEqual(res.cands.length, 1); const c = res.cands[0]; assert.strictEqual(c.why, null); assert.strictEqual(c.dir, -1); assert.strictEqual(c.level, 'call'); assert.strictEqual(c.wall, W); assert.ok(c.rsiExt >= 60 && c.rsi < c.rsiExt); assert.ok(c.crosses >= 1);
});
t('put wall fade is the mirror: call signal, RSI 40 or lower turning up', () => {
  const r = fall(), last = 1200 - rise().last, W = last - 0.1, cs = r.concat([[W + 0.05, W + 0.5, W - 0.1, W + 0.4]]), res = G.check(bars(cs), { callWall: W + 50, putWall: W }, END(cs.length));
  assert.strictEqual(res.cands.length, 1); assert.strictEqual(res.cands[0].why, null); assert.strictEqual(res.cands[0].dir, 1); assert.strictEqual(res.cands[0].level, 'put'); assert.ok(res.cands[0].rsiExt <= 40);
});
t('not a candidate: no touch, closes beyond the wall, or a bullish candle at resistance', () => {
  const r = rise(), W = r.last + 0.1, ok = [W - 0.05, W + 0.1, W - 0.5, W - 0.4];
  assert.strictEqual(G.check(bars(r.cs.concat([ok])), { callWall: W + 5, putWall: null }, END(31)).cands.length, 0, 'wall 5 away');
  assert.strictEqual(G.check(bars(r.cs.concat([[W - 0.05, W + 0.6, W - 0.1, W + 0.4]])), { callWall: W, putWall: null }, END(31)).cands.length, 0, 'closed above');
  assert.strictEqual(G.check(bars(r.cs.concat([[W - 0.4, W + 0.1, W - 0.5, W - 0.05]])), { callWall: W, putWall: null }, END(31)).cands.length, 0, 'bullish body');
  assert.strictEqual(G.check(bars(r.cs.concat([ok])), { callWall: null, putWall: null }, END(31)).cands.length, 0, 'no levels');
});
t('rule failures come back as a candidate with the reason: RSI never overbought, RSI not turned, one-sided VWAP day', () => {
  const flat = []; let p = 600; for (let i = 0; i < 30; i++) { const c = p + (i % 2 ? 0.4 : -0.4); flat.push([p, Math.max(p, c) + 0.05, Math.min(p, c) - 0.05, c]); p = c; }
  const W = 600.6, a = G.check(bars(flat.concat([[W - 0.05, W + 0.1, W - 0.5, W - 0.4]])), { callWall: W }, END(31)); assert.ok(a.cands[0] && /never reached 60/.test(a.cands[0].why), JSON.stringify(a.cands[0]));
  const r = rise(), W2 = r.last + 0.1, b = G.check(bars(r.cs.concat([[W2, W2 + 0.1, W2 - 0.2, W2 - 0.05]])), { callWall: W2 }, END(31)); assert.ok(b.cands[0] && /not turned/.test(b.cands[0].why), JSON.stringify(b.cands[0]));
  const one = []; p = 600; for (let i = 0; i < 30; i++) { const c = p + 0.5; one.push([p, c + 0.1, p - 0.1, c]); p = c; } const W3 = p + 0.1, c3 = G.check(bars(one.concat([[W3 - 0.05, W3 + 0.1, W3 - 0.5, W3 - 0.4]])), { callWall: W3 }, END(31)); assert.ok(c3.cands[0] && /one-sided/.test(c3.cands[0].why), JSON.stringify(c3.cands[0]));
});
t('too little history: no candidates before 16 completed candles; an unfinished candle is ignored', () => {
  const r = rise(), W = r.last + 0.1, cs = r.cs.concat([[W - 0.05, W + 0.1, W - 0.5, W - 0.4]]);
  assert.strictEqual(G.check(bars(cs.slice(-10)), { callWall: W }, END(10)).cands.length, 0); assert.strictEqual(G.check(bars(cs), { callWall: W }, END(31) - 1).candle.t, END(29));
});
(async () => { let pass = 0; for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.error('FAIL ' + n + '\n' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
