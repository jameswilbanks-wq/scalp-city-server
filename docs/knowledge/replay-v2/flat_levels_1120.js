// Descriptive test of the 10 flat levels visible on the host's chart before the open on 2026-11-20 (read from his demo video, dev day).
// Rules frozen in docs/knowledge/algo-levels.md ("Step 1"). Research only. Usage: node flat_levels_1120.js
'use strict';
const fs = require('fs'), path = require('path');
const B = fs.readFileSync(path.join(__dirname, 'raw_2026-11-20.txt'), 'utf8').trim().split('\n').map(s => s.split(' ').map(Number));
const TOUCH = 0.10, HOLD = 0.40, WIN = 30, DRAWS = 200;
const LEVELS = [[719.01, 'pink'], [717.46, 'yellow'], [715.87, 'gray'], [715.73, 'pink'], [714.45, 'pink'], [712.25, 'yellow'], [710.56, 'yellow'], [709.59, 'pink'], [707.15, 'yellow'], [705.92, 'pink']];
const clock = i => { const t = 570 + i; return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
let a = 20261201 >>> 0; const rand = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
function test(v) { // first touch from bar 1, then outcome; null if never touched
  for (let i = 1; i < B.length; i++) {
    const side = v > B[i - 1][3] ? 1 : -1;
    if (side === 1 ? B[i][1] >= v - TOUCH : B[i][2] <= v + TOUCH) {
      const end = Math.min(i + WIN, B.length - 1);
      for (let q = i; q <= end; q++) { const c = B[q][3]; if (side === 1 ? c <= v - HOLD : c >= v + HOLD) return { t: i, side, r: 'held' }; if (side === 1 ? c >= v + HOLD : c <= v - HOLD) return { t: i, side, r: 'broke' }; }
      return { t: i, side, r: 'neither' };
    }
  }
  return null;
}
const tally = list => { const T = { levels: list.length, tested: 0, held: 0, broke: 0, neither: 0 }; list.forEach(r => { if (r) { T.tested++; T[r.r]++; } }); return T; };
const show = (lab, T) => console.log(lab.padEnd(12), `levels ${T.levels} tested ${T.tested} held ${T.held} broke ${T.broke} neither ${T.neither}`);
const real = LEVELS.map(([v, c]) => ({ v, c, res: test(v) }));
real.forEach(x => console.log(String(x.v).padEnd(7), x.c.padEnd(7), x.res ? `touch ${clock(x.res.t)} ${x.res.side === 1 ? 'from below' : 'from above'} -> ${x.res.r}` : 'never touched'));
console.log('');
show('all', tally(real.map(x => x.res)));
['yellow', 'pink', 'gray'].forEach(c => show(c, tally(real.filter(x => x.c === c).map(x => x.res))));
const base = []; for (let d = 0; d < DRAWS; d++) base.push(tally(LEVELS.map(([v]) => test(v + (rand() * 2 - 1))))); // one shift per level per draw
const mean = k => base.reduce((s, t) => s + t[k], 0) / DRAWS;
console.log('\nbaseline (levels shifted up to $1, 200 draws): tested mean', mean('tested').toFixed(1), 'held mean', mean('held').toFixed(1), 'broke mean', mean('broke').toFixed(1), 'neither mean', mean('neither').toFixed(1));
