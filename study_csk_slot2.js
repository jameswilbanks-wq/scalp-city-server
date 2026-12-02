/* bt36 (read-only; spec FROZEN before any run: docs/csk-slot2-study-spec.md; James 2026-12-02: "build the 12:30 data pull and spec"). CSK slot-2 stress-skip study: should the 12:30 call spread be skipped when slot 1 is in trouble or the morning is strongly up?
   NOT TRADING: only READS Alpaca market data, writes kv bt36 (partial rows bt36p, resumable), once. Not wired into server.js, not deployed, not run. Loader copied from study_csk_downside.js (bt35).
   Row: [sym, day, 'T'|'L', openU, closeU, s1, s2], s = null | { credit, ks, uEntry, path: [[minuteBarEnd, spreadValue, underlyingClose], ...] }. */
'use strict';
const WIDTH = 2, TRAIN_END = '2026-01-01', CTRL_LAST = '2026-11-10', BAR = 5 * 60000, PCT = 0.45, S1_MIN = 655, S2_MIN = 745, MULT = 3, CLOSE_STOP_MIN = 750;
const VARS = ['S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6'], NEIGH = { S2: ['S3'], S3: ['S2'], S4: ['S5'], S5: ['S4'] };
const r2 = x => x === null || x === undefined || !isFinite(x) ? null : Math.round(x * 100) / 100, mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// One spread under the live 3x rule: buy back when value >= 3x credit on two consecutive 5-minute bars (fill at the second bar's value), else settle at the close. Returns { g: gross dollars, fills, fired }.
function trade(s, closeU) {
  let prev = false;
  for (const [, v] of s.path) { const ok = v >= MULT * s.credit - 1e-9; if (ok && prev) return { g: (s.credit - v) * 100, fills: 4, fired: true }; prev = ok; }
  return { g: (s.credit - Math.min(WIDTH, Math.max(0, closeU - s.ks))) * 100, fills: 2, fired: false };
}
// Value of slot 1 at the 12:30 decision (last bar ending at or before 12:30), or null.
function s1ValueAt1230(s1) { let v = null; for (const [m, val] of s1.path) { if (m <= CLOSE_STOP_MIN) v = val; else break; } return v; }
// true = slot 2 is traded under variant id. Called only when slot 2 exists.
function slot2Allowed(id, r) {
  if (id === 'S0') return true; if (id === 'S6') return false;
  const u = r.s2.uEntry, s1 = r.s1;
  if (id === 'S1') { if (!s1) return true; const v = s1ValueAt1230(s1); return !(v !== null && v >= 2 * s1.credit - 1e-9); }
  if (id === 'S2') return !(s1 && u >= s1.ks * 0.998 - 1e-9);
  if (id === 'S3') return !(s1 && u >= s1.ks - 1e-9);
  if (id === 'S4' || id === 'S5') { const lim = id === 'S4' ? 0.5 : 0.75; return !(r.openU > 0 && (u / r.openU - 1) * 100 >= lim - 1e-9); }
  throw new Error('unknown variant ' + id);
}
// Per-day result under one variant: { n01, n03 (net dollars at $0.01 / $0.03 per leg per fill), s2: 'none'|'traded'|'skipped', s2net }
function day(r, id) {
  let n01 = 0, n03 = 0, s2net = null, s2 = 'none';
  const add = (s, cu) => { const t = trade(s, cu); n01 += t.g - 100 * 0.01 * t.fills; n03 += t.g - 100 * 0.03 * t.fills; return t.g - 100 * 0.01 * t.fills; };
  if (r.s1) add(r.s1, r.closeU);
  if (r.s2) { if (slot2Allowed(id, r)) { s2 = 'traded'; s2net = add(r.s2, r.closeU); } else s2 = 'skipped'; }
  return { n01, n03, s2, s2net };
}
// rows as above; days: { SYM: [[day, 'T'|'L'], ...] } (every session in the window); opts.b35 = stored bt35 rows for the control; opts.reps = bootstrap resamples
function analyze(rows, days, opts) {
  opts = opts || {}; const reps = opts.reps || 4000, res = {}, ctl = { ok: null, cells: {} }, all = { perSym: {} };
  Object.keys(days).sort().forEach((sym, si) => {
    const D = days[sym], idx = {}; D.forEach(([d], i) => { idx[d] = i; });
    const R = rows.filter(r => r[0] === sym).map(r => ({ day: r[1], sp: r[2], openU: r[3], closeU: r[4], s1: r[5], s2: r[6] })).filter(r => idx[r.day] !== undefined);
    const cells = {}, per = {};
    VARS.forEach(id => {
      const n01 = new Array(D.length).fill(0), n03 = new Array(D.length).fill(0); const s2tr = { T: 0, L: 0 }, s2sk = { T: 0, L: 0 }; let s2sum = 0, s2n = 0, s2worst = null; const given = [];
      R.forEach(r => { const j = idx[r.day], d = day(r, id); n01[j] = d.n01; n03[j] = d.n03; if (d.s2 === 'traded') { s2tr[r.sp]++; s2sum += d.s2net; s2n++; s2worst = s2worst === null ? d.s2net : Math.min(s2worst, d.s2net); } if (d.s2 === 'skipped') { s2sk[r.sp]++; given.push(day(r, 'S0').s2net); } });
      per[id] = n01;
      const stat = sp => { const ix = D.map((x, i) => i).filter(i => !sp || D[i][1] === sp), v = ix.map(i => n01[i]), srt = v.slice().sort((a, b) => a - b), k5 = Math.max(1, Math.ceil(v.length * 0.05));
        return { sessions: v.length, avgDay: r2(mean(v)), avgDay03: r2(mean(ix.map(i => n03[i]))), worst5: r2(mean(srt.slice(0, k5))), worstDay: r2(srt[0]) }; };
      cells[id] = { id, all: stat(null), T: stat('T'), L: stat('L'), s2traded: s2tr, s2skipped: s2sk, s2avg: r2(s2n ? s2sum / s2n : null), s2worst: r2(s2worst), skippedSlot2AvgGivenUp: r2(mean(given)) };
    });
    const M = cells.S0, rnd = rng(36 + si * 1000);
    VARS.filter(id => id !== 'S0' && id !== 'S6').forEach(id => {
      const c = cells[id], diff = per[id].map((x, i) => x - per.S0[i]), ms = [];
      for (let b = 0; b < reps; b++) { let s = 0; for (let i = 0; i < diff.length; i++) s += diff[(rnd() * diff.length) | 0]; ms.push(s / diff.length); } ms.sort((a, b) => a - b);
      c.diffCI99 = [r2(ms[Math.floor(reps * 0.005)]), r2(ms[Math.min(reps - 1, Math.floor(reps * 0.995))])];
      const atLeast = (v, m) => v !== null && m !== null && (m > 0 ? v >= 0.9 * m - 1e-9 : v >= m - 1e-9), better5 = (v, m) => m < 0 ? (v - m) / Math.abs(m) >= 0.15 - 1e-9 : v >= m;
      c.crit = { c1_avgDay_ge90pct_of_S0_train_and_lock: atLeast(c.T.avgDay, M.T.avgDay) && atLeast(c.L.avgDay, M.L.avgDay), c2_worst5_better15pct_train_and_lock: better5(c.T.worst5, M.T.worst5) && better5(c.L.worst5, M.L.worst5),
        c3_lock_worstDay_not_worse: c.L.worstDay >= M.L.worstDay, c4_s0_slot2_ge100_and_skips_ge20_train_and_lock: M.s2traded.T >= 100 && M.s2traded.L >= 100 && c.s2skipped.T >= 20 && c.s2skipped.L >= 20, c5_avgDay03_positive: c.all.avgDay03 > 0, c6_diff_ci99_lower_above_minus1_50: c.diffCI99[0] > -1.5 };
    });
    VARS.filter(id => id !== 'S0' && id !== 'S6').forEach(id => { const c = cells[id], nb = (NEIGH[id] || []).map(k => cells[k]).filter(x => x && x.crit); c.crit.c7_plateau_neighbour_meets_c1_and_c2 = id === 'S1' ? true : nb.some(x => x.crit.c1_avgDay_ge90pct_of_S0_train_and_lock && x.crit.c2_worst5_better15pct_train_and_lock); c.pass = Object.keys(c.crit).every(q => c.crit[q] === true); });
    all.perSym[sym] = per;
    res[sym] = { cells, candidates: VARS.filter(id => cells[id].pass) };
    // control: slot 1 alone (sessions to CTRL_LAST) against bt35 M3 per spread, per split
    if (opts.b35) { const dl = require('./study_csk_downside.js'); if (ctl.ok === null) ctl.ok = true;
      ['T', 'L'].forEach(sp => { const mine = R.filter(r => r.sp === sp && r.s1 && r.day <= CTRL_LAST).map(r => { const t = trade(r.s1, r.closeU); return t.g - 100 * 0.01 * t.fills; });
        const ref = opts.b35.filter(x => x[0] === sym && x[2] === sp && x[1] <= CTRL_LAST).map(x => { const s = dl.simulate({ credit: x[3], ks: x[4], closeU: x[5], openU: x[6], entryU: x[7], path: x[8] || [] }, 'M3'); return s.g - 100 * 0.01 * s.fills; });
        const ok = ref.length > 0 && Math.abs(ref.length - mine.length) <= 0.02 * ref.length && Math.abs(mean(ref) - mean(mine)) <= 0.5; ctl.cells[sym + '|' + (sp === 'T' ? 'train' : 'lock')] = { bt35M3: { n: ref.length, avg: r2(mean(ref)) }, bt36slot1: { n: mine.length, avg: r2(mean(mine)) }, ok }; if (!ok) ctl.ok = false; }); }
  });
  // combined SPY+QQQ per-day (reported, not judged)
  const syms = Object.keys(days).sort(); if (syms.length === 2) { const [a, b] = syms; res.combined = {}; VARS.forEach(id => { const m = new Map(); days[a].forEach(([d], i) => m.set(d, all.perSym[a][id][i])); days[b].forEach(([d], i) => m.set(d, (m.get(d) || 0) + all.perSym[b][id][i])); const v = [...m.values()].sort((x, y) => x - y); res.combined[id] = { days: v.length, avgDay: r2(mean(v)), worstDay: r2(v[0]) }; }); }
  return { res, control: ctl };
}
function verdict(an) {
  const L = [], ctl = an.control; L.push('control (slot 1 alone vs bt35 M3, per symbol and split): ' + (ctl.ok === true ? 'REPRODUCED' : ctl.ok === false ? 'NOT reproduced' : 'not checked') + ' ' + JSON.stringify(ctl.cells));
  Object.keys(an.res).filter(k => k !== 'combined').forEach(sym => { const R = an.res[sym];
    L.push(sym + ' forward-paper candidates (all seven criteria vs S0): ' + (R.candidates.length ? R.candidates.join(', ') : 'none'));
    VARS.forEach(id => { const c = R.cells[id]; L.push(sym + ' ' + id + ': per-day avg train $' + c.T.avgDay + ' lock $' + c.L.avgDay + ', worst-5% train $' + c.T.worst5 + ' lock $' + c.L.worst5 + ', worst day lock $' + c.L.worstDay + ', slot2 avg $' + c.s2avg + ' worst $' + c.s2worst + ', slot2 traded ' + JSON.stringify(c.s2traded) + ' skipped ' + JSON.stringify(c.s2skipped) + (c.crit ? (c.pass ? ' PASSES' : ' fails ' + Object.keys(c.crit).filter(q => c.crit[q] !== true).join(',')) : ' (reference)')); }); });
  if (an.res.combined) L.push('SPY+QQQ combined per day: ' + JSON.stringify(an.res.combined));
  return L;
}

module.exports = async function studyCskSlot2(ap, rh, Engine, kset, opts) {
  opts = opts || {}; const kget = opts.kget;
  const sleep = ms => new Promise(r => setTimeout(r, ms)), gap = opts.gap === undefined ? 400 : opts.gap, iso = t => new Date(t).toISOString();
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const et = ms => { const p = {}; fmt.formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; }); return { day: p.year + '-' + p.month + '-' + p.day, min: (+p.hour % 24) * 60 + +p.minute }; };
  const todayET = et(Date.now()).day, KEY = opts.key || 'bt36', out = { started: iso(Date.now()), progress: 'starting', errs: 0, skipped: {}, n: {}, rows: [], days: {} }, last = {};
  const skip = k => { out.skipped[k] = (out.skipped[k] || 0) + 1; };
  try { if (kget) { const pp = await kget(KEY + 'p'); if (pp && Array.isArray(pp.rows)) { out.rows = pp.rows; out.skipped = pp.skipped || {}; Object.assign(last, pp.last || {}); out.resumed = true; } } } catch (e) {}
  const progressSave = async () => { try { await kset(KEY + 'p', { progress: out.progress, errs: out.errs, skipped: out.skipped, last, rows: out.rows, at: iso(Date.now()) }); } catch (e) {} };
  const optBars = async (syms, start, end, tf) => { const m = {}; let pt; for (let i = 0; i < syms.length; i += 90) { do { const d = await ap('/v1beta1/options/bars', { symbols: syms.slice(i, i + 90).join(','), timeframe: tf, start: iso(start), end: iso(end), limit: 10000, page_token: pt }); Object.keys(d.bars || {}).forEach(s => { (m[s] = m[s] || []).push(...d.bars[s].map(b => ({ t: Date.parse(b.t), c: b.c }))); }); pt = d.next_page_token; await sleep(gap); } while (pt); pt = undefined; } return m; };
  const idx = arr => { const m = new Map(); (arr || []).forEach(b => m.set(b.t, b.c)); return m; };
  const pxAt = (arr, t, maxAgeMin) => { if (!arr) return null; let lo = 0, hi = arr.length - 1, a = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (arr[mid].t <= t) { a = mid; lo = mid + 1; } else hi = mid - 1; } return a >= 0 && t - arr[a].t <= maxAgeMin * 60000 ? arr[a].c : null; };
  const ymdOf = d => d.slice(2, 4) + d.slice(5, 7) + d.slice(8, 10), clamp = v => Math.min(WIDTH, Math.max(0, v));
  // One slot: entry at the close of the bar starting at startMin. Returns the slot object, or null with the reason counted.
  const slot = async (SYM, D, B, startMin, tag) => {
    const b = B.find(x => x.min === startMin); if (!b) { skip(tag + ' no bar'); return null; }
    const p = b.c, tT = b.t + BAR, ks = Math.round(p * (1 + PCT / 100)), kl = ks + WIDTH; if (!(ks > p)) { skip(tag + ' strike not above price'); return null; }
    const S = SYM + ymdOf(D) + 'C' + String(ks * 1000).padStart(8, '0'), L = SYM + ymdOf(D) + 'C' + String(kl * 1000).padStart(8, '0'), lastBar = B[B.length - 1], tEnd = lastBar.t + BAR;
    const ob1 = await optBars([S, L], tT - 6 * 60000, tT + 60000, '1Min'), s0 = pxAt(ob1[S], tT, 5), l0 = pxAt(ob1[L], tT, 5); if (s0 === null || l0 === null) { skip(tag + ' no price at entry'); return null; }
    const credit = s0 - l0; if (!(credit >= 0.03 && credit <= 1.8)) { skip(tag + ' credit out of range'); return null; }
    const ob5 = await optBars([S, L], tT, tEnd, '5Min'), iS = idx(ob5[S]), iL = idx(ob5[L]), ub = new Map(B.map(x => [x.t, x.c])), path = [];
    [...iS.keys()].sort((a, c) => a - c).forEach(t => { if (!iL.has(t) || !ub.has(t) || t < tT || t + BAR > tEnd) return; path.push([et(t + BAR).min, Math.round(clamp(iS.get(t) - iL.get(t)) * 1000) / 1000, ub.get(t)]); });
    return { credit: Math.round(credit * 1000) / 1000, ks, uEntry: p, path };
  };
  for (const SYM of (opts.syms || ['SPY', 'QQQ'])) {
    try {
      const dayBars = {}; let tok; out.progress = SYM + ' loading underlying'; await progressSave();
      do { const d = await ap('/v2/stocks/' + SYM + '/bars', { timeframe: '5Min', start: (opts.from || '2024-03-01') + 'T00:00:00Z', end: opts.to || iso(Date.now() - 20 * 60000), feed: 'iex', limit: 10000, adjustment: 'split', page_token: tok });
        (d.bars || []).forEach(b => { const t = Date.parse(b.t), e = et(t); if (e.min < 570 || e.min >= 960) return; (dayBars[e.day] = dayBars[e.day] || []).push({ t, min: e.min, c: b.c, o: b.o }); }); tok = d.next_page_token; await sleep(gap); } while (tok);
      const dayList = Object.keys(dayBars).sort().filter(d => dayBars[d].length >= 70 && dayBars[d][0].min === 570 && d < todayET), split = d => d < TRAIN_END ? 'T' : 'L';
      out.days[SYM] = dayList.map(d => [d, split(d)]); out.n[SYM] = { sessions: dayList.length, first: dayList[0], last: dayList[dayList.length - 1] };
      let done = 0;
      for (let i = 0; i < dayList.length; i++) {
        const D = dayList[i]; if (last[SYM] && D <= last[SYM]) continue;
        try { const B = dayBars[D], s1 = await slot(SYM, D, B, S1_MIN, 's1'), s2 = await slot(SYM, D, B, S2_MIN, 's2'); out.rows.push([SYM, D, split(D), B[0].o, B[B.length - 1].c, s1, s2]); }
        catch (e) { out.errs++; out.lastErr = SYM + ' ' + D + ' ' + String(e && e.message || e).slice(0, 160); await sleep(3000); continue; }
        last[SYM] = D; done++; if (done % 40 === 0) { out.progress = SYM + ' ' + (i + 1) + ' of ' + dayList.length + ' sessions'; await progressSave(); }
      }
    } catch (e) { out.errs++; out.lastErr = SYM + ' ' + String(e && e.message || e).slice(0, 160); }
  }
  out.progress = 'analysing'; await progressSave();
  let b35 = null; try { const k = kget ? await kget('bt35') : null; b35 = k && k.rows ? k.rows : null; } catch (e) {}
  const an = analyze(out.rows, out.days, { b35 }); out.analysis = an.res; out.control = an.control; out.verdict = verdict(an);
  out.verdictNote = an.control.ok === true ? 'Control (slot 1 alone) reproduced bt35 M3 within tolerance: results usable. Stops fill at the triggering bar value (optimistic); judged at $0.01 per leg per fill with a $0.03 stress; candidates are forward-paper candidates only, never a live change.' : 'CONTROL NOT VERIFIED against bt35: per the spec, report this plainly and treat every result as unverified.';
  out.progress = 'done'; out.done = iso(Date.now());
  return out;
};
Object.assign(module.exports, { trade, slot2Allowed, s1ValueAt1230, day, analyze, verdict, VARS, NEIGH });
