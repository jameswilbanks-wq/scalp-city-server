/* Extended-hours recorder (src/extended_rec.js), James 2026-12-05: "2. yes" (record SPY and QQQ quotes in pre-market 04:00-09:25 and after-hours 16:00-20:00 ET). RECORD ONLY.
   Proves the windows, polling and throttling, the sip probe gate, crossed-quote handling, flush and restart continuity, the 20:20 bars step (extended minutes only, sip then iex fallback, give-up after 3 tries), that it never throws, and that it has no order path.
   No network, no keys. Run: node test/extended_rec.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), R = require('../src/extended_rec.js');
const SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), SRC = fs.readFileSync(path.join(__dirname, '..', 'src', 'extended_rec.js'), 'utf8'), tests = [], t = (n, f) => tests.push([n, f]);
const at = s => Date.parse(s); // December = EST (-05:00)
const MON_PRE = '2026-12-07T04:10:00-05:00';

t('windowOf: pre 04:00-09:24 and post 16:00-19:59 on weekdays; 09:25, regular hours, 20:00 and weekends are null', () => {
  const c = [['2026-12-07T04:00:00-05:00', 'pre'], ['2026-12-07T09:24:00-05:00', 'pre'], ['2026-12-07T09:25:00-05:00', null], ['2026-12-07T09:30:00-05:00', null], ['2026-12-07T15:59:00-05:00', null], ['2026-12-07T16:00:00-05:00', 'post'], ['2026-12-07T19:59:00-05:00', 'post'], ['2026-12-07T20:00:00-05:00', null], ['2026-12-07T03:59:00-05:00', null],
    ['2026-12-11T17:00:00-05:00', 'post'], ['2026-12-12T05:00:00-05:00', null], ['2026-12-13T17:00:00-05:00', null]];
  c.forEach(([s, want]) => { const w = R.windowOf(at(s)); assert.strictEqual(w ? w.win : null, want, s); if (w) assert.strictEqual(w.day, s.slice(0, 10), 'same calendar day ' + s); });
});
const mk = (extra, startIso) => {
  const S = { now: at(startIso), calls: [], store: {}, writes: [], sip: true, bars: {} };
  S.deps = Object.assign({
    ap: async (p, qs) => { S.calls.push([p, qs]);
      if (p === '/v2/stocks/quotes/latest') { if (qs.feed === 'sip' && !S.sip) throw new Error('alpaca 403 subscription does not permit'); const o = {}; qs.symbols.split(',').forEach(s => { o[s] = S.quote ? S.quote(s, qs.feed) : { bp: 100, ap: 100.03, bs: 3, as: 4, t: new Date(S.now - 2000).toISOString() }; }); return { quotes: o }; }
      if (p === '/v2/stocks/bars') { if (S.barsFail && S.barsFail.includes(qs.feed)) throw new Error('bars ' + qs.feed + ' failed'); return { bars: S.bars }; }
      throw new Error('unexpected ' + p); },
    kget: async k => (k in S.store ? JSON.parse(JSON.stringify(S.store[k])) : null), kset: async (k, v) => { S.store[k] = JSON.parse(JSON.stringify(v)); S.writes.push(k); }, now: () => S.now, slog: () => {} }, extra);
  S.rec = R.create(S.deps); S.tick = async ms => { if (ms !== undefined) S.now = at(ms); await S.rec.tick(); }; S.q = feed => S.calls.filter(c => c[0] === '/v2/stocks/quotes/latest' && c[1].feed === feed);
  return S;
};

t('first tick in a window probes sip and iex, then polls; rows are per minute with the spread; polling is throttled to 15 s', async () => {
  const S = mk({}, MON_PRE); await S.tick(); const st = S.rec.state();
  assert.deepStrictEqual(st.probe.map(p => [p.feed, p.ok]), [['sip', true], ['iex', true]]); assert.strictEqual(st.sipOk, true); assert.strictEqual(st.counts.polls, 1);
  const row = st.m.SPY['04:10']; assert.strictEqual(row.n, 1); assert.strictEqual(row.bid, 100); assert.strictEqual(row.ask, 100.03); assert.strictEqual(row.smin, 0.03); assert.strictEqual(row.age, 2); assert.ok(st.m.QQQ['04:10']);
  await S.tick('2026-12-07T04:10:05-05:00'); assert.strictEqual(st.counts.polls, 1, 'no second poll inside 15 s'); await S.tick('2026-12-07T04:10:15-05:00'); assert.strictEqual(st.counts.polls, 2); assert.strictEqual(st.m.SPY['04:10'].n, 2);
  await S.tick('2026-12-07T04:11:00-05:00'); assert.ok(st.m.SPY['04:11']);
});
t('sip is polled and recorded only when the probe showed our key can read it; a 403 leaves s empty and counts nothing as an error', async () => {
  const on = mk({}, MON_PRE); await on.tick(); assert.ok(on.rec.state().s.SPY['04:10'], 'sip rows exist when readable'); assert.strictEqual(on.q('sip').length, 2, 'one probe call plus one poll');
  const off = mk({}, MON_PRE); off.sip = false; await off.tick(); await off.tick('2026-12-07T04:10:20-05:00'); const st = off.rec.state();
  assert.strictEqual(st.sipOk, false); assert.deepStrictEqual(st.s, {}); assert.strictEqual(off.q('sip').length, 1, 'only the probe tried sip'); assert.ok(/403/.test(st.probe[0].err)); assert.strictEqual(st.counts.errs, 0);
});
t('a crossed, zero or missing quote is counted bad and never enters the spread', async () => {
  const S = mk({}, MON_PRE); S.quote = (s, f) => s === 'SPY' ? { bp: 101, ap: 100, bs: 1, as: 1, t: new Date(S.now).toISOString() } : null; await S.tick(); const st = S.rec.state();
  assert.strictEqual(st.m.SPY['04:10'].bad, 1); assert.strictEqual(st.m.SPY['04:10'].smin, null); assert.strictEqual(st.m.QQQ['04:10'].bad, 1);
});
t('flush: nothing written for 5 minutes, then every 5 minutes and when the window ends; sum splits pre and post; a restart keeps earlier rows', async () => {
  const S = mk({}, MON_PRE); await S.tick(); assert.strictEqual(S.writes.length, 0); await S.tick('2026-12-07T04:14:50-05:00'); assert.strictEqual(S.writes.length, 0);
  await S.tick('2026-12-07T04:15:30-05:00'); assert.deepStrictEqual(S.writes, ['ext:2026-12-07']); assert.ok(S.store['ext:2026-12-07'].sum.iex.SPY.pre.validMinutes >= 1);
  await S.tick('2026-12-07T09:24:00-05:00'); S.writes.length = 0; await S.tick('2026-12-07T09:26:00-05:00'); assert.deepStrictEqual(S.writes, ['ext:2026-12-07'], 'flush when the window closes');
  const S2 = mk({}, '2026-12-07T09:30:00-05:00'); S2.store = S.store; S2.rec = R.create(S2.deps); await S2.tick('2026-12-07T16:05:00-05:00'); const st = S2.rec.state(); assert.ok(st.m.SPY['04:10'], 'old pre rows survive a restart'); assert.ok(st.m.SPY['16:05'], 'and the post rows are added to the same day');
  assert.strictEqual(R.summarize(st).iex.SPY.post.minutes, 1); assert.strictEqual(R.summarize(st).iex.SPY.pre.minutes >= 1, true);
});
t('bars at 20:20: extended minutes only (09:30-16:00 dropped), sip first, iex fallback, three failures give up, no day without quotes, none on a weekend', async () => {
  const bars = { SPY: [{ t: '2026-12-07T10:00:00Z', o: 1, h: 2, l: 1, c: 2, v: 10, n: 3 }, { t: '2026-12-07T15:00:00Z', o: 5, h: 5, l: 5, c: 5, v: 9, n: 1 }, { t: '2026-12-07T22:30:00Z', o: 3, h: 3, l: 3, c: 3, v: 7, n: 2 }] };
  const base = day => ({ v: 1, day, started: 'x', m: {}, s: {}, probe: [], bars: {}, barsFeed: null, barsTries: 0, barsDone: false, sipOk: false, sum: {}, counts: { polls: 1, errs: 0 }, lastErr: '' });
  const S = mk({}, '2026-12-07T20:25:00-05:00'); S.store['ext:2026-12-07'] = base('2026-12-07'); S.bars = bars;
  await S.tick(); let st = S.rec.state(); assert.strictEqual(st.barsFeed, 'sip'); assert.deepStrictEqual(st.bars.SPY.map(b => b[0]), ['2026-12-07T10:00:00Z', '2026-12-07T22:30:00Z']); assert.strictEqual(st.barsDone, true); const bc = S.calls.filter(c => c[0] === '/v2/stocks/bars'); assert.strictEqual(bc.length, 1); assert.strictEqual(bc[0][1].adjustment, 'raw');
  const F = mk({}, '2026-12-07T20:25:00-05:00'); F.store['ext:2026-12-07'] = base('2026-12-07'); F.bars = bars; F.barsFail = ['sip']; await F.tick(); assert.strictEqual(F.rec.state().barsFeed, 'iex');
  const X = mk({}, '2026-12-07T20:25:00-05:00'); X.store['ext:2026-12-07'] = base('2026-12-07'); X.barsFail = ['sip', 'iex']; await X.tick(); assert.strictEqual(X.rec.state().barsDone, false); await X.tick('2026-12-07T20:31:00-05:00'); await X.tick('2026-12-07T20:37:00-05:00');
  st = X.rec.state(); assert.strictEqual(st.barsTries, 3); assert.strictEqual(st.barsDone, true); assert.ok(/failed/.test(st.barsErr)); const n = X.calls.length; await X.tick('2026-12-07T20:43:00-05:00'); assert.strictEqual(X.calls.length, n, 'no more tries after giving up');
  const N = mk({}, '2026-12-07T20:25:00-05:00'); await N.tick(); assert.strictEqual(N.calls.length, 0, 'a day with no recorded quotes asks for no bars');
  const W = mk({}, '2026-12-12T20:25:00-05:00'); W.store['ext:2026-12-12'] = base('2026-12-12'); await W.tick(); assert.strictEqual(W.calls.length, 0, 'Saturday');
});
t('never throws: failing quotes, a failing store and a throwing logger are all absorbed; busy ticks do not stack', async () => {
  const S = mk({ ap: async () => { throw new Error('boom'); }, kget: async () => { throw new Error('db down'); }, kset: async () => { throw new Error('db down'); }, slog: () => { throw new Error('log down'); } }, MON_PRE);
  await S.tick(); await S.tick('2026-12-07T04:10:20-05:00'); await S.tick('2026-12-07T04:16:00-05:00'); assert.ok(S.rec.state().counts.errs >= 1);
  let release; const gate = new Promise(r => { release = r; }); const B = mk({ ap: async () => { await gate; return { quotes: {} }; } }, MON_PRE); const p1 = B.tick(); await B.tick(); release(); await p1; assert.ok(B.calls.length <= 1, 'the second tick returned at once while the first was busy');
});
t('safety and wiring: no order or trading path in the module; server.js builds it behind EXT_REC, ticks it every 5 s and reports it at boot', () => {
  assert.ok(!/apTrade|placeOrder|\/v2\/orders|paper-api|saveRec|fetch\(|require\('http/.test(SRC), 'read-only code');
  assert.ok(/const EXR = \(USE_ALPACA && process\.env\.EXT_REC !== '0'\) \? require\('\.\/src\/extended_rec\.js'\)\.create\(\{ ap, kget, kset, now: \(\) => Date\.now\(\), slog \}\) : null;/.test(SRV)); assert.ok(/if \(EXR\) \{ setInterval\(\(\) => \{ EXR\.tick\(\); \}, 5000\); \}/.test(SRV)); assert.ok(/extRec: !!EXR,/.test(SRV));
});
(async () => { let pass = 0; for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n.slice(0, 150)); } catch (e) { console.log('FAIL ' + n.slice(0, 150) + '\n  ' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
