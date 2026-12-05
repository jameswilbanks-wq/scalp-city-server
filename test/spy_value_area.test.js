/* bt50 study (James 2026-12-05: "yes, run the study on idea 1"; spec docs/spy-value-area-study-spec.md, FROZEN before any data).
   Tests the pure functions of studies/study_spy_value_area.js and one end-to-end run on a MOCKED Alpaca call. Reads nothing from the network, places nothing. Run: node test/spy_value_area.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const S = require('../studies/study_spy_value_area.js'), SC = require('../studies/study_spy_signal_count.js'), LE = require('../src/levels_ext.js');
const tests = [], t = (n, f) => tests.push([n, f]);
const bar = (m, o, c, extra) => Object.assign({ m, o, h: Math.max(o, c) + 0.02, l: Math.min(o, c) - 0.02, c, v: 1000 }, extra || {});
// A full session of 390 one-minute bars for a winter day (09:30 ET = 14:30Z). level shifts the price band; i % 20 spreads the prices so a value area exists.
function session(day, level) { const t0 = Date.parse(day + 'T14:30:00Z'), out = []; for (let i = 0; i < 390; i++) { const c = level + (i % 20) * 0.05; out.push({ t: t0 + i * 60000, m: 570 + i + 1, o: c, h: c + 0.02, l: c - 0.02, c, v: 100 + (i % 7) }); } return out; }

t('classify: both boundaries are INSIDE; call above VAH and put below VAL are OUT_WITH; the mirror cases are OUT_AGAINST', () => {
  const p = { vah: 101, val: 99 };
  assert.strictEqual(S.classify('C', 101, p), 'INSIDE'); assert.strictEqual(S.classify('P', 99, p), 'INSIDE'); assert.strictEqual(S.classify('C', 100, p), 'INSIDE');
  assert.strictEqual(S.classify('C', 101.01, p), 'OUT_WITH'); assert.strictEqual(S.classify('P', 98.99, p), 'OUT_WITH');
  assert.strictEqual(S.classify('C', 98.99, p), 'OUT_AGAINST'); assert.strictEqual(S.classify('P', 101.01, p), 'OUT_AGAINST');
});
t('outcome: entry is the OPEN of the bar that starts at m (ends m+1); exits are the closes of the bars ending m+1..m+4; puts are sign-flipped; no negative zero', () => {
  const by = new Map([[601, bar(601, 100.00, 100.05)], [602, bar(602, 100.05, 100.10)], [603, bar(603, 100.10, 100.00)], [604, bar(604, 100.00, 99.90)]]);
  assert.deepStrictEqual(S.outcome(by, 600, 'C'), [5, 10, 0, -10]); assert.deepStrictEqual(S.outcome(by, 600, 'P'), [-5, -10, 0, 10]);
  assert.ok(Object.is(S.outcome(by, 600, 'P')[2], 0), 'a put with a flat move is +0');
});
t('outcome: a missing or invalid bar anywhere in the four-minute window excludes the signal (halt rule)', () => {
  const mk = skip => new Map([601, 602, 603, 604].filter(m => m !== skip).map(m => [m, bar(m, 100, 100.01)]));
  [601, 602, 603, 604].forEach(m => assert.strictEqual(S.outcome(mk(m), 600, 'C'), null, 'missing ' + m));
  const bad = mk(); bad.set(603, bar(603, 100, 100.01, { v: 0 })); assert.strictEqual(S.outcome(bad, 600, 'C'), null);
});
t('profilesFor: day i uses day i-1 ONLY (the first day is skipped; changing today never changes today; changing yesterday does)', () => {
  const A = { day: '2026-01-05', bars: session('2026-01-05', 100) }, B = { day: '2026-01-06', bars: session('2026-01-06', 105) }, C = { day: '2026-01-07', bars: session('2026-01-07', 110) };
  const p1 = S.profilesFor([A, B, C]); assert.ok(p1.get('2026-01-05').skip); const exp = LE.volProfile(A.bars, A.day, 960);
  assert.deepStrictEqual(p1.get('2026-01-06'), { poc: exp.poc, vah: exp.vah, val: exp.val });
  const C2 = { day: C.day, bars: session(C.day, 200) }; assert.deepStrictEqual(S.profilesFor([A, B, C2]).get('2026-01-07'), p1.get('2026-01-07'), 'only B feeds C');
  assert.deepStrictEqual(S.profilesFor([A, B, C2]).get('2026-01-06'), p1.get('2026-01-06'));
  const A2 = { day: A.day, bars: session(A.day, 300) }; assert.notDeepStrictEqual(S.profilesFor([A2, B, C]).get('2026-01-06'), p1.get('2026-01-06'));
  const thin = { day: A.day, bars: session(A.day, 100).slice(0, 20) }; assert.strictEqual(S.profilesFor([thin, B]).get('2026-01-06').skip, 'prior profile unavailable');
});
t('processDay: a signal is classified by its bar close and measured; a signal whose hold window has a gap is excluded and counted; the control skips minutes at or after the first gap', () => {
  const orig = SC.signalsForDay; try {
    const bars = []; for (let m = 571; m <= 700; m++) bars.push(bar(m, 100 + (m - 571) * 0.01, 100 + (m - 570) * 0.01));
    SC.signalsForDay = () => ({ signals: [{ m: 600, side: 'C', close: 100.29 }, { m: 640, side: 'P', close: 100.69 }], gap: null });
    const prof = { vah: 100.2, val: 99 }, r = S.processDay({ day: 'd', bars }, prof);
    assert.strictEqual(r.signals.length, 2); assert.strictEqual(r.signals[0].cls, 'OUT_WITH'); assert.strictEqual(r.signals[1].cls, 'OUT_AGAINST'); assert.strictEqual(r.excluded, 0);
    assert.deepStrictEqual(r.signals[0].mv, [1, 2, 3, 4]); assert.deepStrictEqual(r.signals[1].mv, [-1, -2, -3, -4]);
    assert.strictEqual(r.control['INSIDE|C'].n + r.control['OUT_WITH|C'].n, 105, 'every control minute 585..689 has both sides'); // call: each minute is INSIDE or OUT_WITH here
    const holes = bars.filter(b => b.m !== 603); const r2 = S.processDay({ day: 'd', bars: holes }, prof); assert.strictEqual(r2.excluded, 1, 'signal at 600 needs the bar ending 603'); assert.strictEqual(r2.signals.length, 1);
    SC.signalsForDay = () => ({ signals: [], gap: 620 }); const r3 = S.processDay({ day: 'd', bars }, prof);
    const n = Object.keys(r3.control).filter(k => /\|C$/.test(k)).reduce((s, k) => s + r3.control[k].n, 0); assert.strictEqual(n, 620 - 585, 'control stops at the gap minute');
  } finally { SC.signalsForDay = orig; }
});
t('sequenceSel: same trade count as bt45 sequence(); a skipped inside signal frees the slot for a later one, so the filtered book is not a subset of the unfiltered one', () => {
  const sigs = [600, 602, 607, 608, 614].map(m => ({ m })); [1, 2, 3, 6, Infinity].forEach(cap => assert.strictEqual(S.sequenceSel(sigs, cap).length, SC.sequence(sigs, cap)));
  assert.deepStrictEqual(S.sequenceSel(sigs, Infinity).map(s => s.m), [600, 607, 614]);
  const mixed = [{ m: 600, cls: 'INSIDE' }, { m: 602, cls: 'OUT_WITH' }]; assert.deepStrictEqual(S.sequenceSel(mixed, 6).map(s => s.m), [600]); assert.deepStrictEqual(S.sequenceSel(mixed.filter(s => s.cls === 'OUT_WITH'), 6).map(s => s.m), [602]);
});
t('bootDiff: deterministic for a fixed seed, positive CI for clearly separated days, straddles zero for no difference, null for no data', () => {
  const sep = Array.from({ length: 60 }, (_, i) => ({ sw: 10 * 3 + (i % 3), nw: 3, si: 0 + (i % 2), ni: 3 })), a = S.bootDiff(sep, 500, 50505), b = S.bootDiff(sep, 500, 50505);
  assert.deepStrictEqual(a, b); assert.ok(a.lo > 0, JSON.stringify(a));
  const flat = Array.from({ length: 60 }, (_, i) => ({ sw: (i % 2 ? 1 : -1) * 3, nw: 3, si: (i % 2 ? -1 : 1) * 3, ni: 3 })); const f = S.bootDiff(flat, 500, 50505); assert.ok(f.lo < 0 && f.hi > 0, JSON.stringify(f));
  assert.strictEqual(S.bootDiff([], 100, 1), null); assert.notDeepStrictEqual(S.bootDiff(sep, 500, 7), a, 'a different seed gives a different interval');
});
t('verdict: frozen rule: small dev n is INCONCLUSIVE; dev CI not above 0 is NOT SUPPORTED; small holdout n after a dev pass is INCONCLUSIVE; items 2 and 3 are enforced; all three give SUPPORTED', () => {
  const per = (nw, ni, diff, lo, f, u) => ({ n: { OUT_WITH: nw, INSIDE: ni, OUT_AGAINST: 0 }, diff, ci: { lo, hi: lo + 1 }, book: { filtered: { meanNetPerDay: f }, unfiltered: { meanNetPerDay: u } } });
  const v = (dev, ho) => S.verdict({ dev, holdout: ho }).verdict;
  assert.strictEqual(v(per(99, 500, 2, 1, 1, 0), per(500, 500, 2, 1, 1, 0)), 'INCONCLUSIVE'); assert.strictEqual(v(per(500, 99, 2, 1, 1, 0), per(500, 500, 2, 1, 1, 0)), 'INCONCLUSIVE');
  assert.strictEqual(v(per(500, 500, 2, 0, 1, 0), per(500, 500, 2, 1, 1, 0)), 'NOT SUPPORTED'); assert.strictEqual(v(per(500, 500, 2, -0.1, 1, 0), per(10, 10, 2, 1, 1, 0)), 'NOT SUPPORTED', 'dev fail beats a thin holdout');
  assert.strictEqual(v(per(500, 500, 2, 0.5, 1, 0), per(50, 500, 2, 1, 1, 0)), 'INCONCLUSIVE');
  assert.strictEqual(v(per(500, 500, 2, 0.5, 1, 0), per(500, 500, 0.9, 0, 1, 0)), 'NOT SUPPORTED', 'holdout diff below half of dev');
  assert.strictEqual(v(per(500, 500, 2, 0.5, 1, 0), per(500, 500, -1, 0, 1, 0)), 'NOT SUPPORTED', 'holdout sign flips');
  assert.strictEqual(v(per(500, 500, 2, 0.5, 1, 2), per(500, 500, 2, 0, 1, 0)), 'NOT SUPPORTED', 'dev book not better');
  assert.strictEqual(v(per(500, 500, 2, 0.5, 1, 0), per(500, 500, 2, 0, 0, 1)), 'NOT SUPPORTED', 'holdout book not better');
  assert.strictEqual(v(per(500, 500, 2, 0.5, 1, 0), per(500, 500, 1, 0, 1, 0)), 'SUPPORTED'); // holdout exactly half of dev counts
});
t('end to end on a MOCKED ap: pages are followed, feed iex and split adjustment are requested, days are split into dev and holdout, the first day is skipped, nothing is written', async () => {
  const days = ['2025-12-29', '2025-12-30', '2026-01-05', '2026-01-06'], all = []; days.forEach((d, i) => session(d, 100 + i).forEach(b => all.push({ t: new Date(b.t).toISOString(), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v })));
  all.push({ t: '2026-01-06T12:00:00Z', o: 1, h: 1, l: 1, c: 1, v: 1 }); // 07:00 ET, outside 09:30-16:00: must be ignored
  const calls = []; const ap = async (p, q) => { calls.push([p, q]); return q.page_token ? { bars: all.slice(700) } : { bars: all.slice(0, 700), next_page_token: 'p2' }; };
  const res = await S(ap, null, null, null, { gap: 0, from: '2025-12-01', lastDay: '2026-01-31' });
  assert.strictEqual(calls.length, 2); assert.strictEqual(calls[0][0], '/v2/stocks/SPY/bars'); assert.strictEqual(calls[0][1].feed, 'iex'); assert.strictEqual(calls[0][1].adjustment, 'split'); assert.strictEqual(calls[1][1].page_token, 'p2');
  assert.strictEqual(res.sessions, 4); assert.strictEqual(res.skipped['no prior session'], 1); assert.strictEqual(res.profiled, 3); assert.strictEqual(res.dev.days, 1); assert.strictEqual(res.holdout.days, 2);
  assert.ok(/^[0-9a-f]{64}$/.test(res.specSha256) && /^[0-9a-f]{64}$/.test(res.codeSha256)); assert.strictEqual(res.verdict.verdict, 'INCONCLUSIVE'); assert.strictEqual(res.assumptions.breakEvenMoveCents, 10.6);
  assert.doesNotThrow(() => JSON.stringify(res));
});
t('safety and wiring: the study file has no order, journal-write or sizing code; server.js launches it once under kv bt50 with a kget guard', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'studies', 'study_spy_value_area.js'), 'utf8'); assert.ok(!/apTrade|placeOrder|saveRec|kset\s*\(|fetch\(|require\('http/.test(code), 'read-only code');
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'); assert.ok(/kget\('bt50'\)[^\n]*kset\('bt50', await require\('\.\/studies\/study_spy_value_area\.js'\)\(ap, rh, Engine, kset/.test(srv), 'bt50 launch');
});
(async () => { let pass = 0; for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n.slice(0, 150)); } catch (e) { console.log('FAIL ' + n.slice(0, 150) + '\n  ' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
