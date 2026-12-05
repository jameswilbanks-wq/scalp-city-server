/* AUTO book rules and Stage 1 simulator (docs/auto-trade-spec.md). Offline, made-up bars. */
'use strict';
const assert = require('assert');
const R = require('../src/auto_rules.js'), S = require('../studies/study_auto.js');
const tests = []; const t = (n, f) => tests.push([n, f]);
const close = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-6, (m || '') + ' got ' + a + ' want ' + b);

t('trigger: only a NEW 3-of-4 direction, and a stretched move is refused', () => {
  assert.strictEqual(R.trigger(0, { dir: 1, ext: 'none' }), 1); assert.strictEqual(R.trigger(-1, { dir: 1, ext: 'down' }), 1);
  assert.strictEqual(R.trigger(1, { dir: 1, ext: 'none' }), 0, 'already lit'); assert.strictEqual(R.trigger(0, { dir: 1, ext: 'up' }), 0); assert.strictEqual(R.trigger(0, { dir: 1, ext: 'both' }), 0);
  assert.strictEqual(R.trigger(0, { dir: -1, ext: 'down' }), 0); assert.strictEqual(R.trigger(0, { dir: -1, ext: 'up' }), -1); assert.strictEqual(R.trigger(null, { dir: 1, ext: 'none' }), 0);
  assert.ok(R.flipped(1, 0, -1)); assert.ok(!R.flipped(1, -1, -1), 'a change, not a level'); assert.ok(!R.flipped(1, 1, 0));
});
t('plan: stop just past the level behind, held to 0.10%-0.35%; room of 1.5 stops needed', () => {
  let p = R.plan(1, 500, [499, 503]); close(p.S, 1 + 0.15); assert.strictEqual(p.target, 503); assert.ok(p.ok);
  p = R.plan(1, 500, [499.9, 510]); close(p.S, 0.5, 'floor');
  p = R.plan(1, 500, [490, 510]); close(p.S, 1.75, 'cap');
  p = R.plan(1, 500, [510]); close(p.S, 1.75, 'nothing behind');
  assert.ok(!R.plan(1, 500, [499, 501.7]).ok); assert.ok(R.plan(1, 500, [499, 501.725]).ok, 'exactly 1.5');
  p = R.plan(1, 500, [499]); assert.ok(p.ok && p.target === null && p.room === Infinity);
  p = R.plan(-1, 500, [501, 497]); close(p.S, 1.15); assert.strictEqual(p.target, 497); assert.ok(p.ok);
});
t('stop ratchet: entry at one stop of gain, half-stop trail from the level, one-stop trail with no level; never loosens', () => {
  let tr = R.openTrade(1, 100, { S: 1, target: 102, room: 2 }, 600); close(tr.stop, 99);
  R.advance(tr, 100.9); close(tr.stop, 99); R.advance(tr, 101); close(tr.stop, 100); R.advance(tr, 101.9); close(tr.stop, 100); R.advance(tr, 102); close(tr.stop, 101.5); R.advance(tr, 103); close(tr.stop, 102.5); R.advance(tr, 101); close(tr.stop, 102.5);
  tr = R.openTrade(-1, 100, { S: 1, target: null, room: Infinity }, 600); close(tr.stop, 101); R.advance(tr, 99); close(tr.stop, 100); R.advance(tr, 97); close(tr.stop, 98); assert.ok(R.stopHit(tr, 98)); assert.ok(!R.stopHit(tr, 97.9));
});
t('no progress, option stop and give-back', () => {
  const tr = R.openTrade(1, 100, { S: 1, target: null }, 600); R.advance(tr, 100.4); assert.ok(!R.noProgress(tr, 629)); assert.ok(R.noProgress(tr, 630)); R.advance(tr, 100.5); assert.ok(!R.noProgress(tr, 700));
  assert.strictEqual(R.premiumExit(2, 2, 1.41), null); assert.strictEqual(R.premiumExit(2, 2, 1.40), 'option stop');
  assert.strictEqual(R.premiumExit(2, 2.98, 2.2), null, 'not armed'); assert.strictEqual(R.premiumExit(2, 3.2, 2.61), null); assert.strictEqual(R.premiumExit(2, 3.2, 2.60), 'option give-back');
});
t('limits: 4 a day, 2 open, 1 per symbol, 2 losses, 15 minute wait', () => {
  const d = R.newDay(); assert.strictEqual(R.blocked(d, 'SPY', 600), null); d.open.SPY = {}; assert.ok(R.blocked(d, 'SPY', 600)); assert.strictEqual(R.blocked(d, 'QQQ', 600), null); d.open.QQQ = {}; assert.ok(R.blocked(d, 'IWM', 600));
  d.open = {}; d.lastExit.SPY = 600; assert.ok(R.blocked(d, 'SPY', 614)); assert.strictEqual(R.blocked(d, 'SPY', 615), null); d.losses = 2; assert.ok(R.blocked(d, 'QQQ', 700)); d.losses = 0; d.entries = 4; assert.ok(R.blocked(d, 'QQQ', 700));
  assert.deepStrictEqual(R.times(960), { lastEntry: 870, flat: 930 }); assert.deepStrictEqual(R.times(780), { lastEntry: 690, flat: 750 });
});

/* ---- simulator on hand-made days ---- */
function mkDay(o) { // o.path(min) -> {o,h,l,c}; o.dirAt(min) -> dir of the completed bar that starts at `min`
  const bars = [], st = []; for (let m = 570; m < 960; m++) { const q = o.path(m); bars.push(Object.assign({ min: m }, q)); st.push(m < 599 ? null : { dir: o.dirAt(m), n: 3, ext: 'none' }); }
  return S.makeDay('2025-06-02', 960, bars, st, o.levels || []);
}
const flat = () => ({ o: 100, h: 100.01, l: 99.99, c: 100 });
const run = (objs, trig) => { const trades = [], skips = {}; S.simDay('2025-06-02', objs, trig || S.realTrig, trades, skips); return { trades, skips }; };
t('a new direction on the 10:09 bar fills at the 10:10 open; the stop fills at the stop price, or at the open on a gap', () => {
  const dirAt = m => m >= 609 ? 1 : 0;
  let r = run({ SPY: mkDay({ dirAt, path: m => m === 615 ? { o: 100, h: 100, l: 99, c: 99 } : flat() }) });
  assert.strictEqual(r.trades.length, 1); const a = r.trades[0]; assert.strictEqual(a.inMin, 610); assert.strictEqual(a.outMin, 615); assert.strictEqual(a.reason, 'stop'); close(a.exit, 99.65); close(a.gross, -35);
  r = run({ SPY: mkDay({ dirAt, path: m => m === 615 ? { o: 99.2, h: 99.3, l: 99, c: 99.1 } : flat() }) }); close(r.trades[0].exit, 99.2, 'gap');
});
t('a ratcheted stop applies from the next bar, not the bar that moved it', () => {
  const r = run({ SPY: mkDay({ dirAt: m => m >= 609 ? 1 : 0, path: m => m === 612 ? { o: 100, h: 101, l: 99.9, c: 100.9 } : m > 612 ? { o: 100.9, h: 100.95, l: 100.1, c: 100.2 } : flat() }) });
  const a = r.trades[0]; assert.strictEqual(a.outMin, 613, 'held through 612'); close(a.exit, 100.65, 'one stop behind the best');
});
t('trend flip and no progress exit at the open; entry and exit times keep to the window', () => {
  let r = run({ SPY: mkDay({ dirAt: m => m >= 620 ? -1 : m >= 609 ? 1 : 0, path: flat }) }); assert.strictEqual(r.trades[0].reason, 'trend flip'); assert.strictEqual(r.trades[0].outMin, 621);
  assert.strictEqual(r.trades.length, 1, 'the flip bar is not also a put entry for the same symbol (15 minute wait)');
  r = run({ SPY: mkDay({ dirAt: m => m >= 609 ? 1 : 0, path: flat }) }); assert.strictEqual(r.trades[0].reason, 'no progress'); assert.strictEqual(r.trades[0].outMin, 640);
  r = run({ SPY: mkDay({ dirAt: m => m >= 869 ? 1 : 0, path: flat }) }); assert.strictEqual(r.trades[0].inMin, 870, 'last entry');
  r = run({ SPY: mkDay({ dirAt: m => m >= 870 ? 1 : 0, path: flat }) }); assert.strictEqual(r.trades.length, 0, 'too late');
});
t('after two losing trades there are no more entries; skips for room are counted', () => {
  const on = m => (m >= 609 && m < 640) || (m >= 669 && m < 700) || (m >= 729 && m < 760);
  const r = run({ SPY: mkDay({ dirAt: m => on(m) ? 1 : 0, path: flat }) }); assert.strictEqual(r.trades.length, 2); assert.strictEqual(r.skips['two losing trades today'], 1);
  const q = run({ SPY: mkDay({ dirAt: m => m >= 609 ? 1 : 0, path: flat, levels: [99.5, 100.2] }) }); assert.strictEqual(q.trades.length, 0); assert.strictEqual(q.skips['not enough room to the next level'], 1);
});
t('the random control is repeatable and uses the same limits', () => {
  const data = { SPY: { '2025-06-02': mkDay({ dirAt: m => m >= 609 ? 1 : 0, path: flat }) }, QQQ: {} }, rt = { SPY: { p: 0.05, upShare: 0.5 }, QQQ: { p: 0, upShare: 0.5 } };
  const a = S.simulate(['2025-06-02'], data, S.randomTrig(rt, S.rng(5))).trades, b = S.simulate(['2025-06-02'], data, S.randomTrig(rt, S.rng(5))).trades;
  assert.deepStrictEqual(a, b); assert.ok(a.length >= 1 && a.length <= R.K.MAX_ENTRIES);
});

/* ---- no look-ahead: cutting off the future must not change an earlier day ---- */
t('levels and signal states of a day do not change when later bars are removed', () => {
  const cols = { t: [], o: [], h: [], l: [], c: [], v: [] }, days = [];
  for (let d = Date.UTC(2025, 0, 6); days.length < 40; d += 864e5) { const wd = new Date(d).getUTCDay(); if (wd === 0 || wd === 6) continue; days.push(new Date(d).toISOString().slice(0, 10)); }
  const rand = S.rng(9); let px = 500;
  days.forEach(day => { for (let k = 0; k < 390; k++) { const o = px; px += (rand() - 0.5) * 0.3; cols.t.push(Date.parse(day + 'T14:30:00Z') + k * 60000); cols.o.push(o); cols.c.push(px); cols.h.push(Math.max(o, px) + 0.02); cols.l.push(Math.min(o, px) - 0.02); cols.v.push(1000 + (k % 7) * 100); } });
  const full = S.buildSym(S.prep(cols), { keepLevels: true }), n = 37 * 390 - 100, cut = {}; Object.keys(cols).forEach(k => { cut[k] = cols[k].slice(0, n); });
  const part = S.buildSym(S.prep(cut), { keepLevels: true }), D = days[35];
  assert.ok(full[D] && part[D], 'day present'); assert.deepStrictEqual(part[D].lv, full[D].lv); assert.deepStrictEqual(part[D].st, full[D].st); assert.deepStrictEqual(part[D].real, full[D].real);
  assert.ok(full[D].lv.pwh > 0 && full[D].lv.pmh > 0 && full[D].lv.poc > 0);
  close(full[D].lv.pdh, Math.max.apply(null, cols.h.slice(34 * 390, 35 * 390)), 'previous day high');
});

let ok = 0; for (const [n, f] of tests) { try { f(); ok++; console.log('ok - ' + n); } catch (e) { console.log('FAIL - ' + n + '\n  ' + (e && e.stack || e)); process.exitCode = 1; } } console.log(ok + '/' + tests.length + ' passed');
