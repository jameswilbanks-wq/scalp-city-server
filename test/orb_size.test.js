/* ORB15 size test (James 2026-12-04: "yes, let's scale this one up to 5 contracts. remove the cap for this one only..."). The real orbLook/manageOrb source is cut out of server.js and run with mocks; server.js is never loaded and nothing is sent anywhere. Run: node test/orb_size.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8').replace(/\r\n/g, '\n');
const cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); assert.ok(i > 0 && j > i, 'cannot locate ' + a); return src.slice(i, j); };
const orbSrc = cut('async function orbLook()', '/* ORBN-BEGIN');
const T0 = Date.parse('2026-12-07T15:05:00Z'), tests = [], t = (n, f) => tests.push([n, f]);
function build(o) {
  o = o || {};
  const P = { rec: { signals: [], orbk: { open: [], trades: [], pnl: 0, done: {} }, shut: '' }, info: { SPY: { bar: { c: 600, t: T0 - 60000 } } }, bars: { SPY: [{ t: T0, h: 601.5, l: 599.5, c: 601 }, { t: T0 + 60000, h: 602, l: 598.8, c: 600.2 }] } };
  const calls = { cap: 0, capArg: null };
  const vals = [P, { syms: ['SPY'] }, true, '15', 1.25, 0.5, o.qty || 5, !!o.capOn, () => true, () => ({ sig: { dir: 1, stopPx: 599, trig: 'orb5' }, bar: { c: 600, t: T0 - 60000 } }),
    async () => ({ type: 'call', strike: 600, exp: '2026-12-07', inst: 'i1', ask: 2.0, bid: 1.95, qAge: 1000, iv: 0.2, delta: 0.5 }),
    (r, s, risk) => { calls.cap++; calls.capArg = risk; return o.block ? { cur: 500, next: 1500 } : null; },
    (s, sig, px, act, why) => P.rec.signals.push({ act, why }), () => {}, async () => ({ results: [{ quote: { instrument_id: 'i1', bid_price: o.bid === undefined ? 2.5 : o.bid, ask_price: 2.6, bid_size: 12, updated_at: new Date(Date.now()).toISOString() } }] }),
    () => (o.exit === undefined ? 'target' : o.exit), { note() {} }, ms => new Date(ms).toISOString(), 800,
    async (inst, side, limit, px) => ({ px, via: 'market', ms: 0 }), 10000];
  const names = ['P', 'CFG', 'ORB_ON', 'ORB_MODE', 'ORB_R', 'ORB_BE', 'ORB_QTY', 'ORB_CAP_ON', 'marketOpen', 'orb15Sig', 'pickContract', 'corrCapBlocks', 'logSignal', 'saveRec', 'rh', 'exitReason', 'OL', 'iso', 'CORR_CAP_USD', 'orbMidFill', 'ORB_MID_MS'];
  const fns = new Function(...names, 'const nowET = () => ({ day: "d" }); ' + orbSrc + '\nreturn { orbLook, manageOrb };')(...vals);
  return { P, calls, fns };
}
const realNow = Date.now; Date.now = () => T0;
t('default size: the entry carries qty 5 and is not sent through the correlation cap', async () => {
  const { P, calls, fns } = build(); await fns.orbLook(); const p = P.rec.orbk.open[0]; assert.ok(p); assert.strictEqual(p.qty, 5); assert.strictEqual(calls.cap, 0); assert.ok(/x5/.test(P.rec.signals[0].why));
});
t('cap exemption is overridable: ORB_CAP on checks the cap with the full 5-contract risk and a block skips the entry', async () => {
  const { P, calls, fns } = build({ capOn: true, block: true }); await fns.orbLook(); assert.strictEqual(P.rec.orbk.open.length, 0); assert.strictEqual(calls.cap, 1); assert.strictEqual(calls.capArg, 2.0 * 100 * 5);
});
t('pnl and the trade row scale by contracts: (2.50 - 2.00) x 100 x 5 = $250, qty 5, data fields recorded', async () => {
  const { P, fns } = build(); await fns.orbLook(); await fns.manageOrb(); const tr = P.rec.orbk.trades[0]; assert.ok(tr); assert.strictEqual(tr.pnl, 250); assert.strictEqual(tr.qty, 5); assert.strictEqual(P.rec.orbk.pnl, 250);
  assert.strictEqual(tr.exitU, 600.2); assert.strictEqual(tr.mfeU, 2); assert.strictEqual(tr.maeU, -1.2); assert.strictEqual(tr.bidSz, 12); assert.ok(tr.rngPct > 0); assert.strictEqual(P.rec.orbk.open.length, 0);
});
t('ORB_QTY=1 reproduces the old single-contract pnl; an old open position with no qty is treated as 1 contract', async () => {
  const a = build({ qty: 1 }); await a.fns.orbLook(); await a.fns.manageOrb(); assert.strictEqual(a.P.rec.orbk.trades[0].pnl, 50);
  const b = build(); b.P.rec.orbk.open.push({ sym: 'SPY', dir: 1, inst: 'i1', entryAsk: 2.0, entryBid: 1.95, entryU: 600, sigT: T0 - 60000, t0: T0, stopU: 599, tgtU: 601, riskU: 1, orbV: '15', peak: 1.95 }); b.P.rec.orbk.done.SPY = true; await b.fns.manageOrb(); assert.strictEqual(b.P.rec.orbk.trades[0].pnl, 50); assert.strictEqual(b.P.rec.orbk.trades[0].qty, 1);
});
t('a losing exit scales too, and no exit leaves the position open', async () => {
  const l = build({ bid: 1.0 }); await l.fns.orbLook(); await l.fns.manageOrb(); assert.strictEqual(l.P.rec.orbk.trades[0].pnl, -500);
  const k = build({ exit: '' }); await k.fns.orbLook(); await k.fns.manageOrb(); assert.strictEqual(k.P.rec.orbk.open.length, 1); assert.strictEqual(k.P.rec.orbk.trades.length, 0);
});
t('ORBN is unchanged: its trade rows still say qty 1 and its block has no ORB_QTY', () => { const n = cut('/* ORBN-BEGIN', '/* ORBN-END */'); assert.ok(/qty: 1/.test(n)); assert.ok(!/ORB_QTY/.test(n)); });
(async () => { let f = 0; for (const [n, fn] of tests) { try { await fn(); console.log('ok -', n); } catch (e) { f++; console.log('FAIL -', n, '\n   ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n    ') : e); } } Date.now = realNow; console.log(f ? 'FAILED ' + f : 'all passed (' + tests.length + ')'); process.exit(f ? 1 : 0); })();
