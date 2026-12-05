/* bt50 (read-only; spec FROZEN 2026-12-05 before any data: docs/spy-value-area-study-spec.md; James 2026-12-05: "yes, run the study on idea 1").
   Do SPY scalper signals that fire OUT of balance WITH their direction (outside the PRIOR session's 70% value area) move more in their favour over the frozen 4-minute hold than signals inside it?
   Signals come from study_spy_signal_count.js (bt45); the value area comes from src/levels_ext.js volProfile on the PREVIOUS session only. Outcome = gross signed SPY move in cents from the open of the bar starting at the signal's end minute to the close of the bar ending 4 minutes later.
   RESEARCH ONLY: reads Alpaca SPY bars, writes nothing itself (the caller stores the result in kv bt50 once). Changes no book, order, rule, limit or sizing. Pure functions are exported for test/spy_value_area.test.js. */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const SC = require('./study_spy_signal_count.js'), LE = require('../src/levels_ext.js');
const HOLD = 4, COOL = 3, CAPN = 6, TRAIN_END = '2026-01-01', COST = 5.3, DELTA = 0.5, BE = COST / DELTA, MIN_N = 100, SEED = 50505, BOOT = 2000, CTRL = [585, 690], CLASSES = ['OUT_WITH', 'OUT_AGAINST', 'INSIDE'];
const r2 = x => x === null || x === undefined || !isFinite(x) ? null : Math.round(x * 100) / 100, r4 = x => x === null || x === undefined || !isFinite(x) ? null : Math.round(x * 10000) / 10000;
const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
const sd = a => { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) * (v - m), 0) / (a.length - 1)); };
const valid = b => !!b && [b.o, b.h, b.l, b.c, b.v].every(Number.isFinite) && b.l > 0 && b.v > 0 && b.l <= b.c && b.c <= b.h;

// side 'C' | 'P'; c = close of the signal bar; p = { vah, val } of the PRIOR session. Both boundaries count as INSIDE.
function classify(side, c, p) { if (c >= p.val && c <= p.vah) return 'INSIDE'; const up = c > p.vah; return (side === 'C') === up ? 'OUT_WITH' : 'OUT_AGAINST'; }

// by: Map end-minute -> bar. Entry = open of the bar that STARTS at m (it ends m+1). Exit at h minutes = close of the bar ending m+h. Returns signed cents [h1..h4] or null if any of the four bars is missing or invalid (the halt rule).
function outcome(by, m, side) {
  const e = by.get(m + 1); if (!valid(e)) return null; const sg = side === 'C' ? 1 : -1, mv = [];
  for (let h = 1; h <= HOLD; h++) { const b = by.get(m + h); if (!valid(b)) return null; mv.push(r4((b.c - e.o) * 100 * sg) || 0); }
  return mv;
}

// Prior-session profile for every day: days = [{ day, bars }] sorted ascending, bars with t (ms), h, l, c, v. Day i uses day i-1 ONLY. Returns Map day -> { poc, vah, val } or { skip }.
function profilesFor(days) {
  const out = new Map();
  days.forEach((d, i) => { if (i === 0) { out.set(d.day, { skip: 'no prior session' }); return; } const p = LE.volProfile(days[i - 1].bars, days[i - 1].day, 960); out.set(d.day, p ? { poc: p.poc, vah: p.vah, val: p.val } : { skip: 'prior profile unavailable' }); });
  return out;
}

// One day: signals (frozen bt45 rule) classified and measured, plus the all-minutes control. prof = { vah, val }.
function processDay(d, prof) {
  const by = new Map(d.bars.map(b => [b.m, b])), r = SC.signalsForDay(d.bars), sigs = [], control = {}; let excluded = 0;
  r.signals.forEach(s => { const mv = outcome(by, s.m, s.side); if (!mv) { excluded++; return; } sigs.push({ m: s.m, side: s.side, cls: classify(s.side, s.close, prof), hr: Math.floor(s.m / 60), mv }); });
  for (let m = CTRL[0]; m < CTRL[1]; m++) { if (r.gap !== null && m >= r.gap) break; const b = by.get(m); if (!valid(b)) continue;
    ['C', 'P'].forEach(side => { const mv = outcome(by, m, side); if (!mv) return; const k = classify(side, b.c, prof) + '|' + side, c = control[k] = control[k] || { n: 0, s4: 0 }; c.n++; c.s4 += mv[HOLD - 1]; }); }
  return { day: d.day, gap: r.gap, signals: sigs, excluded, control };
}

// bt45's sequence rule, but returning the signals taken: a trade occupies HOLD minutes then COOL minutes; at most cap trades a day.
function sequenceSel(sigs, cap) { let busy = -1; const out = []; sigs.forEach(s => { if (out.length < cap && s.m >= busy) { out.push(s); busy = s.m + HOLD + COOL; } }); return out; }

function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
// dayAgg: [{ sw, nw, si, ni }] per day (sums and counts of the 4-minute move for OUT_WITH and INSIDE). Day-clustered percentile bootstrap of mean(OUT_WITH) - mean(INSIDE).
function bootDiff(dayAgg, B, seed) {
  const n = dayAgg.length; if (!n) return null; const rnd = mulberry32(seed), out = [];
  for (let b = 0; b < B; b++) { let sw = 0, nw = 0, si = 0, ni = 0; for (let i = 0; i < n; i++) { const d = dayAgg[Math.floor(rnd() * n)]; sw += d.sw; nw += d.nw; si += d.si; ni += d.ni; } if (nw && ni) out.push(sw / nw - si / ni); }
  if (!out.length) return null; out.sort((a, c) => a - c);
  return { lo: r2(out[Math.floor(0.025 * out.length)]), hi: r2(out[Math.min(out.length - 1, Math.floor(0.975 * out.length))]), resamples: out.length };
}

function stat(list) {
  const m4 = list.map(s => s.mv[HOLD - 1]), m = mean(m4), s = sd(m4);
  return { n: list.length, mean4: r2(m), sd4: r2(s), se4: s === null ? null : r2(s / Math.sqrt(list.length)), posShare: list.length ? r2(m4.filter(x => x > 0).length / list.length) : null, aboveBreakEven: list.length ? r2(m4.filter(x => x > BE).length / list.length) : null,
    netPerContract: m === null ? null : r2(DELTA * m - COST), mean1: r2(mean(list.map(x => x.mv[0]))), mean2: r2(mean(list.map(x => x.mv[1]))), mean3: r2(mean(list.map(x => x.mv[2]))) };
}
function book(rows, pick) {
  const days = rows.map(r => sequenceSel(r.signals.filter(pick), CAPN)), nets = days.map(t => t.reduce((s, x) => s + DELTA * x.mv[HOLD - 1] - COST, 0)), gross = days.map(t => t.reduce((s, x) => s + x.mv[HOLD - 1], 0));
  return { days: rows.length, tradesPerDay: r2(mean(days.map(t => t.length))), meanGrossCentsPerDay: r2(mean(gross)), meanNetPerDay: r2(mean(nets)) };
}

// rows = processDay results for days that HAD a prior profile. One period (dev or holdout).
function analyzePeriod(rows) {
  const all = rows.reduce((a, r) => a.concat(r.signals), []), by = {}, byHour = {}, control = {};
  CLASSES.forEach(c => { const L = all.filter(s => s.cls === c); by[c] = { ALL: stat(L), C: stat(L.filter(s => s.side === 'C')), P: stat(L.filter(s => s.side === 'P')) }; });
  [9, 10, 11].forEach(h => { byHour[h] = {}; CLASSES.forEach(c => { const L = all.filter(s => s.cls === c && s.hr === h); byHour[h][c] = { n: L.length, mean4: r2(mean(L.map(s => s.mv[HOLD - 1]))) }; }); });
  rows.forEach(r => Object.keys(r.control).forEach(k => { const c = control[k] = control[k] || { n: 0, s4: 0 }; c.n += r.control[k].n; c.s4 += r.control[k].s4; }));
  Object.keys(control).forEach(k => { control[k] = { n: control[k].n, mean4: r2(control[k].s4 / control[k].n) }; });
  const dayAgg = rows.map(r => { const w = r.signals.filter(s => s.cls === 'OUT_WITH'), i = r.signals.filter(s => s.cls === 'INSIDE'); return { sw: w.reduce((s, x) => s + x.mv[HOLD - 1], 0), nw: w.length, si: i.reduce((s, x) => s + x.mv[HOLD - 1], 0), ni: i.length }; }).filter(d => d.nw + d.ni > 0);
  const dw = by.OUT_WITH.ALL.mean4, di = by.INSIDE.ALL.mean4;
  return { days: rows.length, signals: all.length, excludedForGaps: rows.reduce((n, r) => n + r.excluded, 0), n: { OUT_WITH: by.OUT_WITH.ALL.n, OUT_AGAINST: by.OUT_AGAINST.ALL.n, INSIDE: by.INSIDE.ALL.n }, byClass: by, byHour, control,
    diff: dw === null || di === null ? null : r2(dw - di), ci: bootDiff(dayAgg, BOOT, SEED), book: { filtered: book(rows, s => s.cls === 'OUT_WITH'), unfiltered: book(rows, () => true) } };
}

// Frozen verdict rule (see the spec). Holdout n too small with a passing dev result is INCONCLUSIVE, not a fail.
function verdict(res) {
  const dv = res.dev, ho = res.holdout, okN = p => p.n.OUT_WITH >= MIN_N && p.n.INSIDE >= MIN_N;
  if (!okN(dv)) return { verdict: 'INCONCLUSIVE', why: 'dev has fewer than ' + MIN_N + ' signals in OUT_WITH or INSIDE' };
  const c1 = !!(dv.ci && dv.ci.lo > 0); if (!c1) return { verdict: 'NOT SUPPORTED', why: 'item 1 failed: dev 95% CI of (OUT_WITH - INSIDE) is not above 0', items: { c1 } };
  if (!okN(ho)) return { verdict: 'INCONCLUSIVE', why: 'dev item 1 passed but holdout has fewer than ' + MIN_N + ' signals in OUT_WITH or INSIDE', items: { c1 } };
  const c2 = ho.diff !== null && ho.diff > 0 && ho.diff >= dv.diff / 2, c3 = dv.book.filtered.meanNetPerDay > dv.book.unfiltered.meanNetPerDay && ho.book.filtered.meanNetPerDay > ho.book.unfiltered.meanNetPerDay;
  return c1 && c2 && c3 ? { verdict: 'SUPPORTED', why: 'items 1, 2 and 3 all hold', items: { c1, c2, c3 } } : { verdict: 'NOT SUPPORTED', why: 'item ' + (!c2 ? '2' : '3') + ' failed', items: { c1, c2, c3 } };
}

// days = [{ day, bars }] ascending (bars: { t, m, o, h, l, c, v }, m = bar END minute ET). Returns the full result object.
function analyzeAll(days) {
  const profs = profilesFor(days), rows = [], skipped = { 'no prior session': 0, 'prior profile unavailable': 0 };
  days.forEach(d => { const p = profs.get(d.day); if (p.skip) { skipped[p.skip]++; return; } rows.push(processDay(d, p)); });
  const res = { sessions: days.length, profiled: rows.length, skipped, dev: analyzePeriod(rows.filter(r => r.day < TRAIN_END)), holdout: analyzePeriod(rows.filter(r => r.day >= TRAIN_END)),
    assumptions: { costCents: COST, delta: DELTA, breakEvenMoveCents: BE, hold: HOLD, cooldown: COOL, cap: CAPN, minN: MIN_N, seed: SEED, boot: BOOT, feed: 'iex' } };
  res.verdict = verdict(res); return res;
}

const sha = f => { try { return crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, '..', f))).digest('hex'); } catch (e) { return null; } };
module.exports = async function studySpyValueArea(ap, rh, Engine, kset, opts) {
  opts = opts || {}; const sleep = ms => new Promise(r => setTimeout(r, ms)), gap = opts.gap === undefined ? 600 : opts.gap;
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const et = ms => { const p = {}; fmt.formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; }); return { day: p.year + '-' + p.month + '-' + p.day, min: (+p.hour % 24) * 60 + +p.minute }; };
  const out = { started: new Date().toISOString(), spec: 'docs/spy-value-area-study-spec.md', specSha256: sha('docs/spy-value-area-study-spec.md'), codeSha256: sha('studies/study_spy_value_area.js') }, bars = {}; let tok, pages = 0;
  do { const d = await ap('/v2/stocks/SPY/bars', { timeframe: '1Min', start: (opts.from || '2024-03-01') + 'T00:00:00Z', end: opts.to || '2026-12-02T00:00:00Z', feed: 'iex', limit: 10000, adjustment: 'split', page_token: tok });
    (d.bars || []).forEach(b => { const t = Date.parse(b.t), e = et(t); if (e.min < 570 || e.min >= 960) return; (bars[e.day] = bars[e.day] || []).push({ t, m: e.min + 1, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }); }); tok = d.next_page_token; pages++; await sleep(gap); } while (tok);
  const names = Object.keys(bars).sort().filter(d => d <= (opts.lastDay || '2026-12-01')); out.pages = pages;
  Object.assign(out, analyzeAll(names.map(day => ({ day, bars: bars[day].sort((a, b) => a.t - b.t) })))); out.finished = new Date().toISOString(); return out;
};
Object.assign(module.exports, { classify, outcome, profilesFor, processDay, sequenceSel, bootDiff, mulberry32, stat, book, analyzePeriod, verdict, analyzeAll, CONST: { HOLD, COOL, CAPN, TRAIN_END, COST, DELTA, BE, MIN_N, SEED, BOOT } });
