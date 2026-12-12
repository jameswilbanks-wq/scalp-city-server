/* ORB15 scoreboard card (James 2026-12-05: "since we're re trying the orb15 strategy in full can you make me a scoreboard card for that one so it can be tracked by me in real time?").
   DISPLAY ONLY. Proves the server payload orbOut (server.js) and the page function orbScore (public/deck.html): numbers match what the ORB book journals, states and skip reasons show, guests do not get it,
   and neither side can enter, exit, size or save anything. Run: node test/orb_card.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'deck.html'), 'utf8'), SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), tests = [], t = (n, f) => tests.push([n, f]);
function cut(src, name) { const i = src.indexOf('function ' + name + '('); assert.ok(i >= 0, name); let d = 0; for (let k = src.indexOf('{', i); k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}') { d--; if (d === 0) return src.slice(i, k + 1); } } throw new Error('unbalanced ' + name); }
const money = (n, sign) => (n < 0 ? '-' : sign && n > 0 ? '+' : '') + '$' + Math.abs(Math.round(n)).toLocaleString('en-US'), cls = n => n > 0 ? 'up' : n < 0 ? 'dn' : 'flat';
const orbOut = (r, o) => { o = o || {}; const ctx = { CFG: { syms: ['QQQ', 'SPY'] }, ORB_ON: o.on !== false, ORB_MODE: '15', ORB_QTY: 5, ORB_R: 1.25, ORB_BE: 0.5, nowET: () => ({ day: '2026-12-07', min: o.min === undefined ? 590 : o.min }), marketOpen: () => o.open !== false }; return JSON.parse(JSON.stringify(vm.runInNewContext(cut(SRV, 'orbOut') + '\norbOut(r)', Object.assign(ctx, { r })))); }; // JSON round trip: arrays made inside the vm sandbox have another prototype and fail deepStrictEqual
const OPEN = { sym: 'QQQ', dir: 1, type: 'call', strike: 620, exp: '2026-12-07', qty: 5, entryAsk: 1.8, entryU: 619.4, stopU: 618.5, tgtU: 620.5, beT: 1, t0: 1, live: { bid: 2.1, ask: 2.14, t: 5 } };

t('before the open and while the range forms: waiting states, no money, both symbols listed', () => {
  const a = orbOut(null, { min: 480, open: false }); assert.strictEqual(a.state, 'waits for the open'); assert.deepStrictEqual(a.syms.map(s => [s.sym, s.state]), [['QQQ', 'waiting for 9:45'], ['SPY', 'waiting for 9:45']]); assert.strictEqual(a.pnl, 0); assert.deepStrictEqual(a.open, []); assert.deepStrictEqual(a.closed, []); assert.strictEqual(a.qty, 5);
  assert.strictEqual(orbOut({}, { min: 575 }).state, 'range forming, first signal at 9:45');
});
t('watching after 9:45, window over after 15:15, off when ORB_ON is 0, stopped when the day is shut', () => {
  const w = orbOut({ orbk: { open: [], trades: [], pnl: 0, done: {} } }, { min: 590 }); assert.strictEqual(w.state, 'watching for a breakout'); assert.ok(w.syms.every(s => s.state === 'watching'));
  assert.strictEqual(orbOut({}, { min: 916 }).state, 'window over'); assert.strictEqual(orbOut({}, { on: false }).state, 'off'); assert.strictEqual(orbOut({ shut: 'loss' }).state, 'stopped for today (loss)'); assert.strictEqual(orbOut({}, { open: false, min: 1000 }).state, 'market closed');
});
t('an open 5-lot: P&L is (bid - entry ask) x 100 x contracts, symbol states, stock stop and target, break-even flag, missing quote gives null not zero', () => {
  const r = orbOut({ orbk: { open: [OPEN], trades: [], pnl: 0, done: { QQQ: true } } }); const p = r.open[0];
  assert.strictEqual(p.desc, 'QQQ 620C x5'); assert.strictEqual(p.qty, 5); assert.strictEqual(p.pl, 150); assert.strictEqual(p.entry, 1.8); assert.strictEqual(p.bid, 2.1); assert.strictEqual(p.stopU, 618.5); assert.strictEqual(p.tgtU, 620.5); assert.strictEqual(p.be, true);
  assert.strictEqual(r.state, 'in a trade'); assert.deepStrictEqual(r.syms.map(s => s.state), ['in a trade', 'watching']);
  const nq = orbOut({ orbk: { open: [Object.assign({}, OPEN, { live: undefined })], trades: [], pnl: 0, done: { QQQ: true } } }).open[0]; assert.strictEqual(nq.pl, null); assert.strictEqual(nq.bid, null);
  const put = orbOut({ orbk: { open: [Object.assign({}, OPEN, { type: 'put', live: { bid: 1.5, ask: 1.6, t: 1 } })], trades: [], pnl: 0, done: {} } }).open[0]; assert.strictEqual(put.desc, 'QQQ 620P x5'); assert.strictEqual(put.pl, -150);
});
t('closed trades come straight from the journal (already multiplied by contracts); a closed symbol says closed; a skipped signal carries its reason', () => {
  const tr = [{ sym: 'SPY', type: 'put', strike: 700, pnl: -85.5, reason: 'stop', exitT: '2026-12-07T15:00:00Z' }];
  const r = orbOut({ orbk: { open: [], trades: tr, pnl: -85.5, done: { SPY: true, QQQ: true } }, signals: [{ trig: 'orb5', sym: 'QQQ', action: 'skipped', why: 'orb5: spread too wide' }, { trig: 'x9', sym: 'QQQ', action: 'entered', why: 'not ours' }] });
  assert.deepStrictEqual(r.closed, [{ sym: 'SPY', desc: 'SPY 700P', pnl: -85.5, reason: 'stop', exitT: '2026-12-07T15:00:00Z' }]); assert.strictEqual(r.pnl, -85.5);
  assert.deepStrictEqual(r.syms, [{ sym: 'QQQ', state: 'skipped', why: 'orb5: spread too wide' }, { sym: 'SPY', state: 'closed', why: '' }]);
});
const page = (S, H) => { const el = {}, $ = id => el[id] || (el[id] = { id, textContent: '', className: '', style: {} }); new Function('S', 'H', '$', 'money', 'cls', cut(HTML, 'orbScore') + '\norbScore();')(S, H, $, money, cls); return el; };
const SORB = { on: true, state: 'watching for a breakout', qty: 5, mode: '15', syms: [{ sym: 'QQQ', state: 'in a trade', why: '' }, { sym: 'SPY', state: 'skipped', why: 'orb5: no contract' }], open: [{ desc: 'QQQ 620C x5', entry: 1.8, bid: 2.1, pl: 150, stopU: 618.5, tgtU: 620.5, be: true }], closed: [{ pnl: -85.5 }, { pnl: 40 }] };
t('page card: totals, open, closed, win rate, state line with all-days total, one line per symbol and per open trade', () => {
  const e = page({ orb: SORB }, { orb: { nDays: 3, total: 120, avgPerDay: 40 } });
  assert.strictEqual(e.orbScore.style.display, ''); assert.strictEqual(e.oTotal.textContent, '+$105'); assert.strictEqual(e.oTotal.className, 'v num up'); assert.strictEqual(e.oOpen.textContent, '+$150'); assert.strictEqual(e.oReal.textContent, '-$45'); assert.strictEqual(e.oReal.className, 'v num dn');
  assert.strictEqual(e.oOpenS.textContent, '1 position'); assert.strictEqual(e.oRealS.textContent, '2 trades'); assert.strictEqual(e.oWin.textContent, '50%'); assert.strictEqual(e.oWinS.textContent, '1 won, 1 lost');
  assert.ok(/watching for a breakout · 5 contracts, 15-minute range · simulated, before fees · closed, all ORB days: \+\$120 \(3 days it traded, \+\$40 a day\)/.test(e.oState.textContent), e.oState.textContent);
  assert.strictEqual(e.oSyms.textContent, 'QQQ: in a trade  ·  SPY: skipped (orb5: no contract)'); assert.ok(/QQQ 620C x5: in at \$1\.80, bid \$2\.10, \+\$150 · stock stop 618\.50 \(moved to entry\), target 620\.50, out by 15:30/.test(e.oList.textContent), e.oList.textContent);
});
t('page card: empty day, a trade still waiting for a price, no payload hides the card', () => {
  const e = page({ orb: { on: true, state: 'range forming, first signal at 9:45', qty: 5, mode: '15', syms: [], open: [{ desc: 'SPY 700P x5', entry: 2, bid: null, pl: null, stopU: 700, tgtU: 698, be: false }], closed: [] } }, undefined);
  assert.strictEqual(e.oTotal.textContent, '$0'); assert.strictEqual(e.oOpenS.textContent, '1 position, 1 waiting for a price'); assert.strictEqual(e.oWin.textContent, '--'); assert.strictEqual(e.oWinS.textContent, 'of closed trades'); assert.ok(/bid waiting, --/.test(e.oList.textContent));
  assert.strictEqual(page({}, undefined).orbScore.style.display, 'none'); assert.strictEqual(page({ orb: Object.assign({}, SORB, { on: false }) }, undefined).oState.textContent.split(' · ')[0], 'Off');
});
t('wiring and display-only guards: James-only payload and history, card markup and call on James-only branch, no order, save or fetch code in either function', () => {
  assert.ok(/if \(!cfg\.guest\) \{ out\.cd = [^\n]*out\.csk = cskOut\(r\); out\.orb = orbOut\(r\);/.test(SRV), 'deckOut, not for guests'); assert.ok(/orb: await histOut\('orbk'\)/.test(SRV));
  assert.ok(/if\(!GUEST\)\{autoScore\(\);cskScore\(\);orbScore\(\);orb2Score\(\);gfdScore\(\);exhScore\(\);cryScore\(\);crdScore\(\);auto2Score\(\);runTotals\(\)\}/.test(HTML)); assert.ok(/id="orbScore"/.test(HTML) && ['oTotal', 'oOpen', 'oReal', 'oWin', 'oState', 'oSyms', 'oList'].every(i => HTML.includes('id="' + i + '"')));
  const srv = cut(SRV, 'orbOut'), pg = cut(HTML, 'orbScore'); assert.ok(!/saveRec|kset|apTrade|alpacaBuy|alpacaSell|\.push\(|closePaper|exitReason|logSignal|\bfetch\(/.test(srv), 'server side only reads'); assert.ok(!/fetch|call\(|POST|innerHTML|localStorage/.test(pg), 'page side is text only');
});
(async () => { let pass = 0; for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n.slice(0, 150)); } catch (e) { console.log('FAIL ' + n.slice(0, 150) + '\n  ' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
