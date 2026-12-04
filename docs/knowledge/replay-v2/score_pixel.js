// Drawing-fidelity score, rules FROZEN 2026-12-02 in docs/knowledge/algo-lines-live-2026-12-02.md ("Pixel-read clarifications"), BEFORE this was run.
// His lines (px/his_lines_HHMM.json, read from the frames and curated without looking at v2) vs v2 lines (variants 0 and A, unchanged) at 09:38 (bar 8), 10:04 (bar 34), 10:44 (bar 74).
// v2 lines = engine stepped through bars 0..T only (nothing later is used). Match: slope within 0.01 $/min AND price within $0.30 at the frame minute (his line extended to it). Many-to-one allowed.
// Baselines: same distributions as run_v2.js: A = random slope (1/4 to 4 times, log-uniform) through the same turn; B = price shift uniform +/- $1; 200 draws, seed 20261201.
// Research only: local files, no network, nothing trades. Usage: node score_pixel.js
'use strict';
const fs = require('fs'), path = require('path');
const { makeV2, val } = require('./engine_v2.js');
const bars = fs.readFileSync(path.join(__dirname, 'raw_2026-12-02.txt'), 'utf8').trim().split('\n').map(s => s.split(' ').map(Number));
const SLOPE_TOL = 0.01, PRICE_TOL = 0.30, DRAWS = 200, SEED = 20261201, LIFE = 180;
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const FR = [['0938', 8, 735.0, 745.0], ['1004', 34, 730.0, 747.0], ['1044', 74, 730.0, 748.0]]; // frame tag, bar, visible price range (from the axes) for "off-scale"
const classOf = s => (s.cls === 'yellowgreen' ? 'pale' : s.cls);
const out = { rules: { SLOPE_TOL, PRICE_TOL, DRAWS, SEED }, frames: {} };
const close = (m, p, h, shift) => Math.abs(m - h.slope) <= SLOPE_TOL && Math.abs(p + shift - h.p_at_frame) <= PRICE_TOL;
const mean = a => a.reduce((x, y) => x + y, 0) / a.length, pct = (a, p) => a.slice().sort((x, y) => x - y)[Math.floor(p * (a.length - 1))];
for (const variant of ['0', 'A']) {
  const st = makeV2(bars, variant);
  for (let i = 0; i < bars.length; i++) st.step(i);
  for (const [tag, T, lo, hi] of FR) {
    const hisAll = JSON.parse(fs.readFileSync(path.join(__dirname, 'px', 'his_lines_' + tag + '.json'), 'utf8')).his_lines;
    const alive = st.lines.filter(l => l.born <= T && T - l.born <= LIFE);
    const offscale = alive.filter(l => val(l, T) < lo || val(l, T) > hi);
    const hitFlags = hisAll.map(h => alive.some(l => close(l.m, val(l, T), h, 0)));
    const reproduced = hitFlags.filter(Boolean).length;
    const extras = alive.filter(l => !hisAll.some(h => close(l.m, val(l, T), h, 0)));
    const byClass = {};
    hisAll.forEach((h, i) => { const c = classOf(h); byClass[c] = byClass[c] || { n: 0, hit: 0 }; byClass[c].n++; if (hitFlags[i]) byClass[c].hit++; });
    const lowIdx = hisAll.map((h, i) => (h.low_conf ? i : -1)).filter(i => i >= 0);
    const rand = rng(SEED + T), A = [], B = [];
    for (let d = 0; d < DRAWS; d++) {
      const pa = alive.map(l => { const f = Math.exp(Math.log(0.25) + rand() * (Math.log(4) - Math.log(0.25))); const m = l.m * f; return { m, v: l.p + m * (T - l.x) }; }); // same turn, other slope
      A.push(hisAll.filter(h => pa.some(a => close(a.m, a.v, h, 0))).length / hisAll.length);
      const sh = alive.map(() => (rand() * 2 - 1) * 1.0);
      B.push(hisAll.filter(h => alive.some((l, k) => close(l.m, val(l, T), h, sh[k]))).length / hisAll.length);
    }
    const r = { v2_alive: alive.length, his_lines: hisAll.length, reproduced, reproduced_share: reproduced / hisAll.length, v2_extras: extras.length, v2_offscale: offscale.length, offscale_prices: offscale.map(l => +val(l, T).toFixed(2)), byClass, low_conf_count: lowIdx.length, low_conf_hit: lowIdx.filter(i => hitFlags[i]).length,
      baseA_mean: mean(A), baseA_p5: pct(A, .05), baseA_p95: pct(A, .95), baseB_mean: mean(B), baseB_p5: pct(B, .05), baseB_p95: pct(B, .95) };
    (out.frames[tag] = out.frames[tag] || {})[variant] = r;
    console.log('variant ' + variant + ' frame ' + tag + ' (bar ' + T + '): his ' + r.his_lines + ' lines, v2 alive ' + r.v2_alive + ' | his lines reproduced ' + reproduced + ' (' + (100 * r.reproduced_share).toFixed(0) + '%) | v2 extras ' + extras.length + ' (off-scale ' + offscale.length + ' ' + JSON.stringify(r.offscale_prices) + ') | by class ' + JSON.stringify(byClass) + ' | low-conf ' + r.low_conf_hit + '/' + r.low_conf_count);
    console.log('   baseline A random slope: mean ' + (100 * r.baseA_mean).toFixed(0) + '% (5-95: ' + (100 * r.baseA_p5).toFixed(0) + '-' + (100 * r.baseA_p95).toFixed(0) + ') | baseline B shifted +/-$1: mean ' + (100 * r.baseB_mean).toFixed(0) + '% (5-95: ' + (100 * r.baseB_p5).toFixed(0) + '-' + (100 * r.baseB_p95).toFixed(0) + ')');
  }
}
fs.writeFileSync(path.join(__dirname, 'px', 'score_pixel_results.json'), JSON.stringify(out, null, 1));
