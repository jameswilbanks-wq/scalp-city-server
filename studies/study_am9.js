/* bt58, the 9AM sweep study (docs/am9-study-spec.md, FROZEN 2026-12-09; James: "1. just means the first hour of trading so 9.30-10.30 2. yes, both directions 3. no 4. both ... go").
   PURE FUNCTIONS ONLY: no network, files, orders or server state. Rules come from src/am9.js analyze(), the same function the paper book uses.
   A session is { day, mins: [{ m, o, h, l, c, v }] } with m = minute of the ET day the bar starts. Read-only research: nothing here changes a book. */
'use strict';
const A = require('../src/am9.js');
const DEV = ['2021-01-01', '2024-12-31'], HOLD = ['2025-01-01', '2026-12-04'], SYMS = ['SPY', 'QQQ'], COSTS = [0.02, 0.06, 0.12], COST = 0.02, MIN_N = 100, BOOT = 2000, SEED = 58585, EXIT_MIN = 779;
/* the arms of the spec; A6 is A1 with the side flipped (see trade) */
const ARMS = { A1: {}, A2: { CAND_TO: 599, MIN_BARS: 27 }, A3: { MID_ONLY: true }, A4: { STOP_BUF: 0.05 }, A5: { TARGET_FRAC: 0.7 } };
const r4 = v => Math.round(v * 1e4) / 1e4;

/* One session -> null (no trade) or the setup with the index of the entry bar: the first bar after the gap bar, inside the entry window, whose range reaches the zone edge. */
function setup(s, opt) {
  const bars = s.mins.map(b => ({ min: b.m, o: b.o, h: b.h, l: b.l, c: b.c }));
  const a = A.analyze(bars, opt); if (a.stage !== 'ready') return null;
  const g = a.sig, ei = bars.findIndex(b => b.min > g.cMin && b.min <= g.deadline && b.min < A.K.LAST_ENTRY && (g.dir === -1 ? b.h >= g.edge : b.l <= g.edge));
  if (ei < 0) return null;
  return { day: s.day, sig: g, bars, ei };
}
/* Walk the bars after the entry bar. dir -1 = short. A bar that reaches both stop and target counts as the stop; a gap through the stop fills at the open. */
function walk(st, dir, stop, target) {
  for (let i = st.ei + 1; i < st.bars.length; i++) {
    const b = st.bars[i], hitS = dir === -1 ? b.h >= stop : b.l <= stop, hitT = dir === -1 ? b.l <= target : b.h >= target;
    if (hitS) return { exit: dir === -1 ? Math.max(stop, b.o) : Math.min(stop, b.o), why: 'stop' };
    if (hitT) return { exit: target, why: 'target' };
    if (b.min >= EXIT_MIN) return { exit: b.c, why: 'time' };
  }
  return { exit: st.bars[st.bars.length - 1].c, why: 'time' };
}
/* arm 'A6' flips the side and keeps the risk and reward distances. Returns the trade in price terms (dollars per share). */
function trade(s, arm) {
  const st = setup(s, ARMS[arm === 'A6' ? 'A1' : arm]); if (!st) return null;
  const g = st.sig, entry = g.edge, risk = Math.abs(g.stop - entry), reward = Math.abs(entry - g.target), dir = arm === 'A6' ? -g.dir : g.dir;
  const stop = dir === -1 ? entry + risk : entry - risk, target = dir === -1 ? entry - reward : entry + reward, w = walk(st, dir, stop, target);
  return { day: s.day, dir, entry, stop, target, exit: w.exit, why: w.why, risk, pnl: (w.exit - entry) * dir, kind: g.kind };
}
const netR = (t, cost) => (t.pnl - cost) / t.risk;
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
/* sessions of one symbol inside [from, to]; the sessions count includes days with no signal */
function run(sessions, arm, [from, to]) {
  const days = sessions.filter(s => s.day >= from && s.day <= to), trades = [];
  for (const s of days) { const t = trade(s, arm); if (t) trades.push(t); }
  return { sessions: days.length, trades };
}
function summarize(res, cost) {
  const R = res.trades.map(t => netR(t, cost)), win = res.trades.filter(t => t.pnl - cost > 0).length, sorted = R.slice().sort((a, b) => b - a);
  const dollars = res.trades.reduce((a, t) => a + t.pnl - cost, 0);
  return { n: R.length, sessions: res.sessions, meanR: R.length ? r4(mean(R)) : null, win: R.length ? r4(win / R.length) : null, meanRdrop5: R.length > 5 ? r4(mean(sorted.slice(5))) : null,
    perDay: res.sessions ? r4(dollars / res.sessions) : null, stops: res.trades.filter(t => t.why === 'stop').length, targets: res.trades.filter(t => t.why === 'target').length, times: res.trades.filter(t => t.why === 'time').length };
}
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/* 95% day-clustered bootstrap interval of the mean of per-trade values. rows: [{ day, v }] (days are resampled, all of a day's trades travel together) */
function bootDays(rows, draws, seed) {
  const by = {}; rows.forEach(r => { (by[r.day] = by[r.day] || []).push(r.v); });
  const days = Object.keys(by), rand = rng(seed), out = [];
  if (!days.length) return null;
  for (let i = 0; i < draws; i++) { let sum = 0, n = 0; for (let j = 0; j < days.length; j++) { const v = by[days[Math.floor(rand() * days.length)]]; for (const x of v) { sum += x; n++; } } out.push(n ? sum / n : 0); }
  out.sort((a, b) => a - b); return { lo: r4(out[Math.floor(draws * 0.025)]), hi: r4(out[Math.floor(draws * 0.975)]) };
}
/* the spec's pass rule for A1 against A6; period results pool SPY and QQQ: { A1: summary, A6: summary, diffCI } */
function verdict(dev, hold) {
  const why = [];
  if (dev.A1.n < MIN_N || hold.A1.n < MIN_N) return { verdict: 'INCONCLUSIVE', why: ['under ' + MIN_N + ' trades: dev ' + dev.A1.n + ', holdout ' + hold.A1.n] };
  if (!(dev.A1.meanR > 0)) why.push('dev mean net R not above 0');
  if (!(hold.A1.meanR > 0)) why.push('holdout mean net R not above 0');
  if (!(dev.A1.meanR - dev.A6.meanR >= 0.03)) why.push('dev A1 minus A6 under 0.03 R');
  if (!(dev.diffCI && dev.diffCI.lo > 0)) why.push('dev A1 minus A6 interval not above 0');
  if (!(hold.A1.meanR - hold.A6.meanR > 0)) why.push('holdout A1 minus A6 not positive');
  if (!(dev.A1.meanRdrop5 > 0 && hold.A1.meanRdrop5 > 0)) why.push('mean net R not above 0 after dropping the best 5');
  return { verdict: why.length ? 'NOT SUPPORTED' : 'SUPPORTED', why };
}
module.exports = { setup, trade, run, summarize, bootDays, verdict, netR, mean, rng, ARMS, CONST: { DEV, HOLD, SYMS, COSTS, COST, MIN_N, BOOT, SEED } };
