// Open CSK spreads show a profit/loss in "Other books" (display only). Runs the real deckOthers from server.js.
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const m = src.match(/function deckOthers\(r\) \{[\s\S]*?\r?\n\}/);
assert.ok(m, 'deckOthers not found');
const ob = src.match(/const OTHER_BOOKS = [^\n]*/)[0];
const deckOthers = new Function('CRY', 'cryOpenPl', 'CRD', 'crdOpenPl', ob + '\n' + m[0] + '; return deckOthers;')({ state: () => null }, () => null, { state: () => null }, () => null); // the crypto book has no open position in these cases
const spread = (sym, creditNat, live) => ({ sym, ks: 742, kl: 744, t0: 1, creditNat, live });
const out = deckOthers({ csk: { open: [
  spread('SPY', 0.19, { closeNat: 0.21, closeMid: 0.16, t: 5 }),
  spread('QQQ', 0.29, { closeNat: 0.10, closeMid: 0.09, t: 6 }),
  spread('IWM', 0.20, undefined)
] } });
assert.strictEqual(out[0].pl, -2, 'a loss: sold for 0.19, 0.21 to buy back');
assert.strictEqual(out[1].pl, 19, 'a gain');
assert.strictEqual(out[2].pl, null, 'no quote yet means blank, not zero');
assert.strictEqual(out[0].plAt, 5);
// 2026-12-05: contracts are passed through (ORB is 5 contracts) so the deck can show P&L times qty
const q5 = deckOthers({ orbk: { open: [{ sym: 'SPY', type: 'call', strike: 600, t0: 1, entryAsk: 1, qty: 5, live: { bid: 1.2 } }] }, x9k: { open: [{ sym: 'QQQ', type: 'put', strike: 500, t0: 2, entryAsk: 1, live: { bid: 1 } }] }, pos: { sym: 'IWM', type: 'call', strike: 200, t0: 3, entryAsk: 1, qty: 2, live: { bid: 1 } } });
assert.strictEqual(q5.find(x => x.book === 'orb').qty, 5); assert.ok(/x5$/.test(q5.find(x => x.book === 'orb').desc)); assert.strictEqual(q5.find(x => x.book === 'x9').qty, 1); assert.ok(!/ x\d/.test(q5.find(x => x.book === 'x9').desc), 'single contract: no suffix'); assert.strictEqual(q5.find(x => x.book === 'main').qty, 2);
// same formula as the journal row written on close
assert.ok(src.includes('const k = P.rec.csk, pnl = Math.round((p.creditNat - costNat) * 10000) / 100'), 'cskClose formula changed; check deckOthers matches');
console.log('deck_others: all checks passed');
