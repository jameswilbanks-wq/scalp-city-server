/* Crypto 4-hour breakout book (src/cry.js, CRY; spec docs/crypto-spec.md). Pure rules and the paper book with a fake `d`. No network. Run: node test/cry.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const C = require('../src/cry.js'), K = C.K, tests = [], t = (n, f) => tests.push([n, f]);
const T0 = Date.UTC(2026, 11, 1), H = K.BAR_MS;
const mk = (n, jump) => Array.from({ length: n }, (_, i) => { const c = 100 + 0.1 * i + (jump && i === n - 1 ? 1.5 : 0); return { t: T0 + i * H, o: c - 0.05, h: c + 0.3, l: c - 0.3, c, v: 10 }; });
const NOW = bars => bars[bars.length - 1].t + H + 60000; // one minute after the last bar closed
t('signal: breakout above the 20-bar high and the 50-bar mean passes; a quiet drift does not; too few bars; gap in the history', () => {
  const s = C.signal(mk(60, true)); assert.ok(s.ok, s.why); assert.ok(s.sd > 0 && s.hi > 0);
  assert.ok(!C.signal(mk(60, false)).ok && /no breakout/.test(C.signal(mk(60, false)).why)); assert.ok(/not enough/.test(C.signal(mk(40, true)).why));
  const gg = mk(70, true).filter((_, i) => i < 5 || i > 40); assert.ok(!C.signal(gg).ok);
  const dn = Array.from({ length: 60 }, (_, i) => { const c = i < 59 ? 200 - i : 165; return { t: T0 + i * H, o: c, h: c + 0.3, l: c - 0.3, c, v: 10 }; }); const r = C.signal(dn); assert.ok(!r.ok && /below the 50-bar mean/.test(r.why), r.why);
});
t('size: $5 planned loss including fees; capped by equity (no leverage); zero for a bad stop', () => {
  const q = C.size(2000, 100, 98), e = 100 * (1 + K.SLIP), unit = e * (1 + K.FEE) - 98 * (1 - K.SLIP) * (1 - K.FEE); assert.ok(Math.abs(q * unit - 5) < 0.01, 'risk ' + q * unit);
  assert.ok(C.size(2000, 100, 99.9) * 100 <= 2000, 'no leverage'); assert.strictEqual(C.size(2000, 100, 101), 0); assert.ok(C.size(10, 100, 98) * 100 <= 10 + 1e-9);
});
t('onBar: trail after 6 bars on a close under the prior 6 lows; hold limit; nothing before', () => {
  const b = mk(70, false), pos = { barT: b[60].t }; assert.strictEqual(C.onBar(pos, b.slice(0, 63)), null);
  const w = b.slice(0, 67); w[66] = Object.assign({}, w[66], { c: 50, l: 49 }); assert.strictEqual(C.onBar(pos, w), 'trail');
  const long = mk(130, false), p2 = { barT: long[69].t }; assert.strictEqual(C.onBar(p2, long.slice(0, 130)), 'time');
});
t('gate: halted, open position, daily loss, daily entry cap, pause after 3 losses until the next UTC day', () => {
  const now = Date.UTC(2026, 11, 5, 12), s = C.fresh(); C.rollDay(s, now); assert.strictEqual(C.gate(s, now), null);
  s.halted = 'x'; assert.ok(/halted/.test(C.gate(s, now))); s.halted = null; s.open.push({}); assert.ok(/already open/.test(C.gate(s, now))); s.open = [];
  s.dayPnl = -20; assert.ok(/daily loss/.test(C.gate(s, now))); s.dayPnl = 0; s.dayN = 6; assert.ok(/entry limit/.test(C.gate(s, now))); s.dayN = 0;
  s.losses = 3; C.rollDay(s, now); assert.ok(/paused/.test(C.gate(s, now))); const next = now + 86400000; C.rollDay(s, next); assert.strictEqual(C.gate(s, next), null); assert.strictEqual(s.losses, 0);
});
function harness(bars0, q) {
  const saved = [], clock = { now: NOW(bars0) }, quote = { v: q || { bid: 107.9, ask: 108, t: clock.now } }, bars = { cur: bars0 };
  const d = { now: () => clock.now, load: async () => null, save: async s => { saved.push(JSON.stringify(s)); }, bars: async () => bars.cur, quote: () => quote.v, logSignal: () => {} };
  return { b: C.create(d), bars, clock, quote, saved };
}
t('book: first sight of a bar only records it; the next closed bar with a breakout buys at the ask plus slip, stop 2 ATR below, one position', async () => {
  const h = harness(mk(60, false)); await h.b.tick(); const st = h.b.state(); assert.strictEqual(st.open.length, 0); assert.ok(st.seen['BTC/USD']);
  const nb = mk(61, true); h.bars.cur = nb; h.clock.now = NOW(nb); h.quote.v = { bid: 107.9, ask: 108, t: h.clock.now };
  await h.b.tick(); assert.strictEqual(st.open.length, 1, JSON.stringify(st.rejected) + JSON.stringify(st.st)); const p = st.open[0];
  assert.strictEqual(p.sym, 'BTC/USD'); assert.ok(Math.abs(p.entry - 108 * (1 + K.SLIP)) < 1e-4); assert.ok(p.stop < p.entry && p.qty > 0); assert.ok(h.saved.length > 0, 'state persisted');
  await h.b.tick(); assert.strictEqual(st.open.length, 1, 'ETH sees the same bars here but the book allows one position');
});
t('book: stop on the live bid closes with fees and counts a loss; the drawdown rule halts at 5%', async () => {
  const bars = mk(61, true), h = harness(bars.slice(0, 60)); await h.b.tick(); h.bars.cur = bars; h.clock.now = NOW(bars); h.quote.v = { bid: 107.9, ask: 108, t: h.clock.now }; await h.b.tick();
  const st = h.b.state(), p = st.open[0]; assert.ok(p); h.quote.v = { bid: p.stop - 0.5, ask: p.stop, t: h.clock.now }; await h.b.tick();
  assert.strictEqual(st.open.length, 0); const tr = st.trades[0]; assert.strictEqual(tr.reason, 'stop'); assert.ok(tr.pnl < 0 && tr.fees > 0); assert.ok(st.equity < K.START && st.losses === 1);
  st.equity = 1905; st.peak = 2000; st.open.push({ sym: 'BTC/USD', qty: 1, entry: 100, stop: 90, t0: 1, barT: 1 }); h.quote.v = { bid: 80, ask: 80.1, t: h.clock.now }; await h.b.tick();
  assert.ok(/drawdown/.test(st.halted || ''), 'halt after a loss takes the book 5% under its peak: ' + st.halted);
});
t('book: late bar, wide spread and a halt are logged as rejected, not traded', async () => {
  const bars = mk(61, true);
  let h = harness(bars.slice(0, 60)); await h.b.tick(); h.bars.cur = bars; h.clock.now = NOW(bars) + 25 * 60000; h.quote.v = { bid: 107.9, ask: 108, t: h.clock.now }; await h.b.tick();
  assert.strictEqual(h.b.state().open.length, 0); assert.ok(/over 20 minutes/.test(h.b.state().rejected.slice(-1)[0].why));
  h = harness(bars.slice(0, 60)); await h.b.tick(); h.bars.cur = bars; h.clock.now = NOW(bars); h.quote.v = { bid: 100, ask: 108, t: h.clock.now }; await h.b.tick(); assert.ok(/spread/.test(h.b.state().rejected.slice(-1)[0].why));
  h = harness(bars.slice(0, 60)); await h.b.tick(); h.b.state().halted = 'test halt'; h.bars.cur = bars; h.clock.now = NOW(bars); h.quote.v = { bid: 107.9, ask: 108, t: h.clock.now }; await h.b.tick(); assert.strictEqual(h.b.state().open.length, 0); assert.ok(/halted/.test(h.b.state().rejected.slice(-1)[0].why));
});
t('book: bars older than two bar-lengths are refused (a stale feed never trades or marks a bar seen)', async () => {
  const old = mk(60, true), h = harness(old); h.clock.now = NOW(old) + 3 * H; h.quote.v = { bid: 107.9, ask: 108, t: h.clock.now }; await h.b.tick(); const st = h.b.state();
  assert.strictEqual(st.open.length, 0); assert.ok(!st.seen['BTC/USD'], 'not marked seen'); assert.ok(/stale/.test(st.st['BTC/USD'].why));
});
function realHarness(opts) {
  opts = opts || {}; const calls = [], bars60 = mk(60, false), bars61 = mk(61, true), saved = [], clock = { now: NOW(bars60) }, quote = { v: { bid: 107.9, ask: 108, t: clock.now } }, bars = { cur: bars60 };
  const d = { now: () => clock.now, load: async () => null, save: async s => { saved.push(1); }, bars: async () => bars.cur, quote: () => quote.v, logSignal: () => {},
    buy: async (sym, qty, cid) => { calls.push(['buy', sym, qty, cid]); return opts.buy === undefined ? { id: 'o1', filled: qty, avg: 108.05, held: Math.floor(qty * 0.9975 * 1e6) / 1e6 } : opts.buy; },
    sell: async (sym, qty, cid) => { calls.push(['sell', sym, qty, cid]); const r = opts.sells && opts.sells.length ? opts.sells.shift() : { filled: qty, avg: 107.5 }; return typeof r === 'function' ? r(qty) : r; } };
  const b = C.create(d); const go = async () => { await b.tick(); bars.cur = bars61; clock.now = NOW(bars61); quote.v = { bid: 107.9, ask: 108, t: clock.now }; await b.tick(); };
  return { b, calls, clock, quote, bars, go, saved };
}
t('real orders: the buy goes to d.buy, the book holds what Alpaca actually holds (fee taken in coin), entry is the real fill, stop is 2 ATR below the fill', async () => {
  const h = realHarness(); await h.go(); const st = h.b.state(), p = st.open[0]; assert.ok(p && p.real, JSON.stringify(st.rejected)); assert.strictEqual(h.calls[0][0], 'buy'); assert.ok(/^cry-b-btc-/.test(h.calls[0][3]));
  assert.strictEqual(p.entry, 108.05); assert.ok(p.qty < h.calls[0][2] && p.qty > h.calls[0][2] * 0.99, 'held is a little under what was bought'); assert.ok(p.buyFee > 0 && Math.abs(p.cost - h.calls[0][2] * 108.05) < 1e-6); assert.ok(p.stop < p.entry);
});
t('real orders: a buy that does not fill is logged, not opened', async () => {
  const h = realHarness({ buy: { filled: 0, why: 'rejected: insufficient buying power' } }); await h.go(); const st = h.b.state(); assert.strictEqual(st.open.length, 0); assert.ok(/order not filled/.test(st.rejected.slice(-1)[0].why));
});
t('real orders: stop sells the HELD quantity at market; P&L = proceeds - sell fee - cost; a failed sell is retried on the next tick', async () => {
  const h = realHarness({ sells: [{ filled: 0, why: 'timeout' }] }); await h.go(); const st = h.b.state(), p = st.open[0], qty = p.qty, cost = p.cost;
  h.quote.v = { bid: p.stop - 1, ask: p.stop, t: h.clock.now }; await h.b.tick(); assert.strictEqual(st.open.length, 1, 'first sell failed, position stays'); assert.strictEqual(st.open[0].exiting, 'stop');
  await h.b.tick(); assert.strictEqual(st.open.length, 0); const tr = st.trades[0]; assert.strictEqual(tr.reason, 'stop'); assert.ok(tr.real); assert.strictEqual(h.calls.filter(c => c[0] === 'sell').length, 2); assert.strictEqual(h.calls[1][2], qty);
  const want = Math.round((qty * 107.5 - qty * 107.5 * K.FEE - cost) * 100) / 100; assert.strictEqual(tr.pnl, want); assert.ok(tr.pnl < 0 && tr.fees > 0);
});
t('real orders: no position at Alpaca is reconciled and booked, not stuck', async () => {
  const h = realHarness({ sells: [{ noPosition: true }] }); await h.go(); const st = h.b.state(), p = st.open[0]; h.quote.v = { bid: p.stop - 1, ask: p.stop, t: h.clock.now }; await h.b.tick();
  assert.strictEqual(st.open.length, 0); assert.ok(/reconciled/.test(st.trades[0].reason));
});
t('deck buttons: manual close queues a sell, emergency stop halts and sells, resume clears the stop; nothing before the book has started', async () => {
  const h = realHarness(); assert.strictEqual((await h.b.manualClose()).ok, false); await h.go(); const st = h.b.state();
  const r = await h.b.manualClose('BTC/USD'); assert.ok(r.ok && r.queued === 1); await h.b.tick(); assert.strictEqual(st.open.length, 0); assert.strictEqual(st.trades[0].reason, 'manual');
  const h2 = realHarness(); await h2.go(); const s2 = h2.b.state(); const hr = await h2.b.halt('test'); assert.ok(hr.ok && hr.closing === 1 && s2.halted === 'test'); await h2.b.tick(); assert.strictEqual(s2.open.length, 0); assert.ok(/halted/.test(C.gate(s2, h2.clock.now)));
  assert.ok((await h2.b.resume()).ok); assert.strictEqual(s2.halted, null);
});
t('source guard: no order placement, no secrets, no network in the rules module', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'cry.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/fetch\(|require\(|process\.env|apTrade|alpacaBuy|alpacaSell|place_order|api[_-]?key|secret/i.test(src), 'pure and paper');
});
(async () => { let pass = 0; for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.error('FAIL ' + n + '\n' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
