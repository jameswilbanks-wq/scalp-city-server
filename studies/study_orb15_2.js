/* bt70 (read-only; James 2026-12-10: "yes test and freeze"): ORB15-2 backtest per docs/orb15-2-backtest-spec.md (FROZEN 2026-12-10, commit 7c97df4).
   Pure functions: no network, no orders, nothing live. tools/run_orb15_2_local.js feeds them.
   Signals come from the LIVE files src/orb15b.js and src/orb15.js, unchanged. Option exits reuse bt27's scan (-50%) and sellAt (study_orb_exit.js). */
'use strict';
const Orb15 = require('../src/orb15.js'), B = require('../src/orb15b.js'), X = require('./study_orb_exit.js');
const { scan, sellAt, mean, r2, net, period } = X;

const MODELS = ['momentum', 'momentum5', 'retest_am', 'retest_pm', 'sweep', 'rejection'];
const BT27 = { n: 1330, avg01: 8.99 }; // kv bt27 L0, read 2026-12-10: 1,330 trades, +$8.99 per trade at $0.01
const TG = 1.25, BE = 0.5, FLAT = 930, ALPHA = 0.05 / 7, REPS = 4000, SEED = 7070;

/* every signal the live book would see on one day: [{ model, dir, stopPx, bar } | { model, skip }]; plus C0 = ORB15 (model 'orb15') */
function signals(today) {
  const out = [], o = Orb15.find(today);
  if (o && !o.incomplete && o.sig) {
    out.push({ model: 'orb15', dir: o.sig.dir, stopPx: o.sig.stopPx, bar: o.bar });
    const f = B.check(today, o); out.push(f.ok ? { model: 'momentum', dir: o.sig.dir, stopPx: o.sig.stopPx, bar: o.bar } : { model: 'momentum', skip: f.why });
  }
  for (const m of Object.keys(B.models)) { const c = B.models[m](today); if (!c) continue; out.push(c.why ? { model: m, skip: c.why } : { model: m, dir: c.dir, stopPx: c.stopPx, bar: c.bar }); }
  return out;
}

/* underlying side, live order on 1-minute bars after the signal candle: stop, else 1.25R target, else +0.5R moves the stop to entry (from the next bar), 15:30 flat.
   Returns { skip } or { e, R, xt (ms, exit time), why, r (R multiple) } */
function underExit(today, s) {
  const e = s.bar.c, R = Math.abs(e - s.stopPx), dir = s.dir;
  if (!(R > 0.0001 * e) || (dir > 0 ? s.stopPx >= e : s.stopPx <= e)) return { skip: 'no usable stop distance' };
  const bars = today.filter(x => x.t > s.bar.t).sort((a, b) => a.t - b.t), tgt = e + dir * TG * R;
  let stop = s.stopPx, moved = false;
  for (const x of bars) {
    if (x.min >= FLAT) return { e, R, xt: x.t, why: 'eod', r: dir * (x.c - e) / R };
    if (dir > 0 ? x.l <= stop : x.h >= stop) return { e, R, xt: x.t + 60000, why: moved ? 'breakeven' : 'stop', r: moved ? 0 : -1 };
    if (dir > 0 ? x.h >= tgt : x.l <= tgt) return { e, R, xt: x.t + 60000, why: 'target', r: TG };
    if (!moved && dir * ((dir > 0 ? x.h : x.l) - e) >= BE * R) { stop = e; moved = true; }
  }
  const last = bars[bars.length - 1]; if (!last) return { skip: 'no bars after the signal' };
  return { e, R, xt: last.t + 60000, why: 'eod', r: dir * (last.c - e) / R };
}

const occOf = (sym, day, dir, price) => sym + day.slice(2, 4) + day.slice(5, 7) + day.slice(8, 10) + (dir > 0 ? 'C' : 'P') + String(Math.round(price) * 1000).padStart(8, '0');

/* option side: entry = open of the first 1-minute option bar starting within 3 minutes after the candle ends; -50% stop (bt27 scan p50) before the underlying exit; else sellAt. Gross $ per contract. */
function optTrade(s, u, arr) {
  if (!arr || !arr.length) return { skip: 'no option price' };
  const end = s.bar.t + 60000; let i0 = -1;
  for (let j = 0; j < arr.length; j++) { if (arr[j].t >= end && arr[j].t <= end + 3 * 60000) { i0 = j; break; } if (arr[j].t > end + 3 * 60000) break; }
  if (i0 < 0 || !(arr[i0].o >= 0.05)) return { skip: 'no usable entry price' };
  const pin = arr[i0].o, ev = scan(arr, i0, u.xt, pin, 'p50');
  if (ev) return { pin, g: (ev.p - pin) * 100, why: 'premium stop' };
  const px = sellAt(arr, u.xt); return px === null ? { skip: 'no exit price' } : { pin, g: (px - pin) * 100, why: u.why };
}

/* ---- statistics ---- */
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const q = (a, p) => a.length ? a[Math.min(a.length - 1, Math.max(0, Math.floor(p * a.length)))] : null;
/* day-clustered interval at 1 - 0.05/7: resample all sessions with replacement; f(dayList) -> number or null */
function boot(sessions, f, reps, seed) {
  const rnd = rng(seed), out = [];
  for (let b = 0; b < reps; b++) { const pick = []; for (let i = 0; i < sessions.length; i++) pick.push(sessions[(rnd() * sessions.length) | 0]); const v = f(pick); if (v !== null) out.push(v); }
  out.sort((a, b) => a - b); return [r2(q(out, ALPHA / 2)), r2(q(out, 1 - ALPHA / 2))];
}
/* rows: { sym, day, model, g }. Per-trade stats over the given sessions at cost c */
function tradeStats(rows, sessions, c) {
  const n = rows.map(r => net(r.g, c)), byDay = {}; rows.forEach((r, i) => { (byDay[r.day] = byDay[r.day] || []).push(n[i]); });
  const sorted = n.slice().sort((a, b) => b - a), sum = n.reduce((s, v) => s + v, 0);
  return { n: n.length, avg: r2(mean(n)), perDay: sessions.length ? r2(sum / sessions.length) : null, win: n.length ? Math.round(100 * n.filter(v => v > 0).length / n.length) : null,
    worstTrade: n.length ? r2(Math.min(...n)) : null, worstDay: Object.keys(byDay).length ? r2(Math.min(...Object.values(byDay).map(a => a.reduce((s, v) => s + v, 0)))) : null,
    dropBest5: n.length > 5 ? r2(mean(sorted.slice(5))) : null, byDay };
}
function modelResult(rows, sess, reps) {
  const all = sess.dev.concat(sess.conf), dev = rows.filter(r => period(r.day) === 'dev'), conf = rows.filter(r => period(r.day) === 'conf');
  const P1 = tradeStats(rows, all, 0.01), P3 = tradeStats(rows, all, 0.03), D1 = tradeStats(dev, sess.dev, 0.01), C1 = tradeStats(conf, sess.conf, 0.01);
  const ci = boot(all, pick => { let s = 0, k = 0; for (const d of pick) { const a = P1.byDay[d]; if (a) { s += a.reduce((x, v) => x + v, 0); k += a.length; } } return k ? s / k : null; }, reps || REPS, SEED);
  const strip = o => { const x = Object.assign({}, o); delete x.byDay; return x; };
  return { pooled01: strip(P1), pooled03: strip(P3), dev01: strip(D1), conf01: strip(C1), ci993: ci };
}
/* spec decision rules (1)-(6) */
function verdictModel(m, avgR) {
  if (m.dev01.n < 30 || m.conf01.n < 30) return { verdict: 'INCONCLUSIVE', crit: null };
  const crit = { c2: m.dev01.avg > 0 && m.conf01.avg > 0, c3: m.pooled03.avg > 0, c4: m.ci993[0] > 0, c5: m.pooled01.dropBest5 !== null && m.pooled01.dropBest5 > 0, c6: avgR !== null && avgR > 0 };
  return { verdict: Object.values(crit).every(Boolean) ? 'WORKS' : 'DOES NOT WORK', crit };
}
/* the BOOK = all six models, P&L summed per day, vs C0 per day over ALL sessions (no-trade days 0) */
function bookVsC0(rows, sess, reps) {
  const all = sess.dev.concat(sess.conf), daySum = (rs, c) => { const o = {}; rs.forEach(r => { o[r.day] = (o[r.day] || 0) + net(r.g, c); }); return o; };
  const book = rows.filter(r => MODELS.includes(r.model)), c0 = rows.filter(r => r.model === 'orb15');
  const diffAvg = (days, c, skip) => { const b = daySum(book, c), z = daySum(c0, c), use = days.filter(d => !skip || !skip.has(d)); return use.length ? use.reduce((s, d) => s + (b[d] || 0) - (z[d] || 0), 0) / use.length : null; };
  const b1 = daySum(book, 0.01), z1 = daySum(c0, 0.01), best5 = new Set(Object.keys(b1).sort((a, b) => b1[b] - b1[a]).slice(0, 5));
  const out = { book: { trades: book.length, perDay01: r2(all.reduce((s, d) => s + (b1[d] || 0), 0) / all.length), worstDay01: r2(Math.min(0, ...Object.values(b1))) },
    c0: { trades: c0.length, perDay01: r2(all.reduce((s, d) => s + (z1[d] || 0), 0) / all.length) },
    diff: { dev01: r2(diffAvg(sess.dev, 0.01)), conf01: r2(diffAvg(sess.conf, 0.01)), pooled01: r2(diffAvg(all, 0.01)), pooled03: r2(diffAvg(all, 0.03)), dropBest5Days01: r2(diffAvg(all, 0.01, best5)) } };
  out.diff.ci993 = boot(all, pick => pick.reduce((s, d) => s + (b1[d] || 0) - (z1[d] || 0), 0) / pick.length, reps || REPS, SEED);
  const d = out.diff; out.crit = { dev: d.dev01 > 0, conf: d.conf01 > 0, at03: d.pooled03 > 0, ci: d.ci993[0] > 0, drop5: d.dropBest5Days01 > 0 };
  out.verdict = Object.values(out.crit).every(Boolean) ? 'BEATS ORB15' : 'DOES NOT BEAT ORB15';
  return out;
}
/* rowsA: option rows; rB: { model: [R multiples] } from 2016-2023; sess: { dev, conf } day lists */
function analyze(rowsA, rB, sess, reps) {
  const res = {}, avgR = m => rB[m] && rB[m].length ? r2(mean(rB[m])) : null;
  ['orb15'].concat(MODELS).forEach(m => {
    const r = modelResult(rowsA.filter(x => x.model === m), sess, reps); r.layerB = { n: (rB[m] || []).length, avgR: avgR(m) };
    if (m === 'orb15') r.verdict = 'control'; else Object.assign(r, verdictModel(r, r.layerB.avgR));
    res[m] = r;
  });
  const c0 = res.orb15.pooled01, gate = { n: c0.n, avg01: c0.avg, bt27: BT27, ok: c0.avg !== null && Math.abs(c0.avg - BT27.avg01) <= 3 && Math.abs(c0.n - BT27.n) <= 0.1 * BT27.n };
  return { gate, results: res, book: bookVsC0(rowsA, sess, reps) };
}
module.exports = { MODELS, BT27, signals, underExit, optTrade, occOf, analyze, boot, tradeStats, verdictModel };
