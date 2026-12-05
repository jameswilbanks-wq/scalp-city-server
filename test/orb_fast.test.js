/* ORB15 fast loop and fast price log (James 2026-12-05: "yes, build 1 and 4 for ORB15").
   TIMING ONLY. Proves, on the real source text cut out of server.js and src/orb_fastlog.js and run with mocks (server.js is never loaded, nothing is sent anywhere):
   - manageOrb on the 20 s tick behaves as before (saves the journal every call, trade says via 'tick');
   - manageOrb(true), the fast path, runs the same exits but saves only when a trade closed or break-even moved, and tags the trade via 'fast';
   - fastOrb runs only when it should (guards), refreshes bars only when a new completed minute should exist and not more than once per 4 s, rests 60 s after a 429, always frees the lock;
   - the price log keeps changes plus a heartbeat, stores the quote's own timestamp, marks the exit, and can never throw into trading.
   Run: node test/orb_fast.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), LOGSRC = fs.readFileSync(path.join(__dirname, '..', 'src', 'orb_fastlog.js'), 'utf8'), tests = [], t = (n, f) => tests.push([n, f]);
function cut(src, name) { let i = src.indexOf('async function ' + name + '('); if (i < 0) i = src.indexOf('function ' + name + '('); assert.ok(i >= 0, name); let d = 0; for (let k = src.indexOf('{', i); k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}') { d--; if (d === 0) return src.slice(i, k + 1); } } throw new Error('unbalanced ' + name); }
const line = s => { const i = SRV.indexOf(s); assert.ok(i >= 0, s); return SRV.slice(i, SRV.indexOf('\n', i)).replace(/\r$/, ''); };
const MO = cut(SRV, 'manageOrb'), FO = cut(SRV, 'fastOrb'), CONSTS = line('const ORB_FAST_MS');
const T0 = Date.UTC(2026, 11, 7, 15, 0, 0);

/* ---- manageOrb with mocks ---- */
function mo(o) {
  o = o || {};
  const pos = Object.assign({ book: 'orb', sym: 'SPY', dir: 1, type: 'call', strike: 600, exp: '2026-12-07', inst: 'i1', t0: T0, sigT: T0 - 60000, entryAsk: 2.0, entryBid: 1.95, entryU: 600, stopU: 599, tgtU: 601.25, riskU: 1, orbV: '15', peak: 1.95, qty: 5, be: 0.5 }, o.pos || {});
  const P = { rec: { day: '2026-12-07', orbk: { open: [pos], trades: [], pnl: 0, done: {} } }, info: { SPY: { bar: { c: 600 } } }, bars: { SPY: o.bars || [{ t: T0, h: 600.2, l: 599.8, c: 600 }] } };
  const cnt = { save: 0, note: [], exit: [], olnote: 0 }, ORBF = { lastErr: '', errAt: 0 };
  const rh = async () => { if (o.throw) throw new Error(o.throw); return { results: [{ quote: { instrument_id: 'i1', bid_price: o.bid === undefined ? 2.1 : o.bid, ask_price: 2.2, bid_size: 10, updated_at: o.qIso || new Date().toISOString() } }] }; };
  const f = new Function('P', 'rh', 'exitReason', 'OL', 'OFL', 'ORBF', 'iso', 'saveRec', MO + '\nreturn manageOrb;')(P, rh, () => (o.exit === undefined ? '' : o.exit), { note() { cnt.olnote++; } }, o.noOfl ? null : { note: (...a) => cnt.note.push(a), exit: (...a) => cnt.exit.push(a) }, ORBF, ms => new Date(ms).toISOString(), () => { cnt.save++; });
  return { P, cnt, ORBF, run: f };
}
t('tick mode (no argument) is unchanged: it saves the journal on every call, even when nothing changed, and a close says via tick', async () => {
  const a = mo(); await a.run(); await a.run(); assert.strictEqual(a.cnt.save, 2); assert.strictEqual(a.P.rec.orbk.open.length, 1); assert.strictEqual(a.P.rec.orbk.open[0].live.bid, 2.1);
  const b = mo({ exit: 'premium stop', bid: 1.0 }); await b.run(); const tr = b.P.rec.orbk.trades[0]; assert.ok(tr); assert.strictEqual(tr.via, 'tick'); assert.strictEqual(tr.pnl, -500); assert.strictEqual(b.cnt.save, 1); assert.strictEqual(b.P.rec.orbk.open.length, 0);
});
t('fast mode: no close and no break-even move means NO journal save, but the live price is updated in memory; the price log is still fed', async () => {
  const a = mo(); await a.run(true); assert.strictEqual(a.cnt.save, 0); assert.strictEqual(a.P.rec.orbk.open[0].live.bid, 2.1); assert.strictEqual(a.cnt.note.length, 1); assert.strictEqual(a.cnt.olnote, 1);
  assert.strictEqual(a.cnt.note[0][0], '2026-12-07'); assert.strictEqual(a.cnt.note[0][2], 2.1); assert.strictEqual(a.cnt.note[0][3], 2.2); assert.ok(/^\d{4}-\d\d-\d\dT/.test(a.cnt.note[0][4]), 'raw quote timestamp is passed to the log');
});
t('fast mode: a close saves once, tags the trade via fast, books the same pnl as the tick would, and writes the exit marker', async () => {
  const a = mo({ exit: 'premium stop', bid: 1.0 }); await a.run(true); const tr = a.P.rec.orbk.trades[0]; assert.ok(tr); assert.strictEqual(tr.via, 'fast'); assert.strictEqual(tr.pnl, -500); assert.strictEqual(tr.qty, 5); assert.strictEqual(a.P.rec.orbk.pnl, -500); assert.strictEqual(a.cnt.save, 1);
  assert.strictEqual(a.cnt.exit.length, 1); assert.strictEqual(a.cnt.exit[0][3], 'premium stop'); assert.strictEqual(a.cnt.exit[0][4], 'fast');
});
t('fast mode: a break-even move (stock reached +0.5R on a completed bar) is saved; the stop moves to entry exactly as on the tick', async () => {
  const bars = [{ t: T0, h: 600.6, l: 599.9, c: 600.5 }]; const a = mo({ bars }); await a.run(true); const p = a.P.rec.orbk.open[0]; assert.strictEqual(p.beT, T0); assert.strictEqual(p.stopU, 600); assert.strictEqual(a.cnt.save, 1);
  const b = mo({ bars }); await b.run(); assert.strictEqual(b.P.rec.orbk.open[0].stopU, 600, 'tick mode moves it the same way'); assert.strictEqual(b.cnt.save, 1);
});
t('a logger that is missing or throws never touches the trade; an error inside manageOrb is kept in ORBF.lastErr and never thrown; a stale quote is still ignored', async () => {
  const a = mo({ noOfl: true, exit: 'target', bid: 2.5 }); await a.run(true); assert.strictEqual(a.P.rec.orbk.trades.length, 1);
  const b = mo({ throw: 'alpaca 429 too many requests' }); await b.run(true); assert.ok(/429/.test(b.ORBF.lastErr)); assert.ok(b.ORBF.errAt > 0); assert.strictEqual(b.P.rec.orbk.open.length, 1);
  const c = mo({ exit: 'premium stop', bid: 1.0, qIso: new Date(Date.now() - 600000).toISOString() }); await c.run(true); assert.strictEqual(c.P.rec.orbk.open.length, 1, 'stale quote: no automatic exit, as before');
});

/* ---- fastOrb with mocks ---- */
function fo(o) {
  o = o || {};
  const now0 = Date.UTC(2026, 11, 7, 15, 0, 30), calls = { pBars: [], manage: [], latest: 0 };
  const P = Object.assign({ busy: false, busySince: 0, stage: '', ctl: { running: true }, lastTick: now0 - 5000, rec: { day: '2026-12-07', orbk: { open: [{ sym: 'SPY' }, { sym: 'SPY' }, { sym: 'QQQ' }], trades: [] } }, bars: { SPY: [{ t: now0 - 120000 }], QQQ: [{ t: Math.floor(now0 / 60000) * 60000 - 60000 }] }, info: {} }, o.P || {});
  if (o.noOpen) P.rec.orbk.open = [];
  const S = { connected: o.disconnected ? false : true };
  const fresh = Array.from({ length: 61 }, (_, i) => ({ t: i }));
  const pBars = async (s, ext) => { calls.pBars.push([s, ext]); if (o.pBarsThrow) throw new Error(o.pBarsThrow); return o.short ? [{ t: 1 }] : fresh; };
  const Engine = { latest: (bars, cfg) => { calls.latest++; return { n: bars.length, cfg }; } };
  const ctx = { P, S, marketOpen: () => o.closed ? false : true, nowET: () => ({ day: o.day || '2026-12-07', min: 600 }), TICK_MS: 20000, pBars, Engine, EMA_FILTER: 'ema', TRIG_CFG: { a: 1 }, manageOrb: async (fast) => { calls.manage.push(fast); P.lockSeenInManage = P.busy; if (o.manageSets) ORBF.lastErr = o.manageSets; }, process: { env: o.env || {} }, Date: class extends Date { static now() { return o.now || now0; } }, Math, Array, Set, console };
  const src = CONSTS + '\n' + FO + '\nreturn { fastOrb, ORBF, ORB_FAST_MS };';
  const api = vm.runInNewContext('(function(){' + src + '})()', ctx); const ORBF = api.ORBF; ORBF.now = now0; Object.assign(ORBF, o.orbf || {});
  Date_ = null; return { P, calls, api, ORBF, now0 };
}
let Date_;
const fresh429 = null;
t('guards: busy, tick almost due, no open ORB trade, market closed, other day, stopped, not connected, resting after 429 each mean nothing runs', async () => {
  for (const [label, o] of [['busy', { P: { busy: true } }], ['tick almost due', { P: { lastTick: Date.UTC(2026, 11, 7, 15, 0, 30) - 19000 } }], ['no ORB trade', { noOpen: true }], ['market closed', { closed: true }], ['other day', { day: '2026-12-08' }], ['stopped', { P: { ctl: { running: false } } }], ['not connected', { disconnected: true }], ['never ticked', { P: { lastTick: 0 } }], ['resting after 429', { orbf: { pausedUntil: Date.UTC(2026, 11, 7, 15, 1, 0) } }]]) {
    const x = fo(o); await x.api.fastOrb(); assert.strictEqual(x.calls.manage.length, 0, label + ': manageOrb must not run'); assert.strictEqual(x.calls.pBars.length, 0, label + ': no bar request'); if (label !== 'busy') assert.strictEqual(x.P.busy, false, label + ': lock untouched'); }
});
t('a run: refreshes bars only for a symbol whose newest bar is older than the last completed minute, once per symbol even with two trades, then calls manageOrb(true); the lock is held during the call and freed after', async () => {
  const x = fo(); await x.api.fastOrb();
  assert.deepStrictEqual(x.calls.pBars, [['SPY', false]], 'SPY is stale, QQQ is current; regular hours'); assert.strictEqual(x.calls.latest, 1); assert.strictEqual(x.P.bars.SPY.length, 61); assert.strictEqual(x.P.info.SPY.n, 61); assert.deepStrictEqual(JSON.parse(JSON.stringify(x.P.info.SPY.cfg)), { emaFilter: 'ema', a: 1 }, 'same Engine.latest config as the tick, regular hours');
  assert.deepStrictEqual(x.calls.manage, [true]); assert.strictEqual(x.P.lockSeenInManage, true); assert.strictEqual(x.P.busy, false); assert.strictEqual(x.P.busySince, 0); assert.strictEqual(x.P.stage, ''); assert.strictEqual(x.api.ORBF.n, 1); assert.strictEqual(x.api.ORBF.bars, 1); assert.ok(x.api.ORBF.last);
});
t('bar refresh is throttled to once per 4 s per symbol when the bar has not arrived; a too-short answer (under 60 bars) leaves P.bars alone, exactly as the tick does', async () => {
  const x = fo({ short: true }); const before = x.P.bars.SPY; await x.api.fastOrb(); assert.strictEqual(x.P.bars.SPY, before); assert.strictEqual(x.calls.latest, 0);
  await x.api.fastOrb(); assert.strictEqual(x.calls.pBars.length, 1, 'second run inside 4 s does not ask again'); assert.strictEqual(x.calls.manage.length, 2, 'but it still re-prices and checks exits');
});
t('a 429 from the bar loader or from manageOrb makes the loop rest 60 s; any error still frees the lock', async () => {
  const a = fo({ pBarsThrow: 'alpaca 429 slow down' }); await a.api.fastOrb(); assert.strictEqual(a.P.busy, false); assert.strictEqual(a.calls.manage.length, 0); assert.ok(a.api.ORBF.pausedUntil >= a.now0 + 59000);
  const b = fo({ manageSets: 'alpaca 429 slow down' }); await b.api.fastOrb(); assert.ok(b.api.ORBF.pausedUntil >= b.now0 + 59000); assert.strictEqual(b.P.busy, false);
  const c = fo({ pBarsThrow: 'boom' }); await c.api.fastOrb(); assert.strictEqual(c.api.ORBF.pausedUntil, 0, 'a non-429 error does not rest the loop'); assert.strictEqual(c.P.busy, false);
});
t('settings: default 4000 ms, ORB_FAST_MS=0 turns the loop off, the interval has a 2 s floor and the loop only touches the ORB15 book (orbk)', () => {
  assert.strictEqual(fo().api.ORB_FAST_MS, 4000); assert.strictEqual(fo({ env: { } }).api.ORB_FAST_MS, 4000);
  assert.ok(/if \(ORB_FAST_MS > 0\) setInterval\(\(\) => \{ fastOrb\(\); \}, Math\.max\(2000, ORB_FAST_MS\)\);/.test(SRV)); assert.ok(/orbFast: typeof ORBF/.test(SRV)); assert.ok(/orbFastMs: ORB_FAST_MS, orbFastLog: !!OFL/.test(SRV));
  assert.ok(/process\.env\.ORB_FAST_MS === undefined \? 4000 : \+process\.env\.ORB_FAST_MS \|\| 0/.test(CONSTS)); assert.ok(!/orbnk|csk|autok|mank|x9k|cdrk|sonk|gfk/.test(FO), 'fastOrb never names another book'); assert.ok(!/placeOrder|apTrade|alpacaBuy|alpacaSell|closePaper|saveRec|kset|logSignal/.test(FO), 'the loop itself never orders, closes or saves; only manageOrb does that');
  assert.ok(/if \(fast !== true \|\| changed\) saveRec\(\);/.test(MO)); assert.ok(/via: fast === true \? 'fast' : 'tick'/.test(MO)); assert.ok(/ORB_FASTLOG !== '0' \? require\('\.\/src\/orb_fastlog\.js'\) : null/.test(SRV)); assert.ok(/if \(OFL\) OFL\.init\(kget, kset\);/.test(SRV));
});
t('the ORB exit rules are untouched: exitReason is not edited by this change and manageOrb still calls it with the same arguments', () => {
  assert.ok(/exitReason\(p, \{\}, bid, P\.info\[p\.sym\], P\.bars\[p\.sym\]\)/.test(MO)); assert.ok(/if \(p\.trig === 'orb5'\) \{ if \(!reason && bid <= p\.entryAsk \* 0\.5\) reason = 'premium stop'; return reason; \}/.test(SRV));
});

/* ---- the price log module ---- */
function lg(o) {
  o = o || {}; const store = {}, setCalls = [];
  const m = { exports: {} }; new Function('module', 'exports', 'require', LOGSRC)(m, m.exports, () => { throw new Error('no requires allowed in the log module'); });
  const L = m.exports; L.init(async k => (o.prior && o.prior[k]) || null, async (k, v) => { if (o.kfail) throw new Error('db down'); setCalls.push([k, JSON.parse(JSON.stringify(v))]); store[k] = v; });
  return { L, store, setCalls };
}
const POS = { sym: 'SPY', t0: T0, qty: 5 }, DAY = '2026-12-07', q = s => new Date(T0 + s * 1000).toISOString(), tick = () => new Promise(r => setTimeout(r, 5));
t('log: one point per change (bid, ask or the quote timestamp), none for an identical repeat, a heartbeat point after 30 s; qdt is the quote timestamp relative to entry', async () => {
  const x = lg(); await tick(); const L = x.L;
  assert.ok(L.note(DAY, POS, 2.0, 2.1, q(1), T0 + 1500)); L.note(DAY, POS, 2.0, 2.1, q(1), T0 + 5000); L.note(DAY, POS, 2.0, 2.1, q(1), T0 + 9000); L.note(DAY, POS, 2.05, 2.1, q(6), T0 + 10000); L.note(DAY, POS, 2.05, 2.1, q(6), T0 + 14000); L.note(DAY, POS, 2.05, 2.1, q(6), T0 + 41000);
  L.exit(DAY, POS, 1.9, 'premium stop', 'fast', T0 + 42000); await tick(); const row = x.store['orbq:' + DAY]['SPY|' + T0];
  assert.deepStrictEqual(row.pts, [[1.5, 2, 2.1, 1], [10, 2.05, 2.1, 6], [41, 2.05, 2.1, 6]]); assert.strictEqual(row.polls, 6); assert.strictEqual(row.qty, 5); assert.deepStrictEqual(row.x, [42, 1.9, 'premium stop', 'fast']);
});
t('log: no quote timestamp gives qdt null; bad input is refused; the exit marker forces a save; saves are spaced 30 s apart otherwise; a failing database never throws', async () => {
  const x = lg(); await tick(); const L = x.L; L.note(DAY, POS, 2.0, 2.1, null, T0 + 1000); assert.strictEqual(L.note(DAY, null, 2, 2.1, null, T0), false); assert.strictEqual(L.note(DAY, { sym: 'SPY' }, 2, 2.1, null, T0), false); assert.strictEqual(L.note(DAY, POS, -1, 2.1, null, T0), false); assert.strictEqual(L.note('', POS, 2, 2.1, null, T0), false);
  L.note(DAY, POS, 2.2, 2.3, null, T0 + 2000); await tick(); assert.ok(x.setCalls.length <= 1, 'one save at most inside 30 s'); L.exit(DAY, POS, 2.2, 'target', 'tick', T0 + 3000); await tick(); const last = x.setCalls[x.setCalls.length - 1][1]['SPY|' + T0]; assert.deepStrictEqual(last.x, [3, 2.2, 'target', 'tick']); assert.strictEqual(last.pts[0][3], null);
  const y = lg({ kfail: true }); await tick(); assert.doesNotThrow(() => { y.L.note(DAY, POS, 2, 2.1, null, T0 + 1000); y.L.exit(DAY, POS, 2, 'x', 'fast', T0 + 2000); }); assert.strictEqual(y.L.exit(DAY, { sym: 'NOPE', t0: 5 }, 1, 'x', 'tick', T0), false);
});
t('log: after a restart it keeps what was saved before, caps points and positions, and the module has no way to trade (no requires, no order words, no kset to anything but orbq)', async () => {
  const prior = { ['orbq:' + DAY]: { ['SPY|' + T0]: { sym: 'SPY', t0: T0, qty: 5, polls: 4, pts: [[0.5, 1.9, 2.0, 0.2]] } } }; const x = lg({ prior }); await tick(); x.L.note(DAY, POS, 2.0, 2.1, q(1), T0 + 1500); x.L.exit(DAY, POS, 2.0, 'eod', 'tick', T0 + 2000); await tick();
  const row = x.store['orbq:' + DAY]['SPY|' + T0]; assert.strictEqual(row.pts.length, 2); assert.strictEqual(row.pts[0][0], 0.5); assert.strictEqual(row.polls, 5);
  const y = lg(); await tick(); for (let i = 0; i < 25; i++) y.L.note(DAY, { sym: 'S' + i, t0: T0 + i, qty: 1 }, 1, 1.1, null, T0 + 1000); y.L.exit(DAY, { sym: 'S0', t0: T0 }, 1, 'x', 'tick', T0 + 2000); await tick(); assert.strictEqual(Object.keys(y.store['orbq:' + DAY]).length, y.L.MAX_POS);
  const z = lg(); await tick(); for (let i = 0; i < y.L.MAX_PTS + 50; i++) z.L.note(DAY, POS, 1 + i / 100, 1.2, null, T0 + 1000 + i); z.L.exit(DAY, POS, 1, 'x', 'tick', T0 + 999999); await tick(); assert.strictEqual(z.store['orbq:' + DAY]['SPY|' + T0].pts.length, y.L.MAX_PTS);
  assert.ok(!/\brequire\s*\(/.test(LOGSRC), 'no requires'); assert.ok(!/\b(order|buy|sell|apTrade|fetch|http)\b/i.test(LOGSRC.replace(/no order[^\n]*/ig, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'no order or network words in the code'); const saves = LOGSRC.match(/S\.kset\('[^']+'/g) || []; assert.ok(saves.length >= 2 && saves.every(s => /orbq:/.test(s)), 'it only ever saves to orbq: keys');
});
(async () => { let pass = 0; for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n.slice(0, 150)); } catch (e) { console.log('FAIL ' + n.slice(0, 150) + '\n  ' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
