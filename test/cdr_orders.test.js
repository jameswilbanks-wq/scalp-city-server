/* CDR real order path (src/cdr_orders.js) test against a MOCK broker. No network, no orders, no keys. Covers: 4-leg mleg payloads (open credit, close debit), ladders, entry fill/no fill/cancel race/adoption/reject, exits and rejects, risk checks (qty hard cap 1, regular day, overlap, buying power, daily loss), reconciliation, fills-based P&L, and a source guard. Run: node test/cdr_orders.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const D = require('../src/cdr_orders.js');
let pass = 0; const tests = []; const t = (n, f) => tests.push([n, f]);
class Broker { constructor() { this.orders = {}; this.n = 0; this.placed = []; this.failPlace = null; }
  api() { return { place: async p => { if (this.failPlace) { const e = this.failPlace; this.failPlace = null; throw e; } const id = 'o' + (++this.n); this.orders[id] = { id, status: 'new', filled_qty: '0', client_order_id: p.client_order_id, payload: p }; this.placed.push(p); return { id }; },
    get: async id => { if (!this.orders[id]) throw Object.assign(new Error('nf'), { status: 404 }); return this.orders[id]; }, cancel: async id => { if (this.orders[id].status !== 'filled') this.orders[id].status = 'canceled'; },
    getByCid: async cid => { const o = Object.values(this.orders).find(x => x.client_order_id === cid); if (!o) throw Object.assign(new Error('nf'), { status: 404 }); return o; } }; }
  fill(id, px, qty) { Object.assign(this.orders[id], { status: 'filled', filled_qty: String(qty || 1), filled_avg_price: String(px) }); } }
const sim = o => Object.assign({ sym: 'SPY', exp: '2026-12-07', width: 1, ksp: 728, klp: 727, ksc: 737, klc: 738, instSP: 'SPY261207P00728000', instLP: 'SPY261207P00727000', instSC: 'SPY261207C00737000', instLC: 'SPY261207C00738000', credit: 0.29, creditMid: 0.33 }, o);
const mk = o => D.newReal(sim(o), { qty: 1 }, 1000), ctxOf = (b, now, extra) => Object.assign({ now, api: b.api(), cfg: { creditSign: -1 } }, extra);

t('client order ids start with cdr- (never csk-) and are per symbol per day', () => { const R = mk(); assert.strictEqual(D.cidOf(R, 'e', 0), 'cdr-SPY-2026-12-07-e0'); assert.strictEqual(D.cidOf(R, 'x', 2), 'cdr-SPY-2026-12-07-x2'); });
t('open payload: 4 legs, shorts sold to open, longs bought to open, net credit as a negative limit', () => {
  const o = D.mlegPayload({ kind: 'open', instSP: 'SP', instSC: 'SC', instLP: 'LP', instLC: 'LC', qty: 1, price: 0.33, cid: 'c', creditSign: -1 });
  assert.strictEqual(o.order_class, 'mleg'); assert.strictEqual(o.type, 'limit'); assert.strictEqual(o.limit_price, '-0.33'); assert.strictEqual(o.qty, '1'); assert.strictEqual(o.legs.length, 4);
  assert.deepStrictEqual(o.legs.map(l => [l.symbol, l.side, l.position_intent, l.ratio_qty]), [['SP', 'sell', 'sell_to_open', '1'], ['SC', 'sell', 'sell_to_open', '1'], ['LP', 'buy', 'buy_to_open', '1'], ['LC', 'buy', 'buy_to_open', '1']]);
});
t('close payload: shorts bought to close, longs sold to close, net debit as a positive limit', () => {
  const o = D.mlegPayload({ kind: 'close', instSP: 'SP', instSC: 'SC', instLP: 'LP', instLC: 'LC', qty: 1, price: 0.31, cid: 'c' });
  assert.strictEqual(o.limit_price, '0.31'); assert.deepStrictEqual(o.legs.map(l => [l.symbol, l.side, l.position_intent]), [['SP', 'buy', 'buy_to_close'], ['SC', 'buy', 'buy_to_close'], ['LP', 'sell', 'sell_to_close'], ['LC', 'sell', 'sell_to_close']]);
});
t('ladders: entry mid -> natural, floored; exit +0.02 per step but never above the wing width', () => {
  assert.deepStrictEqual(D.entryLadder(0.33, 0.29, 0.29), [0.33, 0.32, 0.3, 0.29]); assert.deepStrictEqual(D.exitLadder(0.31, 1), [0.31, 0.33, 0.35, 0.37]); assert.deepStrictEqual(D.exitLadder(0.98, 1), [0.98, 1, 1, 1]);
});
t('risk checks: off, halted, quantity (hard cap 1 even if the config says 5), strikes, regular day, buying power, daily loss, overlap; pass otherwise', () => {
  const ok = { on: true, halted: false, qty: 1, qtyMax: 5, klp: 727, ksp: 728, ksc: 737, klc: 738, regularDay: true, bp: 5000, maxLoss: 71, dayLoss: 0, dayLimit: 280, overlap: null };
  assert.strictEqual(D.riskCheck(ok), null); assert.ok(/off/.test(D.riskCheck(Object.assign({}, ok, { on: false })))); assert.ok(/halted/.test(D.riskCheck(Object.assign({}, ok, { halted: true, haltWhy: 'x' }))));
  assert.ok(/quantity 2 outside 1\.\.1/.test(D.riskCheck(Object.assign({}, ok, { qty: 2 }))), 'hard cap'); assert.ok(/strikes/.test(D.riskCheck(Object.assign({}, ok, { ksc: 728 })))); assert.ok(/regular/.test(D.riskCheck(Object.assign({}, ok, { regularDay: false })))); assert.ok(/regular/.test(D.riskCheck(Object.assign({}, ok, { regularDay: null }))), 'unknown calendar fails closed');
  assert.ok(/buying power/.test(D.riskCheck(Object.assign({}, ok, { bp: 10 })))); assert.ok(/daily real loss/.test(D.riskCheck(Object.assign({}, ok, { dayLoss: -280 })))); assert.ok(/overlap/.test(D.riskCheck(Object.assign({}, ok, { overlap: 'SPY261207C00737000' }))));
});
t('entry happy path: first ladder price, waits, fills, records real credit and slippage versus the simulated natural credit', async () => {
  const b = new Broker(), R = mk(); assert.strictEqual(await D.advance(R, ctxOf(b, 1000)), 'placed'); assert.strictEqual(b.placed[0].limit_price, '-0.33'); assert.strictEqual(R.entry.cid, 'cdr-SPY-2026-12-07-e0');
  assert.strictEqual(await D.advance(R, ctxOf(b, 5000)), undefined); b.fill('o1', -0.31); assert.strictEqual(await D.advance(R, ctxOf(b, 8000)), 'entry_filled');
  assert.strictEqual(R.state, 'open'); assert.strictEqual(R.fillPx, 0.31); assert.strictEqual(R.slip, 0.02, '0.31 real vs 0.29 simulated natural'); assert.strictEqual(R.fillS, 7);
});
t('entry ladder timing: every 15 s cancel then re-place at the next price with a NEW client id; 4 attempts then no fill', async () => {
  const b = new Broker(), R = mk(); let now = 1000; await D.advance(R, ctxOf(b, now));
  for (let k = 1; k <= 3; k++) { now += 15000; assert.strictEqual(await D.advance(R, ctxOf(b, now)), 'cancel_sent'); now += 100; assert.strictEqual(await D.advance(R, ctxOf(b, now)), 'placed'); assert.strictEqual(R.entry.attempt, k); }
  assert.deepStrictEqual(b.placed.map(p => p.limit_price), ['-0.33', '-0.32', '-0.30', '-0.29']); assert.strictEqual(new Set(b.placed.map(p => p.client_order_id)).size, 4);
  now += 15000; assert.strictEqual(await D.advance(R, ctxOf(b, now)), 'cancel_sent'); assert.strictEqual(await D.advance(R, ctxOf(b, now + 100)), 'nofill'); assert.strictEqual(R.state, 'nofill'); assert.strictEqual(b.placed.length, 4);
});
t('fill/cancel race: an order that fills as we cancel it is recorded as filled, not orphaned', async () => {
  const b = new Broker(), R = mk(); await D.advance(R, ctxOf(b, 1000)); await D.advance(R, ctxOf(b, 17000)); b.fill('o1', -0.33); assert.strictEqual(await D.advance(R, ctxOf(b, 17100)), 'entry_filled'); assert.strictEqual(b.placed.length, 1);
});
t('idempotency: an unrecorded order id is adopted by client id; a duplicate-id 422 is adopted, no duplicate order', async () => {
  const b = new Broker(), R = mk(); await D.advance(R, ctxOf(b, 1000)); const id = R.entry.orderId; R.entry.orderId = null; assert.strictEqual(await D.advance(R, ctxOf(b, 2000)), 'adopted'); assert.strictEqual(R.entry.orderId, id); assert.strictEqual(b.placed.length, 1);
  const b3 = new Broker(), R3 = mk(); await D.advance(R3, ctxOf(b3, 1000)); const R4 = mk(); b3.failPlace = Object.assign(new Error('dup'), { status: 422 }); assert.strictEqual(await D.advance(R4, ctxOf(b3, 1000)), 'adopted'); assert.strictEqual(R4.entry.orderId, 'o1');
});
t('entry rejected by the broker: no position, reason recorded', async () => { const b = new Broker(), R = mk(); b.failPlace = Object.assign(new Error('insufficient buying power'), { status: 403 }); assert.strictEqual(await D.advance(R, ctxOf(b, 1000)), 'rejected'); assert.strictEqual(R.state, 'nofill'); assert.ok(/rejected/.test(R.why)); });
t('exit: only from open; fills at the natural debit; real P&L = (real credit - real debit) x 100', async () => {
  const b = new Broker(), R = mk(); assert.strictEqual(D.startExit(R, 'x', 0.3, 0), false, 'not open yet'); await D.advance(R, ctxOf(b, 1000)); b.fill('o1', -0.31); await D.advance(R, ctxOf(b, 2000));
  assert.strictEqual(D.startExit(R, 'profit target', 0.15, 3000), true); assert.strictEqual(await D.advance(R, ctxOf(b, 3000)), 'placed'); assert.strictEqual(b.placed[1].limit_price, '0.15'); assert.deepStrictEqual(b.placed[1].legs.map(l => l.position_intent), ['buy_to_close', 'buy_to_close', 'sell_to_close', 'sell_to_close']);
  b.fill('o2', 0.15); assert.strictEqual(await D.advance(R, ctxOf(b, 4000)), 'exit_filled'); assert.strictEqual(R.state, 'closed'); assert.strictEqual(R.realPnl, 16);
});
t('unfilled exit: steps up 0.02, retries every 30 s at the last price and flags it; after the 15:55 cutoff it gives up as exit_failed', async () => {
  const b = new Broker(), R = mk(); await D.advance(R, ctxOf(b, 0)); b.fill('o1', -0.31); await D.advance(R, ctxOf(b, 100)); D.startExit(R, 'trade stop', 0.5, 200); let now = 200; await D.advance(R, ctxOf(b, now));
  for (let k = 1; k <= 3; k++) { now += 15000; assert.strictEqual(await D.advance(R, ctxOf(b, now)), 'cancel_sent'); now += 100; assert.strictEqual(await D.advance(R, ctxOf(b, now)), 'placed'); }
  assert.deepStrictEqual(b.placed.slice(1).map(p => p.limit_price), ['0.50', '0.52', '0.54', '0.56']); now += 30000; await D.advance(R, ctxOf(b, now)); now += 100; await D.advance(R, ctxOf(b, now)); assert.ok(R.unfilledStop);
  now += 30000; await D.advance(R, ctxOf(b, now)); assert.strictEqual(await D.advance(R, ctxOf(b, now + 100, { afterCutoff: true })), 'exit_failed'); assert.strictEqual(R.state, 'exit_failed');
});
t('exit rejected 3 times becomes exit_failed', async () => {
  const b = new Broker(), R = mk(); await D.advance(R, ctxOf(b, 0)); b.fill('o1', -0.31); await D.advance(R, ctxOf(b, 100)); D.startExit(R, 'stop', 0.5, 200);
  for (let k = 0; k < 3; k++) { b.failPlace = Object.assign(new Error('rejected'), { status: 403 }); await D.advance(R, ctxOf(b, 300 + k)); } assert.strictEqual(R.state, 'exit_failed'); assert.ok(/rejected 3x/.test(R.why));
});
t('reconcile: unknown cdr- open order, wrong or missing leg positions are flagged; csk- orders are ignored; an entering condor is skipped', () => {
  const R = mk(); R.state = 'open'; R.entry.cid = 'cdr-SPY-2026-12-07-e0'; const pos = [{ symbol: R.instSP, side: 'short', qty: '1' }, { symbol: R.instSC, side: 'short', qty: '1' }, { symbol: R.instLP, side: 'long', qty: '1' }, { symbol: R.instLC, side: 'long', qty: '1' }];
  assert.deepStrictEqual(D.reconcile([R], [], pos), []); assert.deepStrictEqual(D.reconcile([R], [{ client_order_id: 'csk-SPY-s1-2026-12-07-e0' }], pos), []);
  assert.ok(D.reconcile([R], [{ client_order_id: 'cdr-SPY-2026-12-07-zzz' }], pos).some(p => /unknown open order/.test(p)));
  assert.ok(D.reconcile([R], [], pos.slice(1)).some(p => /missing position/.test(p))); assert.ok(D.reconcile([R], [], pos.map(p => Object.assign({}, p, { qty: '2' }))).some(p => /position/.test(p)));
  const E = mk(); assert.deepStrictEqual(D.reconcile([E], [], []), [], 'entering: skipped');
});
t('fills P&L: cash over the four legs x100 (+0.20 open, -0.32 buy-back, +0.16 sale = $4); null when any leg is left unclosed or no fills', () => {
  const R = mk(), f = (s, side, px) => ({ symbol: s, side, qty: '1', price: String(px) });
  const fills = [f(R.instSP, 'sell', 0.2), f(R.instSC, 'sell', 0.22), f(R.instLP, 'buy', 0.1), f(R.instLC, 'buy', 0.12), f(R.instSP, 'buy', 0.15), f(R.instSC, 'buy', 0.17), f(R.instLP, 'sell', 0.07), f(R.instLC, 'sell', 0.09), f('OTHER', 'buy', 9)];
  assert.strictEqual(D.pnlFromFills(R, fills), 4); assert.strictEqual(D.pnlFromFills(R, fills.slice(0, 4)), null, 'legs still open: unverified'); assert.strictEqual(D.pnlFromFills(R, []), null);
});
t('source guard: the module has no network, no env reads, no keys', () => { const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'cdr_orders.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//, ''); assert.ok(!/process\.env|fetch\(|https?:\/\/|require\('https?'\)|APCA|api[_-]?key/i.test(src)); });
(async () => { for (const [n, f] of tests) { try { await f(); pass++; console.log('ok  ' + n); } catch (e) { console.log('FAIL ' + n + '\n  ' + (e && e.message)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
