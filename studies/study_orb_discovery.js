/* bt62, ORB discovery study (docs/orb-discovery-spec.md, FROZEN 2026-12-09; James: "freeze", "yes"). READ-ONLY, underlying 1-minute bars only, no orders, no live change.
   Control C0 = ORB15 as live (15-min range 9:30-9:44, first 15-minute close beyond, entry next 5-minute open, stop other side, target 1.25R, stop to entry at +0.5R, flat 15:30, signals until 15:00) on 5-minute bars, stop checked before target in the same bar.
   Implementation readings of the frozen text (recorded here, fixed before any result):
   - Cost: 1 cent per share round trip, in R = 0.01 / R(dollars).
   - Absorption flag on a 1-minute bar: volume >= 1.5x and range <= 0.5x the median of the previous 20 one-minute bars of the same day.
   - H1: the break bar is the last 1-minute bar of the breaking 15-minute candle; skip the trade if it is flagged.
   - H2: look at the two 1-minute bars after the breaking candle; trigger on the first whose close is back inside the range, if it or the earlier one is flagged; enter at the next open against the break; stop = extreme since the candle start; target = range midpoint; flat 15:30; 1-minute simulation; skipped if entry is not between stop and target.
   - H3: value area = 70% of volume around the POC on 0.05 bins of (h+l+c)/3 of the previous day; open above VAH allows longs only, below VAL shorts only, inside allows the direction the prior day's value mid moved versus the day before (flat = no trade).
   - H4: skip if the 15-minute range < 0.25 x mean daily range of the previous 14 days, or the previous day is an inside day versus the day before it.
   - H5: no target; after +0.5R the stop is entry, then each 5-minute bar with a higher low (lower high for shorts) than the bar before moves the stop to that bar's low (high); fills at the stop price.
   - Unit = symbol-day (SPY, QQQ); a day with no trade counts 0; a date's value is the mean over symbols; the first 15 days of each symbol are skipped for every row. */
'use strict';
const SEED = 62626, DRAWS = 10000, TG = 1.25, BE = 0.5, COST_SH = 0.01, ALPHA = 0.05, NH = 5;
const DEV = ['2021-01-01', '2023-12-31'], SEEN = ['2024-03-01', '2026-11-30'], HYPS = ['H1', 'H2', 'H3', 'H4', 'H5'];
const r4 = v => v === null || v === undefined ? null : Math.round(v * 1e4) / 1e4;
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const median = a => { const s = a.slice().sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function build5(m1) {
  const out = []; let cur = null;
  for (const b of m1) { const k = Math.floor((b.m - 570) / 5) * 5 + 570; if (!cur || cur.min !== k) { cur = { min: k, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }; out.push(cur); } else { cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.v += b.v; } }
  return out;
}
function orbEvent(B) {
  if (B.length < 8 || B[0].min !== 570 || B[1].min !== 575 || B[2].min !== 580) return null;
  const orH = Math.max(B[0].h, B[1].h, B[2].h), orL = Math.min(B[0].l, B[1].l, B[2].l);
  for (let k = 3; k + 3 < B.length; k += 3) {
    if (B[k].min > 900) break; if (B[k + 2].min !== B[k].min + 10) return null;
    const c = B[k + 2].c, dir = c > orH ? 1 : c < orL ? -1 : 0; if (dir) return { dir, k0: k, k1: k + 3, orH, orL };
  }
  return null;
}
function orbPlan(B) {
  const ev = orbEvent(B); if (!ev) return null;
  const e = B[ev.k1].o, stop0 = ev.dir > 0 ? ev.orL : ev.orH, R = Math.abs(e - stop0);
  if (!(R > 0.0001 * e) || ev.dir * (e - stop0) <= 0) return null;
  return Object.assign({ e, stop0, R }, ev);
}
function fin(p, px, why) { const g = p.dir * (px - p.e) / p.R; return { r: g - COST_SH / p.R, g, why }; }
function sim5(p, B, o) {
  o = o || {}; let stop = p.stop0, armed = false; const d = p.dir, e = p.e, R = p.R;
  for (let q = p.k1; q < B.length; q++) {
    const x = B[q]; if (x.min >= 930) return fin(p, x.o, 'time');
    if (d > 0 ? x.l <= stop : x.h >= stop) return fin(p, stop, armed ? 'lock' : 'stop');
    if (!o.trail && (d > 0 ? x.h >= e + TG * R : x.l <= e - TG * R)) return fin(p, e + d * TG * R, 'target');
    if (!armed) { if (d * ((d > 0 ? x.h : x.l) - e) >= BE * R) { armed = true; stop = e; } }
    else if (o.trail) { const pv = B[q - 1]; if (d > 0 ? x.l > pv.l : x.h < pv.h) stop = d > 0 ? Math.max(stop, x.l) : Math.min(stop, x.h); }
  }
  return fin(p, B[B.length - 1].c, 'end');
}
function absFlags(m1, rl) {
  rl = rl || 0.5; // bt62 = 0.5, bt64 = 1.0 (range limit as a multiple of the prior-20-bar median range)
  return m1.map((b, i) => { if (i < 20) return false; const w = m1.slice(i - 20, i), mv = median(w.map(x => x.v)), mr = median(w.map(x => x.h - x.l)); return b.v >= 1.5 * mv && (b.h - b.l) <= rl * mr; });
}
function valueArea(m1) {
  const bins = new Map(); let tot = 0;
  for (const b of m1) { const k = Math.round(((b.h + b.l + b.c) / 3) / 0.05); bins.set(k, (bins.get(k) || 0) + b.v); tot += b.v; }
  const ks = [...bins.keys()].sort((a, b) => a - b); if (!ks.length || !(tot > 0)) return null;
  let poc = ks[0]; for (const k of ks) if (bins.get(k) > bins.get(poc)) poc = k;
  let lo = poc, hi = poc, acc = bins.get(poc); const mn = ks[0], mx = ks[ks.length - 1];
  while (acc < 0.7 * tot && (lo > mn || hi < mx)) { const dn = lo > mn ? (bins.get(lo - 1) || 0) : -1, up = hi < mx ? (bins.get(hi + 1) || 0) : -1; if (up >= dn) { hi++; acc += up; } else { lo--; acc += dn; } }
  return { val: lo * 0.05, vah: hi * 0.05, mid: (lo + hi) / 2 * 0.05 };
}
function h2(m1, B, flags, ev) {
  const idx = new Map(m1.map((b, i) => [b.m, i])), cs = B[ev.k0].min, ce = B[ev.k0 + 2].min + 4; let fl = false;
  for (let t = ce + 1; t <= ce + 2; t++) {
    const j = idx.get(t); if (j === undefined) continue; const b = m1[j]; fl = fl || flags[j];
    if (b.c >= ev.orL && b.c <= ev.orH) {
      if (!fl || j + 1 >= m1.length) return null;
      let ext = ev.dir > 0 ? -Infinity : Infinity; for (const x of m1) if (x.m >= cs && x.m <= b.m) ext = ev.dir > 0 ? Math.max(ext, x.h) : Math.min(ext, x.l);
      const dir = -ev.dir, e = m1[j + 1].o, tg = (ev.orH + ev.orL) / 2, stop = ext;
      if (!(dir > 0 ? (e > stop && tg > e) : (e < stop && tg < e))) return null;
      const p = { dir, e, R: Math.abs(e - stop) }; if (!(p.R > 0.0001 * e)) return null;
      for (let q = j + 1; q < m1.length; q++) {
        const x = m1[q]; if (x.m >= 930) return fin(p, x.o, 'time');
        if (dir > 0 ? x.l <= stop : x.h >= stop) return fin(p, stop, 'stop');
        if (dir > 0 ? x.h >= tg : x.l <= tg) return fin(p, tg, 'target');
      }
      return fin(p, m1[m1.length - 1].c, 'end');
    }
  }
  return null;
}
// One symbol: data = { 'YYYY-MM-DD': [1-minute bars {m,o,h,l,c,v}] }. Returns [{ d, C0, H1..H5 }] with { r } (R net of cost) or null when no trade.
function perSymbol(data, opts) {
  opts = opts || {};
  const ds = Object.keys(data).sort(), days = [];
  for (const d of ds) { const m1 = data[d].slice().sort((a, b) => a.m - b.m); if (m1.length < 300 || m1[0].m > 571 || m1[m1.length - 1].m < 950) continue; days.push({ d, m1, B: build5(m1) }); }
  days.forEach(x => { x.hi = Math.max(...x.m1.map(b => b.h)); x.lo = Math.min(...x.m1.map(b => b.l)); x.rg = x.hi - x.lo; x.va = valueArea(x.m1); });
  const out = [];
  for (let i = 15; i < days.length; i++) {
    const x = days[i], p1 = days[i - 1], p2 = days[i - 2], row = { d: x.d, C0: null, H1: null, H2: null, H3: null, H4: null, H5: null }, p = orbPlan(x.B), ev = orbEvent(x.B), flags = absFlags(x.m1, opts.rl);
    if (p) {
      row.C0 = sim5(p, x.B, {});
      const idx = new Map(x.m1.map((b, j) => [b.m, j])), j = idx.get(x.B[p.k0 + 2].min + 4);
      row.H1 = j !== undefined && flags[j] ? null : row.C0;
      const open = x.m1[0].o; let allow = 0;
      if (p1.va && p2.va) allow = open > p1.va.vah ? 1 : open < p1.va.val ? -1 : Math.sign(p1.va.mid - p2.va.mid);
      row.H3 = allow === p.dir ? row.C0 : null;
      const adr = mean(days.slice(i - 14, i).map(y => y.rg)), small = (p.orH - p.orL) < 0.25 * adr, inside = p1.hi < p2.hi && p1.lo > p2.lo;
      row.H4 = small || inside ? null : row.C0;
      row.H5 = sim5(p, x.B, { trail: true });
    }
    if (ev) row.H2 = h2(x.m1, x.B, flags, ev);
    out.push(row);
  }
  return out;
}
const inP = (d, P) => d >= P[0] && d <= P[1];
function stat(vals, trades) { return { avgRPerDay: r4(mean(vals)), trades: trades.length, avgRPerTrade: r4(mean(trades.map(t => t.r))), winRate: trades.length ? r4(trades.filter(t => t.r > 0).length / trades.length) : null }; }
function evaluate(rowsBySym, P, draws, seed, hyps) {
  hyps = hyps || HYPS;
  const byDate = new Map();
  for (const sym of Object.keys(rowsBySym)) for (const r of rowsBySym[sym]) if (inP(r.d, P)) { if (!byDate.has(r.d)) byDate.set(r.d, []); byDate.get(r.d).push(r); }
  const dates = [...byDate.keys()].sort(), val = h => dates.map(d => mean(byDate.get(d).map(r => r[h] ? r[h].r : 0))), v = { C0: val('C0') };
  hyps.forEach(h => v[h] = val(h));
  const trades = h => [].concat(...dates.map(d => byDate.get(d).map(r => r[h]).filter(Boolean))), res = { days: dates.length, C0: stat(v.C0, trades('C0')) }, n = dates.length;
  hyps.forEach(h => {
    const diff = v[h].map((x, i) => x - v.C0[i]), r = rng(seed + HYPS.indexOf(h)); let hit = 0;
    if (n) for (let t = 0; t < draws; t++) { let s = 0; for (let j = 0; j < n; j++) s += diff[Math.floor(r() * n)]; if (s / n <= 0) hit++; }
    res[h] = Object.assign(stat(v[h], trades(h)), { diffPerDay: r4(mean(diff)), pNotBetter: n ? r4(hit / draws) : null });
  });
  return res;
}
function run(data, draws) {
  draws = draws || DRAWS; const rows = {}; Object.keys(data).forEach(s => { rows[s] = perSymbol(data[s]); });
  const dev = evaluate(rows, DEV, draws, SEED), seen = evaluate(rows, SEEN, draws, SEED + 100), thr = ALPHA / NH, out = { spec: 'docs/orb-discovery-spec.md', ran: new Date().toISOString(), variantsTried: ['C0'].concat(HYPS), periods: { dev: DEV, seen: SEEN }, dev, seen, verdict: {} };
  HYPS.forEach(h => { const d = dev[h], s = seen[h]; out.verdict[h] = { devBeatsC0: d.diffPerDay > 0, devP: d.pNotBetter, devPassesBonferroni: d.pNotBetter !== null && d.pNotBetter < thr, seenSameSign: s.diffPerDay > 0, pass: d.diffPerDay > 0 && d.pNotBetter < thr && s.diffPerDay > 0 }; });
  out.anyPass = HYPS.some(h => out.verdict[h].pass); out.threshold = thr; return out;
}
module.exports = { absFlags, r4, mean, run, perSymbol, evaluate, build5, orbEvent, orbPlan, sim5, absFlags, valueArea, h2, rng, SEED, DRAWS, COST_SH };
