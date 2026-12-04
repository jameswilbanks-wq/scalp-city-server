// Scores v2 lines and daily moving averages on the two development days. Rules: docs/knowledge/algo-levels.md ("v2 + moving averages", frozen 2026-12-01).
// Research only: local, no network, no keys, nothing trades. Usage: node run_v2.js [--check]   (--check = no-hindsight test only)
'use strict';
const fs = require('fs'), path = require('path');
const { makeV2, val } = require('./engine_v2.js'), { maAt, PERIODS } = require('./ma.js');
const DAYS = ['2026-11-20', '2026-12-01'], VARIANTS = ['0', 'A', 'B', 'C'];
const TOUCH = 0.10, HOLD = 0.40, WIN = 30, LIFE = 180, CONF = 0.30, DRAWS = 200, SEED = 20261201;
const load = day => fs.readFileSync(path.join(__dirname, 'raw_' + day + '.txt'), 'utf8').trim().split('\n').map(s => s.split(' ').map(Number));
const clock = i => { const t = 570 + i; return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// first bar in [from,to] whose high (line above the previous close) or low (line below) comes within TOUCH of the line. side 1 = line above price.
function firstTouch(vf, from, to, bars) {
  for (let i = Math.max(from, 1); i <= to; i++) {
    const v = vf(i), pc = bars[i - 1][3];
    if (v > pc) { if (bars[i][1] >= v - TOUCH) return { t: i, side: 1 }; } else if (bars[i][2] <= v + TOUCH) return { t: i, side: -1 };
  }
  return null;
}
function outcome(vf, t, side, bars) { // touch bar counts; first of held / broke inside WIN minutes
  const end = Math.min(t + WIN, bars.length - 1);
  for (let q = t; q <= end; q++) {
    const v = vf(q), c = bars[q][3];
    if (side === 1) { if (c <= v - HOLD) return { r: 'held', q }; if (c >= v + HOLD) return { r: 'broke', q }; }
    else { if (c >= v + HOLD) return { r: 'held', q }; if (c <= v - HOLD) return { r: 'broke', q }; }
  }
  return { r: 'neither', q: end };
}
const newTally = () => ({ lines: 0, tests: 0, held: 0, broke: 0, neither: 0 });
function addRes(T, res) { T.lines++; if (!res) return; T.tests++; T[res.r]++; }
function lineRes(l, bars, shift, m2) { // line l, optionally shifted in price or with another slope through the same turn
  const m = m2 === undefined ? l.m : m2, vf = i => l.p + m * (i - l.x) + shift;
  const t = firstTouch(vf, l.born + 1, Math.min(l.born + LIFE, bars.length - 1), bars);
  if (!t) return null;
  const o = outcome(vf, t.t, t.side, bars);
  return { t: t.t, side: t.side, r: o.r, v: vf(t.t) };
}
function maSeries(day, bars) { // value on bar i uses the close of bar i-1 (nothing from the touch bar)
  const out = {}; PERIODS.forEach(n => { out[n] = bars.map((b, i) => i === 0 ? NaN : maAt(day, bars[i - 1][3])[n]); }); return out;
}
function maRes(vf, bars, retest) { // list of tested events on one average
  const ev = []; let from = 1;
  for (;;) {
    const t = firstTouch(vf, from, bars.length - 1, bars); if (!t) break;
    const o = outcome(vf, t.t, t.side, bars); ev.push({ t: t.t, side: t.side, r: o.r });
    if (!retest) break;
    let r = o.q + 1; while (r < bars.length && Math.abs(bars[r][3] - vf(r)) < HOLD) r++;
    from = r + 1; if (r >= bars.length) break;
  }
  return ev;
}
const pct = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const fmt = T => `lines ${T.lines} tested ${T.tests} held ${T.held} broke ${T.broke} neither ${T.neither}`;
function baseSummary(draws, key) { // draws: array of tallies
  const sh = draws.map(d => d.tests ? d.held / d.tests : 0), sb = draws.map(d => d.tests ? d.broke / d.tests : 0), tf = draws.map(d => d.lines ? d.tests / d.lines : 0);
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  return `${key}: held share mean ${(100 * mean(sh)).toFixed(0)}% (5-95: ${(100 * pct(sh, .05)).toFixed(0)}-${(100 * pct(sh, .95)).toFixed(0)}), broke share mean ${(100 * mean(sb)).toFixed(0)}%, tested fraction mean ${(100 * mean(tf)).toFixed(0)}%`;
}

function check() { // no-hindsight: the engine fed bars 0..n must give the same lines (born <= n) as the full run
  let bad = 0, n = 0;
  DAYS.forEach(day => {
    const B = load(day);
    VARIANTS.forEach(v => {
      const full = makeV2(B, v); for (let i = 0; i < B.length; i++) full.step(i);
      for (let c = 0; c < B.length; c += 1) {
        const cut = makeV2(B.slice(0, c + 1), v); for (let i = 0; i <= c; i++) cut.step(i);
        const want = JSON.stringify(full.lines.filter(l => l.born <= c)); n++;
        if (JSON.stringify(cut.lines) !== want) { bad++; if (bad < 5) console.log('DIFF', day, v, 'cut at', c); }
      }
      if (!full.lines.every(l => l.born > l.x)) { bad++; console.log('line born before its turn', day, v); }
    });
  });
  console.log('no-hindsight check:', n, 'cuts,', bad, 'differences');
  return bad === 0;
}
if (process.argv.includes('--check')) { process.exit(check() ? 0 : 1); }

// ---------- scoring ----------
const rand = rng(SEED), out = { seed: SEED, draws: DRAWS, variants: {}, ma: {}, confluence: {}, events: {} };
const data = {}; DAYS.forEach(d => { const B = load(d); data[d] = { B, ma: maSeries(d, B) }; });
console.log('v2 + moving averages, dev days', DAYS.join(', '), '| touch', TOUCH, 'hold/break', HOLD, 'window', WIN, 'min | draws', DRAWS, 'seed', SEED, '\n');
VARIANTS.forEach(v => {
  const real = { all: newTally() }, A = [], Bd = [], perDay = {}, conf = { yes: newTally(), no: newTally() }, evs = [];
  for (let d = 0; d < DRAWS; d++) { A.push(newTally()); Bd.push(newTally()); }
  DAYS.forEach(day => {
    const { B, ma } = data[day], st = makeV2(B, v); for (let i = 0; i < B.length; i++) st.step(i);
    perDay[day] = newTally();
    st.lines.forEach(l => {
      const r = lineRes(l, B, 0); addRes(real.all, r); addRes(perDay[day], r);
      if (r) {
        const near = PERIODS.some(n => Math.abs(ma[n][r.t] - val(l, r.t)) <= CONF); addRes(near ? conf.yes : conf.no, r);
        evs.push({ day, id: l.id, origin: l.origin, scale: l.scale, born: clock(l.born), angle: +l.m.toFixed(4), touch: clock(r.t), side: r.side === 1 ? 'above' : 'below', line: +r.v.toFixed(2), result: r.r, nearMA: near });
      }
      for (let d = 0; d < DRAWS; d++) {
        const f = Math.exp(Math.log(0.25) + rand() * (Math.log(4) - Math.log(0.25))); addRes(A[d], lineRes(l, B, 0, l.m * f));
        addRes(Bd[d], lineRes(l, B, (rand() * 2 - 1) * 1.0));
      }
    });
  });
  out.variants[v] = { real: real.all, perDay, baselineA: baseSummary(A, 'A random slope'), baselineB: baseSummary(Bd, 'B shifted copy') };
  out.confluence[v] = { withMA: conf.yes, withoutMA: conf.no }; out.events[v] = evs;
  console.log('Variant', v === '0' ? '0 (v1 channels only)' : v + (v === 'A' ? ' (primary)' : ''));
  console.log('  all  ', fmt(real.all)); DAYS.forEach(d => console.log('  ' + d, fmt(perDay[d])));
  console.log('  ' + out.variants[v].baselineA + '\n  ' + out.variants[v].baselineB);
  console.log('  confluence (line test with a 5/20/200 average within $' + CONF + '): with', fmt(conf.yes), '| without', fmt(conf.no), '\n');
});
['first test only', 'with re-tests'].forEach((lab, k) => {
  const T = newTally(), base = []; for (let d = 0; d < DRAWS; d++) base.push(newTally());
  const evs = [];
  DAYS.forEach(day => PERIODS.forEach(n => {
    const { B, ma } = data[day], vf = i => ma[n][i], e = maRes(vf, B, k === 1);
    T.lines++; e.forEach(x => { T.tests++; T[x.r]++; evs.push({ day, ma: n, touch: clock(x.t), side: x.side === 1 ? 'above' : 'below', result: x.r }); });
    for (let d = 0; d < DRAWS; d++) { const s = (rand() * 2 - 1) * 1.0, eb = maRes(i => ma[n][i] + s, B, k === 1); base[d].lines++; eb.forEach(x => { base[d].tests++; base[d][x.r]++; }); }
  }));
  out.ma[lab] = { real: T, events: evs, baselineB: baseSummary(base, 'B shifted average') };
  console.log('Moving averages (' + lab + '): averages scored', T.lines, '| tests', T.tests, 'held', T.held, 'broke', T.broke, 'neither', T.neither);
  evs.forEach(e => console.log('   ', e.day, 'SMA' + e.ma, 'touch', e.touch, e.side, e.result));
  console.log('  ' + out.ma[lab].baselineB + '\n');
});
fs.writeFileSync(path.join(__dirname, 'results_v2.json'), JSON.stringify(out, null, 1));
console.log('saved results_v2.json');
