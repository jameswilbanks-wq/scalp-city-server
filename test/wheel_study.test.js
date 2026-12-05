/* bt44 wheel study (spec docs/wheel-study-spec.md; James 2026-12-04: "yes, run 1,2,3 and push now"): offline tests of the pure parts of study_wheel_v1.js with a synthetic provider (Black-Scholes prices, constant 18% vol). Run: node test/wheel_study.test.js */
'use strict';
const assert = require('assert'), W = require('../studies/study_wheel_v1.js'), tests = [], t = (n, f) => tests.push([n, f]);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10), dte = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
function mk(path, vol, opts) {
  opts = opts || {}; const sessions = []; let d = '2023-06-01'; while (d < '2025-09-01') { const w = new Date(d + 'T00:00:00Z').getUTCDay(); if (w !== 0 && w !== 6) sessions.push(d); d = addDays(d, 1); }
  const under = {}; sessions.forEach((x, i) => { const c = path(i); under[x] = { p10: c - 0.2, close: c }; });
  const px = (type, S, K, T) => W.bs(type, S, K, T, vol).px;
  return { sessions, under, firstIdx: sessions.findIndex(x => x >= '2024-03-15'), nullAll: !!opts.nullAll,
    chain: async (sym, day, when, exp, type, ks) => { const r = {}, S = when === 'close' ? under[day].close : under[day].p10; ks.forEach(k => { r[k] = opts.nullAll ? null : Math.max(0.01, Math.round(px(type, S, k, (dte(day, exp) + (when === 'close' ? 0 : 0.25)) / 365) * 100) / 100); }); return r; },
    daily: async (osym, day) => { const m = osym.match(/^[A-Z]+(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/), exp = '20' + m[1] + '-' + m[2] + '-' + m[3], T = dte(day, exp) / 365; if (T <= 0) return null; return Math.max(0.01, Math.round(px(m[4], under[day].close, +m[5] / 1000, T) * 100) / 100); } };
}
const rising = i => 400 + 0.25 * i, falling = i => (i < 330 ? 600 : 600 - 0.9 * (i - 330)), flat = i => 500 + 3 * Math.sin(i / 7);

t('Black-Scholes: put-call parity, delta bounds, implied vol round trip', () => {
  const S = 500, K = 480, T = 28 / 365, v = 0.2, c = W.bs('C', S, K, T, v), p = W.bs('P', S, K, T, v);
  assert.ok(Math.abs(c.px - p.px - (S - K * Math.exp(-0.01 * T))) < 0.02); assert.ok(p.delta < 0 && p.delta > -1 && c.delta > 0 && c.delta < 1);
  assert.ok(Math.abs(W.iv('P', p.px, S, K, T) - v) < 1e-4); assert.strictEqual(W.iv('P', 0, S, K, T), null); assert.strictEqual(W.iv('P', 0.001, S, 700, T), null);
});
t('fridays(): only Fridays 21-35 days out, nearest to 28 first; occ symbol has an 8 digit strike', () => {
  const f = W.fridays('2025-03-10'); assert.ok(f.length >= 2); f.forEach(x => { assert.strictEqual(new Date(x + 'T00:00:00Z').getUTCDay(), 5); const n = dte('2025-03-10', x); assert.ok(n >= 21 && n <= 35); });
  assert.ok(Math.abs(dte('2025-03-10', f[0]) - 28) <= Math.abs(dte('2025-03-10', f[f.length - 1]) - 28)); assert.strictEqual(W.occ('SPY', '2026-12-31', 'P', 713), 'SPY261231P00713000');
});
t('Bollinger and SMA helpers', () => { const a = Array.from({ length: 20 }, (_, i) => 100 + i); assert.ok(Math.abs(W.sma(a, 20) - 109.5) < 1e-9); assert.ok(W.bollUp(a, 20) > 109.5); assert.strictEqual(W.sma([1, 2], 5), null); });
t('rising market W0: collects premium, never assigned, equity bookkeeping adds up', async () => {
  const p = mk(rising, 0.18), r = await W.simulate('SPY', p, 'W0', { firstIdx: p.firstIdx });
  assert.ok(r.cycles > 5 && r.assigned === 0 && r.endShares === 0, JSON.stringify([r.cycles, r.assigned])); const sum = r.daily.reduce((s, x) => s + x[1], 0); assert.ok(Math.abs(sum - r.endEq) < 1e-6); assert.ok(r.fees > 0);
  r.events.filter(e => e[1] === 'sell P').forEach(e => assert.ok(e[2] <= 1000));
});
t('falling market: assignment happens, then covered calls sit at or above the upper Bollinger band and the cost basis', async () => {
  const p = mk(falling, 0.18), r = await W.simulate('SPY', p, 'W0', { firstIdx: p.firstIdx });
  assert.ok(r.assigned >= 1, 'assigned ' + r.assigned); const calls = r.events.filter(e => e[1] === 'sell C'); assert.ok(calls.length >= 1, 'no calls sold');
  const closesBefore = d => p.sessions.filter(x => x < d).map(x => p.under[x].close);
  calls.forEach(e => { const b = W.bollUp(closesBefore(e[0]), 20); assert.ok(e[2] >= Math.floor(b), 'call strike ' + e[2] + ' below band ' + b); });
  const sum = r.daily.reduce((s, x) => s + x[1], 0); assert.ok(Math.abs(sum - r.endEq) < 1e-6);
});
t('W2 never takes the 50% profit; W0 does in a flat market', async () => {
  const p = mk(flat, 0.18), a = await W.simulate('SPY', p, 'W0', { firstIdx: p.firstIdx }), b = await W.simulate('SPY', p, 'W2', { firstIdx: p.firstIdx });
  assert.ok(a.tpExits > 0, 'W0 tp ' + a.tpExits); assert.strictEqual(b.tpExits, 0);
});
t('W1 skips new puts while the prior close is below the 200-day average', async () => {
  const p = mk(falling, 0.18), r = await W.simulate('SPY', p, 'W1', { firstIdx: p.firstIdx }), w0 = await W.simulate('SPY', p, 'W0', { firstIdx: p.firstIdx });
  assert.ok((r.skips['below 200d average'] || 0) > 0); assert.ok(r.cycles <= w0.cycles);
});
t('no option prices: no crash, no trades, zero P&L, skips counted', async () => {
  const p = mk(rising, 0.18, { nullAll: true }), r = await W.simulate('SPY', p, 'W0', { firstIdx: p.firstIdx });
  assert.strictEqual(r.cycles, 0); assert.ok(r.daily.every(x => x[1] === 0)); assert.ok(Object.keys(r.skips).some(k => /no option prices/.test(k)));
});
t('analyze: hold benchmark, train/lock split, deterministic bootstrap, wheel minus hold', async () => {
  const p = mk(rising, 0.18), days = p.sessions.slice(p.firstIdx), r = await W.simulate('SPY', p, 'W0', { firstIdx: p.firstIdx });
  const bench = days.map((d, i) => [d, 100 * (p.under[d].close - (i ? p.under[days[i - 1]].close : p.under[d].p10))]), a = W.analyze([r], bench, days, { reps: 300 }), b = W.analyze([r], bench, days, { reps: 300 });
  assert.deepStrictEqual(a, b); const k = 'W0 SPY'; assert.ok(a[k] && a['hold SPY'].all.days === days.length); assert.ok(a['hold SPY'].train.days === days.length && a['hold SPY'].lock.days === 0, 'synthetic dates end in 2025, so all days are train'); assert.ok(a['hold SPY'].all.avgDay > 0);
  assert.ok(a[k].vsHoldAvgDay < 0, 'in a steady uptrend a put seller trails holding: ' + a[k].vsHoldAvgDay); assert.ok(a[k].vsHoldCI95[0] <= a[k].vsHoldCI95[1]);
});
(async () => { let f = 0; for (const [n, fn] of tests) { try { await fn(); console.log('ok -', n); } catch (e) { f++; console.log('FAIL -', n, '\n   ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n    ') : e); } } console.log(f ? 'FAILED ' + f : 'all passed (' + tests.length + ')'); process.exit(f ? 1 : 0); })();
