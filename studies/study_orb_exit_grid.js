/* bt66 (read-only; James 2026-12-10: "why don't you run a test of all the trades and what would have been the best exit strategy with the most gains. run a variety of %. but also, look at some sort of indicator that would show that the momentum is dying and it's better to just sell now instead of wait for a trailing stop." then "freeze and build and test"): ORB15 option exits per docs/orb-exit-grid-study-spec.md (FROZEN 2026-12-10).
   Pure functions: no network, no orders, nothing live. tools/run_orb_exit_grid_local.js feeds them. Entries and the L0 control are bt27's (study_orb_exit.js, as study_profit_target.js orbTrade builds them).
   A row: { sym, day, pin, x, orc } with x[k] = [gross $ per contract, exit time ms] or null (the half-sale hits only), in the order of NAMES_RAW; orc = oracle gross. */
'use strict';
const X = require('./study_orb_exit.js'), P = require('./study_profit_target.js');
const { underlying, scan, simTrade, sellAt, mean, r2, net, period } = X;

const ARMS = [0.2, 0.3, 0.4, 0.5, 0.75, 1], GBS = [0.2, 0.3, 0.4, 0.5], TAKES = [0.3, 0.5, 0.75, 1], STALLS = [5, 10, 15], UP = 1.2;
const pc = v => Math.round(v * 100) + '%';
const A_NAMES = []; ARMS.forEach(a => GBS.forEach(g => A_NAMES.push('A arm +' + pc(a) + ' give back ' + pc(g))));
const B_NAMES = TAKES.map(t => 'B sell all at +' + pc(t));
const D_NAMES = ['D1 two bars against', 'D2 through EMA9', 'D3 stall 5 min', 'D3 stall 10 min', 'D3 stall 15 min', 'D4 RSI leaves extreme', 'D5 volume fade'];
const NAMES_RAW = ['control'].concat(A_NAMES, B_NAMES, D_NAMES, ['hit +50%', 'hit +75%']);
const iA = 1, iB = iA + A_NAMES.length, iD = iB + B_NAMES.length, iH = iD + D_NAMES.length;
const NAMES = ['control'].concat(A_NAMES, B_NAMES, D_NAMES, ['C1 half at +50% then best A', 'C2 half at +75% then best A', 'D6 first of best two D']);

/* the underlying's day: bars [{t,c,v}] (9:30-16:00 ET, 1 minute). EMA9 seeded with the first close; Wilder RSI(14), null before 14 changes. */
function features(bars) {
  const c = bars.map(b => b.c), v = bars.map(b => b.v || 0), idx = {}, ema = [], rsi = [];
  bars.forEach((b, i) => { idx[b.t] = i; });
  c.forEach((x, i) => { ema.push(i ? ema[i - 1] + (x - ema[i - 1]) * 0.2 : x); });
  let ag = 0, al = 0;
  c.forEach((x, i) => {
    if (i === 0) { rsi.push(null); return; }
    const d = x - c[i - 1], g = Math.max(d, 0), l = Math.max(-d, 0);
    if (i <= 14) { ag += g / 14; al += l / 14; rsi.push(i === 14 ? (al === 0 ? 100 : 100 - 100 / (1 + ag / al)) : null); }
    else { ag = (ag * 13 + g) / 14; al = (al * 13 + l) / 14; rsi.push(al === 0 ? 100 : 100 - 100 / (1 + ag / al)); }
  });
  return { c, v, idx, ema, rsi };
}
const num = x => typeof x === 'number';
/* the five fade signals at underlying bar i for direction dir (+1 call, -1 put); `since` = option bars since the last new peak close */
function fades(U, i, dir, since) {
  const c = U.c, s = [];
  s.push(i >= 2 && dir * (c[i] - c[i - 1]) < 0 && dir * (c[i - 1] - c[i - 2]) < 0);
  s.push(i >= 1 && dir * (c[i] - U.ema[i]) < 0 && dir * (c[i - 1] - U.ema[i - 1]) >= 0);
  STALLS.forEach(n => s.push(since >= n));
  const r0 = U.rsi[i - 1], r1 = U.rsi[i];
  s.push(num(r0) && num(r1) && (dir > 0 ? r0 > 70 && r1 <= 70 : r0 < 30 && r1 >= 30));
  const low = k => k >= 10 && U.v[k] < 0.5 * mean(U.v.slice(k - 10, k));
  s.push(low(i) && low(i - 1) && low(i - 2));
  return s;
}
/* every variant on one trade. arr = option 1-minute bars, i0 = entry bar, ctl = { g, t } the L0 exit, dir, U = features(). Closed bars only (a bar counts from t + 60 s). */
function exits(arr, i0, pin, ctl, dir, U) {
  const gr = c => (c - pin) * 100, x = NAMES_RAW.map(() => null); x[0] = [ctl.g, ctl.t];
  const fire = (k, c, t) => { if (!x[k]) x[k] = [gr(c), t]; };
  let peak = pin, jPeak = i0, top = pin;
  for (let j = i0; j < arr.length && arr[j].t + 60000 <= ctl.t; j++) {
    const c = arr[j].c, t = arr[j].t + 60000;
    if (c > peak) { peak = c; jPeak = j; }
    if (c > top) top = c;
    ARMS.forEach((a, ia) => GBS.forEach((g, ig) => { if (peak >= pin * (1 + a) - 1e-9 && c <= peak - g * (peak - pin) + 1e-9) fire(iA + ia * GBS.length + ig, c, t); }));
    TAKES.forEach((tk, k) => { if (c >= pin * (1 + tk) - 1e-9) fire(iB + k, c, t); });
    if (c >= pin * 1.5 - 1e-9) fire(iH, c, t);
    if (c >= pin * 1.75 - 1e-9) fire(iH + 1, c, t);
    const i = U ? U.idx[arr[j].t] : undefined;
    if (i !== undefined && c >= pin * UP - 1e-9) fades(U, i, dir, j - jPeak).forEach((on, k) => { if (on) fire(iD + k, c, t); });
  }
  for (let k = 0; k < iH; k++) if (!x[k]) x[k] = [ctl.g, ctl.t];
  return { x, orc: gr(top) };
}
const entryIndex = (arr, tIn) => { for (let j = 0; j < arr.length; j++) { if (arr[j].t > tIn + 3 * 60000) break; if (arr[j].t >= tIn) return j; } return -1; };
/* one ORB15 entry: p = bt27 plan, B = the day's 5-minute bars, arr = option bars, U = features() of the underlying day (or null) */
function orbExitTrade(p, B, arr, U) {
  const t = simTrade(p, B, arr); if (t.skip) return t;
  const i0 = entryIndex(arr, p.tIn), u = underlying(p, B, 0.5), ev = scan(arr, i0, u.xt, t.pin, 'p50');
  const px = ev ? ev.p : sellAt(arr, u.xt), end = ev ? ev.t : u.xt; if (px === null) return { skip: 'no exit price' };
  const r = exits(arr, i0, t.pin, { g: (px - t.pin) * 100, t: end }, p.dir, U);
  return { pin: t.pin, x: r.x, orc: r.orc };
}

/* ---------- selections made on development rows only, then the derived variants ---------- */
const col = (rows, k) => rows.map(r => r.x[k][0]);
const devAvg = (rows, k) => mean(col(rows, k).map(g => net(g, 0.01)));
function derive(rows) {
  const dev = rows.filter(r => period(r.day) === 'dev'); let bestA = iA, bestD = [iD, iD + 1];
  for (let k = iA; k < iB; k++) if (devAvg(dev, k) > devAvg(dev, bestA)) bestA = k;
  const ds = []; for (let k = iD; k < iH; k++) ds.push(k); ds.sort((a, b) => devAvg(dev, b) - devAvg(dev, a)); bestD = ds.slice(0, 2);
  const half = (r, h) => { const a = r.x[bestA], hit = r.x[h]; return hit && hit[1] <= a[1] ? 0.5 * hit[0] + 0.5 * a[0] : a[0]; };
  const first = r => { const p = r.x[bestD[0]], q = r.x[bestD[1]]; return q[1] < p[1] ? q[0] : p[0]; };
  const out = rows.map(r => Object.assign({}, r, { book: 'orb15', g: r.x.slice(0, iH).map(a => a[0]).concat([half(r, iH), half(r, iH + 1), first(r)]) }));
  return { rows: out, selected: { bestA: NAMES_RAW[bestA], bestD: bestD.map(k => NAMES_RAW[k]) } };
}

/* ---------- statistics ---------- */
const cell = (rows, v, c) => { const a = rows.filter(r => r.g[v] !== null); return a.length ? { n: a.length, avg: r2(mean(a.map(r => net(r.g[v], c)))) } : { n: 0, avg: null }; };
function analyze(raw, sessions, reps) {
  const D = derive(raw), rows = D.rows, all = sessions.dev.concat(sessions.conf), res = {}, syms = ['SPY', 'QQQ'];
  const cells = (v, c) => { const o = {}; syms.forEach(s => ['dev', 'conf'].forEach(p => { o[s + '|' + p] = cell(rows.filter(r => r.sym === s && period(r.day) === p), v, c); })); return o; };
  const ctl01 = cells(0, 0.01), ctl03 = cells(0, 0.03);
  const selFlag = new Set([D.selected.bestA, D.selected.bestD[0], D.selected.bestD[1]]);
  NAMES.forEach((name, v) => {
    const c1 = cells(v, 0.01), c3 = cells(v, 0.03), keys = Object.keys(c1), pooled = P.periodStats(rows, v, all, reps || 2000), per = {};
    ['dev', 'conf'].forEach(p => { per[p] = P.periodStats(rows.filter(r => period(r.day) === p), v, sessions[p], reps || 2000); });
    const crit = v === 0 ? null : {
      c1: keys.every(k => c1[k].n > 0 && c1[k].avg - ctl01[k].avg >= 5),
      c2: !!pooled.ci95delta && pooled.ci95delta[0] > 0,
      c3: pooled.dropBest5 !== null && pooled.dropBest5 > 0,
      c4: keys.every(k => c3[k].n > 0 && c3[k].avg - ctl03[k].avg >= 5),
      c5: keys.every(k => c1[k].n >= 100) };
    const verdict = v === 0 ? 'control' : !crit.c5 ? 'INCONCLUSIVE' : Object.values(crit).every(Boolean) ? 'SUPPORTED' : 'NOT SUPPORTED';
    res[name] = { verdict, crit, selectedOnDev: selFlag.has(name) || undefined, cells: c1, cells03: c3, pooled, periods: per };
  });
  const oracle = {}; syms.forEach(s => ['dev', 'conf'].forEach(p => { const a = rows.filter(r => r.sym === s && period(r.day) === p); oracle[s + '|' + p] = { n: a.length, avg01: r2(mean(a.map(r => net(r.orc, 0.01)))) }; }));
  const gate = P.controlGate({ orb15: { control: { cells: Object.fromEntries(Object.entries(ctl01).map(([k, c]) => [k, { n: c.n, avg01: c.avg }])) } } });
  return { selected: D.selected, gate, oracle, results: res };
}
module.exports = { NAMES, NAMES_RAW, A_NAMES, B_NAMES, D_NAMES, features, fades, exits, orbExitTrade, derive, analyze, entryIndex };
