/* bt64 ORB absorption v2 (studies/study_orb_absorption_v2.js): ET conversion, regular-session filter, paging, the dev run on a stub, and the frozen pass rule. Run: node test/orb_absorption_v2.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), A = require('../studies/study_orb_absorption_v2.js'), D = require('../studies/study_orb_discovery.js');
assert.deepStrictEqual(A.etParts('2018-01-03T14:30:00Z'), { d: '2018-01-03', m: 570 }, 'winter 14:30Z is 09:30 ET');
assert.deepStrictEqual(A.etParts('2018-07-03T13:30:00Z'), { d: '2018-07-03', m: 570 }, 'summer 13:30Z is 09:30 ET');
const days = A.toDays([{ t: '2018-01-03T14:29:00Z', o: 1, h: 1, l: 1, c: 1, v: 1 }, { t: '2018-01-03T14:30:00Z', o: 2, h: 2, l: 2, c: 2, v: 2 }, { t: '2018-01-03T20:59:00Z', o: 3, h: 3, l: 3, c: 3, v: 3 }, { t: '2018-01-03T21:00:00Z', o: 4, h: 4, l: 4, c: 4, v: 4 }]);
assert.deepStrictEqual(days['2018-01-03'].map(b => b.m), [570, 959], 'only 09:30-15:59 ET kept');
// stub Alpaca: 45 winter days of the up-day pattern, two pages per symbol
const f = m => m < 585 ? 100 : Math.min(100 + (m - 584) * 0.1, 110), all = [];
for (let k = 0; k < 45; k++) { const d = new Date(Date.UTC(2018, 0, 2 + k)).toISOString().slice(0, 10); for (let m = 570; m < 960; m++) { const o = f(m), c = f(m + 1), hh = 14 * 60 + 30 + (m - 570), t = d + 'T' + String(Math.floor(hh / 60)).padStart(2, '0') + ':' + String(hh % 60).padStart(2, '0') + ':00Z'; all.push({ t, o, h: Math.max(o, c) + 0.05, l: Math.min(o, c) - 0.05, c, v: 100 }); } }
let calls = 0; const ap = async (p, q) => { calls++; assert.strictEqual(p, '/v2/stocks/bars'); assert.strictEqual(q.feed, 'iex'); const half = Math.floor(all.length / 2), first = !q.page_token; return { bars: { [q.symbols]: first ? all.slice(0, half) : all.slice(half) }, next_page_token: first ? 'p2' : null }; };
(async () => {
  const out = await A.runDev(ap, 0);
  assert.strictEqual(calls, 4, 'two symbols, two pages each'); assert.deepStrictEqual([out.counts.SPY.bars, out.counts.SPY.days], [45 * 390, 45]);
  assert.ok(out.rl === 1.0 && out.devDays === 30 && out.dev.H1.trades === 60 && out.dev.H1.tooFew, '45 days minus 15 warm-up = 30 days, 2 symbols = 60 trades, flagged too few');
  assert.ok(out.parts['2018-2019'].days === 30 && out.parts['2020'].days === 0, 'dev parts split by year');
  // pass rule: needs dev better, dev p < 0.025, seen same sign, and >= 100 trades in both
  const mk = (t, diff, p) => ({ H1: { trades: t, diffPerDay: diff, pNotBetter: p, tooFew: t < 100 }, H2: { trades: t, diffPerDay: -0.1, pNotBetter: 0.9, tooFew: t < 100 } });
  assert.strictEqual(A.verdict(mk(500, 0.05, 0.01), mk(500, 0.01, 0.4)).H1.pass, true);
  assert.strictEqual(A.verdict(mk(500, 0.05, 0.03), mk(500, 0.01, 0.4)).H1.pass, false, 'p 0.03 is above the 0.025 bar');
  assert.strictEqual(A.verdict(mk(500, 0.05, 0.01), mk(500, -0.01, 0.6)).H1.pass, false, 'seen sign flips');
  assert.strictEqual(A.verdict(mk(99, 0.05, 0.001), mk(500, 0.01, 0.4)).H1.tooFewToJudge, true, 'under 100 trades is too few, never a pass');
  assert.strictEqual(A.verdict(mk(99, 0.05, 0.001), mk(500, 0.01, 0.4)).H1.pass, false);
  // looser flag is looser, default flag unchanged (bt62)
  const mv = Array.from({ length: 30 }, (_, m) => ({ m: 570 + m, o: 100, h: 100.5, l: 100, c: 100, v: 100 })); mv[25] = { m: 595, o: 100, h: 100.5, l: 100, c: 100, v: 300 };
  assert.deepStrictEqual([D.absFlags(mv)[25], D.absFlags(mv, 1.0)[25]], [false, true], 'range equal to the median fails 0.5x, passes 1.0x');
  const src = fs.readFileSync(path.join(__dirname, '..', 'studies', 'study_orb_absorption_v2.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''); assert.ok(!/place_|\/v2\/orders|kset\(|writeFile|method: ?'(POST|DELETE|PATCH)/.test(src), 'read-only');
  console.log('orb absorption v2: all passed');
})().catch(e => { console.error(e); process.exit(1); });
