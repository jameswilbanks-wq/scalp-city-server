/* study_gfb_exit.js (descriptive exit-time curve, research only): tail merge, leg selection, numeric exit minutes, no look-ahead at 15:50 / 15:55 / 15:59, no-exit and no-tail counting. Mock data, temp folder, no network, no keys. Run: node test/gfb_exit.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'gfbx-')); process.env.GFB_DIR = TMP;
const G = require('../studies/study_gfb.js'), X = require('../studies/study_gfb_exit.js');
const tests = [], t = (n, f) => tests.push([n, f]);
const near = (a, b, e) => assert.ok(Math.abs(a - b) <= (e || 1e-9), a + ' vs ' + b);
function mkDay(o) {
  o = Object.assign({ sym: 'SPY', day: '2026-03-02', split: 'L', spot: 100, close: 100 }, o || {}); const strikes = [], opt = {}; for (let k = 90; k <= 110; k++) strikes.push(k);
  const px = (ty, k, m) => ({ C100: 1.0, P100: 1.0, C102: 0.2, P98: 0.2, C103: 0.1, P97: 0.1 })[ty + k] || 0.05;
  strikes.forEach(k => ['C', 'P'].forEach(ty => { opt[ty + k] = []; for (let m = 800; m <= 945; m++) opt[ty + k].push([m, px(ty, k, m)]); }));
  return Object.assign({ open: 100, strikes, opt, early: false }, o);
}
const tail = (from, to, fn) => { const T = {}; ['C100', 'P100', 'C102', 'P98', 'C103', 'P97'].forEach(k => { T[k] = []; for (let m = from; m <= to; m++) T[k].push([m, fn(k, m)]); }); return T; };
t('tail legs: the 6 strikes of the 2 cells, SPY and QQQ wing rule', () => {
  const s = X.tailLegs('SPY', '2026-03-02', 100.3); assert.deepStrictEqual(Object.values(s).sort(), ['C100', 'C102', 'C103', 'P100', 'P97', 'P98']); assert.ok(Object.keys(s).includes('SPY260302C00102000'));
  const q = X.tailLegs('QQQ', '2026-03-02', 666.4); assert.deepStrictEqual(Object.values(q).sort(), ['C666', 'C668', 'C669', 'P663', 'P664', 'P666']);
});
t('merge adds only bars after the cached ones, in order, and reports whether a tail file existed', () => {
  const d = mkDay(); assert.strictEqual(X.mergeTail(d), false);
  fs.writeFileSync(path.join(TMP, 'optx_SPY_2026-03-02.json'), JSON.stringify(Object.assign(tail(944, 958, () => 0.07), { C777: [[950, 1]] }))); const before = d.opt.C100.length; assert.strictEqual(X.mergeTail(d), true);
  assert.strictEqual(d.opt.C100.length, before + 13, 'bars 944 and 945 are already cached, 946-958 are new'); assert.deepStrictEqual(d.opt.C100.slice(-1)[0], [958, 0.07]); assert.ok(d.opt.C777, 'unknown legs are kept');
  for (let i = 1; i < d.opt.C100.length; i++) assert.ok(d.opt.C100[i][0] > d.opt.C100[i - 1][0]);
});
t('numeric exit 945 equals the Stage 0 15:45 exit; later exits read only bars that started before the exit minute (junk at 15:50, 15:55, 15:59 is ignored)', () => {
  const d = mkDay(); const a = G.tradeFly(d, 100, 2, '1545', 0.01, 0), b = G.tradeFly(d, 100, 2, 945, 0.01, 0); assert.deepStrictEqual(a, b);
  const j = mkDay(), T = tail(946, 958, () => 0.05); ['C100', 'P100', 'C102', 'P98'].forEach(k => { j.opt[k] = j.opt[k].concat(T[k]); });
  const junk = JSON.parse(JSON.stringify(j)); [950, 955, 959].forEach(m => ['C100', 'P100', 'C102', 'P98'].forEach(k => { junk.opt[k] = junk.opt[k].map(x => (x[0] === m ? [m, 77] : x)); }));
  [950, 955, 959].forEach(m => assert.deepStrictEqual(G.tradeFly(j, 100, 2, m, 0.01, 0), G.tradeFly(junk, 100, 2, m, 0.01, 0), 'exit ' + m));
});
t('a leg with no bar in the 5 minutes before the exit gives no-exit, counted, not a made-up price', () => {
  const d = mkDay(); const T = tail(946, 952, () => 0.05); ['C100', 'P100', 'C102', 'P98'].forEach(k => { d.opt[k] = d.opt[k].concat(T[k]); }); // last bar starts 15:52
  assert.ok(G.tradeFly(d, 100, 2, 955, 0.01, 0).ok, '15:55 sees the 15:52 bar'); assert.ok(G.tradeFly(d, 100, 2, 959, 0.01, 0).noexit, '15:59 needs a bar at 15:54 or later');
});
t('cell rows: counts n, no-exit and no-tail per split and exit; days without a tail file are counted, not guessed', () => {
  const days = [mkDay({ day: '2026-03-02' }), mkDay({ day: '2026-03-03' }), mkDay({ day: '2025-06-02', split: 'T' })]; fs.writeFileSync(path.join(TMP, 'optx_SPY_2026-03-02.json'), JSON.stringify(tail(946, 958, () => 0.05)));
  fs.writeFileSync(path.join(TMP, 'optx_SPY_2026-03-03.json'), JSON.stringify(tail(946, 951, () => 0.05)));
  const L = { days, sessions: ['2025-06-02', '2026-03-02', '2026-03-03'] }, rows = X.cellRows('SPY', L), r = (w, sp, m) => rows.find(x => x.w === w && x.sp === sp && x.exit === m);
  assert.strictEqual(r(2, 'T', 945).noTail, 1); assert.strictEqual(r(2, 'T', 945).n, 0); assert.strictEqual(r(2, 'L', 955).n, 2); assert.strictEqual(r(2, 'L', 959).n, 1, 'the day whose tail stops at 15:51 has no exit at 15:59'); assert.strictEqual(r(2, 'L', 959).noexit, 1);
  assert.strictEqual(rows.filter(x => x.w === 2 && x.sp === 'L').length, 4); assert.strictEqual(rows.filter(x => x.isNew).length, 12, '3 new exits x 2 cells x 2 splits'); near(r(2, 'L', 955).perDay01, r(2, 'L', 955).avg01 * 2 / 2);
});
t('RESEARCH ONLY: no order endpoint, no Supabase, no server hook in the script', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'studies/study_gfb_exit.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''); assert.ok(!/\/orders|paper-api|supabase|kset|place|POST/i.test(src)); assert.ok(!/study_gfb_exit/.test(fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8')));
});
(async () => { let ok = 0; for (const [n, f] of tests) { try { await f(); ok++; console.log('ok - ' + n); } catch (e) { console.log('FAIL - ' + n + '\n  ' + ((e && e.stack) || e)); process.exitCode = 1; } } console.log(ok + '/' + tests.length + ' passed'); fs.rmSync(TMP, { recursive: true, force: true }); })();
