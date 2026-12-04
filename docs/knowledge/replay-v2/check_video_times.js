// Check frozen 2026-12-02 in docs/knowledge/algo-lines-video-bigmoves-2026-12-02.md BEFORE this was run.
// Do our unchanged v2 lines (variants 0 and A) show anything at the 12-02 times the host names in his video (10:44, 11:12, 12:59, 15:50)?
// Research only: local file, no network, no keys, nothing trades. Usage: node check_video_times.js
'use strict';
const fs = require('fs'), path = require('path');
const { makeV2, val } = require('./engine_v2.js');
const bars = fs.readFileSync(path.join(__dirname, 'raw_2026-12-02.txt'), 'utf8').trim().split('\n').map(s => s.split(' ').map(Number));
if (bars.length !== 390) throw new Error('expected 390 bars, got ' + bars.length);
const clock = i => { const t = 570 + i; return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
const TIMES = [['10:44', 74], ['11:12', 102], ['12:59', 209], ['15:50', 380]];
const FLAT = 0.01, LIFE = 180, WIN = 10, MAGENTA = [738.4, 737.4], MTOL = 0.30;
for (const variant of ['0', 'A']) {
  const st = makeV2(bars, variant); for (let i = 0; i < bars.length; i++) st.step(i);
  const alive = t => st.lines.filter(l => l.born <= t && t - l.born <= LIFE);
  const flatAt = t => alive(t).filter(l => Math.abs(l.m) <= FLAT);
  console.log('\n=== variant ' + variant + ': ' + st.lines.length + ' lines on the day ===');
  for (const [lab, T] of TIMES) {
    const fl = flatAt(T), near = st.lines.filter(l => Math.abs(l.born - T) <= WIN);
    const before = fl.filter(l => l.born > T - WIN).length, after = st.lines.filter(l => Math.abs(l.m) <= FLAT && l.born > T && l.born <= T + WIN).length;
    const end = Math.min(T + 30, bars.length - 1), seg = bars.slice(T + 1, end + 1);
    const hi = Math.max(...seg.map(b => b[1])), lo = Math.min(...seg.map(b => b[2]));
    console.log(lab + ' (bar ' + T + '): close ' + bars[T][3].toFixed(2) + '; next ' + (end - T) + ' min: high ' + hi.toFixed(2) + ' low ' + lo.toFixed(2) + ' close ' + bars[end][3].toFixed(2));
    console.log('  near-flat lines alive: ' + fl.length + (fl.length ? ' at ' + fl.map(l => val(l, T).toFixed(2) + ' (born ' + clock(l.born) + ', slope ' + l.m.toFixed(4) + ')').join(', ') : '') + '; born in the 10 min up to T: ' + before + '; born in the 10 min after T: ' + after);
    console.log('  lines born within +/-10 min: ' + near.length + (near.length ? ' [slopes ' + near.map(l => l.m.toFixed(3)).join(', ') + ']' : ''));
    if (lab === '10:44') MAGENTA.forEach(p => { const best = fl.map(l => Math.abs(val(l, T) - p)).sort((a, b) => a - b)[0]; console.log('  magenta frame level ' + p + ': nearest near-flat engine line ' + (best === undefined ? 'none' : '$' + best.toFixed(2) + ' away -> ' + (best <= MTOL ? 'within' : 'outside') + ' $' + MTOL)); });
  }
  let any = 0, flat = 0, n = 0;
  for (let t = 30; t <= 380; t++) { n++; if (st.lines.some(l => Math.abs(l.born - t) <= WIN)) any++; if (flatAt(t).length) flat++; }
  const hit = TIMES.filter(([, T]) => st.lines.some(l => Math.abs(l.born - T) <= WIN)).length, hitF = TIMES.filter(([, T]) => flatAt(T).length).length;
  console.log('baseline, minutes 10:00-15:50 (' + n + '): a line born within +/-10 min: ' + (100 * any / n).toFixed(0) + '%; a near-flat line alive: ' + (100 * flat / n).toFixed(0) + '%. At his 4 times: ' + hit + ' of 4 have a line born within +/-10 min; ' + hitF + ' of 4 have a near-flat line alive.');
}
