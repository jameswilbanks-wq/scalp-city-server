/* spy_scalp_paper.js (forward PAPER book, simulated fills, NO order path): parity with spy_scalper.py, mock market, mock store. No network, no keys.
   Run: node test/spy_scalp_paper.test.js   (the differential test needs `python` on PATH; it is skipped with a loud message if not found)
   James 2026-12-03: "can we just push the spy scalper to live now. let's get some data going." -> "Both". */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), S = require('../src/spy_scalp_paper.js');
const ROOT = path.join(__dirname, '..'), tests = [], t = (n, f) => tests.push([n, f]);
const DAY = '2026-12-03', iso = ms => { const d = new Date(ms), p = n => String(n).padStart(2, '0'); const e = S.et(ms); return DAY + 'T' + p(Math.floor(e.min / 60)) + ':' + p(e.min % 60) + ':' + p(d.getUTCSeconds()) + '-05:00'; };

/** Feed a list of events to a fresh engine, in order. Event: {ms, k:'bar', minute, c,h,l,v} or {ms, k:'quote', sym, bid, ask, bs, as} (prices in cents). */
function feed(events) { const s = S.newState(); events.forEach(e => { if (e.k === 'bar') S.onBar(s, { endMs: e.ms, minute: e.minute, c: e.c, h: e.h, l: e.l, v: e.v }, DAY); else S.onQuote(s, e.ms, e.sym, e.bid, e.ask, e.bs, e.as); }); return s; }
function csv(events) {
  const rows = ['ts,kind,close,high,low,volume,contract,bid,ask,bid_size,ask_size'];
  events.forEach(e => rows.push(e.k === 'bar' ? iso(e.ms) + ',bar,' + e.c + ',' + e.h + ',' + e.l + ',' + e.v + ',,,,,' : iso(e.ms) + ',quote,,,,,' + e.sym + ',' + (e.bid / 100).toFixed(2) + ',' + (e.ask / 100).toFixed(2) + ',' + e.bs + ',' + e.as));
  return rows.join('\n') + '\n';
}
function pyReplay(events) {
  const f = path.join(os.tmpdir(), 'ssc_diff_' + process.pid + '.csv'); fs.writeFileSync(f, csv(events));
  const r = cp.spawnSync('python', [path.join(ROOT, 'spy_scalper.py'), f], { encoding: 'utf8' }); try { fs.unlinkSync(f); } catch (e) { /* ignore */ }
  if (r.error) return { missing: true };
  if (r.status !== 0) return { refused: (r.stderr || '').trim().split('\n').pop() };
  return JSON.parse(r.stdout);
}

// ---- the six scenarios of spy_scalper.py --self-test, replayed through the Node engine
function scenario(direction, move, reason) {
  const ev = [], sym = 'SPY261203' + (direction === 1 ? 'C' : 'P') + '00500000';
  for (let i = 0; i < 125; i++) {
    const minute = 571 + i, ms = S.etMs(DAY, minute), c = 500 + direction * (i < 14 ? 0.01 * i : 0.28); let hi = c + 0.01, lo = c - 0.01;
    if (i === 13) { hi = Math.max(c, 500.1); lo = Math.min(c, 499.9); }
    ev.push({ ms, k: 'bar', minute, c, h: hi, l: lo, v: 100 });
    if (i === 14) {
      const q = [[1, 99, 100], [2, 101 + move, 102 + move]]; if (reason !== 'time') q.push([3, 101 + move, 102 + move]);
      if (reason === 'time') q.push([242, 101 + move, 102 + move]);
      q.forEach(([sec, b, a]) => ev.push({ ms: ms + sec * 1000, k: 'quote', sym, bid: b, ask: a, bs: 1, as: 1 }));
    }
    if (reason === 'time' && i === 18) ev.push({ ms: ms + 2000, k: 'quote', sym, bid: 101, ask: 102, bs: 1, as: 1 });
  }
  return ev;
}
for (const direction of [1, -1]) for (const [reason, move] of [['target', 13], ['stop', -9], ['time', 0]]) {
  t('self-test scenario ' + (direction === 1 ? 'call ' : 'put ') + reason + ': one trade, net = move - 1 - 2 x 0.65', () => {
    const s = feed(scenario(direction, move, reason));
    assert.strictEqual(s.trades.length, 1, JSON.stringify(s.trades)); assert.strictEqual(s.trades[0].reason, reason);
    assert.strictEqual(s.trades[0].net, Number((move - 1 - 2 * S.FEE).toFixed(2))); assert.strictEqual(s.pos, null);
    assert.strictEqual(s.signals, 1); assert.strictEqual(s.fills, 1);
  });
}

// ---- rejection counting and expiry
t('a signal whose first usable quote comes after 5 s expires and is counted, never filled', () => {
  const ev = scenario(1, 13, 'target').filter(e => !(e.k === 'quote'));
  const sym = 'SPY261203C00500000', T = S.etMs(DAY, 585);
  ev.push({ ms: T + 6000, k: 'quote', sym, bid: 99, ask: 100, bs: 1, as: 1 }); ev.sort((a, b) => a.ms - b.ms);
  const s = feed(ev); assert.strictEqual(s.fills, 0); assert.strictEqual(s.signals, 1); assert.strictEqual(s.expired, 1);
});
t('a quote at exactly 5 s still fills (Python: expires only when t > bar + 5 s); wide spread is counted as a rejection', () => {
  const sym = 'SPY261203C00500000', T = S.etMs(DAY, 585), base = scenario(1, 13, 'target').filter(e => e.k === 'bar');
  const a = feed(base.concat([{ ms: T + 5000, k: 'quote', sym, bid: 99, ask: 100, bs: 1, as: 1 }]).sort((x, y) => x.ms - y.ms)); assert.strictEqual(a.fills, 1);
  const b = feed(base.concat([{ ms: T + 2000, k: 'quote', sym, bid: 99, ask: 103, bs: 1, as: 1 }, { ms: T + 7000, k: 'quote', sym, bid: 99, ask: 100, bs: 1, as: 1 }]).sort((x, y) => x.ms - y.ms));
  assert.strictEqual(b.fills, 0); assert.strictEqual(b.reject.spread, 1); assert.strictEqual(b.expired, 1);
});
t('size, price cap and zero bid are counted separately', () => {
  const sym = 'SPY261203C00500000', T = S.etMs(DAY, 585), base = scenario(1, 13, 'target').filter(e => e.k === 'bar');
  const s = feed(base.concat([{ ms: T + 1000, k: 'quote', sym, bid: 99, ask: 100, bs: 0, as: 1 }, { ms: T + 2000, k: 'quote', sym, bid: 148, ask: 149, bs: 1, as: 1 }, { ms: T + 3000, k: 'quote', sym, bid: 0, ask: 1, bs: 1, as: 1 }, { ms: T + 9000, k: 'quote', sym, bid: 0, ask: 1, bs: 1, as: 1 }]).sort((x, y) => x.ms - y.ms));
  assert.strictEqual(s.fills, 0); assert.deepStrictEqual([s.reject.size, s.reject.price_cap, s.reject.no_bid], [1, 1, 1]);
});

// ---- differential test: identical random sessions through spy_scalper.py and the Node engine
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; }
function randomSession(seed) {
  const r = rng(seed), ev = [], px = {}; let c = 500 + r() * 10, drift = 0;
  for (let i = 0; i < 126; i++) {
    const minute = 571 + i, ms = S.etMs(DAY, minute); if (i % 12 === 0) drift = (r() - 0.5) * 0.5;
    const o = c; c = Math.round((c + drift + (r() - 0.5) * 0.4) * 100) / 100; const h = Math.round((Math.max(o, c) + r() * 0.15) * 100) / 100, l = Math.round((Math.min(o, c) - r() * 0.15) * 100) / 100;
    ev.push({ ms, k: 'bar', minute, c, h, l, v: 100 + Math.floor(r() * 900) });
    const c0 = Math.floor(c + 0.5);
    [1, 2, 3, 5, 8, 20, 45].forEach(sec => { for (const side of ['C', 'P']) for (let k = c0 - 1; k <= c0 + 1; k++) {
      const sym = S.osym(DAY, side, k); if (px[sym] === undefined) px[sym] = 40 + Math.floor(r() * 80); px[sym] = Math.max(5, px[sym] + Math.floor((r() - 0.5) * 12));
      const sp = 1 + Math.floor(r() * 3); ev.push({ ms: ms + sec * 1000 + (sym.charCodeAt(9) % 2), k: 'quote', sym, bid: px[sym], ask: px[sym] + sp, bs: r() < 0.1 ? 0 : 1 + Math.floor(r() * 4), as: r() < 0.1 ? 0 : 1 + Math.floor(r() * 4) }); } });
  }
  ev.sort((a, b) => a.ms - b.ms); return ev;
}
t('differential: 60 random sessions give identical trades in spy_scalper.py and the Node engine', () => {
  let compared = 0, trades = 0, refused = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const ev = randomSession(seed), py = pyReplay(ev); if (py.missing) { console.log('   (python not found: differential test SKIPPED)'); return; }
    if (py.refused) { refused++; continue; }
    const s = feed(ev); assert.strictEqual(s.pos, null, 'seed ' + seed + ' left a position open');
    assert.strictEqual(s.signals, py.signals, 'seed ' + seed + ' signals'); assert.strictEqual(s.trades.length, py.trades.length, 'seed ' + seed + ' trade count');
    s.trades.forEach((tr, i) => { const p = py.trades[i]; ['contract', 'entry_cents', 'exit_cents', 'reason'].forEach(k => assert.strictEqual(tr[k], p[k], 'seed ' + seed + ' trade ' + i + ' ' + k)); assert.ok(Math.abs(tr.net - p.net) < 0.0051, 'seed ' + seed + ' net ' + tr.net + ' vs ' + p.net); assert.strictEqual(iso(Date.parse(tr.entry)), p.entry); assert.strictEqual(iso(Date.parse(tr.exit)), p.exit); });
    assert.ok(Math.abs(s.pnl - py.net) < 0.05, 'seed ' + seed + ' day net'); compared++; trades += py.trades.length;
  }
  console.log('   differential: ' + compared + ' sessions compared (' + refused + ' refused by python), ' + trades + ' trades matched');
  assert.ok(compared >= 40, 'too few sessions comparable: ' + compared); assert.ok(trades >= 20, 'the random sessions barely trade (' + trades + '): the test is too weak');
});

// ---- no order path
t('no order path: the module cannot place, cancel or change an order, and talks to no broker trading API', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/spy_scalp_paper.js'), 'utf8'), code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  ['/orders', 'paper-api', 'apTrade', 'POST', 'fetch(', 'require(', 'process.env', 'https://', 'supabase', 'APCA'].forEach(w => assert.ok(!code.includes(w), 'forbidden word in code: ' + w));
  assert.ok(src.includes('NO order function'));
});

// ---- the whole live loop with a mock market: create().tick() from a fresh kv
function kv() { const m = new Map(), n = { sets: 0 }; return { m, n, kget: async k => (m.has(k) ? JSON.parse(m.get(k)) : null), kset: async (k, v) => { n.sets++; m.set(k, JSON.stringify(v)); } }; }
function world(opts) {
  const W = { now: 0, calls: [], opts: opts || {} }, T = S.etMs(DAY, 585);
  const bars = []; for (let i = 0; i < 125; i++) { const c = 500 + (i < 14 ? 0.01 * i : 0.28), minute = 571 + i; let h = c + 0.01, l = c - 0.01; if (i === 13) { h = Math.max(c, 500.1); l = Math.min(c, 499.9); } bars.push({ end: S.etMs(DAY, minute), t: new Date(S.etMs(DAY, minute) - 60000).toISOString(), o: c, h, l, c, v: 100 }); }
  W.T = T; W.ap = async (p, qs) => {
    W.calls.push(p); if (W.opts.fail && W.opts.fail(p)) throw new Error('boom');
    if (p === '/v2/stocks/bars') { const end = Date.parse(qs.end); return { bars: { SPY: bars.filter(b => b.end <= end && !(W.opts.dropMinute && S.et(b.end).min === W.opts.dropMinute)).map(b => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v })) } }; }
    if (p === '/v1beta1/options/quotes/latest') { const sym = qs.symbols, late = W.now >= T + 2000, q = W.opts.stale ? { bp: 0.99, ap: 1.0, bs: 1, as: 1, t: new Date(W.now - 60000).toISOString() } : (late ? { bp: 1.14, ap: 1.15, bs: 1, as: 1 } : { bp: 0.99, ap: 1.0, bs: 1, as: 1 }); if (!q.t) q.t = new Date(W.now - 1000).toISOString(); return { quotes: { [sym]: q } }; }
    throw new Error('unexpected path ' + p);
  };
  return W;
}
const mk = (W, store) => S.create({ ap: W.ap, kget: store.kget, kset: store.kset, now: () => W.now, slog: () => {} });
t('live loop: signal at 09:45, filled at 101c, target trigger, exit at bid-1c, net 10.70, saved with its own quote path', async () => {
  const W = world(), store = kv(), g = mk(W, store);
  for (const ms of [W.T + 1200, W.T + 2500, W.T + 4000, W.T + 5500, W.T + 7000]) { W.now = ms; await g.tick(); }
  W.now = S.etMs(DAY, 701) + 1000; await g.tick();
  const rec = JSON.parse(store.m.get('ssc:' + DAY)); assert.strictEqual(rec.eng.trades.length, 1, JSON.stringify(rec.eng)); const tr = rec.eng.trades[0];
  assert.deepStrictEqual([tr.entry_cents, tr.exit_cents, tr.reason, tr.net], [101, 113, 'target', 10.7]); assert.ok(tr.path.length >= 2); assert.strictEqual(rec.final, true); assert.strictEqual(rec.halt, '');
  assert.strictEqual(rec.variant.bars, 'alpaca iex 1-min'); assert.strictEqual(g.err(), '');
});
t('live loop: a missing bar minute halts new signals for the day and is recorded, never invented', async () => {
  const W = world({ dropMinute: 580 }), store = kv(), g = mk(W, store);
  for (const ms of [W.T + 1200, W.T + 2500, W.T + 40000]) { W.now = ms; await g.tick(); }
  const rec = JSON.parse(store.m.get('ssc:' + DAY) || 'null'); assert.ok(rec && /missing bar minute 580/.test(rec.halt) && rec.gaps.includes(580), JSON.stringify(rec && rec.halt)); assert.strictEqual(rec.eng.signals, 0);
});
t('live loop: a stale vendor quote is dropped and counted, not used for a fill', async () => {
  const W = world({ stale: true }), store = kv(), g = mk(W, store);
  for (const ms of [W.T + 1200, W.T + 2500]) { W.now = ms; await g.tick(); }
  W.now = S.etMs(DAY, 701) + 1000; await g.tick(); const rec = JSON.parse(store.m.get('ssc:' + DAY)); assert.strictEqual(rec.eng.fills, 0); assert.ok(rec.counts.drops.stale >= 1);
});
t('live loop: a restart in the middle of a position keeps it (state is reloaded from the store)', async () => {
  const W = world(), store = kv(); let g = mk(W, store);
  for (const ms of [W.T + 1200, W.T + 2500]) { W.now = ms; await g.tick(); }
  const mid = JSON.parse(store.m.get('ssc:' + DAY)); assert.ok(mid.eng.pos || mid.eng.exitOrder, 'expected an open position or a pending exit in the saved state');
  g = mk(W, store); for (const ms of [W.T + 6500, W.T + 8000]) { W.now = ms; await g.tick(); }
  W.now = S.etMs(DAY, 701) + 1000; await g.tick(); const rec = JSON.parse(store.m.get('ssc:' + DAY)); assert.strictEqual(rec.eng.trades.length, 1); assert.strictEqual(rec.eng.pos, null);
});
t('nothing happens on weekends or outside 09:30-11:41 ET (no data call, no write)', async () => {
  const W = world(), store = kv(), g = mk(W, store); W.now = S.etMs('2026-12-05', 585) + 1000; await g.tick(); W.now = S.etMs(DAY, 730) + 1000; await g.tick(); W.now = S.etMs(DAY, 560); await g.tick();
  assert.strictEqual(W.calls.length, 0); assert.strictEqual(store.n.sets, 0);
});

(async () => { let fails = 0; for (const [n, f] of tests) { try { await f(); console.log('ok -', n); } catch (e) { fails++; console.log('FAIL -', n, '\n   ', e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n    ') : e); } } console.log(fails ? 'FAILED ' + fails : 'all passed (' + tests.length + ')'); process.exit(fails ? 1 : 0); })();
