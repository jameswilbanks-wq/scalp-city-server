/* gfb_shadow.js (forward SHADOW log for the GFB butterfly, LOGGING ONLY): mock market, mock store, mock clock. No network, no keys, no orders. Run: node test/gfb_shadow.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), S = require('../src/gfb_shadow.js'), Study = require('../studies/study_gfb.js');
const tests = [], t = (n, f) => tests.push([n, f]);
const near = (a, b, e) => assert.ok(Math.abs(a - b) <= (e || 1e-9), a + ' vs ' + b);
function rngf(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; }
const norm = r => { const u1 = Math.max(1e-12, r()), u2 = r(); return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2); };
const pdf = x => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI), cdf = x => { const z = Math.abs(x) / Math.SQRT2, tt = 1 / (1 + 0.3275911 * z), e = 1 - (((((1.061405429 * tt - 1.453152027) * tt) + 1.421413741) * tt - 0.284496736) * tt + 0.254829592) * tt * Math.exp(-z * z); return 0.5 * (1 + (x < 0 ? -e : e)); };
const bach = (ty, u, k, s) => { const d = (u - k) / s; return ty === 'C' ? (u - k) * cdf(d) + s * pdf(d) : (k - u) * cdf(-d) + s * pdf(d); };
/** A fake trading day. u(m) = underlying at the START of minute m. Options are priced with a Bachelier model at the latest completed minute; half-spread h around the price. */
function world(o) {
  o = Object.assign({ day: '2026-03-04', open: 100.4, spot: 100.2, move: 0, sd: 0.9, h: 0.01, qAge: 5, junk810: false, noBars: false, noOpt: false }, o);
  const W = { o, calls: [], cur: null };
  const u = m => (m < 810 ? o.open + (o.spot - o.open) * Math.min(1, Math.max(0, (m - 570) / 239)) : o.spot + o.move * Math.min(1, (m - 810) / 150));
  W.u = u;
  W.ap = async (p, qs) => {
    W.calls.push(p);
    if (W.fail && W.fail(p)) throw new Error('boom');
    if (p === '/v2/stocks/bars' && qs.timeframe === '1Day') return { bars: { [qs.symbols]: [{ c: o.spot + o.move }] } };
    if (p === '/v2/stocks/bars') {
      if (o.noBars) return { bars: {} };
      const a = Date.parse(qs.start), b = Date.parse(qs.end), out = [];
      for (let m = 570; m < 960; m++) { const ms = S.etMs(o.day, m); if (ms >= a && (ms < b || (o.junk810 && m === 810))) out.push({ t: new Date(ms).toISOString(), o: u(m), c: o.junk810 && m === 810 ? 999 : (u(m + 1) === u(m) ? u(m) : u(m + 1)) }); }
      return { bars: { [qs.symbols]: out } };
    }
    if (p === '/v1beta1/options/snapshots') {
      if (o.noOpt) return { snapshots: {} };
      const out = {}; const m = W.cur - 1;
      qs.symbols.split(',').forEach(s => { const mm = /^([A-Z]+)(\d{6})([CP])(\d{8})$/.exec(s), k = +mm[4] / 1000, rem = Math.max(0.0001, (960 - m)) / 150, pr = Math.max(0.01, bach(mm[3], u(m), k, o.sd * Math.sqrt(rem))), ov = (o.over || {})[s];
        out[s] = { latestQuote: Object.assign({ bp: Math.max(0, +(pr - o.h).toFixed(2)), ap: +(pr + o.h).toFixed(2), t: new Date(W.now - o.qAge * 1000).toISOString() }, ov || {}) }; });
      return { snapshots: out };
    }
    throw new Error('unexpected path ' + p);
  };
  W.at = (min, sec) => { W.cur = min; W.now = S.etMs(o.day, min) + (sec || 0) * 1000; return W.now; };
  return W;
}
function kv() { const m = new Map(), n = { sets: 0 }; return { m, n, kget: async k => (m.has(k) ? JSON.parse(m.get(k)) : null), kset: async (k, v) => { n.sets++; m.set(k, JSON.stringify(v)); } }; }
function mk(W, store) { return S.create({ ap: W.ap, kget: store.kget, kset: store.kset, now: () => W.now, slog: () => {} }); }
async function day(W, store, g, times) { g = g || mk(W, store); for (const [mn, sc] of (times || [[810, 20], [811, 20], [945, 20], [946, 20], [961, 20], [976, 20]])) { W.at(mn, sc); await g.tick(); } return g; }
const rec = (store, d) => JSON.parse(store.m.get('gfb:' + (d || '2026-03-04')));

t('wing rule equals the Stage 0 study rule for SPY and QQQ at many prices', () => {
  for (let sp = 300; sp <= 800; sp += 7) for (const sym of ['SPY', 'QQQ']) for (const w of [1, 2, 3]) assert.strictEqual(S.wingFor(sym, w, sp), Study.wingFor(sym, w, sp), sym + ' ' + w + ' ' + sp);
});
t('center = nearest integer strike, a tie goes to the lower', () => { assert.strictEqual(S.centerOf(740.4), 740); assert.strictEqual(S.centerOf(740.5), 740); assert.strictEqual(S.centerOf(740.6), 741); assert.strictEqual(S.centerOf(99.5), 99); });
t('OCC symbols match the Alpaca format', () => { assert.strictEqual(S.osym('SPY', '2026-12-03', 'C', 740), 'SPY261203C00740000'); assert.deepStrictEqual(S.legSyms('QQQ', '2026-12-03', 666, 2), { sc: 'QQQ261203C00666000', sp: 'QQQ261203P00666000', lc: 'QQQ261203C00668000', lp: 'QQQ261203P00664000' }); });
t('observed fills: entry sells the body at the bid and buys the wings at the ask; exit buys the body at the ask and sells the wings at the bid; H has no exit cost', () => {
  const now = Date.parse('2026-03-04T18:30:20Z'), tt = new Date(now - 5000).toISOString(), sy = S.legSyms('SPY', '2026-03-04', 100, 2);
  const snaps = { [sy.sc]: { latestQuote: { bp: 1.00, ap: 1.04, t: tt } }, [sy.sp]: { latestQuote: { bp: 1.10, ap: 1.14, t: tt } }, [sy.lc]: { latestQuote: { bp: 0.18, ap: 0.22, t: tt } }, [sy.lp]: { latestQuote: { bp: 0.28, ap: 0.32, t: tt } } };
  const e = S.entryFly(sy, snaps, 2, now); assert.ok(e.ok); near(e.credit, 1.00 + 1.10 - 0.22 - 0.32); near(e.creditMid, 1.02 + 1.12 - 0.20 - 0.30);
  const x = S.exitFly(sy, snaps, 2, e.credit, now); assert.ok(x.ok); near(x.cost, 1.04 + 1.14 - 0.18 - 0.28); near(x.net, (e.credit - x.cost) * 100, 0.01);
  near(S.settleH(1.56, 100, 2, 100), 156); near(S.settleH(1.56, 100, 2, 101), 56); near(S.settleH(1.56, 100, 2, 99.4), 96); near(S.settleH(1.56, 100, 2, 103), -44); near(S.settleH(1.56, 100, 2, 90), -44);
});
t('quote checks: missing strike, stale, no time, crossed, zero ask, zero body bid at entry; wing bid 0 is fine at exit; credit out of range', () => {
  const now = Date.parse('2026-03-04T18:30:20Z'), ok = new Date(now - 5000).toISOString(), old = new Date(now - 301000).toISOString(), sy = S.legSyms('SPY', '2026-03-04', 100, 2);
  const base = () => ({ [sy.sc]: { latestQuote: { bp: 1.0, ap: 1.04, t: ok } }, [sy.sp]: { latestQuote: { bp: 1.0, ap: 1.04, t: ok } }, [sy.lc]: { latestQuote: { bp: 0.18, ap: 0.22, t: ok } }, [sy.lp]: { latestQuote: { bp: 0.18, ap: 0.22, t: ok } } });
  let s = base(); delete s[sy.lp]; assert.strictEqual(S.entryFly(sy, s, 2, now).skip, 'no strike');
  s = base(); s[sy.lc].latestQuote.t = old; assert.strictEqual(S.entryFly(sy, s, 2, now).skip, 'stale quote');
  s = base(); delete s[sy.lc].latestQuote.t; assert.strictEqual(S.entryFly(sy, s, 2, now).skip, 'stale quote');
  s = base(); s[sy.lc].latestQuote = { bp: 0.3, ap: 0.2, t: ok }; assert.strictEqual(S.entryFly(sy, s, 2, now).skip, 'bad quote');
  s = base(); s[sy.lc].latestQuote = { bp: 0, ap: 0, t: ok }; assert.strictEqual(S.entryFly(sy, s, 2, now).skip, 'bad quote');
  s = base(); s[sy.sc].latestQuote.bp = 0; assert.strictEqual(S.entryFly(sy, s, 2, now).skip, 'bad quote');
  s = base(); s[sy.lc].latestQuote = { bp: 0, ap: 0.01, t: ok }; assert.ok(S.exitFly(sy, s, 2, 1.0, now).ok, 'a wing bid of 0 is a valid sale price at exit');
  s = base(); s[sy.lc].latestQuote = { bp: 0.18, ap: 0.22, t: ok }; s[sy.sc].latestQuote = { bp: 2.5, ap: 2.6, t: ok }; assert.strictEqual(S.entryFly(sy, s, 2, now).skip, 'credit out of range');
  s = base(); s[sy.sc].latestQuote = { bp: 0.1, ap: 0.12, t: ok }; s[sy.sp].latestQuote = { bp: 0.1, ap: 0.12, t: ok }; assert.strictEqual(S.entryFly(sy, s, 2, now).skip, 'credit out of range', 'a credit of 0 or less is not a trade');
});
t('exit value is clamped to [0, W] and the clamp is flagged', () => {
  const now = Date.parse('2026-03-04T20:45:20Z'), tt = new Date(now - 5000).toISOString(), sy = S.legSyms('SPY', '2026-03-04', 100, 2);
  const s = { [sy.sc]: { latestQuote: { bp: 5, ap: 5.1, t: tt } }, [sy.sp]: { latestQuote: { bp: 5, ap: 5.1, t: tt } }, [sy.lc]: { latestQuote: { bp: 0.1, ap: 0.2, t: tt } }, [sy.lp]: { latestQuote: { bp: 0.1, ap: 0.2, t: tt } } };
  const x = S.exitFly(sy, s, 2, 1.5, now); assert.ok(x.ok && x.clamped); assert.strictEqual(x.cost, 2);
});
t('spot uses only bars that started 13:25-13:29; a junk bar starting at 13:30 is never used; the 09:30 bar gives the open', async () => {
  const W = world({ junk810: true }), st = kv(), g = await day(W, st, null, [[810, 20]]); const r = rec(st), c = r.cells.find(x => x.sym === 'SPY' && x.w === 2);
  assert.ok(c && c.spot < 200, 'junk 999 must not be the spot, got ' + (c && c.spot)); near(c.spot, W.u(810), 0.2); assert.ok(c.open > 100 && c.open < 101);
});
t('a full day: 4 cells, observed-side fills, E at 15:45, H settled, daily close check, one kv key; repeated ticks add nothing', async () => {
  const W = world({}), st = kv(), g = await day(W, st); const r = rec(st);
  assert.strictEqual(r.cells.length, 4); assert.deepStrictEqual(r.cells.map(c => c.sym + c.w), ['SPYw2'.replace('w', ''), 'SPY3', 'QQQ2', 'QQQ3'].map((x, i) => ['SPY2', 'SPY3', 'QQQ2', 'QQQ3'][i]));
  r.cells.forEach(c => { assert.strictEqual(c.status, 'open', JSON.stringify(c).slice(0, 200)); assert.ok(c.credit > 0 && c.credit < c.W); assert.ok(c.exit && c.exit.net !== undefined); assert.ok(c.settle && c.settle.H !== undefined); near(c.settle.H, (c.credit - Math.min(Math.abs(c.settle.u - c.C), c.W)) * 100, 0.011);
    near(c.credit, c.legs.sc.bp + c.legs.sp.bp - c.legs.lc.ap - c.legs.lp.ap, 1e-4); near(c.exit.cost, Math.min(c.W, Math.max(0, c.exit.legs.sc.ap + c.exit.legs.sp.ap - c.exit.legs.lc.bp - c.exit.legs.lp.bp)), 1e-4); assert.ok(c.regime === 'range' || c.regime === 'trend'); });
  assert.ok(r.dailyClose && r.dailyClose.SPY.feed === 'sip'); assert.strictEqual(r.cells.find(x => x.sym === 'SPY' && x.w === 3).W, 3); assert.strictEqual(r.cells.find(x => x.sym === 'QQQ' && x.w === 3).W, S.wingFor('QQQ', 3, 100.2));
  const sets = st.n.sets; await day(W, st, g); await day(W, st, mk(W, st)); assert.strictEqual(rec(st).cells.length, 4); assert.strictEqual(st.n.sets, sets, 'finished day writes nothing more');
});
t('after a restart in the middle of the day the saved entry is reused (no second entry) and the exit and settlement still happen', async () => {
  const W = world({}), st = kv(); await day(W, st, null, [[810, 20], [811, 20]]); const entered = rec(st); assert.strictEqual(entered.cells.length, 4);
  const g2 = mk(W, st); await day(W, st, g2, [[812, 5], [945, 20], [961, 20], [976, 20]]); const r = rec(st); assert.strictEqual(r.cells.length, 4); assert.deepStrictEqual(r.cells.map(c => c.credit), entered.cells.map(c => c.credit)); r.cells.forEach(c => { assert.ok(c.exit.net !== undefined && c.settle.H !== undefined); });
});
t('skips are recorded with the reason and never hidden: stale quote, no 0DTE quotes, bad quote; no bars at all leaves no record', async () => {
  let W = world({ qAge: 400 }), st = kv(); await day(W, st, null, [[810, 20]]); let r = rec(st); assert.ok(r.cells.length === 4 && r.cells.every(c => c.status === 'skip' && c.skip === 'stale quote'), JSON.stringify(r.cells.map(c => c.skip)));
  W = world({ noOpt: true }); st = kv(); await day(W, st, null, [[810, 20], [815, 20]]); r = rec(st); assert.ok(r.cells.length === 4 && r.cells.every(c => c.skip === 'no 0dte quotes'), JSON.stringify(r.cells.map(c => c.skip)));
  W = world({ noBars: true }); st = kv(); await day(W, st, null, [[810, 20], [815, 20], [945, 20], [961, 20]]); assert.strictEqual(st.m.size, 0); assert.strictEqual(st.n.sets, 0);
  W = world({}); st = kv(); const sy = S.legSyms('SPY', '2026-03-04', 100, 2); W.o.over = { [sy.lc]: { bp: 0.5, ap: 0.2 } }; await day(W, st, null, [[810, 20]]); r = rec(st); assert.strictEqual(r.cells.find(c => c.sym === 'SPY' && c.w === 2).skip, 'bad quote'); assert.strictEqual(r.cells.find(c => c.sym === 'SPY' && c.w === 3).status, 'open', 'other cells are not affected');
});
t('a data error is retried inside the window and does not throw; after the window it is logged as a skip', async () => {
  const W = world({}), st = kv(); let fail = true; W.fail = p => fail && p === '/v1beta1/options/snapshots'; const g = mk(W, st);
  W.at(810, 20); await g.tick(); assert.ok(/gfb quotes/.test(g.err())); assert.strictEqual(st.n.sets, 0); fail = false; W.at(811, 20); await g.tick(); assert.strictEqual(g.err(), ''); assert.strictEqual(rec(st).cells.length, 4);
  const W2 = world({}), st2 = kv(); W2.fail = p => p === '/v1beta1/options/snapshots'; const g2 = mk(W2, st2); W2.at(815, 20); await g2.tick(); assert.ok(rec(st2).cells.every(c => c.skip === 'quote error'));
});
t('nothing is called outside the three windows and on weekends', async () => {
  let W = world({}), st = kv(); for (const [m, s] of [[600, 0], [809, 59], [816, 0], [900, 0], [944, 59], [951, 0], [960, 30]]) { W.at(m, s); await mk(W, st).tick(); } assert.strictEqual(W.calls.length, 0); assert.strictEqual(st.n.sets, 0);
  W = world({ day: '2026-03-07' }); st = kv(); await day(W, st); assert.strictEqual(W.calls.length, 0);
});
t('a missed exit (no fresh quotes at 15:45-15:50) is logged as missed, not guessed; H is still settled', async () => {
  const W = world({}), st = kv(); const g = mk(W, st); W.at(810, 20); await g.tick(); W.o.qAge = 600; for (const [m, s] of [[945, 20], [947, 20], [950, 20], [961, 20]]) { W.at(m, s); await g.tick(); }
  const r = rec(st); r.cells.forEach(c => { assert.ok(c.exit && c.exit.missed, JSON.stringify(c.exit)); assert.strictEqual(c.exit.reason, 'stale quote'); assert.ok(c.settle && c.settle.H !== undefined); });
});
t('works on a daylight-saving day (July): entry at 13:30 EDT, bars filtered by Eastern minute', async () => {
  const W = world({ day: '2026-07-08' }), st = kv(); await day(W, st); const r = JSON.parse(st.m.get('gfb:2026-07-08')); assert.strictEqual(r.cells.length, 4); assert.ok(r.cells.every(c => c.status === 'open' && c.settle && c.exit), JSON.stringify(r.cells.map(c => c.skip)));
});
t('LOGGING ONLY: the module has no order path (source has no order endpoint, no POST, no trading host) and does not touch server state', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src/gfb_shadow.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/\/orders|paper-api|api\.alpaca|method\s*:|'POST'|"POST"|place|cancel|buy_to_open|sell_to_open|require\(/i.test(src), 'order-like text found in code');
  assert.ok(/ap\(|D\.ap/.test(src));
});
t('server.js wiring: required once, own timer, kill switch GFB_SHADOW=0, heartbeat error field, and gfb_shadow.js is handed no order function', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.ok(/require\('\.\/src\/gfb_shadow\.js'\)\.create\(\{ ap, kget, kset, now: \(\) => Date\.now\(\), slog,/.test(src), 'create call lists only data reader, store, clock, logger, feed');
  assert.ok(/process\.env\.GFB_SHADOW !== '0'/.test(src)); assert.ok(/setInterval\(\(\) => \{ GFBS\.tick\(\); \}, 30000\)/.test(src)); assert.ok(/gfb: \(typeof GFBS/.test(src));
  assert.strictEqual((src.match(/gfb_shadow/g) || []).length, 2, 'only the comment and the one require mention the module');
});
t('feed is recorded on every cell, indicative by default, opra only when asked', async () => {
  let W = world({}), st = kv(); await day(W, st, null, [[810, 20]]); assert.ok(rec(st).cells.every(c => c.feed === 'indicative'));
  W = world({}); st = kv(); const seen = []; const g = S.create({ ap: async (p, q) => { if (q.feed) seen.push(q.feed); return W.ap(p, q); }, kget: st.kget, kset: st.kset, now: () => W.now, feed: 'opra' }); await day(W, st, g, [[810, 20]]); assert.ok(rec(st).cells.every(c => c.feed === 'opra')); assert.ok(seen.includes('opra') && !seen.includes('indicative') || seen.filter(x => x === 'opra').length > 0);
});
t('tester check (planted edge): options priced for a big move while the underlying pins the center give a clearly positive average on H and E', async () => {
  let h = [], e = []; for (let i = 0; i < 30; i++) { const W = world({ move: 0, spot: 100.0 + (i % 5) * 0.1, open: 100, sd: 0.9 }), st = kv(); await day(W, st); rec(st).cells.filter(c => c.sym === 'SPY' && c.w === 3 && c.status === 'open').forEach(c => { h.push(c.settle.H); if (c.exit && c.exit.net !== undefined) e.push(c.exit.net); }); }
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length; assert.ok(h.length > 25); assert.ok(avg(h) > 20, 'H ' + avg(h)); assert.ok(avg(e) > 5, 'E ' + avg(e));
});
t('tester check (planted loss): the same options with a far-moving underlying give a clearly negative average', async () => {
  const r = rngf(7); let h = []; for (let i = 0; i < 30; i++) { const W = world({ move: (r() < 0.5 ? -1 : 1) * 6, spot: 100.0 + (i % 5) * 0.1, open: 100, sd: 0.9 }), st = kv(); await day(W, st); rec(st).cells.filter(c => c.sym === 'SPY' && c.w === 3 && c.status === 'open').forEach(c => h.push(c.settle.H)); }
  assert.ok(h.reduce((x, y) => x + y, 0) / h.length < -10);
});
(async () => { let ok = 0; for (const [n, f] of tests) { try { await f(); ok++; console.log('ok - ' + n); } catch (e) { console.log('FAIL - ' + n + '\n  ' + ((e && e.stack) || e)); process.exitCode = 1; } } console.log(ok + '/' + tests.length + ' passed'); })();
