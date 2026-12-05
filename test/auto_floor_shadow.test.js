/* AUTO stop-floor shadow (auto_floor_shadow.js; James 2026-12-04: "stop floor", then "yes" to the forward shadow): offline tests. Run: node test/auto_floor_shadow.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), R = require('../src/auto_rules.js'), S = require('../src/auto_floor_shadow.js'), tests = [], t = (n, f) => tests.push([n, f]);
const DAY = '2026-12-04', T0 = Date.parse('2026-12-04T15:39:33Z');
function rig(levels, store) {
  const st = { now: T0 + 5000, bid: 2.30, u: 730.52, store: store || {}, uOk: true, levels };
  const p = { sym: 'SPY', dir: -1, type: 'put', inst: 'SPY261204P00731000', t0: T0, entryAsk: 2.37, entryBid: 2.32, entryU: 730.52, flatMin: 959 };
  const rec = { day: DAY, autok: { open: [p], trades: [] } };
  const d = { rec: () => rec, quotes: async ids => { const o = {}; ids.forEach(i => { o[i] = { bid_price: st.bid, ask_price: st.bid + 0.02, updated_at: new Date(st.now - 500).toISOString() }; }); return o; }, latest: async syms => { if (!st.uOk) throw new Error('down'); const o = {}; syms.forEach(s => { o[s] = { p: st.u, t: st.now - 500 }; }); return o; }, levels: () => st.levels, kget: async k => st.store[k] || null, kset: async (k, v) => { st.store[k] = JSON.parse(JSON.stringify(v)); }, now: () => st.now, minOf: () => 600, dayOf: () => DAY, marketOpen: () => true };
  return { st, rec, p, d, sh: S.create(d), step: async function (n) { st.now += 11000; await this.sh.tick(); return this.sh.data(); } };
}
const LV = [730.60, 725.0];   // a put: 730.60 is behind (above), 725 ahead
t('planWith at 0.10% equals R.plan on a spread of inputs', () => { const p0 = S.planWith(R.K.STOP_MIN); let n = 0; for (let e = 100; e < 700; e += 37.3) for (const side of [1, -1]) for (const lv of [[], [e - 0.4], [e + 5, e - 0.2], [e - 3, e + 0.5], [e + 0.3]]) { assert.deepStrictEqual(p0(side, e, lv), R.plan(side, e, lv)); n++; } assert.ok(n > 100); });
t('a real open trade is registered with a wider stop for F2 and F3', async () => {
  const g = rig(LV), data = await g.step(); const x = data.trades[0]; assert.strictEqual(data.trades.length, 1);
  assert.ok(Math.abs(x.vars.F0.tr.S - 0.001 * 730.52) < 1e-9); assert.ok(Math.abs(x.vars.F2.tr.S - 0.002 * 730.52) < 1e-9); assert.ok(Math.abs(x.vars.F3.tr.S - 0.0025 * 730.52) < 1e-9);
});
t('the stock stop fires first in F0, then F2, then F3 as the stock moves against a put; the real book is untouched', async () => {
  const g = rig(LV), before = JSON.stringify(g.rec); await g.step();
  g.st.u = 731.30; let x = (await g.step()).trades[0]; assert.strictEqual(x.vars.F0.done.reason, 'stock stop'); assert.ok(!x.vars.F2.done && !x.vars.F3.done);
  g.st.u = 732.00; x = (await g.step()).trades[0]; assert.strictEqual(x.vars.F2.done.reason, 'stock stop'); assert.ok(!x.vars.F3.done);
  g.st.u = 732.40; x = (await g.step()).trades[0]; assert.strictEqual(x.vars.F3.done.reason, 'stock stop');
  assert.strictEqual(JSON.stringify(g.rec), before); const s = g.sh.data().sum; assert.strictEqual(s.F0.n, 1); assert.strictEqual(s.F3.n, 1);
});
t('a wider floor that fails the room test is recorded as SKIPPED, not as a result', async () => {
  const g = rig([730.60, 729.0]), x = (await g.step()).trades[0]; assert.ok(x.vars.F0.tr); assert.ok(x.vars.F2.skipped && x.vars.F3.skipped); const s = g.sh.data().sum; assert.strictEqual(s.F2.skipped, 1); assert.strictEqual(s.F2.n, 0);
});
t('option rules still run when the stock price is unavailable; no levels gives skipped variants', async () => {
  const g = rig(LV); g.st.uOk = false; await g.step(); g.st.bid = 1.60; const x = (await g.step()).trades[0]; assert.strictEqual(x.vars.F0.done.reason, 'option stop'); assert.strictEqual(x.vars.F3.done.reason, 'option stop');
  const h = rig(null), y = (await h.step()).trades[0]; assert.ok(y.vars.F0.skipped && y.vars.F3.skipped);
});
t('a restart reloads the saved day and carries on; the real exit is attached', async () => {
  const g = rig(LV); await g.step(); g.st.u = 731.30; await g.step();
  const h = rig(LV, g.st.store); h.st.now = g.st.now; h.st.u = 732.40; const x = (await h.step()).trades[0]; assert.strictEqual(h.sh.data().trades.length, 1); assert.strictEqual(x.vars.F3.done.reason, 'stock stop'); assert.ok(x.vars.F0.done);
  h.rec.autok.trades.push({ sym: 'SPY', entryT: new Date(T0).toISOString(), exitT: 'x', exitBid: 1.95, pnl: -42, reason: 'stock stop', exitU: 731.28, stopU: 731.25 }); h.rec.autok.open = []; const y = (await h.step()).trades[0]; assert.strictEqual(y.real.pnl, -42);
});
t('no order path: the module only reads, and imports nothing but the rules and the live exit function', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src/auto_floor_shadow.js'), 'utf8').split('\n').filter(l => !/^\s*\/\*|^\s*\*|^'use strict'/.test(l)).join('\n');
  assert.deepStrictEqual((src.match(/require\('[^']+'\)/g) || []).sort(), ["require('./auto_live.js')", "require('./auto_rules.js')"]);
  assert.ok(!/process\.env|placeOrder|place_order|\.post\(|fetch\(|\/orders/.test(src), 'order or network call found');
});
(async () => { let f = 0; for (const [n, fn] of tests) { try { await fn(); console.log('ok -', n); } catch (e) { f++; console.log('FAIL -', n, '\n   ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n    ') : e); } } console.log(f ? 'FAILED ' + f : 'all passed (' + tests.length + ')'); process.exit(f ? 1 : 0); })();
