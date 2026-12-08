/* bt54 ORB15 midpoint-stop and volume-filter study (studies/study_orb_stopvol.js, docs/orb-stop-volume-study-spec.md FROZEN 2026-12-07; James: "let's add 2r then freeze it, build and test and then push since it's after market hours now."): offline tests on stub data. No network, no orders. Run: node test/orb_stopvol.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const X = require('../studies/study_orb_exit.js'), S = require('../studies/study_orb_stopvol.js');
const tests = [], t = (n, f) => tests.push([n, f]);
const T0 = Date.parse('2026-03-02T14:30:00Z'), M = 60000;
const mkB = over => { const B = []; for (let i = 0; i < 78; i++) B.push(Object.assign({ t: T0 + i * 5 * M, min: 570 + i * 5, o: 100.8, h: 101, l: 100.6, c: 100.8 }, over && over[i])); return B; };
// range 98..100, entry 100.5 above the range: original stop 98 (R 2.5), midpoint 99 (R' 1.5)
const P = { dir: 1, k1: 6, e: 100.5, stop0: 98, R: 2.5 }; P.tIn = T0 + 6 * 5 * M;
const why = (name, over) => X.underlying(S.planFor(name, P, 100, 98), mkB(over), 0.5).why;
function r2(x) { return Math.round(x * 100) / 100; }

t('underlying(): the new optional p.tg and p.Rt change nothing when unset (bt27 behaviour)', () => {
  const paths = [undefined, { 8: { l: 97.9 } }, { 8: { h: 103.7 } }, { 8: { h: 101.9 }, 9: { l: 100.4 } }, { 8: { h: 101.9 }, 9: { l: 97.0 } }];
  paths.forEach(o => [0, 0.5].forEach(be => assert.deepStrictEqual(X.underlying(P, mkB(o), be), X.underlying(Object.assign({}, P, { tg: 1.25, Rt: P.R }), mkB(o), be))));
});
t('planFor: S1 rescales the risk, S2 keeps the original R for target and break-even, S3 only changes the target multiple; none when entry is through the midpoint', () => {
  const s1 = S.planFor('S1', P, 100, 98), s2 = S.planFor('S2', P, 100, 98), s3 = S.planFor('S3', P, 100, 98);
  assert.strictEqual(s1.stop0, 99); assert.strictEqual(s1.R, 1.5); assert.strictEqual(s1.Rt, undefined); assert.strictEqual(s1.tg, undefined);
  assert.strictEqual(s2.stop0, 99); assert.strictEqual(s2.R, 1.5); assert.strictEqual(s2.Rt, 2.5);
  assert.deepStrictEqual(Object.assign({}, s3, { tg: undefined }), Object.assign({}, s1, { tg: undefined })); assert.strictEqual(s3.tg, 2);
  assert.strictEqual(S.planFor('S1', Object.assign({}, P, { e: 98.5 }), 100, 98), null, 'entry under the midpoint of a long: no variant trade');
  assert.strictEqual(S.planFor('L0', P, 100, 98), P);
  const sh = { dir: -1, k1: 6, e: 97.5, stop0: 100, R: 2.5 }; assert.strictEqual(S.planFor('S1', sh, 100, 98).stop0, 99); assert.strictEqual(S.planFor('S1', sh, 100, 98).R, 1.5, 'a short mirrors');
});
t('exits: S1 target 1.25 x 1.5 = 102.375, S3 target 2 x 1.5 = 103.5, S2 and L0 target 103.625; midpoint stop 99 vs original 98', () => {
  const hit = { 8: { h: 102.4 } };
  assert.strictEqual(why('S1', hit), 'target'); assert.strictEqual(why('S3', hit), 'time'); assert.strictEqual(why('S2', hit), 'time'); assert.strictEqual(why('L0', hit), 'time');
  const hi2 = { 8: { h: 103.55 } }; assert.strictEqual(why('S3', hi2), 'target'); assert.strictEqual(why('S2', hi2), 'time'); assert.strictEqual(why('L0', hi2), 'time');
  assert.strictEqual(why('L0', { 8: { h: 103.7 } }), 'target'); assert.strictEqual(why('S2', { 8: { h: 103.7 } }), 'target');
  const dip = { 8: { l: 98.9 } }; assert.strictEqual(why('S1', dip), 'stop'); assert.strictEqual(why('S2', dip), 'stop'); assert.strictEqual(why('S3', dip), 'stop'); assert.strictEqual(why('L0', dip), 'time', 'the original stop 98 is not touched');
});
t('break-even trigger: +0.5 R\' = 101.25 for S1, +0.5 R = 101.75 for S2 and L0', () => {
  const o = { 8: { h: 101.3 }, 9: { l: 100.4 } };
  assert.strictEqual(why('S1', o), 'breakeven'); assert.strictEqual(why('S2', o), 'time'); assert.strictEqual(why('L0', o), 'time');
  assert.strictEqual(why('S2', { 8: { h: 101.8 }, 9: { l: 100.4 } }), 'breakeven');
});
t('simAll: L0 comes from bt27 simTrade unchanged; variants are computed on the same option bars', () => {
  const B = mkB({ 8: { h: 102.4 } }), arr = []; for (let m = 570; m < 960; m++) arr.push({ t: T0 + (m - 570) * M, o: 2, c: m >= 612 ? 3 : 2 });
  const o = S.simAll(Object.assign({}, P), B, arr, 100, 98), ref = X.simTrade(Object.assign({}, P), B, arr);
  assert.strictEqual(o.g[0], ref.g[0]); assert.strictEqual(o.pin, ref.pin); assert.ok(o.g[1] !== null, 'S1 priced');
  assert.ok(S.simAll(Object.assign({}, P), B, null, 100, 98).skip === 'no option price');
});
t('candleVol and slotMedians: three five-minute bars, median over the dev sessions only', () => {
  assert.strictEqual(S.candleVol({ 585: 10, 590: 20, 595: 30 }, 585), 60); assert.strictEqual(S.candleVol({ 585: 10, 590: 20 }, 585), null);
  const m = d => ({ 585: d, 590: d, 595: d }), maps = { a: m(10), b: m(30), c: m(20), x: m(1000) };
  assert.strictEqual(S.slotMedians(maps, ['a', 'b', 'c'])[585], 60); assert.strictEqual(S.slotMedians(maps, ['a', 'b'])[585], 60, 'even count: mean of the middle two (30 and 90)');
  assert.ok(!(S.slotMedians(maps, ['a', 'b', 'c'])[600]), 'no candle there');
});
// ---- statistics on synthetic rows: 4 cells (SPY/QQQ x dev/conf) of 240 trades, high-volume trades win, low-volume trades lose ----
function mkRows(sipOn) {
  const rows = [], day = (base, i) => new Date(Date.parse(base) + i * 86400000).toISOString().slice(0, 10);
  ['SPY', 'QQQ'].forEach(sym => ['2025-01-01', '2026-01-01'].forEach(b => { for (let i = 0; i < 240; i++) { const hi = i % 2 === 0, g = hi ? 100 : -60; rows.push([sym, day(b, i), 600, 0.5, 2, 'time', g, g + 10, g - 10, i < 3 ? g : null, sipOn ? (hi ? 2000 : 500) : null, sipOn ? 1500 : null, 600]); } }));
  return rows;
}
const MED = { SPY: { 600: 1000 }, QQQ: { 600: 1000 } }, SESS = { SPY: { dev: 300, conf: 300 }, QQQ: { dev: 300, conf: 300 } };
t('analyze54: frozen verdict rule: SUPPORTED, NOT SUPPORTED and INCONCLUSIVE each reachable', () => {
  const a = S.analyze54(mkRows(true), MED, SESS, { reps: 300 });
  assert.strictEqual(a.S1.verdict, 'SUPPORTED', JSON.stringify(a.S1.crit)); assert.strictEqual(a.S2.verdict, 'NOT SUPPORTED'); assert.ok(!a.S2.crit.c1_delta_ge5_all4cells);
  assert.strictEqual(a.S3.verdict, 'INCONCLUSIVE', 'a handful of trades per cell is under 100'); assert.ok(!a.S3.crit.c5_n_ge100_each_cell);
  assert.strictEqual(a.VA.verdict, 'SUPPORTED', JSON.stringify(a.VA.crit)); assert.strictEqual(a.VB.verdict, 'SUPPORTED', JSON.stringify(a.VB.crit));
  assert.strictEqual(a.VB.n, 480, 'VB keeps the high-volume half: 120 per cell, 480 pooled'); assert.strictEqual(a.VB.diag.kept, 480); assert.strictEqual(a.VB.diag.of, 960);
  assert.strictEqual(a.L0.pooled.avg01, 18, 'L0 net per trade at $0.01 per leg: (100 - 60) / 2 - 2'); assert.strictEqual(a.VB.pooled.delta01, 80, 'survivors 98 against L0 18, per trade');
  assert.strictEqual(a.VB.cells['SPY|dev'].perSession01, r2(120 * 98 / 300), 'average per ALL sessions in the cell (no-trade days count as zero)');
  assert.strictEqual(a.VB.diag.shareEnteringBy1045.variant, 100); assert.ok(a.rvTerciles && a.rvTerciles.cuts.length === 2);
  const v = S.verdict54(a); assert.ok(v.some(l => l.startsWith('VB: SUPPORTED')) && v.some(l => l.startsWith('S2: NOT SUPPORTED (fails ')) && v.some(l => l.startsWith('S3: INCONCLUSIVE')));
});
t('analyze54: no SIP volume means VA and VB are NOT RUN (no fallback); the stop variants still run', () => {
  const a = S.analyze54(mkRows(false), MED, SESS, { reps: 100 });
  assert.strictEqual(a.VA.verdict, 'NOT RUN'); assert.strictEqual(a.VB.verdict, 'NOT RUN'); assert.strictEqual(a.S1.verdict, 'SUPPORTED');
});
t('analyze54: a filter whose volume is unrelated to the result cannot pass (per-trade delta near zero)', () => {
  const rows = mkRows(true).map((r, i) => r.slice(0, 10).concat([i % 3 ? 2000 : 500, 1500, 600]));
  const a = S.analyze54(rows, MED, SESS, { reps: 300 }); assert.notStrictEqual(a.VB.verdict, 'SUPPORTED'); assert.ok(Math.abs(a.VB.pooled.delta01) < 5);
});
// ---- end to end on a stub market: 4 sessions (1 dev, 3 conf), one SPY breakout each, flat option prices ----
const iso = (d, m) => d + 'T' + String(Math.floor((m + 300) / 60)).padStart(2, '0') + ':' + String((m + 300) % 60).padStart(2, '0') + ':00Z';
const DAYS = ['2025-12-01', '2026-03-02', '2026-03-03', '2026-03-04'];
function stubAp(sipFails) {
  return async (p, q) => {
    if (p.indexOf('/stocks/') >= 0) {
      if (q.feed === 'sip' && sipFails) throw new Error('403 forbidden');
      const bars = []; DAYS.forEach(d => { for (let m = 570; m < 960; m += 5) { const k = (m - 570) / 5, br = k >= 3, o = k < 3 ? 100 : 101; bars.push({ t: iso(d, m), o, h: k < 3 ? 100.5 : 101.2, l: k < 3 ? 99.5 : 100.8, c: k < 3 ? 100 : 101, v: q.feed === 'sip' ? 1000 * (br ? 2 : 1) : 10 }); } });
      return { bars, next_page_token: null };
    }
    const bars = {}; String(q.symbols).split(',').forEach(s => { const d = '20' + s.slice(3, 5) + '-' + s.slice(5, 7) + '-' + s.slice(7, 9); bars[s] = []; for (let m = 590; m < 960; m++) bars[s].push({ t: iso(d, m), o: 2, c: 2 }); });
    return { bars, next_page_token: null };
  };
}
t('end to end: rows carry gross L0 and S1-S3, volumes, trigger minute and hashes; the study writes only bt54p; a SIP failure gives NOT RUN, not a crash', async () => {
  const store = {}, kset = async (k, v) => { store[k] = JSON.parse(JSON.stringify(v)); };
  const o = await S(stubAp(false), kset, { syms: ['SPY'], gap: 0, from: '2026-03-01' });
  assert.strictEqual(o.progress, 'done'); assert.strictEqual(o.errs, 0, o.lastErr); assert.strictEqual(o.rows.length, 4); const r = o.rows[0];
  assert.strictEqual(r.length, 13); assert.strictEqual(r[0], 'SPY'); assert.strictEqual(r[6], 0, 'flat premium: L0 gross 0'); assert.strictEqual(r[7], 0); assert.strictEqual(r[10], 6000, 'trigger candle 3 x 2000'); assert.strictEqual(r[11], 3000, 'opening candle 3 x 1000'); assert.strictEqual(r[12], 585);
  assert.strictEqual(o.sip.SPY, 'ok'); assert.ok(/^[0-9a-f]{64}$/.test(o.hashes.spec) && /^[0-9a-f]{64}$/.test(o.hashes.code), 'spec and code hashes stamped'); assert.ok(o.analysis.L0 && o.verdict.length >= 6);
  assert.strictEqual(o.control.ok, null, 'no bt27p supplied: control reported as not verified'); assert.ok(/CONTROL NOT VERIFIED/.test(o.verdictNote));
  assert.deepStrictEqual(Object.keys(store).sort(), ['bt54p'], 'the study itself writes only the progress key (the server launcher saves bt54)');
  const n = await S(stubAp(true), kset, { syms: ['SPY'], gap: 0, from: '2026-03-01', key: 'bt54x' });
  assert.ok(/^error/.test(n.sip.SPY)); assert.strictEqual(n.analysis.VA.verdict, 'NOT RUN'); assert.strictEqual(n.rows[0][10], null); assert.strictEqual(n.analysis.S1.n, 4);
});
t('control gate compares against saved bt27p rows', async () => {
  const kset = async () => {}, ap = stubAp(false);
  const probe = await S(ap, kset, { syms: ['SPY'], gap: 0, from: '2026-03-01' });
  const ref = { rows: probe.rows.map(r => r.slice(0, 12)) }, ok = await S(ap, kset, { syms: ['SPY'], gap: 0, from: '2026-03-01', key: 'bt54y', kget: async k => k === 'bt27p' ? ref : null });
  assert.strictEqual(ok.control.ok, true, JSON.stringify(ok.control)); assert.ok(/Control reproduced/.test(ok.verdictNote));
  const bad = await S(ap, kset, { syms: ['SPY'], gap: 0, from: '2026-03-01', key: 'bt54z', kget: async k => k === 'bt27p' ? { rows: ref.rows.map(r => r.slice(0, 6).concat([r[6] + 50], r.slice(7))) } : null });
  assert.strictEqual(bad.control.ok, false);
});
t('source guards: no order or network path, imports only fs/path/crypto and the bt27 harness; kv writes only KEY+p; the spec is frozen and names S3', () => {
  const raw = fs.readFileSync(path.join(__dirname, '..', 'studies/study_orb_stopvol.js'), 'utf8'), src = raw.split('\n').filter(l => !/^\s*\/\*|^\s*\*|^'use strict'|^\s*\/\//.test(l)).join('\n');
  assert.deepStrictEqual((src.match(/require\('[^']+'\)/g) || []).sort(), ["require('./study_orb_exit.js')", "require('crypto')", "require('fs')", "require('path')"]);
  assert.ok(!/place_order|\/orders|process\.env|\.post\(|fetch\(|rh\(/.test(src), 'order or broker call found');
  assert.deepStrictEqual((src.match(/kset\([^,)]+/g) || []), ["kset(KEY + 'p'"]);
  const spec = fs.readFileSync(path.join(__dirname, '..', 'docs/orb-stop-volume-study-spec.md'), 'utf8');
  assert.ok(/spec FROZEN 2026-12-07/.test(spec) && /- S3, the plugin's default plan/.test(spec) && /five variants/.test(spec) && !/NOT FROZEN/.test(spec));
});
t('server.js launcher: runs once after boot, keeps the bt54 key, reads bt27p through kget', () => {
  const s = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(s.includes("if (await kget('bt54')) return; await kset('bt54', await require('./studies/study_orb_stopvol.js')(ap, kset, { kget, gap: 600, key: 'bt54' }));"), 'bt54 launcher'); assert.ok(/}, 520000\);/.test(s));
  assert.ok(s.includes("{ rows: true, key: 'bt52' }") && s.includes("bt53', await SC(ap, kset"), 'bt52 and bt53 launchers unchanged');
});
(async () => { let f = 0; for (const [n, fn] of tests) { try { await fn(); console.log('ok -', n); } catch (e) { f++; console.log('FAIL -', n, '\n   ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n    ') : e); } } console.log(f ? 'FAILED ' + f : 'all passed (' + tests.length + ')'); process.exit(f ? 1 : 0); })();
