// DEMO ONLY: the lines v3 would draw on a day's bars, for a picture. James 2026-12-04: "yes, but use today" (asked for a demo of the lines; 12-04 is a demo day, nothing is scored here).
// v3 rules are the ones FROZEN 2026-12-02 (docs/knowledge/algo-lines-live-2026-12-02.md "v3 FROZEN"); the anchor and line functions below are copied unchanged from score_v3.js (which runs the scoring on load, so it cannot be required). No rule is changed or fitted.
// Drawing only: local files, no network, nothing trades, nothing in the app uses it. Usage: node draw_v3.js [raw file] [out json]; then python px/render_v3.py
'use strict';
const fs = require('fs'), path = require('path');
const rawFile = process.argv[2] || path.join(__dirname, 'raw_2026-12-04.txt'), outFile = process.argv[3] || path.join(__dirname, 'px', 'v3_today_lines.json');
const bars = fs.readFileSync(rawFile, 'utf8').trim().split('\n').map(s => s.split(' ').map(Number)); // [open, high, low, close], one per minute from 09:30 ET
const CLASSES = [0.035, -0.054, 0.24, -0.41, 0.45, 0], K = 2, MARGIN = 2.0;
const val = (l, i) => l.p + l.m * (i - l.x);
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
function v3At(B, T, mk) {
  const sl = B.slice(0, T + 1), hi = Math.max(...sl.map(b => b[1])), lo = Math.min(...sl.map(b => b[2])), lines = [];
  anchorsUpTo(sl, T).forEach((a, n) => CLASSES.forEach((_, k) => { const l = { x: a.x, p: a.p, m: mk(a, k, n), kind: a.kind }; const v = val(l, T); if (v >= lo - MARGIN && v <= hi + MARGIN) lines.push(l); }));
  return lines;
}
const T = bars.length - 1;
// no-lookahead check at several bars: replace every later bar by junk; the lines must be identical
[20, 60, 100, T].forEach(t => { const poisoned = bars.map((b, i) => (i > t ? [1e9, 1e9, -1e9, 1e9] : b)); const a = JSON.stringify(v3At(bars, t, (an, k) => CLASSES[k]).map(l => [l.x, l.p, l.m])), b = JSON.stringify(v3At(poisoned, t, (an, k) => CLASSES[k]).map(l => [l.x, l.p, l.m])); if (a !== b) throw new Error('lookahead at ' + t); });
console.log('no-lookahead check passed (future bars replaced by junk, lines identical) at bars 20, 60, 100,', T);
const lines = v3At(bars, T, (an, k) => CLASSES[k]).map(l => ({ x: l.x, p: l.p, m: l.m, kind: l.kind, cls: CLASSES.indexOf(l.m), born: l.x + K }));
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify({ note: 'v3 lines at the last bar, from bars 0..T only; demo, not scored', T, bars, CLASSES, lines }));
const byCls = {}; lines.forEach(l => { byCls[l.cls] = (byCls[l.cls] || 0) + 1; });
console.log('bars', bars.length, 'anchors', anchorsUpTo(bars, T).length, 'lines alive at the last bar', lines.length, 'by slope class', JSON.stringify(byCls));
