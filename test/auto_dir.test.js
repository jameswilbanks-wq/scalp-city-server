/* bt48 AUTO direction filter (docs/auto-direction-filter-spec.md, FROZEN 2026-12-05): synthetic tests only, no network, no files. Run: node test/auto_dir.test.js
   Covers: the three direction measures, no-lookahead by truncation (and that planted leaks ARE caught), partition and all-days bookkeeping, equal-size random subsets, pass logic, control check. */
'use strict';
const assert = require('assert');
const D = require('../studies/study_auto_dir.js');
let pass = 0; const tests = [], t = (n, f) => tests.push([n, f]);

// one synthetic session: 09:30-15:59, a 1-minute bar each; price path set by fn(min)
function session(fn, vol) { const bars = []; for (let m = 570; m < 960; m++) { const c = fn(m); bars.push({ min: m, o: c, h: c + 0.05, l: c - 0.05, c, v: vol ? vol(m) : 100 }); } return bars; }
const rising = session(m => 100 + (m - 570) * 0.02), falling = session(m => 100 - (m - 570) * 0.02), flat = session(() => 100);

t('M1 day move: above prior close = +1, below = -1, equal or unknown = 0', () => {
  assert.strictEqual(D.dirAt(rising, 100, 700).m1, 1); assert.strictEqual(D.dirAt(rising, 105, 700).m1, -1);
  assert.strictEqual(D.dirAt(flat, 100, 700).m1, 0); assert.strictEqual(D.dirAt(flat, null, 700).m1, 0);
});
t('M2 VWAP: last close above session VWAP = +1, below = -1', () => {
  assert.strictEqual(D.dirAt(rising, 100, 700).m2, 1); assert.strictEqual(D.dirAt(falling, 100, 700).m2, -1); assert.strictEqual(D.dirAt(flat, 100, 700).m2, 0);
  const zeroVol = session(m => 100 + m * 0.01, () => 0); assert.strictEqual(D.dirAt(zeroVol, 100, 700).m2, 0, 'no volume: not computable');
});
t('M3 opening range: break above the 9:30-10:00 high = +1, below the low = -1, inside = 0; before 10:00 = 0', () => {
  const up = session(m => (m < 600 ? 100 : 101)), dn = session(m => (m < 600 ? 100 : 99)), inside = session(() => 100);
  assert.strictEqual(D.dirAt(up, 100, 700).m3, 1); assert.strictEqual(D.dirAt(dn, 100, 700).m3, -1); assert.strictEqual(D.dirAt(inside, 100, 700).m3, 0);
  assert.strictEqual(D.dirAt(up, 100, 599).m3, 0, 'range not complete before 10:00');
  assert.strictEqual(D.dirAt(up.filter(b => b.min >= 585), 100, 700).m3, 0, 'fewer than 20 range bars: not computable');
});
t('no-lookahead by truncation: bars at or after the entry minute are never read', () => {
  const noisy = session(m => 100 + Math.sin(m / 17) * 2 + (m % 7) * 0.03, m => 50 + (m % 13) * 11);
  const ok = fn => { for (const inMin of [600, 615, 660, 720, 840, 930]) { const cut = noisy.filter(b => b.min < inMin), a = fn(noisy, 99.5, inMin), b = fn(cut, 99.5, inMin); if (a.m1 !== b.m1 || a.m2 !== b.m2 || a.m3 !== b.m3) return false; } return true; };
  assert.ok(ok(D.dirAt), 'real function reads nothing at or after inMin');
  // planted leaks: read the entry bar itself; read the whole day. Both MUST be caught by the same check.
  const leakEntry = (bars, pc, inMin) => D.dirAt(bars, pc, inMin + 1), leakAll = (bars, pc) => D.dirAt(bars, pc, 99999);
  assert.ok(!ok(leakEntry), 'leak: includes the entry bar'); assert.ok(!ok(leakAll), 'leak: uses the whole day');
});
t('annotate and buildDayIndex: prior close is the previous prepared session; unknown trades are counted missing', () => {
  const bars = [], days = []; for (let d = 0; d < 2; d++) { const start = bars.length; session(m => 100 + d * 5 + (m - 570) * 0.01).forEach(b => bars.push(Object.assign({ day: '2026-01-0' + (d + 2) }, b))); days.push({ day: '2026-01-0' + (d + 2), start, end: bars.length - 1 }); }
  const idx = D.buildDayIndex({ bars, days }); assert.strictEqual(idx['2026-01-02'].prevClose, null); assert.strictEqual(idx['2026-01-03'].prevClose, bars[days[0].end].c);
  const r = D.annotate([{ sym: 'SPY', day: '2026-01-03', inMin: 700, side: 1, gross: 1 }, { sym: 'SPY', day: '2030-01-01', inMin: 700, side: 1, gross: 1 }], { SPY: idx });
  assert.strictEqual(r.missing, 1); assert.strictEqual(r.rows[0].m1, 1); assert.strictEqual(r.rows[1].m1, 0);
});

const dates = ['d1', 'd2', 'd3', 'd4'];
const mk = (day, side, gross, m1, reason) => ({ day, sym: 'SPY', side, gross, m1, m2: 0, m3: 0, reason: reason || 'stop' });
t('summarize: share of control is subset count over control count', () => {
  const rows = [mk('d1', 1, 5), mk('d1', -1, -3), mk('d2', 1, 9)]; assert.strictEqual(D.summarize(rows, dates, 1.0, 6).shareOfControl, 0.5);
});
t('summarize arithmetic (hand-computed): per-day mean counts days with no trade as zero', () => {
  const rows = [mk('d1', 1, 5), mk('d1', -1, -3), mk('d2', 1, 9)], s = D.summarize(rows, dates, 1.0);
  assert.strictEqual(s.meanPerDay, 2, 'nets 4, -4, 8 = 8 over 4 days'); assert.strictEqual(s.meanPerTrade, 2.67); assert.strictEqual(s.winPct, 66.67); assert.strictEqual(s.call.n, 2); assert.strictEqual(s.put.n, 1); assert.strictEqual(s.worstDay, 0);
});
t('agree and not-agree partition the control; zero direction counts as not-agree', () => {
  const rows = [mk('d1', 1, 5, 1), mk('d1', -1, -3, 1), mk('d2', 1, 9, 0), mk('d3', -1, 2, -1)], side = x => (x.side === 1 ? 1 : -1);
  const a = rows.filter(x => x.m1 === side(x)), n = rows.filter(x => x.m1 !== side(x)); assert.strictEqual(a.length + n.length, rows.length); assert.strictEqual(a.length, 2); assert.strictEqual(n.length, 2);
});
t('random subsets: size matches the Agree subset, deterministic for a seed, sorted, within the possible range', () => {
  const ctl = []; for (let i = 0; i < 50; i++) ctl.push(mk(dates[i % 4], 1, i - 25, 0)); // gross -25..24, net -26..23
  const a = D.randomSubsets(ctl, 10, dates, 1.0, 200, 7), b = D.randomSubsets(ctl, 10, dates, 1.0, 200, 7), c = D.randomSubsets(ctl, 10, dates, 1.0, 200, 8);
  assert.strictEqual(a.size, 10); assert.deepStrictEqual(a.perTrade.sorted, b.perTrade.sorted); assert.notDeepStrictEqual(a.perTrade.sorted, c.perTrade.sorted);
  assert.ok(a.perTrade.sorted[a.perTrade.sorted.length - 1] <= 23 + 1e-9 && a.perTrade.sorted[0] >= -26 - 1e-9);
  assert.strictEqual(D.randomSubsets(ctl, 500, dates, 1.0, 10, 1).size, 50, 'size capped at control size');
});
t('bootstrap: interval is ordered and deterministic; a subset equal to the control has zero difference', () => {
  const rows = []; for (let i = 0; i < 40; i++) rows.push(mk(dates[i % 4], 1, 3 + (i % 5), 1));
  const x = D.bootPerTrade(rows, dates, 1.0, 300, 3), y = D.bootPerTrade(rows, dates, 1.0, 300, 3); assert.deepStrictEqual(x, y); assert.ok(x[0] <= x[1]);
  assert.deepStrictEqual(D.bootDiffPerDay(rows, rows, dates, 1.0, 300, 3), [0, 0]);
});
t('run: a measure with a real edge passes both periods; a measure that is just chance does not', () => {
  // m1 agrees only on winning trades (edge); m2 is independent of outcome (chance); m3 is always 0 (keeps no Agree trades). Two periods, enough trades.
  const build = seed => { const rows = [], ds = []; let s = seed; const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    for (let d = 0; d < 400; d++) { const day = 'p' + seed + '-' + d; ds.push(day); for (let k = 0; k < 2; k++) { const win = r() < 0.4, side = r() < 0.5 ? 1 : -1, gross = win ? 12 : -9; rows.push({ day, sym: 'SPY', side, gross, reason: 'stop', m1: win ? side : -side, m2: r() < 0.5 ? side : -side, m3: 0 }); } }
    return { rows, dates: ds }; };
  const res = D.run({ older: build(1), recent: build(2) }, { draws: 200, boot: 300 });
  assert.strictEqual(res.byMeasure.m1.passesBothPeriods, true, 'edge measure passes'); assert.strictEqual(res.byMeasure.m2.passesBothPeriods, false, 'chance measure fails');
  assert.strictEqual(res.byMeasure.m3.passesBothPeriods, false, 'all-zero direction keeps no Agree trades'); assert.strictEqual(res.anyPass, true);
  assert.ok(res.periods.older.measures.m1.agree.trades >= D.MIN_TRADES);
});
t('cellPass enforces each condition on its own (below 300 trades fails; worse than Not-agree fails; interval, random control)', () => {
  const base = () => ({ agree: { ci95PerTrade: [0.5, 2], meanPerTrade: 1, meanPerDay: 1, trades: 400 }, notAgree: { meanPerTrade: -1 }, random: { perTrade: { p975: 0.5 }, perDay: { p975: 0.5 } } });
  assert.strictEqual(D.cellPass(base()).pass, true);
  let c = base(); c.agree.trades = 299; assert.strictEqual(D.cellPass(c).pass, false); c = base(); c.notAgree.meanPerTrade = 2; assert.strictEqual(D.cellPass(c).pass, false);
  c = base(); c.agree.ci95PerTrade = [-0.1, 2]; assert.strictEqual(D.cellPass(c).pass, false); c = base(); c.random.perDay.p975 = 5; assert.strictEqual(D.cellPass(c).pass, false);
});
t('controlCheck: expected bt39 headline numbers are pinned, and a wrong trade count or day count is rejected', () => {
  assert.strictEqual(D.EXPECT.older.trades, 4652); assert.strictEqual(D.EXPECT.recent.trades, 1707); assert.strictEqual(D.EXPECT.older.days, 1993); assert.strictEqual(D.EXPECT.recent.days, 729);
  const mkPeriod = (n, days, perTrade) => { const ds = []; for (let i = 0; i < days; i++) ds.push('x' + i); const rows = []; for (let i = 0; i < n; i++) rows.push({ day: ds[i % days], gross: perTrade + 1, side: 1 }); return { rows, dates: ds }; };
  // right counts and per-trade mean, per-day mean = perTrade * n / days (= -1.28*4652/1993 = -2.99 and -1.55*1707/729 = -3.63 on exact arithmetic): the saved bt39 values must round to the pinned ones.
  const good = { older: mkPeriod(4652, 1993, -1.28), recent: mkPeriod(1707, 729, -1.55) }, g = D.controlCheck(good, 0.02);
  assert.strictEqual(g.older.trades, 4652); assert.strictEqual(g.older.days, 1993); assert.strictEqual(g.older.ok, true); assert.strictEqual(g.recent.ok, true); assert.strictEqual(g.ok, true);
  assert.strictEqual(D.controlCheck({ older: mkPeriod(4651, 1993, -1.28), recent: mkPeriod(1707, 729, -1.55) }, 0.02).ok, false, 'one trade short');
  assert.strictEqual(D.controlCheck({ older: mkPeriod(4652, 1993, -1.28) }).ok, false, 'missing period');
});

(async () => { for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.log('FAIL ' + n + '\n' + (e && e.stack || e)); } } console.log(pass + '/' + tests.length + ' passed'); process.exit(pass === tests.length ? 0 : 1); })();
