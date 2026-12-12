/* Crypto 1-hour dip book (src/crd.js, CRD; spec docs/crypto-spec.md). Pure rules and the paper book with a fake `d`. No network. Run: node test/crd.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const C = require('../src/crd.js'), K = C.K, tests = [], t = (n, f) => tests.push([n, f]);
const T0 = Date.UTC(2026, 11, 1), BM = C.barMs('BTC/USD');
/* n five-minute bars flat at 100; the last bar closes at `last` */
const mk = (last, n = 30, off = 0) => Array.from({ length: n }, (_, i) => { const c = i === n - 1 ? last : 100; return { t: T0 + (i + off) * BM, o: c, h: c + 0.1, l: c - 0.1, c, v: 5 }; });
const NOW = bars => bars[bars.length - 1].t + BM + 30000; // 30 seconds after the last bar closed
t('signal: a 1% hourly drop passes, a smaller one does not, short or gappy history does not', () => {
  assert.ok(C.signal('BTC/USD', mk(98.9)).ok); assert.ok(!C.signal('BTC/USD', mk(99.5)).ok && /no dip/.test(C.signal('BTC/USD', mk(99.5)).why));
  assert.ok(/not enough/.test(C.signal('BTC/USD', mk(98, 1)).why)); assert.ok(!C.signal('BTC/USD', mk(98, 8)).ok);
  const gap = mk(98.9).filter((_, i) => i < 12 || i > 22); assert.ok(!C.signal('BTC/USD', gap).ok, 'the bar an hour back is missing for too long');
  assert.strictEqual(C.barMs('ETH/USD'), 15 * 60000);
});
t('size: $5 planned loss at the 2% stop including fees; capped by equity', () => {
  const stop = 100 * 0.98, q = C.size(2000, 100, stop), e = 100 * (1 + K.SLIP), unit = e * (1 + K.FEE) - stop * (1 - K.SLIP) * (1 - K.FEE); assert.ok(Math.abs(q * unit - 5) < 0.01); assert.ok(C.size(10, 100, stop) * 100 <= 10 + 1e-9); assert.strictEqual(C.size(2000, 100, 101), 0);
});
function harness(opts) {
  opts = opts || {}; const calls = [], clock = { now: 0 }, bars = { cur: mk(100) }, q = { v: null };
  const mkQ = () => { const c = bars.cur[bars.cur.length - 1].c; return { bid: c - 0.01, ask: c + 0.01, t: clock.now }; };
  clock.now = NOW(bars.cur); q.v = mkQ();
  const d = { now: () => clock.now, load: async () => null, save: async () => {}, bars: async sym => sym === 'BTC/USD' ? bars.cur : [], quote: () => q.v, logSignal: () => {}, blocked: opts.blocked };
  if (opts.real) {
    d.buy = async (sym, qty, cid) => { calls.push(['buy', sym, qty, cid]); return { id: 'o1', filled: qty, avg: 98.95, held: Math.floor(qty * 0.9975 * 1e6) / 1e6 }; };
    d.sell = async (sym, qty, cid) => { calls.push(['sell', sym, qty, cid]); return opts.sells && opts.sells.length ? opts.sells.shift() : { filled: qty, avg: 98.5 }; };
  }
  const b = C.create(d);
  const next = (last, extra) => { bars.cur = mk(last, 30, 1 + (extra || 0)); clock.now = NOW(bars.cur); q.v = mkQ(); };
  const dip = async () => { await b.tick(); next(98.9); await b.tick(); }; // first tick records the bar, the next closed bar is the dip
  return { b, calls, clock, q, bars, dip, mkQ, next };
}
t('book (simulated): first sight only records; the next dip bar buys with a 2% stop; one position', async () => {
  const h = harness(); await h.dip(); const st = h.b.state(), p = st.open[0]; assert.ok(p, JSON.stringify(st.rejected)); assert.ok(!p.real); assert.ok(Math.abs(p.stop / p.entry - 0.98) < 1e-6); assert.strictEqual(st.open.length, 1); assert.strictEqual(st.dayN, 1);
});
t('book (simulated): sells after one hour; P&L is net of both fees and equals gross minus fees, stored on the trade', async () => {
  const h = harness(); await h.dip(); const st = h.b.state(); h.next(99.9, 13); h.q.v = { bid: 99.9, ask: 99.92, t: h.clock.now }; await h.b.tick();
  assert.strictEqual(st.open.length, 0); const tr = st.trades[0]; assert.ok(/time/.test(tr.reason), tr.reason); assert.ok(tr.fees > 0 && Math.abs(tr.gross - (tr.pnl + tr.fees)) < 0.011); assert.ok(tr.gross > 0 && tr.pnl < tr.gross, 'a gain of about 1% before fees');
});
t('book: stop sells at once; a late bar, a halt and a coin held by the 4-hour book are logged, not traded', async () => {
  const h = harness(); await h.dip(); const st = h.b.state(), p = st.open[0]; h.q.v = { bid: p.stop - 0.5, ask: p.stop, t: h.clock.now }; await h.b.tick(); assert.strictEqual(st.open.length, 0); assert.strictEqual(st.trades[0].reason, 'stop'); assert.ok(st.trades[0].pnl < 0);
  const h2 = harness(); await h2.b.tick(); h2.next(98.9); h2.clock.now += 5 * 60000; h2.q.v = h2.mkQ(); await h2.b.tick(); assert.strictEqual(h2.b.state().open.length, 0); assert.ok(/over 3 minutes/.test(h2.b.state().rejected[0].why));
  const h3 = harness({ blocked: () => 'the 4-hour book holds BTC/USD' }); await h3.dip(); assert.strictEqual(h3.b.state().open.length, 0); assert.ok(/4-hour book/.test(h3.b.state().rejected[0].why));
  const h4 = harness(); await h4.b.tick(); h4.b.state().halted = 'test'; h4.next(98.9); await h4.b.tick(); assert.strictEqual(h4.b.state().open.length, 0); assert.ok(/halted/.test(h4.b.state().rejected[0].why));
});
t('real orders: buy goes to d.buy, the book holds what Alpaca holds, P&L = proceeds - sell fee - cost, fees include the coin taken', async () => {
  const h = harness({ real: true }); await h.dip(); const st = h.b.state(), p = st.open[0]; assert.ok(p && p.real); assert.ok(/^crd-b-btc-/.test(h.calls[0][3])); assert.ok(p.qty < h.calls[0][2] && p.buyFee > 0); const qty = p.qty, cost = p.cost;
  h.next(99.3, 13); h.q.v = { bid: 98.5, ask: 98.52, t: h.clock.now }; await h.b.tick();
  assert.strictEqual(st.open.length, 0); const tr = st.trades[0], want = Math.round((qty * 98.5 - qty * 98.5 * K.FEE - cost) * 100) / 100; assert.strictEqual(tr.pnl, want); assert.ok(tr.real && tr.fees > 0 && /^crd-x-btc-/.test(h.calls[1][3]));
});
t('real orders: a failed sell is retried; no position at Alpaca is reconciled; emergency stop sells; resume clears', async () => {
  const h = harness({ real: true, sells: [{ filled: 0, why: 'timeout' }] }); await h.dip(); const st = h.b.state(); await h.b.manualClose('BTC/USD'); await h.b.tick(); assert.strictEqual(st.open.length, 1); assert.strictEqual(st.open[0].exiting, 'manual'); await h.b.tick(); assert.strictEqual(st.open.length, 0); assert.strictEqual(h.calls.filter(c => c[0] === 'sell').length, 2);
  const h2 = harness({ real: true, sells: [{ noPosition: true }] }); await h2.dip(); const s2 = h2.b.state(); await h2.b.halt('test'); await h2.b.tick(); assert.strictEqual(s2.open.length, 0); assert.ok(/reconciled/.test(s2.trades[0].reason)); assert.ok(/halted/.test(C.gate(s2, h2.clock.now)));
  assert.ok((await h2.b.resume()).ok); assert.strictEqual(s2.halted, null); assert.strictEqual((await harness().b.manualClose()).ok, false);
});
t('source guard: no order placement, no secrets, no network in the rules module', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'crd.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/fetch\(|require\(|process\.env|apTrade|alpacaBuy|alpacaSell|place_order|api[_-]?key|secret/i.test(src), 'pure and paper');
});
(async () => { let pass = 0; for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.error('FAIL ' + n + '\n' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
