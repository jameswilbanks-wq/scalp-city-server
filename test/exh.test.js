/* Exhaustion book (James 2026-12-11: "build this strategy out. exhaustion"; spec docs/exhaustion-spec.md). Module under test: src/exh.js (bars5, setups, analyze, touched, create).
   No other test covers it. Synthetic days only: no network, no keys. Run: node test/exh.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), X = require('../src/exh.js');
const near = (a, b, m, tol) => assert.ok(Math.abs(a - b) <= (tol || 1e-6), (m || '') + ' ' + a + ' vs ' + b);
/* one 5 minute group (o, h, l, c) as five 1-minute bars that reproduce it exactly */
const grp = (m0, o, h, l, c, v) => { v = v === undefined ? 1000 : v; return [
  { min: m0, o, h: o, l: o, c: o, v }, { min: m0 + 1, o, h, l: o, c: h, v }, { min: m0 + 2, o: h, h, l, c: l, v },
  { min: m0 + 3, o: l, h: Math.max(l, c), l, c, v }, { min: m0 + 4, o: c, h: c, l: c, c, v }]; };
const day = groups => { const out = []; groups.forEach((g, i) => out.push(...grp(570 + 5 * i, ...g))); return out; };
const flat = n => Array.from({ length: n }, () => [100, 100.05, 99.95, 100]);
/* 6 flat groups, a run of 8 up groups (100 -> 100.8), then the rejection candle X (group 14, starts 640): small body, long upper wick */
const run8 = () => flat(6).concat(Array.from({ length: 8 }, (_, k) => [100 + 0.1 * k, 100.1 + 0.1 * k + 0.02, 100 + 0.1 * k - 0.02, 100.1 + 0.1 * k]));
const spike = () => run8().concat([[100.82, 101.0, 100.80, 100.82, 3000]]); // X trades 3x the volume of the run (1000 a minute)
const one = (min, p) => ({ min, o: p, h: p, l: p, c: p, v: 1000 });
const withNext = bars => bars.concat([one(645, 100.8)]); // a bar of the next group, so X is complete
const flip = bars => bars.map(b => ({ min: b.min, o: 200 - b.o, h: 200 - b.l, l: 200 - b.h, c: 200 - b.c, v: b.v }));
const tests = []; const t = (n, f) => tests.push([n, f]);

t('waiting: nothing is known before the first usable bar can finish', () => {
  assert.strictEqual(X.analyze(day(flat(8))).stage, 'wait');
  assert.strictEqual(X.analyze([]).stage, 'wait');
});
t('bars5: groups, volume weighted VWAP, 9 EMA seeded with the average of the first 9 closes, newest group never returned', () => {
  const b = X.bars5(day(flat(10)));
  assert.strictEqual(b.length, 9, 'the 10th group has no later bar yet'); assert.strictEqual(b[0].s, 570); assert.strictEqual(b[8].s, 610);
  assert.strictEqual(b[7].ema, null); near(b[8].ema, 100, 'seed');
  /* group 0 trades 1000 a minute around 100, group 1 trades 9000 a minute at 101: the VWAP must sit near 101 */
  const w = X.bars5(grp(570, 100, 100, 100, 100, 1000).concat(grp(575, 101, 101, 101, 101, 9000), [one(580, 101)]));
  assert.strictEqual(w.length, 2); near(w[0].vwap, 100); near(w[1].vwap, (5 * 1000 * 100 + 5 * 9000 * 101) / (5 * 1000 + 5 * 9000), 'volume weighted');
  const nv = X.bars5(grp(570, 100, 100, 100, 100, 0).concat(grp(575, 102, 102, 102, 102, 0), [{ min: 580, o: 102, h: 102, l: 102, c: 102, v: 0 }]));
  near(nv[1].vwap, 101, 'no volume anywhere: every minute weighs the same');
  const e = X.bars5(day(flat(9).concat([[101, 101, 101, 101], [101, 101, 101, 101]])));
  near(e[8].ema, 100); near(e[9].ema, 101 * (2 / 10) + 100 * (8 / 10), 'EMA step after the seed');
});
t('short setup: a run up away from the VWAP and the 9 EMA, a rejection candle with a long upper wick, entry on the break of its low', () => {
  const a = X.analyze(withNext(day(spike())));
  assert.strictEqual(a.stage, 'ready'); const s = a.sig;
  assert.strictEqual(s.dir, -1); near(s.S, 101.0); near(s.edge, 100.8); near(s.stop, 101.01); assert.strictEqual(s.eMin, 640); assert.strictEqual(s.deadline, 659);
  assert.ok(s.target > 100.1 && s.target < 100.6, 'target is the VWAP at the turn, ' + s.target); near(s.risk, 0.21, 'risk', 1e-3);
  assert.ok(s.reward / s.risk >= 1.5 && s.risk / s.edge <= 0.003);
});
t('long setup: the mirror image', () => {
  const a = X.analyze(withNext(flip(day(spike())))); assert.strictEqual(a.stage, 'ready');
  const s = a.sig; assert.strictEqual(s.dir, 1); near(s.S, 99.0); near(s.edge, 99.2); near(s.stop, 98.99);
  assert.ok(s.target > s.edge && s.target < 99.9);
});
t('no look ahead: bars that have not finished change nothing', () => {
  const full = withNext(day(spike())), s0 = X.analyze(full).sig;
  assert.deepStrictEqual(X.analyze(full.concat([{ min: 646, o: 100.8, h: 100.85, l: 100.75, c: 100.8, v: 1000 }])).sig, s0, 'a later minute of the next group');
  assert.strictEqual(X.analyze(day(spike())).stage, 'watching', 'X itself is not complete until a bar of the next group exists');
});
t('not a setup: no wick, a short run, or a move too small', () => {
  const body = run8().concat([[100.95, 101.0, 100.80, 100.82, 3000]]); // full bearish body, wick 0.05 of 0.20
  assert.strictEqual(X.analyze(withNext(day(body))).stage, 'watching', 'no rejection wick');
  const weak = flat(6).concat(Array.from({ length: 8 }, (_, k) => k < 3 ? [100 + 0.1 * k, 100.12 + 0.1 * k, 99.98 + 0.1 * k, 100.1 + 0.1 * k] : [100.1 + 0.1 * k, 100.12 + 0.1 * k, 99.98 + 0.1 * k, 100 + 0.1 * k])).concat([[100.82, 101.0, 100.80, 100.82, 3000]]);
  assert.strictEqual(X.analyze(withNext(day(weak))).stage, 'watching', 'only 3 of 8 bars closed up');
  const small = flat(14).concat([[100, 100.10, 100, 100.08], [100.08, 100.20, 100.08, 100.15], [100.15, 100.30, 100.14, 100.15]]);
  assert.strictEqual(X.analyze(withNext(day(small))).stage, 'watching', 'under 0.30% from the VWAP');
});
t('a pullback is not a reversal: same wick and stretch but no volume spike, so no trade; no volume data at all is no trade', () => {
  const quiet = run8().concat([[100.82, 101.0, 100.80, 100.82, 500]]);
  assert.strictEqual(X.analyze(withNext(day(quiet))).stage, 'watching', 'volume only half the run');
  const noVol = day(spike()).map(b => Object.assign({}, b, { v: 0 })); assert.strictEqual(X.analyze(noVol.concat([{ min: 645, o: 100.8, h: 100.8, l: 100.8, c: 100.8, v: 0 }])).stage, 'watching', 'no volume data');
  assert.strictEqual(X.analyze(withNext(day(quiet)), { VOL_MULT: 0 }).stage, 'ready', 'the study arm without the volume rule');
});
t('a setup is dead once price trades through its stop before the break (the wick was taken out)', () => {
  const base = withNext(day(spike())); assert.strictEqual(X.analyze(base).stage, 'ready');
  const hit = base.concat([{ min: 646, o: 100.8, h: 101.01, l: 100.8, c: 100.9, v: 1000 }]); let a = X.analyze(hit);
  assert.strictEqual(a.stage, 'watching'); assert.strictEqual(a.why, 'stop hit before the break');
  const near = base.concat([{ min: 646, o: 100.8, h: 101.0, l: 100.8, c: 100.9, v: 1000 }]); assert.strictEqual(X.analyze(near).stage, 'ready', 'touching the wick high is not the stop');
  a = X.analyze(withNext(flip(day(spike()))).concat([{ min: 646, o: 99.2, h: 99.2, l: 98.99, c: 99.1, v: 1000 }])); assert.strictEqual(a.stage, 'watching', 'long side: the low is taken out');
});
t('a setup that fails the stop test is reported with its reason, not traded', () => {
  const wide = run8().concat([[100.85, 101.3, 100.82, 100.85, 3000]]); // wick ok, but the stop would be 0.49% away
  const a = X.analyze(withNext(day(wide))); assert.strictEqual(a.stage, 'watching'); assert.ok(/over 0.30%/.test(a.why), a.why);
});
t('entry window: ready for 15 minutes after the turn bar completes, then watching, then the final no-setup at 14:59', () => {
  const base = day(spike()), at = m => base.concat([one(m, 100.6)]);
  assert.strictEqual(X.analyze(at(659)).stage, 'ready'); assert.strictEqual(X.analyze(at(660)).stage, 'watching');
  assert.strictEqual(X.analyze(at(898)).stage, 'watching'); assert.strictEqual(X.analyze(at(899)).stage, 'nosetup'); assert.ok(X.FINAL.has('nosetup'));
});
t('touched: the break, not chasing, not past the stop or the target', () => {
  const s = { dir: -1, edge: 100.6, stop: 100.81, target: 100.15, risk: 0.21 }, l = { dir: 1, edge: 99.4, stop: 99.19, target: 99.85, risk: 0.21 };
  assert.ok(!X.touched(s, 100.61), 'not broken yet'); assert.ok(X.touched(s, 100.6)); assert.ok(X.touched(s, 100.55)); assert.ok(!X.touched(s, 100.5), 'more than 25% of the risk below the edge: do not chase');
  assert.ok(!X.touched(s, 100.9), 'past the stop'); assert.ok(!X.touched(s, 100.1), 'past the target');
  assert.ok(X.touched(l, 99.4)); assert.ok(X.touched(l, 99.45)); assert.ok(!X.touched(l, 99.39)); assert.ok(!X.touched(l, 99.5)); assert.ok(!X.touched(l, 99.1)); assert.ok(!X.touched(l, 99.9));
});
t('paper book: break, limit fill, one trade per symbol, stop exit, journal', async () => {
  const rec = { day: '2026-12-14' }; let nowMs = Date.parse('2026-12-14T15:00:00Z'), px = 100.9, ask = 1.01, bid = 1.0, logged = [], picks = 0;
  const d = { now: () => nowMs, rec: () => rec, save: () => {}, minOf: () => 650, on: () => null, logSignal: (...a) => logged.push(a),
    bars: sym => sym === 'SPY' ? withNext(day(spike())) : day(flat(40)), price: sym => sym === 'SPY' ? { p: px, t: nowMs } : null,
    pick: async (sym, dir, p) => { picks++; return { inst: 'SPYP', type: 'put', strike: Math.round(p + 1), exp: '2026-12-14', ask, bid }; },
    quotes: async () => ({ SPYP: { bid_price: bid, ask_price: ask, updated_at: new Date(nowMs).toISOString() } }) };
  const B = X.create(d);
  await B.tick(); assert.strictEqual(picks, 0, 'price 100.90 has not broken 100.80'); assert.ok(rec.exhk.st.SPY.stage === 'ready' && rec.exhk.st.QQQ.stage !== 'ready');
  px = 100.78; await B.tick(); assert.strictEqual(picks, 1); assert.ok(B.pending('SPY')); assert.strictEqual(rec.exhk.done.SPY, 'taken'); assert.strictEqual(rec.exhk.open.length, 0, 'ask 1.01 is above the mid limit 1.00');
  nowMs += 3000; ask = 1.0; bid = 0.99; await B.tick(); assert.strictEqual(rec.exhk.open.length, 1); const o = rec.exhk.open[0]; assert.strictEqual(o.entryAsk, 1.0); assert.strictEqual(o.stopU, 101.01);
  assert.ok(logged.some(a => a[3] === 'entered' && /exhaustion 1x put/.test(a[4])));
  await B.tick(); assert.strictEqual(picks, 1, 'one trade per symbol per day'); assert.strictEqual(rec.exhk.open.length, 1);
  nowMs += 3000; px = 101.05; bid = 0.7; ask = 0.72; await B.tick();
  assert.strictEqual(rec.exhk.open.length, 0); assert.strictEqual(rec.exhk.trades.length, 1); const tr = rec.exhk.trades[0]; assert.strictEqual(tr.reason, 'stop'); near(tr.pnl, -30); near(rec.exhk.pnl, -30); assert.strictEqual(tr.trig, 'exh');
});
t('paper book: unfilled in 10 s is a miss; 15:30 closes by time; the daily loss limit stops new entries', async () => {
  const rec = { day: '2026-12-14' }; let nowMs = Date.parse('2026-12-14T15:00:00Z'), bid = 1.0, ask = 1.01;
  const d = { now: () => nowMs, rec: () => rec, save: () => {}, minOf: () => 650, on: () => null, logSignal: () => {}, bars: s => s === 'SPY' ? withNext(day(spike())) : [], price: s => s === 'SPY' ? { p: 100.78, t: nowMs } : null,
    pick: async () => ({ inst: 'SPYP', type: 'put', strike: 101, exp: '2026-12-14', ask, bid }), quotes: async () => ({ SPYP: { bid_price: bid, ask_price: ask, updated_at: new Date(nowMs).toISOString() } }) };
  const B = X.create(d); await B.tick(); nowMs += 11000; await B.tick();
  assert.strictEqual(rec.exhk.missed.length, 1); assert.strictEqual(rec.exhk.open.length, 0); assert.strictEqual(B.pending('SPY'), null);
  const rec2 = { day: '2026-12-14', exhk: { open: [{ sym: 'SPY', dir: -1, inst: 'SPYP', type: 'put', strike: 101, exp: '2026-12-14', qty: 1, t0: nowMs - 600000, entryAsk: 1, stopU: 200, targetU: 1, live: {} }], trades: [], pnl: 0, done: {}, st: {}, missed: [], notes: [] } };
  const B2 = X.create(Object.assign({}, d, { rec: () => rec2, minOf: () => 930, price: () => ({ p: 100.6, t: nowMs }) })); await B2.tick();
  assert.strictEqual(rec2.exhk.trades.length, 1); assert.strictEqual(rec2.exhk.trades[0].reason, 'time');
  const rec3 = { day: '2026-12-14', exhk: { open: [], trades: [], pnl: -150, done: {}, st: {}, missed: [], notes: [] } }; let picked = 0;
  const B3 = X.create(Object.assign({}, d, { rec: () => rec3, pick: async () => { picked++; return { why: 'x' }; } })); await B3.tick(); assert.strictEqual(picked, 0, 'daily loss limit of $150 reached');
});
t('source guard: paper only (no order, broker, network or secret in src/exh.js) and wired into server.js and the deck', () => {
  const SRC = fs.readFileSync(path.join(__dirname, '..', 'src/exh.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''), SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.ok(!/rh\(|apTrade|\/v2\/orders|place_|fetch\(|https?:\/\/|process\.env|api[_-]?key|secret|require\(/i.test(SRC), 'no order, network, secret or import');
  assert.ok(/const EXH_ON = process\.env\.EXH !== '0'/.test(SRV)); assert.ok(/Exh\.create\(/.test(SRV)); assert.ok(/if \(EXH_ON\) setInterval\(\(\) => \{ exhLoop\(\); \}, 2000\)/.test(SRV));
  assert.ok(/exhk: n\('exhk'\)/.test(SRV), 'deploy open-position check'); assert.ok(/exh: \['exhk', \(\) => EXH\.tick\(\)\]/.test(SRV)); assert.ok(/exh: one\('exhk'\)/.test(SRV));
  assert.ok(/\['exh', 'Exhaustion', EXH_ON,/.test(SRV), 'roster line'); assert.ok(/\['exh', 'Exhaustion', 'exhk'\]/.test(SRV));
  assert.ok(/'exh','Exhaustion',B\.exh/.test(fs.readFileSync(path.join(__dirname, '..', 'public/deck.html'), 'utf8')), 'deck scoreboard card');
});
(async () => { let ok = 0; for (const [n, f] of tests) { try { await f(); ok++; console.log('ok - ' + n); } catch (e) { console.log('FAIL - ' + n + '\n  ' + ((e && e.stack) || e)); process.exitCode = 1; } } console.log(ok + '/' + tests.length + ' passed'); })();
