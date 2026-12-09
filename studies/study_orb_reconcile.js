/* bt59, ORB15 forward vs historical reconciliation (docs/orb-forward-reconcile-spec.md, FROZEN 2026-12-09; James: "we need to find an orb strategy that works so do whatever the best brains think is the way forward", "yes to all and push now").
   READ-ONLY: reads kv (bt27p rows, rec:* orbk trades, path:*) and Alpaca option bars. Places no order, changes no book. Saved to kv bt59 by the caller.
   Built now: Part A (chance check), Part B2 (stop trigger, live bid vs closed 1-minute prints), Part C (friction). Part B (day-by-day replay with fetched prints) is NOT built yet; the result says so. */
'use strict';
const SEED = 59595, DRAWS = 10000, COST_RT = 2; // $0.01 per leg, 2 legs, per contract (bt27)
const r2 = v => Math.round(v * 100) / 100, r4 = v => Math.round(v * 1e4) / 1e4;
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/* Part A. hist = per-contract net results of the historical live-rule trades; fwd = per-contract forward results. Share of random n-trade draws whose mean is at or below the forward mean. */
function chance(hist, fwd, draws, seed) {
  const n = fwd.length; if (!n || hist.length < n) return null;
  const r = rng(seed), f = mean(fwd), sorted = fwd.slice().sort((a, b) => a - b);
  const variants = { all: f, withoutBest: mean(sorted.slice(0, -1)), withoutWorst: mean(sorted.slice(1)) }, hits = { all: 0, withoutBest: 0, withoutWorst: 0 };
  for (let i = 0; i < draws; i++) { let s = 0; for (let j = 0; j < n; j++) s += hist[Math.floor(r() * hist.length)]; const m = s / n; for (const k in variants) if (m <= variants[k] + 1e-9) hits[k]++; }
  const out = { n, draws, histN: hist.length, histMean: r2(mean(hist)), forwardMean: r2(f) }; for (const k in variants) out[k] = { forwardMean: r2(variants[k]), shareAtOrBelow: r4(hits[k] / draws) }; return out;
}
/* Part B2. path pts are [secondsSinceEntry, bid, ask]; bars are closed-1-minute option trade prints { t, o, c } (t in ms). Stop = -50% of the price paid. */
function stopOnBid(pts, entryAsk, frac) { const lvl = entryAsk * (1 - frac); const p = (pts || []).find(x => x[1] <= lvl); return p ? p[0] : null; }
function stopOnPrints(bars, entryMs, frac) { // entry price = open of the entry-minute bar; a bar counts as closed at t + 60 s (bt27)
  const k = (bars || []).findIndex(b => b.t <= entryMs && entryMs < b.t + 60000); if (k < 0) return null;
  const lvl = bars[k].o * (1 - frac), b = bars.slice(k).find(x => x.c <= lvl); return b ? Math.round((b.t + 60000 - entryMs) / 1000) : null;
}
/* Part C. friction from fields the live book logs (12-09 on). */
function friction(trades) {
  const rows = trades.filter(t => t.signalAsk != null && t.entryAsk != null), withMid = rows.filter(t => t.mktPnl != null);
  return { n: rows.length, slipIn: rows.length ? r2(mean(rows.map(t => (t.entryAsk - t.signalAsk) * 100 * (t.qty || 1)))) : null,
    fillMs: rows.length ? Math.round(mean(rows.map(t => +t.fillInMs || 0))) : null, spreadIn: rows.length ? r4(mean(rows.map(t => +t.spreadIn || 0))) : null,
    realMinusMid: withMid.length ? r2(mean(withMid.map(t => t.pnl - t.mktPnl))) : null };
}
const TRAIN_END = '2026-01-01';
async function run(ap, kset, o) {
  const { kget, kscan } = o, out = { spec: 'docs/orb-forward-reconcile-spec.md', ran: new Date().toISOString(), partB: 'NOT RUN: day-by-day replay needs fetched option prints; built later', errs: [] };
  const b27 = await kget('bt27p'), hist = ((b27 && b27.rows) || []).map(r => ({ day: r[1], net: r[6] - COST_RT })).filter(x => Number.isFinite(x.net));
  const days = (await kscan('rec:', 200)).sort((a, b) => a.key < b.key ? -1 : 1), fwd = [];
  days.forEach(x => (((x.value || {}).orbk || {}).trades || []).forEach(t => fwd.push(Object.assign({ day: (x.value && x.value.day) || String(x.key).slice(4) }, t))));
  const per = fwd.map(t => t.pnl / (t.qty || 1)).filter(Number.isFinite);
  out.forward = { trades: fwd.length, days: new Set(fwd.map(t => t.day)).size, perContractTotal: r2(per.reduce((a, b) => a + b, 0)), perContractMean: r2(mean(per)), premiumStopShare: r4(fwd.filter(t => /premium/.test(t.reason || '')).length / (fwd.length || 1)) };
  out.partA = { all: chance(hist.map(h => h.net), per, DRAWS, SEED), trainOnly: chance(hist.filter(h => h.day < TRAIN_END).map(h => h.net), per, DRAWS, SEED) };
  out.partC = friction(fwd); out.partB2 = [];
  for (const t of fwd) {
    const entryMs = Date.parse(t.entryT), pathDay = (await kget('path:' + t.day)) || {}, path = pathDay[t.sym + '|' + entryMs]; if (!path || !t.inst) continue;
    let bars = []; try { const d = await ap('/v1beta1/options/bars', { symbols: t.inst, timeframe: '1Min', start: new Date(entryMs - 60000).toISOString(), end: new Date(Date.parse(t.exitT || entryMs + 3 * 3600000) + 300000).toISOString(), limit: 1000 }); bars = ((d.bars || {})[t.inst] || []).map(b => ({ t: Date.parse(b.t), o: b.o, c: b.c })); } catch (e) { out.errs.push(t.day + ' ' + t.sym + ' ' + String(e && e.message || e).slice(0, 80)); }
    const sb = stopOnBid(path.pts, t.entryAsk, 0.5), sp = stopOnPrints(bars, entryMs, 0.5), real = t.exitT ? Math.round((Date.parse(t.exitT) - entryMs) / 1000) : null;
    out.partB2.push({ day: t.day, sym: t.sym, qty: t.qty, reason: t.reason, realExitSec: real, bidStopSec: sb, printStopSec: sp, printBars: bars.length, pnl: t.pnl });
  }
  const b2 = out.partB2; out.b2Summary = { trades: b2.length, bidStopFires: b2.filter(x => x.bidStopSec !== null).length, printStopFires: b2.filter(x => x.printStopSec !== null).length, printLater: b2.filter(x => x.bidStopSec !== null && (x.printStopSec === null || x.printStopSec > x.bidStopSec)).length, note: 'path points are 60 s apart, so bid-stop times are rounded up to the next point; descriptive only' };
  return out;
}
module.exports = run; Object.assign(module.exports, { chance, stopOnBid, stopOnPrints, friction, rng, SEED, DRAWS, COST_RT });
