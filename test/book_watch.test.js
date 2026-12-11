/* Cloud order-book feed (James 2026-12-11: "yes", shadow beside the PC panel). Proves src/book_watch.js gives the PC panel's calls on the panel's own self-test
   books (tools/book_panel.py selftest), the two-exchange merge, src/moomoo_cloud.js (refuses a trading token, auth -> subscribe -> book -> watcher, only the two
   allowed hosts), and that the server wiring is shadow only. Run: node test/book_watch.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), { Watcher, bands, merge } = require('../src/book_watch.js'), MC = require('../src/moomoo_cloud.js');
const SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), tests = [], t = (n, f) => tests.push([n, f]);
// a flat book of 1,000-share penny levels around price (cents), optionally with a buyers' wall (as the panel's selftest)
const book = (price, bidWall, wallSize = 20000) => { let bids = []; for (let i = 0; i < 60; i++) bids.push([(price - 1 - i) / 100, 1000]); const asks = []; for (let i = 0; i < 60; i++) asks.push([(price + 1 + i) / 100, 1000]);
  if (bidWall) bids = bids.map(([p, v]) => [p, bidWall <= Math.round(p * 100) && Math.round(p * 100) < bidWall + 5 ? wallSize / 5 : v]); return [bids, asks]; };
const run = (w, start, secs, price, wall) => { const out = []; for (let i = 0; i <= secs * 2; i++) out.push(...w.update(start + i / 2, ...book(price, wall))); return out.map(c => c.kind); };

t('watcher: HOLDING once, EATEN, PULLED, under 10 s is not a wall, a silence forgets walls, control, crossed book, bands', () => {
  let w = new Watcher('SPY'); assert.deepStrictEqual(run(w, 0, 11, 50015, 49995), []); assert.ok(w.walls.has('buyers|49995'));
  assert.deepStrictEqual(run(w, 11.5, 8, 50001, 49995), ['HOLDING']); assert.deepStrictEqual(run(w, 20, 3, 49990), ['EATEN']);
  w = new Watcher('SPY'); run(w, 0, 11, 50015, 49995); assert.deepStrictEqual(run(w, 11.5, 3, 50015), ['PULLED']);
  w = new Watcher('SPY'); assert.deepStrictEqual(run(w, 0, 5, 50015, 49995), []); assert.strictEqual(w.walls.size, 0);
  run(w, 5.5, 11, 50015, 49995); assert.ok(w.walls.size); assert.deepStrictEqual(run(w, 30, 3, 50015), [], 'after a silence the wall is forgotten, not pulled');
  const flat = new Watcher('SPY'), heavy = new Watcher('SPY'); flat.update(0, ...book(50015)); heavy.update(0, ...book(50015, 49995));
  assert.strictEqual(flat.control(), 0.5); assert.ok(heavy.control() > 0.55);
  assert.deepStrictEqual(w.update(40, [[500.10, 1]], [[500.00, 1]]), []);
  assert.deepStrictEqual([...bands([[500.01, 1], [500.05, 1]], 'sellers')], [[50005, 2]]); assert.deepStrictEqual([...bands([[499.99, 1], [499.95, 1]], 'buyers')], [[49995, 2]]);
  const s = new Watcher('SPY'); run(s, 0, 11, 50015, 49995); const sm = s.summary(); assert.strictEqual(sm.price, 500.15); assert.deepStrictEqual(sm.walls, [{ side: 'buyers', level: 499.95, size: 20000 }]);
});
t('watcher: stacks form from 3 close walls, end as FADED/EATEN/PULLED, follow-ups at 1/5/15 minutes (panel selftest)', () => {
  const sbook = (price, walls = []) => { const asks = []; for (let i = 0; i < 60; i++) { const p = price + 1 + i; asks.push([p / 100, walls.some(wb => wb - 4 <= p && p <= wb) ? 4000 : 1000]); } const bids = []; for (let i = 0; i < 60; i++) bids.push([(price - 1 - i) / 100, 1000]); return [bids, asks]; };
  const go = (w, start, secs, price, walls) => { const out = []; for (let i = 0; i <= secs * 2; i++) { const tt = start + i / 2; out.push(...w.track(tt, w.update(tt, ...sbook(price, walls)))); } return out; };
  const STACK = [50005, 50010, 50020];
  let w = new Watcher('SPY'); assert.deepStrictEqual(go(w, 0, 11, 50000, [50005]), []); assert.strictEqual(w.stackOf('sellers'), null);
  w = new Watcher('SPY'); go(w, 0, 11, 50000, [50005, 50020, 50035]); assert.strictEqual(w.stackOf('sellers'), null);
  w = new Watcher('SPY'); go(w, 0, 11, 50000, STACK); const st = w.stackOf('sellers'); assert.ok(st && st.n === 3 && st.near === 50005 && st.far === 50020 && st.total >= 15000); assert.strictEqual(w.stackOf('buyers'), null);
  assert.deepStrictEqual(go(w, 11.5, 4, 49950), []); assert.strictEqual(w.follow.length, 1); assert.strictEqual(w.follow[0].row.outcome, 'FADED');
  const rows = [...go(w, 20, 1, 49950), ...go(w, 80, 1, 50010), ...go(w, 400, 1, 49900), ...go(w, 1000, 1, 50000)];
  assert.strictEqual(rows.length, 1); assert.deepStrictEqual([rows[0].m60, rows[0].m300, rows[0].m900], [0.6, -0.5, 0.5]);
  w = new Watcher('SPY'); go(w, 0, 11, 50000, STACK); go(w, 11.5, 4, 50060); assert.strictEqual(w.follow[0].row.outcome, 'EATEN');
  w = new Watcher('SPY'); go(w, 0, 11, 50000, STACK); go(w, 11.5, 4, 50000); assert.strictEqual(w.follow[0].row.outcome, 'PULLED'); assert.strictEqual(w.flush()[0].m900, null);
});
t('merge: two exchange books summed per price, best first', () => {
  const m = merge([{ bids: [[100, 5], [99.99, 1]], asks: [[100.01, 2]] }, { bids: [[100, 3]], asks: [[100.02, 4], [100.01, 1]] }]);
  assert.deepStrictEqual(m.bids, [[100, 8], [99.99, 1]]); assert.deepStrictEqual(m.asks, [[100.01, 3], [100.02, 4]]);
});
t('cloud: refuses a trading token; auth, subscribe, then each book reaches the watcher merged across exchanges; only two hosts', async () => {
  assert.throws(() => MC.checkScope('quote:read trade:write accid:1'), /TRADING/); assert.throws(() => MC.checkScope(''), /no scope/); assert.deepStrictEqual(MC.checkScope('quote:read accid:123'), ['quote:read']);
  assert.ok(!/abcdefghijklmnopqrstuvwxyz0123/.test(MC.noIds('bad abcdefghijklmnopqrstuvwxyz0123 9876543')));
  const urls = [], sent = [], got = []; let sock;
  class FakeWS { constructor(u) { urls.push(u); sock = this; setTimeout(() => this.onopen(), 0); } send(x) { sent.push(JSON.parse(x)); } close() {} }
  const fetchOk = async (u, o) => { urls.push(u); assert.strictEqual(o.body.get('grant_type'), 'refresh_token'); return { ok: true, status: 200, json: async () => ({ access_token: 'A'.repeat(30), expires_in: 7200, scope: 'quote:read' }) }; };
  const f = MC.create({ clientId: 'c', refresh: 'r', syms: ['US.SPY'], fetch: fetchOk, WebSocket: FakeWS, onBook: (s, b, a) => got.push([s, b, a]) });
  f.start(); await new Promise(r => setTimeout(r, 20));
  assert.strictEqual(sent[0].action, 'auth'); assert.ok(/^Bearer /.test(sent[0].data.authorization));
  sock.onmessage({ data: JSON.stringify({ session_id: 's' }) }); assert.deepStrictEqual(sent[1].order_book, ['US.SPY']);
  sock.onmessage({ data: JSON.stringify({ type: 'ORDER_BOOK', symbol: 'US.SPY', data: { bid_list: [{ price: 100, volume: 5, mpid: 'NSDQ' }], ask_list: [{ price: 100.01, volume: 2, mpid: 'NSDQ' }] } }) });
  sock.onmessage({ data: JSON.stringify({ type: 'ORDER_BOOK', symbol: 'US.SPY', data: { bid_list: [{ price: 100, volume: 3, mpid: 'ARCA' }], ask_list: [{ price: 100.02, volume: 4, mpid: 'ARCA' }] } }) });
  assert.deepStrictEqual(got[1], ['SPY', [[100, 8]], [[100.01, 2], [100.02, 4]]]); assert.strictEqual(f.state().connected, true); assert.deepStrictEqual(f.state().keys, { 'SPY:NSDQ': 1, 'SPY:ARCA': 1 });
  f.stop(); assert.deepStrictEqual([...new Set(urls)], [MC.TOKEN_URL, MC.WS_URL]);
  const bad = MC.create({ clientId: 'c', refresh: 'r', syms: [], fetch: async () => ({ ok: true, status: 200, json: async () => ({ access_token: 'x', scope: 'quote:read trade:write' }) }), WebSocket: FakeWS, onBook: () => {} });
  bad.start(); await new Promise(r => setTimeout(r, 20)); assert.strictEqual(bad.state().on, false, 'a trading token stops the feed'); assert.ok(/TRADING/.test(bad.state().err));
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'moomoo_cloud.js'), 'utf8'); assert.ok(!/sim-trade|\/trade|order(?!_book|-book)/i.test(src.replace(/ORDER_BOOK|order_book|ORDER-BOOK|order-book|No order path/g, '')), 'no order path in the cloud client');
});
t('server wiring: shadow only (AUTO still fed only by /api/bookfeed), off without the env vars, kv bookcmp: log', () => {
  assert.ok(/const CLOUDBOOK_ON = process\.env\.CLOUDBOOK !== '0' && !!process\.env\.MOOMOO_REFRESH && !!process\.env\.MOOMOO_CLIENT_ID;/.test(SRV));
  assert.ok(/kset\('bookcmp:' \+ e\.day, r\)/.test(SRV)); assert.ok(/cbTick\(\)\.catch/.test(SRV)); assert.ok(/P\.pcBook = \{ msg, at: Date\.now\(\) \}/.test(SRV));
  assert.strictEqual((SRV.match(/BOOK\.onFeed\(/g) || []).length, 1, 'only the PC feed reaches the AUTO v2/v3 book');
  const blk = SRV.slice(SRV.indexOf('MOOMOO CLOUD ORDER-BOOK FEED'), SRV.indexOf('async function lvxTick')); assert.ok(!/\bBOOK\.|placeOrder|apTrade|\bap\(/.test(blk), 'the cloud block touches no book or order');
  assert.ok(!/console\.log\([^)]*(MOOMOO_REFRESH|access|refresh_token)/.test(blk), 'no token logged');
});

(async () => { let f = 0; for (const [n, fn] of tests) { try { await fn(); console.log('ok   ' + n); } catch (e) { f++; console.log('FAIL ' + n + '\n  ' + (e && e.stack || e)); } } console.log((tests.length - f) + '/' + tests.length + ' passed'); if (f) process.exit(1); })();
