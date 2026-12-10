/* send() in server.js gzips bodies over 1 KB for clients that accept gzip (James 2026-12-10, Render bandwidth warning); everything else is unchanged. Run: node test/send_gzip.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm'), zlib = require('zlib');
const SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
function cut(src, name) { const i = src.indexOf('function ' + name + '('); assert.ok(i >= 0, name); let d = 0; for (let k = src.indexOf('{', i); k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}') { d--; if (d === 0) return src.slice(i, k + 1); } } throw new Error('unbalanced'); }
const send = vm.runInNewContext(cut(SRV, 'send') + '\nsend', { zlib, JSON, bwNote() {}, BW: {}, setInterval() { return { unref() {} }; }, slog() {} });
const res = ae => { const r = { head: null, body: null, req: { headers: ae === undefined ? {} : { 'accept-encoding': ae } }, writeHead(c, h) { r.head = [c, h]; }, end(b) { r.body = b; } }; return r; };
const big = { rows: Array.from({ length: 400 }, (_, i) => ({ sym: 'SPY', n: i, note: 'repeated text repeated text' })) }, tests = []; const t = (n, f) => tests.push([n, f]);
t('big JSON + gzip accepted: compressed, round-trips, much smaller, headers set', () => {
  const r = res('gzip, deflate, br'); send(r, 200, big); assert.strictEqual(r.head[1]['content-encoding'], 'gzip'); assert.strictEqual(r.head[1].vary, 'accept-encoding'); assert.strictEqual(r.head[0], 200);
  assert.deepStrictEqual(JSON.parse(zlib.gunzipSync(r.body).toString()), big); assert.ok(r.body.length < JSON.stringify(big).length / 5, 'at least 5x smaller');
});
t('no gzip header, tiny body, or no req: sent as before (plain)', () => {
  const a = res(); send(a, 200, big); assert.strictEqual(a.head[1]['content-encoding'], undefined); assert.strictEqual(a.body, JSON.stringify(big));
  const b = res('gzip'); send(b, 200, { ok: true }); assert.strictEqual(b.head[1]['content-encoding'], undefined); assert.strictEqual(b.body, '{"ok":true}');
  const c = { writeHead(code, h) { c.h = h; }, end(x) { c.body = x; } }; send(c, 404, 'Not found', 'text/plain'); assert.strictEqual(c.body, 'Not found'); assert.strictEqual(c.h['content-type'], 'text/plain'); assert.strictEqual(c.h['access-control-allow-origin'], '*');
  const d = res('identity'); send(d, 200, big); assert.strictEqual(d.head[1]['content-encoding'], undefined);
});
(async () => { let pass = 0; for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.error('FAIL ' + n + '\n' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
