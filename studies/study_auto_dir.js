/* bt48 AUTO direction filter (docs/auto-direction-filter-spec.md, FROZEN 2026-12-05). RESEARCH ONLY: pure functions, no network, no env, no files, no orders, no kv.
   Question: do the bt39 stock-history trades do better when the trade side agrees with the day's direction measured at entry? Only WHICH control trades are kept varies; the trades themselves are the saved bt39 rows.
   Direction measures M1 (day move vs prior close), M2 (VWAP side), M3 (opening-range break) read ONLY bars with min < inMin (completed before the entry bar). Units: basis points in the trade direction; net = gross - cost. */
'use strict';
const { rng } = require('./study_auto.js');

const OPEN = 570, OR_END = 600, COST = 1.0, COSTS = [0.3, 1.0, 2.0], DRAWS = 500, BOOT = 2000, MIN_TRADES = 300, MEASURES = ['m1', 'm2', 'm3'];
const sum = a => a.reduce((x, y) => x + y, 0), mean = a => a.length ? sum(a) / a.length : 0, r2 = x => Math.round(x * 100) / 100;
const pctile = (sorted, p) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * sorted.length)))] : NaN;
const sgn = x => x > 0 ? 1 : x < 0 ? -1 : 0;

/* Direction of the day at an entry whose bar opens at minute inMin. dayBars = that session's 1-minute bars in time order ({min,h,l,c,v}); prevClose = prior session's last close or null.
   Only bars with min < inMin are read (the loop stops at the first bar at or after inMin). Returns { m1, m2, m3 } each +1, -1 or 0 (0 = flat, inside the range, or not computable). */
function dirAt(dayBars, prevClose, inMin) {
  let last = null, pv = 0, v = 0, orh = -Infinity, orl = Infinity, orN = 0;
  for (let i = 0; i < dayBars.length; i++) {
    const b = dayBars[i]; if (b.min >= inMin) break;
    last = b; const tp = (b.h + b.l + b.c) / 3; pv += tp * b.v; v += b.v;
    if (b.min >= OPEN && b.min < OR_END) { orN++; if (b.h > orh) orh = b.h; if (b.l < orl) orl = b.l; }
  }
  if (!last) return { m1: 0, m2: 0, m3: 0 };
  const m1 = prevClose > 0 ? sgn(last.c - prevClose) : 0, m2 = v > 0 ? sgn(last.c - pv / v) : 0;
  const m3 = inMin >= OR_END && orN >= 20 ? (last.c > orh ? 1 : last.c < orl ? -1 : 0) : 0;
  return { m1, m2, m3 };
}

/* Attach m1..m3 to every saved trade row. byDay[sym] = { day: { bars: [...], prevClose } } built by buildDayIndex. Rows with no session data keep 0 and are counted in missing. */
function annotate(rows, byDay) {
  let missing = 0;
  const out = rows.map(t => {
    const d = byDay[t.sym] && byDay[t.sym][t.day]; if (!d) { missing++; return Object.assign({}, t, { m1: 0, m2: 0, m3: 0 }); }
    return Object.assign({}, t, dirAt(d.bars, d.prevClose, t.inMin));
  });
  return { rows: out, missing };
}
/* From prep() output: per day the bar slice and the previous prepared session's last close. */
function buildDayIndex(P) {
  const o = {}; P.days.forEach((D, i) => { o[D.day] = { bars: P.bars.slice(D.start, D.end + 1), prevClose: i > 0 ? P.bars[P.days[i - 1].end].c : null }; });
  return o;
}

const net = (t, cost) => t.gross - cost;
function dayVectors(rows, dates, cost) { // per-date net sum and trade count, zero on days with no trade
  const ix = {}; dates.forEach((d, i) => { ix[d] = i; }); const s = new Array(dates.length).fill(0), n = new Array(dates.length).fill(0);
  rows.forEach(t => { const i = ix[t.day]; if (i === undefined) return; s[i] += net(t, cost); n[i]++; });
  return { s, n };
}
function summarize(rows, dates, cost, controlN) {
  const nets = rows.map(t => net(t, cost)), wins = nets.filter(x => x > 0), losses = nets.filter(x => x < 0), vec = dayVectors(rows, dates, cost);
  const side = k => { const x = rows.filter(t => t.side === k).map(t => net(t, cost)); return { n: x.length, mean: r2(mean(x)), winPct: r2(x.length ? 100 * x.filter(y => y > 0).length / x.length : 0) }; };
  return { days: dates.length, trades: rows.length, shareOfControl: controlN ? r2(rows.length / controlN) : null, tradesPerDay: r2(rows.length / (dates.length || 1)), meanPerDay: r2(sum(vec.s) / (dates.length || 1)), meanPerTrade: r2(mean(nets)),
    winPct: r2(rows.length ? 100 * wins.length / rows.length : 0), avgWin: r2(mean(wins)), avgLoss: r2(mean(losses)), stopSharePct: r2(rows.length ? 100 * rows.filter(t => t.reason === 'stop').length / rows.length : 0),
    worstDay: r2(vec.s.length ? Math.min.apply(null, vec.s) : 0), call: side(1), put: side(-1) };
}
/* 95% day-resample bootstrap (fixed seed) of the per-trade mean: resample days, total net / total trades. */
function bootPerTrade(rows, dates, cost, draws, seed) {
  const v = dayVectors(rows, dates, cost), rand = rng(seed), m = [], L = dates.length;
  for (let b = 0; b < draws; b++) { let s = 0, n = 0; for (let k = 0; k < L; k++) { const i = (rand() * L) | 0; s += v.s[i]; n += v.n[i]; } if (n > 0) m.push(s / n); }
  m.sort((a, b) => a - b); return m.length ? [r2(pctile(m, 0.025)), r2(pctile(m, 0.975))] : [NaN, NaN];
}
/* 95% interval of the per-day difference (subset minus control), paired on the same resampled days. */
function bootDiffPerDay(rows, control, dates, cost, draws, seed) {
  const a = dayVectors(rows, dates, cost).s, c = dayVectors(control, dates, cost).s, rand = rng(seed), m = [], L = dates.length;
  for (let b = 0; b < draws; b++) { let s = 0; for (let k = 0; k < L; k++) { const i = (rand() * L) | 0; s += a[i] - c[i]; } m.push(s / L); }
  m.sort((x, y) => x - y); return [r2(pctile(m, 0.025)), r2(pctile(m, 0.975))];
}
/* Random subsets of the control rows with the same count as the Agree subset (partial Fisher-Yates, fixed seeds): the chance-and-size control. */
function randomSubsets(control, size, dates, cost, draws, seed) {
  const rand = rng(seed), idx = control.map((_, i) => i), pt = [], pd = [], L = dates.length || 1, nets = control.map(t => net(t, cost));
  const k = Math.min(size, control.length);
  for (let d = 0; d < draws; d++) { let s = 0; for (let i = 0; i < k; i++) { const j = i + ((rand() * (idx.length - i)) | 0); const tmp = idx[i]; idx[i] = idx[j]; idx[j] = tmp; s += nets[idx[i]]; } pt.push(k ? s / k : 0); pd.push(s / L); }
  pt.sort((a, b) => a - b); pd.sort((a, b) => a - b);
  return { size: k, perTrade: { p025: r2(pctile(pt, 0.025)), p50: r2(pctile(pt, 0.5)), p975: r2(pctile(pt, 0.975)), sorted: pt }, perDay: { p025: r2(pctile(pd, 0.025)), p50: r2(pctile(pd, 0.5)), p975: r2(pctile(pd, 0.975)), sorted: pd } };
}
const rankOf = (sorted, x) => sorted.length ? r2(100 * sorted.filter(y => y <= x).length / sorted.length) : NaN;

/* Pass check for one measure in one period (spec "Pass mark", conditions 1-4). */
function cellPass(cell) {
  const c1 = cell.agree.ci95PerTrade[0] > 0 && cell.agree.meanPerTrade > 0, c2 = cell.agree.meanPerTrade > cell.random.perTrade.p975 && cell.agree.meanPerDay > cell.random.perDay.p975;
  const c3 = cell.agree.trades >= MIN_TRADES, c4 = cell.agree.meanPerTrade >= cell.notAgree.meanPerTrade;
  return { c1, c2, c3, c4, pass: c1 && c2 && c3 && c4 };
}

/* control: { older: { rows, dates }, recent: { rows, dates } } with rows already annotated. Returns the full report. */
function run(control, opts) {
  opts = opts || {}; const draws = opts.draws === undefined ? DRAWS : opts.draws, boot = opts.boot === undefined ? BOOT : opts.boot, out = { cost: COST, costs: COSTS, draws, boot, minTrades: MIN_TRADES, periods: {} };
  Object.keys(control).forEach((pk, pi) => {
    const { rows, dates } = control[pk], res = { control: summarize(rows, dates, COST, rows.length), controlAtCosts: COSTS.map(c => ({ cost: c, meanPerDay: summarize(rows, dates, c).meanPerDay, meanPerTrade: summarize(rows, dates, c).meanPerTrade })), measures: {} };
    MEASURES.forEach((m, mi) => {
      const side = t => (t.side === 1 ? 1 : -1), agree = rows.filter(t => t[m] === side(t)), notAgree = rows.filter(t => t[m] !== side(t));
      const seed = 5000 + 100 * pi + 10 * mi, rs = randomSubsets(rows, agree.length, dates, COST, draws, seed);
      const A = Object.assign(summarize(agree, dates, COST, rows.length), { ci95PerTrade: boot ? bootPerTrade(agree, dates, COST, boot, seed + 1) : [NaN, NaN], ci95DiffPerDay: boot ? bootDiffPerDay(agree, rows, dates, COST, boot, seed + 2) : [NaN, NaN], atCosts: COSTS.map(c => ({ cost: c, meanPerDay: summarize(agree, dates, c).meanPerDay, meanPerTrade: summarize(agree, dates, c).meanPerTrade })) });
      const N = Object.assign(summarize(notAgree, dates, COST, rows.length), { ci95PerTrade: boot ? bootPerTrade(notAgree, dates, COST, boot, seed + 3) : [NaN, NaN] });
      const random = { size: rs.size, perTrade: { p025: rs.perTrade.p025, p50: rs.perTrade.p50, p975: rs.perTrade.p975 }, perDay: { p025: rs.perDay.p025, p50: rs.perDay.p50, p975: rs.perDay.p975 }, agreeRankPerTradePct: rankOf(rs.perTrade.sorted, A.meanPerTrade), agreeRankPerDayPct: rankOf(rs.perDay.sorted, A.meanPerDay) };
      const cell = { agree: A, notAgree: N, random }; cell.check = cellPass(cell); res.measures[m] = cell;
    });
    out.periods[pk] = res;
  });
  out.byMeasure = {}; MEASURES.forEach(m => { const ps = Object.keys(out.periods).map(k => out.periods[k].measures[m].check.pass); out.byMeasure[m] = { passesBothPeriods: ps.length === Object.keys(control).length && ps.every(Boolean) }; });
  out.anyPass = MEASURES.some(m => out.byMeasure[m].passesBothPeriods);
  return out;
}

/* Control check: the saved bt39 headline numbers must be re-derived from the rows (spec "Control checks" 1). tol is in bp. */
const EXPECT = { older: { trades: 4652, perTrade: -1.28, perDay: -2.99, days: 1993 }, recent: { trades: 1707, perTrade: -1.55, perDay: -3.62, days: 729 } };
function controlCheck(control, tol) {
  tol = tol === undefined ? 0.011 : tol; const out = {};
  Object.keys(EXPECT).forEach(k => { const c = control[k]; if (!c) { out[k] = { ok: false, why: 'missing period' }; return; } const s = summarize(c.rows, c.dates, COST), e = EXPECT[k];
    out[k] = { trades: s.trades, days: s.days, meanPerTrade: s.meanPerTrade, meanPerDay: s.meanPerDay, expected: e, ok: s.trades === e.trades && s.days === e.days && Math.abs(s.meanPerTrade - e.perTrade) <= tol && Math.abs(s.meanPerDay - e.perDay) <= tol }; });
  out.ok = Object.keys(EXPECT).every(k => out[k].ok); return out;
}

module.exports = { dirAt, annotate, buildDayIndex, summarize, bootPerTrade, bootDiffPerDay, randomSubsets, rankOf, cellPass, run, controlCheck, MEASURES, MIN_TRADES, COST, COSTS, DRAWS, BOOT, EXPECT };
