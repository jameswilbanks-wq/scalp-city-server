/* bt72 (read-only; James 2026-12-11: "aut entries need to be examined", "3. freeze it", "go"): AUTO ENTRY variants per docs/auto-entry-study-spec.md (FROZEN 2026-12-11).
   Pure functions: no network, no orders, nothing live. tools/run_profit_target_local.js (mode bt72) feeds them bt56's cached data. Entries, option picks and the exit loop are
   bt56's autoDay/autoTrade (studies/study_profit_target.js), unchanged; each variant only KEEPS or DROPS control trades, so every variant trade is a control trade with its own exit.
   Choices made at the build (stated, not in the spec): E3 is run two ways (skip 5-agree; skip any stretched flag); E2 picks the best single hour and the best two-hour block on DEVELOPMENT only
   (at least 100 development trades); the random baseline = same number of trades drawn at random from the control trades of the same period (2000 draws), reported as the share of draws the variant beats;
   E9 (opposite direction) needs option bars that bt56 never downloaded, so it is NOT RUN (no Alpaca key on this PC); it is counted as a failure to run, not hidden. */
'use strict';
const X = require('./study_orb_exit.js'), P = require('./study_profit_target.js'), R = require('../src/auto_rules.js'), L = require('../src/auto_live.js');
const { mean, r2, net, period } = X;
const NAMES = ['control', 'E1 with the ORB15 break', 'E2 best hour (dev)', 'E2 best 2-hour block (dev)', 'E3a skip 5 agreeing', 'E3b skip any stretched flag', 'E6a first signal of the day per symbol', 'E6b stop a symbol after its first loss'];

/* bt56's autoDay with the entry's own facts attached: minute, side, signals agreeing (n), stretched flag (ext) */
async function autoDay72(o, getBars, skip) {
  const out = []; let free = 0;
  for (let i = 2; i < o.bars.length; i++) {
    const j = i - 1, b = o.bars[i];
    if (b.t < free || o.bars[j].min < R.K.FROM || b.min > o.close - L.L.LAST_BEFORE_CLOSE || !o.st[j] || !o.st[j - 1]) continue;
    const side = R.trigger(o.st[j - 1].dir, o.st[j]); if (!side) continue;
    const plan = R.plan(side, b.o, o.levels); if (!plan.ok) continue;
    const t = P.autoTrade(o, i, side, plan, await getBars(b.o, side, b.t));
    if (t.skip) { skip(t.skip); continue; }
    out.push(Object.assign({}, t, { m: { min: b.min, t: b.t, side, n: o.st[j].n, ext: o.st[j].ext || null } })); free = t.end + R.K.COOLDOWN_MIN * 60000;
  }
  return out;
}
/* rows: { sym, day, g: gross $ of the control trade, pin, m } in time order per symbol-day. orb: { 'SYM|day': { dir, t } } the day's ORB15 first break (dir 1 / -1, time of the entry candle). */
function select(rows, orb, hours) {
  const keep = NAMES.map(() => rows.map(() => false)); keep[0] = rows.map(() => true);
  const seen = {}, lost = {};
  rows.forEach((r, i) => {
    const key = r.sym + '|' + r.day, o = orb[key], first = !seen[key]; seen[key] = true;
    keep[1][i] = !!o && o.dir === r.m.side && o.t <= r.m.t;
    keep[2][i] = !!hours.one && Math.floor(r.m.min / 60) === hours.one;
    keep[3][i] = !!hours.two && Math.floor(r.m.min / 60) >= hours.two && Math.floor(r.m.min / 60) <= hours.two + 1;
    keep[4][i] = r.m.n !== 5;
    keep[5][i] = !R.stretched(r.m.side, r.m.ext) && !R.stretched(-r.m.side, r.m.ext); /* ext is 'up' / 'down' / 'both' / none-like; first run 2026-12-11 had `!ext` here, which dropped every trade (a definition bug, not a result): corrected before any E3b number was read */
    keep[6][i] = first;
    keep[7][i] = !lost[key]; if (net(r.g, 0.01) < 0) lost[key] = true;
  });
  return keep;
}
/* choose the hours on DEVELOPMENT only: best average at $0.01 per leg, at least 100 trades */
function pickHours(rows) {
  const dev = rows.filter(r => period(r.day) === 'dev'), by = h => dev.filter(r => Math.floor(r.m.min / 60) === h), best = { one: null, two: null }; let b1 = -Infinity, b2 = -Infinity;
  for (let h = 9; h <= 15; h++) {
    const a = by(h); if (a.length >= 100 && mean(a.map(r => net(r.g, 0.01))) > b1) { b1 = mean(a.map(r => net(r.g, 0.01))); best.one = h; }
    const c = a.concat(by(h + 1)); if (c.length >= 100 && mean(c.map(r => net(r.g, 0.01))) > b2) { b2 = mean(c.map(r => net(r.g, 0.01))); best.two = h; }
  }
  return best;
}
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const ci = a => { a = a.slice().sort((x, y) => x - y); return a.length ? [r2(a[Math.floor(a.length * 0.025)]), r2(a[Math.ceil(a.length * 0.975) - 1])] : [null, null]; };
/* one period: variant vs control, resampling DAYS (both symbols together) */
function stats(rows, keep, days, reps, seed) {
  const idx = rows.map((r, i) => i).filter(i => keep[i]); if (!idx.length) return { n: 0 };
  const byDay = {}; days.forEach(d => { byDay[d] = { c: [0, 0], v: [0, 0] }; });
  rows.forEach((r, i) => { const d = byDay[r.day]; if (!d) return; d.c[0] += net(r.g, 0.01); d.c[1]++; if (keep[i]) { d.v[0] += net(r.g, 0.01); d.v[1]++; } });
  const D = Object.values(byDay), rnd = rng(seed), delta = [];
  for (let k = 0; k < reps; k++) { let cs = 0, cn = 0, vs = 0, vn = 0; for (let q = 0; q < D.length; q++) { const d = D[(rnd() * D.length) | 0]; cs += d.c[0]; cn += d.c[1]; vs += d.v[0]; vn += d.v[1]; } if (cn && vn) delta.push(vs / vn - cs / cn); }
  const pn = idx.map(i => net(rows[i].g, 0.01)), pn3 = idx.map(i => net(rows[i].g, 0.03)), all3 = rows.map(r => net(r.g, 0.03));
  const rest = pn.slice().sort((a, b) => b - a).slice(5), rr = rng(seed + 1000), pool = rows.map(r => net(r.g, 0.01)); let beat = 0;
  for (let k = 0; k < reps; k++) { let s = 0; for (let q = 0; q < pn.length; q++) s += pool[(rr() * pool.length) | 0]; if (mean(pn) > s / pn.length) beat++; }
  return { n: pn.length, ctlN: rows.length, avg01: r2(mean(pn)), avg03: r2(mean(pn3)), ctl01: r2(mean(pool)), ctl03: r2(mean(all3)), delta: r2(mean(pn) - mean(pool)), ci95delta: ci(delta), dropBest5: r2(mean(rest)), perDay01: r2(pn.reduce((s, x) => s + x, 0) / days.length), ctlPerDay01: r2(pool.reduce((s, x) => s + x, 0) / days.length), winPct: Math.round(100 * pn.filter(x => x > 0).length / pn.length), beatsRandom: r2(beat / reps) };
}
/* frozen pass mark: in BOTH periods the average beats the control, the interval of the difference is above zero, positive after dropping the 5 best, and not worse than the control at $0.03 */
function verdict(p) {
  if (!p.dev.n || !p.conf.n) return 'INCONCLUSIVE';
  const ok = x => x.delta > 0 && x.ci95delta[0] > 0 && x.dropBest5 > 0 && x.avg03 >= x.ctl03;
  return ok(p.dev) && ok(p.conf) ? 'PASS (unproven)' : 'NOT SUPPORTED';
}
function analyze(rows, orb, sessions, reps) {
  const hours = pickHours(rows), keep = select(rows, orb, hours), res = {};
  NAMES.forEach((name, v) => {
    const p = {}; ['dev', 'conf'].forEach((pr, k) => { const ix = rows.map((r, i) => i).filter(i => period(rows[i].day) === pr); p[pr] = stats(ix.map(i => rows[i]), ix.map(i => keep[v][i]), sessions[pr], reps || 2000, 72 + v * 7 + k); });
    res[name] = v === 0 ? { verdict: 'control', periods: p } : { verdict: verdict(p), periods: p };
  });
  return { hours, results: res };
}
module.exports = { NAMES, autoDay72, select, pickHours, stats, verdict, analyze };
