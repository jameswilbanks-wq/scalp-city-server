/* bt59 ORB15 reconciliation (studies/study_orb_reconcile.js): chance check, stop triggers, friction, and the full run on stub kv and a stub Alpaca. Run: node test/orb_reconcile.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), R = require('../studies/study_orb_reconcile.js');
// chance: a forward set well below the history is rare; a set at the history mean is not; same seed, same answer
const hist = Array.from({ length: 400 }, (_, i) => (i % 5 === 0 ? 150 : -40)); // mean +2
const bad = Array(16).fill(-80), same = [150, -40, -40, -40, -40, 150, -40, -40, -40, -40, 150, -40, -40, -40, -40, 150];
const a = R.chance(hist, bad, 2000, 1), b = R.chance(hist, same, 2000, 1);
assert.ok(a.all.shareAtOrBelow < 0.01, 'all -80 is far outside'); assert.ok(b.all.shareAtOrBelow > 0.3, 'a typical set is inside chance');
assert.deepStrictEqual(R.chance(hist, bad, 500, 7), R.chance(hist, bad, 500, 7)); assert.strictEqual(R.chance([1], bad, 10, 1), null, 'too little history');
// stop on the live bid: -50% of the price paid, first path point at or under it
assert.strictEqual(R.stopOnBid([[0, 2.1, 2.2], [60, 1.5, 1.6], [120, 1.09, 1.12], [180, 1.0, 1.1]], 2.2, 0.5), 120, '2.2 paid, stop level 1.10, bid 1.09 is under it');
assert.strictEqual(R.stopOnBid([[0, 2.1, 2.2], [60, 1.5, 1.6]], 2.2, 0.5), null); assert.strictEqual(R.stopOnBid(null, 2, 0.5), null);
// stop on closed 1-minute prints: entry = open of the entry-minute bar, a bar is closed at t + 60 s
const t0 = Date.UTC(2026, 11, 9, 15, 0, 0), bars = [{ t: t0, o: 2.0, c: 1.9 }, { t: t0 + 60000, o: 1.9, c: 1.4 }, { t: t0 + 120000, o: 1.4, c: 0.95 }];
assert.strictEqual(R.stopOnPrints(bars, t0 + 5000, 0.5), 175, 'third bar closes under 1.00 at t0+180 s, entry was t0+5 s'); assert.strictEqual(R.stopOnPrints(bars.slice(0, 2), t0 + 5000, 0.5), null);
assert.strictEqual(R.stopOnPrints(bars, t0 - 600000, 0.5), null, 'no entry-minute bar');
// friction
const f = R.friction([{ signalAsk: 2.32, entryAsk: 2.38, qty: 1, fillInMs: 11483, spreadIn: 0.08, pnl: -119, mktPnl: -113 }, { signalAsk: null, entryAsk: 2.0, pnl: -5 }]); assert.deepStrictEqual([f.n, f.slipIn, f.fillMs, f.realMinusMid], [1, 6, 11483, -6]);
// full run on stubs
(async () => {
  const day = '2026-12-09', entryT = new Date(t0).toISOString(), exitT = new Date(t0 + 1800000).toISOString();
  const rows = [{ key: 'rec:' + day, value: { day, orbk: { trades: [{ sym: 'SPY', qty: 5, pnl: -500, inst: 'SPY261209C00728000', entryT, exitT, entryAsk: 2.0, reason: 'premium stop', signalAsk: 1.98, fillInMs: 9000, spreadIn: 0.02, mktPnl: -490 }, { sym: 'QQQ', qty: 1, pnl: 40, inst: 'QQQ261209C00657000', entryT, exitT, entryAsk: 2.0, reason: 'orb target' }] } } }];
  const kv = { bt27p: { rows: Array.from({ length: 50 }, (_, i) => ['SPY', i < 25 ? '2025-05-0' + (1 + i % 9) : '2026-03-02', 600, 0.2, 0.9, 'target', i % 4 === 0 ? 120 : -30]) }, ['path:' + day]: { ['SPY|' + t0]: { t0, pts: [[0, 1.9, 2.0], [60, 0.9, 1.0]] } } };
  let fetched = 0; const ap = async () => { fetched++; return { bars: { SPY261209C00728000: [{ t: new Date(t0).toISOString(), o: 2.0, c: 1.5 }, { t: new Date(t0 + 60000).toISOString(), o: 1.5, c: 0.9 }] } }; };
  const saved = {}; const out = await R(ap, async (k, v) => { saved[k] = v; }, { kget: async k => kv[k] || null, kscan: async () => rows });
  assert.deepStrictEqual([out.forward.trades, out.forward.days, out.forward.perContractTotal, out.forward.premiumStopShare], [2, 1, -60, 0.5]);
  assert.ok(out.partA.all && out.partA.all.n === 2 && out.partA.trainOnly, 'chance check ran, also on train only');
  assert.strictEqual(fetched, 1, 'prints fetched only for the trade with a saved path'); assert.deepStrictEqual([out.b2Summary.trades, out.b2Summary.bidStopFires, out.b2Summary.printStopFires], [1, 1, 1]);
  assert.strictEqual(out.partB2[0].bidStopSec, 60); assert.strictEqual(out.partB2[0].printStopSec, 120); assert.strictEqual(out.b2Summary.printLater, 1, 'prints would stop a minute after the bid');
  assert.ok(/NOT RUN/.test(out.partB), 'Part B is stated as not run');
  const src = fs.readFileSync(path.join(__dirname, '..', 'studies', 'study_orb_reconcile.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''); assert.ok(!/place_|\/v2\/orders|apTrade|rh\(|process\.env|saveRec|kset\(/.test(src.replace(/async function run\(ap, kset, o\)/, '')), 'read-only: no order path, no writes');
  console.log('orb reconcile: all passed');
})().catch(e => { console.error(e); process.exit(1); });
