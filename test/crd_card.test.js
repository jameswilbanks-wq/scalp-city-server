/* Crypto dip (CRD) scoreboard card (CLAUDE.md: every new paper book gets a deck card and a Books card with its own card test; shape of test/cry_card.test.js).
   James 2026-12-12: "show me the $ after fees so there is no deception". Module under test: crdOut, crdBook, crdOpenPl, deckOthers in server.js and crdScore in public/deck.html. Display only. Run: node test/crd_card.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'deck.html'), 'utf8'), SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), tests = [], t = (n, f) => tests.push([n, f]);
function cut(src, name) { const i = src.indexOf('function ' + name + '('); assert.ok(i >= 0, name); let d = 0; for (let k = src.indexOf('{', i); k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}') { d--; if (d === 0) return src.slice(i, k + 1); } } throw new Error('unbalanced ' + name); }
const Crd = require('../src/crd.js');
const money = (n, sign) => (n < 0 ? '-' : sign && n > 0 ? '+' : '') + '$' + Math.abs(Math.round(n)).toLocaleString('en-US'), cls = n => n > 0 ? 'up' : n < 0 ? 'dn' : 'flat';
const NOWMS = Date.UTC(2026, 11, 12, 12);
const run = (st, o, expr) => { o = o || {}; const ctx = { Crd, CRD_ON: o.on !== false, CRY_REAL: true, CRD: { state: () => st }, crdErr: '', Date: class extends Date { static now() { return NOWMS; } } }; return JSON.parse(JSON.stringify(vm.runInNewContext(cut(SRV, 'crdOpenPl') + cut(SRV, 'crdOut') + cut(SRV, 'crdBook') + '\n' + expr, ctx))); };
const base = () => Object.assign(Crd.fresh(), { dayKey: '2026-12-12' });
const POS = { sym: 'BTC/USD', qty: 0.01, entry: 48000, stop: 47040, t0: 1, live: { bid: 48200, ask: 48210, t: 5 } };
t('states: starting, off, watching, in a trade, emergency stop', () => {
  assert.strictEqual(run(null, {}, 'crdOut()').state, 'starting'); assert.strictEqual(run(base(), { on: false }, 'crdOut()').state, 'off'); assert.strictEqual(run(base(), {}, 'crdOut()').state, 'watching for a 1% hourly dip');
  const a = base(); a.open.push(POS); assert.strictEqual(run(a, {}, 'crdOut()').state, 'in a trade'); const h = base(); h.halted = 'drawdown 10.2%'; assert.ok(/^EMERGENCY STOP/.test(run(h, {}, 'crdOut()').state));
});
t('payload: everything is NET of fees; fees and gross are carried separately and add up; open P&L is net as if sold now at the bid', () => {
  const s = base(); s.open.push(POS);
  s.trades.push({ sym: 'BTC/USD', qty: 0.01, pnl: -1.1, fees: 1.2, gross: 0.1, reason: 'time (1 hour)', exitT: NOWMS - 3600000 }, { sym: 'ETH/USD', qty: 1, pnl: -0.9, fees: 1.0, gross: 0.1, reason: 'time (1 hour)', exitT: NOWMS - 3 * 86400000 });
  const o = run(s, {}, 'crdOut()'), px = 48200 * (1 - Crd.K.SLIP), want = Math.round((0.01 * (px - 48000) - 0.01 * (48000 + px) * Crd.K.FEE) * 100) / 100;
  assert.strictEqual(o.open[0].pl, want); assert.strictEqual(o.pnl, -2); assert.strictEqual(o.fees, 2.2); assert.strictEqual(o.gross, 0.2); assert.ok(Math.abs(o.gross - o.fees - o.pnl) < 0.011, 'gross - fees = net');
  assert.strictEqual(o.today, -1.1); assert.strictEqual(o.todayFees, 1.2); assert.strictEqual(o.todayN, 1); assert.strictEqual(o.taken, 3); assert.strictEqual(o.closed[0].fees, 1.2);
  const n = base(); n.open.push(Object.assign({}, POS, { live: undefined })); assert.strictEqual(run(n, {}, 'crdOut()').open[0].pl, null);
  const b = run(s, {}, 'crdBook()'); assert.strictEqual(b.pnl, -2); assert.strictEqual(b.open, 1); assert.strictEqual(b.wins, 0); assert.strictEqual(b.n, 2); assert.strictEqual(b.openPl, want);
});
t('open trades: an open dip position is listed on the deck as Crypto dip with its net P&L and the sym the Close button sends', () => {
  const rows = st2 => JSON.parse(JSON.stringify(vm.runInNewContext(cut(SRV, 'crdOpenPl') + cut(SRV, 'cryOpenPl') + cut(SRV, 'deckOthers') + '\ndeckOthers(r)', { Crd, Cry: require('../src/cry.js'), OTHER_BOOKS: [], CRD: { state: () => st2 }, CRY: { state: () => null }, r: {} })));
  const st = base(); st.open.push(Object.assign({}, POS, { real: true })); const r = rows(st); assert.strictEqual(r.length, 1); assert.strictEqual(r[0].book, 'crd'); assert.strictEqual(r[0].label, 'Crypto dip'); assert.strictEqual(r[0].sym, 'BTC/USD'); assert.ok(Number.isFinite(r[0].pl)); assert.strictEqual(rows(base()).length, 0);
});
const page = S => { const el = {}, $ = id => el[id] || (el[id] = { id, textContent: '', className: '', style: {} }); new Function('S', '$', 'money', 'cls', 'cryBtn', cut(HTML, 'crdScore') + '\ncrdScore();')(S, $, money, cls, () => {}); return el; };
t('page card: net total, fees paid and before-fees shown in words, honest label, no payload hides it', () => {
  const e = page({ crd: { on: true, state: 'watching for a 1% hourly dip', equity: 1998, pnl: -2, fees: 2.2, gross: 0.2, today: -1.1, todayFees: 1.2, todayN: 1, watch: 'BTC/USD: no dip', open: [{ desc: 'BTC/USD 0.01', entry: 48000, bid: 48200, pl: 0, stop: 47040 }], closed: [{ pnl: -1.1 }, { pnl: -0.9 }] } });
  assert.strictEqual(e.crdScore.style.display, ''); assert.strictEqual(e.dpTotal.textContent, '-$2'); assert.strictEqual(e.dpToday.textContent, '-$1'); assert.strictEqual(e.dpWin.textContent, '0%');
  assert.ok(/NET of fees/.test(e.dpFees.textContent) && /before fees \+\$0/.test(e.dpFees.textContent) && /fees paid \$2/.test(e.dpFees.textContent) && /-\$2 net/.test(e.dpFees.textContent), e.dpFees.textContent);
  assert.ok(/EXPECTED TO LOSE after fees/.test(e.dpState.textContent)); assert.ok(/Watching: BTC\/USD/.test(e.dpLv.textContent)); assert.ok(/net/.test(e.dpList.textContent)); assert.strictEqual(page({}).crdScore.style.display, 'none');
});
t('wiring: James-only payload, deck card ids, page call, Books-page card, roster line, loop 24/7, close route, Crypto tile, display-only, orders only through the paper helper', () => {
  assert.ok(/if \(!cfg\.guest\) \{[^\n]*out\.crd = crdOut\(\)/.test(SRV)); assert.ok(/exhScore\(\);cryScore\(\);crdScore\(\);auto2Score\(\)/.test(HTML));
  assert.ok(['crdScore', 'dpTotal', 'dpToday', 'dpOpen', 'dpWin', 'dpFees', 'dpLv', 'dpList', 'dpState', 'dpStop', 'dpGo'].every(i => HTML.includes('id="' + i + '"')));
  assert.ok(/\['t3CD','crd','Crypto dip 1h',B\.crd/.test(HTML)); assert.ok(/crd: crdBook\(\)/.test(SRV)); assert.ok(/\['crd', 'Crypto dip 1h', CRD_ON, 'switched off \(CRD=0\)'\]/.test(SRV)); assert.ok(/setInterval\(\(\) => \{ crdLoop\(\); \}, 20000\)/.test(SRV)); assert.ok(/crd: typeof CRD === 'undefined'/.test(SRV), 'heartbeat open count');
  for (const r of ['/api/crdclose', '/api/crdstop', '/api/crdstart']) assert.ok(SRV.includes("u.pathname === '" + r + "'"), r);
  assert.ok(/x\.book==='crd'\?'\/api\/crdclose/.test(HTML)); assert.ok(/x\.book==='cry'\|\|x\.book==='crd'/.test(HTML), 'crypto tile counts both books and Bots excludes them');
  for (const f of [cut(SRV, 'crdOut'), cut(SRV, 'crdBook'), cut(SRV, 'crdOpenPl'), cut(HTML, 'crdScore')]) assert.ok(!/saveRec|kset|apTrade|alpacaBuy|alpacaSell|\.push\(|fetch\(/.test(f), 'display only');
  const blk = SRV.slice(SRV.indexOf('const CRD_ON'), SRV.indexOf('/* 9AM BOOK')); assert.ok(!/alpacaBuy|alpacaSell|live-api|api\.alpaca\.markets|\/v2\/orders/.test(blk), 'the dip block orders only through cryOrder (paper)');
});
(async () => { let pass = 0; for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.error('FAIL ' + n + '\n' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
