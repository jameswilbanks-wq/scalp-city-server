/* ORB15-2 scoreboard card (James 2026-12-10: "make sure and add scoreboard cards for any new book"). DISPLAY ONLY.
   Proves the server payload orb2Out (server.js) and the page function orb2Score (public/deck.html): numbers match the orb2k journal, one line per model, skip reasons shown, James-only wiring, no order/save code. Run: node test/orb2_card.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'deck.html'), 'utf8'), SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), tests = [], t = (n, f) => tests.push([n, f]);
function cut(src, name) { const i = src.indexOf('function ' + name + '('); assert.ok(i >= 0, name); let d = 0; for (let k = src.indexOf('{', i); k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}') { d--; if (d === 0) return src.slice(i, k + 1); } } throw new Error('unbalanced ' + name); }
const money = (n, sign) => (n < 0 ? '-' : sign && n > 0 ? '+' : '') + '$' + Math.abs(Math.round(n)).toLocaleString('en-US'), cls = n => n > 0 ? 'up' : n < 0 ? 'dn' : 'flat';
const out = (r, o) => { o = o || {}; const ctx = { ORB2_ON: o.on !== false, Orb15B: { models: { momentum5: 1, retest_am: 1, retest_pm: 1, sweep: 1, rejection: 1 } }, nowET: () => ({ day: '2026-12-10', min: o.min === undefined ? 590 : o.min }), marketOpen: () => o.open !== false }; return JSON.parse(JSON.stringify(vm.runInNewContext(cut(SRV, 'orb2Out') + '\norb2Out(r)', Object.assign(ctx, { r })))); };
const OPEN = { model: 'retest_am', sym: 'QQQ', type: 'call', strike: 620, qty: 1, entryAsk: 1.8, stopU: 618.5, tgtU: 620.5, beT: 1, t0: 1, live: { bid: 2.1, ask: 2.14, t: 5 } };
t('states: waits for the open, forming, watching, window over, off, stopped', () => {
  assert.strictEqual(out(null, { min: 480, open: false }).state, 'waits for the open'); assert.strictEqual(out({}, { min: 575 }).state, 'range forming, first signals from 9:45'); assert.strictEqual(out({}).state, 'watching for slide setups');
  assert.strictEqual(out({}, { min: 916 }).state, 'window over'); assert.strictEqual(out({}, { on: false }).state, 'off'); assert.strictEqual(out({ shut: 'x' }).state, 'stopped for today (x)');
  assert.deepStrictEqual(out(null, { min: 480, open: false }).models.map(m => m.model), ['momentum', 'momentum5', 'retest_am', 'retest_pm', 'sweep', 'rejection']);
});
t('open 1-lot: P&L = (bid - entry ask) x 100, no quote gives null; closed rows keep the model; per-model taken, skipped, P&L and last skip reason', () => {
  const tr = [{ model: 'sweep', sym: 'SPY', type: 'put', strike: 700, pnl: -35, reason: 'stop', exitT: 'x' }, { model: 'momentum', sym: 'QQQ', type: 'call', strike: 600, pnl: 60, reason: 'orb target' }];
  const r = out({ orb2k: { open: [OPEN], trades: tr, pnl: 25, done: { 'QQQ:retest_am': true, 'SPY:sweep': true, 'QQQ:momentum': true, 'SPY:momentum': true, 'SPY:rejection': true } }, signals: [{ trig: 'orb2', action: 'skipped', why: 'orb15-2 momentum: break volume 10 under the opening range volume 99' }, { trig: 'orb2', action: 'skipped', why: 'orb15-2 rejection: no usable stop distance' }, { trig: 'x9', action: 'skipped', why: 'orb15-2 momentum: not ours' }] });
  assert.strictEqual(r.open[0].pl, 30); assert.strictEqual(r.open[0].desc, 'QQQ 620C x1'); assert.strictEqual(r.open[0].model, 'retest_am'); assert.strictEqual(r.pnl, 25); assert.strictEqual(r.closed[0].model, 'sweep');
  const m = Object.fromEntries(r.models.map(x => [x.model, x])); assert.deepStrictEqual([m.momentum.taken, m.momentum.skipped, m.momentum.pnl], [1, 1, 60]); assert.ok(/volume 10/.test(m.momentum.why)); assert.deepStrictEqual([m.sweep.taken, m.sweep.skipped, m.sweep.pnl], [1, 0, -35]); assert.deepStrictEqual([m.rejection.taken, m.rejection.skipped], [0, 1]); assert.deepStrictEqual([m.retest_am.taken, m.retest_am.skipped], [1, 0]);
  assert.strictEqual(out({ orb2k: { open: [Object.assign({}, OPEN, { live: undefined })], trades: [], pnl: 0, done: {} } }).open[0].pl, null);
});
const page = S => { const el = {}, $ = id => el[id] || (el[id] = { id, textContent: '', className: '', style: {} }); new Function('S', '$', 'money', 'cls', cut(HTML, 'orb2Score') + '\norb2Score();')(S, $, money, cls); return el; };
t('page card: totals, open, closed, win rate, model line, open-trade line; no payload hides it', () => {
  const e = page({ orb2: { on: true, state: 'watching for slide setups', qty: 1, models: [{ model: 'momentum', taken: 1, skipped: 1, pnl: 60, why: 'orb15-2 momentum: low volume' }, { model: 'sweep', taken: 0, skipped: 0, pnl: 0, why: '' }], open: [{ model: 'retest_am', desc: 'QQQ 620C x1', entry: 1.8, bid: 2.1, pl: 30, stopU: 618.5, tgtU: 620.5, be: true }], closed: [{ pnl: -35 }, { pnl: 60 }] } });
  assert.strictEqual(e.orb2Score.style.display, ''); assert.strictEqual(e.o2Total.textContent, '+$55'); assert.strictEqual(e.o2Open.textContent, '+$30'); assert.strictEqual(e.o2Real.textContent, '+$25'); assert.strictEqual(e.o2Win.textContent, '50%'); assert.strictEqual(e.o2RealS.textContent, '2 trades');
  assert.ok(/momentum: 1 taken \(\+\$60 closed\), 1 skipped \(low volume\)/.test(e.o2Models.textContent) && /sweep: 0 taken, 0 skipped/.test(e.o2Models.textContent)); assert.ok(/retest_am QQQ 620C x1: in at \$1\.80, bid \$2\.10, \+\$30/.test(e.o2List.textContent)); assert.ok(/UNTESTED/.test(e.o2State.textContent));
  assert.strictEqual(page({}).orb2Score.style.display, 'none');
});
t('wiring: James-only payload, card markup, call on the James-only branch, Books-page card, no order or save code in either function', () => {
  assert.ok(/if\(!GUEST\)\{autoScore\(\);cskScore\(\);orbScore\(\);orb2Score\(\);gfdScore\(\);exhScore\(\);cryScore\(\);crdScore\(\);auto2Score\(\);runTotals\(\)\}/.test(HTML)); assert.ok(/id="orb2Score"/.test(HTML) && ['o2Total', 'o2Open', 'o2Real', 'o2Win', 'o2Models', 'o2List', 'o2State'].every(i => HTML.includes('id="' + i + '"')));
  assert.ok(/if \(!cfg\.guest\) \{[^\n]*out\.orb2 = orb2Out\(r\)/.test(SRV)); assert.ok(/\['t3O2','orb2','ORB15-2',B\.orb2/.test(HTML)); assert.ok(/orb2: one\('orb2k'\)/.test(SRV));
  for (const f of [cut(SRV, 'orb2Out'), cut(HTML, 'orb2Score')]) assert.ok(!/saveRec|kset|apTrade|alpacaBuy|alpacaSell|\.push\(|closePaper|exitReason|fetch\(/.test(f), 'display only');
});
(async () => { let pass = 0; for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.error('FAIL ' + n + '\n' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
