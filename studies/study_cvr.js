/* Climax Volume Reversal (CVR) study. Spec frozen in docs/knowledge/cvr-spec-2026-12-02.md BEFORE any data was run.
   Research only: reads bar files, sends nothing, places no order. Not for deploy.
   Usage:  node studies/study_cvr.js fetch SPY 2021-01-04 2024-12-31   (needs APCA_API_KEY_ID and APCA_API_SECRET_KEY in the local environment; never printed)
           node studies/study_cvr.js run                               (dev sample only; reads cvr_data/<SYM>.json)  */
'use strict';
const fs = require('fs'), path = require('path');
const DEV = { from: '2021-01-04', to: '2024-12-31' };
const COST = 0.02, TARGET_R = 1.5, CLOCK_BARS = 8, AVG_N = 20;
const r2 = v => Math.round(v * 100) / 100;

/* bars: [{t: ISO start UTC, o,h,l,c,v}] ascending. Adds day = ET date and min = minutes since midnight ET; keeps regular hours only (9:30 to 15:45 bar starts). */
const etParts = t => { const s = new Date(t).toLocaleString('en-CA', { timeZone: 'America/New_York', hour12: false }); const m = /(\d+)-(\d+)-(\d+), (\d+):(\d+)/.exec(s); return { day: m[1] + '-' + m[2] + '-' + m[3], min: (+m[4] % 24) * 60 + +m[5] }; };
function regular(bars) { return bars.map(b => Object.assign({}, b, etParts(b.t))).filter(b => b.min >= 570 && b.min < 960); }

/* One trade from entry bar index ei. side 1 long, -1 short. Stop first if a bar touches both. Exit at the clock (8th bar), or the last bar of the day. */
function walk(bars, ei, side, stopPx, tgt) {
  for (let j = ei; j < bars.length && bars[j].day === bars[ei].day; j++) {
    const b = bars[j], hitS = side === 1 ? b.l <= stopPx : b.h >= stopPx, hitT = side === 1 ? b.h >= tgt : b.l <= tgt;
    if (hitS) return { exit: stopPx, why: 'stop', last: j }; if (hitT) return { exit: tgt, why: 'target', last: j };
    if (j === ei + CLOCK_BARS - 1) return { exit: b.c, why: 'clock', last: j };
    if (!bars[j + 1] || bars[j + 1].day !== b.day) return { exit: b.c, why: 'close', last: j };
  }
  return null;
}

/* setups for one variant. opt: mult, confirm ('color'|'beyond'), noVolFilter, mirror */
function setups(bars, opt) {
  const o = Object.assign({ mult: 3, confirm: 'color', noVolFilter: false, mirror: false }, opt), out = [];
  let busyUntil = -1;
  for (let i = AVG_N; i + 2 < bars.length; i++) {
    const c = bars[i]; if (c.c === c.o || i <= busyUntil) continue;
    let sum = 0; for (let j = i - AVG_N; j < i; j++) sum += bars[j].v; const avg = sum / AVG_N;
    if (!o.noVolFilter && !(c.v > o.mult * avg)) continue;
    const k = bars[i + 1], e = bars[i + 2]; if (k.day !== c.day || e.day !== c.day) continue; // confirmation and entry bars in the same session
    const up = c.c > c.o; let ok;
    if (o.mirror) ok = up ? k.c > k.o : k.c < k.o; // continuation: confirmation candle in the climax direction
    else if (o.confirm === 'beyond') ok = up ? k.c < c.c : k.c > c.c;
    else ok = up ? k.c < k.o : k.c > k.o;
    if (!ok) continue;
    const side = o.mirror ? (up ? 1 : -1) : (up ? -1 : 1), entry = e.o, stopPx = side === 1 ? c.l : c.h, dist = side * (entry - stopPx);
    if (!(dist > 1e-9)) continue;
    const w = walk(bars, i + 2, side, stopPx, entry + side * TARGET_R * dist); if (!w) continue;
    const gross = side * (w.exit - entry) / dist; busyUntil = w.last;
    out.push({ day: c.day, side, dist, gross, net: gross - COST / dist, why: w.why });
  }
  return out;
}

function summarize(tr) {
  const n = tr.length; if (!n) return { n: 0 };
  const sum = a => a.reduce((x, y) => x + y, 0), wins = tr.filter(t => t.net > 0), losses = tr.filter(t => t.net <= 0);
  let eq = 0, peak = 0, dd = 0; tr.forEach(t => { eq += t.net; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); });
  const byYear = {}, why = {}; tr.forEach(t => { const y = t.day.slice(0, 4); byYear[y] = r2((byYear[y] || 0) + t.net); why[t.why] = (why[t.why] || 0) + 1; });
  const lossSum = sum(losses.map(t => t.net));
  return { n, winRate: r2(wins.length / n), grossR: r2(sum(tr.map(t => t.gross)) / n), netR: r2(sum(tr.map(t => t.net)) / n), pf: lossSum < 0 ? r2(sum(wins.map(t => t.net)) / -lossSum) : null, maxDD_R: r2(dd), byYearNetR: byYear, ended: why };
}

/* random baseline: same number of trades at random entry bars, random side, stop distance drawn from the strategy's own list, same target/clock/cost */
function baseline(bars, dists, n, draws, seed) {
  let s = seed >>> 0; const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }, res = [];
  for (let d = 0; d < draws; d++) {
    let tot = 0, cnt = 0, guard = 0;
    while (cnt < n && guard++ < n * 50) {
      const ei = AVG_N + 2 + Math.floor(rnd() * (bars.length - AVG_N - 14)), side = rnd() < 0.5 ? 1 : -1, dist = dists[Math.floor(rnd() * dists.length)], entry = bars[ei].o;
      const w = walk(bars, ei, side, entry - side * dist, entry + side * TARGET_R * dist); if (!w) continue;
      tot += side * (w.exit - entry) / dist - COST / dist; cnt++;
    }
    res.push(tot / Math.max(cnt, 1));
  }
  res.sort((a, b) => a - b); return { p50: r2(res[Math.floor(draws * 0.5)]), p95: r2(res[Math.floor(draws * 0.95)]), p99: r2(res[Math.floor(draws * 0.99)]) };
}

const VARIANTS = { V0: {}, V1: { mult: 2 }, V2: { mult: 4 }, V3: { confirm: 'beyond' }, V4: { mirror: true }, V5: { noVolFilter: true } };
const inDev = b => b.day >= DEV.from && b.day <= DEV.to;

async function fetchBars(sym, from, to) {
  const id = process.env.APCA_API_KEY_ID, sec = process.env.APCA_API_SECRET_KEY; if (!id || !sec) throw new Error('set APCA_API_KEY_ID and APCA_API_SECRET_KEY in the local environment first');
  let all = [], tok = null;
  do {
    const u = 'https://data.alpaca.markets/v2/stocks/' + sym + '/bars?timeframe=15Min&feed=sip&adjustment=raw&limit=10000&start=' + from + 'T00:00:00Z&end=' + to + 'T23:59:59Z' + (tok ? '&page_token=' + tok : '');
    const r = await fetch(u, { headers: { 'APCA-API-KEY-ID': id, 'APCA-API-SECRET-KEY': sec } }); if (!r.ok) throw new Error('data API ' + r.status);
    const j = await r.json(); all = all.concat((j.bars || []).map(b => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }))); tok = j.next_page_token;
  } while (tok);
  return all;
}

if (require.main === module) (async () => {
  const [cmd, a, b, c] = process.argv.slice(2), dir = path.join(__dirname, '..', 'cvr_data');
  if (cmd === 'fetch') { fs.mkdirSync(dir, { recursive: true }); const bars = await fetchBars(a, b, c); fs.writeFileSync(path.join(dir, a + '.json'), JSON.stringify(bars)); console.log(a, bars.length, 'bars saved'); }
  else if (cmd === 'run') {
    for (const sym of ['SPY', 'QQQ']) {
      const f = path.join(dir, sym + '.json'); if (!fs.existsSync(f)) { console.log(sym + ': no data file'); continue; }
      const bars = regular(JSON.parse(fs.readFileSync(f, 'utf8'))).filter(inDev); console.log('\n==', sym, 'dev bars', bars.length, DEV.from, DEV.to);
      let v0 = null;
      for (const [name, opt] of Object.entries(VARIANTS)) { const tr = setups(bars, opt); if (name === 'V0') v0 = tr; console.log(name, JSON.stringify(summarize(tr))); }
      if (v0 && v0.length) console.log('baseline (random, same n, V0 stop distances):', JSON.stringify(baseline(bars, v0.map(t => t.dist), v0.length, 1000, 12345)));
    }
  } else console.log('usage: fetch SYM FROM TO | run');
})().catch(e => { console.error(e.message); process.exitCode = 1; });

module.exports = { regular, setups, summarize, baseline, walk, VARIANTS, DEV };
