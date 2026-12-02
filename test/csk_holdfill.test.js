/* cskHoldFill (server.js): LOGGING ONLY. After the close, CSK trades that did not expire (3x stop, manual close) get pnlHold (what the spread would have made held to expiry, natural credit) and holdU. Behaviour under test: stopped trade held-to-expiry value, in-the-money and capped-at-width settle, expired trades untouched, before-close and market-open do nothing, already-filled trades are not recomputed, no bars means no write, nothing else on the trade changes. Mock data, no network, no orders. Run: node test/csk_holdfill.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
function fn(name) {
  let i = SRC.indexOf('async function ' + name + '('); if (i < 0) i = SRC.indexOf('function ' + name + '('); assert.ok(i >= 0, 'missing ' + name);
  let d = 0, j = SRC.indexOf('{', i); for (let k = j; k < SRC.length; k++) { if (SRC[k] === '{') d++; else if (SRC[k] === '}') { d--; if (d === 0) return SRC.slice(i, k + 1); } } throw new Error('unbalanced ' + name);
}
const tests = [], t = (n, f) => tests.push([n, f]);
function make(over) {
  const st = Object.assign({ min: 975, open: false, saves: 0, ensured: [] }, over || {});
  const P = { rec: { day: '2026-12-02' }, bars: st.bars || { QQQ: [{ c: 666.3 }], SPY: [{ c: 740.5 }] } };
  const api = new Function('nowET', 'marketOpen', 'P', 'ensureBars', 'saveRec', fn('cskHoldFill') + '\nreturn cskHoldFill;')(() => ({ min: st.min }), () => st.open, P, async l => { st.ensured.push(l.slice()); }, () => { st.saves++; });
  return { st, P, run: k => api(k) };
}
const trade = (o) => Object.assign({ sym: 'QQQ', exp: '2026-12-02', strike: 670, kl: 672, creditNat: 0.16, pnl: -41, reason: 'stop 3x credit' }, o || {});

t('a stopped spread gets what it would have made held: QQQ 670/672 credit 0.16, close 666.3 -> +16, holdU recorded, pnl untouched', async () => {
  const m = make(), k = { trades: [trade()] }; await m.run(k); assert.strictEqual(k.trades[0].pnlHold, 16); assert.strictEqual(k.trades[0].holdU, 666.3); assert.strictEqual(k.trades[0].pnl, -41); assert.strictEqual(m.st.saves, 1); assert.deepStrictEqual(m.st.ensured[0], ['QQQ']);
});
t('in the money partly, and capped at the width: SPY 740/742 credit 0.55 with close 740.5 -> (0.55-0.5)*100 = 5; close 750 -> (0.55-2)*100 = -145', async () => {
  const a = make(), ka = { trades: [trade({ sym: 'SPY', strike: 740, kl: 742, creditNat: 0.55, reason: 'manual close' })] }; await a.run(ka); assert.strictEqual(ka.trades[0].pnlHold, 5);
  const b = make({ bars: { SPY: [{ c: 750 }] } }), kb = { trades: [trade({ sym: 'SPY', strike: 740, kl: 742, creditNat: 0.55 })] }; await b.run(kb); assert.strictEqual(kb.trades[0].pnlHold, -145);
});
t('expired trades, other days, and already-filled trades are not touched', async () => {
  const m = make(), k = { trades: [trade({ reason: 'expired worthless' }), trade({ exp: '2026-12-01' }), trade({ pnlHold: 99 })] }; await m.run(k);
  assert.strictEqual(k.trades[0].pnlHold, undefined); assert.strictEqual(k.trades[1].pnlHold, undefined); assert.strictEqual(k.trades[2].pnlHold, 99); assert.strictEqual(m.st.saves, 0);
});
t('before 16:01 ET or while the market is open it does nothing', async () => {
  const a = make({ min: 930 }), ka = { trades: [trade()] }; await a.run(ka); assert.strictEqual(ka.trades[0].pnlHold, undefined);
  const b = make({ open: true }), kb = { trades: [trade()] }; await b.run(kb); assert.strictEqual(kb.trades[0].pnlHold, undefined); assert.strictEqual(b.st.ensured.length, 0);
});
t('no bars for the symbol: nothing is written', async () => {
  const m = make({ bars: {} }), k = { trades: [trade()] }; await m.run(k); assert.strictEqual(k.trades[0].pnlHold, undefined);
});
t('wired in: cskManage calls it inside its own try/catch before the open-positions return, and only the two new fields are written', () => {
  const body = fn('cskManage'); assert.ok(/try \{ await cskHoldFill\(k\); \} catch/.test(body)); assert.ok(body.indexOf('cskHoldFill') < body.indexOf('k.open.length) return'));
  const w = fn('cskHoldFill'); assert.deepStrictEqual((w.match(/\bt\.(\w+) = /g) || []).sort(), ['t.holdU = ', 't.pnlHold = ']);
});
(async () => { let ok = 0; for (const [n, f] of tests) { try { await f(); ok++; console.log('ok - ' + n); } catch (e) { console.log('FAIL - ' + n + '\n  ' + ((e && e.stack) || e)); process.exitCode = 1; } } console.log(ok + '/' + tests.length + ' passed'); })();
