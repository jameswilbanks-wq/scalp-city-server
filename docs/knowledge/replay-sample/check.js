// No-hindsight check: the engine fed only bars 0..n must match the full run as of minute n.
'use strict';
const assert = require('assert');
const { makeEngine } = require('./engine.js');
const D = require('./data.json'), B = D.min;
const full = makeEngine(B), snaps = [];
const snap = e => JSON.stringify({ l: e.lines, e: e.events });
for (let i = 0; i < B.length; i++) { full.step(i); snaps.push(snap(full)); }
for (let n = 0; n < B.length; n++) {
  const cut = makeEngine(B.slice(0, n + 1));
  for (let i = 0; i <= n; i++) cut.step(i);
  assert.strictEqual(snap(cut), snaps[n], 'differs at minute ' + n);
}
assert.ok(full.lines.every(l => l.born >= l.b + 3 && l.a < l.b), 'a line appeared before its second turn was confirmed');
assert.ok(full.events.every(e => e.i > full.lines.find(l => l.id === e.id).born), 'a line was scored before it existed');
const kinds = {}; full.events.forEach(e => kinds[e.kind] = (kinds[e.kind] || 0) + 1);
console.log('no-hindsight check passed on all', B.length, 'minutes');
console.log('lines', full.lines.length, 'channels', full.lines.length / 2, JSON.stringify(kinds));
const alive = []; for (let i = 0; i < B.length; i++) { const e = JSON.parse(snaps[i]); alive.push(e.l.filter(l => l.born <= i && (l.dead === null || l.dead > i) && l.broke === null).length); }
console.log('unbroken lines on screen: max', Math.max(...alive), 'average', (alive.reduce((a, b) => a + b, 0) / alive.length).toFixed(1));
const hhmm = i => { const t = 9 * 60 + 30 + B[i][0]; return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
const first = full.lines[0]; console.log('first line appears', first ? hhmm(first.born) : 'never', 'ET');
