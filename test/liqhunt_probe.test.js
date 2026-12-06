/* Liquidation hunter probe (docs/liquidation-hunter-forward-spec.md, frozen 2026-12-06). Mock network only: no real request is made.
   Checks: it writes one summary row, counts failures and 429s, never downloads the leaderboard body, skips a finished probe,
   refuses request types outside the read-only allowlist, and the source holds no order, signing or key code. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { runProbe, ALLOWED_TYPES, HOSTS } = require('../studies/study_liqhunt_probe.js');

(async () => {
  const kv = new Map(); const kget = async k => kv.has(k) ? kv.get(k) : null; const kset = async (k, v) => { kv.set(k, JSON.parse(JSON.stringify(v))); };
  const seen = [];
  const okFetch = async (url, o) => { seen.push({ url, method: o.method, body: o.body }); return { status: 200, ok: true, json: async () => ({}), headers: { get: () => '39206216' } }; };
  const r = await runProbe({ fetchFn: okFetch, kget, kset, minutes: 3, intervalMs: 1, burst: 5 });
  assert.strictEqual(r.state, 'done'); assert.strictEqual(r.cycles, 3); assert.strictEqual(r.calls, 5 + 3 * 2); assert.strictEqual(r.fails, 0);
  assert.strictEqual(r.burst.calls, 5); assert.deepStrictEqual(r.leaderboardHead, { status: 200, bytes: 39206216 });
  assert.strictEqual((await kget('liqprobe')).state, 'done');
  const board = seen.filter(s => s.url === HOSTS.board); assert.strictEqual(board.length, 1); assert.strictEqual(board[0].method, 'HEAD'); // headers only
  assert(seen.every(s => s.url === HOSTS.info || s.url === HOSTS.board), 'only the two allowed hosts');
  assert(seen.filter(s => s.url === HOSTS.info).every(s => ALLOWED_TYPES.has(JSON.parse(s.body).type)), 'only allowed request types');

  let n = 0; seen.length = 0; kv.clear();
  const r2 = await runProbe({ fetchFn: async (u, o) => (++n % 2 ? { status: 429, ok: false, json: async () => ({}), headers: { get: () => null } } : okFetch(u, o)), kget, kset, minutes: 2, intervalMs: 1, burst: 4 });
  assert(r2.fails > 0 && r2.r429 > 0 && r2.codes['429'] > 0, 'failures and 429s are counted');
  assert.strictEqual(r2.state, 'done');

  seen.length = 0; const again = await runProbe({ fetchFn: okFetch, kget, kset, minutes: 3, intervalMs: 1, burst: 5 });
  assert.strictEqual(again.state, 'done'); assert.strictEqual(seen.length, 0, 'a finished probe is not rerun');

  const throwing = async () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); }; kv.clear();
  const r3 = await runProbe({ fetchFn: throwing, kget, kset, minutes: 1, intervalMs: 1, burst: 2 });
  assert.strictEqual(r3.state, 'done'); assert(r3.errors.TimeoutError > 0 && r3.leaderboardHead.error, 'network errors are counted, never thrown');

  const src = fs.readFileSync(path.join(__dirname, '..', 'studies', 'study_liqhunt_probe.js'), 'utf8');
  assert(!/\/exchange|place_?order|privateKey|private_key|signature|sign\(|wallet_key|api[_-]?key|require\(['"]\.\.?\/(server|src\/(engine|csk_orders|cdr_orders|auto_live))/i.test(src.replace(/\/\*[\s\S]*?\*\//, '')), 'no order, signing or key code, no broker import');
  assert.deepStrictEqual([...ALLOWED_TYPES].sort(), ['clearinghouseState', 'l2Book', 'metaAndAssetCtxs']);
  console.log('liqhunt_probe.test.js: all assertions passed');
})().catch(e => { console.error(e); process.exit(1); });
