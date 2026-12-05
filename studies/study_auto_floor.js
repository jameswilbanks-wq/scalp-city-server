/* bt46 AUTO stop-floor replay (spec FROZEN 2026-12-04: docs/auto-trade-spec.md sibling docs/auto-stop-floor-spec.md; James 2026-12-04: "stop floor"). RESEARCH ONLY: pure functions, no network, no env, no orders, no kv. Re-runs the frozen Stage 1 simulation (study_auto.js) with only the stop-distance floor changed. auto_rules.js and study_auto.js are NOT edited: the module swaps R.plan for a floor-parameterised copy inside a try/finally and restores it. */
'use strict';
const R = require('../src/auto_rules.js'), study = require('./study_auto.js');
const FLOORS = [{ key: 'F0', floor: 0.0010 }, { key: 'F1', floor: 0.0015 }, { key: 'F2', floor: 0.0020 }, { key: 'F3', floor: 0.0025 }], COST = 1.0, COSTS = [0.3, 1.0, 2.0], BOOT = 2000, EPS = 1e-9;
const r2 = x => x === null || x === undefined || !isFinite(x) ? null : Math.round(x * 100) / 100, sum = a => a.reduce((s, v) => s + v, 0), mean = a => a.length ? sum(a) / a.length : 0;
const pctile = (s, p) => s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))];
/* same arithmetic as R.plan, floor passed in (STOP_MAX, buffer and room rule from R.K) */
function planWith(floor) {
  const K = R.K;
  return function plan(side, entry, levels) {
    if (!(entry > 0) || (side !== 1 && side !== -1)) return { ok: false, why: 'no price' };
    let ahead = null, behind = null;
    for (const L of levels || []) { if (side * (L - entry) > EPS) { if (ahead === null || side * (L - ahead) < 0) ahead = L; } else if (behind === null || side * (L - behind) > 0) behind = L; }
    const raw = behind === null ? Infinity : Math.abs(entry - behind) + K.BUFFER * entry, S = Math.min(K.STOP_MAX * entry, Math.max(floor * entry, raw)), room = ahead === null ? Infinity : Math.abs(ahead - entry) / S;
    if (room + EPS < K.ROOM) return { ok: false, why: 'not enough room to the next level', S, target: ahead, behind, room };
    return { ok: true, S, target: ahead, behind, room };
  };
}
function simulateWithFloor(dates, data, floor, patch) {
  const orig = R.plan; if (patch) R.plan = planWith(floor);
  try { return study.simulate(dates, data, study.realTrig); } finally { R.plan = orig; }
}
function daily(trades, dates, cost) { const by = {}; dates.forEach(d => { by[d] = 0; }); trades.forEach(t => { by[t.day] += t.gross - cost; }); return dates.map(d => by[d]); }
function pairedCI(a, b, seed) { const rand = study.rng(seed), n = a.length, d = a.map((x, i) => x - b[i]), m = []; for (let k = 0; k < BOOT; k++) { let s = 0; for (let i = 0; i < n; i++) s += d[(rand() * n) | 0]; m.push(s / n); } m.sort((x, y) => x - y); return [r2(pctile(m, 0.025)), r2(pctile(m, 0.975))]; }
function describe(sim, dates, base) {
  const t = sim.trades, nets = t.map(x => x.gross - COST), dv = daily(t, dates, COST), wins = nets.filter(x => x > 0), losses = nets.filter(x => x < 0);
  return { trades: t.length, tradesPerDay: r2(t.length / (dates.length || 1)), skippedRoom: sim.skips['not enough room to the next level'] || 0, meanPerDay: r2(mean(dv)), meanPerTrade: r2(mean(nets)), winPct: r2(nets.length ? wins.length / nets.length * 100 : 0), avgWin: r2(mean(wins)), avgLoss: r2(mean(losses)), stopSharePct: r2(t.length ? t.filter(x => x.reason === 'stop').length / t.length * 100 : 0), meanHoldMin: r2(mean(t.map(x => x.outMin - x.inMin))), medianStopBp: r2((() => { const s = t.map(x => x.stopBp).sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; })()), worstDay: r2(dv.length ? Math.min.apply(null, dv) : 0), byCost: COSTS.map(c => ({ cost: c, meanPerDay: r2(mean(daily(t, dates, c))), meanPerTrade: r2(mean(t.map(x => x.gross - c))) })), byReason: t.reduce((o, x) => { o[x.reason] = (o[x.reason] || 0) + 1; return o; }, {}) };
}
/* data: study.buildSym output per symbol. Returns per period and variant. */
function run(data, opts) {
  opts = opts || {}; const periods = opts.periods || study.PERIODS, floors = opts.floors || FLOORS, log = opts.log || (() => {});
  const all = Array.from(new Set([].concat.apply([], R.K.SYMS.map(s => Object.keys(data[s] || {}))))).sort(), out = { cost: COST, periods: {} };
  periods.forEach((per, pi) => {
    const dates = all.filter(d => d >= per.from && d <= per.to); if (!dates.length) return;
    const res = {}, base = simulateWithFloor(dates, data, 0, false), baseDaily = daily(base.trades, dates, COST), patched0 = simulateWithFloor(dates, data, floors[0].floor, true);
    res.controlMatchesUnpatched = JSON.stringify(base.trades) === JSON.stringify(patched0.trades);
    floors.forEach((f, fi) => { const sim = f.key === floors[0].key ? base : simulateWithFloor(dates, data, f.floor, true); res[f.key] = Object.assign({ floorPct: f.floor * 100 }, describe(sim, dates)); if (fi > 0) res[f.key].diffPerDayVsF0 = { mean: r2(mean(daily(sim.trades, dates, COST)) - mean(baseDaily)), ci95: pairedCI(daily(sim.trades, dates, COST), baseDaily, 11 + pi * 10 + fi) }; log(per.key + ' ' + f.key + ' done'); });
    res.from = dates[0]; res.to = dates[dates.length - 1]; res.days = dates.length; out.periods[per.key] = res;
  });
  return out;
}
module.exports = { planWith, simulateWithFloor, run, describe, FLOORS };
