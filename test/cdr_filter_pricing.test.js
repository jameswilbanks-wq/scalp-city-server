/* bt53 harness checks (docs/cdr-filter-pricing-study-spec.md): haircut arithmetic (8h per condor), each filter, per-all-sessions maths, verdict rule, calibration fallback, default run unchanged, launcher wired. Offline, stubbed bars. */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const S = require('../studies/study_cdr.js');

/* ---- stub market: 3 EST sessions of a chop range 99.75-100.25 (width 0.5), one SPY condor per day ---- */
const iso = (d, m) => d + 'T' + String(Math.floor((m + 300) / 60)).padStart(2, '0') + ':' + String((m + 300) % 60).padStart(2, '0') + ':00Z';
function dayBars(d, o) {
  const b = []; o = o || {};
  for (let m = 570; m < 960; m++) {
    const k = Math.floor((m - 570) / 5); let p = m < 630 ? (k % 2 === 0 ? 100.1 : 99.9) : 100.0, h, l;
    if (m < 630 && k === 11 && o.last) p = o.last;
    if (m >= 640 && m < 645 && o.sig) p = o.sig;
    if (m >= 900) p = o.late || 100.0;
    h = l = p;
    if (m === 570) h = 100.25;                      // rejection wick at the top (bar 0 closes 100.1)
    if (m === 575) l = 99.75;                       // rejection wick at the bottom (bar 1 closes 99.9)
    if (m === 630 && o.wick) h = 100.3;             // wick beyond the range before the signal (F3)
    b.push({ t: iso(d, m), o: p, h, l, c: p });
  }
  return b;
}
const DAYS = { '2026-12-01': dayBars('2026-12-01', { late: 100.9 }), '2026-12-02': dayBars('2026-12-02', { last: 99.76, sig: 100.12 }), '2026-12-03': dayBars('2026-12-03', { wick: true }) };
const OPT = { P: { 99: [0.30, 0.05], 98: [0.10, 0.02], 97: [0.05, 0.02], 96: [0.01, 0.01], 95: [0.01, 0.01] }, C: { 101: [0.30, 0.05], 102: [0.10, 0.02], 103: [0.05, 0.02], 104: [0.01, 0.01], 105: [0.01, 0.01] } };
const ap = async (p, q) => {
  if (p.indexOf('/stocks/') >= 0) { const all = []; Object.keys(DAYS).forEach(d => all.push(...DAYS[d])); return { bars: all }; }
  const bars = {}; String(q.symbols).split(',').forEach(sym => { const ymd = sym.slice(3, 9), d = '20' + ymd.slice(0, 2) + '-' + ymd.slice(2, 4) + '-' + ymd.slice(4, 6), k = +sym.slice(10) / 1000, v = OPT[sym[9]][k];
    if (v) bars[sym] = [{ t: iso(d, 600), c: v[0] }, { t: iso(d, 650), c: v[1] }]; });
  return { bars };
};
const run = o => S(ap, async () => {}, Object.assign({ syms: ['SPY'], from: '2026-12-01', to: '2026-12-04', gap: 0 }, o));

(async () => {
  const base = await run({});
  assert.strictEqual(base.res['SPY|lock'].n, 3, 'default run: 3 condors');
  assert.strictEqual(base.res['SPY|lock'].avg, 34, 'P0 pnl (0.40 - 0.06) x 100');
  assert.ok(!base.rows53 && !base.pos53, 'default run adds nothing');

  const r = await run({ bt53: true, cal: { SPY: { h: 0.02 } } });
  assert.deepStrictEqual(r.res, base.res, 'bt53 option leaves the bt16 numbers identical');
  assert.strictEqual(r.rows53.length, 3);
  const [d1, d2, d3] = r.rows53;
  assert.deepStrictEqual([d1.p.P0.pnl, d2.p.P0.pnl, d3.p.P0.pnl], [34, 34, 34]);
  assert.strictEqual(d1.p.P1.pnl, 18, 'h 0.02: 8h = 0.16 off a 0.34 gain');
  assert.strictEqual(d1.p.P1h.pnl, 26, 'h 0.01: 8h = 0.08');
  assert.strictEqual(d1.p.P1d.pnl, 2, 'h 0.04: credit 0.24, no target, exits on time at debit 0.22');
  assert.strictEqual(d1.p.P1d.why, 'time');
  assert.strictEqual(d1.p.P1.credit, 0.32, 'entry credit is P0 credit minus 4h');
  assert.deepStrictEqual([d1.f1, d1.f2, d1.f3, d1.f4], [false, false, false, false], 'day 1: no prior session, drift 0.1 of width, no wick');
  assert.deepStrictEqual([d2.f1, d2.f2, d2.f3, d2.f4], [true, true, false, true], 'day 2: drift 0.72 W, gap 0.9 vs 0.5 W');
  assert.deepStrictEqual([d3.f1, d3.f2, d3.f3, d3.f4], [false, false, true, true], 'day 3: a 5-min high above the range before the signal');

  const sm = S.summarize53(r.rows53, r.n);
  assert.strictEqual(r.n.SPY.sessLock, 3);
  assert.strictEqual(sm.cells.P1['SPY|lock|base'].perSession, 18, '54 / 3 sessions');
  assert.strictEqual(sm.cells.P1['SPY|lock|F1'].n, 2, 'F1 removes day 2');
  assert.strictEqual(sm.cells.P1['SPY|lock|F4'].n, 1, 'F4 keeps day 1 only');
  assert.strictEqual(sm.cells.P1['SPY|lock|F4'].perSession, 6, 'removing trades lowers per-all-sessions: 18 / 3');
  assert.strictEqual(sm.baseline, 'NOT VIABLE', 'QQQ missing in this stub, so not viable');
  assert.ok(sm.filters.F1.cellVerdicts.every(v => v === 'INCONCLUSIVE'), 'under 15 condors in every cell');
  assert.strictEqual(r.pos53.filters.F4.verdict, 'INCONCLUSIVE');

  /* frozen verdict rule on synthetic rows: 20 condors a cell, filter drops the 5 losers */
  const mk = (sym, split) => Array.from({ length: 40 }, (_, i) => ({ sym, split, f1: i < 5, f2: false, f3: false, f4: i < 5, p: { P1: { pnl: i < 5 ? -50 : 10, why: i < 5 ? 'range-break' : 'target' }, P0: null, P1h: null, P1d: null } }));
  let rows = []; ['SPY', 'QQQ'].forEach(s => ['train', 'lock'].forEach(p => { rows = rows.concat(mk(s, p)); }));
  const nn = { SPY: { sessTrain: 100, sessLock: 100 }, QQQ: { sessTrain: 100, sessLock: 100 } };
  const v = S.summarize53(rows, nn);
  assert.strictEqual(v.cells.P1['SPY|lock|base'].perSession, (35 * 10 - 5 * 50) / 100);
  assert.strictEqual(v.baseline, 'VIABLE');
  assert.strictEqual(v.filters.F1.verdict, 'SUPPORTED', '35 condors a cell, 3.5 vs 1.0 per session');
  assert.strictEqual(v.filters.F2.verdict, 'NOT SUPPORTED', 'a filter that removes nothing cannot beat the baseline');
  assert.strictEqual(S.summarize53(rows.map(x => Object.assign({}, x, { p: { P1: { pnl: -1, why: 'target' } } })), nn).baseline, 'NOT VIABLE');

  /* calibration: median half-spread from leg quotes, fallback below the minimum */
  const t = Array.from({ length: 5 }, () => ({ sym: 'SPY', lAsk: 0.12, lBid: 0.10, sAsk: 0.31, sBid: 0.30 }));
  const c = S.calibrate(t, 4), f = S.calibrate(t);
  assert.strictEqual(c.SPY.n, 10); assert.strictEqual(c.SPY.fallback, false); assert.strictEqual(c.SPY.median, 0.0075, "median of 0.01 and 0.005 legs");
  assert.strictEqual(f.SPY.fallback, true); assert.strictEqual(f.SPY.h, 0.02, 'under 200 quotes: 0.02');
  assert.strictEqual(f.QQQ.n, 0); assert.strictEqual(f.QQQ.h, 0.02);

  const SRC = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(SRC.includes("await kset('bt53', await SC(ap, kset, { bt53: true, key: 'bt53', cal: SC.calibrate(trades) }))"), 'bt53 launcher');
  assert.ok(SRC.includes("await kset('bt16', await require('./studies/study_cdr.js')(ap, kset));"), 'bt16 launcher unchanged');
  assert.ok(SRC.includes("{ rows: true, key: 'bt52' }"), 'bt52 launcher unchanged');
  console.log('ok');
})().catch(e => { console.error(e); process.exit(1); });
