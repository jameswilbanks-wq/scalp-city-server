/* Wheel scoreboard card (James 2026-12-04: "we need a scoreboard for this one also"): display only. Server wheelOut() turns the kv `wheelk` snapshot into safe numbers; deck.html has the card ids and JS. Run: node test/wheel_scoreboard.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'deck.html'), 'utf8'), SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), tests = [], t = (n, f) => tests.push([n, f]);
function cut(src, name) { const i = src.indexOf('function ' + name + '('); assert.ok(i >= 0, name); let d = 0; for (let k = src.indexOf('{', i); k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}' && --d === 0) return src.slice(i, k + 1); } throw new Error('unbalanced'); }
const wheelOut = w => new Function('WHEELK', cut(SRV, 'wheelOut') + '\nreturn wheelOut();')(w);
t('no snapshot: off, empty lists, no crash', () => { const o = wheelOut(null); assert.strictEqual(o.on, false); assert.deepStrictEqual(o.open, []); assert.deepStrictEqual(o.closed, []); });
t('snapshot is copied as numbers and trimmed; junk becomes null, long text is cut', () => {
  const o = wheelOut({ state: 'x'.repeat(200), updated: '2026-12-04T19:00:00Z', acct: '999979.37', start: 1000000, premium: 'abc', open: [{ desc: 'SPY 733P', entry: 3.09, mark: 3.89, pl: -80, exp: '2026-12-04' }], closed: [{ desc: 'c', pnl: 12.345, day: '2026-12-07' }] });
  assert.strictEqual(o.on, true); assert.strictEqual(o.state.length, 60); assert.strictEqual(o.acct, 999979.37); assert.strictEqual(o.premium, null); assert.strictEqual(o.open[0].pl, -80); assert.strictEqual(o.closed[0].pnl, 12.35);
});
t('wheelOut is display only: no fetch, order, kset or network words', () => { const b = cut(SRV, 'wheelOut'); assert.ok(!/fetch|order|kset|ap\(|place|POST/i.test(b), b); assert.ok(/kget\('wheelk'\)/.test(SRV)); assert.ok(!/kset\('wheelk'/.test(SRV), 'the server never writes wheelk'); });
t('deck page has the wheel card ids and the page code writes every one of them', () => {
  ['t3W', 't3WSt', 't3WP', 't3WAc', 't3WCo', 't3WEn', 't3WCy', 't3WPr', 't3WUp'].forEach(id => { assert.ok(HTML.includes('id="' + id + '"'), id); if (id !== 't3W') assert.ok(HTML.includes("$('" + id + "')"), 'unused ' + id); });
  assert.ok(/out\.wheel = wheelOut\(\)/.test(SRV)); assert.ok(/if \(!cfg\.guest\) \{[^\n]*out\.wheel/.test(SRV), 'James-only block');
});
const money = (n, sign) => (n < 0 ? '-' : sign && n > 0 ? '+' : '') + '$' + Math.abs(Math.round(n)).toLocaleString('en-US');
const card = S => { const el = {}, $ = id => el[id] || (el[id] = { id, textContent: '', className: '' }); new Function('S', '$', 'money', cut(HTML, 'wheelCard') + '\nwheelCard();')(S, $, money); return el; };
const SNAP = { on: true, state: 'drill', updated: '2026-12-05T07:46:39Z', acct: 999826.38, start: 1000000, premium: 1193, closed: [], open: [{ pl: -492, desc: 'SPY 100 shares' }, { pl: 15, desc: 'SPY 12-31 713 put' }] };
t('wheel headline is the account change versus start (James 2026-12-05): his snapshot shows -$174, not the open-only -$477, and the gap is its own line', () => {
  const e = card({ wheel: SNAP }); assert.strictEqual(e.t3WP.textContent, '-$174'); assert.strictEqual(e.t3WP.className, 'pn num dn'); assert.strictEqual(e.t3WCo.textContent, '$0 / -$477'); assert.strictEqual(e.t3WEn.textContent, '+$303');
  assert.strictEqual(e.t3WAc.textContent, '$999,826 (start $1,000,000)'); assert.strictEqual(e.t3WPr.textContent, '+$1,193'); assert.strictEqual(e.t3WUp.textContent, '2026-12-05 07:46'); assert.strictEqual(e.t3WCy.textContent, '2 · 0');
});
t('wheel card falls back to the old open + closed number when the snapshot has no account figure; off shows dashes; a gain is green', () => {
  const a = card({ wheel: Object.assign({}, SNAP, { acct: null }) }); assert.strictEqual(a.t3WP.textContent, '-$477'); assert.strictEqual(a.t3WEn.textContent, '--'); assert.strictEqual(a.t3WAc.textContent, '--');
  assert.strictEqual(card({ wheel: Object.assign({}, SNAP, { on: false }) }).t3WP.textContent, '--'); const g = card({ wheel: Object.assign({}, SNAP, { acct: 1000250 }) }); assert.strictEqual(g.t3WP.textContent, '+$250'); assert.strictEqual(g.t3WP.className, 'pn num up'); assert.doesNotThrow(() => card({}));
});
t('wheel card assumes no fees (Moomoo charges none on options): no fee arithmetic in the code, and display only', () => {
  const b = cut(HTML, 'wheelCard'); assert.ok(!/fee/i.test(b.replace(/\/\*[\s\S]*?\*\//g, '')), 'no fee arithmetic'); assert.ok(!/fetch|call\(|POST|innerHTML|localStorage/.test(b)); assert.ok(/wheelCard\(\); \/\* WHEEL card/.test(HTML));
});
(async () => { let f = 0; for (const [n, fn] of tests) { try { await fn(); console.log('ok -', n); } catch (e) { f++; console.log('FAIL -', n, '\n   ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n    ') : e); } } console.log(f ? 'FAILED ' + f : 'all passed (' + tests.length + ')'); process.exit(f ? 1 : 0); })();
