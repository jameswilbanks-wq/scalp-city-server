'use strict';
const assert = require('assert'), B = require('../src/book_auto.js'), A = require('../src/auto_live.js');
async function main() {
  assert.deepStrictEqual([['HOLDING', 'buyers'], ['HOLDING', 'sellers'], ['EATEN', 'sellers'], ['EATEN', 'buyers']].map(x => B.sideOf({ kind: x[0], side: x[1] })), [1, -1, 1, -1]);
  let now = 1000000, min = 600, off = null, q = { bid_price: '2.00', ask_price: '2.02' };
  const r = { day: 'D' };
  const x = B.create({ now: () => now, rec: () => r, save: () => {}, minOf: () => min, on: () => off, latest: async () => ({}), logSignal: () => {},
    pick: async () => ({ inst: 'i', strike: 1, exp: 'D', type: 'call', ask: 2.02, bid: 2.00 }), quotes: async () => ({ i: q }) });
  const feed = (calls, control = 0.6, walls = []) => x.onFeed({ now: 50, syms: { SPY: { price: 700, control, walls } }, calls });
  const call = (t, extra) => Object.assign({ t, sym: 'SPY', kind: 'EATEN', side: 'sellers', level: 700, peak: 6000 }, extra);

  assert.strictEqual(x.gate('SPY', 1), 'no live book');
  await feed([], 0.6); assert.strictEqual(x.gate('SPY', 1), null); assert.strictEqual(x.gate('SPY', -1), 'the book does not agree');
  await feed([], 0.6, [{ side: 'sellers', level: 700.2 }]); assert.strictEqual(x.gate('SPY', 1), 'a wall is in the way');

  await feed([call(49, { peak: 100 })]); await feed([call(1)]); assert.strictEqual(x.pending(), null, 'small or old walls are ignored');
  await feed([call(49.5)], 0.4); assert.strictEqual(x.pending(), null, 'control must agree');
  await feed([call(49.6)]); assert.strictEqual(x.pending().limit, 2.01);
  await x.tick(); assert.strictEqual(r.auto3k.open.length, 0, 'ask above the limit: not filled');
  q = { bid_price: '1.99', ask_price: '2.01' }; now += 2000; await x.tick(); assert.strictEqual(r.auto3k.open[0].entryAsk, 2.01);
  q = { bid_price: '2.14', ask_price: '2.16' }; now += 2000; await x.tick();
  assert.deepStrictEqual([r.auto3k.trades[0].reason, r.auto3k.trades[0].exitBid, r.auto3k.trades[0].pnl, r.auto3k.trades[0].mktPnl], ['target', 2.14, 13, 12]);

  q = { bid_price: '2.00', ask_price: '2.02' }; await feed([call(49.7)]); assert.strictEqual(x.pending(), null, 'one minute between trades');
  now += 61000; await feed([call(49.8)]); now += 11000; await x.tick(); assert.strictEqual(x.pending(), null); assert.strictEqual(r.auto3k.missed.length, 1, 'unfilled after 10 s');
  now += 121000; await x.tick(); assert.strictEqual(r.auto3k.missed[0].mktPnl, -2);

  for (const [bid, wait, why] of [['1.80', 2000, 'stop'], ['2.00', 121000, 'time']]) {
    now += 61000; q = { bid_price: '2.00', ask_price: '2.01' }; await feed([call(49 + wait / 1e6)]); await x.tick(); assert.strictEqual(r.auto3k.open.length, 1);
    q = { bid_price: bid, ask_price: '2.02' }; now += wait; await x.tick(); assert.strictEqual(r.auto3k.trades.slice(-1)[0].reason, why);
  }
  now += 61000; r.auto3k.pnl = -100; await feed([call(49.9)]); assert.strictEqual(x.pending(), null, 'daily loss limit');
  r.auto3k.pnl = 0; min = 900; await feed([call(49.91)]); assert.strictEqual(x.pending(), null, 'no entries from 15:00'); min = 600; off = 'off'; await feed([call(49.92)]); assert.strictEqual(x.pending(), null, 'switch');

  await feed([call(49.93, { side: 'buyers' })]);
  assert.strictEqual(x.wallExit({ sym: 'SPY', dir: 1, t0: 0 }), 'wall broke'); assert.strictEqual(x.wallExit({ sym: 'SPY', dir: 1, t0: now + 1 }), null);

  /* the shared engine with another key: AUTO v2 writes its own journal and leaves autok alone */
  const r2 = { day: 'D', autok: { open: [], trades: [], pnl: 0 } };
  const v2 = A.create({ key: 'auto2k', name: 'auto2', master: true, now: () => now, rec: () => r2, save: () => {}, extraExit: () => 'wall broke', quotes: async () => ({ i: { bid_price: '2.00', ask_price: '2.02' } }), latest: async () => ({}), minOf: () => 600 });
  r2.auto2k = { open: [{ sym: 'SPY', inst: 'i', t0: now, entryAsk: 2.02, peak: 2, flatMin: 974, dir: 1, tr: { side: 1, entry: 700, stop: 699, best: 700, S: 1, target: null, min0: 600 } }], trades: [], pnl: 0 };
  await v2.manage(); assert.strictEqual(r2.auto2k.trades[0].reason, 'wall broke'); assert.strictEqual(r2.autok.trades.length, 0);
  console.log('book_auto: all checks passed');
}
main().catch(e => { console.error(e); process.exit(1); });
