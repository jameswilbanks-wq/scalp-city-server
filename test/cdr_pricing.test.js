/* CDR pricing test (src/cdr_pricing.js). Pure functions, no network, no orders. Proves the 2026-12-05 bug: the old close debit (long asks minus short bids) is the NEGATIVE of the entry credit, floors at $0.01 and always passes the 50% profit-target test on the first tick. Run: node test/cdr_pricing.test.js */
'use strict';
const assert = require('assert');
const P = require('../src/cdr_pricing.js');
let pass = 0; const tests = []; const t = (n, f) => tests.push([n, f]);
const NOW = Date.parse('2026-12-04T15:42:12Z'), fresh = '2026-12-04T15:42:00Z';
const ids = { sp: 'SP', lp: 'LP', sc: 'SC', lc: 'LC' }, pos = { instSP: 'SP', instLP: 'LP', instSC: 'SC', instLC: 'LC' };
// realistic wide 4-leg quotes: SPY 727/728 puts, 737/738 calls, a few cents wide each
const q = { SP: { bid_price: 0.2, ask_price: 0.24, updated_at: fresh }, LP: { bid_price: 0.1, ask_price: 0.13, updated_at: fresh }, SC: { bid_price: 0.22, ask_price: 0.26, updated_at: fresh }, LC: { bid_price: 0.12, ask_price: 0.15, updated_at: fresh } };
const OLD_DEBIT = (q, p) => Math.max(0.01, Math.ceil((+q[p.instLP].ask_price + +q[p.instLC].ask_price - +q[p.instSP].bid_price - +q[p.instSC].bid_price) * 100) / 100);

t('entry credit is the natural credit (short bids minus long asks), floored to the cent', () => { assert.strictEqual(P.entryCredit(q, ids), 0.14); });
t('mid credit is the mid-price credit', () => { assert.strictEqual(P.entryCreditMid(q, ids), 0.21, 'mids 0.22+0.24-0.115-0.135'); });
t('close debit buys shorts at the ask and sells longs at the bid', () => { assert.strictEqual(P.closeDebit(q, pos), 0.28, 'asks 0.24+0.26 minus bids 0.10+0.12'); });
t('REGRESSION: on the entry tick the close debit exceeds the entry credit, so neither the 50% profit target nor a fake instant win can fire', () => {
  const credit = P.entryCredit(q, ids), debit = P.closeDebit(q, pos);
  assert.ok(debit > credit, 'debit ' + debit + ' must exceed credit ' + credit); assert.ok(!(debit <= credit * 0.5), 'profit target must not fire on the entry tick');
  assert.ok((debit - credit) * 100 + 20 < 140, 'a few cents of spread cost must not trip the $140 trade stop either');
});
t('the OLD formula fails that test: it floors at 0.01 and fires the profit target immediately (proof the test catches the bug)', () => {
  const credit = P.entryCredit(q, ids), old = OLD_DEBIT(q, pos); assert.strictEqual(old, 0.01); assert.ok(old <= credit * 0.5);
});
t('rounding: debit is rounded UP, credit DOWN, never in our favour; floor stays 0.01 when the market is deep in our favour', () => {
  const z = { SP: { bid_price: 0, ask_price: 0.015, updated_at: fresh }, SC: { bid_price: 0, ask_price: 0.004, updated_at: fresh }, LP: { bid_price: 0.01, ask_price: 0.02, updated_at: fresh }, LC: { bid_price: 0.01, ask_price: 0.02, updated_at: fresh } };
  assert.strictEqual(P.closeDebit(z, pos), 0.01); const y = { SP: { bid_price: 0.2, ask_price: 0.231, updated_at: fresh }, SC: { bid_price: 0.2, ask_price: 0.2, updated_at: fresh }, LP: { bid_price: 0.1, ask_price: 0.11, updated_at: fresh }, LC: { bid_price: 0.1, ask_price: 0.11, updated_at: fresh } };
  assert.strictEqual(P.closeDebit(y, pos), 0.24, '0.431 - 0.2 = 0.231 rounds up to 0.24'); assert.strictEqual(P.entryCredit(y, ids), 0.18, '0.4 - 0.22 = 0.18');
});
t('freshness for entry: all four legs need a sane bid/ask and a recent update', () => {
  assert.strictEqual(P.quotesFreshForEntry(q, ['SP', 'LP', 'SC', 'LC'], NOW, 180000), true);
  assert.strictEqual(P.quotesFreshForEntry(Object.assign({}, q, { LC: { bid_price: 0.2, ask_price: 0.1, updated_at: fresh } }), ['SP', 'LP', 'SC', 'LC'], NOW, 180000), false, 'crossed market');
  assert.strictEqual(P.quotesFreshForEntry(Object.assign({}, q, { LC: { bid_price: 0.1, ask_price: 0.15, updated_at: '2026-12-04T15:00:00Z' } }), ['SP', 'LP', 'SC', 'LC'], NOW, 180000), false, 'stale');
  assert.strictEqual(P.quotesFreshForEntry({}, ['SP'], NOW, 180000), false, 'missing');
});
t('freshness for close checks the fields it reads: shorts need an ask, longs need a bid (a zero bid on a long is allowed)', () => {
  assert.strictEqual(P.quotesFreshForClose(q, pos, NOW, 180000), true);
  const noLongBid = Object.assign({}, q, { LP: { bid_price: 0, ask_price: 0.02, updated_at: fresh } }); assert.strictEqual(P.quotesFreshForClose(noLongBid, pos, NOW, 180000), true);
  assert.strictEqual(P.quotesFreshForClose(Object.assign({}, q, { SP: { bid_price: 0.2, updated_at: fresh } }), pos, NOW, 180000), false, 'short with no ask');
  const noBidField = Object.assign({}, q, { LC: { ask_price: 0.15, updated_at: fresh } }); assert.strictEqual(P.quotesFreshForClose(noBidField, pos, NOW, 180000), true, 'long with no bid field: valued at 0');
  assert.strictEqual(P.closeDebit(noBidField, pos), 0.4, 'asks 0.24+0.26 minus long bids 0.10 and 0 (missing)'); assert.ok(P.closeDebit(noBidField, pos) > P.closeDebit(q, pos), 'conservative: higher debit than with a bid');
  assert.strictEqual(P.quotesFreshForClose(Object.assign({}, q, { LC: { ask_price: 'x', bid_price: 'y', updated_at: fresh } }), pos, NOW, 180000), false, 'garbage quote');
  assert.strictEqual(P.quotesFreshForClose(Object.assign({}, q, { SC: { bid_price: 0.2, ask_price: 0.3, updated_at: '2026-12-04T15:00:00Z' } }), pos, NOW, 180000), false, 'stale');
});
(async () => { for (const [n, f] of tests) { try { await f(); pass++; console.log('ok  ' + n); } catch (e) { console.log('FAIL ' + n + '\n  ' + (e && e.message)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
