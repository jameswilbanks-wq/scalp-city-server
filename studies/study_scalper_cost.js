/* bt49 SPY scalper cost-structure study. Spec: docs/scalper-cost-study-spec.md (frozen 2026-12-05 before any data was read).
   RESEARCH ONLY: pure functions over recorded quote rows. No network, no orders, no server. Units: cents per share = dollars per contract.
   Execution copied from spy_scalper.py: entry ask+1 at the first quote >= 1 s after the entry minute, gate spread <= 2 and sizes >= 1;
   target/stop on bid - entry price; exit at the next quote >= 1 s later at bid - 1; fees 2 x 0.65. */
'use strict';
const SLIP = 1, FEE = 0.65, MAX_SPREAD = 2, QUOTE_AGE_MS = 15000;
const VARIANTS = [{ id: 'V0', T: 12, S: 8, H: 4 }, { id: 'V1', T: 25, S: 15, H: 10 }, { id: 'V2', T: 40, S: 20, H: 15 }, { id: 'V3', T: 25, S: 25, H: 10 }];
const wholeCents = x => { const c = Math.round(x * 100); return Math.abs(x * 100 - c) < 1e-6 ? c : null; };

// csv text (header-less recorder file or one with a header) -> { rows sorted by time, drops, offset }
function parseQuotes(text) {
  const rows = [], drops = {}; let offset = null; const drop = k => { drops[k] = (drops[k] || 0) + 1; };
  String(text).split(/\r?\n/).forEach(line => {
    if (!line || line.startsWith('ts,')) return; const f = line.split(',');
    if (f[1] !== 'quote') return;
    const t = Date.parse(f[0]); if (!Number.isFinite(t)) return drop('bad_time');
    const bid = wholeCents(+f[7]), ask = wholeCents(+f[8]), bs = +f[9], as = +f[10], c = f[6];
    if (bid === null || ask === null) return drop('not_whole_cent'); if (ask <= 0 || bid < 0 || ask < bid) return drop('crossed_or_zero'); if (!(bs >= 0) || !(as >= 0)) return drop('bad_size');
    if (offset === null) { const m = /([+-]\d\d:\d\d)$/.exec(f[0]); if (m) offset = m[1]; }
    rows.push({ t, c, bid, ask, bs, as });
  });
  rows.sort((a, b) => a.t - b.t); return { rows, drops, offset };
}
const occ = c => { const m = /^[A-Z]+(\d{6})([CP])(\d{8})$/.exec(c); return m ? { side: m[2], strike: +m[3] / 1000 } : null; };
function byContract(rows) { const m = {}; rows.forEach(r => (m[r.c] || (m[r.c] = [])).push(r)); return m; }
function lastAt(arr, t) { let lo = 0, hi = arr.length - 1, k = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (arr[mid].t <= t) { k = mid; lo = mid + 1; } else hi = mid - 1; } return k < 0 ? null : arr[k]; }
function firstIdxAtOrAfter(arr, t) { let lo = 0, hi = arr.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid].t < t) lo = mid + 1; else hi = mid; } return lo; }

// ATM pair at time t: the strike whose call and put mids (each at most 15 s old) are closest; tie goes to the lower strike
function atmAt(bc, t) {
  const strikes = {}; Object.keys(bc).forEach(c => { const o = occ(c); if (o) (strikes[o.strike] || (strikes[o.strike] = {}))[o.side] = c; });
  let best = null;
  Object.keys(strikes).map(Number).sort((a, b) => a - b).forEach(k => {
    const p = strikes[k]; if (!p.C || !p.P) return; const qc = lastAt(bc[p.C], t), qp = lastAt(bc[p.P], t);
    if (!qc || !qp || t - qc.t > QUOTE_AGE_MS || t - qp.t > QUOTE_AGE_MS) return;
    const d = Math.abs((qc.bid + qc.ask) / 2 - (qp.bid + qp.ask) / 2); if (!best || d < best.d - 1e-9) best = { d, strike: k, C: p.C, P: p.P };
  });
  return best;
}

// one hypothetical trade on one contract's quote rows, entered at the first quote >= 1 s after tEntry. Returns { status, ... }
function simulate(arr, tEntry, v) {
  let i = firstIdxAtOrAfter(arr, tEntry + 1000); if (i >= arr.length) return { status: 'no_entry_quote' };
  const q = arr[i], spread = q.ask - q.bid;
  if (!(q.bid > 0 && spread <= MAX_SPREAD && Math.min(q.bs, q.as) >= 1)) return { status: 'gate', spread };
  const price = q.ask + SLIP, tIn = q.t; let order = null;
  for (let j = i + 1; j < arr.length; j++) {
    const r = arr[j];
    if (r.t - tIn > v.H * 60000 && !order) order = { t: tIn + v.H * 60000, why: 'time' };
    if (order && r.t >= order.t + 1000 && r.bid > 0 && r.bs >= 1) { const exit = Math.max(0, r.bid - SLIP); return { status: 'done', why: order.why, spread, price, exit, net: Math.round((exit - price - 2 * FEE) * 100) / 100 }; }
    else if (!order && r.bs >= 1) { const move = r.bid - price; if (move >= v.T || move <= -v.S) order = { t: r.t, why: move >= v.T ? 'target' : 'stop' }; }
  }
  return { status: 'unresolved', spread };
}

const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null, r2 = x => x === null ? null : Math.round(x * 100) / 100;
const median = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (a, p) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

// one session: every whole minute 09:45..11:29 ET, ATM call and put, each variant
function runSession(day, text) {
  const { rows, drops, offset } = parseQuotes(text), bc = byContract(rows), out = { day, quotes: rows.length, drops, variants: {}, spreads: [] };
  if (!rows.length || !offset) return Object.assign(out, { error: 'no quote rows' });
  VARIANTS.forEach(v => { out.variants[v.id] = { C: [], P: [] }; });
  for (let m = 585; m <= 689; m++) {
    const tEntry = Date.parse(day + 'T' + String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') + ':00' + offset), atm = atmAt(bc, tEntry);
    if (!atm) continue;
    ['C', 'P'].forEach(side => VARIANTS.forEach(v => { const x = simulate(bc[atm[side]], tEntry, v); x.m = m; out.variants[v.id][side].push(x); if (v.id === 'V0' && x.spread !== undefined) out.spreads.push({ m, spread: x.spread }); }));
  }
  return out;
}

// summarise a list of simulate() results for one variant
function summarise(list, v) {
  const done = list.filter(x => x.status === 'done'), nets = done.map(x => x.net), wins = nets.filter(x => x > 0), losses = nets.filter(x => x < 0), cls = k => done.filter(x => x.why === k);
  const sp = list.filter(x => x.spread !== undefined).map(x => x.spread), medSp = median(sp), cost = medSp === null ? null : medSp + 2 * SLIP + 2 * FEE;
  const avgWin = mean(wins), avgLoss = mean(losses);
  return { tried: list.length, gated: list.filter(x => x.status !== 'gate' && x.status !== 'no_entry_quote').length, resolved: done.length, unresolved: list.filter(x => x.status === 'unresolved').length,
    share: { target: done.length ? cls('target').length / done.length : null, stop: done.length ? cls('stop').length / done.length : null, time: done.length ? cls('time').length / done.length : null },
    meanNet: r2(mean(nets)), meanNetBy: { target: r2(mean(cls('target').map(x => x.net))), stop: r2(mean(cls('stop').map(x => x.net))), time: r2(mean(cls('time').map(x => x.net))) },
    medianSpread: medSp, roundTripCostC: r2(cost), costShareOfTarget: cost === null ? null : r2(cost / v.T),
    breakEvenWinRate: avgWin !== null && avgLoss !== null ? r2(-avgLoss / (avgWin - avgLoss)) : null };
}

// all sessions: per-day summaries, pooled summaries, spread distribution by half hour, the $30-a-day line
function study(sessions, opts) {
  opts = opts || {}; const tradesPerDay = opts.tradesPerDay || 1.36, res = { sessions: sessions.length, variants: {}, perDay: [], spreadByHalfHour: {}, note: 'zero-skill baseline: independent hypothetical entries, not a portfolio; indicative quotes polled about once a second' };
  VARIANTS.forEach(v => {
    const pool = { C: [], P: [] }; sessions.forEach(s => ['C', 'P'].forEach(side => { pool[side] = pool[side].concat((s.variants[v.id] || { C: [], P: [] })[side]); }));
    const call = summarise(pool.C, v), put = summarise(pool.P, v), both = summarise(pool.C.concat(pool.P), v);
    const dayMeans = sessions.map(s => { const x = summarise(((s.variants[v.id] || {}).C || []).concat(((s.variants[v.id] || {}).P) || []), v); return x.meanNet; }).filter(x => x !== null);
    let need = 'not computed (fewer than 20 sessions)';
    if (sessions.length >= 20) need = both.meanNet !== null && both.meanNet > 0 ? Math.ceil(30 / (both.meanNet * tradesPerDay)) + ' contracts for $30 a day at ' + tradesPerDay + ' trades a day' : 'zero-skill mean is not positive: no contract count reaches $30 a day';
    res.variants[v.id] = { rule: v, call, put, both, meanOfDayMeans: r2(mean(dayMeans)), contractsFor30: need };
  });
  const buckets = {}; sessions.forEach(s => s.spreads.forEach(x => { const k = Math.floor(x.m / 30) * 30, key = String(Math.floor(k / 60)).padStart(2, '0') + ':' + String(k % 60).padStart(2, '0'); (buckets[key] || (buckets[key] = [])).push(x.spread); }));
  Object.keys(buckets).sort().forEach(k => { const a = buckets[k]; res.spreadByHalfHour[k] = { n: a.length, median: median(a), p90: pct(a, 0.9), shareLE2: r2(a.filter(x => x <= 2).length / a.length) }; });
  res.perDay = sessions.map(s => ({ day: s.day, quotes: s.quotes, drops: s.drops, V0: summarise((s.variants.V0 || { C: [] }).C.concat((s.variants.V0 || { P: [] }).P), VARIANTS[0]).meanNet }));
  return res;
}
module.exports = { VARIANTS, parseQuotes, atmAt, simulate, runSession, summarise, study, SLIP, FEE };
