/* Gamma Fade book (James 2026-12-10: "yes, go ... with a scoreboard included"): scoreboard payload gfdOut, page function gfdScore, the exit rules in manageGfd, and the wiring. Run: node test/gfd_card.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'deck.html'), 'utf8'), SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), tests = [], t = (n, f) => tests.push([n, f]);
function cut(src, name, pre) { const i = src.indexOf((pre || 'function ') + name + '('); assert.ok(i >= 0, name); let d = 0; for (let k = src.indexOf('{', i); k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}') { d--; if (d === 0) return src.slice(i, k + 1); } } throw new Error('unbalanced ' + name); }
const CONST = SRV.match(/^const GFD_ON = [^\n]*GFD = Object\.freeze\(\{[^\n]*\}\);/m)[0].replace(/\r$/, '');
const money = (n, sign) => (n < 0 ? '-' : sign && n > 0 ? '+' : '') + '$' + Math.abs(Math.round(n)).toLocaleString('en-US'), cls = n => n > 0 ? 'up' : n < 0 ? 'dn' : 'flat';
const out = (r, o) => { o = o || {}; const ctx = { P: { gfdSt: o.st || null }, nowET: () => ({ day: '2026-12-10', min: o.min === undefined ? 590 : o.min }), marketOpen: () => o.open !== false, process: { env: { GFD_ON: o.on === false ? '0' : '1' } }, r }; return JSON.parse(JSON.stringify(vm.runInNewContext(CONST + '\n' + cut(SRV, 'gfdOut') + '\ngfdOut(r)', ctx))); };
const OPEN = { sym: 'SPY', level: 'call', type: 'put', strike: 700, wall: 699.5, entryAsk: 1.5, t0: 1, live: { bid: 1.8, ask: 1.82, t: 5 } };
t('states: waits, first signals from 9:45, waiting for walls, watching, window over, off, paused, stopped', () => {
  const LV = { SPY: { callWall: 700, putWall: 690, src: 'gex' } };
  assert.strictEqual(out(null, { min: 480, open: false }).state, 'waits for the open'); assert.strictEqual(out({ gfdk: { lv: LV } }, { min: 575 }).state, 'first signals from 9:45'); assert.strictEqual(out({}).state, "waiting for today's walls");
  assert.strictEqual(out({ gfdk: { lv: LV } }).state, 'watching the walls'); assert.strictEqual(out({ gfdk: { lv: LV } }, { min: 916 }).state, 'window over'); assert.strictEqual(out({}, { on: false }).state, 'off');
  assert.strictEqual(out({}, { st: { n: 3, pnl: -510, paused: 'down $510 in total' } }).state, 'paused (down $510 in total)'); assert.strictEqual(out({ shut: 'x' }).state, 'stopped for today (x)');
});
t('payload: open P&L = (bid - entry ask) x 100, no quote gives null, closed rows, walls line, all-days totals, last signal', () => {
  const r = out({ gfdk: { open: [OPEN], trades: [{ sym: 'QQQ', level: 'put', type: 'call', strike: 600, pnl: -30, reason: 'stop', exitT: 'x' }], pnl: -30, lv: { SPY: { callWall: 700, putWall: 690, src: 'gex' }, QQQ: { callWall: null, putWall: 600, src: 'oi' } } }, signals: [{ trig: 'gfd', action: 'skipped', why: 'gamma fade call wall 700.00: RSI 55 never reached 60' }, { trig: 'x9', action: 'skipped', why: 'other' }] }, { st: { n: 7, pnl: 42 } });
  assert.strictEqual(r.open[0].pl, 30); assert.strictEqual(r.open[0].desc, 'SPY 700P x1'); assert.strictEqual(r.closed[0].desc, 'QQQ 600C'); assert.strictEqual(r.pnl, -30); assert.strictEqual(r.taken, 2); assert.deepStrictEqual(r.total, { n: 7, pnl: 42 });
  assert.ok(/SPY put wall 690, call wall 700 \(gex\)/.test(r.levels) && /QQQ put wall 600, call wall -- \(oi\)/.test(r.levels)); assert.ok(/skipped: gamma fade call wall 700.00: RSI 55/.test(r.last));
  assert.strictEqual(out({ gfdk: { open: [Object.assign({}, OPEN, { live: undefined })], trades: [], pnl: 0, lv: {} } }).open[0].pl, null);
});
const page = S => { const el = {}, $ = id => el[id] || (el[id] = { id, textContent: '', className: '', style: {} }); new Function('S', '$', 'money', 'cls', cut(HTML, 'gfdScore') + '\ngfdScore();')(S, $, money, cls); return el; };
t('page card: totals, open, closed, win rate, walls line, open-trade line; no payload hides it', () => {
  const e = page({ gfd: { on: true, state: 'watching the walls', qty: 1, levels: 'SPY put wall 690, call wall 700 (gex)', last: 'skipped: RSI 55', total: { n: 7, pnl: 42 }, open: [{ desc: 'SPY 700P x1', level: 'call', wall: 700, entry: 1.5, bid: 1.8, pl: 30 }], closed: [{ pnl: -35 }, { pnl: 60 }] } });
  assert.strictEqual(e.gfdScore.style.display, ''); assert.strictEqual(e.gdTotal.textContent, '+$55'); assert.strictEqual(e.gdOpen.textContent, '+$30'); assert.strictEqual(e.gdReal.textContent, '+$25'); assert.strictEqual(e.gdWin.textContent, '50%'); assert.strictEqual(e.gdRealS.textContent, '2 trades');
  assert.ok(/Walls today: SPY put wall 690/.test(e.gdLv.textContent) && /last: skipped: RSI 55/.test(e.gdLv.textContent)); assert.ok(/SPY 700P x1 \(faded the call wall 700\.00\): in at \$1\.50, bid \$1\.80, \+\$30/.test(e.gdList.textContent)); assert.ok(/UNTESTED/.test(e.gdState.textContent) && /all days: 7 trades, \+\$42/.test(e.gdState.textContent));
  assert.strictEqual(page({}).gfdScore.style.display, 'none');
});
/* exit rules: +30% sells, -20% stops, up 10% then back to +5% sells, 15:30 flat, stale quote waits; P&L and the pause state */
async function run(bid, o) {
  o = o || {}; const st = { n: o.n || 0, pnl: o.pnl || 0, paused: '' }, p = Object.assign({ book: 'gfd', sym: 'SPY', inst: 'i1', type: 'put', strike: 700, exp: 'e', entryAsk: 1.5, entryBid: 1.48, peak: o.peak || 1.5, t0: 1, level: 'call', wall: 700, rsi: 50, rsiExt: 62, crosses: 1, entryU: 699, qAge: 1 }, o.pos), rec = { day: '2026-12-10', gfdk: { open: [p], trades: [], pnl: 0 } }, sets = [];
  const ctx = { P: { rec, gfdSt: st }, rh: async () => ({ results: [{ quote: { instrument_id: 'i1', bid_price: String(bid), ask_price: String(bid + 0.02), updated_at: new Date(o.qt || Date.now()).toISOString() } }] }), OL: { note() {} }, nowET: () => ({ min: o.min || 600 }), iso: x => new Date(x).toISOString(), saveRec() {}, kset: async (k, v) => { sets.push([k, v]); }, kget: async () => null, Date, Number, Math };
  await vm.runInNewContext(CONST + '\n' + cut(SRV, 'gfdState', 'async function ') + '\n' + cut(SRV, 'manageGfd', 'async function ') + '\nmanageGfd()', Object.assign(ctx, { process: { env: {} } })); return { rec, st, sets };
}
t('exits: target +30%, stop -20%, floor after +10%, 15:30 flat, nothing in between, stale quote waits', async () => {
  let x = await run(1.96); assert.strictEqual(x.rec.gfdk.trades[0].reason, 'target'); assert.strictEqual(x.rec.gfdk.trades[0].pnl, 46); assert.strictEqual(x.rec.gfdk.pnl, 46); assert.strictEqual(x.st.n, 1); assert.strictEqual(x.sets[0][0], 'gfdstate');
  x = await run(1.19); assert.strictEqual(x.rec.gfdk.trades[0].reason, 'stop'); x = await run(1.55, { peak: 1.7 }); assert.strictEqual(x.rec.gfdk.trades[0].reason, 'floor'); x = await run(1.6, { peak: 1.7 }); assert.strictEqual(x.rec.gfdk.trades.length, 0, 'still above +5%');
  x = await run(1.45, { peak: 1.5 }); assert.strictEqual(x.rec.gfdk.trades.length, 0, 'never armed, not at the stop'); x = await run(1.5, { min: 930 }); assert.strictEqual(x.rec.gfdk.trades[0].reason, 'eod'); x = await run(1.96, { qt: Date.now() - 400000 }); assert.strictEqual(x.rec.gfdk.trades.length, 0, 'stale quote');
});
t('no total-loss pause (James 2026-12-10, paper testing): down $500, or losing on average after 100 trades, no longer pauses; n and pnl still counted', async () => {
  let x = await run(1.19, { pnl: -480 }); assert.strictEqual(x.st.paused, ''); assert.ok(x.st.pnl < -480); x = await run(1.96, { n: 99, pnl: -100 }); assert.strictEqual(x.st.paused, ''); assert.strictEqual(x.st.n, 100); x = await run(1.96, { n: 5, pnl: 10 }); assert.strictEqual(x.st.paused, '');
});
t('wiring: James-only payload and card, Books-page card, tick call in its own try/catch, open-position count, signal check is the module, display-only functions, Moomoo/broker order code absent', () => {
  assert.ok(/if\(!GUEST\)\{autoScore\(\);cskScore\(\);orbScore\(\);orb2Score\(\);gfdScore\(\);exhScore\(\);cryScore\(\);crdScore\(\);auto2Score\(\);runTotals\(\)\}/.test(HTML)); assert.ok(/id="gfdScore"/.test(HTML) && ['gdTotal', 'gdOpen', 'gdReal', 'gdWin', 'gdLv', 'gdList', 'gdState'].every(i => HTML.includes('id="' + i + '"')));
  assert.ok(/if \(!cfg\.guest\) \{[^\n]*out\.gfd = gfdOut\(r\)/.test(SRV)); assert.ok(/\['t3GD','gfd','Gamma Fade',B\.gfd/.test(HTML)); assert.ok(/gfd: one\('gfdk'\)/.test(SRV)); assert.ok(/gfdk: n\('gfdk'\)/.test(SRV)); assert.ok(/'gfdk', 'csk'/.test(SRV));
  assert.ok(/try \{ if \(open\) await gfdLook\(\); await manageGfd\(\); \} catch \(e\) \{ P\.gfdErr/.test(SRV)); assert.ok(/GFade\.check\(/.test(SRV)); assert.ok(/\['gfd', 'Gamma Fade', 'gfdk'\]/.test(SRV));
  for (const f of [cut(SRV, 'gfdOut'), cut(HTML, 'gfdScore')]) assert.ok(!/saveRec|kset|apTrade|alpacaBuy|alpacaSell|\.push\(|closePaper|exitReason|fetch\(/.test(f), 'display only');
  const book = CONST + cut(SRV, 'gfdLook', 'async function ') + cut(SRV, 'manageGfd', 'async function '); assert.ok(!/place_|apTrade|alpacaBuy|alpacaSell|moomoo|robinhood/i.test(book), 'no order code');
});
(async () => { let pass = 0; for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.error('FAIL ' + n + '\n' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
