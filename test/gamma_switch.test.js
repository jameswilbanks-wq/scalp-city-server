/* Gamma switch book (src/gamma_switch.js) with mocks; nothing is sent anywhere. Run: node test/gamma_switch.test.js */
'use strict';
const assert = require('assert'), G = require('../src/gamma_switch.js');
(async () => {
  let now = 1e6, q = { bid_price: '2.00', ask_price: '2.02' }, gex = { flip: 701, netUSD: -1 };
  const r = { day: 'D' }, st = { n: 0, pnl: 0, paused: '' };
  const x = G.create({ now: () => now, rec: () => r, save: () => {}, minOf: () => 600, on: () => null, gex: () => gex, logSignal: () => {}, state: () => st, saveState: () => {},
    pick: async () => ({ inst: 'i', strike: 700, exp: 'D', type: 'call', ask: 2.02, bid: 2.00 }), quotes: async () => ({ i: q }) });
  const syms = control => ({ SPY: { price: 700, control, walls: [] } });
  const brk = { sym: 'SPY', kind: 'EATEN', side: 'sellers', level: 699.9 }, stk = { sym: 'SPY', kind: 'STACK', side: 'buyers', level: 699.9 };
  assert.deepStrictEqual([G.regime({ flip: 701, netUSD: -5 }, 700), G.regime({ flip: 699, netUSD: 5 }, 700), G.regime({ flip: null, netUSD: -5 }, 700), G.regime({ flip: 699, netUSD: -5 }, 700), G.regime(null, 700), G.regime({ flip: 734.55, netUSD: -3.8e9 }, 704.94)], ['run', 'stall', null, null, null, null], 'flip and net gamma disagreeing is unclear');
  await x.onFeed(syms(0.6), [stk]); assert.strictEqual(x.pending('SPY'), null, 'below the flip a stack bounce is not traded');
  await x.onFeed(syms(0.6), [brk]); assert.strictEqual(x.pending('SPY').limit, 2.01);
  now += 11000; await x.tick(); assert.deepStrictEqual([r.gswk.open[0].entryAsk, r.gswk.open[0].fillIn], [2.02, 'market'], 'no taker: pays the ask, trade not skipped');
  await x.onFeed(syms(0.4), []); await x.tick(); assert.strictEqual(r.gswk.open.length, 1, 'book against for 0 s: hold');
  now += 6000; await x.onFeed(syms(0.4), []); await x.tick(); assert.strictEqual(r.gswk.trades[0].reason, 'book turned');
  gex = { flip: 699, netUSD: 1 };
  await x.onFeed(syms(0.6), [brk]); assert.strictEqual(x.pending('SPY'), null, 'above the flip a break is not chased');
  await x.onFeed(syms(0.6), [stk]); q = { bid_price: '1.99', ask_price: '2.01' }; now += 2000; await x.tick(); assert.strictEqual(r.gswk.open[0].fillIn, 'mid');
  q = { bid_price: '2.25', ask_price: '2.27' }; now += 2000; await x.tick(); assert.strictEqual(r.gswk.open.length, 1);
  q = { bid_price: '2.10', ask_price: '2.12' }; now += 2000; await x.tick(); assert.strictEqual(r.gswk.trades[1].reason, 'locked');
  st.pnl = -499; await x.onFeed(syms(0.6), [stk]); q = { bid_price: '1.99', ask_price: '2.01' }; now += 2000; await x.tick(); q = { bid_price: '1.50', ask_price: '1.52' }; now += 2000; await x.tick();
  assert.strictEqual(r.gswk.trades[2].reason, 'stop'); assert.ok(!st.paused, 'no total-loss pause (James 2026-12-10, paper testing)');
  console.log('gamma switch: all passed');
})().catch(e => { console.error(e); process.exit(1); });
