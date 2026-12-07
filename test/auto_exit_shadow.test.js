/* AUTO exit and late-entry shadow (auto_exit_shadow.js; docs/auto-exit-entry-shadow-spec.md frozen 2026-12-07, James: "approved as written, build it"): offline tests. Run: node test/auto_exit_shadow.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), R = require('../src/auto_rules.js'), AL = require('../src/auto_live.js'), S = require('../src/auto_exit_shadow.js'), tests = [], t = (n, f) => tests.push([n, f]);
const DAY = '2026-12-08', T0 = Date.parse('2026-12-08T15:39:33Z'), mk = () => R.openTrade(-1, 730.52, { S: 0.73, target: 725, room: 5 }, 600);
function rig(store) {
  const st = { now: T0 + 5000, bid: 2.32, u: 730.52, store: store || {}, live: true };
  const p = { sym: 'SPY', dir: -1, type: 'put', inst: 'SPY261208P00731000', t0: T0, entryAsk: 2.37, entryBid: 2.32, entryU: 730.52, peak: 2.32, flatMin: 974, tr: mk() };
  const rec = { day: DAY, autok: { open: [p], trades: [] } };
  const d = { rec: () => rec, quotes: async ids => { const o = {}; ids.forEach(i => { o[i] = { bid_price: st.bid, ask_price: st.bid + 0.02, updated_at: new Date(st.now - 500).toISOString() }; }); return o; }, latest: async syms => { const o = {}; syms.forEach(s => { o[s] = { p: st.u, t: st.now - 500 }; }); return o; }, kget: async k => st.store[k] || null, kset: async (k, v) => { st.store[k] = JSON.parse(JSON.stringify(v)); }, now: () => st.now, minOf: () => 600, dayOf: () => DAY, live: () => st.live };
  return { st, rec, p, d, sh: S.create(d), step: async function (bid) { if (bid !== undefined) this.st.bid = bid; st.now += 11000; await this.sh.tick(); return this.sh.data(); } };
}
t('E0 is a copy of the live exit function: same answer on a grid of inputs', () => {
  let n = 0;
  for (const peak of [2.3, 2.6, 2.74, 3.1, 4.8]) for (const bid of [1.5, 1.66, 2.1, 2.37, 2.5, 2.9, 4.8]) for (const min of [600, 973, 974]) for (const u of [null, 730.0, 731.3]) for (const fresh of [true, false]) {
    const a = { entryAsk: 2.37, peak, flatMin: 974, tr: mk() }, b = { entryAsk: 2.37, peak, flatMin: 974, tr: mk() }, o = { bid, u, min, fresh };
    assert.strictEqual(S.exitReasonWith(S.VARIANTS.E0)(a, o), AL.exitReason(b, o)); assert.deepStrictEqual(a.tr, b.tr); n++;
  }
  assert.ok(n > 400);
});
t('E1, E2 and E3 differ from the control only on the break-even line', () => {
  const o = { bid: 2.37, u: null, min: 600, fresh: true }, mkp = peak => ({ entryAsk: 2.37, peak, flatMin: 974, tr: mk() });
  assert.strictEqual(S.exitReasonWith(S.VARIANTS.E0)(mkp(2.8), o), 'break-even');
  assert.strictEqual(S.exitReasonWith(S.VARIANTS.E1)(mkp(2.8), o), null, 'no break-even exit');
  assert.strictEqual(S.exitReasonWith(S.VARIANTS.E2)(mkp(2.8), o), null, 'peak +18% is below the +30% arm');
  assert.strictEqual(S.exitReasonWith(S.VARIANTS.E2)(mkp(3.2), o), 'break-even', 'peak +35% arms it');
  assert.strictEqual(S.exitReasonWith(S.VARIANTS.E3)(mkp(2.8), o), null, 'bid at the price paid is above 90%');
  assert.strictEqual(S.exitReasonWith(S.VARIANTS.E3)(mkp(2.8), { bid: 2.13, u: null, min: 600, fresh: true }), 'break-even');
  for (const id of ['E1', 'E2', 'E3']) assert.strictEqual(S.exitReasonWith(S.VARIANTS[id])(mkp(2.8), { bid: 1.6, u: null, min: 600, fresh: true }), 'option stop', 'other exits unchanged');
});
t('a real open trade is registered with its path, a cloned stock stop and the entry minute', async () => {
  const g = rig(), before = JSON.stringify(g.rec), data = await g.step(); const x = data.trades[0];
  assert.strictEqual(data.trades.length, 1); assert.strictEqual(x.entryMin, 600); assert.strictEqual(x.path[0][2], 2.37); assert.ok(x.path.length >= 2, 'a point per poll');
  assert.deepStrictEqual(x.vars.E2.tr, mk()); assert.notStrictEqual(x.vars.E0.tr, g.p.tr);
  assert.strictEqual(JSON.stringify(g.rec), before, 'the real book is untouched'); assert.strictEqual(data.trades[0].path[1].length, 4);
});
t('variants diverge on a +18% peak that falls back; the path stops at the real exit', async () => {
  const g = rig(); await g.step(2.32); await g.step(2.80);
  let x = (await g.step(2.37)).trades[0]; assert.strictEqual(x.vars.E0.done.reason, 'break-even'); assert.strictEqual(x.vars.E0.done.pnl, 0); assert.ok(!x.vars.E1.done && !x.vars.E2.done && !x.vars.E3.done);
  x = (await g.step(2.10)).trades[0]; assert.strictEqual(x.vars.E3.done.reason, 'break-even'); assert.ok(!x.vars.E1.done && !x.vars.E2.done);
  x = (await g.step(1.60)).trades[0]; assert.strictEqual(x.vars.E1.done.reason, 'option stop'); assert.strictEqual(x.vars.E2.done.reason, 'option stop'); assert.strictEqual(g.sh.data().sum.regular.E1.n, 1);
  g.rec.autok.trades.push({ sym: 'SPY', entryT: new Date(T0).toISOString(), exitT: new Date(T0 + 60000).toISOString(), exitBid: 2.37, pnl: 0, reason: 'break-even', exitU: 730.9 }); g.rec.autok.open = [];
  const n = (await g.step(1.5)).trades[0].path.length; await g.step(1.4); assert.strictEqual(g.sh.data().trades[0].path.length, n, 'no new path points once the real exit is attached'); assert.strictEqual(g.sh.data().trades[0].real.pnl, 0);
});
t('no quote: the time exit still ends each variant at the last seen bid; a restart reloads the day', async () => {
  const g = rig(); await g.step(2.32); g.st.live = false; const n = (await g.step(2.0)).trades[0].path.length; assert.strictEqual(n, 2, 'entry point plus the one poll; nothing is polled while the session is closed');
  g.st.live = true; await g.step(2.5); const h = rig(g.st.store); h.st.now = g.st.now; await h.step(2.6); assert.strictEqual(h.sh.data().trades.length, 1); assert.ok(h.sh.data().trades[0].path.length >= 3);
});
t('summary: entry rules G1 (from 15:30 ET) and G2 (30 minutes after an option stop) and early trades are separate', () => {
  const tr = (entryMin, entryT, pnl, reason, exitT, e0) => ({ entryMin, entryT, real: { pnl, reason, exitT }, vars: { E0: e0 === undefined ? null : { done: { pnl: e0 } }, E1: null, E2: null, E3: null } });
  const B = '2026-12-08T';
  const data = { trades: [tr(600, B + '15:00:00Z', -45, 'option stop', B + '15:10:00Z', -45), tr(610, B + '15:20:00Z', -8, 'break-even', B + '15:30:00Z', -9), tr(700, B + '17:00:00Z', 20, 'x', B + '17:10:00Z', 20), tr(935, B + '20:35:00Z', -30, 'option stop', B + '20:37:00Z', -30), tr(500, B + '12:30:00Z', 11, 'x', B + '12:40:00Z', 10)] };
  const s = S.summarize(data);
  assert.deepStrictEqual(s.G.G0, { n: 4, total: -63 }); assert.deepStrictEqual(s.G.G1, { n: 3, total: -33 }, 'drops the 15:35 ET entry'); assert.deepStrictEqual(s.G.G2, { n: 3, total: -55 }, 'drops the entry 10 minutes after the stop');
  assert.strictEqual(s.early.real.n, 1); assert.strictEqual(s.regular.real.n, 4); assert.strictEqual(s.regular.err0, 1, 'E0 minus real, summed in absolute value');
});
t('no order path: the module only reads, and imports nothing but the rules and the live exit function', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src/auto_exit_shadow.js'), 'utf8').split('\n').filter(l => !/^\s*\/\*|^\s*\*|^'use strict'/.test(l)).join('\n');
  assert.deepStrictEqual((src.match(/require\('[^']+'\)/g) || []).sort(), ["require('./auto_live.js')", "require('./auto_rules.js')"]);
  assert.ok(!/process\.env|placeOrder|place_order|\.post\(|fetch\(|\/orders/.test(src), 'order or network call found');
});
t('server.js wires it with the kill switch and the session gate', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(src.includes("process.env.AUTOEXITSH !== '0' ? require('./src/auto_exit_shadow.js').create("), 'wired with AUTOEXITSH'); assert.ok(/live: \(\) => marketOpen\(Date\.now\(\)\) \|\| autoOffSession\(Date\.now\(\)\)/.test(src), 'covers early session and 16:00-16:15');
  assert.ok(src.includes('if (AUTOXSH) setInterval(() => { AUTOXSH.tick(); }, 10000);'), 'ticks every 10 s');
});
(async () => { let f = 0; for (const [n, fn] of tests) { try { await fn(); console.log('ok -', n); } catch (e) { f++; console.log('FAIL -', n, '\n   ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n    ') : e); } } console.log(f ? 'FAILED ' + f : 'all passed (' + tests.length + ')'); process.exit(f ? 1 : 0); })();
