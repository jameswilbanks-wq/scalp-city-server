/* bt44 (read-only; spec FROZEN 2026-12-04 before any run: docs/wheel-study-spec.md; James 2026-12-04: "yes, run 1,2,3 and push now"). Article-style wheel (cash-secured put -> assignment -> covered call -> called away) on SPY and QQQ, real Alpaca option trade prints.
   NOT TRADING: only READS Alpaca stock and option bars, writes kv bt44p (progress) and bt44 (once). Variants W0 article rules, W1 no new put below the 200-day average, W2 no 50% take-profit, W3 same-day re-entry after a delta stop. Benchmarks: hold 100 shares, cash.
   Prices are trade prints, not bid/ask: credits get -$0.03 and buybacks +$0.03 per fill (stress), plus $1.99 + $0.03 fee per option fill. Delta is Black-Scholes (1% rate, no dividends) from the print; early assignment and dividends are not modelled. */
'use strict';
const RATE = 0.01, SLIP = 0.03, FEE = 1.99 + 0.03, TRAIN_END = '2026-01-01', BAND = [0.20, 0.30], TARGET = 0.25, DTE_RANGE = [21, 35], DTE_TARGET = 28, TP = 0.5, DMULT = 2;
const VARS = ['W0', 'W1', 'W2', 'W3'], r2 = x => x === null || x === undefined || !isFinite(x) ? null : Math.round(x * 100) / 100, mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
const cdf = x => { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989423 * Math.exp(-x * x / 2), p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; };
function bs(type, S, K, T, v) { const sq = v * Math.sqrt(T), d1 = (Math.log(S / K) + (RATE + v * v / 2) * T) / sq, d2 = d1 - sq, df = Math.exp(-RATE * T); return type === 'P' ? { px: K * df * cdf(-d2) - S * cdf(-d1), delta: cdf(d1) - 1 } : { px: S * cdf(d1) - K * df * cdf(d2), delta: cdf(d1) }; }
function iv(type, px, S, K, T) { if (!(px > 0 && T > 0)) return null; const intr = type === 'P' ? Math.max(0, K * Math.exp(-RATE * T) - S) : Math.max(0, S - K * Math.exp(-RATE * T)); if (px < intr - 1e-6) return null; let lo = 0.01, hi = 3; if (bs(type, S, K, T, hi).px < px) return null; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (bs(type, S, K, T, m).px < px) lo = m; else hi = m; } return (lo + hi) / 2; }
const deltaOf = (type, px, S, K, T) => { const v = iv(type, px, S, K, T); return v === null ? null : bs(type, S, K, T, v).delta; };
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10), dow = d => new Date(d + 'T00:00:00Z').getUTCDay(), dte = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const fridays = day => { const out = []; for (let n = DTE_RANGE[0]; n <= DTE_RANGE[1]; n++) { const d = addDays(day, n); if (dow(d) === 5) out.push(d); } return out.sort((a, b) => Math.abs(dte(day, a) - DTE_TARGET) - Math.abs(dte(day, b) - DTE_TARGET)); };
const occ = (sym, exp, type, k) => sym + exp.slice(2, 4) + exp.slice(5, 7) + exp.slice(8, 10) + type + String(Math.round(k * 1000)).padStart(8, '0');
const sma = (a, n) => a.length >= n ? mean(a.slice(-n)) : null;
const bollUp = (a, n) => { if (a.length < n) return null; const w = a.slice(-n), m = mean(w); return m + 2 * Math.sqrt(mean(w.map(x => (x - m) * (x - m)))); };
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/* prov: { sessions: [day...], under: { day: {p10, close} }, chain(sym, day, when, exp, type, strikes) -> { strike: print|null }, daily(optionSym, day) -> print|null }.  Returns { daily: [[day, pnl]], ...counts }. */
async function simulate(sym, prov, variant, opts) {
  opts = opts || {}; const D = prov.sessions, first = opts.firstIdx || 0, closes = [], out = { sym, variant, daily: [], cycles: 0, assigned: 0, calledAway: 0, tpExits: 0, deltaExits: 0, expiredWorthless: 0, callCloses: 0, skips: {}, missingMarks: 0, fees: 0, events: [] };
  const skip = k => { out.skips[k] = (out.skips[k] || 0) + 1; };
  for (let i = 0; i < first; i++) closes.push(prov.under[D[i]].close);
  let cash = 0, shares = 0, cost = 0, opt = null, prevEq = 0;
  const fee = () => { cash -= FEE; out.fees += FEE; };
  const pick = async (day, when, type, minStrike) => {
    const S = when === 'close' ? prov.under[day].close : prov.under[day].p10;
    for (const exp of fridays(day)) {
      const ks = []; if (type === 'P') for (let k = Math.floor(S * 0.95); k <= Math.floor(S); k++) ks.push(k); else for (let k = Math.ceil(Math.max(minStrike, S)); k <= Math.ceil(S * 1.10); k++) ks.push(k);
      if (!ks.length) { skip('no strikes'); continue; }
      const pr = await prov.chain(sym, day, when, exp, type, ks), T = (dte(day, exp) + (when === 'close' ? 0 : 0.25)) / 365; let best = null, n = 0;
      ks.forEach(k => { const p = pr[k]; if (!(p > 0)) return; n++; const dl = deltaOf(type, p, S, k, T); if (dl === null) return; const a = Math.abs(dl); if (a < BAND[0] || a > BAND[1]) return; if (!best || Math.abs(a - TARGET) < Math.abs(best.a - TARGET)) best = { k, p, a, dl }; });
      if (best) return { exp, strike: best.k, print: best.p, d0: best.a, sym: occ(sym, exp, type, best.k), type };
      skip(type + ' ' + (n ? 'no strike in delta band' : 'no option prices'));
    }
    return null;
  };
  const open = async (day, when, type, minStrike) => { const c = await pick(day, when, type, minStrike); if (!c) return false; c.credit = c.print - SLIP; cash += c.credit * 100; fee(); c.mark = c.print; c.openDay = day; opt = c; out.cycles++; out.events.push([day, 'sell ' + type, c.strike, r2(c.credit)]); return true; };
  for (let i = first; i < D.length; i++) {
    const day = D[i], u = prov.under[day];
    if (!opt && !(opts.last && day > opts.last)) {
      if (shares === 0) { const s200 = sma(closes, 200); if (variant === 'W1' && (s200 === null || closes[closes.length - 1] < s200)) skip('below 200d average'); else await open(day, '10:00', 'P', 0); }
      else { const bb = bollUp(closes, 20); if (bb === null) skip('no bollinger'); else await open(day, '10:00', 'C', Math.max(bb, Math.ceil(cost))); }
    }
    if (opt) {
      const T = dte(day, opt.exp);
      if (day >= opt.exp || (i + 1 < D.length && D[i + 1] > opt.exp)) { // settle on the expiry session (or the last session before it)
        const itm = opt.type === 'P' ? u.close < opt.strike : u.close > opt.strike;
        if (itm && opt.type === 'P') { cash -= opt.strike * 100; shares = 100; cost = opt.strike - opt.credit; out.assigned++; out.events.push([day, 'assigned', opt.strike]); }
        else if (itm) { cash += opt.strike * 100; shares = 0; cost = 0; out.calledAway++; out.events.push([day, 'called away', opt.strike]); }
        else { out.expiredWorthless++; if (opt.type === 'C') cost -= opt.credit; }
        opt = null;
      } else {
        const p = await prov.daily(opt.sym, day); let mk = opt.mark; if (p > 0) mk = p; else out.missingMarks++;
        opt.mark = mk; const dl = deltaOf(opt.type, mk, u.close, opt.strike, T), hitTp = variant !== 'W2' && mk <= TP * opt.print + 1e-9, hitD = dl !== null && Math.abs(dl) >= DMULT * opt.d0;
        if (p > 0 && (hitTp || hitD)) {
          cash -= (mk + SLIP) * 100; fee(); if (opt.type === 'C') { out.callCloses++; cost -= opt.credit - (mk + SLIP); } hitTp ? out.tpExits++ : out.deltaExits++; out.events.push([day, hitTp ? 'take profit' : 'delta stop', opt.strike, r2(mk)]);
          const wasP = opt.type === 'P'; opt = null;
          if (variant === 'W3' && hitD && !hitTp) { if (wasP) await open(day, 'close', 'P', 0); else { const bb = bollUp(closes, 20); if (bb !== null) await open(day, 'close', 'C', Math.max(bb, Math.ceil(cost))); } }
        }
      }
    }
    const eq = cash + shares * u.close - (opt ? opt.mark * 100 : 0); out.daily.push([day, eq - prevEq]); prevEq = eq; closes.push(u.close);
  }
  out.endShares = shares; out.endCash = r2(cash); out.endEq = prevEq; return out;
}
function analyze(runs, bench, days, opts) {
  opts = opts || {}; const reps = opts.reps || 4000, res = {}; const idx = {}; days.forEach((d, i) => { idx[d] = i; });
  const stat = (arr, ds) => { const v = []; ds.forEach(d => { if (arr[d] !== undefined) v.push(arr[d]); }); const srt = v.slice().sort((a, b) => a - b); let cum = 0, pk = 0, dd = 0; v.forEach(x => { cum += x; pk = Math.max(pk, cum); dd = Math.max(dd, pk - cum); });
    return { days: v.length, avgDay: r2(mean(v)), total: r2(v.reduce((s, x) => s + x, 0)), worstDay: r2(srt[0]), maxDrawdown: r2(dd) }; };
  const split = (arr, ds) => ({ all: stat(arr, ds), train: stat(arr, ds.filter(d => d < TRAIN_END)), lock: stat(arr, ds.filter(d => d >= TRAIN_END)) });
  const hold = {}; bench.forEach(([d, p]) => { hold[d] = p; }); const hk = 'hold ' + ((runs[0] && runs[0].sym) || ''); res[hk] = split(hold, days);
  runs.forEach(r => { const m = {}; r.daily.forEach(([d, p]) => { m[d] = p; }); const s = split(m, days), diff = days.map(d => (m[d] || 0) - (hold[d] || 0)), R = rng(44), bs_ = [];
    for (let k = 0; k < reps; k++) { let t = 0; for (let j = 0; j < diff.length; j++) t += diff[(R() * diff.length) | 0]; bs_.push(t / diff.length); } bs_.sort((a, b) => a - b);
    res[r.variant + ' ' + r.sym] = { stats: s, vsHoldAvgDay: r2(mean(diff)), vsHoldCI95: [r2(bs_[Math.floor(reps * 0.025)]), r2(bs_[Math.floor(reps * 0.975)])], cycles: r.cycles, assigned: r.assigned, calledAway: r.calledAway, tpExits: r.tpExits, deltaExits: r.deltaExits, expiredWorthless: r.expiredWorthless, callCloses: r.callCloses, skips: r.skips, missingMarks: r.missingMarks, fees: r2(r.fees), endShares: r.endShares, events: r.events.slice(0, 80) }; });
  return res;
}
module.exports = async function studyWheel(ap, rh, Engine, kset, opts) {
  opts = opts || {}; const sleep = ms => new Promise(r => setTimeout(r, ms)), gap = opts.gap === undefined ? 400 : opts.gap, iso = t => new Date(t).toISOString(), KEY = opts.key || 'bt44';
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const et = ms => { const p = {}; fmt.formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; }); return { day: p.year + '-' + p.month + '-' + p.day, min: (+p.hour % 24) * 60 + +p.minute }; };
  const out = { started: iso(Date.now()), progress: 'starting', errs: 0, spec: 'docs/wheel-study-spec.md', runs: {}, n: {} }, lastDay = opts.lastDay || '2026-12-01', from = opts.from || '2024-03-15';
  const save = async () => { try { await kset(KEY + 'p', { progress: out.progress, errs: out.errs, n: out.n, runs: out.runs, at: iso(Date.now()) }); } catch (e) {} };
  const optBars = async (syms, start, end, tf) => { const m = {}; let pt; for (let i = 0; i < syms.length; i += 90) { do { let d; try { d = await ap('/v1beta1/options/bars', { symbols: syms.slice(i, i + 90).join(','), timeframe: tf, start: iso(start), end: iso(end), limit: 10000, page_token: pt }); } catch (e) { out.errs++; pt = undefined; break; } Object.keys(d.bars || {}).forEach(s => { (m[s] = m[s] || []).push(...d.bars[s].map(b => ({ t: Date.parse(b.t), c: b.c }))); }); pt = d.next_page_token; await sleep(gap); } while (pt); pt = undefined; } return m; };
  const pxAt = (arr, t, maxAgeMin) => { if (!arr) return null; let a = -1; for (let i = 0; i < arr.length; i++) { if (arr[i].t <= t) a = i; else break; } return a >= 0 && t - arr[a].t <= maxAgeMin * 60000 ? arr[a].c : null; };
  for (const SYM of (opts.syms || ['SPY', 'QQQ'])) {
    try {
      out.progress = SYM + ' loading underlying'; await save(); const bars = {}; let tok;
      do { const d = await ap('/v2/stocks/' + SYM + '/bars', { timeframe: '5Min', start: '2023-03-01T00:00:00Z', end: opts.to || iso(Date.now() - 20 * 60000), feed: 'iex', limit: 10000, adjustment: 'split', page_token: tok });
        (d.bars || []).forEach(b => { const t = Date.parse(b.t), e = et(t); if (e.min < 570 || e.min >= 960) return; (bars[e.day] = bars[e.day] || []).push({ t, min: e.min, c: b.c }); }); tok = d.next_page_token; await sleep(gap); } while (tok);
      const sessions = Object.keys(bars).sort().filter(d => bars[d].length >= 70 && bars[d][0].min === 570 && d <= lastDay), under = {};
      sessions.forEach(d => { const B = bars[d], b10 = B.find(x => x.min === 595); under[d] = { p10: b10 ? b10.c : B[0].c, close: B[B.length - 1].c }; });
      const firstIdx = sessions.findIndex(d => d >= from), days = sessions.slice(firstIdx);
      const cache1 = {}, cacheD = {};
      const prov = { sessions, under,
        chain: async (sym, day, when, exp, type, strikes) => { const syms = strikes.map(k => occ(sym, exp, type, k)), key = day + when + exp + type + strikes[0] + '_' + strikes.length; if (cache1[key]) return cache1[key]; const res = {};
          if (when === 'close') { for (const k of strikes) res[k] = await prov.daily(occ(sym, exp, type, k), day); } else { const t0 = Date.parse(day + 'T00:00:00Z') + 12 * 3600e3, ob = await optBars(syms, t0, t0 + 14 * 3600e3, '1Min'); const tt = (() => { for (let m = 0; m < 30; m++) { const e = et(t0 + m * 3600e3 / 2); if (e.day === day && e.min >= 600) return t0 + m * 3600e3 / 2; } return t0 + 8 * 3600e3; })(); strikes.forEach((k, j) => { res[k] = pxAt(ob[syms[j]], tt, 5); }); }
          cache1[key] = res; return res; },
        daily: async (osym, day) => { if (!cacheD[osym]) { const m = {}, exp = '20' + osym.slice(SYM.length, SYM.length + 6).replace(/(..)(..)(..)/, '$1-$2-$3'), ob = await optBars([osym], Date.parse(from + 'T00:00:00Z'), Date.parse(exp + 'T00:00:00Z') + 2 * 864e5, '1Day'); (ob[osym] || []).forEach(b => { m[et(b.t + 6 * 3600e3).day] = b.c; }); cacheD[osym] = m; } return cacheD[osym][day] || null; } };
      const base = under[days[0]].p10, bench = days.map((d, i) => [d, 100 * (under[d].close - (i ? under[days[i - 1]].close : base))]), runs = [];
      out.n[SYM] = { sessions: days.length, first: days[0], last: days[days.length - 1] };
      for (const v of VARS) { out.progress = SYM + ' ' + v; await save(); const r = await simulate(SYM, prov, v, { firstIdx }); runs.push(r); out.runs[SYM + ' ' + v + ' (partial)'] = { cycles: r.cycles, assigned: r.assigned, errsSoFar: out.errs }; await save(); }
      Object.assign(out.runs, analyze(runs, bench, days, { reps: opts.reps }));
    } catch (e) { out.errs++; out.runs[SYM + ' error'] = String(e && e.message || e).slice(0, 200); }
  }
  out.progress = 'done'; out.finished = iso(Date.now()); return out;
};
Object.assign(module.exports, { simulate, analyze, bs, iv, deltaOf, fridays, occ, bollUp, sma, pickBand: BAND });
