/* Crypto (CRY) scoreboard card (CLAUDE.md: every new paper book gets a deck card and a Books card with its own card test; shape of test/exh_card.test.js).
   Module under test: cryOut, cryBook, cryOpenPl in server.js and cryScore in public/deck.html. Display only. Run: node test/cry_card.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'deck.html'), 'utf8'), SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), tests = [], t = (n, f) => tests.push([n, f]);
function cut(src, name) { const i = src.indexOf('function ' + name + '('); assert.ok(i >= 0, name); let d = 0; for (let k = src.indexOf('{', i); k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}') { d--; if (d === 0) return src.slice(i, k + 1); } } throw new Error('unbalanced ' + name); }
const Cry = require('../src/cry.js');
const money = (n, sign) => (n < 0 ? '-' : sign && n > 0 ? '+' : '') + '$' + Math.abs(Math.round(n)).toLocaleString('en-US'), cls = n => n > 0 ? 'up' : n < 0 ? 'dn' : 'flat';
const NOWMS = Date.UTC(2026, 11, 12, 12);
const run = (st, o, expr) => { o = o || {}; const ctx = { Cry, CRY_ON: o.on !== false, CRY_REAL: o.real !== false, CRY: { state: () => st }, cryErr: o.err || '', Date: class extends Date { static now() { return NOWMS; } } }; return JSON.parse(JSON.stringify(vm.runInNewContext(cut(SRV, 'cryOpenPl') + cut(SRV, 'cryOut') + cut(SRV, 'cryBook') + '\n' + expr, ctx))); };
const base = () => Object.assign(Cry.fresh(), { dayKey: '2026-12-12' });
const POS = { sym: 'BTC/USD', qty: 0.01, entry: 48000, stop: 46000, t0: 1, live: { bid: 49000, ask: 49010, t: 5 } };
t('states: starting, off, watching, in a trade, emergency stop, paused', () => {
  assert.strictEqual(run(null, {}, 'cryOut()').state, 'starting'); assert.strictEqual(run(base(), { on: false }, 'cryOut()').state, 'off'); assert.strictEqual(run(base(), {}, 'cryOut()').state, 'watching for a 4-hour breakout');
  const a = base(); a.open.push(POS); assert.strictEqual(run(a, {}, 'cryOut()').state, 'in a trade'); const h = base(); h.halted = 'drawdown 5.2%'; assert.ok(/^EMERGENCY STOP/.test(run(h, {}, 'cryOut()').state));
  const p = base(); p.losses = 3; p.pausedDay = '2026-12-12'; assert.ok(/paused after 3 losses/.test(run(p, {}, 'cryOut()').state));
});
t('payload: open P&L is net of both fees and slip as if closed at the bid; no quote gives null; totals and today; watch line', () => {
  const s = base(); s.open.push(POS); s.trades.push({ sym: 'ETH/USD', qty: 1, pnl: -7.5, reason: 'stop', exitT: NOWMS - 3600000 }, { sym: 'ETH/USD', qty: 1, pnl: 3, reason: 'trail', exitT: NOWMS - 3 * 86400000 });
  s.st = { 'BTC/USD': { why: 'no breakout (close 1 under the 20-bar high 2)' } }; const o = run(s, {}, 'cryOut()'), px = 49000 * (1 - Cry.K.SLIP), want = Math.round((0.01 * (px - 48000) - 0.01 * (48000 + px) * Cry.K.FEE) * 100) / 100;
  assert.strictEqual(o.open[0].pl, want); assert.strictEqual(o.pnl, -4.5); assert.strictEqual(o.today, -7.5); assert.strictEqual(o.taken, 3); assert.ok(/BTC\/USD: no breakout/.test(o.watch));
  const n = base(); n.open.push(Object.assign({}, POS, { live: undefined })); assert.strictEqual(run(n, {}, 'cryOut()').open[0].pl, null);
  const b = run(s, {}, 'cryBook()'); assert.strictEqual(b.pnl, -4.5); assert.strictEqual(b.open, 1); assert.strictEqual(b.wins, 1); assert.strictEqual(b.n, 2); assert.strictEqual(b.openPl, want);
});
t('open trades: an open crypto position is listed on the deck with its net P&L, label and the sym the Close button sends; none when flat', () => {
  const st = base(); st.open.push(Object.assign({}, POS, { real: true }));
  const rows = st2 => JSON.parse(JSON.stringify(vm.runInNewContext(cut(SRV, 'cryOpenPl') + cut(SRV, 'deckOthers') + '\ndeckOthers(r)', { Cry, OTHER_BOOKS: [], CRY: { state: () => st2 }, CRD: { state: () => null }, crdOpenPl: () => null, r: {} })));
  const r = rows(st); assert.strictEqual(r.length, 1); assert.strictEqual(r[0].book, 'cry'); assert.strictEqual(r[0].label, 'Crypto 4h'); assert.strictEqual(r[0].sym, 'BTC/USD'); assert.ok(/BTC\/USD 0\.01/.test(r[0].desc) && !/simulated/.test(r[0].desc)); assert.ok(r[0].pl > 0 && Number.isFinite(r[0].pl));
  assert.strictEqual(rows(base()).length, 0); const sim = base(); sim.open.push(POS); assert.ok(/simulated/.test(rows(sim)[0].desc));
});
const page = S => { const el = {}, $ = id => el[id] || (el[id] = { id, textContent: '', className: '', style: {} }); new Function('S', '$', 'money', 'cls', 'cryBtn', cut(HTML, 'cryScore') + '\ncryScore();')(S, $, money, cls, () => {}); return el; };
t('page card: totals, today, open, win rate, honest label; no payload hides it', () => {
  const e = page({ cry: { on: true, state: 'watching for a 4-hour breakout', equity: 2010, pnl: 15, today: -5, watch: 'BTC/USD: no breakout', open: [{ desc: 'BTC/USD 0.01', entry: 48000, bid: 49000, pl: 8, stop: 46000 }], closed: [{ pnl: -5 }, { pnl: 20 }] } });
  assert.strictEqual(e.cryScore.style.display, ''); assert.strictEqual(e.cyTotal.textContent, '+$23'); assert.strictEqual(e.cyToday.textContent, '-$5'); assert.strictEqual(e.cyOpen.textContent, '+$8'); assert.strictEqual(e.cyWin.textContent, '50%'); assert.ok(/equity \$2,010/.test(e.cyEq.textContent));
  assert.ok(/NO PROVEN EDGE/.test(e.cyState.textContent)); assert.ok(/Watching: BTC\/USD/.test(e.cyLv.textContent)); assert.ok(/BTC\/USD 0\.01: in at \$48000\.00/.test(e.cyList.textContent)); assert.strictEqual(page({}).cryScore.style.display, 'none');
});
t('wiring: James-only payload, deck card ids, page call, Books-page card, roster line, loop 24/7, display-only functions, no order code anywhere in the crypto block', () => {
  assert.ok(/if \(!cfg\.guest\) \{[^\n]*out\.cry = cryOut\(\)/.test(SRV)); assert.ok(/exhScore\(\);cryScore\(\);crdScore\(\);auto2Score\(\)/.test(HTML)); assert.ok(['cryScore', 'cyTotal', 'cyToday', 'cyOpen', 'cyWin', 'cyLv', 'cyList', 'cyState', 'cyEq'].every(i => HTML.includes('id="' + i + '"')));
  assert.ok(/\['t3CR','cry','Crypto 4h',B\.cry/.test(HTML)); assert.ok(/cry: cryBook\(\)/.test(SRV)); assert.ok(/\['cry', 'Crypto 4h', CRY_ON, 'switched off \(CRY=0\)'\]/.test(SRV)); assert.ok(/setInterval\(\(\) => \{ cryLoop\(\); \}, 20000\)/.test(SRV));
  for (const f of [cut(SRV, 'cryOut'), cut(SRV, 'cryBook'), cut(SRV, 'cryOpenPl'), cut(HTML, 'cryScore')]) assert.ok(!/saveRec|kset|apTrade|alpacaBuy|alpacaSell|\.push\(|fetch\(/.test(f), 'display only');
  const blk = SRV.slice(SRV.indexOf('const CRY_ON'), SRV.indexOf('/* 9AM BOOK')), orders = blk.split('\n').filter(l => /\/v2\/orders'|alpacaBuy|alpacaSell|place_order|live-api|api\.alpaca\.markets/.test(l));
  assert.ok(orders.length <= 3 && orders.every(l => /apTrade\('(POST|GET|DELETE)', '\/v2\/orders/.test(l)), 'orders only through apTrade (paper base) in cryOrder/cryWaitFilled: ' + orders.join(' | ').slice(0, 300)); assert.ok(!/alpacaBuy|alpacaSell|live-api|api\.alpaca\.markets\/v2|ALPACA_LIVE|alpaca-live/i.test(blk), 'no live account, no other order helpers');
  assert.ok(/ALPACA_PAPER_TRADING_BASE = 'https:\/\/paper-api\.alpaca\.markets'/.test(SRV), 'paper base is hard-coded');
  assert.ok(/u\.pathname === '\/api\/cryclose'/.test(SRV) && /u\.pathname === '\/api\/crystop'/.test(SRV) && /u\.pathname === '\/api\/crystart'/.test(SRV)); assert.ok(/x\.book==='cry'\?'\/api\/cryclose/.test(HTML) && /book: 'cry', label: 'Crypto 4h'/.test(SRV) && /id="bmCry"|\['bmCry','Crypto'\]/.test(HTML));
});
(async () => { let pass = 0; for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.error('FAIL ' + n + '\n' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
