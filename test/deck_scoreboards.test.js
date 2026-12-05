/* CSK scoreboard, running totals, and the Auto and CSK lines in the calendar (James 2026-12-01: "we need a scoreboard for csk also. in the monthly calendar at the bottom also include a place for auto and csk for each day (separated) and at the top a running total for each, manual, auto, and csk."). Display only. Behaviour under test: the page's real cskScore, runTotals and renderCal are cut out of public/deck.html and run in a tiny fake DOM; server.js cskOut is cut out and run on sample journal rows. Manual, Auto and CSK are never added into one another, today is counted once, guests (the son's page) get none of it, and history comes from the same /api/deck/history reply. No network. Run: node test/deck_scoreboards.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'deck.html'), 'utf8'), SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
let pass = 0; const tests = []; const t = (n, f) => tests.push([n, f]);
function cut(src, name) { const i = src.indexOf('function ' + name + '('); assert.ok(i >= 0, name); let d = 0; for (let k = src.indexOf('{', i); k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}') { d--; if (d === 0) return src.slice(i, k + 1); } } throw new Error('unbalanced'); }
const money = (n, sign) => (n < 0 ? '-' : sign && n > 0 ? '+' : '') + '$' + Math.abs(Math.round(n)).toLocaleString('en-US');
const cls = n => n > 0 ? 'up' : n < 0 ? 'dn' : 'flat';
function page(S, H, GUEST, fn) {
  const el = {}; const $ = id => el[id] || (el[id] = { id, textContent: '', innerHTML: '', className: '', style: {} });
  new Function('S', 'H', 'GUEST', 'L', '$', 'money', 'cls', HTML.match(/var DAILY_GOALS=\{[^}]*\};/)[0] + '\n' + cut(HTML, 'goalNote') + '\n' + cut(HTML, 'cskScore') + '\n' + cut(HTML, 'runTotals') + '\n' + cut(HTML, 'renderCal') + '\n' + fn)(S, H, GUEST, en => en, $, money, cls);
  return el;
}
const HIST = { days: [{ day: '2026-11-03', n: 4, pnl: 120 }, { day: '2026-11-04', n: 2, pnl: -45 }, { day: '2026-12-01', n: 9, pnl: 999 }], auto: { nDays: 1, total: -20, days: [{ day: '2026-11-03', n: 2, pnl: -20 }] }, csk: { nDays: 2, total: 40, days: [{ day: '2026-11-03', n: 1, pnl: 25 }, { day: '2026-11-04', n: 2, pnl: 15 }] } };
const TODAY = { day: '2026-11-27', closed: [{}, {}], pnl: 55, auto: { on: true, master: true, closed: [{ pnl: 35 }, { pnl: -5 }] }, csk: { on: true, master: true, open: [{ sym: 'SPY', pl: 12.5 }, { sym: 'QQQ', pl: null }], closed: [{ pnl: 90 }, { pnl: 10 }] } };

t('daily goals (James 2026-12-02: csk $100, auto $200): goal line from CLOSED P&L, highlighted once reached, to-go amount before; display only', () => {
  assert.ok(/var DAILY_GOALS=\{auto:200,csk:100,man:400\};/.test(HTML)); assert.strictEqual((HTML.match(/var GOALS=/g) || []).length, 1, 'the manual goal ladder array GOALS must not be redeclared (this broke renderAll on 12-02)'); assert.ok(/var GOALS=\[25,/.test(HTML));
  const hit = page(TODAY, HIST, false, 'cskScore();'); assert.strictEqual(hit.cGoal.textContent, 'CSK goal $100 reached today: +$100 closed'); assert.strictEqual(hit.cGoal.className, 's gh hit');
  const part = page(Object.assign({}, TODAY, { csk: Object.assign({}, TODAY.csk, { closed: [{ pnl: 40 }, { pnl: 10 }] }) }), HIST, false, 'cskScore();'); assert.strictEqual(part.cGoal.textContent, 'CSK goal $100 a day: +$50 closed, $50 to go'); assert.strictEqual(part.cGoal.className, 's gh');
  assert.ok(/goalNote\('aGoal','Auto',r,DAILY_GOALS\.auto\)/.test(cut(HTML, 'autoScore')), 'auto scoreboard wired to its $200 goal');
  const body = cut(HTML, 'goalNote'); assert.ok(!/fetch|call\(|POST|innerHTML/.test(body), 'display only, text only');
});
t('top board (James 2026-12-02): one card per book with goal progress, alert strip, open-positions list, guests keep the old layout; every old element id is still on the page', () => {
  const mk = () => { const el = {}; const $ = id => el[id] || (el[id] = { id, textContent: '', className: '', style: {}, children: [], appendChild(c) { this.children.push(c); }, open: false }); return { el, $ }; };
  const doc = { createElement: () => ({ textContent: '', className: '', children: [], appendChild(c) { this.children.push(c); } }) };
  const run = (S, H, GUEST, byId) => { const { el, $ } = mk(); const list = () => byId || []; const pnl = p => p.has ? (p.bid - p.entry) * 100 * p.qty : 0;
    new Function('S', 'H', 'GUEST', '$', 'money', 'list', 'pnl', 'document', HTML.match(/var DAILY_GOALS=\{[^}]*\};/)[0] + '\n' + cut(HTML, 'top3') + '\ntop3();')(S, H, GUEST, $, money, list, pnl, doc); return el; };
  const S = { day: '2026-12-02', shut: false, pnl: 410, closed: [{ pnl: 250 }, { pnl: 160 }], al: [{ id: 'goal', text: 'Goal check: you are up $410 today' }], auto: { on: true, master: true, closed: [{ pnl: 35 }, { pnl: -5 }] }, csk: { on: true, master: true, open: [{ sym: 'SPY', pl: null }], closed: [] } };
  const open = [{ auto: true, sym: 'SPY', strike: 690, type: 'call', qty: 1, has: true, bid: 2.27, entry: 2 }, { auto: false, sym: 'PLTR', strike: 185, type: 'call', qty: 1, has: false, hold: true }];
  const e = run(S, { days: [] }, false, open);
  assert.strictEqual(e.t3.style.display, ''); assert.strictEqual(e.t3MP.textContent, '+$410'); assert.strictEqual(e.t3MSt.textContent, 'goal reached'); assert.ok(/hit/.test(e.t3M.className));
  assert.strictEqual(e.t3AP.textContent, '+$57', 'auto: closed 30 + open 27'); assert.strictEqual(e.t3AG.textContent, '15% · $170 to go'); assert.strictEqual(e.t3AB.style.width, '15%'); assert.ok(!/hit/.test(e.t3A.className));
  assert.strictEqual(e.t3CP.textContent, '$0'); assert.strictEqual(e.t3CTr.textContent, '0 · --'); assert.strictEqual(e.t3All.textContent, '+$467', '410 + 57 + 0');
  assert.strictEqual(e.t3Al.style.display, ''); assert.ok(/Goal check/.test(e.t3Al.children[0].textContent)); assert.strictEqual(e.t3AAv.textContent, '+$30', 'auto avg: only today so far (closed 30)');
  assert.strictEqual(e.t3PH.textContent, 'Open positions (3)'); assert.ok(/hold overnight/.test(e.t3Pos.children[0].children[1].textContent) || /hold overnight/.test(e.t3Pos.children[1].children[1].textContent));
  const g = run(S, { days: [] }, true, []); assert.strictEqual(g.t3.style.display, 'none'); assert.strictEqual(g.t3More.className, 't3more guest'); assert.strictEqual(g.t3More.open, true);
  assert.strictEqual(run({ day: '2026-12-02' }, {}, false, []).t3.style.display, 'none', 'no auto or csk block: hidden, old layout shows');
  ['runTot', 'tTotal', 'tOpen', 'tReal', 'tWin', 'ladder', 'gfill', 'gtxt', 'autoScore', 'cskScore', 'aGoal', 'cGoal', 'hist', 'allDay', 'autoLine'].forEach(id => assert.ok(HTML.includes('id="' + id + '"'), 'old element still there: ' + id));
  assert.ok(!/innerHTML/.test(cut(HTML, 'top3')), 'text only');
  assert.ok(/if \(!cfg\.guest\) \{ out\.al = manAlertsSafe\(r && r\.mank\); \}/.test(SRV), 'alerts reach the deck for James only');
});
t('CSK scoreboard: realized + open, closed count, win rate; an open spread with no price counts as waiting; hidden with no csk block', () => {
  const e = page(TODAY, HIST, false, 'cskScore();');
  assert.strictEqual(e.cReal.textContent, '+$100'); assert.strictEqual(e.cOpen.textContent, '+$13'); assert.strictEqual(e.cTotal.textContent, '+$113');
  assert.strictEqual(e.cRealS.textContent, '2 trades'); assert.strictEqual(e.cWin.textContent, '100%'); assert.strictEqual(e.cWinS.textContent, '2 won, 0 lost');
  assert.ok(/2 positions, 1 waiting for a price/.test(e.cOpenS.textContent), e.cOpenS.textContent);
  assert.ok(/On today/.test(e.cState.textContent) && /all CSK days: \+\$40 \(2 days\)/.test(e.cState.textContent), e.cState.textContent);
  assert.strictEqual(e.cskScore.style.display, '');
  assert.strictEqual(page({ day: '2026-11-27' }, HIST, false, 'cskScore();').cskScore.style.display, 'none');
});
t('running totals: each book on its own, earlier days plus today live; a saved row for today is replaced, not added', () => {
  const H2 = JSON.parse(JSON.stringify(HIST)); H2.days = [{ day: '2026-11-03', n: 4, pnl: 120 }, { day: '2026-11-04', n: 2, pnl: -45 }, { day: '2026-11-27', n: 1, pnl: 7 }];
  const e = page(TODAY, H2, false, 'runTotals();');
  assert.strictEqual(e.rtM.textContent, '+$130', 'manual 120 - 45 + today 55'); assert.ok(/3 trading days, average \+\$43 per trading day/.test(e.rtMS.textContent), e.rtMS.textContent);
  assert.strictEqual(e.rtA.textContent, '+$10', 'auto -20 + today (35 - 5)'); assert.ok(/2 trading days/.test(e.rtAS.textContent));
  assert.strictEqual(e.rtC.textContent, '+$140', 'csk 25 + 15 + today 100'); assert.ok(/3 trading days/.test(e.rtCS.textContent));
  const none = page({ day: '2026-11-27', closed: [], auto: { closed: [] }, csk: { closed: [] } }, { days: [] }, false, 'runTotals();'); assert.strictEqual(none.rtM.textContent, '$0'); assert.strictEqual(none.rtMS.textContent, 'no closed trades yet');
  assert.strictEqual(page({ day: '2026-11-27' }, HIST, false, 'runTotals();').runTot.style.display, 'none');
});
t('calendar: Auto and CSK have their own line in each day, in the week box and as month totals; the manual figure and month headline stay manual only', () => {
  const e = page(TODAY, HIST, false, 'renderCal();');
  const cells = [...e.calG.innerHTML.matchAll(/<div class="(d|w)( [^"]*)?">(.*?)<\/div>/g)].map(m => ({ kind: m[1], cls: m[2] || '', text: m[3].replace(/<[^>]+>/g, '') }));
  const days = cells.filter(c => c.kind === 'd'), weeks = cells.filter(c => c.kind === 'w');
  assert.ok(days[2].text.includes('120') && /Auto.*-\$20/.test(days[2].text) && /CSK.*\+\$25/.test(days[2].text), days[2].text);
  assert.ok(/CSK.*\+\$15/.test(days[3].text) && !/Auto/.test(days[3].text), 'Nov 4 has CSK only: ' + days[3].text);
  assert.ok(days[26].cls.includes('today') && /Auto.*\+\$30/.test(days[26].text) && /CSK.*\+\$100/.test(days[26].text), days[26].text);
  assert.strictEqual(e.calM.textContent, 'Month +$130', 'manual only: 120 - 45 + 55');
  assert.strictEqual(e.calX.textContent, 'Auto this month avg +$5 per day (2 days) · CSK this month avg +$47 per day (3 days)');
  assert.ok(/Auto.*-\$20/.test(weeks[0].text) && /CSK.*\+\$40/.test(weeks[0].text), weeks[0].text);
  assert.ok(/Manual book only/.test(e.calN.textContent));
});
t('guest pages (son, girlfriend) get no Auto or CSK lines and no month line even if the payload had them', () => {
  const e = page(TODAY, HIST, true, 'renderCal();'); assert.ok(!/Auto|CSK/.test(e.calG.innerHTML.replace(/<[^>]+>/g, ''))); assert.strictEqual(e.calX.textContent, ''); assert.ok(/Your book only/.test(e.calN.textContent));
});
t('server: cskOut mirrors the journal row; the history reply carries the CSK days; the block is James-only', () => {
  const f = new Function('CSK_ON', cut(SRV, 'cskOut') + '\nreturn cskOut;')(true);
  const r = { cskOff: false, csk: { pnl: 90, open: [{ sym: 'SPY', creditNat: 0.2, live: { closeNat: 0.07 } }, { sym: 'QQQ', creditNat: 0.2, live: {} }], trades: [{ sym: 'SPY', pnl: 19 }, { sym: 'QQQ', pnl: '29' }] } };
  const o = f(r); assert.deepStrictEqual(o.closed, [{ sym: 'SPY', pnl: 19 }, { sym: 'QQQ', pnl: 29 }]); assert.strictEqual(o.pnl, 90); assert.strictEqual(o.entries, 4); assert.strictEqual(o.on, true); assert.strictEqual(o.master, true);
  assert.deepStrictEqual(o.open, [{ sym: 'SPY', pl: 13 }, { sym: 'QQQ', pl: null }]); assert.strictEqual(f({ cskOff: true }).on, false); assert.deepStrictEqual(f(null).closed, []);
  assert.ok(/auto: await histOut\('autok'\), csk: await histOut\('csk'\)/.test(SRV), 'history reply carries csk');
  assert.ok(/if \(!cfg\.guest\) \{ out\.cd = [^\n]*out\.csk = cskOut\(r\)/.test(cut(SRV, 'deckOut')), 'only inside the James-only branch');
});
t('iron condor and SPY scalper cards (James 2026-12-03): server numbers are read-only copies, the cards sit in the top board, guests never get them', () => {
  const mkS = (min, rec, cdrk, on) => new Function('CDR_ON', 'CDR', 'nowET', 'SSCP', cut(SRV, 'cdrOut') + '\n' + cut(SRV, 'sscOut') + '\nreturn { cdrOut, sscOut };')(on !== false, { entryFrom: 640, entryTo: 750 }, () => ({ day: '2026-12-04', min }), rec === null ? null : { rec: () => rec });
  const E = (o) => Object.assign({ pnl: 0, fills: 0, signals: 0, trades: [], pos: null, pending: null }, o);
  let f = mkS(600, null).cdrOut; assert.strictEqual(f(null).state, 'waiting for its window'); assert.strictEqual(mkS(700, null).cdrOut(null).state, 'in entry window'); assert.strictEqual(mkS(800, null).cdrOut(null).state, 'window over'); assert.strictEqual(mkS(700, null, null, false).cdrOut(null).state, 'off');
  const c = mkS(700, null).cdrOut({ cdrk: { pnl: 20, open: [{ sym: 'SPY', credit: 1.5, live: { closeDebit: 1.2 } }, { sym: 'QQQ', credit: 1 }], trades: [{ sym: 'SPY', pnl: 20 }] } });
  assert.deepStrictEqual(c.open, [{ sym: 'SPY', pl: 30 }, { sym: 'QQQ', pl: null }]); assert.deepStrictEqual(c.closed, [{ sym: 'SPY', pnl: 20 }]); assert.strictEqual(mkS(700, null).cdrOut({ cdrk: { haltedToday: true, open: [], trades: [] } }).state, 'halted today');
  const so = mkS(600, null).sscOut; assert.strictEqual(so().on, false, 'kill switch SPYSCALP=0: book is off');
  assert.strictEqual(mkS(560, { day: '2026-12-04', eng: E() }).sscOut().state, 'waiting for 09:45 ET'); assert.strictEqual(mkS(600, { day: '2026-12-04', eng: E() }).sscOut().state, 'scanning'); assert.strictEqual(mkS(600, { day: '2026-12-03', eng: E({ pnl: 9 }) }).sscOut().pnl, 0, 'yesterday never shows as today');
  const o = mkS(600, { day: '2026-12-04', eng: E({ pos: { sym: 'SPY261204C00700000', price: 80 }, fills: 1, signals: 1, pnl: 3.5, trades: [{ contract: 'X', net: 3.5 }] }), curPath: [['t', 0.9, 0.92, 5, 5]] }).sscOut();
  assert.strictEqual(o.state, 'in a trade'); assert.deepStrictEqual(o.open, [{ sym: 'SPY261204C00700000', entryC: 80, pl: 9 }], 'bid 90c - 1c slip - 80c entry'); assert.deepStrictEqual(o.closed, [{ sym: 'X', pnl: 3.5 }]); assert.strictEqual(mkS(600, { day: '2026-12-04', eng: E(), halt: 'missing bar minute 590' }).sscOut().state, 'halted: missing bar minute 590');
  assert.ok(/csk: await histOut\('csk'\), orb: await histOut\('orbk'\), cdr: await histOut\('cdrk'\), ssc: await sscHist\(\)/.test(SRV)); assert.ok(/if \(!cfg\.guest\) \{ out\.cd = [^\n]*out\.cdr = cdrOut\(r\); out\.ssc = sscOut\(\)/.test(cut(SRV, 'deckOut')), 'James-only branch');
  assert.ok(!/orderPost|apTrade|place|submit/i.test(cut(SRV, 'cdrOut') + cut(SRV, 'sscOut') + cut(SRV, 'sscHist')), 'display only');
  // client
  const mk = () => { const el = {}; const $ = id => el[id] || (el[id] = { id, textContent: '', className: '', style: {}, children: [], firstChild: null, appendChild(x) { this.children.push(x); this.firstChild = this.children[0]; }, removeChild() { this.children.shift(); this.firstChild = this.children[0] || null; } }); return { el, $ }; };
  const doc = { createElement: () => ({ textContent: '', className: '', children: [], appendChild(x) { this.children.push(x); } }) };
  const run = (S, H, GUEST, pre) => { const { el, $ } = mk(); el.t3 = { style: { display: '' } }; el.t3PH = { textContent: 'Open positions (1)' }; if (pre) pre($); new Function('S', 'H', 'GUEST', '$', 'money', 'document', cut(HTML, 'wheelCard') + '\n' + cut(HTML, 'top5') + '\ntop5();')(S, H, GUEST, $, money, doc); return el; }; // wheelCard is its own page function since 2026-12-05, so it is cut in beside top5
  const S = { day: '2026-12-04', cdr: { on: true, state: 'in entry window', window: [640, 750], open: [{ sym: 'SPY', pl: 30 }], closed: [{ pnl: 20 }, { pnl: -10 }] }, ssc: { on: true, state: 'scanning', signals: 3, entries: 2, open: [], closed: [{ pnl: 4 }] } };
  const H = { cdr: { days: [{ day: '2026-12-03', pnl: 100 }, { day: '2026-12-04', pnl: 999 }] }, ssc: { days: [] } }, e = run(S, H, false);
  assert.strictEqual(e.t3DP.textContent, '+$40', 'closed 10 + open 30'); assert.strictEqual(e.t3DW.textContent, '10:40 to 12:30'); assert.strictEqual(e.t3DTr.textContent, '2 · 50%'); assert.strictEqual(e.t3DAL.textContent, 'Avg per day, 2 days'); assert.strictEqual(e.t3DAv.textContent, '+$55', '(100 earlier day + 10 today) / 2; today is not double counted from history');
  assert.strictEqual(e.t3SP.textContent, '+$4'); assert.strictEqual(e.t3SSg.textContent, '3 · 2'); assert.strictEqual(e.t3SW.textContent, '09:45 to 11:30'); assert.strictEqual(e.t3SAv.textContent, '+$4'); assert.strictEqual(e.t3PH.textContent, 'Open positions (2)'); assert.strictEqual(e.t3Pos.children.length, 1);
  assert.strictEqual(run(S, H, true).t3DP, undefined, 'guest: untouched'); assert.strictEqual(run({ day: 'd', auto: {} }, H, false).t3DP, undefined, 'no cdr/ssc in the payload: untouched');
  const z = run({ day: '2026-12-04', cdr: { on: true, state: 'off', window: [640, 750], open: [], closed: [] }, ssc: { on: false, state: 'off', open: [], closed: [] } }, { cdr: { days: [] }, ssc: { days: [] } }, false); assert.strictEqual(z.t3DAv.textContent, '--'); assert.strictEqual(z.t3PH.textContent, 'Open positions (1)');
  ['t3D', 't3S', 't3DP', 't3SP', 't3DSt', 't3SSt'].forEach(id => assert.ok(HTML.includes('id="' + id + '"'), id)); assert.ok(!/innerHTML/.test(cut(HTML, 'top5')), 'text only');
  assert.strictEqual((HTML.match(/try\{top5\(\)\}catch\(e\)\{\}/g) || []).length, 2, 'drawn on every poll and when the history arrives');
  // 2026-12-05 (James: "display all our live trades on the scoreboard"): Sweep, ORB, ORBN, X9, FP open trades are listed with P&L times contracts; csk and cdr are not listed twice
  const S2 = Object.assign({}, S, { others: [
    { book: 'orb', label: 'ORB', desc: 'SPY 600C x5', qty: 5, entry: 1.00, bid: 1.20 },
    { book: 'main', label: 'Sweep', desc: 'QQQ 500P x1', qty: 1, entry: 2.00, bid: 1.90 },
    { book: 'x9', label: 'X9', desc: 'SPY 601C', entry: 1.00 },
    { book: 'csk', label: 'CSK', desc: 'SPY call spread', pl: 5 }, { book: 'cdr', label: 'CDR', desc: 'SPY condor' }] });
  const e2 = run(S2, H, false), rows = e2.t3Pos.children.map(r => r.children.map(c => c.textContent));
  assert.strictEqual(rows.length, 4, 'condor + orb + sweep + x9; csk and cdr from others skipped'); assert.deepStrictEqual(rows[1], ['ORB', 'SPY 600C x5 (before fees)', '+$100'], '(1.20 - 1.00) x 100 x 5 contracts'); assert.deepStrictEqual(rows[2], ['SWEEP', 'QQQ 500P x1 (before fees)', '-$10']); assert.strictEqual(rows[3][2], 'waiting for a price', 'no bid yet'); assert.strictEqual(e2.t3PH.textContent, 'Open positions (5)', 'the 1 already listed + 4');
  assert.ok(/\*100\*\(x\.qty\|\|1\)/.test(HTML), 'the Other books panel P&L is also times contracts');
});
(async () => { for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.log('FAIL ' + n + '\n' + (e && e.stack || e)); } } console.log(pass + '/' + tests.length + ' passed'); process.exit(pass === tests.length ? 0 : 1); })();
