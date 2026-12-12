/* bt74, the Exhaustion (EXH) study (docs/exhaustion-study-spec.md; James 2026-12-12: "exhaustion run the study").
   PURE FUNCTIONS ONLY: no network, files, orders or server state. Signals come from src/exh.js analyze() and touched(), the same functions the paper book uses (called minute by minute on completed bars, as the live loop does).
   A session is { day, mins: [{ m, o, h, l, c, v }] } with m = minute of the ET day the bar starts (the bt55 cache shape; same as study_am9.js). Statistics are study_am9.js's, unchanged. Read-only research: nothing here changes a book. */
'use strict';
const X = require('../src/exh.js'), B = require('./study_am9.js');
const DEV = ['2021-01-01', '2024-12-31'], HOLD = ['2025-01-01', '2026-12-04'], SYMS = ['SPY', 'QQQ'], COSTS = [0.02, 0.06, 0.12], COST = 0.02, MIN_N = 100, BOOT = 2000, SEED = 74747;
/* the arms of the spec: A1 is the live rule (the constants of src/exh.js); A6 is A1 with the side flipped (see trade) */
const ARMS = { A1: {}, A2: { RUN_MIN: 6, WICK: 0.5, VOL_MULT: 1.5, STRETCH_VWAP: 0.003, STRETCH_EMA: 0.0015 }, A3: { VOL_MULT: 0 }, A4: { VOL_MULT: 2 }, A5: { MIN_RR: 3 }, A7: { STOP_MAX: 0.0015 } };
const bars1 = s => s.mins.map(b => ({ min: b.m, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }));

/* One session -> null (no trade) or { sig, bars, ei, fill }: the first minute, in the window of a usable setup, at which analyze() on the COMPLETED bars says ready and the minute's own range breaks the edge.
   Short fills at the edge (at the open if the bar opens below it); touched() then applies the live no-chase and not-past-stop-or-target tests to that fill price. */
function setup(s, opt) {
  const bars = bars1(s), o = Object.assign({}, X.K, opt || {});
  const cands = X.setups(X.bars5(bars, o), o).filter(x => !x.bad); if (!cands.length) return null;
  const mins = new Set(); cands.forEach(x => { for (let m = x.sig.eMin + o.BAR; m <= x.sig.deadline + 1; m++) mins.add(m); });
  for (const m of [...mins].sort((a, b) => a - b)) {
    if (m >= o.LAST_ENTRY) break;
    const ei = bars.findIndex(b => b.min === m); if (ei < 1) continue;
    const a = X.analyze(bars.slice(0, ei), opt); if (a.stage !== 'ready') continue;
    const g = a.sig, b = bars[ei], reach = g.dir === -1 ? b.l <= g.edge : b.h >= g.edge; if (!reach) continue;
    const fill = g.dir === -1 ? Math.min(g.edge, b.o) : Math.max(g.edge, b.o);
    if (!X.touched(g, fill, o.CHASE)) continue;
    return { day: s.day, sig: g, bars, ei, fill };
  }
  return null;
}
/* Walk the bars from the entry bar. dir -1 = short. A bar that reaches both stop and target counts as the stop; a gap through the stop fills at the open; the entry bar itself counts if it reaches the stop (its order inside the minute is unknown). */
function walk(st, dir, stop, target) {
  for (let i = st.ei; i < st.bars.length; i++) {
    const b = st.bars[i], hitS = dir === -1 ? b.h >= stop : b.l <= stop, hitT = i > st.ei && (dir === -1 ? b.l <= target : b.h >= target);
    if (hitS) return { exit: i === st.ei ? stop : (dir === -1 ? Math.max(stop, b.o) : Math.min(stop, b.o)), why: 'stop' };
    if (hitT) return { exit: target, why: 'target' };
    if (b.min >= X.K.EXIT) return { exit: b.c, why: 'time' };
  }
  return { exit: st.bars[st.bars.length - 1].c, why: 'time' };
}
/* arm 'A6' flips the side and keeps the risk and reward distances. Returns the trade in price terms (dollars per share). */
function trade(s, arm) {
  const st = setup(s, ARMS[arm === 'A6' ? 'A1' : arm]); if (!st) return null;
  const g = st.sig, entry = st.fill, dir = arm === 'A6' ? -g.dir : g.dir, risk = Math.abs(g.stop - entry), reward = Math.abs(entry - g.target);
  if (!(risk > 0) || !(reward > 0)) return null;
  const stop = dir === -1 ? entry + risk : entry - risk, target = dir === -1 ? entry - reward : entry + reward, w = walk(st, dir, stop, target);
  return { day: s.day, dir, entry, stop, target, exit: w.exit, why: w.why, risk, pnl: (w.exit - entry) * dir };
}
/* sessions of one symbol inside [from, to]; the sessions count includes days with no signal */
function run(sessions, arm, [from, to]) {
  const days = sessions.filter(s => s.day >= from && s.day <= to), trades = [];
  for (const s of days) { const t = trade(s, arm); if (t) trades.push(t); }
  return { sessions: days.length, trades };
}
/* the spec's pass rule for A1 against A6; same shape as study_am9.js's */
const verdict = B.verdict;
module.exports = { setup, trade, run, walk, summarize: B.summarize, bootDays: B.bootDays, verdict, netR: B.netR, mean: B.mean, rng: B.rng, ARMS, CONST: { DEV, HOLD, SYMS, COSTS, COST, MIN_N, BOOT, SEED } };
