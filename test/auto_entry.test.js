/* bt72 AUTO entry study (James 2026-12-11: "3. freeze it", "go"; spec docs/auto-entry-study-spec.md). Module under test: studies/study_auto_entry.js (select, pickHours, stats, verdict).
   No existing test for it. Checks that each variant only KEEPS control trades by the frozen definitions, the hours are chosen on development only, and the pass mark needs both periods. Run: node test/auto_entry.test.js */
'use strict';
const assert = require('assert'), T = require('../studies/study_auto_entry.js');
const row = (day, min, side, g, n, ext, sym) => ({ sym: sym || 'SPY', day, g, pin: 1, m: { min, t: Date.parse(day + 'T00:00:00Z') + min * 60000, side, n: n || 3, ext: ext || null } });
const rows = [row('2025-03-03', 600, 1, 5, 3), row('2025-03-03', 700, -1, -9, 5), row('2025-03-03', 800, 1, 4, 3, 'up'), row('2025-03-04', 640, -1, 6, 3)];
const orb = { 'SPY|2025-03-03': { dir: 1, t: rows[0].m.t - 1 } };

const keep = T.select(rows, orb, { one: 11, two: 10 });
const idx = k => keep[T.NAMES.indexOf(k)].map((x, i) => x ? i : -1).filter(i => i >= 0);
assert.deepStrictEqual(idx('control'), [0, 1, 2, 3]);
assert.deepStrictEqual(idx('E1 with the ORB15 break'), [0, 2], 'ORB15 up on 03-03: only the up entries after it; none on a day without a break');
assert.deepStrictEqual(idx('E2 best hour (dev)'), [1], 'minute 700 is hour 11');
assert.deepStrictEqual(idx('E2 best 2-hour block (dev)'), [0, 1, 3], 'hours 10 and 11');
assert.deepStrictEqual(idx('E3a skip 5 agreeing'), [0, 2, 3]);
assert.deepStrictEqual(idx('E3b skip any stretched flag'), [0, 1, 3]);
assert.deepStrictEqual(idx('E6a first signal of the day per symbol'), [0, 3]);
assert.deepStrictEqual(idx('E6b stop a symbol after its first loss'), [0, 1, 3], 'the loser itself is kept, later trades that day are dropped');

// hours are chosen on development (before 2026) only, needs 100 trades
const many = []; for (let i = 0; i < 120; i++) { many.push(row('2025-04-01', 650, 1, 10)); many.push(row('2025-04-01', 780, 1, -10)); many.push(row('2026-02-02', 780, 1, 50)); }
assert.deepStrictEqual(T.pickHours(many), { one: 10, two: 9 }, 'the 2026 (two = first hour of the block; a tie goes to the earlier block) trades are ignored');
assert.deepStrictEqual(T.pickHours(rows), { one: null, two: null }, 'too few trades: no window');

// stats and the frozen pass mark: both periods must clear it
const days = ['2025-05-01', '2025-05-02', '2025-05-03', '2025-05-04'], r2 = [];
days.forEach(d => { r2.push(row(d, 600, 1, 20)); r2.push(row(d, 700, 1, -20)); r2.push(row(d, 650, 1, 15)); r2.push(row(d, 750, 1, -15)); });
const kk = r2.map(r => r.g > 0);
const s = T.stats(r2, kk, days, 200, 1);
assert.ok(s.n > 0 && s.delta > 0 && s.avg01 > s.ctl01, JSON.stringify(s));
const good = { n: 9, delta: 5, ci95delta: [1, 9], dropBest5: 1, avg03: 1, ctl03: 0 };
assert.strictEqual(T.verdict({ dev: good, conf: good }), 'PASS (unproven)');
assert.strictEqual(T.verdict({ dev: good, conf: Object.assign({}, good, { ci95delta: [-1, 9] }) }), 'NOT SUPPORTED');
assert.strictEqual(T.verdict({ dev: good, conf: Object.assign({}, good, { avg03: -1 }) }), 'NOT SUPPORTED');
assert.strictEqual(T.verdict({ dev: good, conf: { n: 0 } }), 'INCONCLUSIVE');
console.log('auto entry study: all passed');
