/* bt51 (read-only; spec FROZEN 2026-12-06 before any data: docs/bb-squeeze-study-spec.md; James 2026-12-06: "this is a bollinger band strategy. can you review and build", then "approved, build it").
   After a Bollinger squeeze on SPY 5-minute bars, does entering in the direction of a close outside the bands beat entering at an ordinary bar in the same window, with the same stop, target and time exit?
   RESEARCH ONLY: reads Alpaca SPY 1-minute bars (feed iex), writes nothing itself (the caller stores the result in kv bt51 once). Changes no book, order, rule, limit or sizing. Pure functions are exported for test/bb_squeeze.test.js. */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const BB_N = 20, BB_K = 2, HIST = 100, FIRST = 25, LAST = 60, EOD = 76, TRAIN_END = '2026-01-01', COST = 0.02, MIN_N = 100, SEED = 51515, BOOT = 2000;
const FROZEN = { pct: 20, run: 6, stopPct: 0.20, mult: 2, time: 12 };
const GRID = { pct: [10, 20, 30], run: [4, 6, 8], stopPct: [0.15, 0.20, 0.30], mult: [1.5, 2, 3], time: [6, 12, 24] };
const r2 = x => x === null || x === undefined || !isFinite(x) ? null : Math.round(x * 100) / 100, r4 = x => x === null || x === undefined || !isFinite(x) ? null : Math.round(x * 10000) / 10000;
const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
const valid = b => !!b && [b.o, b.h, b.l, b.c, b.v].every(Number.isFinite) && b.l > 0 && b.v > 0 && b.l <= b.c && b.c <= b.h && b.l <= b.o && b.o <= b.h;

// 1-minute bars of one session ({ t, m (END minute ET), o, h, l, c, v }) -> array of 78 five-minute slots (null = missing). Slot k covers start minutes 570+5k .. 570+5k+4.
function agg5(bars) {
  const slots = Array.from({ length: 78 }, () => []);
  bars.filter(valid).forEach(b => { const k = Math.floor((b.m - 1 - 570) / 5); if (k >= 0 && k < 78) slots[k].push(b); });
  return slots.map(L => { if (!L.length) return null; L.sort((a, b) => a.t - b.t); return { o: L[0].o, h: Math.max.apply(null, L.map(x => x.h)), l: Math.min.apply(null, L.map(x => x.l)), c: L[L.length - 1].c, v: L.reduce((s, x) => s + x.v, 0) }; });
}

// Bands of the last BB_N closes including slot k, all present in the same session. Returns { mean, sd, up, lo, bw } or null.
function bands(b5, k) {
  if (k < BB_N - 1) return null; let s = 0;
  for (let j = k - BB_N + 1; j <= k; j++) { if (!b5[j]) return null; s += b5[j].c; }
  const m = s / BB_N; let q = 0; for (let j = k - BB_N + 1; j <= k; j++) q += (b5[j].c - m) * (b5[j].c - m);
  const sd = Math.sqrt(q / BB_N); return { mean: m, sd, up: m + BB_K * sd, lo: m - BB_K * sd, bw: (2 * BB_K * sd) / m };
}

// Percentile thresholds: the 10th, 20th and 30th smallest of the previous HIST valid bandwidths (carried across sessions in time order; the current bar is not in its own reference).
// days = [{ day, bars }] ascending. Returns [{ day, b5, bd: [bands|null per slot], thr: { 10: [], 20: [], 30: [] } }].
function prepare(days) {
  const hist = [], out = [];
  days.forEach(d => {
    const b5 = agg5(d.bars), bd = [], thr = { 10: [], 20: [], 30: [] };
    for (let k = 0; k < 78; k++) {
      const x = bands(b5, k); bd.push(x);
      if (hist.length >= HIST) { const s = hist.slice(-HIST).sort((a, b) => a - b); [10, 20, 30].forEach(p => { thr[p].push(s[p - 1]); }); } else [10, 20, 30].forEach(p => { thr[p].push(null); });
      if (x) hist.push(x.bw);
    }
    out.push({ day: d.day, b5, bd, thr });
  });
  return out;
}

const sq = (D, k, p) => !!D.bd[k] && D.thr[p][k] !== null && D.bd[k].bw <= D.thr[p][k];
const runLen = (D, k, p) => { let n = 0; for (let j = k - 1; j >= 0 && sq(D, j, p); j--) n++; return n; };

// Signals of one prepared day: close outside the bands after P.run squeeze bars. Window = slots FIRST..LAST.
function findSignals(D, P) {
  const out = [];
  for (let t = FIRST; t <= LAST; t++) {
    const b = D.b5[t], x = D.bd[t]; if (!b || !x) continue;
    let ok = true; for (let j = t - P.run; j < t; j++) if (!sq(D, j, P.pct)) { ok = false; break; }
    if (!ok) continue;
    if (b.c > x.up) out.push({ t, side: 1, run: runLen(D, t, P.pct) }); else if (b.c < x.lo) out.push({ t, side: -1, run: runLen(D, t, P.pct) });
  }
  return out;
}

// Trade from the open of slot t+1. Returns null if the entry bar or any bar needed up to the exit is missing; otherwise { e, sd, R, why, hold, exitK }.
function simulate(b5, t, side, P) {
  const eb = b5[t + 1]; if (!eb || t + 1 > EOD) return null;
  const e = eb.o, sd = Math.round(P.stopPct / 100 * e * 100) / 100; if (!(sd > 0)) return null;
  const stop = e - side * sd, target = e + side * P.mult * sd, last = Math.min(t + P.time, EOD);
  for (let j = t + 1; j <= last; j++) {
    const b = b5[j]; if (!b) return null;
    if (side === 1 ? b.l <= stop : b.h >= stop) return { e, sd, R: -1, why: 'stop', hold: j - t, exitK: j };
    if (side === 1 ? b.h >= target : b.l <= target) return { e, sd, R: P.mult, why: 'target', hold: j - t, exitK: j };
    if (j === last) return { e, sd, R: (b.c - e) * side / sd, why: last === t + P.time ? 'time' : 'eod', hold: j - t, exitK: j };
  }
  return null;
}

// One day: signal trades with the one-position rule, and the all-bars control.
function processDay(D, P) {
  const trades = []; let excluded = 0, ignored = 0, busy = -1;
  findSignals(D, P).forEach(s => {
    if (s.t < busy) { ignored++; return; }
    const r = simulate(D.b5, s.t, s.side, P); if (!r) { excluded++; return; }
    busy = r.exitK; trades.push({ t: s.t, side: s.side, run: s.run, hr: Math.floor((570 + 5 * s.t) / 60), R: r.R, sd: r.sd, why: r.why, hold: r.hold });
  });
  const ctrl = [];
  for (let t = FIRST; t <= LAST; t++) { if (!D.b5[t] || !D.b5[t + 1]) continue; [1, -1].forEach(side => { const r = simulate(D.b5, t, side, P); if (r) ctrl.push({ side, R: r.R, sd: r.sd }); }); }
  return { day: D.day, trades, excluded, ignored, ctrl };
}
const net = x => x.R - COST / x.sd, dollars = x => (x.R * x.sd - COST) * 100;

function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
// dayAgg: [{ sS, nS, sC, nC }] sums of net R and counts of signal and control trades per day. Day-clustered percentile bootstrap of mean(signal) - mean(control).
function bootDiff(dayAgg, B, seed) {
  const n = dayAgg.length; if (!n) return null; const rnd = mulberry32(seed), out = [];
  for (let b = 0; b < B; b++) { let sS = 0, nS = 0, sC = 0, nC = 0; for (let i = 0; i < n; i++) { const d = dayAgg[Math.floor(rnd() * n)]; sS += d.sS; nS += d.nS; sC += d.sC; nC += d.nC; } if (nS && nC) out.push(sS / nS - sC / nC); }
  if (!out.length) return null; out.sort((a, c) => a - c);
  return { lo: r4(out[Math.floor(0.025 * out.length)]), hi: r4(out[Math.min(out.length - 1, Math.floor(0.975 * out.length))]), resamples: out.length };
}

const sumBy = (L, f) => L.reduce((s, x) => s + f(x), 0);
function lite(rows) {
  const T = rows.reduce((a, r) => a.concat(r.trades), []), C = rows.reduce((a, r) => a.concat(r.ctrl), []);
  const mS = mean(T.map(net)), mC = mean(C.map(net));
  return { days: rows.length, n: T.length, nControl: C.length, meanGrossR: r4(mean(T.map(x => x.R))), meanNetR: r4(mS), controlMeanNetR: r4(mC), diff: mS === null || mC === null ? null : r4(mS - mC), netPerDayPer100Shares: rows.length ? r2(sumBy(T, dollars) / rows.length) : null };
}
function sideStat(L) { return { n: L.length, meanGrossR: r4(mean(L.map(x => x.R))), meanNetR: r4(mean(L.map(net))), winShare: L.length ? r4(L.filter(x => x.R > 0).length / L.length) : null }; }
function analyzePeriod(rows) {
  const T = rows.reduce((a, r) => a.concat(r.trades), []), C = rows.reduce((a, r) => a.concat(r.ctrl), []), L = lite(rows), why = {}, hrs = {};
  T.forEach(x => { why[x.why] = (why[x.why] || 0) + 1; hrs[x.hr] = hrs[x.hr] || []; hrs[x.hr].push(x); });
  const byHour = {}; Object.keys(hrs).forEach(h => { byHour[h] = sideStat(hrs[h]); });
  const dayAgg = rows.map(r => ({ sS: sumBy(r.trades, net), nS: r.trades.length, sC: sumBy(r.ctrl, net), nC: r.ctrl.length })).filter(d => d.nS + d.nC > 0);
  return Object.assign(L, { excludedForMissingBars: sumBy(rows, r => r.excluded), ignoredWhileInTrade: sumBy(rows, r => r.ignored), tradesPerDay: rows.length ? r4(T.length / rows.length) : null, avgHoldBars: r2(mean(T.map(x => x.hold))), meanSqueezeRun: r2(mean(T.map(x => x.run))),
    bySide: { long: sideStat(T.filter(x => x.side === 1)), short: sideStat(T.filter(x => x.side === -1)) }, exitMix: why, byHour, control: { long: sideStat(C.filter(x => x.side === 1)), short: sideStat(C.filter(x => x.side === -1)) },
    meanGrossCentsPerShare: r2(mean(T.map(x => x.R * x.sd * 100))), breakEvenCostCentsPerShare: r2(mean(T.map(x => x.R * x.sd * 100))), ci: bootDiff(dayAgg, BOOT, SEED) });
}

// Frozen verdict order (see the spec, Implementation details).
function verdict(res) {
  const dv = res.dev, ho = res.holdout;
  if (dv.n < MIN_N) return { verdict: 'INCONCLUSIVE', why: 'dev has fewer than ' + MIN_N + ' signal trades' };
  const c1 = !!(dv.ci && dv.ci.lo > 0), c3d = dv.netPerDayPer100Shares !== null && dv.netPerDayPer100Shares > 0;
  if (!c1 || !c3d) return { verdict: 'NOT SUPPORTED', why: (!c1 ? 'item 1 failed: dev 95% CI of (signal - control) is not above 0' : 'item 3 failed in dev: mean net per day is not above 0'), items: { c1, c3d } };
  if (ho.n < MIN_N) return { verdict: 'INCONCLUSIVE', why: 'dev items 1 and 3 passed but holdout has fewer than ' + MIN_N + ' signal trades', items: { c1, c3d } };
  const c2 = ho.diff !== null && ho.diff > 0 && ho.diff >= dv.diff / 2, c3h = ho.netPerDayPer100Shares !== null && ho.netPerDayPer100Shares > 0;
  return c1 && c2 && c3d && c3h ? { verdict: 'SUPPORTED', why: 'items 1, 2 and 3 all hold', items: { c1, c2, c3d, c3h } } : { verdict: 'NOT SUPPORTED', why: 'item ' + (!c2 ? '2' : '3 (holdout)') + ' failed', items: { c1, c2, c3d, c3h } };
}

const periods = (rows) => ({ dev: rows.filter(r => r.day < TRAIN_END), holdout: rows.filter(r => r.day >= TRAIN_END) });
function gridCells() { const cells = [{ label: 'frozen', P: FROZEN }]; Object.keys(GRID).forEach(f => GRID[f].forEach(v => { if (v !== FROZEN[f]) cells.push({ label: f + '=' + v, P: Object.assign({}, FROZEN, { [f]: v }) }); })); return cells; }

// days = [{ day, bars }] ascending (bars: { t, m, o, h, l, c, v }, m = bar END minute ET). Returns the full result object.
function analyzeAll(days) {
  const prep = prepare(days), run = P => periods(prep.map(D => processDay(D, P))), fr = run(FROZEN);
  const res = { sessions: days.length, dev: analyzePeriod(fr.dev), holdout: analyzePeriod(fr.holdout), grid: {}, assumptions: { costPerShareDollars: COST, bandN: BB_N, bandK: BB_K, histBars: HIST, firstSlot: FIRST, lastSlot: LAST, eodSlot: EOD, minN: MIN_N, seed: SEED, boot: BOOT, frozen: FROZEN, feed: 'iex' } };
  gridCells().forEach(c => { const g = c.label === 'frozen' ? fr : run(c.P); res.grid[c.label] = { dev: lite(g.dev), holdout: lite(g.holdout) }; });
  res.verdict = verdict(res); return res;
}

const sha = f => { try { return crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, '..', f))).digest('hex'); } catch (e) { return null; } };
module.exports = async function studyBbSqueeze(ap, rh, Engine, kset, opts) {
  opts = opts || {}; const sleep = ms => new Promise(r => setTimeout(r, ms)), gap = opts.gap === undefined ? 600 : opts.gap;
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const et = ms => { const p = {}; fmt.formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; }); return { day: p.year + '-' + p.month + '-' + p.day, min: (+p.hour % 24) * 60 + +p.minute }; };
  const out = { started: new Date().toISOString(), spec: 'docs/bb-squeeze-study-spec.md', specSha256: sha('docs/bb-squeeze-study-spec.md'), codeSha256: sha('studies/study_bb_squeeze.js') }, bars = {}; let tok, pages = 0;
  do { const d = await ap('/v2/stocks/SPY/bars', { timeframe: '1Min', start: (opts.from || '2024-03-01') + 'T00:00:00Z', end: opts.to || '2026-12-02T00:00:00Z', feed: 'iex', limit: 10000, adjustment: 'split', page_token: tok });
    (d.bars || []).forEach(b => { const t = Date.parse(b.t), e = et(t); if (e.min < 570 || e.min >= 960) return; (bars[e.day] = bars[e.day] || []).push({ t, m: e.min + 1, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }); }); tok = d.next_page_token; pages++; await sleep(gap); } while (tok);
  const names = Object.keys(bars).sort().filter(d => d <= (opts.lastDay || '2026-12-01')); out.pages = pages;
  Object.assign(out, analyzeAll(names.map(day => ({ day, bars: bars[day].sort((a, b) => a.t - b.t) })))); out.finished = new Date().toISOString(); return out;
};
Object.assign(module.exports, { agg5, bands, prepare, findSignals, simulate, processDay, bootDiff, mulberry32, lite, analyzePeriod, verdict, analyzeAll, gridCells, CONST: { BB_N, BB_K, HIST, FIRST, LAST, EOD, TRAIN_END, COST, MIN_N, SEED, BOOT, FROZEN, GRID } });
