/* bt54 (read-only, once; James 2026-12-07: "draft the spec for those two ideas", then "let's add 2r then freeze it, build and test and then push since it's after market hours now."): ORB15 midpoint stop (S1, S2, S3 = the plugin's 2R plan) and breakout-volume filter (VA, VB) against the live rules L0, per docs/orb-stop-volume-study-spec.md (FROZEN 2026-12-07).
   NOT TRADING: nothing here places an order or touches any live book. Saved to kv bt54 (rows and progress in bt54p), once.
   L0 and the shared mechanics are imported from study_orb_exit.js (bt27): simTrade, underlying, scan, sellAt, and its statistics; the only addition there is the optional p.tg / p.Rt (unset = bt27 behaviour).
   Prices: Alpaca IEX 5-minute stock bars (as bt27). Volume (Q2 only): Alpaca SIP 5-minute bars, volume field only; if SIP cannot be read for a symbol, VA and VB are reported NOT RUN (no IEX fallback). Window 2024-03-01 to 2026-11-11 (sessions from 2026-11-12 excluded).
   Row layout: [sym, day, entryMin, rangePct, pin, rsn, gL0, gS1, gS2, gS3, volTrigger, volOR, triggerStartMin] (gross $ per contract; null = no exit price or entry already through that stop). */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const X = require('./study_orb_exit.js'), { underlying, scan, simTrade, sellAt, cellStats, bootDelta, mean, r2, net, period } = X;
const SEED = 54, SPEC = 'docs/orb-stop-volume-study-spec.md', SELF = 'studies/study_orb_stopvol.js';

// ---- variants: plan objects for underlying() (frozen in the spec) ----
// plan = { dir, e, stop0, R, ... }; orH/orL = the opening range. Returns null when the variant's stop is not under (over) the entry.
function planFor(name, plan, orH, orL) {
  if (name === 'L0') return plan;
  const mid = (orH + orL) / 2, R1 = Math.abs(plan.e - mid);
  if (plan.dir * (plan.e - mid) <= 0 || !(R1 > 0.0001 * plan.e)) return null;
  const q = Object.assign({}, plan, { stop0: mid, R: R1 });
  if (name === 'S1') return q;
  if (name === 'S2') return Object.assign(q, { Rt: plan.R });      // target price and break-even trigger as L0 (original R)
  if (name === 'S3') return Object.assign(q, { tg: 2 });          // the plugin's default 2R target on the new risk
  throw new Error('unknown variant ' + name);
}
// Gross $ per contract for one plan, with the live -50% premium stop (same composition as bt27's L0).
function gross(p, B, arr, i0, pin) {
  const u = underlying(p, B, 0.5), ev = scan(arr, i0, u.xt, pin, 'p50'), v = ev ? ev.p : sellAt(arr, u.xt);
  return v === null ? null : (v - pin) * 100;
}
function entryIndex(arr, tIn) { for (let j = 0; j < arr.length; j++) { const b = arr[j]; if (b.t >= tIn && b.t <= tIn + 3 * 60000) return j; if (b.t > tIn + 3 * 60000) break; } return -1; }
// One trade: L0 via bt27's simTrade, then the three stop variants on the same option bars. Returns { skip } or { pin, rsn, g: [L0, S1, S2, S3] }.
function simAll(plan, B, arr, orH, orL) {
  const t = simTrade(plan, B, arr); if (t.skip) return t;
  const i0 = entryIndex(arr, plan.tIn), g = ['S1', 'S2', 'S3'].map(n => { const q = planFor(n, plan, orH, orL); return q ? gross(q, B, arr, i0, t.pin) : null; });
  return { pin: t.pin, rsn: t.rsn, g: [t.g[0]].concat(g) };
}
// SIP volume helpers: volMap = { startMin: volume } for one session.
function candleVol(volMap, min) { const a = volMap[min], b = volMap[min + 5], c = volMap[min + 10]; return a === undefined || b === undefined || c === undefined ? null : a + b + c; }
function slotMedians(dayMaps, devDays) { // median 15-minute-candle volume by start minute over the dev sessions
  const by = {}; devDays.forEach(d => { const m = dayMaps[d]; if (!m) return; for (let s = 585; s <= 900; s += 5) { const v = candleVol(m, s); if (v !== null) (by[s] = by[s] || []).push(v); } });
  const out = {}; Object.keys(by).forEach(s => { const a = by[s].sort((x, y) => x - y), n = a.length; out[s] = n ? (n % 2 ? a[(n - 1) >> 1] : (a[n / 2 - 1] + a[n / 2]) / 2) : null; });
  return out;
}

// ---- statistics ----
const VARS = {
  S1: { c: 7 }, S2: { c: 8 }, S3: { c: 9 },
  VA: { c: 6, vol: true, take: r => r[10] >= r[11] },
  VB: { c: 6, vol: true, take: (r, med) => { const m = med && med[r[0]] ? med[r[0]][r[12]] : null; return m > 0 && r[10] >= m; } }
};
function analyze54(rows, med, sess, opts) {
  opts = opts || {}; const reps = opts.reps || 2000, res = {}, syms = [...new Set(rows.map(r => r[0]))].sort();
  const days = [...new Set(rows.map(r => r[1]))].sort(), blockOf = d => Math.min(3, Math.floor(days.indexOf(d) * 4 / days.length));
  const perSess = (rs, col, s, pr) => { const n = sess && sess[s] ? sess[s][pr] : 0; return n ? r2(rs.reduce((a, r) => a + net(r[col], 0.01), 0) / n) : null; };
  const L0 = rows.filter(r => r[6] !== null), l0cells = {};
  syms.forEach(s => ['dev', 'conf'].forEach(pr => { const b = L0.filter(r => r[0] === s && period(r[1]) === pr); l0cells[s + '|' + pr] = Object.assign(cellStats(b, 6, b), { perSession01: perSess(b, 6, s, pr) }); }));
  res.L0 = { n: L0.length, cells: l0cells, pooled: cellStats(L0, 6, L0) };
  Object.keys(VARS).forEach((name, vi) => {
    const V = VARS[name], hasVol = rows.some(r => r[10] !== null && r[11] !== null);
    if (V.vol && !hasVol) { res[name] = { verdict: 'NOT RUN', note: 'SIP volume could not be read: no fallback to IEX volume (spec)' }; return; }
    const base = rows.filter(r => r[6] !== null && r[V.c] !== null && (!V.vol || (r[10] !== null && r[11] !== null))), take = base.filter(r => !V.take || V.take(r, med)), cells = {};
    syms.forEach(s => ['dev', 'conf'].forEach(pr => { const b = base.filter(r => r[0] === s && period(r[1]) === pr), t = take.filter(r => r[0] === s && period(r[1]) === pr); cells[s + '|' + pr] = Object.assign(cellStats(t, V.c, b), { perSession01: perSess(t, V.c, s, pr) }); }));
    const pooled = cellStats(take, V.c, base), best5 = k => { const pn = take.map(r => net(r[V.c], k)).sort((a, b) => b - a).slice(5); return pn.length ? r2(mean(pn)) : null; };
    pooled.dropBest5avg01 = best5(0.01); pooled.dropBest5avg03 = best5(0.03); pooled.ci95delta01 = take.length ? bootDelta(base, take, V.c, reps, SEED + vi) : [null, null];
    const blocks = [0, 1, 2, 3].map(k => { const bb = base.filter(r => blockOf(r[1]) === k), tt = take.filter(r => blockOf(r[1]) === k); return tt.length && bb.length ? { n: tt.length, delta01: r2(mean(tt.map(r => net(r[V.c], 0.01))) - mean(bb.map(r => net(r[6], 0.01)))) } : { n: tt.length, delta01: null }; });
    const cs = Object.keys(cells).map(k => cells[k]), crit = {
      c1_delta_ge5_all4cells: cs.every(c => c.delta01 !== undefined && c.delta01 >= 5),
      c2_ci_excludes_zero: !!(pooled.ci95delta01 && pooled.ci95delta01[0] !== null && pooled.ci95delta01[0] > 0),
      c3_positive_after_drop_best5: pooled.dropBest5avg01 !== null && pooled.dropBest5avg01 > 0,
      c4_delta_ge5_all4cells_at_03: cs.every(c => c.delta03 !== undefined && c.delta03 >= 5),
      c5_n_ge100_each_cell: cs.every(c => c.n >= 100)
    };
    const verdict = !crit.c5_n_ge100_each_cell ? 'INCONCLUSIVE' : (crit.c1_delta_ge5_all4cells && crit.c2_ci_excludes_zero && crit.c3_positive_after_drop_best5 && crit.c4_delta_ge5_all4cells_at_03 ? 'SUPPORTED' : 'NOT SUPPORTED');
    const early = rs => rs.length ? Math.round(100 * rs.filter(r => r[2] <= 645).length / rs.length) : null, r = { n: pooled.n, cells, pooled, blocks, crit, verdict, absAvg03Positive: pooled.avg03 !== null && pooled.avg03 > 0 };
    if (V.vol) r.diag = { shareEnteringBy1045: { variant: early(take), allL0: early(base) }, kept: take.length, of: base.length };
    res[name] = r;
  });
  // descriptive only (not a decision input): VB's relative volume by tercile of the DEV rows, L0 result per tercile
  try {
    const rv = r => { const m = med && med[r[0]] ? med[r[0]][r[12]] : null; return m > 0 && r[10] !== null ? r[10] / m : null; }, dev = L0.filter(r => period(r[1]) === 'dev' && rv(r) !== null).map(rv).sort((a, b) => a - b);
    if (dev.length >= 30) { const c1 = dev[Math.floor(dev.length / 3)], c2 = dev[Math.floor(dev.length * 2 / 3)], bk = r => { const v = rv(r); return v === null ? null : v < c1 ? 'low' : v < c2 ? 'mid' : 'high'; }; res.rvTerciles = { cuts: [r2(c1), r2(c2)] }; ['dev', 'conf'].forEach(pr => ['low', 'mid', 'high'].forEach(b => { const t = L0.filter(r => period(r[1]) === pr && bk(r) === b); res.rvTerciles[pr + '|' + b] = { n: t.length, avg01: t.length ? r2(mean(t.map(r => net(r[6], 0.01)))) : null }; })); }
  } catch (e) {}
  return res;
}
function verdict54(res) {
  const L = [];
  Object.keys(res).forEach(k => {
    if (k === 'rvTerciles') return;
    const v = res[k];
    if (k === 'L0') { L.push('L0 (live rules): pooled avg $' + v.pooled.avg01 + ' at $0.01, $' + v.pooled.avg03 + ' at $0.03 per leg, n=' + v.n); return; }
    if (v.verdict === 'NOT RUN') { L.push(k + ': NOT RUN. ' + v.note); return; }
    L.push(k + ': ' + v.verdict + (v.verdict === 'NOT SUPPORTED' ? ' (fails ' + Object.keys(v.crit).filter(c => !v.crit[c]).join(', ') + ')' : v.verdict === 'INCONCLUSIVE' ? ' (a cell has under 100 trades; descriptive only)' : '') + '; pooled delta per trade vs L0 $' + v.pooled.delta01 + ' (95% ' + JSON.stringify(v.pooled.ci95delta01) + '), n=' + v.n + '; absolute avg at $0.03: $' + v.pooled.avg03);
  });
  return L;
}

module.exports = async function studyOrbStopVol(ap, kset, opts) {
  opts = opts || {}; const kget = opts.kget;
  const sleep = ms => new Promise(r => setTimeout(r, ms)), gap = opts.gap === undefined ? 400 : opts.gap, iso = t => new Date(t).toISOString();
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const et = ms => { const p = {}; fmt.formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; }); return { day: p.year + '-' + p.month + '-' + p.day, min: (+p.hour % 24) * 60 + +p.minute }; };
  const sha = f => { try { return crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, '..', f))).digest('hex'); } catch (e) { return null; } };
  const KEY = opts.key || 'bt54', out = { started: iso(Date.now()), progress: 'starting', errs: 0, skipped: {}, n: {}, sess: {}, sip: {}, med: {}, rows: [], hashes: { spec: sha(SPEC), code: sha(SELF) } }, last = {};
  const skip = k => { out.skipped[k] = (out.skipped[k] || 0) + 1; };
  try { if (kget) { const pp = await kget(KEY + 'p'); if (pp && Array.isArray(pp.rows)) { out.rows = pp.rows; out.skipped = pp.skipped || {}; Object.assign(last, pp.last || {}); out.resumed = true; } } } catch (e) {}
  const progressSave = async () => { try { await kset(KEY + 'p', { progress: out.progress, errs: out.errs, skipped: out.skipped, last, rows: out.rows, at: iso(Date.now()) }); } catch (e) {} };
  const optBars = async (syms, start, end) => {
    const m = {}; let pt;
    do {
      const d = await ap('/v1beta1/options/bars', { symbols: syms.join(','), timeframe: '1Min', start: iso(start), end: iso(end), limit: 10000, page_token: pt });
      Object.keys(d.bars || {}).forEach(s => { (m[s] = m[s] || []).push(...d.bars[s].map(b => ({ t: Date.parse(b.t), o: b.o, c: b.c }))); });
      pt = d.next_page_token; await sleep(gap);
    } while (pt);
    return m;
  };
  const END = opts.to || '2026-11-12T00:00:00Z', FROM = (opts.from || '2024-03-01') + 'T00:00:00Z';
  const medAll = {};
  for (const SYM of (opts.syms || ['SPY', 'QQQ'])) {
    const days = {}; let tok;
    do {
      const d = await ap('/v2/stocks/' + SYM + '/bars', { timeframe: '5Min', start: FROM, end: END, feed: 'iex', limit: 10000, adjustment: 'split', page_token: tok });
      (d.bars || []).forEach(b => { const t = Date.parse(b.t), e = et(t); if (e.min < 570 || e.min >= 960) return; (days[e.day] = days[e.day] || []).push({ t, min: e.min, o: b.o, h: b.h, l: b.l, c: b.c }); });
      tok = d.next_page_token; await sleep(gap);
    } while (tok);
    // SIP volume (Q2 only). Any failure or an empty answer: VA and VB are NOT RUN for this symbol (no IEX fallback).
    const vol = {}; let sipOk = false;
    try {
      let vt, nb = 0;
      do {
        const d = await ap('/v2/stocks/' + SYM + '/bars', { timeframe: '5Min', start: FROM, end: END, feed: 'sip', limit: 10000, adjustment: 'split', page_token: vt });
        (d.bars || []).forEach(b => { const e = et(Date.parse(b.t)); if (e.min < 570 || e.min >= 960) return; (vol[e.day] = vol[e.day] || {})[e.min] = b.v; nb++; });
        vt = d.next_page_token; await sleep(gap);
      } while (vt);
      sipOk = nb >= 0.5 * 78 * Object.keys(days).length && nb > 0; // most sessions covered, else NOT RUN
    } catch (e) { out.sip[SYM] = 'error: ' + String(e && e.message || e).slice(0, 120); }
    if (sipOk) out.sip[SYM] = 'ok'; else if (!out.sip[SYM]) out.sip[SYM] = 'too few bars';
    const dayList = Object.keys(days).sort().filter(d => days[d].length >= 70 && days[d][0].min === 570 && days[d][1].min === 575 && days[d][2].min === 580);
    medAll[SYM] = sipOk ? slotMedians(vol, dayList.filter(d => d < '2026-01-01')) : null; out.med[SYM] = medAll[SYM];
    out.n[SYM] = { sessions: dayList.length, first: dayList[0], last: dayList[dayList.length - 1] };
    out.sess[SYM] = { dev: dayList.filter(d => d < '2026-01-01').length, conf: dayList.filter(d => d >= '2026-01-01').length };
    const pctOf = D => { const B = days[D], h = Math.max(B[0].h, B[1].h, B[2].h), l = Math.min(B[0].l, B[1].l, B[2].l); return (h - l) / B[0].o * 100; };
    let done = 0;
    for (const D of dayList) {
      if (last[SYM] && D <= last[SYM]) continue;
      const B = days[D], orH = Math.max(B[0].h, B[1].h, B[2].h), orL = Math.min(B[0].l, B[1].l, B[2].l), ymd = D.slice(2, 4) + D.slice(5, 7) + D.slice(8, 10);
      try {
        let plan = null;
        for (let k = 3; k + 2 < B.length - 1; k += 3) { if (B[k].min > 900) break; if (B[k + 2].min !== B[k].min + 10) { skip('gap in 15-minute candle'); break; } const c = B[k + 2].c, dir = c > orH ? 1 : c < orL ? -1 : 0; if (dir) { plan = { dir, k1: k + 3, kc: k }; break; } }
        if (!plan) skip('no breakout');
        else {
          plan.e = B[plan.k1].o; plan.tIn = B[plan.k1].t; plan.stop0 = plan.dir > 0 ? orL : orH; plan.R = Math.abs(plan.e - plan.stop0);
          plan.s = SYM + ymd + (plan.dir > 0 ? 'C' : 'P') + String(Math.round(plan.e) * 1000).padStart(8, '0');
          const ob = await optBars([plan.s], plan.tIn - 60000, B[B.length - 1].t + 5 * 60000), t = simAll(plan, B, ob[plan.s], orH, orL);
          if (t.skip) skip(t.skip);
          else {
            const vm = sipOk ? vol[D] : null, vT = vm ? candleVol(vm, B[plan.kc].min) : null, vO = vm ? candleVol(vm, 570) : null;
            out.rows.push([SYM, D, B[plan.k1].min, r2(pctOf(D)), r2(t.pin), t.rsn].concat(t.g.map(r2), [vT, vO, B[plan.kc].min]));
          }
        }
      } catch (e) { out.errs++; out.lastErr = SYM + ' ' + D + ' ' + String(e && e.message || e).slice(0, 160); await sleep(3000); continue; }
      last[SYM] = D; done++; if (done % 60 === 0) { out.progress = SYM + ' ' + done + ' of ' + dayList.length; await progressSave(); }
    }
  }
  out.progress = 'analysing'; await progressSave();
  out.analysis = analyze54(out.rows, medAll, out.sess); out.verdict = verdict54(out.analysis);
  // Control gate (spec): L0 re-simulated must match the saved bt27p L0 column per symbol and period (count within 3, average within $0.50 at $0.01).
  try {
    const p27 = kget ? await kget('bt27p') : null, ctl = { ok: null, cells: {} };
    if (p27 && Array.isArray(p27.rows)) {
      ctl.ok = true;
      Object.keys(out.analysis.L0.cells).forEach(k => {
        const [s, pr] = k.split('|'), ref = p27.rows.filter(r => r[0] === s && period(r[1]) === pr && r[6] !== null), mine = out.analysis.L0.cells[k];
        const refAvg = ref.length ? r2(mean(ref.map(r => net(r[6], 0.01)))) : null, ok = ref.length > 0 && Math.abs(ref.length - mine.n) <= 3 && Math.abs(refAvg - mine.avg01) <= 0.5;
        ctl.cells[k] = { bt27: { n: ref.length, avg: refAvg }, bt54: { n: mine.n, avg: mine.avg01 }, ok }; if (!ok) ctl.ok = false;
      });
    }
    out.control = ctl;
  } catch (e) { out.control = { ok: null, error: String(e && e.message || e) }; }
  out.verdictNote = out.control && out.control.ok === true ? 'Control reproduced bt27 L0: results usable. Judged at $0.01 per leg, $0.03 shown beside it. Five variants were tested at once (spec): a lone pass deserves suspicion.' : 'CONTROL NOT VERIFIED against bt27p: per the spec, report this plainly and treat every result as unverified.';
  out.progress = 'done'; out.done = iso(Date.now());
  return out;
};
Object.assign(module.exports, { planFor, gross, simAll, candleVol, slotMedians, analyze54, verdict54, VARS });
