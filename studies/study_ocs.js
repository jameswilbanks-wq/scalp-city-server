'use strict';
/* bt71: OCS (ORB credit spread) backtest logic, pure (spec docs/ocs-backtest-spec.md). Called by tools/run_ocs_local.js. Signals are the live book's (src/orb_cs.js range/firstBreak).
   The option caches hold trade bars only (no greeks, no bid/ask), so the 30-delta short strike is picked with Black-Scholes delta from the prior day's realized 1-minute volatility. */
const OCS = require('../src/orb_cs.js');
const A_FROM = '2024-03-01', A_TO = '2026-11-11', CONF_FROM = '2026-01-01';
const ncdf = x => { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989423 * Math.exp(-x * x / 2), p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; };
const YR = 390 * 252;
// Black-Scholes, r = 0: price and delta of a put (dir > 0 spreads) or call (dir < 0 spreads); T in trading-minute years
function bs(isPut, u, k, sig, T) {
  if (T <= 0 || sig <= 0) { const iv = isPut ? Math.max(0, k - u) : Math.max(0, u - k); return { px: iv, delta: isPut ? (u < k ? -1 : 0) : (u > k ? 1 : 0) }; }
  const s = sig * Math.sqrt(T), d1 = (Math.log(u / k) + s * s / 2) / s, d2 = d1 - s;
  return isPut ? { px: k * ncdf(-d2) - u * ncdf(-d1), delta: ncdf(d1) - 1 } : { px: u * ncdf(d1) - k * ncdf(d2), delta: ncdf(d1) };
}
function rvol(prev) { // prior day's realized volatility of 1-minute closes, annualized
  const c = (prev || []).map(b => b.c).filter(x => x > 0); if (c.length < 300) return null;
  const r = []; for (let i = 1; i < c.length; i++) r.push(Math.log(c[i] / c[i - 1]));
  const m = r.reduce((a, x) => a + x, 0) / r.length, v = r.reduce((a, x) => a + (x - m) * (x - m), 0) / (r.length - 1); return Math.sqrt(v * YR);
}
const occ = (sym, day, dir, k) => sym + day.slice(2, 4) + day.slice(5, 7) + day.slice(8, 10) + (dir > 0 ? 'P' : 'C') + String(Math.round(k * 1000)).padStart(8, '0');
// one day: the live book's signal on real (unadjusted) prices, the modeled 30-delta short strike and $1 long strike
function prepDay(sym, day, today, prev, f) {
  const base = { sym, day };
  if (!f) return Object.assign(base, { skip: 'no real price' });
  const rg = OCS.range(today); if (!rg) return Object.assign(base, { skip: 'range incomplete' });
  const br = OCS.firstBreak(today, rg); if (!br) return Object.assign(base, { skip: 'no break' }); if (br.bar.min > OCS.K.LAST) return Object.assign(base, { skip: 'break after 14:00' });
  const sig = rvol(prev); if (!sig) return Object.assign(base, { skip: 'no prior-day volatility' });
  const em = br.bar.min + 1, eb = today.find(b => b.min >= em); if (!eb) return Object.assign(base, { skip: 'no bar after the break' });
  const u = br.bar.c * f, T = (960 - em) / YR, isPut = br.dir > 0, ks0 = isPut ? Math.ceil(u) - 1 : Math.floor(u) + 1, ks = [];
  for (let i = 0; i < 30; i++) ks.push(isPut ? ks0 - i : ks0 + i);
  const pick = ks.map(k => ({ k, d: Math.abs(bs(isPut, u, k, sig, T).delta) })).sort((a, b) => Math.abs(a.d - OCS.K.DELTA) - Math.abs(b.d - OCS.K.DELTA))[0];
  const path = today.filter(b => b.min >= em).map(b => ({ min: b.min, t: b.t, c: b.c * f }));
  return Object.assign(base, { sig: true, dir: br.dir, em, u, sigma: sig, ks: pick.k, kl: OCS.longStrike(pick.k, br.dir), dShort: Math.round(pick.d * 1000) / 1000, hi: rg.hi * f, lo: rg.lo * f, path, conf: day >= CONF_FROM });
}
const count = a => a.reduce((o, k) => { o[k] = (o[k] || 0) + 1; return o; }, {});
const FEE = 0.65, VARIANTS = ['none', 'inside', '2x'], B_CONF = '2023-01-01';
// spread value readings each minute: { min, v (null = no valid value), uc }; v0 = entry value, i0 = index of the entry reading (-1 = before the first reading)
function modelReadings(x) {
  const isPut = x.dir > 0, val = (u, T) => bs(isPut, u, x.ks, x.sigma, T).px - bs(isPut, u, x.kl, x.sigma, T).px;
  return { v0: val(x.u, (960 - x.em) / YR), i0: -1, r: x.path.map(b => ({ min: b.min, v: val(b.c, (960 - (b.min + 1)) / YR), uc: b.c })) };
}
function realReadings(x, S, L) { // S, L: cached trade bars { t, o, c } of the short and long leg
  let i = 0, j = 0, ls = null, ll = null; const r = [];
  for (const b of x.path) {
    while (i < S.length && S[i].t <= b.t) ls = S[i++]; while (j < L.length && L[j].t <= b.t) ll = L[j++];
    const ok = ls && ll && b.t - ls.t <= 300000 && b.t - ll.t <= 300000; r.push({ min: b.min, v: ok ? ls.c - ll.c : null, uc: b.c });
  }
  const i0 = r.findIndex(z => z.v !== null); if (i0 < 0 || r[i0].min > x.em + 10) return null;
  return { v0: r[i0].v, i0, r };
}
function sim(x, R, variant, slip) {
  const credit = R.v0 - 2 * slip; let tp = 0, st = 0, pend = null;
  const done = (v, why, min) => ({ pnl: Math.round(((credit - (v + 2 * slip)) * 100 - 4 * FEE) * 100) / 100, why, min });
  for (let k = R.i0 + 1; k < R.r.length; k++) {
    const z = R.r[k];
    if (variant === 'inside' && pend === null && (x.dir > 0 ? z.uc < x.hi : z.uc > x.lo)) pend = z.min;
    if (z.v === null) { tp = st = 0; if (pend !== null && z.min - pend > 5) pend = -1; continue; }
    tp = z.v <= 0.5 * R.v0 ? tp + 1 : 0; if (tp >= 2) return done(z.v, 'tp', z.min);
    if (variant === '2x') { st = z.v >= 2 * R.v0 ? st + 1 : 0; if (st >= 2) return done(z.v, 'stop', z.min); }
    if (variant === 'inside' && pend !== null && pend >= 0) { if (z.min - pend <= 5) return done(z.v, 'stop', z.min); pend = -1; }
  }
  const last = x.path[x.path.length - 1].c, set = Math.min(1, Math.max(0, x.dir > 0 ? x.ks - last : last - x.ks));
  return { pnl: Math.round(((credit - set) * 100 - 2 * FEE) * 100) / 100, why: 'close', min: 960 };
}
function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function boot(d, seed) { if (d.length < 2) return [null, null]; const R = rng(seed), m = []; for (let b = 0; b < 5000; b++) { let s = 0; for (let i = 0; i < d.length; i++) s += d[Math.floor(R() * d.length)]; m.push(s / d.length); } m.sort((a, b) => a - b); return [m[124], m[4874]]; }
const avg = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null, r2 = v => v === null ? null : Math.round(v * 100) / 100;
function stats(rows, v, sessions) {
  const p = rows.map(t => t.res[v].pnl), byDay = {}; rows.forEach(t => { byDay[t.day] = (byDay[t.day] || 0) + t.res[v].pnl; });
  return { n: p.length, perTrade: r2(avg(p)), perDay: sessions ? r2(p.reduce((s, q) => s + q, 0) / sessions) : null, win: p.length ? Math.round(p.filter(q => q > 0).length / p.length * 1000) / 10 : null, worstTrade: p.length ? Math.min(...p) : null, worstDay: p.length ? r2(Math.min(...Object.values(byDay))) : null, total: r2(p.reduce((s, q) => s + q, 0)), exits: count(rows.map(t => t.res[v].why)) };
}
function diff(rows, v) { const d = rows.map(t => t.res[v].pnl - t.res.none.pnl); return { mean: r2(avg(d)), ci95: boot(d, 7171).map(r2), n: d.length }; }
function layer(trades, sessDays, split) {
  const out = {};
  for (const slip of [0.01, 0.02]) {
    const rows = trades.map(t => ({ day: t.x.day, x: t.x, res: Object.fromEntries(VARIANTS.map(v => [v, sim(t.x, t.R, v, slip)])) })), c = {};
    const sets = { all: rows, put: rows.filter(t => t.x.dir > 0), call: rows.filter(t => t.x.dir < 0), dev: rows.filter(t => !split(t.day)), conf: rows.filter(t => split(t.day)) };
    for (const [k, rs] of Object.entries(sets)) { const ses = k === 'dev' ? sessDays.filter(d => !split(d)).length : k === 'conf' ? sessDays.filter(d => split(d)).length : sessDays.length; c[k] = Object.fromEntries(VARIANTS.map(v => [v, stats(rs, v, ses)])); c[k].diff = { inside: diff(rs, 'inside'), '2x': diff(rs, '2x') }; }
    out['c' + Math.round(slip * 100)] = c;
  }
  return out;
}
function run(all, opt) {
  const sig = all.filter(x => x.sig), daysOf = f => [...new Set(all.filter(f).map(x => x.day))].sort();
  const B = sig.map(x => ({ x, R: modelReadings(x) })).filter(t => t.R.v0 - 0.02 >= 0.03), skipB = sig.length - B.length;
  const inA = x => x.realPx && x.day >= A_FROM && x.day <= A_TO, A = [];
  let noLegs = 0, noEntry = 0, lowCredit = 0;
  for (const x of sig.filter(inA)) { const S = opt(occ(x.sym, x.day, x.dir, x.ks)), L = opt(occ(x.sym, x.day, x.dir, x.kl)); if (!S || !L) { noLegs++; continue; } const R = realReadings(x, S, L); if (!R) { noEntry++; continue; } if (R.v0 - 0.02 < 0.03) { lowCredit++; continue; } A.push({ x, R }); }
  const LB = layer(B, daysOf(() => true), d => d >= B_CONF), LA = layer(A, daysOf(inA), d => d >= CONF_FROM);
  const pass = v => { const b = LB.c1, f = b.all.diff[v]; return { full: f.mean > 0 && f.ci95[0] > 0, dev: b.dev.diff[v].mean > 0, conf: b.conf.diff[v].mean > 0, layerA: LA.c1 && LA.c1.all.diff[v].n ? LA.c1.all.diff[v].mean >= 0 : false, cost2: LB.c2.all.diff[v].mean > 0 }; };
  const checks = { inside: pass('inside'), '2x': pass('2x') }, ok = Object.keys(checks).filter(v => Object.values(checks[v]).every(Boolean)).sort((p, q) => LB.c1.all.diff[q].mean - LB.c1.all.diff[p].mean);
  return { bt: 'bt71', ran: new Date().toISOString(), layerB: { trades: B.length, skippedLowCredit: skipB, sessions: daysOf(() => true).length, from: all[0] && all.map(x => x.day).sort()[0], res: LB }, layerA: { trades: A.length, noLegs, noEntry, lowCredit, sessions: daysOf(inA).length, res: LA }, checks, winner: ok[0] || 'none', medianShortDelta: sig.map(x => x.dShort).sort((p, q) => p - q)[Math.floor(sig.length / 2)] };
}
function report(o) {
  const L = [], f = (s) => s.perTrade === null ? '--' : ('$' + s.perTrade + '/trade, $' + s.perDay + '/day, win ' + s.win + '%, worst trade $' + s.worstTrade + ', worst day $' + s.worstDay + ', n ' + s.n);
  for (const [nm, ly] of [['Layer B (modeled, decides)', o.layerB], ['Layer A (real cached prices, check)', o.layerA]]) {
    L.push(nm + ': ' + ly.trades + ' trades, ' + ly.sessions + ' sessions');
    for (const c of ['c1', 'c2']) for (const k of ['all', 'dev', 'conf', 'put', 'call']) { const s = ly.res[c] && ly.res[c][k]; if (!s) continue; L.push('  ' + c + ' ' + k.padEnd(4) + ' ' + VARIANTS.map(v => v + ': ' + f(s[v])).join(' | ')); L.push('         diff vs none: inside ' + JSON.stringify(s.diff.inside) + '  2x ' + JSON.stringify(s.diff['2x'])); }
  }
  L.push('checks ' + JSON.stringify(o.checks)); L.push('WINNER: ' + o.winner); return L.join('\n');
}
module.exports = { A_FROM, A_TO, CONF_FROM, B_CONF, VARIANTS, bs, rvol, occ, prepDay, count, modelReadings, realReadings, sim, boot, run, report };
