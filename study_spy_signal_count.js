/* bt45 (read-only; spec FROZEN 2026-12-04 before any data: docs/scalper-signal-count-spec.md; James 2026-12-04: "yes, but the point of the scalper is to trade maybe 20 times per session day. 0 is unacceptable."). Counts how often the frozen SPY scalper signal fires, how many could become trades, and what the entry price gate and the live engine's halt-on-missing-bar rule cost. NOT TRADING: reads Alpaca SPY 1-minute bars and 0DTE option 1-minute trade bars, writes kv bt45 once. */
'use strict';
const WIN = [585, 690], HALT_TO = 695, HOLD = 4, COOL = 3, CAPN = 6, GATES = { frozen: 147.7, ssc2: 297.7 }, TRAIN_END = '2026-01-01', HIST = 6;
const r2 = x => x === null || x === undefined || !isFinite(x) ? null : Math.round(x * 100) / 100, mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null, median = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
// bars: [{ m: bar END minute (ET), c, h, l, v }]. Returns { signals: [{ m, side, close, strike }], gap: first missing/invalid minute (571..695) or null }. Mirrors spy_scalper.py / spy_scalp_paper.js.
function signalsForDay(bars) {
  const by = new Map(bars.map(b => [b.m, b])), hist = [], out = []; let gv = 0, wv = 0, gap = null;
  for (let m = 571; m <= HALT_TO; m++) {
    const b = by.get(m); if (!b || ![b.c, b.h, b.l, b.v].every(Number.isFinite) || !(b.l > 0 && b.l <= b.c && b.c <= b.h && b.v > 0)) { gap = m; break; }
    gv += b.v; wv += (b.h + b.l + b.c) / 3 * b.v; const vwap = wv / gv;
    if (hist.length === HIST && m >= WIN[0] && m < WIN[1]) {
      const [pc, ph, pl, pv] = hist[HIST - 1], rising = vwap > hist[0][3], falling = vwap < hist[0][3]; let side = null;
      if (rising && pl <= pv && pv <= pc && b.c > Math.max(ph, vwap)) side = 'C'; if (falling && pc <= pv && pv <= ph && b.c < Math.min(pl, vwap)) side = 'P';
      if (side) out.push({ m, side, close: b.c, strike: Math.floor(b.c + 0.5) });
    }
    hist.push([b.c, b.h, b.l, vwap]); if (hist.length > HIST) hist.shift();
  }
  return { signals: out, gap };
}
// A trade occupies HOLD minutes then COOL minutes of cooldown (lower bound on trades: real exits can be earlier). cap = max trades a day (Infinity for none).
function sequence(sigs, cap) { let busy = -1, n = 0; sigs.forEach(s => { if (n < cap && s.m >= busy) { n++; busy = s.m + HOLD + COOL; } }); return n; }
const dist = a => { const d = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, '6+': 0 }; a.forEach(x => { d[x >= 6 ? '6+' : x]++; }); return d; };
// rows: [{ day, gap, sigs: [{ m, side, px: option print dollars|null }] }]
function analyze(rows) {
  const stat = rs => { const raw = rs.map(r => r.sigs.length), out = { sessions: rs.length, rawMean: r2(mean(raw)), rawMedian: median(raw), zeroShare: r2(raw.filter(x => x === 0).length / (rs.length || 1)), rawDist: dist(raw), rawMax: Math.max(0, ...raw), gapDays: rs.filter(r => r.gap).length };
    const seq = (f, cap) => rs.map(r => sequence(r.sigs.filter(f), cap));
    out.seqCap6 = { mean: r2(mean(seq(() => true, CAPN))), dist: dist(seq(() => true, CAPN)) }; const un = seq(() => true, Infinity); out.seqNoCap = { mean: r2(mean(un)), max: Math.max(0, ...un), daysAtLeast20: un.filter(x => x >= 20).length };
    Object.keys(GATES).forEach(g => { const pass = s => s.px !== null && s.px * 100 <= GATES[g]; const a6 = seq(pass, CAPN), an = seq(pass, Infinity); out['gate_' + g] = { signalsPassing: rs.reduce((n, r) => n + r.sigs.filter(pass).length, 0), tradeablePerDayCap6: r2(mean(a6)), dist6: dist(a6), tradeablePerDayNoCap: r2(mean(an)), daysWithZeroCap6: a6.filter(x => x === 0).length }; });
    const all = rs.reduce((a, r) => a.concat(r.sigs), []); out.signalsTotal = all.length; out.noOptionPrint = all.filter(s => s.px === null).length;
    out.priceMedian = r2(median(all.filter(s => s.px !== null).map(s => s.px))); out.byHour = [9, 10, 11].map(h => { const x = all.filter(s => Math.floor(s.m / 60) === h && s.px !== null); return { hour: h, n: x.length, medianPx: r2(median(x.map(s => s.px))), passFrozen: x.filter(s => s.px * 100 <= GATES.frozen).length, passSsc2: x.filter(s => s.px * 100 <= GATES.ssc2).length }; }); return out; };
  return { all: stat(rows), train: stat(rows.filter(r => r.day < TRAIN_END)), lock: stat(rows.filter(r => r.day >= TRAIN_END)), gapSample: rows.filter(r => r.gap).slice(0, 15).map(r => [r.day, r.gap]) };
}
module.exports = async function studySpySignalCount(ap, rh, Engine, kset, opts) {
  opts = opts || {}; const sleep = ms => new Promise(r => setTimeout(r, ms)), gap = opts.gap === undefined ? 500 : opts.gap, iso = t => new Date(t).toISOString();
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const et = ms => { const p = {}; fmt.formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; }); return { day: p.year + '-' + p.month + '-' + p.day, min: (+p.hour % 24) * 60 + +p.minute }; };
  const out = { started: iso(Date.now()), spec: 'docs/scalper-signal-count-spec.md', errs: 0 }, bars = {}; let tok;
  do { const d = await ap('/v2/stocks/SPY/bars', { timeframe: '1Min', start: (opts.from || '2024-03-01') + 'T00:00:00Z', end: opts.to || '2026-12-02T00:00:00Z', feed: 'iex', limit: 10000, adjustment: 'split', page_token: tok });
    (d.bars || []).forEach(b => { const e = et(Date.parse(b.t)), m = e.min + 1; if (e.min < 570 || m > HALT_TO) return; (bars[e.day] = bars[e.day] || []).push({ m, c: b.c, h: b.h, l: b.l, v: b.v }); }); tok = d.next_page_token; await sleep(gap); } while (tok);
  const days = Object.keys(bars).sort().filter(d => d <= (opts.lastDay || '2026-12-01')), rows = []; out.sessionsSeen = days.length;
  for (const day of days) {
    const r = signalsForDay(bars[day]), sigs = r.signals.map(s => ({ m: s.m, side: s.side, strike: s.strike, px: null })); let ob = {};
    if (sigs.length) { const syms = [...new Set(sigs.map(s => 'SPY' + day.slice(2, 4) + day.slice(5, 7) + day.slice(8, 10) + s.side + String(s.strike * 1000).padStart(8, '0')))], t0 = Date.parse(day + 'T13:00:00Z'), t1 = Date.parse(day + 'T18:00:00Z');
      try { let pt; do { const d = await ap('/v1beta1/options/bars', { symbols: syms.join(','), timeframe: '1Min', start: iso(t0), end: iso(t1), limit: 10000, page_token: pt }); Object.keys(d.bars || {}).forEach(k => { (ob[k] = ob[k] || []).push(...d.bars[k].map(b => ({ m: et(Date.parse(b.t)).min, o: b.o }))); }); pt = d.next_page_token; await sleep(gap); } while (pt); } catch (e) { out.errs++; }
      sigs.forEach(s => { const k = 'SPY' + day.slice(2, 4) + day.slice(5, 7) + day.slice(8, 10) + s.side + String(s.strike * 1000).padStart(8, '0'), b = (ob[k] || []).filter(x => x.m >= s.m && x.m <= s.m + 3).sort((a, c) => a.m - c.m)[0]; s.px = b ? b.o : null; }); }
    rows.push({ day, gap: r.gap, sigs });
  }
  Object.assign(out, analyze(rows)); out.finished = iso(Date.now()); return out;
};
Object.assign(module.exports, { signalsForDay, sequence, analyze, dist });
