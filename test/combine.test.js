/* One open trade per option (server.js mergeLot, heldPick, manualEnterB, manageManB; James 2026-11-30). Offline: the functions are cut out of server.js and given fakes. Run: node test/combine.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8').replace(/\r\n/g, '\n'), HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'deck.html'), 'utf8').replace(/\r\n/g, '\n');
const tests = []; const t = (n, f) => tests.push([n, f]);
function fn(name) { let i = SRC.indexOf('async function ' + name + '('); if (i < 0) i = SRC.indexOf('function ' + name + '('); assert.ok(i >= 0, 'missing ' + name); let d = 0; for (let k = SRC.indexOf('{', SRC.indexOf(')', i)); k < SRC.length; k++) { if (SRC[k] === '{') d++; else if (SRC[k] === '}') { d--; if (d === 0) return SRC.slice(i, k + 1); } } throw new Error('unbalanced ' + name); }
const line = start => { const i = SRC.indexOf(start); assert.ok(i >= 0, 'missing ' + start); return SRC.slice(i, SRC.indexOf('\n', i)); };
const CODE = ['const USE_ALPACA = false;', fn('contractMismatch'), line('const MAN_ON'),line('const MANCFG'), ...['corrGroupOpenRiskUSD', 'cskReservedUSD', 'manGuardOn', 'cleanGuard', 'guardCfg', 'corrCapBlocks', 'manCapBlocks', 'manualEnter', 'mergeLot', 'heldPick', 'manualEnterB', 'manageMan', 'manageManB', 'manualCloseBook'].map(fn), "const MANUAL_BOOKS = { man: ['mank', manageMan] };"].join('\n');
const NAMES = ['P', 'CFG', 'marketOpen', 'nowET', 'pickContract', 'logSignal', 'saveRec', 'rh', 'iso', 'CORR_GROUPS', 'CORR_CAP_USD', 'CSK_ON', 'CSK', 'CSK2', 'pBars'];
function build(o) {
  o = o || {};
  const env = { bid: 1.98, ask: 2.0, strike: 710, stale: false, during: null }, calls = { pick: 0, sig: [] };
  const P = { busy: false, info: { SPY: { bar: { c: 710, t: Date.now() - 30000 } }, QQQ: { bar: { c: 640, t: Date.now() - 30000 } } }, rec: { shut: '', csk: { done: {}, open: [] }, x9k: { open: [] }, orbk: { open: [] } } };
  const pick = async (sym, dir) => { calls.pick++; if (env.during) env.during(); const type = dir > 0 ? 'call' : 'put'; return { qAge: 1000, inst: sym + env.strike + type, strike: env.strike, exp: '2026-11-30', type, ask: env.ask, bid: env.bid }; };
  const rh = async (n, a) => { if (env.during) env.during(); return { results: a.instrument_ids.map(i => ({ quote: { instrument_id: i, bid_price: String(env.bid), ask_price: String(env.ask), updated_at: new Date(Date.now() - (env.stale ? 600000 : 1000)).toISOString() } })) }; };
  const args = [P, { syms: ['SPY', 'QQQ'], maxSpread: 0.12 }, () => true, () => ({ min: 700, day: '2026-11-30' }), pick, (...a) => calls.sig.push(a), () => {}, rh, d => new Date(d).toISOString(), ['SPY', 'QQQ'], o.cap === undefined ? 100000 : o.cap, false, { syms: [], width: 2, min: 660 }, { on: true, min: 750 }, async () => []];
  const api = new Function(...NAMES, 'HO', 'autoCloseMin', CODE + '\nreturn { manualEnter, enterB: manualEnterB, SONCFG, GFCFG, manageMan, manualCloseBook, mergeLot, MAN };')(...args, require('../src/hold_overnight.js'), async () => null);
  const price = (bid, ask) => { env.bid = bid; env.ask = ask === undefined ? Math.round((bid + 0.02) * 100) / 100 : ask; };
  return Object.assign({ P, env, calls, price, open: () => P.rec.mank.open }, api);
}
const buy = (w, qty, add, sym, side) => w.manualEnter(sym || 'SPY', side || 'call', qty === undefined ? 1 : qty, add);

t('buying the same option again gives ONE open trade at the average price, keeping the first time and a record of each buy', async () => {
  const w = build(); w.price(2.98, 3.00); const a = await buy(w); w.price(2.20, 2.22); const b = await buy(w);
  assert.strictEqual(w.open().length, 1); const p = w.open()[0];
  assert.deepStrictEqual([p.qty, p.entryAsk, p.entryBid, p.t0], [2, 2.61, 2.59, a.t0]);
  assert.deepStrictEqual(p.lots.map(l => [l.qty, l.ask]), [[1, 3], [1, 2.22]]);
  assert.deepStrictEqual([b.combined, b.total, b.avg, b.qty, b.t0, b.cost], [true, 2, 2.61, 1, a.t0, 222]);
});
t('the average is weighted by contracts', async () => {
  const w = build(); w.price(1.98, 2.00); await buy(w, 3); w.price(2.98, 3.00); await buy(w, 1);
  assert.deepStrictEqual([w.open()[0].qty, w.open()[0].entryAsk], [4, 2.25]);
});
t('a different strike or the other side stays a separate trade', async () => {
  const w = build(); await buy(w); w.env.strike = 711; await buy(w); await buy(w, 1, '', 'SPY', 'put');
  assert.deepStrictEqual(w.open().map(p => p.qty), [1, 1, 1]);
});
t('the Add button buys exactly the held option, even when a new pick would choose another strike', async () => {
  const w = build(); const a = await buy(w); w.env.strike = 715; const picks = w.calls.pick;
  const b = await buy(w, 2, String(a.t0)); assert.deepStrictEqual([b.ok, b.strike, b.total, w.open().length], [true, 710, 3, 1]); assert.strictEqual(w.calls.pick, picks, 'no new strike was picked');
});
t('limits: 3 per buy, 9 in one trade', async () => {
  const w = build(); const a = await buy(w, 3); await buy(w, 3, String(a.t0)); assert.strictEqual((await buy(w, 4, String(a.t0))).ok, false);
  await buy(w, 2, String(a.t0)); const over = await buy(w, 2, String(a.t0)); assert.ok(/would make 10 contracts/.test(over.error)); assert.ok(/would make 10/.test((await buy(w, 2)).error), 'the normal buy is held to it too');
  assert.strictEqual((await buy(w, 1, String(a.t0))).total, 9); assert.deepStrictEqual([w.open().length, w.open()[0].qty], [1, 9]);
});
t('with 3 trades open you can still add to one of them, but not open a fourth', async () => {
  const w = build(); const a = await buy(w); w.env.strike = 711; await buy(w); w.env.strike = 712; await buy(w);
  w.env.strike = 713; assert.ok(/already open/.test((await buy(w)).error));
  assert.strictEqual((await buy(w, 1, String(a.t0))).ok, true); w.env.strike = 711; assert.strictEqual((await buy(w)).combined, true); assert.strictEqual(w.open().length, 3);
});
t('refused: adding to a trade that is gone, being sold, or the wrong side; nothing is bought', async () => {
  const w = build(); const a = await buy(w, 2);
  assert.ok(/not open/.test((await buy(w, 1, '12345')).error)); assert.ok(/not open/.test((await buy(w, 1, String(a.t0), 'SPY', 'put')).error));
  w.open()[0].sellQty = 1; assert.ok(/being sold/.test((await buy(w, 1, String(a.t0))).error)); assert.ok(/being sold/.test((await buy(w, 1)).error)); w.open()[0].sellQty = 0;
  w.env.during = () => { w.P.rec.mank.open = []; }; const r = await buy(w, 1, String(a.t0)); assert.ok(/not open/.test(r.error), 'closed while the quote loaded'); assert.strictEqual(w.P.rec.mank.open.length, 0);
});
t('Add checks the live quote like a first buy: stale, too wide or over the per-contract limit is refused', async () => {
  const w = build(); const a = await buy(w);
  w.env.stale = true; assert.ok(/stale/.test((await buy(w, 1, String(a.t0))).error)); w.env.stale = false;
  w.price(1.00, 2.00); assert.ok(/gap between/.test((await buy(w, 1, String(a.t0))).error));
  w.price(4.40, 4.45); assert.ok(/over the \$400 per-contract limit/.test((await buy(w, 1, String(a.t0))).error)); assert.strictEqual(w.open()[0].qty, 1);
});
t('the SPY/QQQ combined cap counts the whole combined trade', async () => {
  const w = build({ cap: 500 }); const a = await buy(w, 2); const r = await buy(w, 1, String(a.t0)); assert.ok(/correlation cap/.test(r.error)); assert.strictEqual(w.open()[0].qty, 2);
});
t('stops use the average: bought 3.00 then 2.22, the 30% stop sits near 1.83, not 2.10', async () => {
  const w = build(); w.price(2.98, 3.00); await buy(w); w.price(2.20, 2.22); await buy(w);
  w.price(2.00); await w.manageMan(); assert.strictEqual(w.open().length, 1, '2.00 is below the old 2.10 line and above the new one');
  w.price(1.82); await w.manageMan(); const tr = w.P.rec.mank.trades[0];
  assert.deepStrictEqual([w.open().length, tr.reason, tr.qty, tr.entryAsk, tr.pnl, tr.lots.length], [0, 'guard stop', 2, 2.61, -158, 2]);
});
t('a trailing stop that is already on stays on, with its high', async () => {
  const w = build(); w.price(1.98, 2.00); await buy(w); w.price(4.00); await w.manageMan(); assert.ok(w.open()[0].trailAt);
  w.price(3.98, 4.00); await buy(w); const p = w.open()[0]; assert.ok(p.trailAt); assert.deepStrictEqual([p.peak, p.entryAsk], [4, 3]);
  w.price(3.01); await w.manageMan(); assert.strictEqual(w.open().length, 1); w.price(3.00); await w.manageMan(); assert.strictEqual(w.P.rec.mank.trades[0].reason, 'trail stop');
});
t('a trail that was not on yet starts its high again at the add, so an old high cannot sell at once', async () => {
  const w = build(); w.P.manG = { gain: 50, trail: 10 }; w.price(3.98, 4.00); await buy(w);
  w.price(5.50); await w.manageMan(); assert.ok(!w.open()[0].trailAt, '+37.5% is under the 50% trigger');
  w.price(2.98, 3.00); await buy(w, 3); const p = w.open()[0]; assert.deepStrictEqual([p.entryAsk, p.peak], [3.25, 2.98]);
  w.price(4.90); await w.manageMan(); assert.ok(w.open()[0] && w.open()[0].trailAt, 'now +50% over the average: the trail arms and does not sell against the old 5.50'); assert.strictEqual(w.open()[0].peak, 4.9);
});
t('selling part of a combined trade uses the average price; the rest stays open', async () => {
  const w = build(); w.price(2.98, 3.00); const a = await buy(w, 2); w.price(1.98, 2.00); await buy(w, 2);
  w.price(2.70); await w.manualCloseBook('man', 'SPY', a.t0, 3);
  assert.deepStrictEqual([w.P.rec.mank.trades[0].qty, w.P.rec.mank.trades[0].pnl, w.open()[0].qty, w.open()[0].entryAsk], [3, 60, 1, 2.5]);
});
t('9 contracts open per book, counted across all its trades; selling frees room', async () => {
  const w = build(); const a = await buy(w, 3); w.env.strike = 711; await buy(w, 3); w.env.strike = 712; await buy(w, 2);
  const msg = /would make 10 contracts open; the limit is 9 across all open trades/;
  assert.ok(msg.test((await buy(w, 2, String(a.t0))).error), 'adding to a trade'); assert.ok(msg.test((await buy(w, 2)).error), 'a normal buy of a held contract');
  assert.strictEqual((await buy(w, 1, String(a.t0))).ok, true); assert.strictEqual(w.open().reduce((n, p) => n + p.qty, 0), 9);
  await w.manualCloseBook('man', 'SPY', a.t0, 2); assert.strictEqual((await buy(w, 2, String(a.t0))).ok, true);
  const x = build(); await buy(x, 3); x.env.strike = 711; await buy(x, 3); x.env.strike = 712; await buy(x, 1); assert.strictEqual((await buy(x, 2)).ok, true); assert.strictEqual(x.open().reduce((n, p) => n + p.qty, 0), 9);
  assert.strictEqual((await x.enterB(x.SONCFG, 'SPY', 'call', 3)).ok, true, 'each book has its own 9');
});
t('guest books: the same combining and the same 9 limit, kept in their own book', async () => {
  const w = build();
  for (const [enter, cfg, key] of [[w.enterB, w.SONCFG, 'sonk'], [w.enterB, w.GFCFG, 'gfk']]) {
    const a = await enter(cfg, 'SPY', 'call', 3); await enter(cfg, 'SPY', 'call', 3); await enter(cfg, 'SPY', 'call', 3, String(a.t0));
    assert.ok(/would make 10 contracts/.test((await enter(cfg, 'SPY', 'call', 1, String(a.t0))).error)); assert.ok(/would make 10 contracts/.test((await enter(cfg, 'SPY', 'call', 1)).error));
    assert.deepStrictEqual([w.P.rec[key].open.length, w.P.rec[key].open[0].qty, w.P.rec[key].open[0].lots.length], [1, 9, 3]);
  }
  assert.ok(!w.P.rec.mank, 'nothing went into James\'s book'); assert.strictEqual(w.calls.sig.length, 0, 'guest buys stay out of the signal list');
});
t('wiring: both page routes pass the add id, and the page data says how many buys a trade holds', () => {
  assert.strictEqual(SRC.split("u.searchParams.get('add') || ''").length - 1, 2);
  assert.ok(SRC.includes('buys: o.lots ? o.lots.length : 1')); assert.ok(SRC.includes('maxCombined: MAN.maxCombined'));
  assert.ok(/maxQty: 3, maxCombined: 9, maxTotal: 9, maxOpen: 3/.test(SRC));
});
t('page: Add contracts needs a pick and then a confirm, never shows on auto cards, and sends the trade id', () => {
  assert.ok(HTML.includes("if(p.auto||!S||S.shut||!S.market)return 0") && HTML.includes("(S.maxCombined||9)-p.qty,(S.maxTotal||9)-held"));
  assert.ok(HTML.includes("call(EP.enter(p.sym,p.type,n)+'&'+Q({add:p.t0}),'POST')")); assert.ok(HTML.includes("if(a==='addyes'){clearTimeout(p.ch);doAdd(p)}"));
  assert.strictEqual(HTML.split('doAdd(p)').length - 1, 2, 'defined once, called only from the confirm tap');
});

(async () => { let ok = 0; for (const [n, f] of tests) { try { await f(); ok++; console.log('ok - ' + n); } catch (e) { console.log('FAIL - ' + n + '\n  ' + ((e && e.stack) || e)); process.exitCode = 1; } } console.log(ok + '/' + tests.length + ' passed'); })();
