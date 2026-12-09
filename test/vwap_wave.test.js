/* bt55 VWAP Wave: engine, analysis and runner on synthetic data only (no network, no keys, no database). Run: node test/vwap_wave.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const W = require('../studies/vwapwave.js'), S = require('../studies/study_vwap_wave.js'), R = require('../tools/run_vwap_wave_local.js');
const tests = [], t = (n, f) => tests.push([n, f]);

/* 1-minute bars of one 5-minute slot that make exactly this o/h/l/c. */
function slotBars(k, o, h, l, c, v) {
  const m = 570 + 5 * k, mk = (i, a, hi, lo, z) => ({ m: m + i, o: a, h: Math.max(a, z, hi), l: Math.min(a, z, lo), c: z, v: v || 1000 });
  return [mk(0, o, o, o, o), mk(1, o, h, o, o), mk(2, o, o, l, o), mk(3, o, o, o, c), mk(4, c, c, c, c)];
}
const day = specs => specs.reduce((a, s, k) => a.concat(slotBars(k, ...s)), []);
const quiet = k => k % 2 ? [100.2, 100.4, 99.9, 100.0] : [99.8, 100.1, 99.6, 100.0];
const balanced = n => Array.from({ length: n }, (_, k) => k % 2 ? [100, 101, 99, 100.2] : [100.2, 101, 99, 100]);

t('VWAP and bands match a direct calculation', () => {
  const mins = day([[10, 12, 9, 11], [11, 13, 10, 12]]);
  const b5 = W.build(mins, 1);
  const tp = mins.map(b => (b.h + b.l + b.c) / 3), vwap = tp.reduce((a, b) => a + b, 0) / tp.length;
  const sd = Math.sqrt(tp.reduce((a, x) => a + (x - vwap) ** 2, 0) / tp.length);
  assert.ok(Math.abs(b5[1].vwap - vwap) < 1e-9 && Math.abs(b5[1].up - vwap - sd) < 1e-6);
});

t('balance: rejection of the upper band is a short to VWAP with the stop past that candle', () => {
  const specs = balanced(8), b5 = W.build(day(specs), 1), up = b5[7].up;
  specs.push([100.3, up + 0.3, 99.9, 100.0]);
  const sig = W.signals(day(specs), W.FROZEN).find(s => s.t === 8);
  assert.ok(sig, 'expected a signal on slot 8');
  assert.strictEqual(sig.side, -1); assert.strictEqual(sig.setup, 'balance');
  assert.strictEqual(sig.stop, Math.round((up + 0.32) * 100) / 100);
  assert.ok(sig.target < 100.3 && sig.target > 99.5);
});

t('balance: a close above the band is acceptance, so no trade', () => {
  const specs = balanced(8), up = W.build(day(specs), 1)[7].up;
  specs.push([up + 0.2, up + 0.4, up - 0.1, up + 0.05]);
  assert.strictEqual(W.signals(day(specs), W.FROZEN).filter(s => s.t === 8).length, 0);
});

const trendSpecs = () => {
  const s = balanced(8);
  for (let i = 0; i < 4; i++) s.push([102 + i, 103.2 + i, 101.9 + i, 103 + i]);
  return s;
};

t('discovery needs the full run of closes above the band, and only then allows trend longs', () => {
  const b5 = W.build(day(trendSpecs()), 1), reg = W.regimes(b5, W.FROZEN);
  assert.notStrictEqual(reg[10], 'up'); assert.strictEqual(reg[11], 'up');
});

t('discovery: a pullback that holds the band is a long with the session high as target', () => {
  const s = trendSpecs(), up = W.build(day(s), 1)[11].up;
  s.push([up + 0.3, up + 0.8, up - 0.1, up + 0.6]);
  const sig = W.signals(day(s), W.FROZEN).find(x => x.t === 12);
  assert.ok(sig); assert.strictEqual(sig.side, 1); assert.strictEqual(sig.setup, 'trend'); assert.strictEqual(sig.level, 'upper'); assert.strictEqual(sig.target, 106.2);
});

t('no look-ahead: changing later bars never changes earlier regimes or signals', () => {
  const rand = S.rng(7);
  for (let trial = 0; trial < 200; trial++) {
    let p = 100; const specs = Array.from({ length: 78 }, () => { const o = p, c = o + (rand() - 0.5) * 1.5; p = c; return [o, Math.max(o, c) + rand(), Math.min(o, c) - rand(), c]; });
    const cut = 10 + Math.floor(rand() * 60), changed = specs.map((s, k) => k > cut ? [50, 200, 40, 60] : s);
    const a = W.signals(day(specs), W.FROZEN).filter(s => s.t <= cut), b = W.signals(day(changed), W.FROZEN).filter(s => s.t <= cut);
    assert.deepStrictEqual(a, b);
  }
});

t('exits: stop wins a tie, gap through the stop fills at the open, flat at 15:54', () => {
  const bar = (m, o, h, l, c) => ({ m, o, h, l, c, v: 1 });
  assert.strictEqual(W.walk([bar(600, 100, 102, 98, 100)], 0, 1, 99, 101).why, 'stop');
  assert.strictEqual(W.walk([bar(600, 100, 100, 100, 100), bar(601, 97, 97, 96, 96)], 0, 1, 99, 101).exit, 97);
  const w = W.walk([bar(953, 100, 100, 100, 100), bar(954, 100, 100.2, 100, 100.1), bar(955, 105, 105, 105, 105)], 0, 1, 99, 101);
  assert.deepStrictEqual([w.why, w.exit], ['flat', 100.1]);
});

t('trade is skipped when the reward is under the minimum or the entry gapped past a level', () => {
  const mins = [{ m: 600, o: 100, h: 100, l: 100, c: 100, v: 1 }];
  assert.strictEqual(W.trade(mins, { t: 5, side: 1, stop: 99, target: 100.5 }, W.FROZEN).skip, 'reward');
  assert.strictEqual(W.trade(mins, { t: 5, side: 1, stop: 100.5, target: 103 }, W.FROZEN).skip, 'gapped');
});

t('delta: tick rule, unchanged price keeps the sign, excluded prints are ignored', () => {
  const d = W.delta([{ p: 10.1, s: 100 }, { p: 10.1, s: 100 }, { p: 10.0, s: 50 }, { p: 99, s: 100000, c: ['W'] }, { p: 10.2, s: 1000, c: ['@'] }], 10.0);
  assert.strictEqual(d.n, 4); assert.ok(Math.abs(d.ratio - (1200 - 50) / 1250) < 1e-12); assert.strictEqual(d.bigRatio, 1);
});

t('arm C takes only trades whose delta agrees, and fails loudly if order flow is missing', () => {
  const s = balanced(8), up = W.build(day(s), 1)[7].up; s.push([up + 0.05, up + 0.1, up - 0.05, up - 0.01]); for (let i = 0; i < 60; i++) s.push([up - 0.01, up, up - 0.02, up - 0.01]);
  const mins = day(s);
  assert.strictEqual(W.session(mins, W.FROZEN, () => ({ ratio: -0.2 })).C.trades.length, 1);
  assert.strictEqual(W.session(mins, W.FROZEN, () => ({ ratio: 0.2 })).C.trades.length, 0);
  assert.throws(() => W.session(mins, W.FROZEN, () => undefined), /missing order flow/);
});

t('verdict: small sample is inconclusive; a losing result is not supported', () => {
  const ok = { n: 150, meanNetR: 0.2, meanNetRDropBest5: 0.1, meanExcessR: 0.1, excessCI: { lo: 0.02 } };
  assert.strictEqual(S.verdict(Object.assign({}, ok, { n: 99 }), ok).verdict, 'INCONCLUSIVE');
  assert.strictEqual(S.verdict(ok, Object.assign({}, ok, { meanNetR: -0.1 })).verdict, 'NOT SUPPORTED');
  assert.strictEqual(S.verdict(ok, ok).verdict, 'SUPPORTED');
});

t('random-removal percentile: the best subset ranks high, the worst ranks low', () => {
  const mk = r => ({ pnl: r, risk: 1 }), all = Array.from({ length: 100 }, (_, i) => mk(i));
  assert.ok(S.randomRemovalPct(all, all.slice(90), 500, 1) > 99);
  assert.ok(S.randomRemovalPct(all, all.slice(0, 10), 500, 1) < 1);
});

t('times: daylight saving handled, and the market-hours guard covers weekdays only', () => {
  assert.strictEqual(R.utcOf('2026-01-05', 600), '2026-01-05T15:00:00.000Z');
  assert.strictEqual(R.utcOf('2026-07-06', 600), '2026-07-06T14:00:00.000Z');
  assert.strictEqual(R.marketBusy(Date.parse('2026-12-07T15:00:00Z')), true);
  assert.strictEqual(R.marketBusy(Date.parse('2026-12-07T22:00:00Z')), false);
  assert.strictEqual(R.marketBusy(Date.parse('2026-12-12T15:00:00Z')), false);
});

/* A fake Alpaca: random-walk SIP bars and trades for a few sessions in each period. */
function fakeFetch(calls) {
  return async u => {
    calls.push(u);
    assert.strictEqual(u.hostname, 'data.alpaca.markets');
    const q = u.searchParams; let body;
    if (u.pathname.endsWith('/bars')) {
      const year = q.get('start').slice(0, 4), sym = u.pathname.split('/')[3], bars = [];
      const days = Array.from({ length: 12 }, (_, i) => year + '-01-' + String(4 + i).padStart(2, '0')).filter(d => d <= q.get('end').slice(0, 10) && new Date(d + 'T12:00:00Z').getUTCDay() % 6);
      const rand = S.rng(Number(year) * (sym === 'SPY' ? 1 : 2));
      for (const d of days) { let p = 400; for (let m = 570; m < 960; m++) { const o = p, c = o + (rand() - 0.5) * 0.6; p = c; bars.push({ t: R.utcOf(d, m), o, h: Math.max(o, c) + rand() * 0.2, l: Math.min(o, c) - rand() * 0.2, c, v: 1000 + Math.floor(rand() * 5000) }); } }
      body = { bars };
    } else {
      const start = Date.parse(q.get('start')), rand = S.rng(start % 100000);
      body = { trades: Array.from({ length: 200 }, (_, i) => ({ t: new Date(start + i * 1000).toISOString(), p: 400 + (rand() - 0.5), s: 100, c: ['@'] })) };
    }
    return { ok: true, json: async () => body };
  };
}

function tmpRoot(frozen) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vw-'));
  ['docs', 'studies', 'tools'].forEach(d => fs.mkdirSync(path.join(root, d)));
  for (const f of ['studies/vwapwave.js', 'studies/study_vwap_wave.js', 'tools/run_vwap_wave_local.js']) fs.copyFileSync(path.join(__dirname, '..', f), path.join(root, f));
  fs.writeFileSync(path.join(root, 'docs/vwap-wave-study-spec.md'), frozen ? '# x — spec FROZEN 2026-12-08 before any data was read\n' : '# x — spec DRAFT 2026-12-07 (not yet frozen)\nFROZEN 2026-01-01\n');
  return root;
}
const env = { ALPACA_KEY_ID: 'test-id', ALPACA_SECRET: 'test-secret' }, saturday = () => Date.parse('2026-12-12T15:00:00Z');

t('runner refuses to read data until the spec is frozen', async () => {
  const calls = [];
  await assert.rejects(R.main(['count'], { env, root: tmpRoot(false), fetch: fakeFetch(calls), gap: 0, now: saturday, log: () => {} }), /not FROZEN/);
  assert.strictEqual(calls.length, 0);
});

t('runner refuses to download while the market is open', async () => {
  const calls = [];
  await assert.rejects(R.main(['count'], { env, root: tmpRoot(true), fetch: fakeFetch(calls), gap: 0, now: () => Date.parse('2026-12-08T15:00:00Z'), log: () => {} }), /market is open/);
  assert.strictEqual(calls.length, 0);
});

t('end to end on fake data: count, one run, result file, no keys in output, second run refused', async () => {
  const calls = [], lines = [], root = tmpRoot(true), deps = { env, root, fetch: fakeFetch(calls), gap: 0, now: saturday, draws: 20, boot: 100, log: m => lines.push(m) };
  const c = await R.main(['count'], deps);
  assert.ok(c.needs > 0);
  const res = await R.main(['run'], deps);
  assert.ok(res.periods.dev.B.n > 0 && res.periods.holdout.B.n > 0);
  assert.ok(['INCONCLUSIVE', 'NOT SUPPORTED', 'SUPPORTED'].includes(res.verdict.verdict));
  assert.strictEqual(Object.keys(res.grid).length, 10);
  const text = fs.readFileSync(path.join(root, 'harness_local/vwapwave/bt55.json'), 'utf8') + lines.join('\n');
  assert.ok(!text.includes('test-secret') && !text.includes('test-id'));
  await assert.rejects(R.main(['run'], deps), /already exists/);
});

t('half days are dropped even when after-hours bars fill them past the minimum', async () => {
  const get = async (p, q) => ({ bars: q.start.startsWith('2021') ? ['2021-01-04', '2021-11-26'].flatMap(d => Array.from({ length: 390 }, (_, i) => ({ t: R.utcOf(d, 570 + i), o: 1, h: 1, l: 1, c: 1, v: 1 }))) : [] });
  const { data, excluded } = await R.loadBars(get, fs.mkdtempSync(path.join(os.tmpdir(), 'vw-')), () => {});
  assert.deepStrictEqual(data.SPY.map(d => d.day), ['2021-01-04']);
  assert.strictEqual(excluded.SPY, 1);
});

(async () => {
  let f = 0;
  for (const [n, fn] of tests) { try { await fn(); console.log('ok   ' + n); } catch (e) { f++; console.log('FAIL ' + n + '\n  ' + (e && e.message)); } }
  console.log((tests.length - f) + '/' + tests.length + ' passed'); process.exit(f ? 1 : 0);
})();
