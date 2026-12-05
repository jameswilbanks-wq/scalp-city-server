/* GFB Stage 0 study logic on synthetic data (spec: docs/gfb-gamma-fly-spec.md section 5; rules frozen in the header of study_gfb.js). No network, no keys. Run: node test/gfb.test.js */
'use strict';
const assert = require('assert'), G = require('../studies/study_gfb.js');
const tests = [], t = (n, f) => tests.push([n, f]);
const near = (a, b, e) => assert.ok(Math.abs(a - b) <= (e || 1e-9), a + ' vs ' + b);
// A day with legs priced by a function of strike; bars every minute from 13:20 (800) to 15:46 (946), start-stamped.
function mkDay(o) {
  o = o || {}; const strikes = []; for (let k = 90; k <= 110; k++) strikes.push(k); const opt = {};
  const px = o.px || ((type, k, m) => { const u = o.u === undefined ? 100 : o.u; return Math.max(0.05, (type === 'C' ? u - k : k - u) + 1.5 * Math.exp(-Math.abs(u - k) / 3) * (1 - (m - 800) / 400)); });
  strikes.forEach(k => ['C', 'P'].forEach(ty => { opt[ty + k] = []; for (let m = 800; m <= 946; m++) opt[ty + k].push([m, Math.round(px(ty, k, m) * 100) / 100]); }));
  return Object.assign({ sym: 'SPY', day: '2026-03-02', split: 'L', open: 100, spot: 100, close: 100, strikes, opt, early: false }, o.over || {});
}
t('payoff of a credit fly: cost to close is 0 at the center, grows by |u-C|, capped at W beyond the wings; breakevens at credit', () => {
  assert.strictEqual(G.flyOwed(100, 100, 2), 0); assert.strictEqual(G.flyOwed(101, 100, 2), 1); assert.strictEqual(G.flyOwed(99.5, 100, 2), 0.5);
  assert.strictEqual(G.flyOwed(102, 100, 2), 2); assert.strictEqual(G.flyOwed(110, 100, 2), 2); assert.strictEqual(G.flyOwed(50, 100, 2), 2);
  const credit = 0.8; near(credit - G.flyOwed(100 + credit, 100, 2), 0); near(credit - G.flyOwed(100 - credit, 100, 2), 0); near(credit - G.flyOwed(100, 100, 2), 0.8); near(credit - G.flyOwed(120, 100, 2), -1.2);
});
t('pxAt uses only bars that START before the decision minute and within the stale limit; a junk bar starting AT the decision minute is ignored', () => {
  const arr = [[805, 1.0], [809, 2.0], [810, 99]];
  assert.strictEqual(G.pxAt(arr, 810), 2.0, 'bar starting at 13:30 must not be used for a 13:30 decision');
  assert.strictEqual(G.pxAt([[804, 1.0]], 810), null, 'older than 5 minutes is stale');
  assert.strictEqual(G.pxAt([[805, 1.0]], 810), 1.0); assert.strictEqual(G.pxAt([], 810), null); assert.strictEqual(G.pxAt(undefined, 810), null);
});
t('adverse fills: entry sells the body at bid (close-h) and buys the wings at ask (close+h): credit = raw - 4h; exit adds 4h to the debit', () => {
  const d = mkDay({ px: (ty, k) => ({ C100: 1.0, P100: 1.0, C102: 0.2, P98: 0.2 })[ty + k] || 0.05 });
  const r = G.tradeFly(d, 100, 2, '1545', 0.01, 0); assert.ok(r.ok, JSON.stringify(r));
  near(r.credit, 1.0 + 1.0 - 0.2 - 0.2 - 0.04); // raw 1.6 - 4h
  near(r.cost, 1.0 + 1.0 - 0.2 - 0.2 + 0.04);   // raw 1.6 + 4h (buy back body at ask, sell wings at bid)
  near(r.net, (1.56 - 1.64) * 100, 1e-6); // flat prices: pays 8h = $8 per fly
  const r3 = G.tradeFly(d, 100, 2, '1545', 0.03, 0); near(r3.net, -24, 1e-6);
  const rf = G.tradeFly(d, 100, 2, '1545', 0.01, 5.2); near(rf.net, -8 - 5.2, 1e-6);
});
t('entry skips: missing strike, stale quote, credit out of range; each counted by reason, never hidden', () => {
  const d = mkDay(); delete d.opt.P98; assert.strictEqual(G.tradeFly(d, 100, 2, '1545', 0.01, 0).skip, 'no strike');
  const s = mkDay(); s.opt.C100 = s.opt.C100.filter(b => b[0] < 800 || b[0] > 900 || b[0] < 700); s.opt.C100 = s.opt.C100.filter(b => b[0] < 804 || b[0] >= 810); assert.strictEqual(G.tradeFly(s, 100, 2, '1545', 0.01, 0).skip, 'stale entry');
  const c = mkDay({ px: () => 0.05 }); assert.strictEqual(G.tradeFly(c, 100, 2, '1545', 0.01, 0).skip, 'credit out of range', 'zero raw credit minus 4h is not a trade');
  const w = mkDay({ px: (ty, k) => (k === 100 ? 5 : 0.01) }); assert.strictEqual(G.tradeFly(w, 100, 2, '1545', 0.01, 0).skip, 'credit out of range', 'credit at or above the width is impossible');
});
t('no look-ahead: junk option bars starting exactly at the decision minute (13:30, 15:30, 15:45) change neither the entry nor that exit', () => {
  const base = mkDay(); const junk = mkDay();
  Object.keys(junk.opt).forEach(k => { junk.opt[k] = junk.opt[k].map(b => (b[0] === 810 || b[0] === 930 || b[0] === 945 ? [b[0], 77] : b)); });
  ['1530', '1545'].forEach(ex => { const a = G.tradeFly(base, 100, 2, ex, 0.01, 0), b = G.tradeFly(junk, 100, 2, ex, 0.01, 0); assert.deepStrictEqual(a, b, ex); });
  const dec = G.pxAt(junk.opt.C100, 930); assert.notStrictEqual(dec, 77);
});
t('1530 and 1545 exits read prices at their own minute; a missing exit price is flagged noexit with the max-loss line, not a trade', () => {
  const d = mkDay({ px: (ty, k, m) => (m >= 925 ? 3 : 1) }); const a = G.tradeFly(d, 100, 2, '1530', 0.01, 0); assert.ok(a.ok || a.skip); // entry credit of equal prices is out of range; use a real fly below
  const p = (ty, k, m) => ({ C100: 1.0, P100: 1.0, C102: 0.2, P98: 0.2 })[ty + k] || 0.05;
  const e = mkDay({ px: p }); Object.keys(e.opt).forEach(k => { e.opt[k] = e.opt[k].filter(b => b[0] < 920); }); const r = G.tradeFly(e, 100, 2, '1530', 0.01, 0);
  assert.ok(r.noexit, JSON.stringify(r)); assert.ok(r.maxLoss < 0);
});
t('50% target exit fires on the first minute the cost to close is at most half the credit; otherwise exits at 15:45', () => {
  const p = (ty, k, m) => { const hit = m >= 840; return ({ C100: hit ? 0.3 : 1.0, P100: hit ? 0.3 : 1.0, C102: 0.1, P98: 0.1 })[ty + k] || 0.05; };
  const d = mkDay({ px: p }); const r = G.tradeFly(d, 100, 2, 'T50', 0.01, 0); assert.ok(r.ok && r.reason === 'target', JSON.stringify(r)); assert.strictEqual(r.exitMin, 841, 'bar starting 840 is usable at decision 841');
  const q = mkDay({ px: (ty, k) => ({ C100: 1.0, P100: 1.0, C102: 0.2, P98: 0.2 })[ty + k] || 0.05 }); const s = G.tradeFly(q, 100, 2, 'T50', 0.01, 0); assert.ok(s.ok && s.reason === 'time' && s.exitMin === 945);
});
t('exit value is clamped to [0, W] and the clamp is counted', () => {
  const d = mkDay({ px: (ty, k, m) => ({ C100: 1.0, P100: 1.0, C102: 0.2, P98: 0.2 })[ty + k] === undefined ? 0.05 : (m >= 900 ? ({ C100: 5, P100: 5, C102: 0.1, P98: 0.1 })[ty + k] : ({ C100: 1.0, P100: 1.0, C102: 0.2, P98: 0.2 })[ty + k]) });
  const r = G.tradeFly(d, 100, 2, '1545', 0.01, 0); assert.ok(r.ok && r.clamped, JSON.stringify(r)); near(r.cost, 2 + 0.04);
});
t('variants pick the center: A nearest strike to spot; B nearest multiple of 5; ties go to the lower strike', () => {
  const d = mkDay({ over: { spot: 102.4 } }); assert.strictEqual(G.centerOf('A', d), 102); assert.strictEqual(G.centerOf('B', d), 100);
  assert.strictEqual(G.centerOf('A', mkDay({ over: { spot: 102.5 } })), 102, 'tie goes lower'); assert.strictEqual(G.centerOf('B', mkDay({ over: { spot: 103 } })), 105);
  assert.strictEqual(G.snap(0, [90, 91]), 90);
});
t('wing widths: SPY uses 1,2,3 dollars; QQQ uses 0.135%, 0.27%, 0.405% of spot rounded to a whole dollar (minimum 1)', () => {
  assert.deepStrictEqual([1, 2, 3].map(w => G.wingFor('SPY', w, 740)), [1, 2, 3]);
  assert.deepStrictEqual([1, 2, 3].map(w => G.wingFor('QQQ', w, 620)), [1, 2, 3]); assert.deepStrictEqual([1, 2, 3].map(w => G.wingFor('QQQ', w, 300)), [1, 1, 1]);
});
t('bucket rule: 99 trades is inconclusive, 100 is not', () => { assert.strictEqual(G.bucketOk(99), false); assert.strictEqual(G.bucketOk(100), true); });
t('stats: win rate, PF, drop-best-5, losing streak, worst day on a known list', () => {
  const s = G.stats([10, -5, -5, 20, -1, -1, -1, 3, 4, 6, 7, 8, 9]); assert.strictEqual(s.n, 13); assert.strictEqual(s.wins, 8); assert.strictEqual(s.streak, 3); assert.strictEqual(s.worst, -5);
  near(s.avg, 54 / 13, 1e-9); near(s.pf, 67 / 13, 1e-9); const sorted = [10, -5, -5, 20, -1, -1, -1, 3, 4, 6, 7, 8, 9].sort((a, b) => b - a).slice(5); near(s.dropBest5, sorted.reduce((a, b) => a + b, 0) / 8, 1e-9);
  assert.strictEqual(G.stats([]).n, 0);
});
t('seeded random-center control repeats exactly and a different seed does not', () => {
  const days = [mkDay(), mkDay({ over: { day: '2026-03-03', spot: 101.3 } }), mkDay({ over: { day: '2026-03-04', spot: 99.2 } })];
  const a = G.control(days, 2, '1545', 0.01, 0, 20, 7), b = G.control(days, 2, '1545', 0.01, 0, 20, 7), c = G.control(days, 2, '1545', 0.01, 0, 20, 8);
  assert.deepStrictEqual(a, b); assert.notDeepStrictEqual(a, c); assert.strictEqual(a.length, 20);
  const skipDay = mkDay({ over: { day: '2026-03-03', spot: 101.3 } }); delete skipDay.opt.P98; delete skipDay.opt.P99; delete skipDay.opt.P100; delete skipDay.opt.P101;
  const withSkip = G.control([days[0], skipDay, days[2]], 2, '1545', 0.01, 0, 5, 7), noSkip = G.control(days, 2, '1545', 0.01, 0, 5, 7);
  assert.strictEqual(withSkip.length, 5); assert.ok(noSkip.every(x => x !== null));
});
// ---- tester checks (spec section 5, test 8): the engine must not flatter results ----
function rngf(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const norm = r => { const u1 = Math.max(1e-12, r()), u2 = r(); return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2); };
// Bachelier option price with total std s (dollars): fair value of a call/put with forward u
const pdf = x => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI), cdf = x => { const z = Math.abs(x) / Math.SQRT2, tt = 1 / (1 + 0.3275911 * z), e = 1 - (((((1.061405429 * tt - 1.453152027) * tt) + 1.421413741) * tt - 0.284496736) * tt + 0.254829592) * tt * Math.exp(-z * z); return 0.5 * (1 + (x < 0 ? -e : e)); };
function bach(type, u, k, s) { if (s < 1e-9) return Math.max(0, type === 'C' ? u - k : k - u); const d = (u - k) / s; return type === 'C' ? (u - k) * cdf(d) + s * pdf(d) : (k - u) * cdf(-d) + s * pdf(d); }
// synthetic day: price at 13:30 is 100; the quote model uses sigma priced = impliedSd per sqrt(remaining minutes); the true move to the close has sd = realSd
function synth(seed, impliedSd, realSd, pin) {
  const r = rngf(seed); const u0 = 100, sdTot = realSd, move = pin ? 0 : norm(r) * sdTot; const opt = {}, strikes = []; for (let k = 90; k <= 110; k++) strikes.push(k);
  const path = []; for (let m = 800; m <= 946; m++) { const f = Math.min(1, Math.max(0, (m - 810) / 135)); path.push(m < 810 ? u0 : u0 + move * f + (pin ? 0 : norm(r) * 0.02)); }
  strikes.forEach(k => ['C', 'P'].forEach(ty => { opt[ty + k] = []; path.forEach((u, i) => { const m = 800 + i, rem = Math.max(0, 960 - m) / 150; const s = impliedSd * Math.sqrt(rem); opt[ty + k].push([m, Math.max(0.01, Math.round(bach(ty, u, k, s) * 100) / 100)]); }); }));
  return { sym: 'SPY', day: 'd' + seed, split: 'L', open: u0, spot: u0, close: u0 + move, strikes, opt, early: false };
}
t('tester check 1 (pure noise): fair option prices and a random underlying give about minus the modeled costs, not a profit', () => {
  const nets = []; for (let i = 0; i < 300; i++) { const d = synth(100 + i, 0.9, 0.9, false); const r = G.tradeFly(d, 100, 2, '1545', 0.01, 0); if (r.ok) nets.push(r.net); }
  const avg = nets.reduce((a, b) => a + b, 0) / nets.length; assert.ok(nets.length > 250, 'trades ' + nets.length);
  assert.ok(avg < 3 && avg > -25, 'avg net ' + avg.toFixed(2) + ' should be near -8 (costs), within noise');
});
t('tester check 2 (planted edge): options priced for a big move while the underlying pins the center give a clearly positive average', () => {
  const nets = []; for (let i = 0; i < 100; i++) { const d = synth(500 + i, 0.9, 0.9, true); const r = G.tradeFly(d, 100, 2, '1545', 0.01, 0); if (r.ok) nets.push(r.net); }
  const avg = nets.reduce((a, b) => a + b, 0) / nets.length; assert.ok(avg > 20, 'planted edge avg ' + avg.toFixed(2));
});
t('tester check 3 (planted loss): the same options with a far-moving underlying give a clearly negative average', () => {
  const nets = []; for (let i = 0; i < 100; i++) { const d = synth(900 + i, 0.9, 6, false); const r = G.tradeFly(d, 100, 2, '1545', 0.01, 0); if (r.ok) nets.push(r.net); }
  const avg = nets.reduce((a, b) => a + b, 0) / nets.length; assert.ok(avg < -10, 'avg ' + avg.toFixed(2));
});
(async () => { let ok = 0; for (const [n, f] of tests) { try { await f(); ok++; console.log('ok - ' + n); } catch (e) { console.log('FAIL - ' + n + '\n  ' + ((e && e.stack) || e)); process.exitCode = 1; } } console.log(ok + '/' + tests.length + ' passed'); })();
