/* bt68 (read-only; James 2026-12-10: "yes to all three", "add 20% and 30% then freeze", then "2. build it"): AUTO momentum-fade exits and two removal tests
   per docs/auto-exit-grid-study-spec.md (FROZEN 2026-12-10). Pure functions: no network, no orders, nothing live. tools/run_profit_target_local.js (mode bt68) feeds it bt56's cached data.
   Entries, option picks and the L0 loop are bt56's autoTrade/autoDay (studies/study_profit_target.js), unchanged; each variant ADDS one fade exit to L0 or REMOVES one L0 exit.
   Fade signals are bt66's (study_orb_exit_grid.js fades(), same definitions, same +20% activation). bt66 has D3 at 5, 10 and 15 minutes; the spec says "D1-D5", so all three D3 lengths are run and reported (stated at the build, 2026-12-10). */
'use strict';
const P = require('./study_profit_target.js'), G = require('./study_orb_exit_grid.js'), X = require('./study_orb_exit.js'), R = require('../src/auto_rules.js'), L = require('../src/auto_live.js');
const { sellAt, mean, r2, net, period } = X;
const NAMES = ['control'].concat(G.D_NAMES, ['no break-even (= v2)', 'no +50% give-back']);
const UP = 1.2;

/* src/auto_live.js exitReason with two switches; with both off it must equal exitReason (test/auto_exit_grid.test.js checks this) */
function exit68(p, o, f) {
  if (o.fresh && o.bid >= p.entryAsk * (1 + L.L.TARGET) - 1e-9) return 'auto target 100%';
  if (o.min >= p.flatMin) return 'time';
  if (!o.fresh) return null;
  const prem = f.noGive ? (o.bid >= 0 && o.bid <= p.entryAsk * (1 - R.K.PREM_STOP) + 1e-9 ? 'option stop' : null) : R.premiumExit(p.entryAsk, p.peak, o.bid); if (prem) return prem;
  if (!f.noBE && (p.peak || 0) >= p.entryAsk * (1 + L.L.BE_ARM) - 1e-9 && o.bid <= p.entryAsk + 1e-9) return 'break-even';
  if (o.u > 0) { if (R.stopHit(p.tr, o.u)) return 'stock stop'; R.advance(p.tr, o.u); }
  if (p.flip) return 'trend flip';
  if (R.noProgress(p.tr, o.min)) return 'no progress';
  return null;
}
/* one variant on one entry: f = { d: fade index or -1, noBE, noGive }. Same loop as bt56 autoTrade. U = G.features(o.bars). */
function simOne(o, i, side, plan, arr, pin, U, f) {
  const closeAt = {}; arr.forEach(b => { closeAt[b.t] = b.c; });
  const pos = { entryAsk: pin, peak: pin, flatMin: o.close - 1, tr: R.openTrade(side, o.bars[i].o, plan, o.bars[i].min) };
  let px = null, end = null, kPk = i;
  for (let k = i; k < o.bars.length; k++) {
    const x = o.bars[k], t = x.t + 60000, c = closeAt[x.t], fresh = c !== undefined;
    if (fresh && c > pos.peak) kPk = k;
    if (fresh) pos.peak = Math.max(pos.peak, c);
    if (k >= 1 && o.st[k] && o.st[k - 1] && R.flipped(side, o.st[k - 1].dir, o.st[k].dir)) pos.flip = true;
    let why = exit68(pos, { bid: fresh ? c : 0, u: null, min: x.min + 1, fresh }, f);
    if (!why) { if (R.stopHit(pos.tr, side === 1 ? x.l : x.h)) why = 'stock stop'; else R.advance(pos.tr, side === 1 ? x.h : x.l); }
    if (!why && f.d >= 0 && fresh && U && c >= pin * UP - 1e-9 && G.fades(U, k, side, k - kPk)[f.d]) why = 'fade';
    if (why) { px = fresh ? c : sellAt(arr, t); end = t; break; }
  }
  if (end === null) { end = o.bars[o.bars.length - 1].t + 60000; px = sellAt(arr, end); }
  return { g: px === null ? null : (px - pin) * 100, end };
}
const FLAGS = [{ d: -1 }].concat(G.D_NAMES.map((_, d) => ({ d })), [{ d: -1, noBE: true }, { d: -1, noGive: true }]);
function autoTrade68(o, i, side, plan, arr, U) {
  if (!arr || !arr.length) return { skip: 'no option price' };
  const i0 = arr.findIndex(b => b.t >= o.bars[i].t); if (i0 < 0 || arr[i0].t > o.bars[i].t + 3 * 60000 || !(arr[i0].o >= 0.05)) return { skip: 'no usable entry price' };
  const pin = arr[i0].o; if (pin > P.MAX_PREM + 1e-9) return { skip: 'premium over $400' };
  const r = FLAGS.map(f => simOne(o, i, side, plan, arr, pin, U, f));
  return { pin, end: r[0].end, g: r.map(x => x.g) };
}
/* bt56 autoDay, unchanged spacing: one open at a time, the cooldown runs from the L0 exit */
async function autoDay68(o, getBars, skip) {
  const out = [], U = G.features(o.bars); let free = 0;
  for (let i = 2; i < o.bars.length; i++) {
    const j = i - 1, b = o.bars[i];
    if (b.t < free || o.bars[j].min < R.K.FROM || b.min > o.close - L.L.LAST_BEFORE_CLOSE || !o.st[j] || !o.st[j - 1]) continue;
    const side = R.trigger(o.st[j - 1].dir, o.st[j]); if (!side) continue;
    const plan = R.plan(side, b.o, o.levels); if (!plan.ok) continue;
    const t = autoTrade68(o, i, side, plan, await getBars(b.o, side, b.t), U);
    if (t.skip) { skip(t.skip); continue; }
    out.push(t); free = t.end + R.K.COOLDOWN_MIN * 60000;
  }
  return out;
}

/* bt66's five criteria against L0 (orb-exit-grid-study-spec.md section 5); L0's own per-day average and interval are in results.control.pooled */
const cell = (rows, v, c) => { const a = rows.filter(r => r.g[v] !== null && r.g[0] !== null); return a.length ? { n: a.length, avg: r2(mean(a.map(r => net(r.g[v], c)))) } : { n: 0, avg: null }; };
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
    const verdict = v === 0 ? 'control' : !crit.c5 ? 'INCONCLUSIVE' : Object.values(crit).every(Boolean) ? 'SUPPORTED' : 'NOT SUPPORTED';
    res[name] = { verdict, crit, cells: c1, cells03: c3, pooled, periods: per };
  });
  return { results: res };
}
/* gate: L0 must reproduce bt56's AUTO control cells exactly (same n, same average at $0.01) */
function gate(results, bt56Auto) {
  const c = results.control.cells, ref = bt56Auto.control.cells, out = {};
  Object.keys(ref).forEach(k => { out[k] = { bt56: [ref[k].n, ref[k].avg01], bt68: [c[k].n, c[k].avg], ok: ref[k].n === c[k].n && Math.abs(ref[k].avg01 - c[k].avg) < 0.005 }; });
  return { ok: Object.values(out).every(x => x.ok), cells: out };
}
module.exports = { NAMES, FLAGS, exit68, simOne, autoTrade68, autoDay68, analyze, gate };
