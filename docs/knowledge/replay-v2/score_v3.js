// v3 (fixed slope classes through swing anchors) and its fidelity score. Rules FROZEN 2026-12-02 in docs/knowledge/algo-lines-live-2026-12-02.md ("v3 FROZEN") before this was written or run.
// Drawing only. Research only: local files, no network, nothing trades, nothing in the app uses it. Usage: node score_v3.js
'use strict';
const fs = require('fs'), path = require('path');
const bars = fs.readFileSync(path.join(__dirname, 'raw_2026-12-02.txt'), 'utf8').trim().split('\n').map(s => s.split(' ').map(Number));
const CLASSES = [0.035, -0.054, 0.24, -0.41, 0.45, 0], K = 2, MARGIN = 2.0;
const SLOPE_TOL = 0.01, PRICE_TOL = 0.30, DRAWS = 200, SEED = 20261201;
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const val = (l, i) => l.p + l.m * (i - l.x);
// anchors confirmed by bar i: swing at j needs bars j-K..j+K, all <= i. Uses bars 0..i only.
function anchorsUpTo(B, i) {
  const out = [];
  for (let j = K; j + K <= i; j++) {
    let hi = true, lo = true;
    for (let q = j - K; q <= j + K; q++) { if (q === j) continue; if (B[q][1] > B[j][1] || (B[q][1] === B[j][1] && q < j)) hi = false; if (B[q][2] < B[j][2] || (B[q][2] === B[j][2] && q < j)) lo = false; }
    if (hi) out.push({ x: j, p: B[j][1], kind: 'H' });
    if (lo) out.push({ x: j, p: B[j][2], kind: 'L' });
  }
  return out;
}
function v3At(B, T, mk) { // lines at bar T, from bars 0..T only; mk(anchor, k, n) gives the slope of the k-th line of that anchor
  const sl = B.slice(0, T + 1), hi = Math.max(...sl.map(b => b[1])), lo = Math.min(...sl.map(b => b[2])), lines = [];
  anchorsUpTo(sl, T).forEach((a, n) => CLASSES.forEach((_, k) => { const l = { x: a.x, p: a.p, m: mk(a, k, n), kind: a.kind }; const v = val(l, T); if (v >= lo - MARGIN && v <= hi + MARGIN) lines.push(l); }));
  return lines;
}
const sameSlope = (a, b) => Math.abs(a - b) <= SLOPE_TOL;
const FR = [['0938', 8, 'in-sample (fit)'], ['1004', 34, 'in-sample (fit)'], ['1044', 74, 'HELD OUT']];
// no-lookahead: replace every bar after T by junk; the lines at T must be identical
for (const [, T] of FR) { const poisoned = bars.map((b, i) => (i > T ? [1e9, 1e9, -1e9, 1e9] : b)); const a = v3At(bars, T, (an, k) => CLASSES[k]).map(l => [l.x, l.p, l.m]), b = v3At(poisoned, T, (an, k) => CLASSES[k]).map(l => [l.x, l.p, l.m]); if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error('lookahead at ' + T); }
console.log('no-lookahead check passed at bars 8, 34, 74 (future bars replaced by junk, lines identical)');
const mean = a => a.reduce((x, y) => x + y, 0) / a.length, pct = (a, p) => a.slice().sort((x, y) => x - y)[Math.floor(p * (a.length - 1))];
const out = { rules: { CLASSES, K, MARGIN, SLOPE_TOL, PRICE_TOL, DRAWS, SEED }, frames: {} };
for (const [tag, T, label] of FR) {
  const his = JSON.parse(fs.readFileSync(path.join(__dirname, 'px', 'his_lines_' + tag + '.json'), 'utf8')).his_lines;
  const hit = (lines, shiftFn) => his.map(h => lines.some((l, n) => sameSlope(l.m, h.slope) && Math.abs(val(l, T) + (shiftFn ? shiftFn(n) : 0) - h.p_at_frame) <= PRICE_TOL));
  const lines = v3At(bars, T, (an, k) => CLASSES[k]);
  const flags = hit(lines), rep = flags.filter(Boolean).length;
  const extras = lines.filter(l => !his.some(h => sameSlope(l.m, h.slope) && Math.abs(val(l, T) - h.p_at_frame) <= PRICE_TOL)).length;
  const byClass = {}; his.forEach((h, i) => { const c = h.cls === 'yellowgreen' ? 'pale' : h.cls; byClass[c] = byClass[c] || { n: 0, hit: 0 }; byClass[c].n++; if (flags[i]) byClass[c].hit++; });
  const rand = rng(SEED + T), R = [], S = [];
  for (let d = 0; d < DRAWS; d++) {
    const lr = v3At(bars, T, () => (rand() < 0.5 ? -1 : 1) * Math.exp(Math.log(0.02) + rand() * (Math.log(0.5) - Math.log(0.02))));
    R.push(hit(lr).filter(Boolean).length / his.length);
    const shifts = lines.map(() => (rand() * 2 - 1) * 1.0);
    S.push(hit(lines, n => shifts[n]).filter(Boolean).length / his.length);
  }
  const r = { label, his: his.length, v3_lines: lines.length, reproduced: rep, share: rep / his.length, extras, byClass, ctrlR_mean: mean(R), ctrlR_p5: pct(R, .05), ctrlR_p95: pct(R, .95), ctrlS_mean: mean(S), ctrlS_p5: pct(S, .05), ctrlS_p95: pct(S, .95) };
  out.frames[tag] = r;
  console.log(tag + ' ' + label + ': his ' + r.his + ', v3 lines ' + r.v3_lines + ' | reproduced ' + rep + ' (' + (100 * r.share).toFixed(0) + '%) | v3 extras ' + extras + ' | by class ' + JSON.stringify(byClass));
  console.log('   control R random slope: mean ' + (100 * r.ctrlR_mean).toFixed(0) + '% (5-95: ' + (100 * r.ctrlR_p5).toFixed(0) + '-' + (100 * r.ctrlR_p95).toFixed(0) + ') | control S shifted +/-$1: mean ' + (100 * r.ctrlS_mean).toFixed(0) + '% (5-95: ' + (100 * r.ctrlS_p5).toFixed(0) + '-' + (100 * r.ctrlS_p95).toFixed(0) + ')');
}
fs.writeFileSync(path.join(__dirname, 'px', 'score_v3_results.json'), JSON.stringify(out, null, 1));
