/* AUTO v2 scoreboard card (James 2026-12-10: "i noticed we don't have a scoreboard card for auto v2. build and push"). DISPLAY ONLY.
   Proves the server payload auto2Out (server.js) and the page function auto2Score (public/deck.html): numbers match the auto2k journal, James-only wiring, Books-page card, no order/save code. Run: node test/auto2_card.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'deck.html'), 'utf8'), SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), tests = [], t = (n, f) => tests.push([n, f]);
function cut(src, name) { const i = src.indexOf('function ' + name + '('); assert.ok(i >= 0, name); let d = 0; for (let k = src.indexOf('{', i); k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}') { d--; if (d === 0) return src.slice(i, k + 1); } } throw new Error('unbalanced ' + name); }
const money = (n, sign) => (n < 0 ? '-' : sign && n > 0 ? '+' : '') + '$' + Math.abs(Math.round(n)).toLocaleString('en-US'), cls = n => n > 0 ? 'up' : n < 0 ? 'dn' : 'flat';
const out = (r, o) => { o = o || {}; const ctx = { BOOK_ON: o.on !== false, nowET: () => ({ day: '2026-12-10', min: 600 }), marketOpen: () => o.open !== false, r }; return JSON.parse(JSON.stringify(vm.runInNewContext(cut(SRV, 'auto2Out') + '\nauto2Out(r)', ctx))); };
const OPEN = { sym: 'SPY', type: 'call', strike: 700, qty: 1, entryAsk: 1.5, t0: 1, live: { bid: 1.8, ask: 1.82, t: 5 } };
t('states: off on the server, off today (Auto switch), stopped, in a trade, closed, watching', () => {
  assert.strictEqual(out({}, { on: false }).state, 'off on the server'); assert.strictEqual(out({}).state, 'off today (follows the Auto switch)'); assert.strictEqual(out({ autoOn: true, shut: 'x' }).state, 'stopped for today (x)');
  assert.strictEqual(out({ autoOn: true, auto2k: { open: [OPEN], trades: [], pnl: 0 } }).state, 'in a trade'); assert.strictEqual(out({ autoOn: true }, { open: false }).state, 'market closed'); assert.strictEqual(out({ autoOn: true }).state, 'watching the book'); assert.strictEqual(out(null).state, 'off today (follows the Auto switch)');
});
t('payload: open P&L = (bid - entry ask) x 100 x qty, no quote gives null, closed rows and journal total, last note', () => {
  const r = out({ autoOn: true, auto2k: { open: [OPEN, Object.assign({}, OPEN, { qty: 2, live: undefined })], trades: [{ sym: 'QQQ', type: 'put', strike: 600, pnl: -35, reason: 'stop', exitT: 'x' }], pnl: -35, notes: [{ text: 'old' }, { text: 'skipped: book against the signal' }] } });
  assert.strictEqual(r.open[0].pl, 30); assert.strictEqual(r.open[0].desc, 'SPY 700C x1'); assert.strictEqual(r.open[1].pl, null); assert.strictEqual(r.open[1].desc, 'SPY 700C x2'); assert.strictEqual(r.closed[0].desc, 'QQQ 600P'); assert.strictEqual(r.closed[0].pnl, -35); assert.strictEqual(r.pnl, -35); assert.strictEqual(r.note, 'skipped: book against the signal');
});
const page = S => { const el = {}, $ = id => el[id] || (el[id] = { id, textContent: '', className: '', style: {} }); new Function('S', '$', 'money', 'cls', cut(HTML, 'auto2Score') + '\nauto2Score();')(S, $, money, cls); return el; };
t('page card: totals, open, closed, win rate, note, open-trade line; no payload hides it', () => {
  const e = page({ auto2: { on: true, state: 'watching the book', note: 'skipped: x', open: [{ desc: 'SPY 700C x1', entry: 1.5, bid: 1.8, pl: 30 }, { desc: 'QQQ 600P x1', entry: 1, bid: null, pl: null }], closed: [{ pnl: -35 }, { pnl: 60 }] } });
  assert.strictEqual(e.auto2Score.style.display, ''); assert.strictEqual(e.a2Total.textContent, '+$55'); assert.strictEqual(e.a2Open.textContent, '+$30'); assert.strictEqual(e.a2Real.textContent, '+$25'); assert.strictEqual(e.a2Win.textContent, '50%'); assert.strictEqual(e.a2RealS.textContent, '2 trades'); assert.strictEqual(e.a2OpenS.textContent, '2 positions, 1 waiting for a price');
  assert.ok(/Last note: skipped: x/.test(e.a2Note.textContent)); assert.ok(/SPY 700C x1: in at \$1\.50, bid \$1\.80, \+\$30/.test(e.a2List.textContent) && /bid waiting, --/.test(e.a2List.textContent)); assert.strictEqual(page({}).auto2Score.style.display, 'none');
});
t('wiring: James-only payload, card markup, call on the James-only branch, Books-page card, no order or save code in either function', () => {
  assert.ok(/if\(!GUEST\)\{autoScore\(\);cskScore\(\);orbScore\(\);orb2Score\(\);gfdScore\(\);exhScore\(\);cryScore\(\);crdScore\(\);auto2Score\(\);runTotals\(\)\}/.test(HTML)); assert.ok(/id="auto2Score"/.test(HTML) && ['a2Total', 'a2Open', 'a2Real', 'a2Win', 'a2Note', 'a2List', 'a2State'].every(i => HTML.includes('id="' + i + '"')));
  assert.ok(/if \(!cfg\.guest\) \{[^\n]*out\.auto2 = auto2Out\(r\)/.test(SRV)); assert.ok(/\['t3V2','v2','AUTO v2',B\.v2/.test(HTML)); assert.ok(/v2: one\('auto2k'\)/.test(SRV));
  for (const f of [cut(SRV, 'auto2Out'), cut(HTML, 'auto2Score')]) assert.ok(!/saveRec|kset|apTrade|alpacaBuy|alpacaSell|\.push\(|closePaper|exitReason|fetch\(/.test(f), 'display only');
});
(async () => { let pass = 0; for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.error('FAIL ' + n + '\n' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
