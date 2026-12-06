/* Liquidation hunter shadow poller (docs/liquidation-hunter-forward-spec.md, frozen 2026-12-06). Mock network and fake clock only: no real request is made.
   Checks the streamed leaderboard, the frozen rules (inferred liquidation, 0.5% bands, $5M minimum, gate, tiers), the shared weight limiter, an end-to-end shadow fade
   (cascade -> gate -> entry at the ask -> exit at target, logged to kv), the pilot stop, the spec-hash refusal, and that the source holds no order, signing or key code. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const M = require('../studies/study_liqhunt_shadow.js');

(async () => {
  /* ---- streamed leaderboard: chunks cut at awkward places, braces inside strings, nested arrays ---- */
  const rowsJson = [{ ethAddress: '0xa', accountValue: '500.5', windowPerformances: [['day', { pnl: '1', roi: '0.1' }], ['week', { pnl: '{x}', roi: '"q"' }]], displayName: 'a}b{' },
    { ethAddress: '0xb', accountValue: '9000', windowPerformances: [] }, { ethAddress: '0xc', accountValue: '70', windowPerformances: [['day', {}]] }, { ethAddress: '0xd', accountValue: '12000.25', windowPerformances: [] }];
  const text = JSON.stringify({ leaderboardRows: rowsJson, other: { z: [1, 2, { k: 3 }] } });
  const cut = (s, k) => { const o = []; for (let i = 0; i < s.length; i += k) o.push(Buffer.from(s.slice(i, i + k))); return o; };
  for (const k of [1, 7, 33, 5000]) {
    const fetchFn = async url => { assert.strictEqual(url, M.HOSTS.board); return { ok: true, status: 200, body: (async function* () { for (const c of cut(text, k)) yield c; })() }; };
    const r = await M.topWallets(fetchFn, 2); assert.deepStrictEqual(r.wallets.map(w => w[0]), ['0xd', '0xb']); assert.strictEqual(r.rows, 4);
  }

  /* ---- parse, inferred liquidation ---- */
  const cs = { assetPositions: [{ type: 'oneWay', position: { coin: 'BTC', szi: '-2.5', entryPx: '100', liquidationPx: '110', leverage: { type: 'isolated', value: 20 } } }, { position: { coin: 'DOGE', szi: '5', entryPx: '1' } }, { position: { coin: 'ETH', szi: '0', entryPx: '1' } }] };
  const pp = M.parsePos(cs, ['BTC', 'ETH']); assert.deepStrictEqual(Object.keys(pp), ['BTC']); assert.strictEqual(pp.BTC.szi, -2.5); assert.strictEqual(pp.BTC.iso, true);
  const marks = { BTC: { mark: 90.5 } };
  const longPos = { BTC: { szi: 10, liq: 90 } };
  assert.strictEqual(M.detectDrops(longPos, {}, marks).length, 1, 'closed near its liquidation price counts');
  assert.strictEqual(M.detectDrops(longPos, { BTC: { szi: 8, liq: 90 } }, marks).length, 0, 'a 20% drop is below the 25% rule');
  assert.strictEqual(M.detectDrops(longPos, { BTC: { szi: 7, liq: 90 } }, marks).length, 1, 'a 30% drop counts');
  assert.strictEqual(M.detectDrops(longPos, {}, { BTC: { mark: 95 } }).length, 0, 'closed far from the liquidation price is voluntary');
  assert.strictEqual(M.detectDrops({ BTC: { szi: -10, liq: 110 } }, {}, { BTC: { mark: 109 } }).length, 1, 'short side: mark within 1% below the liquidation price or above');
  assert.strictEqual(M.detectDrops({ BTC: { szi: 10, liq: null } }, {}, marks).length, 0, 'no liquidationPx, no event');
  const ev = M.detectDrops(longPos, {}, marks)[0]; assert.strictEqual(ev.side, 'long'); assert(Math.abs(ev.usd - 905) < 1e-9);

  /* ---- clusters: one 0.5% band, direction, side of the mark, $5M gate is applied by the caller ---- */
  const pos = { a: { p: { BTC: { szi: 30000, liq: 90.0 } } }, b: { p: { BTC: { szi: 30000, liq: 90.2 } } }, c: { p: { BTC: { szi: 30000, liq: 90.3 } } }, d: { p: { BTC: { szi: 30000, liq: 85 } } }, e: { p: { BTC: { szi: -1000, liq: 110 } } }, f: { p: { BTC: { szi: 5000, liq: 101 } } } };
  const cl = M.buildClusters(pos, 'BTC', 100);
  const big = cl.find(c => c.side === 'long' && Math.abs(c.usd - 9e6) < 1); assert(big && big.n === 3, 'three longs in one band make one $9M cluster');
  assert(cl.some(c => c.side === 'long' && c.n === 1 && Math.abs(c.px - 85) < 1e-9), 'the 85 long is its own band');
  assert(cl.some(c => c.side === 'short'), 'short cluster above the mark'); assert(!cl.some(c => c.px === 101), 'a long whose liquidation price is above the mark is ignored');
  const book = { bids: [{ px: '99.5', sz: '10' }, { px: '99', sz: '10' }, { px: '95', sz: '100' }], asks: [{ px: '100.5', sz: '10' }, { px: '102', sz: '5' }] };
  const dp = M.depthUsd(book, 'long', 98); assert(Math.abs(dp.usd - (99.5 * 10 + 99 * 10)) < 1e-9 && !dp.trunc, 'depth counts bids down to the cluster price');
  assert(M.depthUsd(book, 'long', 90).trunc, 'a cluster deeper than the 20 levels shown is flagged'); assert(Math.abs(M.depthUsd(book, 'short', 101).usd - 100.5 * 10) < 1e-9);
  assert(Math.abs(M.pull(41.7e6, 3.44, 6.02e6) - 2.01) < 0.01, "the source's worked example: 41.7 / (3.44 x 6.02) = 2.01");

  /* ---- gate and tiers, frozen numbers ---- */
  assert(M.gateOk(0.8, 25, 100) && !M.gateOk(0.79, 0, 100) && !M.gateOk(0.9, 26, 100) && !M.gateOk(0.9, 0, 0));
  assert.strictEqual(M.tierOf(0.84, 30e6), 0.5); assert.strictEqual(M.tierOf(0.85, 10e6), 1); assert.strictEqual(M.tierOf(0.85, 20e6), 1.5);
  const candles = []; for (let i = 0; i < 25; i++) candles.push({ h: '101', l: '100', c: '100.5' }); assert(Math.abs(M.atr5(candles) - 1) < 1e-9); assert.strictEqual(M.atr5(candles.slice(0, 10)), null);

  /* ---- tiering stays inside the budget ---- */
  const list = Array.from({ length: 570 }, (_, i) => ['w' + i, 1]), p1 = M.pickReads(list, 322, 7); assert(p1.read.length <= 322 && p1.k1 === Math.floor((5 * 322 - 570) / 4) && !p1.over);
  const seen = new Set(); for (let m = 0; m < 5; m++) M.pickReads(list, 322, m).read.forEach(w => seen.add(w[0])); assert.strictEqual(seen.size, 570, 'every wallet is read at least every 5 minutes');
  assert.strictEqual(M.pickReads(list.slice(0, 100), 322, 0).read.length, 100);

  /* ---- shared weight limiter: never more than the cap in any rolling minute ---- */
  let T = Date.parse('2026-12-07T10:00:00Z'); const now = () => T, sleep = async ms => { T += ms; };
  const lim = M.makeLimiter(now, sleep); const stamps = [];
  for (let i = 0; i < 1000; i++) { await lim.take(2, 'poll'); stamps.push([T, 2]); }
  for (const [t0] of stamps) { const w = stamps.filter(([t]) => t > t0 - 60000 && t <= t0).reduce((a, x) => a + x[1], 0); assert(w <= M.CAP, 'rolling-minute weight ' + w); }
  const lim2 = M.makeLimiter(now, sleep), t1 = T; for (let i = 0; i < 300; i++) await lim2.take(2, 'scan'); assert(T - t1 >= 60000, 'the scan share (400/min) slows 600 weight to over a minute');

  /* ---- end to end: cascade burns 90% of a $9M cluster, rate falls, shadow fade long at the ask, exit at target ---- */
  const kv = new Map(), kget = async k => (kv.has(k) ? JSON.parse(JSON.stringify(kv.get(k))) : null), kset = async (k, v) => { kv.set(k, JSON.parse(JSON.stringify(v))); };
  T = Date.parse('2026-12-07T10:00:00Z');
  const W = { mark: 100, wallets: { A: [30000, 90.0], B: [30000, 90.2], C: [30000, 90.3] } }, calls = [], tracked = Object.keys(W.wallets).map(a => [a, 1e7]);
  const posOf = a => (W.wallets[a] ? { assetPositions: [{ position: { coin: 'BTC', szi: String(W.wallets[a][0]), entryPx: '100', liquidationPx: String(W.wallets[a][1]), leverage: { type: 'cross', value: 10 } } }] } : { assetPositions: [] });
  const fetchFn = async (url, o) => {
    if (url === M.HOSTS.board) return { ok: true, status: 200, body: (async function* () { yield Buffer.from(JSON.stringify({ leaderboardRows: [{ ethAddress: 'A', accountValue: '1' }] })); })() };
    const b = JSON.parse(o.body); calls.push(b.type); const ok = v => ({ ok: true, status: 200, json: async () => v });
    if (b.type === 'metaAndAssetCtxs') return ok([{ universe: [{ name: 'BTC' }] }, [{ markPx: String(W.mark), openInterest: '100000', funding: '0.00001' }]]);
    if (b.type === 'l2Book') return ok({ levels: [[{ px: String(W.mark - 0.1), sz: '10' }, { px: String(W.mark - 0.6), sz: '10' }], [{ px: String(W.mark + 0.1), sz: '10' }, { px: String(W.mark + 0.6), sz: '10' }]] });
    if (b.type === 'clearinghouseState') return ok(posOf(b.user));
    if (b.type === 'userFillsByTime') return ok([{ coin: 'BTC', liquidation: { method: 'market' } }]);
    if (b.type === 'candleSnapshot') return ok(Array.from({ length: 30 }, () => ({ h: '91', l: '90', c: '90.5' })));
    throw new Error('unexpected request ' + b.type);
  };
  await kset('liqhunt:state', { state: 'running', tracked, pos: {}, scanAt: T, recallDay: '2026-12-07', run: { startedAt: new Date(T - 3600000).toISOString(), specSha: M.SPEC_SHA, coins: ['BTC'] } });
  const specOk = () => 'x', hash = require('crypto').createHash('sha256').update('x').digest('hex');
  const script = [() => {}, () => { W.mark = 90.1; W.wallets = {}; }, () => {}, () => {}, () => { W.mark = 93.5; }, () => {}];
  let step = 0; const stepSleep = async ms => { T += ms; if (ms >= 59000) { step++; if (script[step]) script[step](); } };
  const S = await M.runPoller({ fetchFn, kget, kset, now, sleep: stepSleep, coins: ['BTC'], maxCycles: 6, specSha: hash, readSpec: specOk });
  assert.notStrictEqual(S.state, 'refused'); assert(!S.err, 'no cycle error: ' + S.err);
  const dayRow = kv.get('liqhunt:2026-12-07'); assert(dayRow, 'the day row was written'); const rows = dayRow.rows;
  const kinds = rows.map(r => r.type); assert(kinds.includes('skip') && kinds.includes('fade') && kinds.includes('exit'), 'skip, fade and exit rows: ' + kinds.join(','));
  const fade = rows.find(r => r.type === 'fade'), exit = rows.find(r => r.type === 'exit');
  assert.strictEqual(fade.side, 'long', 'fade goes against the long liquidations'); assert(fade.burn >= 0.8 && fade.burn < 1 && fade.cluster.usd === 9000000, 'burn 0.9 of a $9M cluster: ' + JSON.stringify(fade.cluster) + ' ' + fade.burn);
  assert(Math.abs(fade.entry - fade.entryAsk) < 1e-9 && fade.entryAsk > fade.entryBid, 'entry is the ask, never the mid');
  assert(Math.abs(fade.atr5 - 1) < 1e-9 && Math.abs(fade.stop - (fade.entry - 1)) < 1e-3 && Math.abs(fade.target - (fade.entry + 2)) < 1e-3, 'stop 1.0 x ATR, target 2R');
  assert.strictEqual(exit.id, fade.id); assert.strictEqual(exit.reason, 'target'); assert(exit.rGross > 1.9 && exit.rNet < exit.rGross && exit.feeUsdPer100 > 0.08, 'net is after the 0.045% fee each side');
  assert.strictEqual(fade.tier, 1); assert.strictEqual(S.val.inferred, 3); assert.strictEqual(S.val.confirmed, 3, 'each inferred event is confirmed from the wallet fills');
  const board = [...kv.keys()].filter(k => k.startsWith('liqboard:')); assert(board.length >= 1 && kv.get(board[0]).rows.length >= 6, 'minute board rows are logged');
  assert(kv.get('liqhunt:state').run.specSha === M.SPEC_SHA && kv.get('liqhunt:state').cycles >= 6);
  assert(calls.every(t => M.ALLOWED_TYPES.has(t)), 'only allowed request types');

  /* ---- pilot gate: day 14 with too few events stops the study ---- */
  const kv2 = new Map(), kget2 = async k => (kv2.has(k) ? JSON.parse(JSON.stringify(kv2.get(k))) : null), kset2 = async (k, v) => { kv2.set(k, JSON.parse(JSON.stringify(v))); };
  T = Date.parse('2026-12-21T10:00:00Z'); await kset2('liqhunt:state', { state: 'running', tracked, pos: {}, scanAt: T, recallDay: '', val: { inferred: 5, confirmed: 5, unconfirmed: 0 }, run: { startedAt: '2026-12-06T22:00:00Z', specSha: M.SPEC_SHA, coins: ['BTC'] } });
  W.mark = 100; W.wallets = { A: [30000, 90] }; const fetch2 = async (u, o) => { const b = JSON.parse(o.body); if (b.type === 'userFillsByTime') return { ok: true, status: 200, json: async () => [] }; return fetchFn(u, o); };
  const S2 = await M.runPoller({ fetchFn: fetch2, kget: kget2, kset: kset2, now, sleep, coins: ['BTC'], maxCycles: 3, specSha: hash, readSpec: specOk });
  assert.strictEqual(S2.state, 'stopped_pilot'); assert.strictEqual(kv2.get('liqhunt:run').pilot.pass, false); assert.strictEqual((await M.runPoller({ fetchFn, kget: kget2, kset: kset2, now, sleep, coins: ['BTC'], specSha: hash, readSpec: specOk })).state, 'stopped_pilot', 'a stopped study stays stopped after a restart');

  /* ---- refusals: wrong spec hash, off switch, fence ---- */
  const kv3 = new Map(), k3 = async k => kv3.get(k) || null, s3 = async (k, v) => { kv3.set(k, v); };
  assert.strictEqual((await M.runPoller({ fetchFn, kget: k3, kset: s3, now, sleep, readSpec: () => 'edited spec' })).state, 'refused'); assert.strictEqual(kv3.get('liqhunt:state').state, 'refused');
  process.env.LIQHUNT_OFF = '1'; assert.strictEqual((await M.runPoller({ fetchFn, kget: k3, kset: s3, now, sleep })).state, 'off'); delete process.env.LIQHUNT_OFF;
  assert.deepStrictEqual([...M.ALLOWED_TYPES].sort(), ['candleSnapshot', 'clearinghouseState', 'l2Book', 'metaAndAssetCtxs', 'userFillsByTime']);
  assert.deepStrictEqual(M.COINS, ['BTC', 'ETH', 'SOL', 'HYPE', 'ZEC', 'STRK', 'XRP', 'XMR']);

  /* ---- the frozen spec on disk still matches the recorded hash (LF-normalised) ---- */
  const spec = fs.readFileSync(path.join(__dirname, '..', 'docs', 'liquidation-hunter-forward-spec.md'), 'utf8').replace(/\r\n/g, '\n');
  assert.strictEqual(require('crypto').createHash('sha256').update(spec).digest('hex'), M.SPEC_SHA, 'the spec was edited after the freeze');

  /* ---- no order, signing or key code, no broker import ---- */
  const src = fs.readFileSync(path.join(__dirname, '..', 'studies', 'study_liqhunt_shadow.js'), 'utf8');
  assert(!/\/exchange|place_?order|privateKey|private_key|signature|(?<![\w.])sign\(|wallet_key|api[_-]?key|require\(['"]\.\.?\/(server|src\/(engine|csk_orders|cdr_orders|auto_live))/i.test(src.replace(/\/\*[\s\S]*?\*\//g, '')), 'no order, signing or key code, no broker import');
  console.log('liqhunt_shadow.test.js: all assertions passed');
})().catch(e => { console.error(e); process.exit(1); });
