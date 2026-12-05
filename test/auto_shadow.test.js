/* AUTO exit shadow (logging only): rule steps, per-trade logging, restart carry-on, failures cannot throw, and no path to the real book. James 2026-12-03: "yes, build the shadow". Run: node test/auto_shadow.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const S = require('../src/auto_shadow.js'), SRC = fs.readFileSync(path.join(__dirname, '..', 'src/auto_shadow.js'), 'utf8'), SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const tests = []; const t = (n, f) => tests.push([n, f]); const V = S.VARIANTS;
const FLAT = 959;
t('step: target, time, stop, give-back, break-even in the book order; stale quotes only allow the time exit', () => {
  assert.strictEqual(S.step(V.S0, 1, 1, 2.0, true, 600, FLAT), 'target'); assert.strictEqual(S.step(V.S0, 1, 1, 0.7, true, 600, FLAT), 'stop'); assert.strictEqual(S.step(V.S0, 1, 1, 0.71, true, 600, FLAT), null);
  assert.strictEqual(S.step(V.S1, 1, 1, 0.65, true, 600, FLAT), null); assert.strictEqual(S.step(V.S1, 1, 1, 0.6, true, 600, FLAT), 'stop'); assert.strictEqual(S.step(V.S2, 1, 1, 0.55, true, 600, FLAT), null); assert.strictEqual(S.step(V.S2, 1, 1, 0.5, true, 600, FLAT), 'stop');
  assert.strictEqual(S.step(V.S3, 1, 1, 0.1, true, 600, FLAT), null); assert.strictEqual(S.step(V.S3, 1, 1.6, 1.3, true, 600, FLAT), 'give-back'); assert.strictEqual(S.step(V.S3, 1, 1.2, 1.0, true, 600, FLAT), 'break-even');
  assert.strictEqual(S.step(V.S6, 1, 1.6, 1.0, true, 600, FLAT), null); assert.strictEqual(S.step(V.S6, 1, 1, 0.1, true, 959, FLAT), 'time'); assert.strictEqual(S.step(V.S0, 1, 1, 0.1, false, 700, FLAT), null); assert.strictEqual(S.step(V.S0, 1, 1, 0.1, false, 959, FLAT), 'time');
});
function rig(over) {
  const st = { now: Date.parse('2026-12-03T15:00:00Z'), min: 600, kv: {}, q: {}, open: true, throwQ: null, writes: 0 };
  const rec = { day: '2026-12-03', autok: { open: [], trades: [] } };
  const d = Object.assign({ rec: () => rec, quotes: async ids => { if (st.throwQ) throw new Error(st.throwQ); const o = {}; ids.forEach(i => { if (st.q[i]) o[i] = st.q[i]; }); return o; }, kget: async k => st.kv[k] || null, kset: async (k, v) => { st.writes++; st.kv[k] = JSON.parse(JSON.stringify(v)); }, now: () => st.now, minOf: () => st.min, dayOf: () => '2026-12-03', marketOpen: () => st.open }, over || {});
  return { st, rec, d, sh: S.create(d) };
}
const quote = (bid, age) => ({ bid_price: String(bid), ask_price: String(+bid + 0.05), updated_at: new Date(Date.parse('2026-12-03T15:00:00Z') - (age || 0)).toISOString() });
const addOpen = (rec, p) => rec.autok.open.push(Object.assign({ sym: 'QQQ', type: 'call', strike: 671, inst: 'I1', entryAsk: 1.0, entryBid: 0.95, t0: Date.parse('2026-12-03T14:50:00Z'), flatMin: 959, manual: undefined }, p));
t('registers an open trade, logs variants as the bid moves, records the real exit beside them, saves to autosh:DAY only', async () => {
  const { st, rec, sh } = rig(); addOpen(rec, {});
  st.q.I1 = quote(1.2); await sh.tick(); st.now += 11000; st.q.I1 = quote(1.0); await sh.tick();   // peak 1.2 then back to the price paid: S0/S1/S2/S3 break-even, S6 still open
  let day = st.kv['autosh:2026-12-03']; assert.ok(day, 'saved under its own key'); assert.deepStrictEqual(Object.keys(st.kv), ['autosh:2026-12-03']);
  const tr = day.trades[0]; assert.strictEqual(tr.vars.S0.reason, 'break-even'); assert.strictEqual(tr.vars.S2.reason, 'break-even'); assert.strictEqual(tr.vars.S6, undefined); assert.strictEqual(day.sum.S6.open, 1);
  st.now += 11000; st.q.I1 = quote(2.05); await sh.tick(); day = st.kv['autosh:2026-12-03']; assert.strictEqual(day.trades[0].vars.S6.reason, 'target'); assert.strictEqual(day.trades[0].vars.S6.pnl, 105);
  rec.autok.open = []; rec.autok.trades.push({ sym: 'QQQ', entryT: new Date(rec.autok.trades.length ? 0 : Date.parse('2026-12-03T14:50:00Z')).toISOString(), exitT: 'x', exitBid: 1.0, pnl: 0, reason: 'break-even' }); await sh.tick();
  day = st.kv['autosh:2026-12-03']; assert.strictEqual(day.trades[0].real.reason, 'break-even'); assert.strictEqual(day.sum.real.n, 1);
});
t('a variant exits once and is never overwritten; time exit at the flat minute; stale quote does not trigger a stop', async () => {
  const { st, rec, sh } = rig(); addOpen(rec, {}); st.q.I1 = quote(0.6, 300000); await sh.tick();   // stale: no stop
  assert.deepStrictEqual(st.kv['autosh:2026-12-03'] ? st.kv['autosh:2026-12-03'].trades[0].vars : {}, {});
  st.now += 11000; st.q.I1 = quote(0.6, 1000); await sh.tick(); let v = st.kv['autosh:2026-12-03'].trades[0].vars; assert.strictEqual(v.S0.reason, 'stop'); assert.strictEqual(v.S1.reason, 'stop'); assert.strictEqual(v.S2, undefined); assert.strictEqual(v.S3, undefined);
  const first = v.S0.exitT; st.now += 11000; st.q.I1 = quote(1.1, 0); await sh.tick(); v = st.kv['autosh:2026-12-03'].trades[0].vars; assert.strictEqual(v.S0.exitT, first); assert.strictEqual(v.S0.reason, 'stop');
  st.now += 11000; st.min = 959; st.q.I1 = quote(0.8, 0); await sh.tick(); v = st.kv['autosh:2026-12-03'].trades[0].vars; assert.strictEqual(v.S3.reason, 'time'); assert.strictEqual(v.S6.reason, 'time'); assert.strictEqual(v.S6.pnl, -20);
});
t('restart carries on from the saved day; a trade first seen after it closed is not registered; no polling when nothing is active or market closed', async () => {
  const a = rig(); addOpen(a.rec, {}); a.st.q.I1 = quote(1.1); await a.sh.tick();
  const b = rig(); b.st.kv = a.st.kv; addOpen(b.rec, {}); b.st.now = a.st.now + 20000; b.st.q.I1 = quote(1.1); await b.sh.tick(); assert.strictEqual(b.st.kv['autosh:2026-12-03'].trades.length, 1, 'same trade id, not duplicated');
  const c = rig(); c.rec.autok.trades.push({ sym: 'SPY', entryT: new Date(5).toISOString(), pnl: 1 }); await c.sh.tick(); assert.strictEqual(c.sh.open(), 0);
  let calls = 0; const e = rig({ quotes: async () => { calls++; return {}; } }); addOpen(e.rec, {}); e.st.open = false; await e.sh.tick(); assert.strictEqual(calls, 0, 'market closed');
});
t('failing quotes or store cannot throw; 429 pauses polling; day change is ignored', async () => {
  const { st, rec, sh } = rig(); addOpen(rec, {}); st.throwQ = 'boom 429'; await sh.tick(); assert.ok(/autosh quotes/.test(sh.err())); st.throwQ = null; st.now += 11000; st.q.I1 = quote(0.5); await sh.tick(); assert.strictEqual(st.kv['autosh:2026-12-03'].trades[0].vars.S0, undefined, 'paused 60 s after a 429');
  const f = rig({ kset: async () => { throw new Error('store down'); } }); addOpen(f.rec, {}); f.st.q.I1 = quote(0.5); await f.sh.tick(); assert.ok(/autosh/.test(f.sh.err()));
  const g = rig({ dayOf: () => '2026-12-04' }); addOpen(g.rec, {}); await g.sh.tick(); assert.strictEqual(Object.keys(g.st.kv).length, 0);
});
t('no path to the real book: the module has no requires, env, order, network or auto_live reference; the real book is not handed to it; wiring is a read-only quote reader', () => {
  const code = SRC.replace(/\/\*[\s\S]*?\*\//, '');
  assert.ok(!/require\(|process\.env|\/orders|apTrade|placeOrder|AUTO\b|fetch\(/.test(code), 'no requires, env, orders, network'); assert.ok(!/\b(k|r\.autok)\.(open|trades)\s*=[^=]|\b(k|r\.autok)\.(open|trades)\.(push|splice|pop|shift|unshift)|\bp\.[a-zA-Z]+\s*=[^=]/.test(code), 'never writes to the real book rows');
  const w = /const AUTOSH = process\.env\.AUTOSHADOW !== '0' \? require\('\.\/src\/auto_shadow\.js'\)\.create\(\{[^\n]*\}\) : null;/.exec(SRV); assert.ok(w, 'wired once behind the AUTOSHADOW switch'); assert.ok(/quotes: ids => cskQuotes\(ids\)/.test(w[0]) && !/AUTO\b|autoCloseMin|apTradeGet/.test(w[0].replace('AUTOSHADOW', '').replace('AUTOSH', '')), 'only a quote reader, store and clock');
  assert.strictEqual((SRV.match(/require\('\.\/src\/auto_shadow\.js'\)/g) || []).length, 1);
});
t('auto_live.js and auto_rules.js are untouched by this change (no shadow reference)', () => { for (const f of ['src/auto_live.js', 'src/auto_rules.js']) assert.ok(!/auto_shadow|autosh/i.test(fs.readFileSync(path.join(__dirname, '..', f), 'utf8')), f); });
(async () => { let pass = 0; for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.log('FAIL ' + n + '\n' + (e && e.stack || e)); } } console.log(pass + '/' + tests.length + ' passed'); process.exit(pass === tests.length ? 0 : 1); })();
