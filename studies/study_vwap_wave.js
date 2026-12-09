/* bt55 analysis (docs/vwap-wave-study-spec.md; James 2026-12-07: "Build this strategy and package it for Claude code"). RESEARCH ONLY: pure functions over data the local runner supplies.
   Not launched from server.js. Changes no book, order, rule, limit or sizing. */
'use strict';
const W = require('./vwapwave.js');
const DEV = ['2021-01-01', '2024-12-31'], HOLD = ['2025-01-01', '2026-12-04'], SYMS = ['SPY', 'QQQ'];
const COST = 0.02, COSTS = [0.02, 0.06, 0.12], MIN_N = 100, DRAWS = 200, BOOT = 2000, SEED = 54545;
const GRID = { k: [1.5, 2.0], accept: [2, 4, 6], minRR: [0, 1.5], delta: [0, 0.10] };

const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
const r4 = x => x === null || x === undefined || !isFinite(x) ? null : Math.round(x * 10000) / 10000;
function rng(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const netR = (t, cost) => (t.pnl - cost) / t.risk;
const inRange = (d, r) => d >= r[0] && d <= r[1];

/* data = { SPY: [{ day, mins }], QQQ: [...] } already limited to full sessions. flowOf(sym, day, slot) -> delta() output. */
function runArms(data, P, flowOf, range) {
  const B = [], C = [], skips = { B: {}, C: {} }; let sessions = 0; const days = new Set();
  for (const sym of SYMS) for (const s of data[sym] || []) {
    if (!inRange(s.day, range)) continue;
    sessions++; days.add(s.day);
    const out = W.session(s.mins, P, flowOf ? slot => flowOf(sym, s.day, slot) : null);
    for (const [arm, list] of [['B', B], ['C', C]]) {
      if (!out[arm]) continue;
      out[arm].trades.forEach(t => list.push(Object.assign({ sym, day: s.day }, t)));
      Object.entries(out[arm].skips).forEach(([k, v]) => { skips[arm][k] = (skips[arm][k] || 0) + v; });
    }
  }
  return { B, C, skips, sessions, days: days.size };
}

/* Matched control: same symbol, period, start slot, side and stop/target distance (as % of price) on random OTHER sessions. */
function controlFor(t, pool, rand, draws) {
  const riskPct = t.risk / t.entry, rewardPct = t.reward / t.entry, vals = [];
  const startMin = W.CONST.OPEN + 5 * (t.t + 1);
  for (let tries = 0; vals.length < draws && tries < draws * 3; tries++) {
    const s = pool[Math.floor(rand() * pool.length)];
    if (!s || s.day === t.day) continue;
    const i = W.firstIdxAtOrAfter(s.mins, startMin); if (i < 0 || s.mins[i].m > W.CONST.FLAT_MIN) continue;
    const e = s.mins[i].o, risk = e * riskPct, w = W.walk(s.mins, i, t.side, e - t.side * risk, e + t.side * e * rewardPct);
    vals.push(((w.exit - e) * t.side - COST) / risk);
  }
  return mean(vals);
}

function addControl(trades, data, range, draws) {
  const rand = rng(SEED), pools = {};
  SYMS.forEach(s => { pools[s] = (data[s] || []).filter(x => inRange(x.day, range)); });
  trades.forEach(t => { const c = controlFor(t, pools[t.sym], rand, draws); t.excess = c === null ? null : netR(t, COST) - c; });
}

/* 95% percentile interval of the mean, resampling whole days (SPY and QQQ on one date stay together). */
function bootByDay(trades, val, B, seed) {
  const by = new Map();
  trades.forEach(t => { const v = val(t); if (v === null || v === undefined) return; const g = by.get(t.day) || [0, 0]; g[0] += v; g[1]++; by.set(t.day, g); });
  const days = [...by.values()]; if (!days.length) return null;
  const rand = rng(seed), out = [];
  for (let b = 0; b < B; b++) { let s = 0, n = 0; for (let i = 0; i < days.length; i++) { const d = days[Math.floor(rand() * days.length)]; s += d[0]; n += d[1]; } out.push(s / n); }
  out.sort((a, c) => a - c);
  return { lo: r4(out[Math.floor(0.025 * B)]), hi: r4(out[Math.min(B - 1, Math.floor(0.975 * B))]) };
}

/* Percentile of C's mean among random same-size subsets of B (without replacement). */
function randomRemovalPct(Bt, Ct, reps, seed) {
  const n = Ct.length; if (!n || n > Bt.length) return null;
  const vals = Bt.map(t => netR(t, COST)), target = mean(Ct.map(t => netR(t, COST))), rand = rng(seed); let below = 0;
  for (let r = 0; r < reps; r++) {
    const a = vals.slice(); let s = 0;
    for (let i = 0; i < n; i++) { const j = i + Math.floor(rand() * (a.length - i)); const tmp = a[i]; a[i] = a[j]; a[j] = tmp; s += a[i]; }
    if (s / n < target - 1e-12) below++;
  }
  return r4(100 * below / reps);
}

function basic(trades) {
  const net = trades.map(t => netR(t, COST));
  const best = net.slice().sort((a, b) => b - a);
  return { n: trades.length, meanGrossR: r4(mean(trades.map(t => t.R))), meanNetR: r4(mean(net)), meanNetRDropBest5: r4(mean(best.slice(5))),
    winShare: r4(trades.length ? net.filter(v => v > 0).length / trades.length : null) };
}

function describe(trades, sessions, days) {
  const out = basic(trades);
  const seq = trades.slice().sort((a, b) => a.day === b.day ? a.entryMin - b.entryMin : a.day < b.day ? -1 : 1);
  let eq = 0, peak = 0, dd = 0, streak = 0, worstStreak = 0;
  seq.forEach(t => { const v = netR(t, COST); eq += v; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); streak = v <= 0 ? streak + 1 : 0; worstStreak = Math.max(worstStreak, streak); });
  const exits = {}; trades.forEach(t => { exits[t.why] = (exits[t.why] || 0) + 1; });
  const atCost = {}; COSTS.forEach(c => { atCost[Math.round(c * 100) + 'c'] = { meanNetR: r4(mean(trades.map(t => netR(t, c)))), dollarsPer100SharesPerSession: r4(sessions ? trades.reduce((s, t) => s + (t.pnl - c) * 100, 0) / sessions : null) }; });
  const split = (key, vals) => Object.fromEntries(vals.map(v => [v, basic(trades.filter(t => t[key] === v))]));
  const tape = trades.filter(t => t.bigRatio !== undefined && t.bigRatio !== null);
  return Object.assign(out, { tradesPerDay: r4(days ? trades.length / days : null), sessionsSymbolDays: sessions, calendarDays: days, atCost,
    breakEvenCostCentsPerShare: r4(mean(trades.map(t => t.pnl * 100))), avgRewardRisk: r4(mean(trades.map(t => t.rr))), avgRiskDollars: r4(mean(trades.map(t => t.risk))),
    avgHoldMinutes: r4(mean(trades.map(t => t.exitMin - t.entryMin))), exits, worstTradeNetR: trades.length ? r4(Math.min(...trades.map(t => netR(t, COST)))) : null,
    longestLosingStreak: worstStreak, maxDrawdownR: r4(dd), bySetup: split('setup', ['balance', 'trend']), bySymbol: split('sym', SYMS), bySide: { long: basic(trades.filter(t => t.side === 1)), short: basic(trades.filter(t => t.side === -1)) },
    tapeAgree: tape.length ? { agree: basic(tape.filter(t => t.bigRatio * t.side > 0)), disagree: basic(tape.filter(t => t.bigRatio * t.side <= 0)) } : null });
}

function verdict(dev, hold) {
  if (dev.n < MIN_N || hold.n < MIN_N) return { verdict: 'INCONCLUSIVE', why: 'fewer than ' + MIN_N + ' trades (dev ' + dev.n + ', holdout ' + hold.n + ')' };
  const items = { netPositive: dev.meanNetR > 0 && hold.meanNetR > 0, beatsControl: !!(dev.excessCI && dev.excessCI.lo > 0) && hold.meanExcessR > 0, survivesDropBest5: dev.meanNetRDropBest5 > 0 && hold.meanNetRDropBest5 > 0 };
  const failed = Object.keys(items).filter(k => !items[k]);
  return failed.length ? { verdict: 'NOT SUPPORTED', why: 'failed: ' + failed.join(', '), items } : { verdict: 'SUPPORTED', why: 'all pass-rule items hold (underlying prices only)', items };
}

const gridCells = () => { const cells = [{ label: 'frozen', P: W.FROZEN }]; Object.keys(GRID).forEach(f => GRID[f].forEach(v => cells.push({ label: f + '=' + v, P: Object.assign({}, W.FROZEN, { [f]: v }) }))); return cells; };

/* Which 5-minute bars need trades: every price signal of every grid cell (no returns are computed here). */
function flowNeeds(data) {
  const need = new Map();
  for (const c of gridCells()) for (const sym of SYMS) for (const s of data[sym] || []) {
    if (!inRange(s.day, DEV) && !inRange(s.day, HOLD)) continue;
    for (const g of W.signals(s.mins, c.P)) need.set(sym + '|' + s.day + '|' + g.t, { sym, day: s.day, slot: g.t, barOpen: g.barOpen });
  }
  return [...need.values()];
}

function analyze(data, flowOf, opts) {
  opts = opts || {}; const draws = opts.draws || DRAWS, boot = opts.boot || BOOT, log = opts.log || (() => {});
  const res = { key: 'bt55', assumptions: { frozen: W.FROZEN, grid: GRID, costPerShare: COST, dev: DEV, holdout: HOLD, minN: MIN_N, draws, boot, seed: SEED }, periods: {}, grid: {} };
  for (const [name, range] of [['dev', DEV], ['holdout', HOLD]]) {
    log('period ' + name);
    const r = runArms(data, W.FROZEN, flowOf, range), p = res.periods[name] = { skips: r.skips };
    for (const arm of ['B', 'C']) {
      addControl(r[arm], data, range, draws);
      p[arm] = Object.assign(describe(r[arm], r.sessions, r.days), { meanExcessR: r4(mean(r[arm].map(t => t.excess).filter(v => v !== null))), excessCI: bootByDay(r[arm], t => t.excess, boot, SEED), netCI: bootByDay(r[arm], t => netR(t, COST), boot, SEED) });
    }
    p.cPercentileVsRandomRemovalFromB = randomRemovalPct(r.B, r.C, boot, SEED);
    (res.trades = res.trades || {})[name] = r.C;
  }
  const dv = res.periods.dev, ho = res.periods.holdout;
  res.verdict = verdict(dv.C, ho.C);
  res.orderFlowAddsValue = dv.cPercentileVsRandomRemovalFromB !== null && dv.cPercentileVsRandomRemovalFromB > 95 && ho.C.meanNetR !== null && ho.C.meanNetR > ho.B.meanNetR;
  for (const c of gridCells()) {
    log('grid ' + c.label);
    res.grid[c.label] = {};
    for (const [name, range] of [['dev', DEV], ['holdout', HOLD]]) { const r = runArms(data, c.P, flowOf, range); res.grid[c.label][name] = { B: basic(r.B), C: basic(r.C) }; }
  }
  return res;
}

module.exports = { analyze, runArms, controlFor, addControl, bootByDay, randomRemovalPct, basic, describe, verdict, gridCells, flowNeeds, netR, rng, CONST: { DEV, HOLD, SYMS, COST, MIN_N, DRAWS, BOOT, SEED, GRID } };
