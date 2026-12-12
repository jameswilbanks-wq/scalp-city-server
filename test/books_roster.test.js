/* Books tab roster (James 2026-12-10: "build a full card for all 'live' bots. anything we have paused or retired put just in a list at the bottom as such"). DISPLAY ONLY.
   Proves the server's rosterOut (status from the switches the server runs with), the scalper payload for the variants, and the page's bookPaint (a card for every live book, paused and retired only in the bottom list). Run: node test/books_roster.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'deck.html'), 'utf8'), SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), tests = [], t = (n, f) => tests.push([n, f]);
function cut(src, name) { const i = src.indexOf('function ' + name + '('); assert.ok(i >= 0, name); let d = 0; for (let k = src.indexOf('{', i); k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}') { d--; if (d === 0) return src.slice(i, k + 1); } } throw new Error('unbalanced ' + name); }
const roster = o => { o = Object.assign({ AUTO_ON: true, BOOK_ON: true, GFD_ON: true, AM9_ON: true, EXH_ON: true, CRY_ON: true, CRD_ON: true, ORB_ON: true, ORBN_ON: false, ORB2_ON: true, OCS_ON: true, GPF_ON: true, CSK_ON: true, CDR_ON: true, X9_ON: false, FP_ON: false, WHEEL2_CSP_ON: false, gswState: null, P: {}, SSCP: {}, SSCP2: {}, SSCP3: {}, SSCP3Q: {} }, o); return JSON.parse(JSON.stringify(vm.runInNewContext(cut(SRV, 'rosterOut') + '\nrosterOut()', o))); };
const by = r => Object.fromEntries(r.map(x => [x.k, x]));
t('roster: live books get no reason; paused ones say why; FP is retired; static retired entries are always listed', () => {
  const r = by(roster({}));
  ['auto', 'v1a', 'v2', 'v3', 'gsw', 'gfd', 'am9', 'exh', 'cry', 'orb', 'orb2', 'csk', 'cdr', 'ssc', 'ssc2', 'ssc3', 'ssc3q'].forEach(k => assert.strictEqual(r[k].s, 'live', k));
  assert.strictEqual(r.orbn.s, 'paused'); assert.ok(/2026-11-24/.test(r.orbn.why)); assert.strictEqual(r.x9.s, 'paused'); assert.strictEqual(r.fp.s, 'retired'); assert.ok(/2026-11-18/.test(r.fp.why)); assert.strictEqual(r.wheel2.s, 'paused'); assert.strictEqual(r.mainTriggers.s, 'retired');
  assert.strictEqual(by(roster({ FP_ON: true })).fp.s, 'live'); assert.strictEqual(by(roster({ ORBN_ON: true, X9_ON: true })).orbn.s, 'live');
});
t('roster: a switched-off or self-paused book moves to the list with its reason', () => {
  let r = by(roster({ gswState: { paused: 'down $510 in total' }, P: { gfdSt: { paused: 'average below zero after 100 trades' } }, CSK_ON: false, SSCP3Q: null, AM9_ON: false, EXH_ON: false }));
  assert.strictEqual(r.gsw.s, 'paused'); assert.ok(/down \$510/.test(r.gsw.why)); assert.strictEqual(r.gfd.s, 'paused'); assert.ok(/average below zero/.test(r.gfd.why)); assert.strictEqual(r.csk.s, 'paused'); assert.strictEqual(r.ssc3q.s, 'paused'); assert.strictEqual(r.am9.s, 'paused'); assert.strictEqual(r.exh.s, 'paused'); assert.ok(/EXH=0/.test(r.exh.why)); assert.strictEqual(r.v2.s, 'live');
  r = by(roster({ BOOK_ON: false })); ['v1a', 'v2', 'v3', 'gsw'].forEach(k => assert.strictEqual(r[k].s, 'paused', k));
});
/* the page: bookPaint asks bCard for live books only and lists the others */
function paint(roster, extra) {
  const calls = [], removed = [], el = {}, $ = id => el[id] || (el[id] = { id, style: {}, hidden: true, innerHTML: '', parentNode: null });
  const B = Object.assign({ on: true, key: true, feedAge: 1000, err: '', roster, v1a: { pnl: 1 }, v2: { pnl: 2 }, v3: { pnl: 3 }, gsw: { pnl: 4 }, am9: { pnl: 5 }, exh: { pnl: 12 }, orb: { pnl: 6 }, orb2: { pnl: 7 }, gfd: { pnl: 8 }, orbn: { pnl: 9 }, x9: { pnl: 10 }, fp: { pnl: 11 } }, extra && extra.B);
  const S = { books: B, sscv: { ssc2: { pnl: 5, state: 'scanning', closed: [{ pnl: 3 }, { pnl: -1 }], open: [{}] }, ssc3: null, ssc3q: { pnl: 0, closed: [], open: [] } } };
  ['t3A', 't3C', 't3D', 't3S'].forEach(i => $(i)); ['t3V', 't3V2', 't3V3', 't3GS', 't3AM', 't3EX', 't3O', 't3O2', 't3GD', 't3ON', 't3X9', 't3FP', 't3S2', 't3S3', 't3S3Q'].forEach(i => { $(i).parentNode = { removeChild: x => removed.push(x.id) }; });
  const ctx = { $, S, H: { auto1a: 'h1', orb: 'h2' }, GUEST: false, document: { body: { classList: { contains: () => true } } }, esc: x => String(x).replace(/</g, '&lt;'), bCard: (id, title, x, o) => { if (x) calls.push({ id, title, x, o }); } /* the real bCard returns at once without data */ };
  vm.runInNewContext(cut(HTML, 'bookPaint') + '\nbookPaint()', ctx); return { calls, el, removed };
}
const R = (live, idle) => live.map(k => ({ k, n: k, s: 'live', why: '' })).concat(idle || []);
const ALL = ['v1a', 'v2', 'v3', 'gsw', 'am9', 'exh', 'orb', 'orb2', 'gfd', 'ssc', 'ssc2', 'ssc3', 'ssc3q'];
t('page: every live book gets a card in order, with its history only where one exists; scalper variants build from the payload', () => {
  const p = paint(R(ALL.concat(['orbn', 'x9', 'fp']), []));
  assert.deepStrictEqual(p.calls.map(c => c.title), ['AUTO v1a', 'AUTO v2', 'AUTO v3', 'Gamma switch', '9AM', 'Exhaustion', 'ORB15', 'ORB15-2', 'Gamma Fade', 'ORBN', 'X9', 'FP', 'SPY scalper v2', 'QQQ scalper v3'], 'ssc3 has no payload so no card');
  assert.strictEqual(p.calls[0].o.hist, 'h1'); assert.strictEqual(p.calls[6].o.hist, 'h2'); assert.strictEqual(p.calls[1].o.hist, undefined);
  const s2 = p.calls.find(c => c.title === 'SPY scalper v2').x; assert.deepStrictEqual([s2.pnl, s2.n, s2.wins, s2.open, s2.note], [5, 2, 1, 1, 'scanning']);
  assert.ok(/None: every book is live/.test(p.el.bookBox.innerHTML));
});
t('page: paused and retired books get no card, only a list line with the word and the reason; an old card is removed; old static cards hide', () => {
  const idle = [{ k: 'orbn', n: 'ORBN', s: 'paused', why: 'paused by James 2026-11-24' }, { k: 'x9', n: 'X9', s: 'paused', why: 'paused <b>' }, { k: 'fp', n: 'FP (fair pricing)', s: 'retired', why: 'retired 2026-11-18' }, { k: 'csk', n: 'CSK', s: 'paused', why: 'switched off' }];
  const p = paint(R(ALL, idle)), h = p.el.bookBox.innerHTML;
  assert.ok(!p.calls.some(c => ['ORBN', 'X9', 'FP'].includes(c.title))); assert.ok(/<b>ORBN<\/b><span class="fb u">paused<\/span><span class="ft">paused by James 2026-11-24/.test(h)); assert.ok(/<b>FP \(fair pricing\)<\/b><span class="fb u">retired<\/span>/.test(h)); assert.ok(/paused &lt;b>/.test(h), 'escaped');
  assert.strictEqual(p.el.t3C.style.display, 'none'); assert.strictEqual(p.el.t3A.style.display, ''); assert.strictEqual(p.el.t3S.style.display, '');
  assert.deepStrictEqual(p.removed.sort(), ['t3FP', 't3ON', 't3X9']);
});
/* James 2026-12-10: the ORB15 card showed $0 while its open trade was up $195: the card's headline is closed + open now */
t('payload: each book carries openPl = (bid - entry ask) x 100 x contracts for priced open trades, and how many have no price', () => {
  const r = { orbk: { open: [{ qty: 1, entryAsk: 2.34, live: { bid: 4.29 } }, { qty: 5, entryAsk: 1, live: { bid: 1.1 } }, { qty: 1, entryAsk: 1 }], trades: [], pnl: 0 }, orb2k: { open: [], trades: [{ pnl: 248 }], pnl: 248 } };
  const ctx = { BOOK: { feedAge: () => 1 }, BOOK_ON: true, BOOK_FEED_KEY: 'x', rosterOut: () => [], cryBook: () => ({ pnl: 0, openPl: 0, unp: 0, n: 0, wins: 0, open: 0, note: '' }), crdBook: () => ({ pnl: 0, openPl: 0, unp: 0, n: 0, wins: 0, open: 0, note: '' }), gswState: null, P: {}, r }, b = JSON.parse(JSON.stringify(vm.runInNewContext(cut(SRV, 'bookOut') + '\nbookOut(r)', ctx)));
  assert.strictEqual(b.orb.openPl, 245); assert.strictEqual(b.orb.unp, 1); assert.strictEqual(b.orb.open, 3); assert.strictEqual(b.orb.pnl, 0); assert.strictEqual(b.orb2.openPl, 0); assert.strictEqual(b.orb2.pnl, 248); assert.strictEqual(b.v2.openPl, 0);
});
t('page: the card headline is closed + open, the row says both, a book with nothing open reads as before', () => {
  const store = {}, grid = { kids: [], appendChild(c) { this.kids.push(c); }, insertBefore(c) { this.kids.push(c); } }, mk = () => { const q = {}; return { id: '', className: '', innerHTML: '', querySelector(sel) { const k = sel.match(/data-k=(\w+)/)[1]; return q[k] || (q[k] = { textContent: '', className: '', style: {}, hidden: false }); }, q }; };
  const $ = id => store[id] || null, document = { querySelector: () => grid, createElement: () => mk() };
  const draw = x => { const sandbox = { $, document, S: { day: 'd' }, money: (n, sg) => (n < 0 ? '-' : sg && n > 0 ? '+' : '') + '$' + Math.abs(Math.round(n)), esc: String }; const c = vm.runInNewContext(cut(HTML, 'bCard') + '\nbCard("t3O","ORB15",x,{});$("t3O")', Object.assign(sandbox, { x, $: id => id === 't3O' ? grid.kids[0] || null : null })); return grid.kids[0]; };
  let c = draw({ pnl: 0, openPl: 195, unp: 0, n: 0, wins: 0, open: 1, note: '' }); assert.strictEqual(c.q.p.textContent, '+$195'); assert.strictEqual(c.q.p.className, 'pn num up'); assert.strictEqual(c.q.co.textContent, '$0 closed / +$195 open (1)'); assert.strictEqual(c.q.nt.hidden, true);
  grid.kids.length = 0; c = draw({ pnl: 248, openPl: -48, unp: 1, n: 1, wins: 1, open: 2, note: 'x' }); assert.strictEqual(c.q.p.textContent, '+$200'); assert.strictEqual(c.q.co.textContent, '+$248 closed / -$48 open (2, 1 no price yet)'); assert.strictEqual(c.q.nt.textContent, 'x');
  grid.kids.length = 0; c = draw({ pnl: 60, n: 1, wins: 1, open: 0 }); assert.strictEqual(c.q.p.textContent, '+$60'); assert.strictEqual(c.q.co.textContent, '+$60 closed / none open');
});
/* James 2026-12-10: "ORB15-2 isn't showing up in the closed today section": every other option book's closed trades go to the deck's Closed today list, labelled */
t('closed today: other books are listed with their label; manual and AUTO v1 stay as before', () => {
  const ctx = { closedOut: t => ({ sym: t.sym, pnl: t.pnl, exitT: t.exitT }) }; vm.runInNewContext(SRV.match(/const OTHER_BOOKS = [^\n]*/)[0].replace('const OTHER_BOOKS', 'OTHER_BOOKS') + '\n' + cut(SRV, 'deckClosedOthers'), ctx);
  const out = JSON.parse(JSON.stringify(vm.runInNewContext('deckClosedOthers(r)', Object.assign(ctx, { r: { orb2k: { trades: [{ sym: 'QQQ', pnl: 248, exitT: 'x' }] }, orbk: { trades: [{ sym: 'SPY', pnl: -127 }] }, mank: { trades: [{ sym: 'SPY', pnl: 1 }] } } }))));
  assert.deepStrictEqual(out.map(o => [o.lb, o.sym, o.pnl]).sort(), [['ORB15', 'SPY', -127], ['ORB15-2', 'QQQ', 248]], 'manual is not in this list (it has its own)');
  assert.strictEqual(JSON.stringify(vm.runInNewContext('deckClosedOthers(null)', ctx)), '[]');
  assert.ok(/out\.closedOthers = deckClosedOthers\(r\);/.test(SRV) && /if \(!cfg\.guest\) \{[^\n]*out\.closedOthers/.test(SRV), 'James-only payload');
  assert.ok(/\.concat\(!GUEST&&S&&S\.closedOthers\|\|\[\]\)/.test(HTML) && /c\.lb\?'<span class="pill paper">'\+esc\(c\.lb\)/.test(HTML), 'page lists them with an escaped label');
});
t('wiring: roster and scalper variants are in the James-only payload, display only, no order code', () => {
  assert.ok(/roster: rosterOut\(\)/.test(SRV)); assert.ok(/if \(!cfg\.guest\) \{[^\n]*out\.sscv = \{ ssc2: sscOut\(SSCP2\), ssc3: sscOut\(SSCP3\), ssc3q: sscOut\(SSCP3Q\) \}/.test(SRV)); assert.ok(/am9: one\('am9k'\)/.test(SRV)); assert.ok(/exh: one\('exhk'\)/.test(SRV));
  for (const f of [cut(SRV, 'rosterOut'), cut(HTML, 'bookPaint')]) assert.ok(!/saveRec|kset|apTrade|alpacaBuy|alpacaSell|closePaper|exitReason|fetch\(/.test(f), 'display only');
});
(async () => { let pass = 0; for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.error('FAIL ' + n + '\n' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
