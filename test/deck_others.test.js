// Open CSK spreads show a profit/loss in "Other books" (display only). Runs the real deckOthers from server.js.
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const m = src.match(/function deckOthers\(r\) \{[\s\S]*?\r?\n\}/);
assert.ok(m, 'deckOthers not found');
const deckOthers = new Function(m[0] + '; return deckOthers;')();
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
// same formula as the journal row written on close
assert.ok(src.includes('const k = P.rec.csk, pnl = Math.round((p.creditNat - costNat) * 10000) / 100'), 'cskClose formula changed; check deckOthers matches');
console.log('deck_others: all checks passed');
