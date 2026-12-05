/* Alpaca request counter (James 2026-12-05: "let's do what you recommend"; the recommendation was to count requests per minute before adding more speed).
   COUNTS ONLY. Runs the real alpacaFetch/rqNote/rqStats text from server.js with a mocked fetch; nothing is sent anywhere. Run: node test/alpaca_counter.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), tests = [], t = (n, f) => tests.push([n, f]);
function cut(name, async_) { let i = SRV.indexOf((async_ ? 'async ' : '') + 'function ' + name + '('); assert.ok(i >= 0, name); let d = 0; for (let k = SRV.indexOf('{', i); k < SRV.length; k++) { if (SRV[k] === '{') d++; else if (SRV[k] === '}') { d--; if (d === 0) return SRV.slice(i, k + 1); } } throw new Error('unbalanced'); }
const SRC = 'const RQ = { rows: [] };\n' + cut('rqNote') + '\n' + cut('rqStats') + '\n' + cut('alpacaFetch', true) + '\nreturn { alpacaFetch, rqStats, RQ };';
function mk(fetchImpl) { return new Function('fetch', 'AbortSignal', 'URL', SRC)(fetchImpl, { timeout: () => undefined }, URL); }
const ok = status => async () => ({ ok: status < 400, status, text: async () => 'body' });

t('every call is counted with its host and status; the response is passed through unchanged', async () => {
  const m = mk(ok(200)); const r = await m.alpacaFetch('https://data.alpaca.markets/v2/x', {}, 1000); assert.deepStrictEqual(r, { ok: true, status: 200, text: 'body' });
  await m.alpacaFetch('https://paper-api.alpaca.markets/v2/orders', {}, 1000); await m.alpacaFetch('https://data.alpaca.markets/v2/y', {}, 1000);
  const s = m.rqStats(); assert.strictEqual(s.last60s, 3); assert.strictEqual(s.data, 2); assert.strictEqual(s.trade, 1); assert.strictEqual(s.n429, 0); assert.strictEqual(s.nTimeout, 0); assert.strictEqual(s.peakMin10, 3);
});
t('429s and timeouts are counted; a timeout still throws the same error code; other errors are rethrown untouched and not counted', async () => {
  const m = mk(ok(429)); const r = await m.alpacaFetch('https://data.alpaca.markets/v2/x', {}, 1000); assert.strictEqual(r.status, 429); assert.strictEqual(m.rqStats().n429, 1);
  const tm = mk(async () => { const e = new Error('t'); e.name = 'TimeoutError'; throw e; }); await assert.rejects(() => tm.alpacaFetch('https://data.alpaca.markets/v2/x', {}, 15000), e => e.code === 'timeout' && /timed out after 15 s/.test(e.message)); assert.strictEqual(tm.rqStats().nTimeout, 1);
  const bad = mk(async () => { throw new TypeError('network down'); }); await assert.rejects(() => bad.alpacaFetch('https://data.alpaca.markets/v2/x', {}, 1000), e => e instanceof TypeError && /network down/.test(e.message)); assert.strictEqual(bad.rqStats().last60s, 0);
});
t('window: rows older than 10 minutes are dropped; last60s counts only the last minute; peak is the busiest calendar minute; stats never throw', () => {
  const m = mk(ok(200)), now = Date.now(); m.RQ.rows.push([now - 700000, 'data', 200], [now - 300000, 'data', 200], [now - 300001, 'data', 200], [now - 10000, 'data', 200]);
  const s = m.rqStats(now); assert.strictEqual(s.data, 3, 'the 700 s old row is outside the window'); assert.strictEqual(s.last60s, 1); assert.ok(s.peakMin10 >= 2); assert.doesNotThrow(() => m.rqStats()); assert.strictEqual(mk(ok(200)).rqStats().peakMin10, 0);
});
t('wiring: the heartbeat reports it, and the counter code cannot place or change a request', () => {
  assert.ok(/alpacaReq: typeof rqStats === 'undefined' \? null : rqStats\(\),/.test(SRV)); const body = cut('rqNote') + cut('rqStats'); assert.ok(!/fetch|await|kset|saveRec|apTrade/.test(body), 'pure counting'); assert.ok(/rqNote\(url, r\.status\); return \{ ok: r\.ok, status: r\.status, text: await r\.text\(\) \}/.test(cut('alpacaFetch', true)));
});
(async () => { let pass = 0; for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n.slice(0, 150)); } catch (e) { console.log('FAIL ' + n.slice(0, 150) + '\n  ' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
