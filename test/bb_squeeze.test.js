/* bt51 Bollinger squeeze-breakout study (James 2026-12-06: "approved, build it"). Behaviour under test: the harness applies the FROZEN spec exactly (docs/bb-squeeze-study-spec.md): 5-minute bars, population-SD bands, squeeze = bandwidth <= the 20th smallest of the previous 100, close (not wick) outside the bands, entry at the next open, stop first when both are in one bar, one position at a time, control, verdict order. Synthetic data only; read-only study. */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const S = require('../studies/study_bb_squeeze.js'), C = S.CONST;
let pass = 0; const tests = []; const t = (n, f) => tests.push([n, f]);
const near = (a, b, e) => assert.ok(Math.abs(a - b) <= (e || 1e-9), a + ' vs ' + b);
const mb = (m, o, h, l, c, v) => ({ t: m * 60000, m, o, h, l, c, v: v === undefined ? 100 : v });
const flat = (p) => ({ o: p, h: p, l: p, c: p, v: 1 });

// A hand-built prepared day: every slot flat at 100, squeeze true everywhere, bands 99.9 to 100.1, plus listed signal slots closing at 100.15 (outside, below the 100.4 target).
function mkDay(sigs, side) {
  const b5 = Array.from({ length: 78 }, () => flat(100)), bd = [], thr = { 10: [], 20: [], 30: [] };
  for (let k = 0; k < 78; k++) { bd.push({ mean: 100, sd: 0.05, up: 100.1, lo: 99.9, bw: 0.005 }); [10, 20, 30].forEach(p => thr[p].push(0.01)); }
  sigs.forEach(k => { b5[k] = side === -1 ? { o: 100, h: 100, l: 99.85, c: 99.85, v: 1 } : { o: 100, h: 100.15, l: 100, c: 100.15, v: 1 }; });
  return { day: '2026-02-02', b5, bd, thr };
}

t('agg5: five 1-minute bars make one slot; invalid minutes are skipped; empty slots are null', () => {
  const bars = [mb(571, 10, 11, 9.5, 10.5), mb(572, 10.5, 12, 10, 11), mb(573, 11, 11.5, 8, 9), mb(574, 9, 9.5, 8.5, 9.2, 0), mb(575, 9, 10, 9, 9.8), mb(576, 9.8, 9.9, 9.7, 9.8)];
  const s = S.agg5(bars);
  assert.deepStrictEqual([s[0].o, s[0].h, s[0].l, s[0].c, s[0].v], [10, 12, 8, 9.8, 400], 'slot 0: first open, max high, min low, last valid close, summed volume (the v=0 bar skipped)');
  assert.strictEqual(s[1].o, 9.8, 'minute ending 576 starts slot 1'); assert.strictEqual(s[2], null); assert.strictEqual(s.length, 78);
});
t('bands: 20-bar mean, POPULATION standard deviation, bandwidth; null before 20 bars or with a gap', () => {
  const b5 = Array.from({ length: 78 }, () => null); for (let k = 0; k < 20; k++) b5[k] = flat(k + 1);
  const x = S.bands(b5, 19), sd = Math.sqrt((20 * 20 - 1) / 12);
  near(x.mean, 10.5); near(x.sd, sd); near(x.up, 10.5 + 2 * sd); near(x.lo, 10.5 - 2 * sd); near(x.bw, 4 * sd / 10.5);
  assert.strictEqual(S.bands(b5, 18), null, 'fewer than 20 bars'); b5[5] = null; assert.strictEqual(S.bands(b5, 19), null, 'missing slot in the window');
});

function walkDays(n, startIdx, seedv) {
  let s = seedv, rnd = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }, price = 600; const days = [];
  for (let i = 0; i < n; i++) {
    const bars = [], idx = startIdx + i, name = (idx < 60 ? '2025-' + String(1 + Math.floor(idx / 28)).padStart(2, '0') + '-' + String(1 + idx % 28).padStart(2, '0') : '2026-' + String(1 + Math.floor((idx - 60) / 28)).padStart(2, '0') + '-' + String(1 + (idx - 60) % 28).padStart(2, '0'));
    for (let m = 571; m <= 960; m++) { const o = price, c = o + (rnd() - 0.5) * (m % 60 < 20 ? 0.1 : 0.5), h = Math.max(o, c) + rnd() * 0.1, l = Math.min(o, c) - rnd() * 0.1; bars.push(mb(m, o, h, l, c, 100 + Math.floor(rnd() * 50))); price = c; }
    days.push({ day: name, bars });
  }
  return days;
}

t('prepare: threshold = the 20th smallest of the previous 100 valid bandwidths, carried across sessions, current bar excluded', () => {
  const days = walkDays(3, 0, 7), P = S.prepare(days), all = [];
  P.forEach(D => { for (let k = 0; k < 78; k++) { const th = D.thr[20][k]; if (all.length >= 100) { const ref = all.slice(-100).sort((a, b) => a - b); near(th, ref[19]); near(D.thr[10][k], ref[9]); near(D.thr[30][k], ref[29]); } else assert.strictEqual(th, null, 'no threshold before 100 valid values'); if (D.bd[k]) all.push(D.bd[k].bw); } });
  assert.ok(all.length > 100, 'the test reached the threshold stage');
});
t('prepare: no look-ahead. Cutting the last session after slot 39 leaves slots 0..39 unchanged', () => {
  const days = walkDays(3, 0, 11), cut = days.map((d, i) => i < 2 ? d : { day: d.day, bars: d.bars.filter(b => b.m <= 570 + 40 * 5) });
  const A = S.prepare(days), B = S.prepare(cut);
  for (let k = 0; k < 40; k++) { assert.deepStrictEqual(A[2].bd[k], B[2].bd[k]); [10, 20, 30].forEach(p => assert.strictEqual(A[2].thr[p][k], B[2].thr[p][k])); }
});

t('findSignals: close outside the bands after the squeeze run; wicks do not count; window is slots 25..60', () => {
  const P = { pct: 20, run: 6, stopPct: 0.2, mult: 2, time: 12 };
  assert.deepStrictEqual(S.findSignals(mkDay([26]), P).map(s => [s.t, s.side]), [[26, 1]], 'long signal');
  assert.deepStrictEqual(S.findSignals(mkDay([26], -1), P).map(s => [s.t, s.side]), [[26, -1]], 'short signal');
  const w = mkDay([]); w.b5[26] = { o: 100, h: 101, l: 99.95, c: 100.05, v: 1 }; assert.strictEqual(S.findSignals(w, P).length, 0, 'wick above the band, close inside: no signal');
  const n = mkDay([26]); n.thr[20][22] = 0.001; assert.strictEqual(S.findSignals(n, P).length, 0, 'one bar of the run is not a squeeze: no signal');
  assert.strictEqual(S.findSignals(mkDay([24]), P).length, 0, 'slot 24 is before 11:35'); assert.strictEqual(S.findSignals(mkDay([61]), P).length, 0, 'slot 61 is after 14:30');
  assert.strictEqual(S.findSignals(mkDay([60]), P).length, 1, 'slot 60 is the last signal bar'); assert.strictEqual(S.findSignals(mkDay([25]), P).length, 1, 'slot 25 is the first');
  assert.strictEqual(S.findSignals(mkDay([26]), Object.assign({}, P, { run: 8 })).length, 1, 'a run of 8 is still met when all bars squeeze');
});

function ts(rows) { const b5 = Array.from({ length: 78 }, () => null); Object.keys(rows).forEach(k => { b5[k] = rows[k]; }); return b5; }
t('simulate: stop distance is 0.20% of the entry price rounded to the cent', () => {
  const r = S.simulate(ts({ 11: { o: 123.45, h: 123.5, l: 123.4, c: 123.45, v: 1 }, 12: flat(123.45) }), 10, 1, { stopPct: 0.2, mult: 2, time: 1 });
  assert.strictEqual(r.sd, 0.25); assert.strictEqual(r.e, 123.45);
});
t('simulate: target, stop, stop-first when both, time exit, end-of-day exit, missing bar, short side', () => {
  const P = { stopPct: 0.2, mult: 2, time: 12 }, base = () => { const o = {}; for (let k = 11; k <= 30; k++) o[k] = flat(100); return o; };
  let o = base(); o[13] = { o: 100, h: 100.45, l: 99.95, c: 100.4, v: 1 }; let r = S.simulate(ts(o), 10, 1, P);
  assert.deepStrictEqual([r.why, r.R, r.hold, r.exitK], ['target', 2, 3, 13], 'target 2R after 3 bars');
  o = base(); o[12] = { o: 100, h: 100.05, l: 99.8, c: 99.9, v: 1 }; r = S.simulate(ts(o), 10, 1, P); assert.deepStrictEqual([r.why, r.R, r.hold], ['stop', -1, 2]);
  o = base(); o[11] = { o: 100, h: 100.5, l: 99.7, c: 100, v: 1 }; r = S.simulate(ts(o), 10, 1, P); assert.deepStrictEqual([r.why, r.R, r.hold], ['stop', -1, 1], 'stop and target in one bar: the stop is assumed hit first');
  o = base(); o[22] = { o: 100, h: 100.1, l: 99.9, c: 100.1, v: 1 }; r = S.simulate(ts(o), 10, 1, P); assert.strictEqual(r.why, 'time'); assert.strictEqual(r.exitK, 22, 'time limit 12 bars: bars 11..22'); near(r.R, 0.5, 1e-9);
  o = base(); delete o[15]; assert.strictEqual(S.simulate(ts(o), 10, 1, P), null, 'a missing bar before the exit excludes the trade');
  o = base(); delete o[11]; assert.strictEqual(S.simulate(ts(o), 10, 1, P), null, 'no entry bar');
  o = {}; for (let k = 71; k <= 77; k++) o[k] = flat(100); r = S.simulate(ts(o), 70, 1, P); assert.deepStrictEqual([r.why, r.exitK], ['eod', 76], 'a trade cannot run past slot 76');
  o = base(); o[12] = { o: 100, h: 100.05, l: 99.55, c: 99.6, v: 1 }; r = S.simulate(ts(o), 10, -1, P); assert.deepStrictEqual([r.why, r.R], ['target', 2], 'short: target below');
  o = base(); o[12] = { o: 100, h: 100.25, l: 99.95, c: 100.2, v: 1 }; r = S.simulate(ts(o), 10, -1, P); assert.deepStrictEqual([r.why, r.R], ['stop', -1], 'short: stop above');
});

t('processDay: one position at a time (a signal before the exit bar is ignored, one on the exit bar is taken); the control trades both sides on every eligible bar', () => {
  const P = { pct: 20, run: 6, stopPct: 0.2, mult: 2, time: 12 }, r = S.processDay(mkDay([26, 30, 38]), P);
  assert.deepStrictEqual(r.trades.map(x => x.t), [26, 38]); assert.strictEqual(r.ignored, 1); assert.strictEqual(r.excluded, 0);
  assert.strictEqual(r.ctrl.length, 72, '36 eligible slots x 2 sides');
  const m = mkDay([26, 38]); m.b5[40] = null; const q = S.processDay(m, P); assert.deepStrictEqual(q.trades.map(x => x.t), [26]); assert.strictEqual(q.excluded, 1, 'trade 38 needs bar 40: excluded and counted');
});

t('bootDiff: deterministic with the seed, null when empty, and brackets the plain difference', () => {
  const d = []; for (let i = 0; i < 60; i++) d.push({ sS: 3 + (i % 3), nS: 3, sC: 1, nC: 3 });
  const a = S.bootDiff(d, 500, C.SEED), b = S.bootDiff(d, 500, C.SEED); assert.deepStrictEqual(a, b); assert.strictEqual(S.bootDiff([], 10, 1), null);
  const diff = d.reduce((s, x) => s + x.sS, 0) / d.reduce((s, x) => s + x.nS, 0) - 1 / 3; assert.ok(a.lo <= diff && diff <= a.hi, a.lo + ' ' + diff + ' ' + a.hi);
});

const per = (n, diff, lo, perDay) => ({ n, diff, ci: { lo, hi: lo + 1 }, netPerDayPer100Shares: perDay });
t('verdict follows the frozen order', () => {
  const v = (dev, ho) => S.verdict({ dev, holdout: ho }).verdict;
  assert.strictEqual(v(per(99, 0.2, 0.1, 5), per(200, 0.2, 0.1, 5)), 'INCONCLUSIVE', 'dev n below 100');
  assert.strictEqual(v(per(150, 0.2, -0.01, 5), per(50, 0.2, 0.1, 5)), 'NOT SUPPORTED', 'dev item 1 fails even though holdout n is small');
  assert.strictEqual(v(per(150, 0.2, 0.05, -1), per(50, 0.2, 0.1, 5)), 'NOT SUPPORTED', 'dev item 3 fails');
  assert.strictEqual(v(per(150, 0.2, 0.05, 5), per(99, 0.2, 0.1, 5)), 'INCONCLUSIVE', 'dev passes, holdout n below 100');
  assert.strictEqual(v(per(150, 0.2, 0.05, 5), per(150, 0.09, 0.1, 5)), 'NOT SUPPORTED', 'holdout estimate below half of dev');
  assert.strictEqual(v(per(150, 0.2, 0.05, 5), per(150, 0.1, 0.1, -2)), 'NOT SUPPORTED', 'holdout net per day not above 0');
  assert.strictEqual(v(per(150, 0.2, 0.05, 5), per(150, 0.1, 0.1, 3)), 'SUPPORTED');
});

t('gridCells: the frozen cell plus ten one-factor alternatives', () => {
  const g = S.gridCells(); assert.strictEqual(g.length, 11); assert.strictEqual(g[0].label, 'frozen');
  g.slice(1).forEach(c => { const diff = Object.keys(C.FROZEN).filter(k => c.P[k] !== C.FROZEN[k]); assert.strictEqual(diff.length, 1, c.label); });
  assert.deepStrictEqual(C.FROZEN, { pct: 20, run: 6, stopPct: 0.20, mult: 2, time: 12 });
});

t('analyzeAll: runs end to end on synthetic days, same input gives the same output, all 11 grid cells reported', () => {
  const days = walkDays(105, 0, 3), a = S.analyzeAll(days), b = S.analyzeAll(days);
  assert.deepStrictEqual(a, b); assert.strictEqual(Object.keys(a.grid).length, 11); assert.ok(a.dev.days === 60 && a.holdout.days === 45, 'periods split at 2026-01-01: ' + a.dev.days + '/' + a.holdout.days);
  assert.ok(['SUPPORTED', 'NOT SUPPORTED', 'INCONCLUSIVE'].includes(a.verdict.verdict));
});

t('the study is read-only and wired once: no order or write calls in the harness, launched from server.js, spec frozen', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'studies', 'study_bb_squeeze.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/\/v2\/orders|place_order|kset\s*\(|kget\s*\(/.test(src), 'no order or kv call inside the harness'); assert.ok(/\/v2\/stocks\/SPY\/bars/.test(src));
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'); assert.ok(/study_bb_squeeze\.js/.test(srv) && /kget\('bt51'\)/.test(srv) && /kset\('bt51'/.test(srv), 'launched lazily and saved once to bt51');
  const spec = fs.readFileSync(path.join(__dirname, '..', 'docs', 'bb-squeeze-study-spec.md'), 'utf8'); assert.ok(/spec FROZEN 2026-12-06 before any data was read/.test(spec) && /approved, build it/.test(spec));
});

(async () => { for (const [n, f] of tests) { try { await f(); pass++; console.log('PASS', n); } catch (e) { console.log('FAIL', n, '\n  ', e && e.message); } } console.log(pass + '/' + tests.length + ' passed'); if (pass !== tests.length) process.exit(1); })();
