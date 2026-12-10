/* bt67 (read-only; James 2026-12-10: "yes to all three" then "add 20% and 30% then freeze"): ORB15 premium-stop level per docs/orb-premium-stop-study-spec.md (FROZEN 2026-12-10).
   Pure functions: no network, no orders, nothing live. tools/run_orb_exit_grid_local.js (mode bt67) feeds them from the bt66 cache.
   Only the premium-stop level changes. Entries, underlying stop, +0.5R break-even, 1.25R target and 15:30 flat are bt27's (study_orb_exit.js), unchanged.
   The stop is checked as bt27's scan(): on each CLOSED 1-minute option bar before the underlying exit, exit at the close when close <= (1 - level) x entry. */
'use strict';
const X = require('./study_orb_exit.js'), P = require('./study_profit_target.js'), G = require('./study_orb_exit_grid.js');
const { underlying, simTrade, sellAt, mean, r2, net, period } = X;

const LEVELS = [0.5, null, 0.2, 0.3, 0.35, 0.4, 0.6, 0.7, 0.8]; // index 0 = L0 (live -50%); null = no premium stop
const NAMES = LEVELS.map((l, i) => i === 0 ? 'control' : l === null ? 'none (no premium stop, bt27 V1)' : 'S' + Math.round(l * 100) + ' stop at -' + Math.round(l * 100) + '%' + (l === 0.35 ? ' (bt27 V2)' : ''));
const NEW = new Set([0.2, 0.3, 0.4, 0.6, 0.7, 0.8]); // the six new variants; none and S35 are re-reported references

/* one trade under every level: { pin, g: [gross $ per contract or null] } or { skip } */
function stopTrade(p, B, arr) {
  const t = simTrade(p, B, arr); if (t.skip) return t;
  const i0 = G.entryIndex(arr, p.tIn), u = underlying(p, B, 0.5), pin = t.pin, pu = sellAt(arr, u.xt);
  const g = LEVELS.map(l => {
    if (l !== null) for (let j = i0; j < arr.length; j++) { const b = arr[j]; if (b.t + 60000 > u.xt) break; if (b.c <= (1 - l) * pin) return (b.c - pin) * 100; }
    return pu === null ? null : (pu - pin) * 100;
  });
  return g[0] === null ? { skip: 'no exit price' } : { pin, g };
}

const cell = (rows, v, c) => { const a = rows.filter(r => r.g[v] !== null); return a.length ? { n: a.length, avg: r2(mean(a.map(r => net(r.g[v], c)))) } : { n: 0, avg: null }; };
function analyze(rows, sessions, reps) {
  const all = sessions.dev.concat(sessions.conf), res = {}, syms = ['SPY', 'QQQ'];
  const cells = (v, c) => { const o = {}; syms.forEach(s => ['dev', 'conf'].forEach(p => { o[s + '|' + p] = cell(rows.filter(r => r.sym === s && period(r.day) === p), v, c); })); return o; };
  const ctl01 = cells(0, 0.01), ctl03 = cells(0, 0.03);
  NAMES.forEach((name, v) => {
    const c1 = cells(v, 0.01), c3 = cells(v, 0.03), keys = Object.keys(c1), pooled = P.periodStats(rows, v, all, reps || 2000), per = {};
    ['dev', 'conf'].forEach(p => { per[p] = P.periodStats(rows.filter(r => period(r.day) === p), v, sessions[p], reps || 2000); });
    const crit = v === 0 ? null : {
      c1: keys.every(k => c1[k].n > 0 && c1[k].avg - ctl01[k].avg >= 5),
      c2: !!pooled.ci95delta && pooled.ci95delta[0] > 0,
      c3: pooled.dropBest5 !== null && pooled.dropBest5 > 0,
      c4: keys.every(k => c3[k].n > 0 && c3[k].avg - ctl03[k].avg >= 5),
      c5: keys.every(k => c1[k].n >= 100) };
    const verdict = v === 0 ? 'control' : !NEW.has(LEVELS[v]) ? 'reference (bt27)' : !crit.c5 ? 'INCONCLUSIVE' : Object.values(crit).every(Boolean) ? 'SUPPORTED' : 'NOT SUPPORTED';
    const nets = rows.filter(r => r.g[v] !== null).map(r => net(r.g[v], 0.01));
    res[name] = { verdict, crit, cells: c1, cells03: c3, pooled, periods: per, worstTrade01: r2(Math.min(...nets)) };
  });
  const gate = P.controlGate({ orb15: { control: { cells: Object.fromEntries(Object.entries(ctl01).map(([k, c]) => [k, { n: c.n, avg01: c.avg }])) } } });
  return { gate, results: res };
}
module.exports = { LEVELS, NAMES, stopTrade, analyze };
