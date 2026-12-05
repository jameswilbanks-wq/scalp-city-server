/* Time limits on the Alpaca calls (James 2026-11-28). The real functions are cut out of server.js and run with Node's real fetch against a FAKE server on this PC (127.0.0.1): no Alpaca, no keys, no orders.
   The limits are shortened for the test. server.js is never loaded or started. Run: node test/alpaca_timeout.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), http = require('http');
const CSKO = require('../src/csk_orders.js');
const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8').replace(/\r\n/g, '\n');
const cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); assert.ok(i > 0 && j > i, 'cannot locate ' + a); return src.slice(i, j); };
const fnSrc = name => { const i = src.indexOf('async function ' + name + '('), j = src.indexOf('\n}\n', i); assert.ok(i > 0 && j > i, name); return src.slice(i, j + 3); };
const tests = []; const t = (n, f) => tests.push([n, f]);

/* fake broker: `mode(req)` returns 'hang' (never answer), 'stall' (headers and part of the body, then nothing) or [status, body text] */
let mode = () => [200, '{}'], seen = [];
const server = http.createServer((req, res) => {
  let body = ''; req.on('data', d => { body += d; }); req.on('end', () => {
    const r = { method: req.method, url: req.url, body: body ? JSON.parse(body) : undefined }; seen.push(r);
    const m = mode(r); if (m === 'hang') return;
    if (m === 'stall') { res.writeHead(200, { 'content-type': 'application/json' }); res.write('{"id":'); return; }
    res.writeHead(m[0], { 'content-type': 'application/json' }); res.end(m[1]);
  });
});
const READ = 300, TRADE = 500, logs = [];
function build(base) {
  let code = cut('/* Time limits on every Alpaca request', 'function occ(') + fnSrc('apTradeGet') + fnSrc('apTrade') + fnSrc('apOrderAfterTimeout') + cut('async function alpacaBuy1(', 'async function alpacaOrderStatus(') + fnSrc('wheelTrade') + fnSrc('wheel2Trade');
  assert.ok(code.includes('const ALPACA_READ_MS = 15000, ALPACA_TRADE_MS = 15000;'), 'live limits');
  code = code.replace('const ALPACA_READ_MS = 15000, ALPACA_TRADE_MS = 15000;', 'const ALPACA_READ_MS = ' + READ + ', ALPACA_TRADE_MS = ' + TRADE + ';').split('https://data.alpaca.markets').join(base);
  return new Function('ALPACA_PAPER_TRADING_BASE', 'AK', 'AS', 'WAK', 'WAS', 'W2AK', 'W2AS', 'slog', code + '\nreturn { ap, apTradeGet, apTrade, wheelTrade, wheel2Trade, alpacaBuy1, alpacaBuyLimit, alpacaSell1 };')(base, 'k', 's', 'k', 's', 'k', 's', (tag, o) => logs.push([tag, o]));
}
let F;
const reset = m => { mode = m; seen = []; logs.length = 0; };
const ALL = () => [['ap', () => F.ap('/v2/stocks/trades/latest', { symbols: 'SPY' }), READ], ['apTradeGet', () => F.apTradeGet('/v2/calendar', {}), READ], ['apTrade', () => F.apTrade('GET', '/v2/account'), TRADE], ['wheelTrade', () => F.wheelTrade('GET', '/v2/account'), TRADE], ['wheel2Trade', () => F.wheel2Trade('GET', '/v2/account'), TRADE]];
async function timesOut(run, limit, what) {
  const t0 = Date.now(); await assert.rejects(run(), e => { assert.strictEqual(e.code, 'timeout', what + ' ' + e.message); assert.ok(/alpaca timed out after/.test(e.message)); assert.ok(!/symbols=|client_order_id=/.test(e.message), 'path only'); return true; });
  const ms = Date.now() - t0; assert.ok(ms >= limit - 60 && ms < limit + 1500, what + ' took ' + ms + ' ms, limit ' + limit);
}

t('every server-side Alpaca request goes through the timed helper', () => {
  const lines = src.split('\n').filter(l => /(^|[^A-Za-z.])fetch\(/.test(l));
  assert.strictEqual(lines.length, 2, 'only the helper and the page script call fetch directly'); assert.ok(/AbortSignal\.timeout\(ms\)/.test(lines[0])); assert.ok(/function api\(p,m\)\{return fetch\(/.test(lines[1]), 'browser code');
  assert.strictEqual((src.match(/await alpacaFetch\(/g) || []).length, 5);
});
t('a request that never answers is stopped at the limit, in all five functions', async () => { reset(() => 'hang'); for (const [n, f, lim] of ALL()) await timesOut(f, lim, n); });
t('a download that starts and then stalls is stopped too, in all five functions', async () => { reset(() => 'stall'); for (const [n, f, lim] of ALL()) await timesOut(f, lim, n); });
t('normal replies are read the same way as before', async () => {
  reset(() => [200, '{"a":1}']); for (const [n, f] of ALL()) assert.deepStrictEqual(await f(), { a: 1 }, n);
  reset(() => [204, '']); assert.deepStrictEqual(await F.apTrade('DELETE', '/v2/orders/x'), {});
});
t('error replies keep their code, status and text; a refused order is not looked up', async () => {
  reset(() => [429, 'too many requests']); await assert.rejects(F.ap('/v2/x', {}), e => e.code === 'tool_error' && /alpaca 429 too many requests/.test(e.message)); await assert.rejects(F.apTradeGet('/v2/x', {}), e => /alpaca get 429/.test(e.message));
  reset(() => [422, '{"message":"bad"}']); await assert.rejects(F.alpacaSell1('SPY261130C00700000', 1, 'c-422'), e => e.status === 422 && e.code === 'tool_error'); assert.strictEqual(seen.length, 1);
});
t('timed-out order that DID reach Alpaca: found by our client id and handed back; sent exactly once (sweep buy, limit buy and sell)', async () => {
  for (const [n, f] of [['buy', c => F.alpacaBuy1('OPT', 1, c)], ['limit', c => F.alpacaBuyLimit('OPT', 1, c, 1.23)], ['sell', c => F.alpacaSell1('OPT', 1, c)]]) {
    reset(r => r.method === 'POST' ? 'hang' : [200, '{"id":"o-' + n + '","status":"new"}']);
    const o = await f('sweep-' + n + '-1'); assert.strictEqual(o.id, 'o-' + n);
    assert.deepStrictEqual(seen.map(r => r.method), ['POST', 'GET']); assert.strictEqual(seen[0].body.client_order_id, 'sweep-' + n + '-1'); assert.strictEqual(seen[1].url, '/v2/orders:by_client_order_id?client_order_id=sweep-' + n + '-1');
    assert.strictEqual(logs[0][0], 'alpaca_order_adopted');
  }
});
t('timed-out order that is not found: the timeout is reported, logged with its id, and nothing is sent again', async () => {
  reset(r => r.method === 'POST' ? 'hang' : [404, '{"message":"order not found"}']);
  await assert.rejects(F.alpacaBuy1('OPT', 1, 'c-404'), e => e.code === 'timeout'); assert.deepStrictEqual(seen.map(r => r.method), ['POST', 'GET']); assert.deepStrictEqual(logs, [['alpaca_order_unknown', { cid: 'c-404', lookup: 'not found' }]]);
});
t('timed-out order whose lookup also hangs: one POST, one lookup, then the timeout (never more than the two limits)', async () => {
  reset(() => 'hang'); await timesOut(() => F.alpacaBuy1('OPT', 1, 'c-hang'), TRADE * 2, 'order + lookup'); assert.deepStrictEqual(seen.map(r => r.method), ['POST', 'GET']); assert.deepStrictEqual(logs, [['alpaca_order_unknown', { cid: 'c-hang', lookup: 'lookup failed' }]]);
});
t('no lookup for a cancel, a read, or an order sent without a client id', async () => {
  for (const f of [() => F.apTrade('DELETE', '/v2/orders/x'), () => F.apTrade('GET', '/v2/positions'), () => F.apTrade('POST', '/v2/orders', { symbol: 'X' })]) { reset(() => 'hang'); await timesOut(f, TRADE, 'plain'); assert.strictEqual(seen.length, 1); }
});
t('CSK real spread: a timed-out entry or exit that reached Alpaca is tracked by the real order state machine', async () => {
  const api = { place: p => F.apTrade('POST', '/v2/orders', p), get: id => F.apTrade('GET', '/v2/orders/' + id + '?nested=true'), cancel: id => F.apTrade('DELETE', '/v2/orders/' + id), getByCid: cid => F.apTrade('GET', '/v2/orders:by_client_order_id?client_order_id=' + encodeURIComponent(cid)) };
  const sim = { sym: 'SPY', slot: 1, exp: '2026-11-30', ks: 711, kl: 713, instS: 'a', instL: 'b', creditNat: 0.55, creditMid: 0.6 }, ctx = () => ({ now: 2000, api, cfg: { creditSign: -1 } });
  reset(r => r.method === 'POST' ? 'hang' : [200, '{"id":"csk-o1","status":"new"}']);
  const R = CSKO.newReal(sim, { qty: 1 }, 1000); assert.strictEqual(await CSKO.advance(R, ctx()), 'placed'); assert.strictEqual(R.state, 'entering'); assert.strictEqual(R.entry.orderId, 'csk-o1'); assert.strictEqual(seen.filter(r => r.method === 'POST').length, 1);
  Object.assign(R, { state: 'open', fillPx: 0.6 }); CSKO.startExit(R, 'stop', 0.3, 3000); reset(r => r.method === 'POST' ? 'hang' : [200, '{"id":"csk-o2","status":"new"}']);
  await CSKO.advance(R, ctx()); assert.strictEqual(R.state, 'exiting'); assert.strictEqual(R.exit.orderId, 'csk-o2'); assert.strictEqual(seen.filter(r => r.method === 'POST').length, 1);
});
t('CSK real spread: a timed-out entry that is not found ends as no fill, as a failed send did before', async () => {
  const api = { place: p => F.apTrade('POST', '/v2/orders', p), getByCid: cid => F.apTrade('GET', '/v2/orders:by_client_order_id?client_order_id=' + cid) };
  reset(r => r.method === 'POST' ? 'hang' : [404, '{}']);
  const R = CSKO.newReal({ sym: 'SPY', slot: 1, exp: '2026-11-30', ks: 711, kl: 713, instS: 'a', instL: 'b', creditNat: 0.55, creditMid: 0.6 }, { qty: 1 }, 1000);
  assert.strictEqual(await CSKO.advance(R, { now: 2000, api, cfg: { creditSign: -1 } }), 'rejected'); assert.strictEqual(R.state, 'nofill'); assert.ok(/timed out/.test(R.why));
});

server.listen(0, '127.0.0.1', async () => {
  const base = 'http://127.0.0.1:' + server.address().port; F = build(base); let ok = 0;
  for (const [n, f] of tests) { try { await f(); ok++; console.log('ok - ' + n); } catch (e) { console.log('FAIL - ' + n + '\n  ' + (e && e.stack || e)); process.exitCode = 1; } }
  console.log(ok + '/' + tests.length + ' passed'); server.closeAllConnections(); server.close();
});
