/* Limit orders in James's manual book (src/manlimit.js; server.js manualEnterB opt, manageManB, manLimitSell, manCancel; docs/manual-limit-orders-spec.md, James 2026-12-10 "yes, build it"). Offline: the real functions are cut out of server.js and given fake quotes and clock. No network, no orders, no keys. Run: node test/man_limit.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), ML = require('../src/manlimit.js'), MLSRC = fs.readFileSync(path.join(__dirname, '..', 'src', 'manlimit.js'), 'utf8'), HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'deck.html'), 'utf8');
let pass = 0; const tests = []; const t = (n, f) => tests.push([n, f]);
function fn(name) { let i = SRC.indexOf('async function ' + name + '('); if (i < 0) i = SRC.indexOf('function ' + name + '('); assert.ok(i >= 0, 'missing ' + name); let d = 0; for (let k = SRC.indexOf('{', i); k < SRC.length; k++) { if (SRC[k] === '{') d++; else if (SRC[k] === '}') { d--; if (d === 0) return SRC.slice(i, k + 1); } } throw new Error('unbalanced ' + name); }
const line = start => { const i = SRC.indexOf(start); assert.ok(i >= 0, 'missing ' + start); return SRC.slice(i, SRC.indexOf('\n', i)); };
const CODE = ['const USE_ALPACA = false;', fn('contractMismatch'), line('const MAN_ON'), line('const MANCFG'), ...['corrGroupOpenRiskUSD', 'cskReservedUSD', 'manGuardOn', 'cleanGuard', 'guardCfg', 'corrCapBlocks', 'manCapBlocks', 'manualEnter', 'manualEnterB', 'manageMan', 'manageManB', 'manLimitSell', 'manCancel'].map(fn)].join('\n');
const NAMES = ['P', 'CFG', 'marketOpen', 'nowET', 'pickContract', 'logSignal', 'saveRec', 'rh', 'iso', 'CORR_GROUPS', 'CORR_CAP_USD', 'CSK_ON', 'CSK', 'CSK2', 'pBars', 'slog', 'ML', 'HO', 'autoCloseMin'];
function build() {
  const calls = { pick: [], sig: [], rh: 0 }, env = { open: true, min: 700, stale: false, bid: 2.0, ask: 2.1 };
  const P = { busy: false, info: { SPY: { bar: { c: 710, t: Date.now() - 30000 } }, QQQ: { bar: { c: 640, t: Date.now() - 30000 } } }, rec: { shut: '', csk: { done: {}, open: [] }, orbk: { open: [] } } };
  const pickContract = async (sym, dir) => { calls.pick.push(sym); return { qAge: 1000, inst: 'opt-' + sym + dir, strike: 710, exp: '2026-12-10', type: dir > 0 ? 'call' : 'put', ask: env.ask, bid: env.bid, iv: 0.2, delta: dir * 0.5 }; };
  const rh = async (n, a) => { calls.rh++; return { results: a.instrument_ids.map(i => ({ quote: { instrument_id: i, bid_price: String(env.bid), ask_price: String(env.ask), updated_at: new Date(Date.now() - (env.stale ? 60000 : 1000)).toISOString() } })) }; };
  const stubs = [P, { syms: ['SPY', 'QQQ'] }, () => env.open, () => ({ min: env.min, day: '2026-12-10' }), pickContract, (...a) => { calls.sig.push(a); }, () => {}, rh, d => new Date(d).toISOString(), ['SPY', 'QQQ'], 5000, false, { syms: ['SPY', 'QQQ'], width: 2, min: 660 }, { on: true, min: 750 }, async () => [], () => {}, ML, require('../src/hold_overnight.js'), async () => null];
  const api = new Function(...NAMES, CODE + '\nreturn { manualEnter, manageMan, manLimitSell, manCancel, MAN };')(...stubs);
  return Object.assign({ P, env, calls, mk: () => P.rec.mank }, api);
}
const lastSig = w => w.calls.sig[w.calls.sig.length - 1];

t('rules (src/manlimit.js): whole cents, >= $0.01, <= 2x ask; buy fills at the ask when ask <= limit on a fresh quote; expiry at 15:55 or closed market; sell fills when bid >= limit', () => {
  assert.strictEqual(ML.checkPx('1.25', 2), null); for (const b of ['0', '1.255', 'abc', '', '-1']) assert.ok(ML.checkPx(b, 2), b); assert.ok(/2x the ask/.test(ML.checkPx(4.01, 4)));
  const now = 1e12, q = (ask, age) => ({ ask_price: String(ask), updated_at: new Date(now - age).toISOString() }), o = { limit: 1.5 };
  assert.deepStrictEqual(ML.buyStep(o, q(1.5, 1000), now, 700, true), { fill: 1.5 }); assert.deepStrictEqual(ML.buyStep(o, q(1.49, 1000), now, 700, true), { fill: 1.49 }, 'fills at the ask, never worse than the limit');
  assert.deepStrictEqual(ML.buyStep(o, q(1.51, 1000), now, 700, true), {}); assert.deepStrictEqual(ML.buyStep(o, q(1.4, 31000), now, 700, true), {}, 'stale quote never fills'); assert.deepStrictEqual(ML.buyStep(o, null, now, 700, true), {});
  assert.ok(ML.buyStep(o, q(1, 1000), now, 955, true).expire); assert.ok(ML.buyStep(o, q(1, 1000), now, 700, false).expire);
  assert.ok(ML.sellHit({ px: 2 }, 2, now - 1000, now) && ML.sellHit({ px: 2 }, 2.3, now - 1000, now)); assert.ok(!ML.sellHit({ px: 2 }, 1.99, now - 1000, now) && !ML.sellHit({ px: 2 }, 2.5, now - 40000, now) && !ML.sellHit(null, 3, now, now));
});
t('quote mode: returns the contract and bid/ask, buys nothing', async () => {
  const w = build(), r = await w.manualEnter('SPY', 'call', 1, '', { quote: true });
  assert.deepStrictEqual([r.ok, r.quote, r.inst, r.bid, r.ask], [true, true, 'opt-SPY1', 2, 2.1]); assert.ok(!w.mk() || !w.mk().open.length); assert.strictEqual(w.P.manBusy, false);
});
t('limit below the ask: a working order, no position, logged "limit placed" (not "entered"); at or above the ask: fills now at the ask', async () => {
  const w = build(), r = await w.manualEnter('SPY', 'call', 2, '', { limit: '1.90', inst: 'opt-SPY1' });
  assert.deepStrictEqual([r.ok, r.working, r.limit], [true, true, 1.9]); assert.strictEqual(w.mk().open.length, 0); assert.strictEqual(w.mk().orders[0].st, 'w'); assert.strictEqual(lastSig(w)[3], 'limit placed');
  const r2 = await w.manualEnter('QQQ', 'put', 1, '', { limit: '2.50' }); assert.ok(r2.ok && !r2.working && r2.ask === 2.1, 'a marketable limit fills at the ask'); assert.strictEqual(w.mk().open[0].entryAsk, 2.1); assert.strictEqual(lastSig(w)[3], 'entered');
});
t('refusals: contract changed since the preview, price over 2x ask, a price on Add contracts, bad cents', async () => {
  const w = build();
  assert.ok(/contract changed/.test((await w.manualEnter('SPY', 'call', 1, '', { limit: '1.9', inst: 'other' })).error));
  assert.ok(/2x the ask/.test((await w.manualEnter('SPY', 'call', 1, '', { limit: '4.30' })).error));
  assert.ok(/whole cents/.test((await w.manualEnter('SPY', 'call', 1, '', { limit: '1.905' })).error));
  await w.manualEnter('SPY', 'call', 1); const t0 = w.mk().open[0].t0; assert.ok(/new trades only/.test((await w.manualEnter('SPY', 'call', 1, t0, { limit: '1.9' })).error));
  assert.ok(!(w.mk().orders || []).length);
});
t('working buy fills when the ask drops to the limit, at that ask; journaled as a normal trade with the limit in the log; stale quote or higher ask does not fill', async () => {
  const w = build(); await w.manualEnter('SPY', 'call', 2, '', { limit: '1.90' }); const o = w.mk().orders[0];
  w.env.ask = 1.95; await w.manageMan(); assert.strictEqual(o.st, 'w'); assert.strictEqual(o.la, 1.95, 'last ask shown on the page');
  w.env.ask = 1.85; w.env.stale = true; await w.manageMan(); assert.strictEqual(o.st, 'w', 'stale quote never fills');
  w.env.stale = false; await w.manageMan(); assert.deepStrictEqual([o.st, o.fillPx], ['f', 1.85]);
  const p = w.mk().open[0]; assert.deepStrictEqual([p.qty, p.entryAsk, p.inst], [2, 1.85, 'opt-SPY1']); assert.ok(/limit \$1\.90, waited/.test(lastSig(w)[4])); assert.strictEqual(lastSig(w)[3], 'entered');
  await w.manageMan(); assert.strictEqual(w.mk().open.length, 1, 'never fills twice');
});
t('working buys hold room: 3 working orders block a 4th trade; contracts across orders count toward the 9 limit', async () => {
  const w = build(); for (const s of ['SPY', 'QQQ']) await w.manualEnter(s, 'call', 3, '', { limit: '1.00' }); await w.manualEnter('SPY', 'put', 3, '', { limit: '1.00' });
  assert.strictEqual(w.mk().orders.filter(o => o.st === 'w').length, 3); const r = await w.manualEnter('QQQ', 'put', 1); assert.ok(!r.ok && /cancel a working order/.test(r.error), r.error);
  w.mk().orders[2].st = 'c'; const r2 = await w.manualEnter('QQQ', 'put', 1); assert.ok(r2.ok, 'room again after a cancel: ' + r2.error);
  const r3 = await w.manualEnter('QQQ', 'put', 3); assert.ok(!r3.ok && /contracts open/.test(r3.error), '3+3 working + 1 held + 3 = 10 > 9: ' + r3.error);
});
t('checks run again at the fill: a stopped day cancels the order with the reason; expiry at 15:55; cancel by James; a cancelled order never fills', async () => {
  const w = build(); await w.manualEnter('SPY', 'call', 1, '', { limit: '1.90' }); await w.manualEnter('QQQ', 'call', 1, '', { limit: '1.90' }); const [a, b] = w.mk().orders;
  assert.deepStrictEqual(w.manCancel(b.id), { ok: true }); assert.strictEqual(b.st, 'c'); assert.ok(!w.manCancel(b.id).ok, 'twice');
  w.P.rec.shut = 'stopped by you'; w.env.ask = 1.5; await w.manageMan(); assert.strictEqual(a.st, 'c'); assert.ok(/stopped/.test(a.why)); assert.strictEqual(w.mk().open.length, 0); assert.strictEqual(b.st, 'c');
  const w2 = build(); await w2.manualEnter('SPY', 'call', 1, '', { limit: '1.90' }); w2.env.min = 955; await w2.manageMan(); assert.strictEqual(w2.mk().orders[0].st, 'x'); assert.strictEqual(w2.mk().open.length, 0);
});
t('limit sell: waits while the bid is below; sells at the bid once it reaches the price; partial n keeps the rest open; trade row carries limit/orderT/waitS', async () => {
  const w = build(); await w.manualEnter('SPY', 'call', 3); const p = w.mk().open[0];
  assert.ok(!w.manLimitSell('SPY', p.t0, 4, '2.50').ok, 'n > qty'); assert.ok(!w.manLimitSell('SPY', p.t0, 1, '2.505').ok, 'cents'); assert.ok(!w.manLimitSell('SPY', 'x', 1, '2.5').ok, 'unknown trade');
  assert.ok(w.manLimitSell('SPY', p.t0, 2, '2.50').ok); await w.manageMan(); assert.strictEqual(w.mk().trades.length, 0);
  w.env.bid = 2.6; await w.manageMan(); const tr = w.mk().trades[0]; assert.deepStrictEqual([tr.reason, tr.exitBid, tr.limit, typeof tr.waitS], ['limit sell', 2.6, 2.5, 'number']); assert.ok(tr.orderT);
  assert.strictEqual(p.qty, 1); assert.strictEqual(p.lim, null); assert.strictEqual(w.mk().open.length, 1);
  assert.ok(w.manLimitSell('SPY', p.t0, '', '2.55').ok && p.lim.n === 1, 'n omitted = all'); await w.manageMan(); assert.strictEqual(w.mk().open.length, 0); assert.strictEqual(w.mk().trades[1].reason, 'limit sell');
});
t('a guard stop replaces a working sell (limCancelled on the row); the 15:59 flat sells at the bid and drops the order; cancel removes it', async () => {
  const w = build(); await w.manualEnter('SPY', 'call', 1); const p = w.mk().open[0]; w.manLimitSell('SPY', p.t0, 1, '3.00');
  w.env.bid = 1.0; await w.manageMan(); const tr = w.mk().trades[0]; assert.strictEqual(tr.reason, 'guard stop'); assert.strictEqual(tr.limCancelled, 3);
  const w2 = build(); await w2.manualEnter('SPY', 'call', 1); const p2 = w2.mk().open[0]; w2.manLimitSell('SPY', p2.t0, 1, '3.00'); w2.env.min = 959; await w2.manageMan(); assert.strictEqual(w2.mk().trades[0].reason, 'time');
  const w3 = build(); await w3.manualEnter('SPY', 'call', 1); const p3 = w3.mk().open[0]; w3.manLimitSell('SPY', p3.t0, 1, '2.00'); assert.ok(w3.manCancel('', 'SPY', p3.t0).ok); assert.strictEqual(p3.lim, null); await w3.manageMan(); assert.strictEqual(w3.mk().open.length, 1);
});
t('wiring: routes are James-only and pass the options; payload carries orders and each trade\'s sell order; no broker order code anywhere in the new paths', () => {
  assert.ok(/u\.pathname === '\/api\/manlimit'/.test(SRC) && /u\.pathname === '\/api\/mancancel'/.test(SRC) && /quote: u\.searchParams\.get\('quote'\) === '1'/.test(SRC));
  const hold = SRC.indexOf("u.pathname === '/api/hold'"); for (const r of ['/api/manlimit', '/api/mancancel']) assert.ok(Math.abs(SRC.indexOf("u.pathname === '" + r + "'") - hold) < 3000, r + ' sits with the James-only routes');
  assert.ok(/if \(!cfg\.guest\) out\.ords = /.test(SRC) && /const openOut = o => \(\{ lim: o\.lim \|\| null,/.test(SRC));
  assert.ok(/!\(mk\.open\.length \|\| \(mk\.orders \|\| \[\]\)\.some\(o => o\.st === 'w'\)\)/.test(fn('fastMan')), 'the 5 s loop runs for working orders too');
  for (const s of [MLSRC, fn('manLimitSell'), fn('manCancel'), fn('manualEnterB'), fn('manageManB')]) assert.ok(!/apTrade|alpacaBuy|alpacaSell|place_option_order|place_equity_order|fetch\(|\/v2\/orders/.test(s.replace(/\/\*[\s\S]*?\*\//g, '')));
  assert.ok(/api\/manlimit/.test(HTML) && /api\/mancancel/.test(HTML) && /quote:1/.test(HTML), 'deck uses the routes');
});
(async () => { for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.error('FAIL ' + n + '\n' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
