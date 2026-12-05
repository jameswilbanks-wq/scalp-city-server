/* CDR real order path wiring in server.js (the CDR-REAL-BEGIN..END block) test, with a MOCK Alpaca behind apTrade. No network, no orders, no keys. Behaviour under test: off by default, 4-leg real order from a simulated condor, fill, risk blocks (account read, buying power, early-close day, overlap with a CSK real leg or a Sweep real position, daily loss), simulated close starts the real close, close while entering is queued, stale-quote close does not start at the full width, reconciliation halt, paper-only source guard. Related existing tests: test/cdr_orders.test.js (the module), test/cdr_pricing.test.js, test/cskreal_wire.test.js (the CSK block this follows). Run: node test/cdr_real_wire.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const BLOCK = SRC.slice(SRC.indexOf('/* CDR-REAL-BEGIN'), SRC.indexOf('/* CDR-REAL-END */'));
let pass = 0; const tests = []; const t = (n, f) => tests.push([n, f]);
function build(env, o) {
  o = o || {}; const calls = [], orders = {}; let n = 0, positions = [], fills = [], accountFail = false, bp = 59000, openOrders = [], closeMin = 960;
  const apTrade = async (method, p, body) => { calls.push([method, p, body]);
    if (method === 'GET' && p === '/v2/account') { if (accountFail) throw new Error('down'); return { options_buying_power: String(bp) }; }
    if (method === 'POST' && p === '/v2/orders') { const id = 'o' + (++n); orders[id] = { id, status: 'new', filled_qty: '0', client_order_id: body.client_order_id, body }; return { id }; }
    if (method === 'GET' && p.startsWith('/v2/orders:by_client_order_id')) { const c = decodeURIComponent(p.split('=')[1]), x = Object.values(orders).find(y => y.client_order_id === c); if (!x) throw Object.assign(new Error('nf'), { status: 404 }); return x; }
    if (method === 'GET' && p.startsWith('/v2/orders?status=open')) return openOrders;
    if (method === 'GET' && p.startsWith('/v2/orders/')) return orders[p.split('/')[3].split('?')[0]];
    if (method === 'DELETE') { orders[p.split('/')[3]].status = 'canceled'; return {}; }
    if (method === 'GET' && p.startsWith('/v2/account/activities/FILL')) return fills;
    if (method === 'GET' && p === '/v2/positions') return positions; throw new Error('unexpected ' + method + ' ' + p); };
  const cskRealApi = { place: p => apTrade('POST', '/v2/orders', p), get: id => apTrade('GET', '/v2/orders/' + id + '?nested=true'), cancel: id => apTrade('DELETE', '/v2/orders/' + id), getByCid: cid => apTrade('GET', '/v2/orders:by_client_order_id?client_order_id=' + encodeURIComponent(cid)), openOrders: () => apTrade('GET', '/v2/orders?status=open&limit=100'), positions: () => apTrade('GET', '/v2/positions'), fills: day => apTrade('GET', '/v2/account/activities/FILL?date=' + day + '&page_size=100') };
  const P = { rec: Object.assign({ day: '2026-12-07', cdrk: { open: [], trades: [], pnl: 0, done: {} } }, o.rec || {}) };
  let saved = 0; const f = new Function('process', 'require', 'apTrade', 'cskRealApi', 'P', 'nowET', 'slog', 'saveRec', 'autoCloseMin', 'CDR', BLOCK + '\nreturn { cdrRealEnter, cdrRealOnClose, cdrRealTick, cdrRealSummary, cdrRealState };');
  const ctl = { min: 700 }, api = f({ env }, p => require(path.join(__dirname, '..', p)), apTrade, cskRealApi, P, () => ({ min: ctl.min, day: '2026-12-07' }), () => {}, () => { saved++; }, async () => closeMin, { dailyStop: 280 });
  return Object.assign({ calls, orders, P, ctl, saved: () => saved, setPos: x => { positions = x; }, setFills: x => { fills = x; }, failAccount: () => { accountFail = true; }, setBp: x => { bp = x; }, setCloseMin: x => { closeMin = x; }, fill(id, px) { Object.assign(orders[id], { status: 'filled', filled_qty: '1', filled_avg_price: String(px) }); } }, api);
}
const condor = o => Object.assign({ sym: 'SPY', exp: '2026-12-07', width: 1, ksp: 728, klp: 727, ksc: 737, klc: 738, instSP: 'SPY261207P00728000', instLP: 'SPY261207P00727000', instSC: 'SPY261207C00737000', instLC: 'SPY261207C00738000', credit: 0.29, creditMid: 0.33 }, o);
const posts = w => w.calls.filter(c => c[0] === 'POST');

t('off by default: CDR_REAL_ON unset sends nothing and reads nothing', async () => { const w = build({}); await w.cdrRealEnter(w.P.rec, condor()); await w.cdrRealTick(); assert.strictEqual(w.calls.length, 0); assert.strictEqual(w.P.rec.cdrreal, undefined); });
t('on: a simulated condor becomes ONE real 4-leg mleg paper order at the mid credit, id linked to the simulated position', async () => {
  const w = build({ CDR_REAL_ON: '1' }), p = condor(); await w.cdrRealEnter(w.P.rec, p); assert.strictEqual(p.realId, 'SPY|2026-12-07'); await w.cdrRealTick();
  assert.strictEqual(posts(w).length, 1); const o = posts(w)[0][2]; assert.strictEqual(o.order_class, 'mleg'); assert.strictEqual(o.limit_price, '-0.33'); assert.strictEqual(o.qty, '1'); assert.strictEqual(o.legs.length, 4); assert.ok(/^cdr-SPY-2026-12-07-e0$/.test(o.client_order_id));
  assert.deepStrictEqual(o.legs.map(l => [l.symbol, l.position_intent]), [['SPY261207P00728000', 'sell_to_open'], ['SPY261207C00737000', 'sell_to_open'], ['SPY261207P00727000', 'buy_to_open'], ['SPY261207C00738000', 'buy_to_open']]); assert.ok(w.saved() > 0);
});
t('fill: real credit and slippage recorded; summary shows it', async () => {
  const w = build({ CDR_REAL_ON: '1' }); await w.cdrRealEnter(w.P.rec, condor()); await w.cdrRealTick(); w.fill('o1', -0.31); await w.cdrRealTick(); const R = w.P.rec.cdrreal.list[0];
  assert.strictEqual(R.state, 'open'); assert.strictEqual(R.fillPx, 0.31); assert.strictEqual(R.slip, 0.02); assert.strictEqual(w.cdrRealSummary(w.P.rec).list[0].credit, 0.31);
});
t('risk blocks place nothing: account read failure, low buying power, early-close or unknown-calendar day', async () => {
  const a = build({ CDR_REAL_ON: '1' }); a.failAccount(); await a.cdrRealEnter(a.P.rec, condor()); await a.cdrRealTick(); assert.strictEqual(a.P.rec.cdrreal.list[0].state, 'blocked'); assert.ok(/account read failed/.test(a.P.rec.cdrreal.list[0].why)); assert.strictEqual(posts(a).length, 0);
  const b = build({ CDR_REAL_ON: '1' }); b.setBp(10); await b.cdrRealEnter(b.P.rec, condor()); assert.ok(/buying power/.test(b.P.rec.cdrreal.list[0].why));
  const c = build({ CDR_REAL_ON: '1' }); c.setCloseMin(780); await c.cdrRealEnter(c.P.rec, condor()); await c.cdrRealTick(); assert.ok(/regular/.test(c.P.rec.cdrreal.list[0].why)); assert.strictEqual(posts(c).length, 0);
  const d = build({ CDR_REAL_ON: '1' }); d.setCloseMin(null); await d.cdrRealEnter(d.P.rec, condor()); assert.ok(/regular/.test(d.P.rec.cdrreal.list[0].why));
});
t('overlap: a leg held by a live CSK real spread or a Sweep real position blocks the condor (Alpaca nets per contract); a finished CSK spread does not', async () => {
  const a = build({ CDR_REAL_ON: '1' }, { rec: { cskreal: { list: [{ state: 'open', short: 'SPY261207C00737000', long: 'SPY261207C00739000' }] } } }); await a.cdrRealEnter(a.P.rec, condor()); assert.ok(/overlap/.test(a.P.rec.cdrreal.list[0].why)); assert.strictEqual(posts(a).length, 0);
  const b = build({ CDR_REAL_ON: '1' }, { rec: { pos: { real: { id: 'x' }, inst: 'SPY261207P00728000' } } }); await b.cdrRealEnter(b.P.rec, condor()); assert.ok(/overlap/.test(b.P.rec.cdrreal.list[0].why));
  const c = build({ CDR_REAL_ON: '1' }, { rec: { cskreal: { list: [{ state: 'closed', short: 'SPY261207C00737000', long: 'SPY261207C00739000' }] } } }); await c.cdrRealEnter(c.P.rec, condor()); await c.cdrRealTick(); assert.strictEqual(c.P.rec.cdrreal.list[0].state, 'entering'); assert.strictEqual(posts(c).length, 1);
});
t('daily real-loss limit (default = the book daily stop, 280) blocks further real orders', async () => { const w = build({ CDR_REAL_ON: '1' }); const st = w.cdrRealState(w.P.rec); st.list.push({ id: 'old', state: 'closed', realPnl: -300 }); await w.cdrRealEnter(w.P.rec, condor()); assert.ok(/daily real loss/.test(st.list[1].why)); });
t('simulated close starts the real 4-leg close at the simulated natural debit; real P&L recorded on the fill', async () => {
  const w = build({ CDR_REAL_ON: '1' }), p = condor(); await w.cdrRealEnter(w.P.rec, p); await w.cdrRealTick(); w.fill('o1', -0.31); await w.cdrRealTick();
  w.cdrRealOnClose(p, 0.15, 'profit target'); await w.cdrRealTick(); const x = posts(w)[1][2]; assert.strictEqual(x.limit_price, '0.15'); assert.deepStrictEqual(x.legs.map(l => l.position_intent), ['buy_to_close', 'buy_to_close', 'sell_to_close', 'sell_to_close']);
  w.fill('o2', 0.15); await w.cdrRealTick(); assert.strictEqual(w.P.rec.cdrreal.list[0].state, 'closed'); assert.strictEqual(w.P.rec.cdrreal.list[0].realPnl, 16);
});
t('a close that fires while the real entry is still working is remembered and exits once the entry fills (no orphan)', async () => {
  const w = build({ CDR_REAL_ON: '1' }), p = condor(); await w.cdrRealEnter(w.P.rec, p); await w.cdrRealTick(); w.cdrRealOnClose(p, 0.5, 'trade stop'); assert.ok(w.P.rec.cdrreal.list[0].pendingStop);
  w.fill('o1', -0.31); await w.cdrRealTick(); await w.cdrRealTick(); assert.strictEqual(posts(w).length, 2); assert.strictEqual(w.P.rec.cdrreal.list[0].state, 'exiting');
});
t('a stale-quote close does not start the real ladder at the full wing width when a live debit is known', async () => {
  const w = build({ CDR_REAL_ON: '1' }), p = condor(); await w.cdrRealEnter(w.P.rec, p); await w.cdrRealTick(); w.fill('o1', -0.31); await w.cdrRealTick();
  p.live = { closeDebit: 0.4, t: 1 }; w.cdrRealOnClose(p, 1, 'stale/missing quotes'); await w.cdrRealTick(); assert.strictEqual(posts(w)[1][2].limit_price, '0.40');
});
t('verified P&L: after the close, real P&L is replaced by the fills-based figure; unclosed legs stay unverified', async () => {
  const w = build({ CDR_REAL_ON: '1' }), p = condor(); await w.cdrRealEnter(w.P.rec, p); await w.cdrRealTick(); w.fill('o1', -0.31); await w.cdrRealTick(); w.cdrRealOnClose(p, 0.15, 'profit target'); await w.cdrRealTick(); w.fill('o2', 0.15); await w.cdrRealTick();
  const f = (s, side, px) => ({ symbol: s, side, qty: '1', price: String(px) }), R = w.P.rec.cdrreal.list[0];
  w.setFills([f(R.instSP, 'sell', 0.2), f(R.instSC, 'sell', 0.22), f(R.instLP, 'buy', 0.1), f(R.instLC, 'buy', 0.12), f(R.instSP, 'buy', 0.1), f(R.instSC, 'buy', 0.12), f(R.instLP, 'sell', 0.04), f(R.instLC, 'sell', 0.05)]);
  w.ctl.min = 970; await w.cdrRealTick(); assert.strictEqual(R.verified, true); assert.strictEqual(R.realPnlJournal, 16); assert.strictEqual(R.realPnl, 7, 'fills: open +0.42 -0.22 = +0.20; close -0.22 +0.09 = -0.13; net 0.07 x 100');
});
t('reconciliation: two consecutive mismatches halt new real orders for the day', async () => {
  const w = build({ CDR_REAL_ON: '1' }); await w.cdrRealEnter(w.P.rec, condor()); await w.cdrRealTick(); w.fill('o1', -0.31); await w.cdrRealTick(); const st = w.P.rec.cdrreal; // open, but the broker shows no positions
  st.lastRecon = 0; await w.cdrRealTick(); assert.strictEqual(st.reconMiss, 1); assert.strictEqual(st.halted, false); st.lastRecon = 0; await w.cdrRealTick(); assert.strictEqual(st.halted, true); assert.ok(/missing position/.test(st.haltWhy));
  await w.cdrRealEnter(w.P.rec, condor({ sym: 'QQQ' })); assert.ok(/halted/.test(st.list[1].why));
});
t('paper-only source guard: the block uses only the injected paper helpers, no live host, no keys, only CDR_REAL_ env reads', () => {
  const code = BLOCK.replace(/\/\*[\s\S]*?\*\//g, ''); assert.ok(!/https?:\/\/|api\.alpaca|APCA|api[_-]?key|fetch\(/i.test(code)); const envs = code.match(/process\.env\.[A-Z_]+/g) || []; assert.ok(envs.every(e => /CDR_REAL_/.test(e)), envs.join());
  assert.ok(BLOCK.includes('cskRealApi') && BLOCK.includes("apTrade('GET', '/v2/account')")); assert.ok(!/CDR_REAL_QTY/.test(BLOCK), 'quantity is hard-coded to 1, no env override');
});
t('simulated book wiring (source): close debit comes from CDRP.closeDebit, the old entry-side formula is gone, entries need a regular 16:00 day, the time exit follows the calendar', () => {
  const man = SRC.slice(SRC.indexOf('async function cdrManage()'), SRC.indexOf('/* CDR-REAL-BEGIN')), look = SRC.slice(SRC.indexOf('async function cdrLook()'), SRC.indexOf('function cdrClose('));
  assert.ok(/CDRP\.closeDebit\(q, p\)/.test(man) && /CDRP\.quotesFreshForClose\(q, p,/.test(man)); assert.ok(!/instLP\]\.ask_price \+ \+q\[p\.instLC\]\.ask_price/.test(man), 'old entry-side debit formula must be gone');
  assert.ok(/autoCloseMin\(e\.day\)\) !== 960\) return;/.test(look)); assert.ok(/e\.min >= cdrTimeExit\(e\.day\)\) reason = 'time exit'/.test(man) && /e\.min < cdrTimeExit\(e\.day\)\) continue/.test(man));
  assert.ok(/CDRP\.entryCredit\(q, legIds\)/.test(SRC) && /cdrRealEnter\(r, k\.open\[k\.open\.length - 1\]\)/.test(look) && /cdrRealOnClose\(p, debit, reason\)/.test(SRC));
});
(async () => { for (const [n, f] of tests) { try { await f(); pass++; console.log('ok  ' + n); } catch (e) { console.log('FAIL ' + n + '\n  ' + (e && e.message)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
