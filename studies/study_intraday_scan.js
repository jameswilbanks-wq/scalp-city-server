/* bt47 intraday signal scan (spec FROZEN 2026-12-04: docs/intraday-signal-scan-spec.md; James 2026-12-04: "let's do 1,2,3,4 and 5 but with 5 instead of $10 per trade let's shoot for something higher if we're going to have less trades per day."). RESEARCH ONLY: pure functions, no network, no env, no orders, no kv. Stock-level gross edge per trade for five signal families at fixed hold times, against share and option-equivalent cost lines. */
'use strict';
const OPEN = 570, DEC0 = 585, DEC1 = 925, HZ = [1, 3, 5, 10], BOOT = 2000, STRESS_BP = 0.5, OPT_BP = 2.0, SHARES = [100, 300, 500], TIERS = [25, 50, 100], R_PROB = 0.02, MIN_TRADES = 200, W1_END = 690;
const r2 = x => x === null || x === undefined || !isFinite(x) ? null : Math.round(x * 100) / 100, r3 = x => x === null || x === undefined || !isFinite(x) ? null : Math.round(x * 1000) / 1000;
const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0;
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const sign = x => x > 0 ? 1 : x < 0 ? -1 : 0;
/* P = study_sig.prep output { bars, days, closeMin }. One record per session with a minute-indexed slot array. */
function sessions(P) {
  const out = []; let prevClose = null;
  for (const D of P.days) {
    const slots = new Array(390).fill(null), list = [];
    for (let i = D.start; i <= D.end; i++) { const b = P.bars[i]; if (b.min >= OPEN && b.min < 960) { slots[b.min - OPEN] = b; list.push(b); } }
    const bar = list.find(b => b.min === 599), d = bar && prevClose ? sign(bar.c / prevClose - 1) : 0;
    out.push({ day: D.day, slots, list, close: P.closeMin[D.day] || 960, early: !!P.closeMin[D.day], prevClose, d });
    if (list.length) prevClose = list[list.length - 1].c;
  }
  return out;
}
/* signal lists per family for one session: [{ m (decision bar start minute), side }] in time order, decision window only */
function signalsOf(S) {
  const L = S.list, out = { F1: [], F2: [], F3: [], F4: [] }, add = (k, i, side) => { const m = L[i].min; if (m >= DEC0 && m <= DEC1 && side) out[k].push({ m, side }); };
  let gv = 0, wv = 0; const vw = [];
  const or = L.filter(b => b.min >= 570 && b.min < 585), ORH = or.length >= 12 ? Math.max.apply(null, or.map(b => b.h)) : null, ORL = or.length >= 12 ? Math.min.apply(null, or.map(b => b.l)) : null;
  let armL = false, armS = false, doneL = false, doneS = false;
  for (let i = 0; i < L.length; i++) {
    const b = L[i]; gv += b.v; wv += (b.h + b.l + b.c) / 3 * b.v; vw.push(gv > 0 ? wv / gv : b.c);
    // F1 VWAP pullback continuation (live scalper rule, whole window)
    if (i >= 6) { const p = L[i - 1], rising = vw[i] > vw[i - 6], falling = vw[i] < vw[i - 6]; let side = 0; if (rising && p.l <= vw[i - 1] && vw[i - 1] <= p.c && b.c > Math.max(p.h, vw[i])) side = 1; if (falling && p.c <= vw[i - 1] && vw[i - 1] <= p.h && b.c < Math.min(p.l, vw[i])) side = -1; add('F1', i, side); }
    // F2 opening-range retest
    if (ORH !== null && b.min >= 585) {
      if (armL && !doneL && b.l <= ORH && b.c > ORH) { add('F2', i, 1); doneL = true; }
      if (armS && !doneS && b.h >= ORL && b.c < ORL) { add('F2', i, -1); doneS = true; }
      if (!armL && b.c > ORH) armL = true; if (!armS && b.c < ORL) armS = true;
    }
    // F3 range and volume thrust, continuation
    if (i >= 20) { let sr = 0, sv = 0; for (let k = i - 20; k < i; k++) { sr += L[k].h - L[k].l; sv += L[k].v; } if (b.h - b.l >= 2 * sr / 20 && b.v >= 2 * sv / 20 && sr > 0 && sv > 0) add('F3', i, sign(b.c - b.o)); }
    // F4 Bollinger stretch fade
    if (i >= 19) { let s = 0; for (let k = i - 19; k <= i; k++) s += L[k].c; const mu = s / 20; let q = 0; for (let k = i - 19; k <= i; k++) q += (L[k].c - mu) * (L[k].c - mu); const sd = Math.sqrt(q / 20); if (sd > 0) add('F4', i, b.c < mu - 2 * sd ? 1 : b.c > mu + 2 * sd ? -1 : 0); }
  }
  return out;
}
const mFilter = (S, list) => S.d === 0 ? [] : list.filter(s => s.m >= 600 && s.side === S.d);
/* one position at a time; returns { trades, dropped }. rl = long return of the same bars (for the drift adjustment) */
function sequence(S, sigs, h) {
  const trades = []; let busy = -Infinity, dropped = 0;
  for (const s of sigs) {
    if (s.m < busy) continue; const e = s.m + 1, x = e + h, be = S.slots[e - OPEN], bx = x - OPEN >= 0 && x - OPEN < 390 ? S.slots[x - OPEN] : null;
    if (!be || !bx || x >= S.close) { dropped++; continue; }
    const rl = (bx.o / be.o - 1) * 1e4; trades.push({ day: S.day, m: s.m, e, side: s.side, rl, gross: s.side * rl, px: be.o }); busy = x;
  }
  return { trades, dropped };
}
/* unconditional mean LONG return over every eligible decision bar (the drift) */
function drift(sess, h) { let s = 0, n = 0; for (const S of sess) for (let m = DEC0; m <= DEC1; m++) { const be = S.slots[m + 1 - OPEN], x = m + 1 + h, bx = x - OPEN < 390 ? S.slots[x - OPEN] : null; if (be && bx && x < S.close) { s += (bx.o / be.o - 1) * 1e4; n++; } } return n ? s / n : 0; }
function f5Trades(sess) {
  const trades = []; let s = 0, n = 0;
  for (const S of sess) { if (S.early) continue; const e = S.slots[930 - OPEN], last = S.list[S.list.length - 1]; if (!e || !last || last.min < 955) continue; const rl = (last.c / e.o - 1) * 1e4; s += rl; n++; if (S.d) trades.push({ day: S.day, m: 929, e: 930, side: S.d, rl, gross: S.d * rl, px: e.o }); }
  return { trades, U: n ? s / n : 0 };
}
function randomSigs(S, rand) { const out = []; for (const b of S.list) if (b.min >= DEC0 && b.min <= DEC1 && rand() < R_PROB) out.push({ m: b.min, side: rand() < 0.5 ? 1 : -1 }); return out; }
/* day-resample bootstrap of the mean of adj over trades (ratio of sums); clusters = days with at least one trade */
function bootCI(trades, U, seed, draws) {
  const by = new Map(); trades.forEach(t => { const a = t.side * (t.rl - U), q = by.get(t.day) || [0, 0]; q[0] += a; q[1]++; by.set(t.day, q); });
  const sum = Array.from(by.values()).map(q => q[0]), cnt = Array.from(by.values()).map(q => q[1]), n = sum.length; if (!n) return [null, null];
  const rand = rng(seed), m = new Float64Array(draws); for (let k = 0; k < draws; k++) { let s = 0, c = 0; for (let i = 0; i < n; i++) { const j = (rand() * n) | 0; s += sum[j]; c += cnt[j]; } m[k] = c ? s / c : 0; }
  m.sort(); return [r3(m[Math.floor(0.025 * (draws - 1))]), r3(m[Math.ceil(0.975 * (draws - 1))])];
}
function costBp(px) { return { base: 0.01 / px * 1e4, stress: STRESS_BP, option: OPT_BP }; }
function cell(trades, U, ndays, seed, draws) {
  const n = trades.length, adj = trades.map(t => t.side * (t.rl - U)), px = mean(trades.map(t => t.px)), ci = n ? bootCI(trades, U, seed, draws) : [null, null], mAdj = mean(adj), mG = mean(trades.map(t => t.gross));
  const w1 = trades.filter(t => t.e < W1_END), byHour = {}; trades.forEach(t => { const h = Math.floor(t.e / 60), q = byHour[h] || (byHour[h] = [0, 0]); q[0]++; q[1] += t.side * (t.rl - U); });
  const dollars = {}; SHARES.forEach(S => { dollars[S] = { grossPerTrade: r2(S * px * mAdj / 1e4), netStressPerTrade: r2(S * px * (mAdj - STRESS_BP) / 1e4), netStressPerDay: r2(S * px * (mAdj - STRESS_BP) / 1e4 * n / (ndays || 1)) }; });
  return { n, perDay: r2(n / (ndays || 1)), meanGross: r3(mG), meanAdj: r3(mAdj), winPct: r2(n ? trades.filter(t => t.gross > 0).length / n * 100 : 0), ci95: ci, px: r2(px), costBp: { base: r3(costBp(px || 700).base), stress: STRESS_BP, option: OPT_BP }, netStressBp: r3(mAdj - STRESS_BP), dollars, w1: { n: w1.length, perDay: r2(w1.length / (ndays || 1)), meanAdj: r3(mean(w1.map(t => t.side * (t.rl - U)))) }, byHour: Object.keys(byHour).sort().reduce((o, h) => { o[h] = { n: byHour[h][0], meanAdj: r3(byHour[h][1] / byHour[h][0]) }; return o; }, {}) };
}
function neededBp(px) { const o = {}; SHARES.forEach(S => { o[S] = {}; TIERS.forEach(T => { o[S]['$' + T] = r2(T / (S * px) * 1e4 + STRESS_BP); }); }); return o; }
/* sessBySym: { SPY: sessions(P), QQQ: ... }. periods: [{key, from, to}] */
function run(sessBySym, periods, opts) {
  opts = opts || {}; const draws = opts.draws || BOOT, log = opts.log || (() => {}), out = { periods: {}, variants: ['F1', 'F1m', 'F2', 'F2m', 'F3', 'F3m', 'F4', 'F4m', 'F5', 'R'], horizons: HZ, spec: 'docs/intraday-signal-scan-spec.md', cells: {}, dropped: {} };
  let seed = 100;
  for (const per of periods) for (const sym of Object.keys(sessBySym)) {
    const sess = sessBySym[sym].filter(S => S.day >= per.from && S.day <= per.to); if (!sess.length) continue;
    const sig = sess.map(S => { const f = signalsOf(S); return { F1: f.F1, F1m: mFilter(S, f.F1), F2: f.F2, F2m: mFilter(S, f.F2), F3: f.F3, F3m: mFilter(S, f.F3), F4: f.F4, F4m: mFilter(S, f.F4) }; });
    const rand = rng(7 + (per.key === 'older' ? 0 : 1000) + (sym === 'SPY' ? 0 : 500)), rsig = sess.map(S => randomSigs(S, rand));
    for (const h of HZ) {
      const U = drift(sess, h);
      for (const v of ['F1', 'F1m', 'F2', 'F2m', 'F3', 'F3m', 'F4', 'F4m', 'R']) {
        let trades = [], dr = 0; sess.forEach((S, i) => { const q = sequence(S, v === 'R' ? rsig[i] : sig[i][v], h); trades = trades.concat(q.trades); dr += q.dropped; });
        out.cells[[per.key, sym, v, h].join('|')] = Object.assign({ per: per.key, sym, v, h, U: r3(U) }, cell(trades, U, sess.length, ++seed, draws)); out.dropped[[per.key, sym, v, h].join('|')] = dr;
      }
      log(per.key + ' ' + sym + ' h=' + h + ' done');
    }
    const f5 = f5Trades(sess); out.cells[[per.key, sym, 'F5', 'close'].join('|')] = Object.assign({ per: per.key, sym, v: 'F5', h: 'close', U: r3(f5.U) }, cell(f5.trades, f5.U, sess.length, ++seed, draws));
    out.periods[per.key + '|' + sym] = { from: sess[0].day, to: sess[sess.length - 1].day, days: sess.length, neededBp: neededBp(mean(sess.map(S => S.list.length ? S.list[0].o : 0).filter(x => x > 0))) };
  }
  return Object.assign(out, evaluate(out, periods, sessBySym));
}
/* pre-registered candidate rule: all four symbol-period cells */
function evaluate(out, periods, sessBySym) {
  const syms = Object.keys(sessBySym), keys = new Set(); Object.keys(out.cells).forEach(k => { const p = k.split('|'); keys.add(p[2] + '|' + p[3]); });
  const cand = [], favourable = {}; let total = 0, favourableAll = 0;
  for (const vh of keys) {
    const [v, h] = vh.split('|'); if (v === 'R') continue; const cs = []; periods.forEach(per => syms.forEach(sym => { const c = out.cells[[per.key, sym, v, h].join('|')]; if (c) cs.push(c); }));
    if (cs.length !== periods.length * syms.length) continue; total++;
    const a = cs.every(c => c.netStressBp > 0), b = cs.every(c => c.ci95[0] !== null && c.ci95[0] > 0), c3 = cs.every(c => c.n >= MIN_TRADES);
    const tier = T => cs.every(c => c.meanAdj - STRESS_BP >= T / (300 * c.px) * 1e4);
    if (cs.some(c => c.ci95[0] !== null && c.ci95[0] > 0)) favourableAll++;
    if (a && b && c3) cand.push({ v, h, tiers: TIERS.filter(tier).map(T => '$' + T), cells: cs.map(c => ({ per: c.per, sym: c.sym, n: c.n, perDay: c.perDay, meanAdj: c.meanAdj, ci95: c.ci95 })) });
  }
  const R = Object.keys(out.cells).filter(k => k.split('|')[2] === 'R').map(k => out.cells[k]), rBad = R.filter(c => c.ci95[0] !== null && (c.ci95[0] > 0 || c.ci95[1] < 0)).length;
  return { candidates: cand, comparisons: total, cellsWithAnyFavourableInterval: favourableAll, testerCheck: { cells: R.length, outsideZeroInterval: rBad, note: 'about 5% of cells can fall outside by chance; many more means the tester is broken (UNVERIFIED)' } };
}
module.exports = { sessions, signalsOf, mFilter, sequence, drift, f5Trades, randomSigs, bootCI, cell, run, evaluate, neededBp, rng, HZ };
