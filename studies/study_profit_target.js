/* bt56 (read-only; James 2026-12-08: "Run docs/profit-target-study-handoff.md. Read-only study, don't push until after the close."): profit targets against the current ORB15 and AUTO exits, per docs/profit-target-study-spec.md (FROZEN).
   Pure functions: no network, no orders. tools/run_profit_target_local.js feeds them. Rows: { book, sym, day, pin, g: [control, 8 added targets, 8 replacing targets] } in gross $ per contract. */
'use strict';
const X = require('./study_orb_exit.js'), { underlying, scan, simTrade, sellAt, mean, r2, net, period } = X;
const R = require('../src/auto_rules.js'), L = require('../src/auto_live.js');

const TARGETS = [['$10', p => p + 0.10], ['$20', p => p + 0.20], ['$30', p => p + 0.30], ['$50', p => p + 0.50], ['$100', p => p + 1], ['10%', p => p * 1.1], ['25%', p => p * 1.25], ['50%', p => p * 1.5]];
const NAMES = ['control'].concat(TARGETS.map(t => 'add ' + t[0]), TARGETS.map(t => 'replace ' + t[0]));
const MAX_PREM = 4, BE = 0.5;
/* bt57 (docs/auto-trail-study-spec.md, FROZEN; James 2026-12-08: "yes, add that to tonights"): AUTO only, a trail ADDED to the control exits: [name, arm, share of the best gain kept] */
const TRAILS = [['keep 50% from +15%', 0.15, 0.5], ['keep 70% from +15%', 0.15, 0.7], ['keep 75% from +25%', 0.25, 0.75], ['keep 80% from +10%', 0.10, 0.8]];
const TRAIL_NAMES = ['control'].concat(TRAILS.map(t => t[0]));
function trails(arr, i0, pin, ctlPx, ctlEnd) {
  const gr = v => v === null ? null : (v - pin) * 100;
  return [gr(ctlPx)].concat(TRAILS.map(([, arm, keep]) => {
    let peak = pin;
    for (let j = i0; j < arr.length && arr[j].t + 60000 <= ctlEnd; j++) { const c = arr[j].c; peak = Math.max(peak, c); if (peak >= pin * (1 + arm) - 1e-9 && c <= pin + keep * (peak - pin) + 1e-9) return gr(c); }
    return gr(ctlPx);
  }));
}

const entryIndex = (arr, tIn) => { for (let j = 0; j < arr.length; j++) { if (arr[j].t > tIn + 3 * 60000) break; if (arr[j].t >= tIn) return j; } return -1; };
/* first closed bar up to time `end` whose close reaches the level; with stop, a -50% close ends it first */
function firstClose(arr, i0, end, level, stop) {
  for (let j = i0; j < arr.length && arr[j].t + 60000 <= end; j++) { const c = arr[j].c; if (stop !== undefined && c <= stop) return c; if (c >= level - 1e-9) return c; }
  return null;
}
/* the 16 variant results from one control trade */
function variants(arr, i0, pin, ctlPx, ctlEnd, flatT) {
  const gr = v => v === null ? null : (v - pin) * 100;
  const add = TARGETS.map(([, lv]) => { const h = firstClose(arr, i0, ctlEnd, lv(pin)); return gr(h === null ? ctlPx : h); });
  const rep = TARGETS.map(([, lv]) => { const h = firstClose(arr, i0, flatT, lv(pin), BE * pin); return gr(h === null ? sellAt(arr, flatT) : h); });
  return [gr(ctlPx)].concat(add, rep);
}
/* ORB15: control = bt27's L0. B = the day's 5-minute bars, p = bt27's plan, arr = the option's 1-minute bars */
function orbTrade(p, B, arr) {
  const t = simTrade(p, B, arr); if (t.skip) return t;
  const i0 = entryIndex(arr, p.tIn), u = underlying(p, B, 0.5), ev = scan(arr, i0, u.xt, t.pin, 'p50'), flat = (B.find(x => x.min >= 930) || B[B.length - 1]).t;
  const ctlPx = ev ? ev.p : sellAt(arr, u.xt);
  return { pin: t.pin, g: variants(arr, i0, t.pin, ctlPx, ev ? ev.t : u.xt, flat) };
}
/* AUTO: entry at bar i of day object o (study_auto.buildSym). Control = the live exit function on closed option bars, stock stop on the bar's worst price. */
function autoTrade(o, i, side, plan, arr) {
  if (!arr || !arr.length) return { skip: 'no option price' };
  const b0 = o.bars[i], i0 = entryIndex(arr, b0.t);
  if (i0 < 0 || !(arr[i0].o >= 0.05)) return { skip: 'no usable entry price' };
  const pin = arr[i0].o; if (pin > MAX_PREM + 1e-9) return { skip: 'premium over $400' };
  const closeAt = {}; arr.forEach(b => { closeAt[b.t] = b.c; });
  const pos = { entryAsk: pin, peak: pin, flatMin: o.close - 1, tr: R.openTrade(side, b0.o, plan, b0.min) };
  let px = null, end = null;
  for (let k = i; k < o.bars.length; k++) {
    const x = o.bars[k], t = x.t + 60000, c = closeAt[x.t], fresh = c !== undefined;
    if (fresh) pos.peak = Math.max(pos.peak, c);
    if (k >= 1 && o.st[k] && o.st[k - 1] && R.flipped(side, o.st[k - 1].dir, o.st[k].dir)) pos.flip = true;
    let why = L.exitReason(pos, { bid: fresh ? c : 0, u: null, min: x.min + 1, fresh });
    if (!why) { if (R.stopHit(pos.tr, side === 1 ? x.l : x.h)) why = 'stock stop'; else R.advance(pos.tr, side === 1 ? x.h : x.l); }
    if (why) { px = fresh ? c : sellAt(arr, t); end = t; break; }
  }
  if (end === null) { end = o.bars[o.bars.length - 1].t + 60000; px = sellAt(arr, end); }
  const flat = b0.t + (o.close - 1 - b0.min) * 60000;
  return { pin, end, g: variants(arr, i0, pin, px, end, flat), tr: trails(arr, i0, pin, px, end) };
}
/* all AUTO entries for one symbol-day, one open at a time, 15 minutes between. getBars(strikePrice, side, tIn) -> option bars */
async function autoDay(o, getBars, skip) {
  const out = []; let free = 0;
  for (let i = 2; i < o.bars.length; i++) {
    const j = i - 1, b = o.bars[i];
    if (b.t < free || o.bars[j].min < R.K.FROM || b.min > o.close - L.L.LAST_BEFORE_CLOSE || !o.st[j] || !o.st[j - 1]) continue;
    const side = R.trigger(o.st[j - 1].dir, o.st[j]); if (!side) continue;
    const plan = R.plan(side, b.o, o.levels); if (!plan.ok) continue;
    const t = autoTrade(o, i, side, plan, await getBars(b.o, side, b.t));
    if (t.skip) { skip(t.skip); continue; }
    out.push(t); free = t.end + R.K.COOLDOWN_MIN * 60000;
  }
  return out;
}

/* ---------- statistics ---------- */
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/* one period, one variant: rows of both symbols, days = every session in the period */
function periodStats(rows, v, days, reps) {
  const use = rows.filter(r => r.g[v] !== null && r.g[0] !== null);
  if (!use.length) return { n: 0 };
  const by = {}; days.forEach(d => { by[d] = [0, 0, 0]; }); // net, count, net minus control
  use.forEach(r => { const d = by[r.day] = by[r.day] || [0, 0, 0]; d[0] += net(r.g[v], 0.01); d[1]++; d[2] += r.g[v] - r.g[0]; });
  const L2 = Object.values(by), rnd = rng(56 + v), avgs = [], deltas = [];
  for (let k = 0; k < reps; k++) { let s = 0, n = 0, dl = 0; for (let i = 0; i < L2.length; i++) { const d = L2[(rnd() * L2.length) | 0]; s += d[0]; n += d[1]; dl += d[2]; } if (n) { avgs.push(s / n); deltas.push(dl / n); } }
  const ci = a => { a.sort((x, y) => x - y); return a.length ? [r2(a[Math.floor(a.length * 0.025)]), r2(a[Math.ceil(a.length * 0.975) - 1])] : [null, null]; };
  const pn = use.map(r => net(r.g[v], 0.01)), gw = pn.filter(x => x > 0).reduce((s, x) => s + x, 0), gl = -pn.filter(x => x <= 0).reduce((s, x) => s + x, 0);
  const daySums = L2.map(d => d[0]), perDay = mean(daySums), worst = Math.min.apply(null, daySums), prem = mean(use.map(r => r.pin)) * 100, size = perDay > 0 ? Math.ceil(400 / perDay) : null;
  const rest = pn.slice().sort((a, b) => b - a).slice(5);
  return { n: use.length, days: L2.length, avg01: r2(mean(pn)), avg03: r2(mean(use.map(r => net(r.g[v], 0.03)))), ci95avg: ci(avgs), ci95delta: ci(deltas), perDay01: r2(perDay), perDay03: r2(use.reduce((s, r) => s + net(r.g[v], 0.03), 0) / L2.length), pf: gl > 0.01 ? r2(gw / gl) : null, winPct: Math.round(100 * pn.filter(x => x > 0).length / pn.length), dropBest5: rest.length ? r2(mean(rest)) : null, worstDay: r2(worst), days400: daySums.filter(x => x >= 400).length, avgPremium: r2(prem), for400: size && { contracts: size, premiumPerEntry: Math.round(size * prem), worstDay: Math.round(size * worst) } };
}
/* sessions = { dev: [days], conf: [days] } */
function analyze(rows, sessions, reps, names) {
  const out = {}, books = [...new Set(rows.map(r => r.book))];
  for (const book of books) {
    out[book] = {};
    (names || NAMES).forEach((name, v) => {
      const mine = rows.filter(r => r.book === book), cells = {}, periods = {};
      for (const sym of ['SPY', 'QQQ']) for (const pr of ['dev', 'conf']) { const c = mine.filter(r => r.sym === sym && period(r.day) === pr && r.g[v] !== null && r.g[0] !== null); cells[sym + '|' + pr] = c.length ? { n: c.length, avg01: r2(mean(c.map(r => net(r.g[v], 0.01)))), avg03: r2(mean(c.map(r => net(r.g[v], 0.03)))), control01: r2(mean(c.map(r => net(r.g[0], 0.01)))) } : { n: 0 }; }
      for (const pr of ['dev', 'conf']) periods[pr] = periodStats(mine.filter(r => period(r.day) === pr), v, sessions[pr], reps || 2000);
      const cs = Object.values(cells), verdict = v === 0 ? 'control' : cs.some(c => c.n < 100) ? 'INCONCLUSIVE' : cs.every(c => c.avg01 > 0 && c.avg01 > c.control01) ? 'SUPPORTED' : 'NOT SUPPORTED';
      out[book][name] = { verdict, cells, periods };
    });
  }
  return out;
}
/* saved bt27 L0 per cell (kv bt27p, read 2026-12-08): count, average at $0.01 per leg */
const BT27 = { 'SPY|dev': [452, 8.29], 'SPY|conf': [215, 7.42], 'QQQ|dev': [449, 9.9], 'QQQ|conf': [214, 10.14] };
function controlGate(analysis) {
  const cells = {}; let ok = true;
  Object.keys(BT27).forEach(k => { const c = analysis.orb15 && analysis.orb15.control.cells[k], good = !!c && c.n > 0 && Math.abs(c.n - BT27[k][0]) <= 3 && Math.abs(c.avg01 - BT27[k][1]) <= 0.5; cells[k] = { bt27: BT27[k], bt56: c ? [c.n, c.avg01] : null, ok: good }; ok = ok && good; });
  return { ok, cells };
}
module.exports = { TRAIL_NAMES, trails, TARGETS, NAMES, MAX_PREM, firstClose, variants, orbTrade, autoTrade, autoDay, periodStats, analyze, controlGate, BT27 };
