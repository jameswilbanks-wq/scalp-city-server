'use strict';
const assert = require('assert'), B = require('../src/book_auto.js'), A = require('../src/auto_live.js');
async function main() {
  assert.deepStrictEqual([['HOLDING', 'buyers'], ['HOLDING', 'sellers'], ['EATEN', 'sellers'], ['EATEN', 'buyers']].map(x => B.sideOf({ kind: x[0], side: x[1] })), [1, -1, 1, -1]);
  let now = 1000000, min = 600, off = null, q = { bid_price: '2.00', ask_price: '2.02' };
  const r = { day: 'D' };
  const x = B.create({ now: () => now, rec: () => r, save: () => {}, minOf: () => min, on: () => off, latest: async () => ({}), logSignal: () => {},
    pick: async () => ({ inst: 'i', strike: 1, exp: 'D', type: 'call', ask: 2.02, bid: 2.00 }), quotes: async () => ({ i: q }) });
  const feed = (calls, control = 0.6, walls = []) => x.onFeed({ now: 50, syms: { SPY: { price: 700, control, walls } }, calls });
  const call = (t, extra) => Object.assign({ t, sym: 'SPY', kind: 'EATEN', side: 'sellers', level: 699.9, peak: 6000 }, extra);
  const brk = async (t, extra, control) => { await feed([call(t, extra)], control); now += 5000; await feed([], control); }; // a break needs 5 s past the level

  assert.strictEqual(x.gate('SPY', 1), 'no live book');
  await feed([], 0.6); assert.strictEqual(x.gate('SPY', 1), null); assert.strictEqual(x.gate('SPY', -1), 'the book does not agree');
  await feed([], 0.6, [{ side: 'sellers', level: 700.2 }]); assert.strictEqual(x.gate('SPY', 1), null, 'one wall no longer refuses');
  await feed([], 0.6, [700.2, 700.25, 700.3].map(level => ({ side: 'sellers', level, size: 6000 }))); assert.strictEqual(x.gate('SPY', 1), 'a stack of walls is in the way');

  await feed([call(49, { peak: 100 })]); await feed([call(1)]); assert.strictEqual(x.pending(), null, 'small or old walls are ignored');
  await brk(49.5, {}, 0.4); assert.strictEqual(x.pending(), null, 'control must agree');
  await brk(49.55, { level: 700 }); assert.strictEqual(x.pending(), null, 'price back at the level: the break failed');
  await feed([call(49.6)]); assert.strictEqual(x.pending(), null, 'not before 5 s'); now += 5000; await feed([]); assert.strictEqual(x.pending().limit, 2.01);
  await x.tick(); assert.strictEqual(r.auto3k.open.length, 0, 'ask above the limit: not filled');
  q = { bid_price: '1.99', ask_price: '2.01' }; now += 2000; await x.tick(); assert.strictEqual(r.auto3k.open[0].entryAsk, 2.01);
  q = { bid_price: '2.14', ask_price: '2.16' }; now += 2000; await x.tick();
  assert.strictEqual(r.auto3k.open.length, 1, 'up 13: locked, still running');
  q = { bid_price: '2.10', ask_price: '2.12' }; now += 130000; await x.tick(); // past 2 minutes does not matter once locked
  assert.deepStrictEqual([r.auto3k.trades[0].reason, r.auto3k.trades[0].pnl, r.auto3k.trades[0].peakBid], ['locked', 9, 2.14]);

  q = { bid_price: '2.00', ask_price: '2.02' }; await brk(49.7); assert.strictEqual(x.pending(), null, '10 seconds between trades');
  now += 61000; await brk(49.8); now += 11000; await x.tick(); assert.strictEqual(x.pending(), null); assert.strictEqual(r.auto3k.missed.length, 1, 'unfilled after 10 s');
  now += 121000; await x.tick(); assert.strictEqual(r.auto3k.missed[0].mktPnl, -2);

  for (const [bid, wait, why] of [['1.80', 2000, 'stop'], ['2.00', 121000, 'time']]) {
    now += 61000; q = { bid_price: '2.00', ask_price: '2.01' }; await brk(49 + wait / 1e6); await x.tick(); assert.strictEqual(r.auto3k.open.length, 1);
    q = { bid_price: bid, ask_price: '2.02' }; now += wait; await x.tick(); assert.strictEqual(r.auto3k.trades.slice(-1)[0].reason, why);
  }
  for (const [up, down, why] of [['2.08', '2.06', 'locked'], ['2.07', '2.05', 'time']]) { // up 7 locks at 5; up 6 does not
    now += 61000; q = { bid_price: '2.00', ask_price: '2.01' }; await brk(49.5 + up / 100); await x.tick(); assert.strictEqual(r.auto3k.open.length, 1);
    q = { bid_price: up, ask_price: '2.10' }; now += 2000; await x.tick(); q = { bid_price: down, ask_price: '2.10' }; now += 2000; await x.tick();
    if (why === 'time') { assert.strictEqual(r.auto3k.open.length, 1); now += 121000; await x.tick(); }
    assert.strictEqual(r.auto3k.trades.slice(-1)[0].reason, why);
  }
  now += 61000; r.auto3k.pnl = -100; await brk(49.9); assert.strictEqual(x.pending(), null, 'daily loss limit');
  r.auto3k.pnl = 0; min = 900; await brk(49.91); assert.strictEqual(x.pending(), null, 'no entries from 15:00'); min = 600; off = 'off'; await brk(49.92); assert.strictEqual(x.pending(), null, 'switch');

  await feed([call(49.93, { side: 'buyers' })]);
  assert.strictEqual(x.wallExit({ sym: 'SPY', dir: 1, t0: 0 }), 'wall broke'); assert.strictEqual(x.wallExit({ sym: 'SPY', dir: 1, t0: now + 1 }), null);

  /* three walls lined up */
  const w = (side, levels, size = 6000) => levels.map(level => ({ side, level, size }));
  const at = walls => B.stack({ walls }, 'buyers');
  assert.deepStrictEqual(at(w('buyers', [699.8, 699.9, 699.95])), { near: 699.95, total: 18000 });
  assert.strictEqual(at(w('buyers', [699.8, 699.9])), null, 'two are not a stack');
  assert.strictEqual(at(w('buyers', [699.6, 699.8, 699.95])), null, 'too far apart');
  assert.strictEqual(at(w('buyers', [699.8, 699.9, 699.95], 1000)), null, 'too small');
  off = null; now += 61000; q = { bid_price: '2.00', ask_price: '2.02' };
  await feed([], 0.6, w('buyers', [699.8, 699.9, 699.95])); assert.strictEqual(x.pending().kind, 'STACK'); assert.strictEqual(x.pending().dir, 1);
  assert.strictEqual(x.wallExit({ sym: 'SPY', dir: 1, t0: 0 }), null, 'v2 stays while the stack under it stands');
  now += 11000; await x.tick(); now += 61000; await brk(49.94, {}, 0.6); assert.ok(x.pending(), 'no stack in the way: the break trades');
  now += 11000; await x.tick(); now += 61000; await feed([call(49.95)], 0.6, w('sellers', [700.3, 700.35, 700.4])); now += 5000; await feed([], 0.6, w('sellers', [700.3, 700.35, 700.4])); assert.strictEqual(x.pending(), null, 'stack ahead blocks the call');

  /* the shared engine with another key: AUTO v2 writes its own journal and leaves autok alone */
  const r2 = { day: 'D', autok: { open: [], trades: [], pnl: 0 } };
  const v2 = A.create({ key: 'auto2k', name: 'auto2', master: true, now: () => now, rec: () => r2, save: () => {}, extraExit: () => 'wall broke', quotes: async () => ({ i: { bid_price: '2.00', ask_price: '2.02' } }), latest: async () => ({}), minOf: () => 600 });
  r2.auto2k = { open: [{ sym: 'SPY', inst: 'i', t0: now, entryAsk: 2.02, peak: 2, flatMin: 974, dir: 1, tr: { side: 1, entry: 700, stop: 699, best: 700, S: 1, target: null, min0: 600 } }], trades: [], pnl: 0 };
  await v2.manage(); assert.strictEqual(r2.auto2k.trades[0].reason, 'wall broke'); assert.strictEqual(r2.autok.trades.length, 0);
  // price back through the traded wall sells at once
  now += 61000; q = { bid_price: '2.00', ask_price: '2.01' }; await brk(49.93); await x.tick(); assert.strictEqual(r.auto3k.open.length, 1);
  await feed([]); now += 1000; await x.tick(); assert.strictEqual(r.auto3k.open.length, 1, 'still past the wall: hold');
  await x.onFeed({ now: 50, syms: { SPY: { price: 699.87, control: 0.6, walls: [] } }, calls: [] }); now += 1000; await x.tick(); assert.strictEqual(r.auto3k.trades.slice(-1)[0].reason, 'level lost');
  console.log('book_auto: all checks passed');
}
main().catch(e => { console.error(e); process.exit(1); });
