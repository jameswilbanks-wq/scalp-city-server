/* Gamma pin fly book (James 2026-12-11: "do the same thing with this one", the 1:30 PM Absolute Gamma iron butterfly reel). Proves src/gamma_fly.js (level, settle),
   the server's gpfLook/gpfManage (waits for the 13:30 gamma reading, sells the fly at the bid/ask once a day, no exit before the close, settles at the close), the payload
   gpfOut and the page card gpfScore. Run: node test/gamma_fly.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm'), GPF = require('../src/gamma_fly.js');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'deck.html'), 'utf8'), SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), tests = [], t = (n, f) => tests.push([n, f]);
function cut(src, name) { const i = src.indexOf('function ' + name + '('); assert.ok(i >= 0, name); let d = 0; for (let k = src.indexOf('{', i); k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}') { d--; if (d === 0) return src.slice(src.lastIndexOf('\n', i) + 1, k + 1); } } throw new Error('unbalanced ' + name); }
const money = (n, sign) => (n < 0 ? '-' : sign && n > 0 ? '+' : '') + '$' + Math.abs(Math.round(n)).toLocaleString('en-US'), cls = n => n > 0 ? 'up' : n < 0 ? 'dn' : 'flat';
const DAY = '2026-12-11', AT = (h, m) => Date.parse(DAY + 'T' + String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':00-05:00');
// open interest: the 101 strike is the biggest unsigned gamma (calls and puts both count); a far-dated 103 call with huge OI only wins over the whole window
const row = (type, strike, oi, exp) => ({ sym: type[0] + strike + (exp || DAY), type, strike, oi, exp: exp || DAY });
const ROWS = [row('call', 99, 100), row('put', 99, 300), row('call', 100, 200), row('put', 100, 200), row('call', 101, 3000), row('put', 101, 3000), row('call', 103, 50), row('call', 103, 900000, '2026-12-14')];
const IV = {}; ROWS.forEach(r => { IV[r.sym] = 0.2; });
const ST = gexAt => ({ oiRows: ROWS, ivMap: IV, gexAt, oiRef: DAY });

t('rules: Absolute Gamma = largest unsigned gamma x OI on the same-day expiry; level waits for a reading from 13:30 on; settle capped at the wing', () => {
  assert.strictEqual(GPF.absGamma(ROWS.filter(r => r.exp === DAY), IV, 100.3, AT(13, 31)), 101);
  assert.strictEqual(GPF.absGamma([], IV, 100, AT(13, 31)), null);
  const lv = GPF.level(ST(AT(13, 31)), 100.3, AT(13, 31), DAY); assert.strictEqual(lv.k, 101); assert.strictEqual(lv.kAll, 103);
  assert.strictEqual(GPF.level(ST(AT(13, 20)), 100.3, AT(13, 31), DAY), null, 'gamma read before 13:30');
  assert.strictEqual(GPF.level(Object.assign(ST(AT(13, 31)), { oiRef: '2026-12-10' }), 100.3, AT(13, 31), DAY), null, 'yesterday\'s open interest');
  assert.strictEqual(GPF.level(null, 100, AT(13, 31), DAY), null);
  assert.strictEqual(GPF.settle(101, 2, 101), 0); assert.strictEqual(+GPF.settle(101, 2, 100.4).toFixed(2), 0.6); assert.strictEqual(GPF.settle(101, 2, 110), 2); assert.strictEqual(+GPF.settle(101, 2, 102.5).toFixed(2), 1.5);
});

const srv = env => {
  const ctx = { Date: class extends Date { static now() { return AT(13, 35); } }, GPF, P: env.P, GPF_ON: env.on !== false, GPF_WING: 2, signals: [],
    marketOpen: () => env.open !== false, nowET: () => ({ day: DAY, min: env.min }), autoCloseMin: async () => env.close === undefined ? 960 : env.close, saveRec: () => {}, iso: ms => 'T' + ms, ensureBars: async () => {},
    getChain: async () => ({ dates: [DAY] }), getInst: async (ch, d, type) => env.inst[type],
    cskQuotes: async ids => { const o = {}; ids.forEach(i => { if (env.q[i]) o[i] = Object.assign({ updated_at: new Date().toISOString() }, env.q[i]); }); return o; } };
  ctx.logSignal = (s, sig, px, action, why) => ctx.signals.push({ s, dir: sig.dir, trig: sig.trig, action, why });
  vm.runInNewContext(['gpfLook', 'gpfClose', 'gpfManage'].map(n => cut(SRV, n)).join('\n') + '\nthis.gpfLook = gpfLook; this.gpfManage = gpfManage;', ctx); return ctx;
};
const INST = { call: [{ id: 'C100', strike: 100 }, { id: 'C101', strike: 101 }, { id: 'C103', strike: 103 }], put: [{ id: 'P99', strike: 99 }, { id: 'P100', strike: 100 }, { id: 'P101', strike: 101 }] };
const Q = { C101: { bid_price: '0.50', ask_price: '0.52' }, C103: { bid_price: '0.05', ask_price: '0.07' }, P101: { bid_price: '1.30', ask_price: '1.32' }, P99: { bid_price: '0.20', ask_price: '0.22' } };
const PP = gexAt => ({ rec: { day: DAY, signals: [] }, bars: {}, info: { SPY: { bar: { c: 100.3 } } }, lvxSt: { SPY: ST(gexAt) } });
t('entry: waits for 1:30 and for a 13:30 gamma reading, then sells the 99/101/103 fly at the bid/ask once; skips are logged', async () => {
  const P = PP(AT(13, 20)); await srv({ P, min: 809, inst: INST, q: Q }).gpfLook(); assert.strictEqual(P.rec.gpfk, undefined, 'before 13:30');
  const c = srv({ P, min: 811, inst: INST, q: Q }); await c.gpfLook(); assert.strictEqual(P.rec.gpfk.open.length, 0); assert.ok(!P.rec.gpfk.done.SPY, 'old gamma reading: waits');
  P.lvxSt.SPY.gexAt = AT(13, 34); await c.gpfLook(); const p = P.rec.gpfk.open[0];
  assert.deepStrictEqual(JSON.parse(JSON.stringify([p.k, p.kAll, p.w, p.ids, p.creditNat, p.creditMid, p.entryU])), [101, 103, 2, ['C101', 'P101', 'C103', 'P99'], 1.51, 1.55, 100.3]);
  assert.ok(/sold iron butterfly 99\/101\/103 at Absolute Gamma 101 for \$1\.51/.test(c.signals[0].why), c.signals[0].why); assert.strictEqual(c.signals[0].dir, 0);
  await c.gpfLook(); assert.strictEqual(P.rec.gpfk.open.length, 1, 'one a day');
  const P2 = PP(AT(13, 20)), c2 = srv({ P: P2, min: 826, inst: INST, q: Q }); await c2.gpfLook(); assert.ok(/no gamma reading/.test(c2.signals[0].why)); assert.ok(P2.rec.gpfk.done.SPY);
  const P3 = PP(AT(13, 31)), c3 = srv({ P: P3, min: 811, inst: INST, q: Q, close: 780 }); await c3.gpfLook(); assert.ok(!P3.rec.gpfk.done.SPY);
  const c3b = srv({ P: P3, min: 826, inst: INST, q: Q, close: 780 }); await c3b.gpfLook(); assert.ok(/16:00 close/.test(c3b.signals[0].why));
  const P4 = PP(AT(13, 31)), c4 = srv({ P: P4, min: 811, inst: { call: INST.call.slice(0, 2), put: INST.put }, q: Q }); await c4.gpfLook(); assert.ok(/not listed/.test(c4.signals[0].why));
  const P5 = PP(AT(13, 31)), c5 = srv({ P: P5, min: 811, inst: INST, q: Object.assign({}, Q, { C103: { bid_price: '0.6', ask_price: '0.7' }, P99: { bid_price: '1.2', ask_price: '1.3' } }) }); await c5.gpfLook(); assert.ok(/not between 0.03/.test(c5.signals[0].why));
  const P6 = PP(AT(13, 31)), c6 = srv({ P: P6, min: 811, inst: INST, q: Q, on: false }); await c6.gpfLook(); assert.strictEqual(P6.rec.gpfk, undefined);
});
const OPEN = () => ({ book: 'gpf', sym: 'SPY', k: 101, kAll: 103, w: 2, exp: DAY, ids: ['C101', 'P101', 'C103', 'P99'], t0: 1, entryU: 100.3, creditNat: 1.51, creditMid: 1.55 });
t('manage: no exit during the day (only the live cost to close), settles after the close at |last - strike| capped at the wing', async () => {
  const P = { rec: { day: DAY, gpfk: { open: [OPEN()], trades: [], pnl: 0, done: { SPY: true } } }, bars: {}, info: { SPY: { bar: { c: 101.2 } } } }, c = srv({ P, min: 900, inst: INST, q: Q });
  await c.gpfManage(); await c.gpfManage(); assert.strictEqual(P.rec.gpfk.open.length, 1); assert.strictEqual(P.rec.gpfk.open[0].live.closeNat, 1.59);
  const P2 = { rec: { day: DAY, gpfk: { open: [OPEN()], trades: [], pnl: 0, done: {} } }, bars: { SPY: [{ c: 101.4 }] }, info: {} }; await srv({ P: P2, min: 961, open: false, inst: INST, q: {} }).gpfManage();
  assert.strictEqual(P2.rec.gpfk.trades[0].pnl, 111); assert.strictEqual(P2.rec.gpfk.trades[0].reason, 'expired near the pin'); assert.strictEqual(P2.rec.gpfk.pnl, 111);
  const P3 = { rec: { day: DAY, gpfk: { open: [OPEN()], trades: [], pnl: 0, done: {} } }, bars: { SPY: [{ c: 96 }] }, info: {} }; await srv({ P: P3, min: 961, open: false, inst: INST, q: {} }).gpfManage();
  assert.strictEqual(P3.rec.gpfk.trades[0].pnl, -49); assert.strictEqual(P3.rec.gpfk.trades[0].reason, 'expired at max loss');
});

const out = (r, o) => { o = o || {}; const ctx = { GPF, GPF_ON: o.on !== false, GPF_WING: 2, nowET: () => ({ day: DAY, min: o.min === undefined ? 700 : o.min }), marketOpen: () => o.open !== false }; return JSON.parse(JSON.stringify(vm.runInNewContext(cut(SRV, 'gpfOut') + '\ngpfOut(r)', Object.assign(ctx, { r })))); };
t('payload: states, open P&L = (credit - cost to close) x 100, skip reason, closed rows', () => {
  assert.strictEqual(out(null, { min: 480, open: false }).state, 'waits for the open'); assert.strictEqual(out({}).state, 'waits for 1:30 PM'); assert.strictEqual(out({}, { min: 815 }).state, 'reading the 1:30 gamma level'); assert.strictEqual(out({}, { min: 830 }).state, 'window over'); assert.strictEqual(out({}, { on: false }).state, 'off');
  const r = out({ gpfk: { open: [Object.assign(OPEN(), { live: { closeNat: 1.2 } })], trades: [], pnl: 0, done: { SPY: true } }, signals: [] }, { min: 900 });
  assert.strictEqual(r.open[0].pl, 31); assert.strictEqual(r.open[0].desc, 'SPY 99/101/103 fly x1'); assert.strictEqual(r.state, 'in a fly');
  assert.strictEqual(out({ gpfk: { open: [], trades: [{ sym: 'SPY', strike: 101, w: 2, pnl: 111, reason: 'expired near the pin' }], pnl: 111, done: { SPY: true } } }).closed[0].desc, 'SPY 99/101/103 fly');
  assert.strictEqual(out({ gpfk: { open: [], trades: [], pnl: 0, done: { SPY: true } }, signals: [{ sym: 'SPY', trig: 'gpf', why: 'gamma pin fly: quotes are stale' }] }).state, 'skipped (quotes are stale)');
});
const page = S => { const el = {}, $ = id => el[id] || (el[id] = { id, textContent: '', className: '', style: {} }); new Function('S', '$', 'money', 'cls', cut(HTML, 'gpfScore') + '\ngpfScore();')(S, $, money, cls); return el; };
t('page card and wiring: totals, open line, win rate; no payload hides it; tick, roster, books card, journal key', () => {
  const e = page({ gpf: { on: true, state: 'in a fly', wing: 2, open: [{ desc: 'SPY 99/101/103 fly x1', credit: 1.51, cost: 1.2, pl: 31 }], closed: [{ desc: 'SPY 99/101/103 fly', pnl: -49, reason: 'expired at max loss' }] } });
  assert.strictEqual(e.gpfScore.style.display, ''); assert.strictEqual(e.gpTotal.textContent, '-$18'); assert.strictEqual(e.gpOpen.textContent, '+$31'); assert.strictEqual(e.gpWin.textContent, '0%');
  assert.ok(/sold for \$1\.51, costs \$1\.20 to close, \+\$31/.test(e.gpList.textContent)); assert.ok(/Absolute Gamma, \$2 wings, held to the close, UNTESTED/.test(e.gpState.textContent));
  assert.strictEqual(page({}).gpfScore.style.display, 'none');
  assert.ok(/await gpfLook\(\); await gpfManage\(\); \} catch/.test(SRV)); assert.ok(/\['gpf', 'Gamma pin fly', GPF_ON,/.test(SRV)); assert.ok(/gpfk: n\('gpfk'\)/.test(SRV)); assert.ok(/out\.gpf = gpfOut\(r\)/.test(SRV));
  assert.ok(/\['t3GP','gpf','Gamma pin fly',B\.gpf/.test(HTML)); assert.ok(/id="gpfScore"/.test(HTML)); assert.ok(/if\(!GUEST\)gpfScore\(\);/.test(HTML));
});

t('why: names the failing condition when there is no reading', () => { const w = GPF.why({ oiRef: '2026-12-14', oiRows: [{ exp: '2026-12-14', oi: 5, strike: 100 }], ivMap: {}, gexAt: Date.parse('2026-12-14T18:25:00Z') }, 100, Date.parse('2026-12-14T18:46:00Z'), '2026-12-14'); assert.ok(/iv 0/.test(w) && /13:25 ET/.test(w) && /absGamma null/.test(w), w); assert.strictEqual(GPF.why(null, 100, 0, 'x'), 'no levels state'); });

(async () => { let f = 0; for (const [n, fn] of tests) { try { await fn(); console.log('ok   ' + n); } catch (e) { f++; console.log('FAIL ' + n + '\n  ' + (e && e.stack || e)); } } console.log((tests.length - f) + '/' + tests.length + ' passed'); if (f) process.exit(1); })();
