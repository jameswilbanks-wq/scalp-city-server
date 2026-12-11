/* ORB credit spread book (James 2026-12-11: "Paper book now. also add if the price breaks below do the same but opposite"). Proves src/orb_cs.js rules, the server's
   ocsLook/ocsManage (entry side and strikes, 50% take profit, settle at the close, logged-only stops), the scoreboard payload ocsOut and the page card ocsScore, and the wiring. Run: node test/ocs.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm'), O = require('../src/orb_cs.js');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'deck.html'), 'utf8'), SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), tests = [], t = (n, f) => tests.push([n, f]);
function cut(src, name) { const i = src.indexOf('function ' + name + '('); assert.ok(i >= 0, name); let d = 0; for (let k = src.indexOf('{', i); k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}') { d--; if (d === 0) return src.slice(src.lastIndexOf('\n', i) + 1, k + 1); } } throw new Error('unbalanced ' + name); }
const money = (n, sign) => (n < 0 ? '-' : sign && n > 0 ? '+' : '') + '$' + Math.abs(Math.round(n)).toLocaleString('en-US'), cls = n => n > 0 ? 'up' : n < 0 ? 'dn' : 'flat';
// a day: range 9:30-10:29 between 99 and 101, then the given closes from 10:30
const day = closes => { const b = []; for (let m = 570; m < 630; m++) b.push({ t: m, min: m, day: 'D', h: 101, l: 99, c: 100 }); closes.forEach((c, i) => b.push({ t: 630 + i, min: 630 + i, day: 'D', h: c, l: c, c })); return b; };

t('rules: range, first 2-minute candle close beyond it up or down, too early, late break skipped, no break by 14:00, short range skipped', () => {
  assert.deepStrictEqual(O.range(day([])), { hi: 101, lo: 99, n: 60 });
  assert.strictEqual(O.signal(day([]), 629), null); assert.strictEqual(O.signal(day([100.5]), 631), null);
  const up = O.signal(day([100.5, 101.2, 98]), 633); assert.strictEqual(up.dir, 1); assert.strictEqual(up.bar.min, 631);
  assert.strictEqual(O.signal(day([100, 98.9]), 631).dir, -1); assert.strictEqual(O.signal(day([101.5, 100.5, 100, 100]), 634), null, 'a 1-minute poke that closes the 2-minute candle back inside is not a break');
  assert.ok(/too late/.test(O.signal(day([100, 101.2]), 640).skip));
  assert.ok(/by 14:00/.test(O.signal(day([100]), 840).skip)); assert.strictEqual(O.signal(day([100]), 700), null);
  assert.ok(/not enough/.test(O.signal(day([]).slice(10), 631).skip));
});
t('rules: short leg |delta| nearest 0.30 on the right side, $1 long leg, settle capped at width, take profit needs two fresh reads at half the credit', () => {
  const c = [{ id: 'a', strike: 98, delta: -0.22 }, { id: 'b', strike: 99, delta: -0.31 }, { id: 'c', strike: 101, delta: 0.29 }, { id: 'd', strike: 100.5, delta: NaN }];
  assert.strictEqual(O.pickShort(c, 1, 100).id, 'b'); assert.strictEqual(O.pickShort(c, -1, 100).id, 'c'); assert.strictEqual(O.pickShort([], 1, 100), null);
  const T1 = 3 / 24 / 365, dP = O.impliedDelta('put', 100, 99, 0.55, T1), dC = O.impliedDelta('call', 100, 101, 0.55, T1); assert.ok(dP < -0.2 && dP > -0.45 && dC > 0.2 && dC < 0.45 && Number.isNaN(O.impliedDelta('put', 100, 99, 0, T1)) && Number.isNaN(O.impliedDelta('put', 100, 99, 99, T1)), 'delta from the quote mid, no feed delta needed');
  assert.strictEqual(O.longStrike(99, 1), 98); assert.strictEqual(O.longStrike(101, -1), 102);
  assert.strictEqual(O.settle(1, 99, 1, 100), 0); assert.strictEqual(+O.settle(1, 99, 1, 98.6).toFixed(2), 0.4); assert.strictEqual(O.settle(1, 99, 1, 90), 1); assert.strictEqual(+O.settle(-1, 101, 1, 101.3).toFixed(2), 0.3);
  const p = { creditMid: 0.4 }; assert.strictEqual(O.tpHit(p, 0.2, true), false); assert.strictEqual(O.tpHit(p, 0.2, true), true);
  const p2 = { creditMid: 0.4 }; O.tpHit(p2, 0.2, true); assert.strictEqual(O.tpHit(p2, 0.2, false), false); assert.strictEqual(O.tpHit(p2, 0.21, true), false);
});

const OCS = O;
// server functions in a sandbox: Alpaca-shaped quotes, no network
const srv = env => {
  const ctx = { OCS, P: env.P, OCS_ON: env.on !== false, OCS_SYMS: ['SPY'], signals: [],
    marketOpen: () => env.open !== false, nowET: () => ({ day: 'D', min: env.min }), autoCloseMin: async () => env.close === undefined ? 960 : env.close, saveRec: () => {}, iso: ms => 'T' + ms, ensureBars: async () => {},
    getChain: async () => ({ dates: ['D'] }), getInst: async (ch, d, type) => env.inst[type],
    cskQuotes: async ids => { const o = {}; ids.forEach(i => { if (env.q[i]) o[i] = Object.assign({ updated_at: new Date().toISOString() }, env.q[i]); }); return o; } };
  ctx.logSignal = (s, sig, px, action, why) => ctx.signals.push({ s, dir: sig.dir, trig: sig.trig, action, why });
  vm.runInNewContext(['ocsLook', 'ocsClose', 'ocsManage'].map(n => cut(SRV, n)).join('\n') + '\nthis.ocsLook = ocsLook; this.ocsManage = ocsManage;', ctx); return ctx;
};
const INST = { put: [{ id: 'P98', strike: 98 }, { id: 'P99', strike: 99 }, { id: 'P100', strike: 100 }], call: [{ id: 'C100', strike: 100 }, { id: 'C101', strike: 101 }] };
const Q = { P98: { bid_price: '0.20', ask_price: '0.22', delta: -0.2 }, P99: { bid_price: '0.60', ask_price: '0.62', delta: -0.31 }, P100: { bid_price: '1.0', ask_price: '1.1', delta: -0.45 }, C100: { bid_price: '0.5', ask_price: '0.52', delta: 0.3 }, C101: { bid_price: '0.1', ask_price: '0.12', delta: 0.1 } };
t('entry: break above sells the put spread at the bid/ask (short 30-delta put, long $1 lower), once per day; break below sells the call spread; skips are logged', async () => {
  const P = { rec: { day: 'D', signals: [] }, bars: { SPY: day([100, 101.5]) }, info: { SPY: { bar: { c: 101.5 } } } }, c = srv({ P, min: 631, inst: INST, q: Q });
  await c.ocsLook(); const p = P.rec.ocsk.open[0];
  assert.deepStrictEqual([p.dir, p.type, p.ks, p.kl, p.instS, p.instL, p.creditNat, p.creditMid, p.hi, p.lo], [1, 'put', 99, 98, 'P99', 'P98', 0.38, 0.4, 101, 99]);
  assert.ok(/sold put credit spread 99\/98/.test(c.signals[0].why)); await c.ocsLook(); assert.strictEqual(P.rec.ocsk.open.length, 1);
  const P2 = { rec: { day: 'D' }, bars: { SPY: day([100, 98.5]) }, info: {} }, c2 = srv({ P: P2, min: 631, inst: INST, q: Q }); await c2.ocsLook();
  assert.deepStrictEqual([P2.rec.ocsk.open[0].type, P2.rec.ocsk.open[0].ks, P2.rec.ocsk.open[0].kl], ['call', 100, 101]);
  const P3 = { rec: { day: 'D' }, bars: { SPY: day([100, 101.5]) }, info: {} }, c3 = srv({ P: P3, min: 631, inst: INST, q: Q, close: 780 }); await c3.ocsLook();
  assert.strictEqual(P3.rec.ocsk.open.length, 0); assert.ok(!P3.rec.ocsk.done.SPY, 'early close: no entry, retried'); const c3b = srv({ P: P3, min: 640, inst: INST, q: Q, close: 780 }); await c3b.ocsLook(); assert.ok(/too late/.test(c3b.signals[0].why));
  const P4 = { rec: { day: 'D' }, bars: { SPY: day([100, 101.5]) }, info: {} }, c4 = srv({ P: P4, min: 631, inst: INST, q: {} }); await c4.ocsLook(); assert.ok(/delta near 0.30/.test(c4.signals[0].why));
  const P5 = { rec: { day: 'D' }, bars: { SPY: day([100, 101.5]) }, info: {} }, c5 = srv({ P: P5, min: 631, inst: INST, q: Q, on: false }); await c5.ocsLook(); assert.strictEqual(P5.rec.ocsk, undefined);
});
const OPEN = () => ({ book: 'ocs', sym: 'SPY', dir: 1, type: 'put', exp: 'D', ks: 99, kl: 98, instS: 'P99', instL: 'P98', t0: 1, entryU: 101.5, hi: 101, lo: 99, creditNat: 0.38, creditMid: 0.4, width: 1 });
t('manage: 50% take profit on the second fresh read, bought back at the natural price; candidate stops only logged; held spreads settle after the close', async () => {
  const P = { rec: { day: 'D', ocsk: { open: [OPEN()], trades: [], pnl: 0, done: { SPY: true } } }, bars: {}, info: { SPY: { bar: { c: 100.8 } } } };
  const q = { P99: { bid_price: '0.30', ask_price: '0.32' }, P98: { bid_price: '0.10', ask_price: '0.12' } }, c = srv({ P, min: 700, inst: INST, q });
  await c.ocsManage(); assert.strictEqual(P.rec.ocsk.open.length, 1, 'mid 0.20 once'); assert.ok(P.rec.ocsk.open[0].sInside, 'close back inside the range is logged'); assert.ok(!P.rec.ocsk.open[0].s2x);
  await c.ocsManage(); const tr = P.rec.ocsk.trades[0];
  assert.strictEqual(P.rec.ocsk.open.length, 0); assert.strictEqual(tr.closeNat, 0.22); assert.strictEqual(tr.pnl, 16); assert.strictEqual(P.rec.ocsk.pnl, 16); assert.ok(/take profit/.test(tr.reason)); assert.strictEqual(tr.sInside.pnl, 16);
  const P2 = { rec: { day: 'D', ocsk: { open: [OPEN()], trades: [], pnl: 0, done: {} } }, bars: { SPY: [{ c: 98.7 }] }, info: {} }, c2 = srv({ P: P2, min: 961, open: false, inst: INST, q: {} });
  await c2.ocsManage(); assert.strictEqual(P2.rec.ocsk.trades[0].pnl, 8); assert.strictEqual(P2.rec.ocsk.trades[0].reason, 'expired in the money');
  const P3 = { rec: { day: 'D', ocsk: { open: [OPEN()], trades: [], pnl: 0, done: {} } }, bars: {}, info: { SPY: { bar: { c: 101.4 } } } }, c3 = srv({ P: P3, min: 700, inst: INST, q: { P99: { bid_price: '0.9', ask_price: '0.92' }, P98: { bid_price: '0.05', ask_price: '0.07' } } });
  await c3.ocsManage(); await c3.ocsManage(); assert.strictEqual(P3.rec.ocsk.open.length, 1, 'no stop: a 2x credit move does not close it'); assert.ok(P3.rec.ocsk.open[0].s2x);
});

const out = (r, o) => { o = o || {}; const ctx = { OCS_ON: o.on !== false, OCS_SYMS: ['SPY', 'QQQ'], nowET: () => ({ day: 'D', min: o.min === undefined ? 700 : o.min }), marketOpen: () => o.open !== false }; return JSON.parse(JSON.stringify(vm.runInNewContext(cut(SRV, 'ocsOut') + '\nocsOut(r)', Object.assign(ctx, { r })))); };
t('payload: states, open P&L = (credit - cost to close) x 100, skip reason per symbol, closed rows', () => {
  assert.strictEqual(out(null, { min: 480, open: false }).state, 'waits for the open'); assert.strictEqual(out({}, { min: 600 }).state, 'range forming until 10:30'); assert.strictEqual(out({}).state, 'watching for a break'); assert.strictEqual(out({}, { min: 845 }).state, 'window over'); assert.strictEqual(out({}, { on: false }).state, 'off');
  const r = out({ ocsk: { open: [Object.assign(OPEN(), { live: { closeNat: 0.2 } })], trades: [{ sym: 'QQQ', dir: -1, strike: 610, kl: 611, pnl: -62, reason: 'expired in the money' }], pnl: -62, done: { SPY: true, QQQ: true } }, signals: [] });
  assert.strictEqual(r.open[0].pl, 18); assert.strictEqual(r.open[0].desc, 'SPY 99/98P x1'); assert.strictEqual(r.closed[0].desc, 'QQQ 610/611C'); assert.strictEqual(r.syms[0].state, 'in a spread'); assert.strictEqual(r.syms[1].state, 'closed');
  assert.strictEqual(out({ ocsk: { open: [OPEN()], trades: [], pnl: 0, done: {} } }).open[0].pl, null);
  assert.strictEqual(out({ ocsk: { open: [], trades: [], pnl: 0, done: { QQQ: true } }, signals: [{ sym: 'QQQ', trig: 'ocs', why: 'orb credit spread: quotes are stale' }] }).syms[1].why, 'quotes are stale');
});
const page = S => { const el = {}, $ = id => el[id] || (el[id] = { id, textContent: '', className: '', style: {} }); new Function('S', '$', 'money', 'cls', cut(HTML, 'ocsScore') + '\nocsScore();')(S, $, money, cls); return el; };
t('page card: totals, open line, win rate; no payload hides it', () => {
  const e = page({ ocs: { on: true, state: 'in a spread', syms: [{ sym: 'SPY', state: 'in a spread', why: '' }], open: [{ desc: 'SPY 99/98P x1', credit: 0.38, cost: 0.2, pl: 18 }], closed: [{ pnl: -62 }, { pnl: 16 }] } });
  assert.strictEqual(e.ocsScore.style.display, ''); assert.strictEqual(e.ocTotal.textContent, '-$28'); assert.strictEqual(e.ocOpen.textContent, '+$18'); assert.strictEqual(e.ocReal.textContent, '-$46'); assert.strictEqual(e.ocWin.textContent, '50%');
  assert.ok(/sold for \$0\.38, costs \$0\.20 to close, \+\$18/.test(e.ocList.textContent)); assert.ok(/no stop, UNTESTED/.test(e.ocState.textContent));
  assert.strictEqual(page({}).ocsScore.style.display, 'none');
});
t('wiring: tick loop, James-only payload, Books card and roster, open-position check, day total; card code is display only; no broker order', () => {
  assert.ok(/await ocsLook\(\); await ocsManage\(\)/.test(SRV)); assert.ok(/OCS_SYMS = \(process\.env\.OCS_SYMS \|\| 'SPY'\)/.test(SRV), 'one trade a day: SPY only'); assert.ok(/out\.ocs = ocsOut\(r\)/.test(SRV)); assert.ok(/ocsk: n\('ocsk'\)/.test(SRV)); assert.ok(/'orb2k', 'ocsk', 'gpfk', 'gfdk'/.test(SRV));
  assert.ok(/\['ocs', 'ORB credit spread', OCS_ON/.test(SRV)); assert.ok(/ocs: \(\(\) => \{ const o = one\('ocsk'\)/.test(SRV)); assert.ok(/\['t3OC','ocs','ORB credit spread',B\.ocs/.test(HTML)); assert.ok(/if\(!GUEST\)ocsScore\(\);/.test(HTML));
  assert.ok(/id="ocsScore"/.test(HTML) && ['ocTotal', 'ocOpen', 'ocReal', 'ocWin', 'ocSyms', 'ocList', 'ocState'].every(i => HTML.includes('id="' + i + '"')));
  for (const f of [cut(SRV, 'ocsOut'), cut(HTML, 'ocsScore')]) assert.ok(!/saveRec|kset|apTrade|alpacaBuy|alpacaSell|\.push\(|closePaper|exitReason|fetch\(/.test(f), 'display only');
  for (const n of ['ocsLook', 'ocsManage', 'ocsClose']) assert.ok(!/apTrade|alpacaBuy|alpacaSell|wheel2Trade|\/v2\/orders/.test(cut(SRV, n)), 'no broker order');
});

(async () => { let ok = 0; for (const [n, f] of tests) { try { await f(); ok++; console.log('ok   ' + n); } catch (e) { console.log('FAIL ' + n + '\n' + (e.stack || e)); } } console.log(ok + '/' + tests.length + ' passed'); if (ok !== tests.length) process.exit(1); })();
