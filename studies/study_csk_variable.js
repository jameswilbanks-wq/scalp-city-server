/* bt43 (read-only; spec FROZEN 2026-12-04 before any run: docs/csk-variable-entry-study-spec.md; James 2026-12-04: "yes, let's test it"). CSK variable-entry study: should the 11:00 call spread's strike distance, or the decision to trade, depend on the day's volatility, morning range or morning move?
   NOT TRADING: only READS Alpaca market data, writes kv bt43 (partial rows bt43p, resumable), once. Not wired into server.js until James says go and the push is after hours. Loader adapted from study_csk_slot2.js (which still defaults to kv key bt36, taken by an unrelated GLD study: do not run that one under its default key).
   Row: [sym, day, 'T'|'L', openU, closeU, M, Up, A10, p, S] where S = { [shortStrike]: { credit, ks, uEntry, path: [[minuteBarEnd, spreadValue, underlyingClose], ...] } | 'reason string' }.
   Every input (p, open, M, Up, A10) is known at the 10:55 bar close; M uses bars starting 09:30 to 10:55 only. The first 10 sessions are dropped for every variant (A10 needs 10 prior sessions). */
'use strict';
const WIDTH = 2, TRAIN_END = '2026-01-01', CTRL_LAST = '2026-11-24', LAST_DAY = '2026-12-01', BAR = 5 * 60000, ENTRY_MIN = 655, MULT = 3, PCT = 0.45, WARM = 10;
const VARS = ['V0', 'D1', 'D2', 'K1a', 'K1b', 'K2a', 'K2b', 'K3a', 'K3b'];
const NEIGH = { D1: ['D2'], D2: ['D1'], K1a: ['K1b'], K1b: ['K1a'], K2a: ['K2b'], K2b: ['K2a'], K3a: ['K3b'], K3b: ['K3a'] };
const SKIP = { K1a: ['Up', 0.5], K1b: ['Up', 0.75], K2a: ['M', 0.6], K2b: ['M', 0.8], K3a: ['A', 1.2], K3b: ['A', 1.5] };
const r2 = x => x === null || x === undefined || !isFinite(x) ? null : Math.round(x * 100) / 100, mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// One spread under the live 3x rule: buy back when value >= 3x credit on two consecutive 5-minute bars (fill at the second bar's value), else settle at the close. Returns { g: gross dollars, fills, fired }.
function trade(s, closeU) {
  let prev = false;
  for (const [, v] of s.path) { const ok = v >= MULT * s.credit - 1e-9; if (ok && prev) return { g: (s.credit - v) * 100, fills: 4, fired: true }; prev = ok; }
  return { g: (s.credit - Math.min(WIDTH, Math.max(0, closeU - s.ks))) * 100, fills: 2, fired: false };
}
const ksOf = (p, d) => { const ks = Math.round(p * (1 + d / 100)); return ks > p ? { ks } : { skip: 'strike not above price' }; };
// The entry decision for variant id on one session row r (fields p, M, Up, A). Returns { ks } or { skip: reason }.
function plan(id, r) {
  if (!(r.p > 0)) return { skip: 'no entry bar' };
  if (id === 'V0') return ksOf(r.p, PCT);
  if (id === 'D1') return ksOf(r.p, clamp(0.5 * r.A, 0.30, 0.90));
  if (id === 'D2') return ksOf(r.p, clamp(1.0 * r.M, 0.30, 0.90));
  const k = SKIP[id]; if (!k) throw new Error('unknown variant ' + id);
  if (r[k[0]] >= k[1] - 1e-9) return { skip: 'rule: ' + k[0] + ' >= ' + k[1] };
  return ksOf(r.p, PCT);
}
// Result of variant id on row r: { status: 'traded'|'skipped'|'noprice', reason, ks, n01, n03, fired }
function evalDay(r, id) {
  const pl = plan(id, r); if (pl.skip) return { status: pl.skip.startsWith('rule') ? 'skipped' : 'noprice', reason: pl.skip, ks: null, n01: 0, n03: 0 };
  const s = r.S[pl.ks]; if (s === undefined) return { status: 'noprice', reason: 'not pulled', ks: pl.ks, n01: 0, n03: 0 };
  if (typeof s === 'string') return { status: 'noprice', reason: s, ks: pl.ks, n01: 0, n03: 0 };
  const t = trade(s, r.closeU); return { status: 'traded', ks: pl.ks, n01: t.g - 100 * 0.01 * t.fills, n03: t.g - 100 * 0.03 * t.fills, fired: t.fired };
}
// rows as above; days: { SYM: [[day, 'T'|'L'], ...] } (every session in the window, warm-up already dropped); opts.b35 = stored bt35 rows for the control; opts.reps = bootstrap resamples
function analyze(rows, days, opts) {
  opts = opts || {}; const reps = opts.reps || 4000, res = {}, ctl = { ok: null, cells: {} }, all = { perSym: {} };
  Object.keys(days).sort().forEach((sym, si) => {
    const D = days[sym], idx = {}; D.forEach(([d], i) => { idx[d] = i; });
    const R = rows.filter(r => r[0] === sym).map(r => ({ day: r[1], sp: r[2], openU: r[3], closeU: r[4], M: r[5], Up: r[6], A: r[7], p: r[8], S: r[9] || {} })).filter(r => idx[r.day] !== undefined);
    const base = {}; R.forEach(r => { base[r.day] = evalDay(r, 'V0'); });
    const cells = {}, per = {};
    VARS.forEach(id => {
      const n01 = new Array(D.length).fill(0), n03 = new Array(D.length).fill(0), why = {}, traded = { T: 0, L: 0 }, fires = { T: 0, L: 0 }, v0given = [], varOnChanged = []; let stops = 0, wins = 0;
      R.forEach(r => {
        const j = idx[r.day], d = evalDay(r, id), b = base[r.day]; n01[j] = d.n01; n03[j] = d.n03;
        if (d.status === 'traded') { traded[r.sp]++; if (d.fired) stops++; if (d.n01 > 0) wins++; } else why[d.reason] = (why[d.reason] || 0) + 1;
        if (id !== 'V0') {
          const changed = SKIP[id] ? d.status === 'skipped' && b.status === 'traded' : d.ks !== b.ks && (d.status === 'traded' || b.status === 'traded');
          if (changed) { fires[r.sp]++; if (b.status === 'traded') v0given.push(b.n01); if (d.status === 'traded') varOnChanged.push(d.n01); }
        }
      });
      per[id] = n01;
      const stat = sp => { const ix = D.map((x, i) => i).filter(i => !sp || D[i][1] === sp), v = ix.map(i => n01[i]), srt = v.slice().sort((a, b) => a - b), k5 = Math.max(1, Math.ceil(v.length * 0.05));
        return { sessions: v.length, avgDay: r2(mean(v)), avgDay03: r2(mean(ix.map(i => n03[i]))), worst5: r2(mean(srt.slice(0, k5))), worstDay: r2(srt[0]) }; };
      const nTr = traded.T + traded.L;
      cells[id] = { id, all: stat(null), T: stat('T'), L: stat('L'), traded, shareTraded: r2(nTr / (R.length || 1)), winRate: r2(nTr ? wins / nTr : null), stops, notTradedByReason: why, changedSessions: fires, v0AvgOnChanged: r2(mean(v0given)), variantAvgOnChanged: r2(mean(varOnChanged)) };
    });
    const M0 = cells.V0, rnd = rng(43 + si * 1000), noV = VARS.filter(id => id !== 'V0');
    noV.forEach(id => {
      const c = cells[id], diff = per[id].map((x, i) => x - per.V0[i]), ms = [];
      for (let b = 0; b < reps; b++) { let s = 0; for (let i = 0; i < diff.length; i++) s += diff[(rnd() * diff.length) | 0]; ms.push(s / diff.length); } ms.sort((a, b) => a - b);
      c.diffAvgPerSession = r2(mean(diff)); c.diffCI99 = [r2(ms[Math.floor(reps * 0.005)]), r2(ms[Math.min(reps - 1, Math.floor(reps * 0.995))])];
      const atLeast = (v, m) => v !== null && m !== null && (m > 0 ? v >= 0.9 * m - 1e-9 : v >= m - 1e-9), better5 = (v, m) => m < 0 ? (v - m) / Math.abs(m) >= 0.15 - 1e-9 : v >= m;
      const firesOk = SKIP[id] ? c.changedSessions.T >= 20 && c.changedSessions.L >= 20 : c.changedSessions.T >= 100 && c.changedSessions.L >= 100;
      c.crit = { c1_avgDay_ge90pct_of_V0_train_and_lock: atLeast(c.T.avgDay, M0.T.avgDay) && atLeast(c.L.avgDay, M0.L.avgDay), c2_worst5_better15pct_train_and_lock: better5(c.T.worst5, M0.T.worst5) && better5(c.L.worst5, M0.L.worst5),
        c3_lock_worstDay_not_worse: c.L.worstDay >= M0.L.worstDay, c4_fires_enough_train_and_lock: M0.traded.T >= 100 && M0.traded.L >= 100 && firesOk, c5_avgDay03_positive: c.all.avgDay03 > 0, c6_diff_ci99_lower_above_minus1_50: c.diffCI99[0] > -1.5 };
    });
    noV.forEach(id => { const c = cells[id], nb = (NEIGH[id] || []).map(k => cells[k]).filter(x => x && x.crit); c.crit.c7_plateau_neighbour_meets_c1_and_c2 = nb.some(x => x.crit.c1_avgDay_ge90pct_of_V0_train_and_lock && x.crit.c2_worst5_better15pct_train_and_lock); c.pass = Object.keys(c.crit).every(q => c.crit[q] === true); c.improves = c.pass && c.diffCI99[0] > 0; });
    all.perSym[sym] = per;
    res[sym] = { cells, candidates: noV.filter(id => cells[id].pass), improves: noV.filter(id => cells[id].improves) };
    // control: V0 on the common sessions (to CTRL_LAST, warm-up dropped on both sides) against bt35 M3 per spread, per split
    if (opts.b35) { const dl = require('./study_csk_downside.js'), first = D[0][0]; if (ctl.ok === null) ctl.ok = true;
      ['T', 'L'].forEach(sp => { const mine = R.filter(r => r.sp === sp && r.day <= CTRL_LAST && base[r.day].status === 'traded').map(r => base[r.day].n01);
        const ref = opts.b35.filter(x => x[0] === sym && x[2] === sp && x[1] >= first && x[1] <= CTRL_LAST).map(x => { const s = dl.simulate({ credit: x[3], ks: x[4], closeU: x[5], openU: x[6], entryU: x[7], path: x[8] || [] }, 'M3'); return s.g - 100 * 0.01 * s.fills; });
        const ok = ref.length > 0 && Math.abs(ref.length - mine.length) <= 0.02 * ref.length && Math.abs(mean(ref) - mean(mine)) <= 0.5; ctl.cells[sym + '|' + (sp === 'T' ? 'train' : 'lock')] = { bt35M3: { n: ref.length, avg: r2(mean(ref)) }, bt43V0: { n: mine.length, avg: r2(mean(mine)) }, ok }; if (!ok) ctl.ok = false; }); }
  });
  const syms = Object.keys(days).sort(); if (syms.length === 2) { const [a, b] = syms; res.combined = {}; VARS.forEach(id => { const m = new Map(); days[a].forEach(([d], i) => m.set(d, all.perSym[a][id][i])); days[b].forEach(([d], i) => m.set(d, (m.get(d) || 0) + all.perSym[b][id][i])); const v = [...m.values()].sort((x, y) => x - y); res.combined[id] = { days: v.length, avgDay: r2(mean(v)), worstDay: r2(v[0]) }; }); }
  return { res, control: ctl };
}
function verdict(an) {
  const L = [], ctl = an.control; L.push('control (V0 vs bt35 M3, common sessions, per symbol and split): ' + (ctl.ok === true ? 'REPRODUCED' : ctl.ok === false ? 'NOT reproduced' : 'not checked') + ' ' + JSON.stringify(ctl.cells));
  Object.keys(an.res).filter(k => k !== 'combined').forEach(sym => { const R = an.res[sym];
    L.push(sym + ' forward-paper candidates (all seven criteria vs V0): ' + (R.candidates.length ? R.candidates.join(', ') : 'none') + '; IMPROVES (also CI lower bound above zero): ' + (R.improves.length ? R.improves.join(', ') : 'none'));
    VARS.forEach(id => { const c = R.cells[id]; L.push(sym + ' ' + id + ': per-session avg train $' + c.T.avgDay + ' lock $' + c.L.avgDay + ', worst-5% train $' + c.T.worst5 + ' lock $' + c.L.worst5 + ', worst lock $' + c.L.worstDay + ', traded ' + JSON.stringify(c.traded) + ' share ' + c.shareTraded + ', stops ' + c.stops + ', changed ' + JSON.stringify(c.changedSessions) + (c.crit ? ', diff/session $' + c.diffAvgPerSession + ' CI99 ' + JSON.stringify(c.diffCI99) + (c.pass ? (c.improves ? ' IMPROVES' : ' PASSES') : ' fails ' + Object.keys(c.crit).filter(q => c.crit[q] !== true).join(',')) : ' (control)')); }); });
  if (an.res.combined) L.push('SPY+QQQ combined per day: ' + JSON.stringify(an.res.combined));
  return L;
}

module.exports = async function studyCskVariable(ap, rh, Engine, kset, opts) {
  opts = opts || {}; const kget = opts.kget;
  const sleep = ms => new Promise(r => setTimeout(r, ms)), gap = opts.gap === undefined ? 400 : opts.gap, iso = t => new Date(t).toISOString();
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const et = ms => { const p = {}; fmt.formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; }); return { day: p.year + '-' + p.month + '-' + p.day, min: (+p.hour % 24) * 60 + +p.minute }; };
  const KEY = opts.key || 'bt43', lastDay = opts.lastDay || LAST_DAY, out = { started: iso(Date.now()), progress: 'starting', errs: 0, skipped: {}, n: {}, rows: [], days: {} }, last = {};
  const skip = k => { out.skipped[k] = (out.skipped[k] || 0) + 1; };
  try { if (kget) { const pp = await kget(KEY + 'p'); if (pp && Array.isArray(pp.rows)) { out.rows = pp.rows; out.skipped = pp.skipped || {}; Object.assign(last, pp.last || {}); out.resumed = true; } } } catch (e) {}
  const progressSave = async () => { try { await kset(KEY + 'p', { progress: out.progress, errs: out.errs, skipped: out.skipped, last, rows: out.rows, at: iso(Date.now()) }); } catch (e) {} };
  const optBars = async (syms, start, end, tf) => { const m = {}; let pt; for (let i = 0; i < syms.length; i += 90) { do { const d = await ap('/v1beta1/options/bars', { symbols: syms.slice(i, i + 90).join(','), timeframe: tf, start: iso(start), end: iso(end), limit: 10000, page_token: pt }); Object.keys(d.bars || {}).forEach(s => { (m[s] = m[s] || []).push(...d.bars[s].map(b => ({ t: Date.parse(b.t), c: b.c }))); }); pt = d.next_page_token; await sleep(gap); } while (pt); pt = undefined; } return m; };
  const idx = arr => { const m = new Map(); (arr || []).forEach(b => m.set(b.t, b.c)); return m; };
  const pxAt = (arr, t, maxAgeMin) => { if (!arr) return null; let lo = 0, hi = arr.length - 1, a = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (arr[mid].t <= t) { a = mid; lo = mid + 1; } else hi = mid - 1; } return a >= 0 && t - arr[a].t <= maxAgeMin * 60000 ? arr[a].c : null; };
  const ymdOf = d => d.slice(2, 4) + d.slice(5, 7) + d.slice(8, 10), cl2 = v => Math.min(WIDTH, Math.max(0, v));
  // One spread at short strike ks, entered at the close of the 10:55 bar. Returns the spread object or a reason string (counted).
  const spread = async (SYM, D, B, b, ks, tag) => {
    const p = b.c, tT = b.t + BAR, kl = ks + WIDTH, S = SYM + ymdOf(D) + 'C' + String(ks * 1000).padStart(8, '0'), L = SYM + ymdOf(D) + 'C' + String(kl * 1000).padStart(8, '0'), tEnd = B[B.length - 1].t + BAR;
    const ob1 = await optBars([S, L], tT - 6 * 60000, tT + 60000, '1Min'), s0 = pxAt(ob1[S], tT, 5), l0 = pxAt(ob1[L], tT, 5); if (s0 === null || l0 === null) { skip(tag + ' no price at entry'); return 'no price at entry'; }
    const credit = s0 - l0; if (!(credit >= 0.03 && credit <= 1.8)) { skip(tag + ' credit out of range'); return 'credit out of range'; }
    const ob5 = await optBars([S, L], tT, tEnd, '5Min'), iS = idx(ob5[S]), iL = idx(ob5[L]), ub = new Map(B.map(x => [x.t, x.c])), path = [];
    [...iS.keys()].sort((a, c) => a - c).forEach(t => { if (!iL.has(t) || !ub.has(t) || t < tT || t + BAR > tEnd) return; path.push([et(t + BAR).min, Math.round(cl2(iS.get(t) - iL.get(t)) * 1000) / 1000, ub.get(t)]); });
    return { credit: Math.round(credit * 1000) / 1000, ks, uEntry: p, path };
  };
  for (const SYM of (opts.syms || ['SPY', 'QQQ'])) {
    try {
      const dayBars = {}; let tok; out.progress = SYM + ' loading underlying'; await progressSave();
      do { const d = await ap('/v2/stocks/' + SYM + '/bars', { timeframe: '5Min', start: (opts.from || '2024-03-01') + 'T00:00:00Z', end: opts.to || iso(Date.now() - 20 * 60000), feed: 'iex', limit: 10000, adjustment: 'split', page_token: tok });
        (d.bars || []).forEach(b => { const t = Date.parse(b.t), e = et(t); if (e.min < 570 || e.min >= 960) return; (dayBars[e.day] = dayBars[e.day] || []).push({ t, min: e.min, c: b.c, o: b.o, h: b.h, l: b.l }); }); tok = d.next_page_token; await sleep(gap); } while (tok);
      const dayList = Object.keys(dayBars).sort().filter(d => dayBars[d].length >= 70 && dayBars[d][0].min === 570 && d <= lastDay), split = d => d < TRAIN_END ? 'T' : 'L';
      const rangePct = d => { const B = dayBars[d], hi = Math.max(...B.map(x => x.h)), lo = Math.min(...B.map(x => x.l)); return (hi - lo) / B[B.length - 1].c * 100; };
      out.days[SYM] = dayList.slice(WARM).map(d => [d, split(d)]); out.n[SYM] = { sessions: dayList.length - WARM, warmupDropped: WARM, first: dayList[WARM], last: dayList[dayList.length - 1] };
      let done = 0;
      for (let i = WARM; i < dayList.length; i++) {
        const D = dayList[i]; if (last[SYM] && D <= last[SYM]) continue;
        try {
          const B = dayBars[D], b = B.find(x => x.min === ENTRY_MIN), A = mean(dayList.slice(i - WARM, i).map(rangePct)), S = {};
          if (!b) { skip('no 10:55 bar'); out.rows.push([SYM, D, split(D), B[0].o, B[B.length - 1].c, null, null, r2(A), null, S]); }
          else {
            const early = B.filter(x => x.min <= ENTRY_MIN), M = (Math.max(...early.map(x => x.h)) - Math.min(...early.map(x => x.l))) / b.c * 100, Up = (b.c / B[0].o - 1) * 100, rw = { p: b.c, M, Up, A };
            const want = new Set(['V0', 'D1', 'D2'].map(id => plan(id, rw).ks).filter(k => k !== undefined));
            for (const ks of want) S[ks] = await spread(SYM, D, B, b, ks, 'ks');
            out.rows.push([SYM, D, split(D), B[0].o, B[B.length - 1].c, r2(M), r2(Up), r2(A), b.c, S]);
          }
        } catch (e) { out.errs++; out.lastErr = SYM + ' ' + D + ' ' + String(e && e.message || e).slice(0, 160); await sleep(3000); continue; }
        last[SYM] = D; done++; if (done % 40 === 0) { out.progress = SYM + ' ' + (i + 1) + ' of ' + dayList.length + ' sessions'; await progressSave(); }
      }
    } catch (e) { out.errs++; out.lastErr = SYM + ' ' + String(e && e.message || e).slice(0, 160); }
  }
  out.progress = 'analysing'; await progressSave();
  let b35 = null; try { const k = kget ? await kget('bt35') : null; b35 = k && k.rows ? k.rows : null; } catch (e) {}
  const an = analyze(out.rows, out.days, { b35 }); out.analysis = an.res; out.control = an.control; out.verdict = verdict(an);
  out.verdictNote = an.control.ok === true ? 'Control (V0 = live slot 1) reproduced bt35 M3 within tolerance: results usable. Stops fill at the triggering bar value (optimistic); trade prints, not bid/ask; judged at $0.01 per leg per fill with a $0.03 stress; candidates are forward-paper candidates only, never a live change; 16 comparisons so a lucky pass is possible.' : 'CONTROL NOT VERIFIED against bt35: per the spec, report this plainly and treat every result as unverified.';
  out.progress = 'done'; out.done = iso(Date.now());
  return out;
};
Object.assign(module.exports, { trade, plan, evalDay, analyze, verdict, VARS, NEIGH, SKIP });
