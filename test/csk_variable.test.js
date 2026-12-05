/* study_csk_variable.js (bt43, read-only, spec docs/csk-variable-entry-study-spec.md): entry rules, no lookahead, warm-up, resume, storage keys, criteria. Synthetic data and a mock Alpaca only; no network, no keys.
   Run: node test/csk_variable.test.js   James 2026-12-04: "yes, let's test it" */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), S = require('../studies/study_csk_variable.js');
const ROOT = path.join(__dirname, '..'), tests = [], t = (n, f) => tests.push([n, f]);

t('V0 is the live rule: short strike = round(p x 1.0045); a strike not above price is skipped and counted', () => {
  assert.strictEqual(S.plan('V0', { p: 510.635 }).ks, 513); assert.strictEqual(S.plan('V0', { p: 10 }).skip, 'strike not above price'); assert.strictEqual(S.plan('V0', {}).skip, 'no entry bar');
});
t('D1 and D2: distance scales with A10 / M and is clamped to 0.30..0.90 percent', () => {
  const p = 1000, ks = (id, r) => S.plan(id, Object.assign({ p }, r)).ks, pct = k => (k / p - 1) * 100, near = (a, b) => Math.abs(a - b) < 0.06;
  assert.ok(near(pct(ks('D1', { A: 0.9 })), 0.45)); assert.ok(near(pct(ks('D1', { A: 0.1 })), 0.30)); assert.ok(near(pct(ks('D1', { A: 5 })), 0.90));
  assert.ok(near(pct(ks('D2', { M: 0.6 })), 0.60)); assert.ok(near(pct(ks('D2', { M: 0.05 })), 0.30)); assert.ok(near(pct(ks('D2', { M: 9 })), 0.90));
});
t('skip variants: thresholds are >= on the stated field; otherwise the strike is the live 0.45%', () => {
  const base = { p: 510.635, Up: 0.1, M: 0.2, A: 0.5 }, w = x => Object.assign({}, base, x);
  assert.strictEqual(S.plan('K1a', w({ Up: 0.5 })).skip, 'rule: Up >= 0.5'); assert.strictEqual(S.plan('K1a', w({ Up: 0.49 })).ks, 513);
  assert.ok(S.plan('K1b', w({ Up: 0.74 })).ks && S.plan('K1b', w({ Up: 0.75 })).skip);
  assert.ok(S.plan('K2a', w({ M: 0.6 })).skip && S.plan('K2a', w({ M: 0.59 })).ks); assert.ok(S.plan('K2b', w({ M: 0.8 })).skip);
  assert.ok(S.plan('K3a', w({ A: 1.2 })).skip && S.plan('K3a', w({ A: 1.19 })).ks); assert.ok(S.plan('K3b', w({ A: 1.5 })).skip);
  assert.throws(() => S.plan('nope', base));
});
t('trade(): 3x stop needs two consecutive bars (fill at the second); otherwise settles at the close, capped at the width', () => {
  let r = S.trade({ credit: 0.2, ks: 100, path: [[665, 0.7, 99], [670, 0.3, 99], [675, 0.7, 99], [680, 0.9, 99]] }, 99); assert.deepStrictEqual([r.fired, r.fills, Math.round(r.g)], [true, 4, -70]);
  r = S.trade({ credit: 0.2, ks: 100, path: [[665, 0.7, 99], [670, 0.3, 99]] }, 99); assert.deepStrictEqual([r.fired, r.fills, Math.round(r.g)], [false, 2, 20]);
  r = S.trade({ credit: 0.2, ks: 100, path: [] }, 105); assert.strictEqual(Math.round(r.g), -180);
});
t('evalDay(): a strike with no price is noprice with its reason, never a trade or a silent zero; a skip rule is skipped', () => {
  const r = { p: 510.635, Up: 0.1, M: 0.2, A: 0.5, closeU: 510, S: { 513: 'credit out of range' } }; let e = S.evalDay(r, 'V0'); assert.deepStrictEqual([e.status, e.reason], ['noprice', 'credit out of range']);
  e = S.evalDay(Object.assign({}, r, { S: {} }), 'V0'); assert.strictEqual(e.reason, 'not pulled'); e = S.evalDay(Object.assign({}, r, { Up: 9 }), 'K1a'); assert.strictEqual(e.status, 'skipped');
});
t('analyze(): skipping only the loser days passes avg/worst-day criteria; a variant that never fires fails criterion 4', () => {
  const rows = [], days = [];
  for (let i = 0; i < 260; i++) { const sp = i < 130 ? 'T' : 'L', day = (sp === 'T' ? '2025-' : '2026-') + String(100000 + i), loser = i % 5 === 0; days.push([day, sp]);
    rows.push(['SPY', day, sp, 100, 510, loser ? 0.9 : 0.2, loser ? 0.8 : 0.1, 0.5, 510.635, { 513: { credit: 0.2, ks: 513, uEntry: 510, path: loser ? [[665, 0.7, 514], [670, 0.7, 514]] : [[665, 0.1, 510]] } }]); }
  const an = S.analyze(rows, { SPY: days }, { reps: 200 }), c = an.res.SPY.cells;
  assert.strictEqual(c.V0.traded.T + c.V0.traded.L, 260); assert.ok(c.K2a.changedSessions.T >= 20 && c.K2a.changedSessions.L >= 20, JSON.stringify(c.K2a.changedSessions));
  assert.ok(c.K2a.crit.c2_worst5_better15pct_train_and_lock && c.K2a.crit.c3_lock_worstDay_not_worse && c.K2a.crit.c4_fires_enough_train_and_lock, JSON.stringify(c.K2a.crit));
  assert.strictEqual(c.K3a.changedSessions.T, 0); assert.strictEqual(c.K3a.crit.c4_fires_enough_train_and_lock, false); assert.ok(!an.res.SPY.candidates.includes('K3a')); assert.strictEqual(c.V0.crit, undefined);
  assert.ok(c.K2a.shareTraded < c.V0.shareTraded, 'share traded must be reported next to the average'); assert.strictEqual(an.control.ok, null);
});
t('loader (mock market): warm-up dropped, A10 uses only PRIOR sessions, M uses only bars to 10:55, resume does not refetch, only bt43p is written', async () => {
  const mkAp = mut => { const calls = []; const ap = async (p, q) => { calls.push(p);
    if (p === '/v2/stocks/SPY/bars') { const bars = [], days = []; for (let dd = Date.UTC(2025, 11, 1); days.length < 14; dd += 86400000) { const w = new Date(dd).getUTCDay(); if (w > 0 && w < 6) days.push(dd); }
      days.forEach((ms, i) => { for (let k = 0; k < 78; k++) { const c = 500 + i, h = c + 0.1 * (i + 1) * (mut && mut(i, k) ? 50 : 1), l = c - 0.1 * (i + 1); bars.push({ t: new Date(ms + (14 * 60 + 30) * 60000 + k * 300000).toISOString(), o: c, h, l, c, v: 100 }); } }); return { bars }; }
    if (p === '/v1beta1/options/bars') { const sy = q.symbols.split(','), five = q.timeframe === '5Min', st = Date.parse(q.start), en = Date.parse(q.end), b = {}; sy.forEach((s, j) => { b[s] = []; if (!five) b[s].push({ t: new Date(en - 120000).toISOString(), c: j === 0 ? 0.3 : 0.1 }); else for (let x = st; x < en; x += 300000) b[s].push({ t: new Date(x).toISOString(), c: j === 0 ? 0.3 : 0.1 }); }); return { bars: b }; }
    throw new Error('unexpected ' + p); }; return { ap, calls }; };
  const store = new Map(), kset = async (k, v) => { store.set(k, JSON.parse(JSON.stringify(v))); }, kget = async k => (store.has(k) ? store.get(k) : null), base = { gap: 0, syms: ['SPY'], from: '2025-12-01', to: '2025-12-31T23:59:00Z' };
  const a = await S(mkAp().ap, null, null, kset, Object.assign({ kget }, base));
  assert.strictEqual(a.rows.length, 4, 'rows ' + a.rows.length); assert.strictEqual(a.rows[0][1], '2025-12-15'); assert.strictEqual(a.n.SPY.warmupDropped, 10);
  let expA = 0; for (let i = 0; i < 10; i++) expA += 0.2 * (i + 1) / (500 + i) * 100 / 10; assert.ok(Math.abs(a.rows[0][7] - expA) < 0.011, a.rows[0][7] + ' vs ' + expA);
  assert.ok(a.rows[0][9] && Object.keys(a.rows[0][9]).length >= 1, 'strike paths stored');
  const late = await S(mkAp((i, k) => i === 10 && k > 60).ap, null, null, async () => {}, base), early = await S(mkAp((i, k) => i === 10 && k > 10).ap, null, null, async () => {}, base);
  assert.strictEqual(late.rows[0][5], a.rows[0][5], 'M changed when bars AFTER 10:55 changed (lookahead)'); assert.strictEqual(late.rows[0][7], a.rows[0][7], 'A10 changed with the same day own later bars (lookahead)');
  assert.notStrictEqual(early.rows[0][5], a.rows[0][5], 'M should react to a bar before 10:55');
  assert.ok([...store.keys()].every(k => k === 'bt43p'), [...store.keys()].join());
  const w4 = mkAp(), d = await S(w4.ap, null, null, kset, Object.assign({ kget }, base)); assert.ok(d.resumed && d.rows.length === 4); assert.strictEqual(w4.calls.filter(p => p.includes('options')).length, 0, 'resume must not refetch option bars');
});
t('no order path, no bt36 key, kv key bt43/bt43p only, criteria and spec constants present', () => {
  const src = fs.readFileSync(path.join(ROOT, 'studies/study_csk_variable.js'), 'utf8'), code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  ['/orders', 'apTrade', 'POST', 'fetch(', 'process.env', 'https://', 'supabase', 'APCA'].forEach(w => assert.ok(!code.includes(w), 'forbidden: ' + w));
  assert.ok(!/bt36/.test(code)); assert.ok(/opts\.key \|\| 'bt43'/.test(code));
  ['c1_avgDay', 'c2_worst5', 'c3_lock_worstDay', 'c4_fires', 'c5_avgDay03', 'c6_diff_ci99', 'c7_plateau', 'improves'].forEach(w => assert.ok(code.includes(w), w));
  const spec = fs.readFileSync(path.join(ROOT, 'docs/csk-variable-entry-study-spec.md'), 'utf8'); S.VARS.forEach(v => assert.ok(spec.includes('| ' + v + ' |'), 'spec lacks ' + v));
  assert.ok(spec.includes('0.5 x A10, 0.30, 0.90') && spec.includes('1.0 x M, 0.30, 0.90') && spec.includes('Up >= +0.50') && spec.includes('A10 >= 1.50'));
});

(async () => { let fails = 0; for (const [n, f] of tests) { try { await f(); console.log('ok -', n); } catch (e) { fails++; console.log('FAIL -', n, '\n   ', e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n    ') : e); } } console.log(fails ? 'FAILED ' + fails : 'all passed (' + tests.length + ')'); process.exit(fails ? 1 : 0); })();
