/* bt64, ORB absorption with the looser flag (docs/orb-absorption-v2-spec.md, FROZEN 2026-12-09; James: "freeze bt64 and build it"). READ-ONLY: GET bars only, no orders, no live change.
   Reuses studies/study_orb_discovery.js (C0, H1, H2) with the range limit at 1.0x (bt62 used 0.5x). H1' = H1, H2' = H2 here; hypotheses H3-H5 are computed but not reported.
   Development = SPY and QQQ 1-minute regular-session IEX bars 2018-01 to 2020-12, fetched on Render (no local keys) and run once -> kv bt64d. Seen = cached 2021-2026, run locally -> harness_local/bt64_seen.json.
   Pass rule (frozen): dev beats C0 AND P(no better) < 0.05/2 AND seen same sign; fewer than 100 trades in a period = "too few to judge". Seed 64646. */
'use strict';
const D = require('./study_orb_discovery.js');
const RL = 1.0, SEED = 64646, DRAWS = 10000, HY = ['H1', 'H2'], THR = 0.05 / 2, MINTR = 100;
const DEV = ['2018-01-01', '2020-12-31'], DEV_PARTS = { '2018-2019': ['2018-01-01', '2019-12-31'], '2020': ['2020-01-01', '2020-12-31'] }, SEEN = ['2021-01-01', '2026-11-30'];
const ETF = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
function etParts(iso) { const o = {}; ETF.formatToParts(new Date(iso)).forEach(p => { o[p.type] = p.value; }); return { d: o.year + '-' + o.month + '-' + o.day, m: (+o.hour) * 60 + (+o.minute) }; }
// Alpaca bars [{t,o,h,l,c,v}] -> { 'YYYY-MM-DD': [{m,o,h,l,c,v}] } regular session only (09:30-15:59 ET)
function toDays(bars) { const out = {}; for (const b of bars) { const p = etParts(b.t); if (p.m < 570 || p.m > 959) continue; (out[p.d] || (out[p.d] = [])).push({ m: p.m, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }); } return out; }
async function fetchSym(ap, sym, start, end, pace) {
  const bars = []; let tok = '';
  for (let i = 0; i < 400; i++) {
    const d = await ap('/v2/stocks/bars', { symbols: sym, timeframe: '1Min', start, end, feed: 'iex', limit: 10000, adjustment: 'raw', sort: 'asc', page_token: tok || undefined });
    ((d.bars && d.bars[sym]) || []).forEach(b => bars.push(b)); tok = d.next_page_token || ''; if (pace) await new Promise(r => setTimeout(r, pace)); if (!tok) break;
  }
  return bars;
}
function evalPeriod(rows, P, seed) { return D.evaluate(rows, P, DRAWS, seed, HY); }
function judge(res) { const o = {}; HY.forEach(h => { const x = res[h]; o[h] = { trades: x.trades, avgRPerDay: x.avgRPerDay, c0AvgRPerDay: res.C0.avgRPerDay, diffPerDay: x.diffPerDay, pNotBetter: x.pNotBetter, tooFew: x.trades < MINTR }; }); return o; }
// Development, run on Render: fetch per symbol, compute rows, free memory.
async function runDev(ap, pace) {
  const rows = {}, counts = {};
  for (const sym of ['SPY', 'QQQ']) { const bars = await fetchSym(ap, sym, '2018-01-01T00:00:00Z', '2021-01-01T00:00:00Z', pace); const days = toDays(bars); counts[sym] = { bars: bars.length, days: Object.keys(days).length }; rows[sym] = D.perSymbol(days, { rl: RL }); }
  const all = evalPeriod(rows, DEV, SEED), out = { spec: 'docs/orb-absorption-v2-spec.md', ran: new Date().toISOString(), rl: RL, counts, dev: judge(all), devDays: all.days, parts: {} };
  for (const k of Object.keys(DEV_PARTS)) { const r = evalPeriod(rows, DEV_PARTS[k], SEED); out.parts[k] = Object.assign({ days: r.days }, judge(r)); }
  return out;
}
// Seen, run locally on the cache: data = { SPY: {date: bars}, QQQ: {...} } for 2021-2026.
function runSeen(data) { const rows = {}; Object.keys(data).forEach(s => { rows[s] = D.perSymbol(data[s], { rl: RL }); }); const r = evalPeriod(rows, SEEN, SEED + 100); return Object.assign({ days: r.days }, judge(r)); }
// Frozen pass rule applied to a dev result (runDev) and a seen result (runSeen).
function verdict(dev, seen) { const v = {}; HY.forEach(h => { const d = dev[h], s = seen[h], few = d.tooFew || s.tooFew; v[h] = { devBeatsC0: d.diffPerDay > 0, devP: d.pNotBetter, devPasses: d.pNotBetter !== null && d.pNotBetter < THR, seenSameSign: s.diffPerDay > 0, tooFewToJudge: few, pass: !few && d.diffPerDay > 0 && d.pNotBetter < THR && s.diffPerDay > 0 }; }); return v; }
module.exports = { runDev, runSeen, verdict, toDays, etParts, fetchSym, judge, RL, SEED, THR, MINTR };
