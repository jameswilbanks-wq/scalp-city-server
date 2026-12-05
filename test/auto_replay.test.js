/* bt42 AUTO exit replay: the simulation rules, the contract symbols, and that the study only reads. James 2026-12-03: "yes, run the replay". Run: node test/auto_replay.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const S = require('../studies/study_auto_replay.js'), SRC = fs.readFileSync(path.join(__dirname, '..', 'studies/study_auto_replay.js'), 'utf8'), SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
let pass = 0; const tests = []; const t = (n, f) => tests.push([n, f]);
const T0 = Date.parse('2026-12-03T18:00:00Z'), FLAT = Date.parse('2026-12-03T20:59:00Z');
const mk = px => px.map((c, i) => ({ t: T0 + (i + 1) * 60000, c }));   // first bar starts one minute after the entry minute
const V = S.VARIANTS;
t('target at +100% fires first, even in the same minute a stop level would hold', () => { const r = S.simulate(mk([1.0, 2.0]), T0, 1.0, 1.0, FLAT, V.R0); assert.strictEqual(r.reason, 'target'); assert.strictEqual(Math.round(r.pnl), 100); });
t('premium stop: 30% fires at 0.70 and not at 0.71; R1 (40%) and R3 (none) hold through it', () => {
  assert.strictEqual(S.simulate(mk([0.71, 0.7]), T0, 1.0, 1.0, FLAT, V.R0).reason, 'stop'); assert.strictEqual(S.simulate(mk([0.71, 0.72, 0.9]), T0, 1.0, 1.0, FLAT, V.R0).reason, 'time');
  const dip = mk([0.69, 0.8, 1.3]); assert.strictEqual(S.simulate(dip, T0, 1.0, 1.0, FLAT, V.R0).reason, 'stop'); assert.strictEqual(S.simulate(dip, T0, 1.0, 1.0, FLAT, V.R1).reason, 'time'); assert.strictEqual(S.simulate(dip, T0, 1.0, 1.0, FLAT, V.R3).reason, 'time');
  assert.strictEqual(S.simulate(mk([0.59, 1.0]), T0, 1.0, 1.0, FLAT, V.R1).reason, 'stop'); assert.strictEqual(S.simulate(mk([0.59, 1.0]), T0, 1.0, 1.0, FLAT, V.R2).reason, 'time');
});
t('give-back: armed at +50%, exits when the gain is half gone; break-even: armed at +15%, exits at the price paid; give-back wins when both apply (book order)', () => {
  const g = S.simulate(mk([1.4, 1.6, 1.3]), T0, 1.0, 1.0, FLAT, V.R0); assert.strictEqual(g.reason, 'give-back'); assert.strictEqual(Math.round(g.pnl), 30);
  const b = S.simulate(mk([1.2, 1.0]), T0, 1.0, 1.0, FLAT, V.R0); assert.strictEqual(b.reason, 'break-even'); assert.strictEqual(Math.round(b.pnl), 0);
  assert.strictEqual(S.simulate(mk([1.2, 1.0, 0.9]), T0, 1.0, 1.0, FLAT, V.R4).reason, 'time', 'R4 has no break-even');
  assert.strictEqual(S.simulate(mk([1.6, 1.3, 1.9]), T0, 1.0, 1.0, FLAT, V.R5).reason, 'time', 'R5 has no give-back');
});
t('time exit at 15:59 ET; the last bar is used when the data ends early; no bars after the entry gives null', () => {
  const late = [{ t: Date.parse('2026-12-03T20:58:00Z'), c: 0.8 }]; assert.strictEqual(S.simulate(late, T0, 1.0, 1.0, FLAT, V.R0).reason, 'time');
  assert.strictEqual(S.simulate(mk([0.9, 0.95]), T0, 1.0, 1.0, FLAT, V.R0).exitT, T0 + 180000); assert.strictEqual(S.simulate([], T0, 1.0, 1.0, FLAT, V.R0), null);
  assert.strictEqual(S.simulate([{ t: T0 - 120000, c: 0.1 }], T0, 1.0, 1.0, FLAT, V.R0), null, 'bars from before the entry are ignored');
});
t('contract symbols: recorded id is used; otherwise built (single names with half-dollar strikes too)', () => {
  assert.strictEqual(S.occ({ inst: 'QQQ261203C00671000' }), 'QQQ261203C00671000'); assert.strictEqual(S.occ({ sym: 'NVDA', exp: '2026-11-30', type: 'call', strike: 150 }), 'NVDA261130C00150000'); assert.strictEqual(S.occ({ sym: 'AMZN', exp: '2026-11-30', type: 'call', strike: 257.5 }), 'AMZN261130C00257500'); assert.strictEqual(S.occ({ sym: 'SPY', exp: '2026-12-03', type: 'put', strike: 735 }), 'SPY261203P00735000');
});
t('analyze: totals, deltas, validation, skipped trades without bars', () => {
  const day = '2026-12-03', rows = [
    { day, sym: 'QQQ', entryT: '2026-12-03T18:00:00Z', entryAsk: 1.0, peak0: 1.0, reason: 'option stop', pnl: -31, bars: mk([0.9, 0.69, 0.8, 1.3, 1.1]) },
    { day, sym: 'QQQ', entryT: '2026-12-03T18:00:00Z', entryAsk: 1.0, peak0: 1.0, reason: 'auto target 100%', pnl: 100, bars: mk([1.2, 1.5, 2.0, 1.0, 1.0]) },
    { day, sym: 'SPY', entryT: '2026-12-03T18:00:00Z', entryAsk: 1.0, peak0: 1.0, reason: 'stock stop', pnl: -20, bars: [] }];
  const a = S.analyze(rows); assert.strictEqual(a.used, 2); assert.strictEqual(a.skipped.length, 1);
  assert.strictEqual(a.variants.R0.total, 69, 'stop -31 + target +100'); assert.strictEqual(a.variants.R1.total > a.variants.R0.total, true, 'looser stop holds the dip to 1.30 / 1.10 here'); assert.strictEqual(a.actual.total, 69);
  assert.deepStrictEqual([a.validation.premiumTrades, a.validation.withinFifteenDollars, a.validation.sameExitReason], [2, 2, 2]); assert.strictEqual(a.byTrade.length, 2);
});
t('study only reads: no order, no broker trading call, no secrets, no write other than the one kv key from the loader; wired once, behind an empty-key check', () => {
  assert.ok(!/require\(|process\.env|\/orders|POST|apTrade|supabase|APCA|fetch\(/i.test(SRC.replace(/\/\*[\s\S]*?\*\//, '')), 'no requires, env, orders, network of its own');
  assert.ok(/if \(await kget\('bt42'\)\) return; await kset\('bt42', await require\('\.\/studies\/study_auto_replay\.js'\)\(ap, async \(\) =>/.test(SRV), 'server.js runs it once and saves bt42'); assert.strictEqual((SRV.match(/kset\('bt42'/g) || []).length, 1);
});
(async () => { for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.log('FAIL ' + n + '\n' + (e && e.stack || e)); } } console.log(pass + '/' + tests.length + ' passed'); process.exit(pass === tests.length ? 0 : 1); })();
