/* AUTO book, Stage 1: stock history (docs/auto-trade-spec.md section 8). RESEARCH ONLY: pure functions, no network, no env, no orders, no kv. Result unit: underlying move in basis points in the trade direction, minus an assumed cost. Option prices are NOT modelled. */
'use strict';
const { computeSignals } = require('../src/signals.js');
const LX = require('../src/levels_ext.js');
const SIG = require('./study_sig.js');
const R = require('../src/auto_rules.js');

const OPEN = 570, CLOSE = 960, WARM_DAYS = 5, WIN_DAYS = 3, COST = 1.0, COSTS = [0.3, 1.0, 2.0], DRAWS = 500, BOOT = 2000;
const PERIODS = [{ key: 'older', from: '2016-01-01', to: '2023-12-31' }, { key: 'recent', from: '2024-01-01', to: '2026-11-25' }];

/* ---------- one symbol: per session the levels (from earlier data only, plus today's 9:30-10:00 range) and the signal state of every completed bar ---------- */
function buildSym(P, opts) {
  opts = opts || {}; const { bars, days, closeMin } = P, out = {}, hist = [];
  const summary = D => { let h = -Infinity, l = Infinity; for (let i = D.start; i <= D.end; i++) { if (bars[i].h > h) h = bars[i].h; if (bars[i].l < l) l = bars[i].l; } return { day: D.day, h, l, c: bars[D.end].c, o: bars[D.start].o }; };
  const prevGroup = (keyOf, day) => { const cur = keyOf(day); let k = null; for (let i = hist.length - 1; i >= 0; i--) { const x = keyOf(hist[i].day); if (x < cur) { k = x; break; } } if (k === null) return null; let h = -Infinity, l = Infinity; for (let i = hist.length - 1; i >= 0; i--) { const x = keyOf(hist[i].day); if (x < k) break; if (x === k) { h = Math.max(h, hist[i].h); l = Math.min(l, hist[i].l); } } return { h, l }; };
  for (let di = 0; di < days.length; di++) {
    const D = days[di];
    if (di >= Math.max(WARM_DAYS, WIN_DAYS)) {
      const pd = hist[hist.length - 1], pw = prevGroup(LX.weekStart, D.day), pm = prevGroup(LX.monthStart, D.day);
      if (pd && pw && pm) {
        const PD = days[di - 1], vp = LX.volProfile(bars.slice(PD.start, PD.end + 1), PD.day, closeMin[PD.day] || CLOSE);
        const day = bars.slice(D.start, D.end + 1), or = day.filter(b => b.min >= OPEN && b.min < 600);
        const lv = { pdh: pd.h, pdl: pd.l, pdc: pd.c, pwh: pw.h, pwl: pw.l, pmh: pm.h, pml: pm.l, poc: vp && vp.poc, vah: vp && vp.vah, val: vp && vp.val, orh: or.length >= 20 ? Math.max.apply(null, or.map(b => b.h)) : null, orl: or.length >= 20 ? Math.min.apply(null, or.map(b => b.l)) : null };
        const from = days[di - WIN_DAYS].start, st = day.map((b, k) => { if (b.min < 599) return null; const s = computeSignals(bars.slice(from, D.start + k + 1), { index: true, now: b.t + 90000 }); return { dir: s.grp.dir, n: s.grp.n, ext: s.grp.ext }; });
        out[D.day] = makeDay(D.day, closeMin[D.day] || CLOSE, day, st, R.levelList(lv));
        if (opts.keepLevels) out[D.day].lv = lv;
      }
    }
    hist.push(summary(D));
  }
  return out;
}
/* i indexes the bar that would be filled at its open; the decision bar is i-1 and the one before it is i-2 */
function makeDay(day, close, bars, st, levels) {
  const T = R.times(close), at = new Array(CLOSE - OPEN).fill(-1), elig = [], real = [];
  bars.forEach((b, i) => { at[b.min - OPEN] = i; const j = i - 1, ok = j >= 1 && !!st[j] && !!st[j - 1] && bars[j].min >= R.K.FROM && b.min <= T.lastEntry; elig.push(ok); real.push(ok ? R.trigger(st[j - 1].dir, st[j]) : 0); });
  return { day, close, flat: T.flat, bars, st, levels, at, elig, real };
}

/* ---------- one day, both symbols together. trig(sym, dayObj, i) is called on EVERY eligible bar and returns {side, n} or null ---------- */
function simDay(date, objs, trig, trades, skips) {
  const day = R.newDay(), syms = R.K.SYMS.filter(s => objs[s]);
  const close = (sym, px, min, reason) => {
    const tr = day.open[sym], gross = tr.side * (px / tr.entry - 1) * 1e4;
    trades.push({ day: date, sym, side: tr.side, inMin: tr.min0, outMin: min, entry: tr.entry, exit: px, gross, reason, stopBp: tr.S / tr.entry * 1e4, room: tr.room === Infinity ? null : tr.room });
    day.open[sym] = null; day.lastExit[sym] = min; if (gross - COST < 0) day.losses++;
  };
  for (let m = OPEN; m < CLOSE; m++) {
    const idx = {}; syms.forEach(s => { const i = objs[s].at[m - OPEN]; if (i >= 0) idx[s] = i; });
    // 1. exits that act at this bar's open
    for (const s of syms) {
      const tr = day.open[s]; if (!tr || idx[s] === undefined) continue;
      const o = objs[s], i = idx[s], b = o.bars[i], j = i - 1;
      if (m >= o.flat) close(s, b.o, m, 'time');
      else if (j >= 1 && o.st[j] && o.st[j - 1] && tr.min0 <= o.bars[j].min && R.flipped(tr.side, o.st[j - 1].dir, o.st[j].dir)) close(s, b.o, m, 'trend flip');
      else if (R.noProgress(tr, m)) close(s, b.o, m, 'no progress');
    }
    // 2. entries at this bar's open
    const cands = [];
    for (const s of syms) {
      if (idx[s] === undefined) continue; const o = objs[s], i = idx[s]; if (!o.elig[i]) continue;
      const c = trig(s, o, i); if (!c || !c.side) continue;
      const px = o.bars[i].o, p = R.plan(c.side, px, o.levels);
      if (!p.ok) { skips[p.why] = (skips[p.why] || 0) + 1; continue; }
      cands.push({ sym: s, side: c.side, n: c.n, room: p.room, p, px });
    }
    cands.sort(R.rank);
    for (const c of cands) { const why = R.blocked(day, c.sym, m); if (why) { skips[why] = (skips[why] || 0) + 1; continue; } day.open[c.sym] = R.openTrade(c.side, c.px, c.p, m); day.entries++; }
    // 3. the stop against this bar, then the best price and ratchet (a new stop applies from the next bar)
    for (const s of syms) {
      const tr = day.open[s]; if (!tr || idx[s] === undefined) continue;
      const b = objs[s].bars[idx[s]], worst = tr.side === 1 ? b.l : b.h, best = tr.side === 1 ? b.h : b.l;
      if (R.stopHit(tr, worst)) close(s, R.stopHit(tr, b.o) ? b.o : tr.stop, m, 'stop'); else R.advance(tr, best);
    }
  }
  for (const s of syms) if (day.open[s]) { const o = objs[s], b = o.bars[o.bars.length - 1]; close(s, b.c, b.min, 'time'); } // bars missing at the end of the day
}
function simulate(dates, data, trig) {
  const trades = [], skips = {};
  for (const d of dates) { const objs = {}; for (const s of R.K.SYMS) if (data[s] && data[s][d]) objs[s] = data[s][d]; simDay(d, objs, trig, trades, skips); }
  return { trades, skips };
}
const realTrig = (s, o, i) => o.real[i] ? { side: o.real[i], n: o.st[i - 1].n } : null;

/* ---------- random control: same bars, levels, stop, exits and limits; only the trigger is random, at the real frequency and call share per symbol ---------- */
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function rates(dates, data) {
  const out = {};
  for (const s of R.K.SYMS) { let el = 0, n = 0, up = 0; for (const d of dates) { const o = data[s] && data[s][d]; if (!o) continue; for (let i = 0; i < o.bars.length; i++) if (o.elig[i]) { el++; if (o.real[i]) { n++; if (o.real[i] === 1) up++; } } } out[s] = { eligible: el, triggers: n, p: el ? n / el : 0, upShare: n ? up / n : 0.5 }; }
  return out;
}
const randomTrig = (rt, rand) => s => { const a = rand(), b = rand(); return a < rt[s].p ? { side: b < rt[s].upShare ? 1 : -1, n: 3 } : null; };

/* ---------- summaries ---------- */
const sum = a => a.reduce((x, y) => x + y, 0), mean = a => a.length ? sum(a) / a.length : 0, r2 = x => Math.round(x * 100) / 100;
const pctile = (sorted, p) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * sorted.length)))] : NaN;
function summarize(trades, dates, cost) {
  const byDay = {}; dates.forEach(d => { byDay[d] = 0; }); const nets = trades.map(t => t.gross - cost); trades.forEach((t, k) => { byDay[t.day] += nets[k]; });
  const dv = dates.map(d => byDay[d]); let run = 0, worstRun = 0; trades.slice().sort((a, b) => a.day === b.day ? a.outMin - b.outMin : a.day < b.day ? -1 : 1).forEach(t => { if (t.gross - cost < 0) { run++; worstRun = Math.max(worstRun, run); } else run = 0; });
  const wins = nets.filter(x => x > 0), losses = nets.filter(x => x < 0), noBest = nets.slice().sort((a, b) => b - a).slice(5);
  return { days: dates.length, trades: trades.length, tradesPerDay: r2(trades.length / (dates.length || 1)), meanPerDay: r2(mean(dv)), meanPerTrade: r2(mean(nets)), meanGrossPerTrade: r2(mean(trades.map(t => t.gross))), totalBp: r2(sum(nets)), winPct: r2(nets.length ? wins.length / nets.length * 100 : 0), avgWin: r2(mean(wins)), avgLoss: r2(mean(losses)), worstDay: r2(dv.length ? Math.min.apply(null, dv) : 0), bestDay: r2(dv.length ? Math.max.apply(null, dv) : 0), longestLosingRun: worstRun, meanPerTradeWithoutBest5: r2(mean(noBest)) };
}
function bootstrapPerDay(trades, dates, cost, draws, seed) {
  const byDay = {}; dates.forEach(d => { byDay[d] = 0; }); trades.forEach(t => { byDay[t.day] += t.gross - cost; }); const v = dates.map(d => byDay[d]), rand = rng(seed), m = [];
  for (let b = 0; b < draws; b++) { let s = 0; for (let k = 0; k < v.length; k++) s += v[(rand() * v.length) | 0]; m.push(s / v.length); }
  m.sort((a, b) => a - b); return [r2(pctile(m, 0.025)), r2(pctile(m, 0.975))];
}
const group = (trades, key, cost) => { const g = {}; trades.forEach(t => { const k = key(t); (g[k] = g[k] || []).push(t.gross - cost); }); const o = {}; Object.keys(g).sort().forEach(k => { o[k] = { n: g[k].length, mean: r2(mean(g[k])), total: r2(sum(g[k])), winPct: r2(g[k].filter(x => x > 0).length / g[k].length * 100) }; }); return o; };

function run(data, opts) {
  opts = opts || {}; const draws = opts.draws === undefined ? DRAWS : opts.draws, periods = opts.periods || PERIODS;
  const all = Array.from(new Set([].concat.apply([], R.K.SYMS.map(s => Object.keys(data[s] || {}))))).sort(), out = { cost: COST, draws, periods: {} };
  periods.forEach((per, pi) => {
    const dates = all.filter(d => d >= per.from && d <= per.to); if (!dates.length) return;
    const sim = simulate(dates, data, realTrig), rt = rates(dates, data), rnd = [], rndDay = [], rndN = [];
    for (let k = 0; k < draws; k++) { const x = simulate(dates, data, randomTrig(rt, rng(1000 + k + 100000 * pi))).trades, nets = x.map(t => t.gross - COST); rnd.push(mean(nets)); rndDay.push(sum(nets) / dates.length); rndN.push(x.length); if (opts.log && (k + 1) % 50 === 0) opts.log(per.key + ': random run ' + (k + 1) + ' of ' + draws); }
    rnd.sort((a, b) => a - b); rndDay.sort((a, b) => a - b);
    const main = summarize(sim.trades, dates, COST), real = mean(sim.trades.map(t => t.gross - COST));
    const random = draws ? { meanPerTrade: { p025: r2(pctile(rnd, 0.025)), p50: r2(pctile(rnd, 0.5)), p975: r2(pctile(rnd, 0.975)) }, meanPerDayP50: r2(pctile(rndDay, 0.5)), avgTrades: Math.round(mean(rndN)), shareBeatingReal: r2(rnd.filter(x => x >= real).length / rnd.length) } : null;
    out.periods[per.key] = { from: dates[0], to: dates[dates.length - 1], combined: main, ci95PerDay: bootstrapPerDay(sim.trades, dates, COST, BOOT, 7 + pi), costs: COSTS.map(c => ({ cost: c, meanPerDay: summarize(sim.trades, dates, c).meanPerDay, meanPerTrade: summarize(sim.trades, dates, c).meanPerTrade })), bySym: group(sim.trades, t => t.sym, COST), bySide: group(sim.trades, t => t.side === 1 ? 'call side' : 'put side', COST), byReason: group(sim.trades, t => t.reason, COST), byYear: group(sim.trades, t => t.day.slice(0, 4), COST), skips: sim.skips, rates: rt, random,
      passA: main.meanPerDay > 0, passB: !!random && real > pctile(rnd, 0.975) };
    if (opts.keepTrades) out.periods[per.key].tradeRows = sim.trades;
  });
  const ps = Object.keys(out.periods).map(k => out.periods[k]); out.pass = ps.length === periods.length && ps.every(p => p.passA && p.passB);
  return out;
}
module.exports = { buildSym, makeDay, simDay, simulate, realTrig, randomTrig, rates, rng, summarize, run, prep: SIG.prep, PERIODS, COST, DRAWS };
