/* MTZ steps 1-2: no-look-ahead tests (docs/mtz-demand-zone-spec.md sections 4, 6.1, 11). Pure: synthetic bars, plus the local bt38 cache (dev years only) when present. Run: node test/mtz_nolookahead.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const M = require('../studies/study_mtz.js');
const { prep, rng } = require('../studies/study_sig.js');
const tests = []; const t = (n, f) => tests.push([n, f]);

/* ---- synthetic market: random walk with trend regimes and occasional bursts, so zones and signals occur ---- */
function synth(nDays, seed) {
  const R = rng(seed), bars = []; let px = 100, drift = 0, burst = 0, bd = 0;
  for (let d = 0; d < nDays; d++) {
    const day = new Date(Date.UTC(2016, 0, 4) + d * 86400000).toISOString().slice(0, 10);
    if (d % 6 === 0) drift = (R() - 0.4) * 0.004;
    for (let m = 570; m < 960; m++) {
      if (!burst && R() < 0.0015) { burst = 30; bd = R() < 0.6 ? 1 : -1; }
      const o = px, c = o * (1 + drift / 100 + (R() - 0.5) * 0.0012 + (burst ? bd * 0.00035 : 0)); if (burst) burst--;
      const h = Math.max(o, c) * (1 + R() * 0.0003), l = Math.min(o, c) * (1 - R() * 0.0003); px = c;
      bars.push({ t: d * 1440 + m, o, h, l, c, v: 100 + Math.floor(R() * 1000), day, min: m });
    }
  }
  return bars;
}
const keyer = bars => { const ix = new Map(M.indexDays(bars).map((d, i) => [d.day, i])); return b => ix.get(b.day) * 10000 + b.min; };
/* what was knowable at time T: every earlier minute, plus ONLY THE OPEN of the minute that starts at T */
function cutAt(bars, T) { const k = keyer(bars), out = []; for (const b of bars) { const q = k(b); if (q < T) out.push(b); else { if (q === T) out.push(Object.assign({}, b, { h: b.o, l: b.o, c: b.o, v: 0 })); break; } } return out; }
/* every minute from T on replaced with junk, except the open at T */
function scrambleAfter(bars, T, seed) { const k = keyer(bars), R = rng(seed); return bars.map(b => { const q = k(b); if (q < T) return b; const o = q === T ? b.o : b.o * (0.7 + R() * 0.6), c = o * (0.9 + R() * 0.2); return Object.assign({}, b, { o, c, h: Math.max(o, c) * 1.05, l: Math.min(o, c) * 0.95, v: Math.floor(R() * 5000) }); }); }

const zid = z => [z.liveKey, z.lo, z.hi, z.atrPrior].join('|');
const dkey = (res, d) => JSON.stringify([d.arm, zid(res.zones[d.zoneId]), d.touchKey, d.atKey, d.ok || false, d.why || '', d.entryKey, d.entry, d.stop, d.vwap, d.rr, d.shiftKey, d.pivotKey, d.pivotPrice, d.pullLow]);
const known = (res, T) => res.decisions.filter(d => d.atKey <= T && d.why !== 'no next minute').map(d => dkey(res, d)).sort();
const touchesBy = (res, T) => res.touches.filter(x => x.key <= T).map(x => JSON.stringify([zid(res.zones[x.zoneId]), x.key, x.trendOk, x.trend.highs && x.trend.highs.map(p => p.price), x.trend.lows && x.trend.lows.map(p => p.price)]));
function sameAsOf(full, other, T, label) {
  assert.deepStrictEqual(touchesBy(other, T), touchesBy(full, T), label + ' touches at ' + T);
  assert.deepStrictEqual(known(other, T), known(full, T), label + ' decisions at ' + T);
  const last = other.five.filter(f => f.key <= T).pop(); if (last) assert.deepStrictEqual(other.zones.filter(z => z.liveKey <= last.startKey).map(zid), full.zones.filter(z => z.liveKey <= last.startKey).map(zid), label + ' zones at ' + T);
}
/* cut points: random minutes plus the hard ones - at, and one minute before, entries; touches; zone births */
function cuts(bars, full, nRandom, nEach, seed) {
  const k = keyer(bars), R = rng(seed), out = [], pick = (arr, n) => { for (let i = 0; i < n && arr.length; i++) out.push(arr[Math.floor(R() * arr.length)]); };
  pick(bars.map(k), nRandom);
  const e = full.decisions.filter(d => d.ok).map(d => d.entryKey); pick(e, nEach); pick(e.map(x => x - 1), nEach);
  pick(full.touches.map(x => x.key), nEach); pick(full.zones.map(z => z.liveKey), nEach);
  return out;
}
function checkInvariance(engine, bars, nRandom, nEach, seed, opts) {
  const full = engine.run(bars, opts), list = cuts(bars, full, nRandom, nEach, seed);
  for (const T of list) {
    sameAsOf(full, engine.run(cutAt(bars, T), Object.assign({ asOf: T }, opts)), T, 'truncated');
    sameAsOf(full, engine.run(scrambleAfter(bars, T, T), opts), T, 'future scrambled');
  }
  return { full, n: list.length };
}
/* load a copy of the engine with one deliberate leak planted, to prove the tests can see it */
function leaky(from, to) { const src = fs.readFileSync(path.join(__dirname, '..', 'studies/study_mtz.js'), 'utf8'); assert.ok(src.includes(from), 'leak anchor missing: ' + from); const m = { exports: {} }; new Function('module', 'require', src.replace(from, to))(m, require); return m.exports; }

const S = synth(600, 7), OPEN_FILTER = { cfg: { minRR: 0 } }; // reward filter off in ONE test pass only, so more setups reach the entry step; never used on study counts

t('synthetic data produces zones, touches and entries in every counted arm (so the checks below are not empty)', () => {
  const r = M.run(S); assert.ok(r.zones.length > 40, 'zones ' + r.zones.length); assert.ok(r.touches.length > 30, 'touches ' + r.touches.length);
  const open = M.run(S, OPEN_FILTER); for (const a of Object.keys(M.ARMS)) { const n = open.decisions.filter(d => d.arm === a && d.ok).length; console.log('    ' + a + ': entries ' + r.decisions.filter(d => d.arm === a && d.ok).length + ' (reward filter off: ' + n + ')'); assert.ok(n >= 3, a + ' ' + n); }
});
t('truncation and future-scramble invariance on synthetic data (frozen rules, and again with the reward filter off to cover more entries)', () => { const a = checkInvariance(M, S, 25, 12, 11), b = checkInvariance(M, S, 10, 25, 13, OPEN_FILTER); console.log('    cut points: ' + a.n + ' + ' + b.n); });
t('the invariance test CATCHES planted leaks (zone used before its 30m bar closes; pivot used before confirmation; VWAP including the entry minute)', () => {
  const leaks = [['m30[z].key <= F.startKey', 'm30[z].startKey <= F.startKey'], ['price: s[i].h, confI: i + w, confKey: s[i + w].key', 'price: s[i].h, confI: i + w, confKey: s[i].key'], ['for (let i = D.start; i < idx; i++)', 'for (let i = D.start; i <= idx; i++)']];
  for (const [a, b] of leaks) { const E = leaky(a, b); assert.throws(() => checkInvariance(E, S, 60, 40, 11), assert.AssertionError, 'leak not caught: ' + b); }
});
t('a pivot is unknown until the 2nd bar after it has closed; equal highs are not a pivot', () => {
  const s = [1, 2, 5, 3, 2, 4, 4, 1, 0].map((h, i) => ({ h, l: h - 0.5, key: i + 1 })), p = M.pivots(s, 2);
  assert.deepStrictEqual(p.hi.map(x => [x.i, x.confKey]), [[2, 5]]); assert.strictEqual(M.countUpTo(p.hi, 4), 0); assert.strictEqual(M.countUpTo(p.hi, 5), 1);
});
t('4h bars are 9:30-13:30 and 13:30-16:00; the afternoon bar is not usable before 16:00', () => {
  const days = M.indexDays(S), h4 = M.agg(S, days, 240);
  assert.deepStrictEqual([h4[0].startMin, h4[0].endMin, h4[1].startMin, h4[1].endMin], [570, 810, 810, 960]);
  assert.strictEqual(M.countUpTo(h4, 10000 + 700), 2, 'a late-morning touch on day 2 sees only day 1');
  assert.strictEqual(M.countUpTo(h4, 10000 + 810), 3); assert.strictEqual(M.countUpTo(h4, 10000 + 959), 3);
  const r = M.run(S); for (const x of r.touches) if (x.trend.lastBar !== undefined) assert.ok(r.h4[x.trend.lastBar].key <= x.key && x.trend.highs.concat(x.trend.lows).every(p => p.confKey <= x.key));
});
t('30m bars are aligned to 9:30 and a zone is only touchable by 5m bars that start at or after its displacement close', () => {
  const r = M.run(S); assert.ok(r.m30.every(b => (b.startMin - 570) % 30 === 0));
  for (const x of r.touches) { const z = r.zones[x.zoneId]; assert.ok(r.five[x.fi].startKey >= z.liveKey); assert.ok(r.five[x.fi].l <= z.hi); assert.ok(r.five[x.fi].di - z.formDi <= M.CFG.expireDays); }
});
t('displacement rules: ATR excludes the displacement bar; each condition is required; zone is the last down bar within 3', () => {
  const flat = i => ({ di: 0, key: i, o: 100, c: 100.2, h: 100.5, l: 99.5 }), down = i => ({ di: 0, key: i, o: 100.3, c: 100.0, h: 100.4, l: 99.8 });
  const base = () => { const s = []; for (let i = 0; i < 20; i++) s.push(flat(i)); s[18] = down(18); s.push({ di: 0, key: 20, o: 100.1, c: 102.9, h: 103, l: 100 }); return s; };
  const s = base(), atr = M.wilder(s, 14), z = M.zoneAt(s, atr, 20, M.CFG);
  assert.ok(z && z.lo === 99.8 && z.hi === 100.4 && z.baseI === 18); assert.strictEqual(z.atrPrior, M.wilder(s.slice(0, 20), 14)[19]); assert.ok(z.atrPrior < atr[20]);
  const bad = f => { const q = base(); f(q); return M.zoneAt(q, M.wilder(q, 14), 20, M.CFG); };
  assert.strictEqual(bad(q => { q[20].o = 102.95; }), null, 'down bar');
  assert.strictEqual(bad(q => { q[20].h = 101.2; q[20].c = 101.1; }), null, 'range under 1.5 ATR');
  assert.strictEqual(bad(q => { q[20].c = 102; }), null, 'close not in top quarter');
  assert.strictEqual(bad(q => { q[12].h = 103.5; }), null, 'not above the prior 10 highs');
  assert.strictEqual(bad(q => { q[18] = flat(18); }), null, 'no down bar in the 3 before');
  assert.strictEqual(bad(q => { q[18] = flat(18); q[16] = down(16); }), null, 'down bar 4 back is too far');
});
t('shift: the touch bar cannot be the shift; a close below the zone cancels; 60 minutes is the limit', () => {
  const mk = rows => rows.map((r, i) => ({ di: 0, key: 600 + 5 * i, endMin: 600 + 5 * i, h: r[0], l: r[1], c: r[2] })), pre = [[10, 9, 9.5], [11, 10, 10.5], [12, 11, 11.5], [11.2, 10.4, 11], [10.8, 10.1, 10.2]], zone = { lo: 9, hi: 10 };
  const f = after => { const s = mk(pre.concat(after)); return M.findShift(s, M.pivots(s, 2), 5, zone, M.CFG); }, idle = n => Array.from({ length: n }, () => [10.4, 9.9, 10.1]);
  assert.strictEqual(f([[13, 9.8, 12.9], [10.5, 9.9, 10]]).why, 'no shift within 60 min', 'the touch bar closing above the pivot does not count');
  assert.ok(f([[10.2, 9.8, 10], [12.6, 10, 12.5]]).ok);
  assert.strictEqual(f([[10.2, 9.8, 10], [10.2, 8.5, 8.9], [13, 9, 12.5]]).why, 'cancelled: 5m close below zone');
  assert.ok(f([[10.2, 9.8, 10]].concat(idle(11), [[12.6, 10, 12.5]])).ok, 'a bar closing 60 min after the touch counts');
  assert.strictEqual(f([[10.2, 9.8, 10]].concat(idle(12), [[12.6, 10, 12.5]])).why, 'no shift within 60 min', '65 min is too late');
});
t('entry is the next 1-minute open after the signal bar; VWAP uses completed minutes only; window 10:00-15:00', () => {
  const bars = synth(1, 3), days = M.indexDays(bars), five = M.agg(bars, days, 5), Sg = five[8]; // ends 10:15
  const cheap = bars.map(b => b.min === 615 ? Object.assign({}, b, { o: 90 }) : b), e = M.entryAfter(cheap, days, Sg, 89.9, M.CFG);
  assert.ok(e.ok, e.why); assert.strictEqual(e.entryMin, 615); assert.strictEqual(e.entry, 90); assert.ok(Math.abs(e.stop - 89.9 * 0.9998) < 1e-12);
  const wild = cheap.map(b => b.min >= 615 ? Object.assign({}, b, { h: 500, l: 1, c: 300, v: 1e9 }) : b); assert.strictEqual(M.entryAfter(wild, days, Sg, 89.9, M.CFG).vwap, e.vwap);
  const prev = cheap.map(b => b.min === 614 ? Object.assign({}, b, { v: 1e9 }) : b); assert.notStrictEqual(M.entryAfter(prev, days, Sg, 89.9, M.CFG).vwap, e.vwap);
  assert.strictEqual(M.entryAfter(bars, days, five[4], 1, M.CFG).why, 'outside 10:00-15:00'); assert.strictEqual(M.entryAfter(bars, days, five[66], 1, M.CFG).why, 'outside 10:00-15:00'); // 9:55 and 15:05
  assert.notStrictEqual(M.entryAfter(bars, days, five[5], 1, M.CFG).why, 'outside 10:00-15:00'); assert.notStrictEqual(M.entryAfter(bars, days, five[65], 1, M.CFG).why, 'outside 10:00-15:00'); // 10:00 and 15:00
});
t('one trade per zone and per base bar; A3 is exactly the A5 setups whose trend was up; the 30m "dead" rule never fires first (note N11)', () => {
  const r = M.run(S);
  for (const a of Object.keys(M.ARMS)) { const ids = r.decisions.filter(d => d.arm === a).map(d => d.zoneId); assert.strictEqual(new Set(ids).size, ids.length); }
  assert.strictEqual(new Set(r.zones.map(z => z.baseI)).size, r.zones.length);
  const up = new Set(r.touches.filter(x => x.trendOk).map(x => x.zoneId)), sig = a => r.decisions.filter(d => d.arm === a && d.ok).map(d => d.zoneId);
  assert.deepStrictEqual(sig('A3'), sig('A5').filter(i => up.has(i))); assert.deepStrictEqual(sig('A2'), sig('A1').filter(i => up.has(i)));
  assert.strictEqual(r.zones.filter(z => z.end === 'dead: 30m close below').length, 0);
});
t('the engine holds no exit, profit or return calculation (steps 1-2 only)', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'studies/study_mtz.js'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert.ok(!/pnl|profit|exitPx|exitPrice|rMultiple|\bwin\b|1530/i.test(code));
});
t('REAL data (SPY 2016-2017 from the local cache): truncation and future-scramble invariance', () => {
  const dir = path.join(__dirname, '..', 'harness_local'), cal = path.join(dir, 'ger', 'calendar.json');
  const files = ['SPY_2016.json', 'SPY_2017.json'].map(f => path.join(dir, 'sig', 'cache', f)); if (!files.concat(cal).every(f => fs.existsSync(f))) { console.log('    skipped: local cache not present'); return; }
  const raw = { t: [], o: [], h: [], l: [], c: [], v: [] }; files.forEach(f => { const d = JSON.parse(fs.readFileSync(f, 'utf8')); for (const k of Object.keys(raw)) for (const x of d[k]) raw[k].push(x); });
  const P = prep(raw, { calendar: JSON.parse(fs.readFileSync(cal, 'utf8')), cutoffDay: '2017-12-31' }), bars = P.bars.filter(b => !P.closeMin[b.day]);
  const r = checkInvariance(M, bars, 8, 6, 5); console.log('    cut points: ' + r.n);
});

let ok = 0;
for (const [n, f] of tests) { try { f(); ok++; console.log('ok - ' + n); } catch (e) { console.log('FAIL - ' + n + '\n  ' + String(e && e.stack || e).slice(0, 1500)); process.exitCode = 1; } }
console.log(ok + '/' + tests.length + ' passed');
