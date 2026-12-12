/* Exhaustion (EXH) scoreboard card (CLAUDE.md: every new paper book gets a deck card and a Books card with its own card test; shape of test/gfd_card.test.js).
   Module under test: exhOut in server.js and exhScore in public/deck.html. Display only. Run: node test/exh_card.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'deck.html'), 'utf8'), SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), tests = [], t = (n, f) => tests.push([n, f]);
function cut(src, name) { const i = src.indexOf('function ' + name + '('); assert.ok(i >= 0, name); let d = 0; for (let k = src.indexOf('{', i); k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}') { d--; if (d === 0) return src.slice(i, k + 1); } } throw new Error('unbalanced ' + name); }
const Exh = require('../src/exh.js');
const money = (n, sign) => (n < 0 ? '-' : sign && n > 0 ? '+' : '') + '$' + Math.abs(Math.round(n)).toLocaleString('en-US'), cls = n => n > 0 ? 'up' : n < 0 ? 'dn' : 'flat';
const out = (r, o) => { o = o || {}; const ctx = { Exh, EXH_ON: o.on !== false, nowET: () => ({ min: o.min === undefined ? 650 : o.min }), marketOpen: () => o.open !== false, r }; return JSON.parse(JSON.stringify(vm.runInNewContext(cut(SRV, 'exhOut') + '\nexhOut(r)', ctx))); };
const OPEN = { sym: 'SPY', type: 'put', strike: 700, entryAsk: 1.5, t0: 1, live: { bid: 1.8, ask: 1.82, t: 5 } };
t('states: waits, first setups from 10:15, watching, window over, off, stopped, in a trade', () => {
  assert.strictEqual(out(null, { min: 480, open: false }).state, 'waits for the open'); assert.strictEqual(out({}, { min: 575 }).state, 'first setups from 10:15'); assert.strictEqual(out({}).state, 'watching for an exhaustion candle');
  assert.strictEqual(out({}, { min: 900 }).state, 'window over'); assert.strictEqual(out({}, { on: false }).state, 'off'); assert.strictEqual(out({ shut: 'x' }).state, 'stopped for today (x)'); assert.strictEqual(out({ exhk: { open: [OPEN], trades: [], pnl: 0 } }).state, 'in a trade'); assert.strictEqual(out({}, { min: 1000, open: false }).state, 'market closed');
});
t('payload: open P&L = (bid - entry ask) x 100, no quote gives null, closed rows, watch line, count taken', () => {
  const r = out({ exhk: { open: [OPEN], trades: [{ sym: 'QQQ', type: 'call', strike: 600, pnl: -30, reason: 'stop', exitT: 'x' }], pnl: -30, st: { SPY: { stage: 'ready' }, QQQ: { stage: 'watching', why: 'the stop is 0.4 away, over 0.30% of price' } } } });
  assert.strictEqual(r.open[0].pl, 30); assert.strictEqual(r.open[0].desc, 'SPY 700P x1'); assert.strictEqual(r.closed[0].desc, 'QQQ 600C'); assert.strictEqual(r.pnl, -30); assert.strictEqual(r.taken, 2); assert.ok(/SPY ready/.test(r.watch) && /QQQ watching \(the stop is/.test(r.watch));
  assert.strictEqual(out({ exhk: { open: [Object.assign({}, OPEN, { live: undefined })], trades: [], pnl: 0 } }).open[0].pl, null);
});
const page = S => { const el = {}, $ = id => el[id] || (el[id] = { id, textContent: '', className: '', style: {} }); new Function('S', '$', 'money', 'cls', cut(HTML, 'exhScore') + '\nexhScore();')(S, $, money, cls); return el; };
t('page card: totals, open, closed, win rate, watch line, open-trade line; no payload hides it', () => {
  const e = page({ exh: { on: true, state: 'watching for an exhaustion candle', qty: 1, watch: 'SPY ready', open: [{ desc: 'SPY 700P x1', entry: 1.5, bid: 1.8, pl: 30 }], closed: [{ pnl: -35 }, { pnl: 60 }] } });
  assert.strictEqual(e.exhScore.style.display, ''); assert.strictEqual(e.exTotal.textContent, '+$55'); assert.strictEqual(e.exOpen.textContent, '+$30'); assert.strictEqual(e.exReal.textContent, '+$25'); assert.strictEqual(e.exWin.textContent, '50%'); assert.strictEqual(e.exRealS.textContent, '2 trades');
  assert.ok(/Watching: SPY ready/.test(e.exLv.textContent)); assert.ok(/SPY 700P x1: in at \$1\.50, bid \$1\.80, \+\$30/.test(e.exList.textContent)); assert.ok(/UNTESTED/.test(e.exState.textContent));
  assert.strictEqual(page({}).exhScore.style.display, 'none');
});
t('wiring: James-only payload, deck card ids, page call, Books-page card, display-only functions', () => {
  assert.ok(/exhScore\(\);cryScore\(\);crdScore\(\);auto2Score\(\)/.test(HTML)); assert.ok(['exhScore', 'exTotal', 'exOpen', 'exReal', 'exWin', 'exLv', 'exList', 'exState'].every(i => HTML.includes('id="' + i + '"')));
  assert.ok(/if \(!cfg\.guest\) \{[^\n]*out\.exh = exhOut\(r\)/.test(SRV)); assert.ok(/\['t3EX','exh','Exhaustion',B\.exh/.test(HTML));
  for (const f of [cut(SRV, 'exhOut'), cut(HTML, 'exhScore')]) assert.ok(!/saveRec|kset|apTrade|alpacaBuy|alpacaSell|\.push\(|closePaper|exitReason|fetch\(/.test(f), 'display only');
});
(async () => { let pass = 0; for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.error('FAIL ' + n + '\n' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
