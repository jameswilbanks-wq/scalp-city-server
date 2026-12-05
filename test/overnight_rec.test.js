/* Overnight recorder (src/overnight_rec.js), James 2026-12-05: "yes, item 1". RECORD ONLY: proves the trade-date rules, polling and throttling, crossed-quote handling,
   restart continuity, the 04:20 bars step and its failure handling, that it never throws, and that it has no order path. No network, no keys.
   Run: node test/overnight_rec.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), R = require('../src/overnight_rec.js');
const SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), tests = [], t = (n, f) => tests.push([n, f]);
const at = s => Date.parse(s); // December = EST (-05:00)

t('trade date: Sun-Thu evenings (20:00 to 23:59) belong to the next day, Mon-Fri 00:00 to 03:59 to the same day, everything else is null', () => {
  const c = [['2026-12-06T20:00:00-05:00', '2026-12-07'], ['2026-12-06T23:59:00-05:00', '2026-12-07'], ['2026-12-07T00:00:00-05:00', '2026-12-07'], ['2026-12-07T03:59:00-05:00', '2026-12-07'], ['2026-12-10T20:30:00-05:00', '2026-12-11'], ['2026-12-11T01:00:00-05:00', '2026-12-11'],
    ['2026-12-07T04:00:00-05:00', null], ['2026-12-07T12:00:00-05:00', null], ['2026-12-07T19:59:00-05:00', null], ['2026-12-11T20:00:00-05:00', null], ['2026-12-12T02:00:00-05:00', null], ['2026-12-12T21:00:00-05:00', null], ['2026-12-06T02:00:00-05:00', null], ['2026-12-06T19:00:00-05:00', null]];
  c.forEach(([s, want]) => assert.strictEqual(R.sessionOf(at(s)), want, s));
  assert.strictEqual(R.sessionOf(at('2026-12-31T21:00:00-05:00')), '2027-01-01', 'month and year rollover');
});
const mk = (extra, startIso) => {
  const S = { now: at(startIso), calls: [], writes: [], store: {} };
  const q = (s, bid, ask, ageS) => ({ bp: bid, ap: ask, bs: 3, as: 4, t: new Date(S.now - ageS * 1000).toISOString() });
  S.quote = (s, feed) => q(s, 100, 100.04, 2);
  S.deps = Object.assign({
    ap: async (p, qs) => { S.calls.push([p, qs]); if (p === '/v2/stocks/quotes/latest') { if (qs.feed === 'sip') throw new Error('alpaca 403 subscription does not permit'); const o = {}; qs.symbols.split(',').forEach(s => { o[s] = S.quote(s, qs.feed); }); return { quotes: o }; } return { bars: {} }; },
    kget: async k => (k in S.store ? JSON.parse(JSON.stringify(S.store[k])) : null), kset: async (k, v) => { S.store[k] = JSON.parse(JSON.stringify(v)); S.writes.push(k); }, now: () => S.now, slog: () => {} }, extra);
  S.rec = R.create(S.deps); S.tick = async ms => { if (ms !== undefined) S.now = at(ms); await S.rec.tick(); }; S.quotesCalls = (feed) => S.calls.filter(c => c[0] === '/v2/stocks/quotes/latest' && c[1].feed === feed);
  return S;
};

t('first poll Sunday 21:00: asks the free overnight feed for SPY,QQQ, keeps a per-minute row with spread and age, runs the three feed probes, writes ovn:2026-12-07', async () => {
  const S = mk({}, '2026-12-06T21:00:05-05:00'); await S.tick();
  assert.strictEqual(S.quotesCalls('overnight').length, 1); assert.strictEqual(S.quotesCalls('overnight')[0][1].symbols, 'SPY,QQQ');
  const st = S.store['ovn:2026-12-07']; assert.ok(st, 'kv row'); const r = st.m.SPY['21:00'];
  assert.strictEqual(r.n, 1); assert.strictEqual(r.bid, 100); assert.strictEqual(r.ask, 100.04); assert.strictEqual(r.age, 2); assert.strictEqual(r.smin, 0.04); assert.strictEqual(r.smax, 0.04); assert.ok(st.m.QQQ['21:00']);
  assert.deepStrictEqual(S.rec.state().probe.map(p => [p.feed, p.ok]), [['sip', false], ['iex', true], ['boats', true]]); assert.ok(/403/.test(S.rec.state().probe[0].err)); assert.ok(st.started);
  assert.deepStrictEqual(S.calls.filter(c => c[0] !== '/v2/stocks/quotes/latest'), [], 'only the quote endpoint is used at night');
});
t('throttle: no poll within 15 s, a poll after 15 s in the same minute updates the row without a new save, a new minute saves again, probes wait 5 minutes', async () => {
  const S = mk({}, '2026-12-06T21:00:05-05:00'); await S.tick(); const w0 = S.writes.length;
  await S.tick('2026-12-06T21:00:10-05:00'); assert.strictEqual(S.quotesCalls('overnight').length, 1, 'too soon');
  await S.tick('2026-12-06T21:00:25-05:00'); assert.strictEqual(S.quotesCalls('overnight').length, 2); assert.strictEqual(S.rec.state().m.SPY['21:00'].n, 2); assert.strictEqual(S.writes.length, w0, 'same minute: no new save');
  await S.tick('2026-12-06T21:01:05-05:00'); assert.strictEqual(S.writes.length, w0 + 1, 'minute changed: saved'); assert.ok(S.store['ovn:2026-12-07'].m.SPY['21:00'].n === 2 && S.rec.state().m.SPY['21:01'].n === 1);
  assert.strictEqual(S.quotesCalls('iex').length, 1, 'one probe round so far'); await S.tick('2026-12-06T21:05:30-05:00'); assert.strictEqual(S.quotesCalls('iex').length, 2, 'probe again after 5 min');
});
t('a crossed, zero or missing quote counts as bad and never sets a spread; a good one after it does', async () => {
  const S = mk({}, '2026-12-06T22:00:05-05:00'); S.quote = (s) => s === 'SPY' ? { bp: 101, ap: 100, bs: 1, as: 1, t: new Date(S.now - 1000).toISOString() } : { bp: 0, ap: 0, bs: 0, as: 0, t: new Date(S.now).toISOString() };
  await S.tick(); let r = S.rec.state().m.SPY['22:00']; assert.strictEqual(r.bad, 1); assert.strictEqual(r.smin, null); assert.strictEqual(S.rec.state().m.QQQ['22:00'].bad, 1);
  S.quote = () => ({ bp: 50, ap: 50.02, bs: 1, as: 1, t: new Date(S.now).toISOString() }); await S.tick('2026-12-06T22:00:25-05:00'); r = S.rec.state().m.SPY['22:00']; assert.strictEqual(r.n, 2); assert.strictEqual(r.bad, 1); assert.strictEqual(r.smin, 0.02);
});
t('outside the overnight session nothing is requested: Monday noon, Saturday 22:00, Friday 21:00, Sunday 02:00', async () => {
  for (const s of ['2026-12-07T12:00:00-05:00', '2026-12-05T22:00:00-05:00', '2026-12-11T21:00:00-05:00', '2026-12-06T02:00:00-05:00']) { const S = mk({}, s); await S.tick(); assert.strictEqual(S.calls.length, 0, s); assert.strictEqual(S.writes.length, 0); }
});
t('restart continuity: an existing ovn row is loaded and extended, earlier minutes and counts survive', async () => {
  const S = mk({}, '2026-12-06T21:00:05-05:00'); await S.tick(); await S.tick('2026-12-06T21:00:25-05:00'); await S.tick('2026-12-06T21:01:05-05:00'); const saved = JSON.parse(JSON.stringify(S.store));
  const S2 = mk({}, '2026-12-06T21:01:45-05:00'); S2.store = saved; await S2.tick(); const st = S2.rec.state();
  assert.strictEqual(st.m.SPY['21:00'].n, 2); assert.strictEqual(st.m.SPY['21:01'].n, 2); assert.strictEqual(st.counts.polls, 4);
});
t('bars step: at 04:30 ET after a recorded night it fetches the whole session from feed boats (Sun 20:00 to Mon 04:00 ET), pages, stores compact bars and stops; not before 04:20; not if nothing was recorded', async () => {
  const pages = [{ bars: { SPY: [{ t: '2026-12-07T06:00:00Z', o: 1, h: 2, l: 0.5, c: 1.5, v: 250, n: 7 }] }, next_page_token: 'X' }, { bars: { SPY: [{ t: '2026-12-07T06:01:00Z', o: 1.5, h: 2, l: 1, c: 1.6, v: 100, n: 3 }], QQQ: [{ t: '2026-12-07T06:00:00Z', o: 9, h: 9, l: 9, c: 9, v: 10, n: 1 }] } }]; let i = 0;
  const S = mk({ ap: async (p, qs) => { S.calls.push([p, qs]); return pages[i++]; } }, '2026-12-07T04:30:00-05:00'); S.store['ovn:2026-12-07'] = { v: 1, day: '2026-12-07', started: '2026-12-07T02:00:00Z', m: {}, probe: [], bars: {}, barsTries: 0, barsDone: false, sum: {}, counts: { polls: 9, errs: 0 }, lastErr: '' };
  await S.tick('2026-12-07T04:10:00-05:00'); assert.strictEqual(S.calls.length, 0, 'before 04:20 nothing');
  await S.tick('2026-12-07T04:30:00-05:00'); const c = S.calls[0]; assert.strictEqual(c[0], '/v2/stocks/bars'); assert.strictEqual(c[1].feed, 'boats'); assert.strictEqual(c[1].symbols, 'SPY,QQQ'); assert.strictEqual(c[1].start, '2026-12-07T01:00:00.000Z'); assert.strictEqual(c[1].end, '2026-12-07T09:00:00.000Z');
  assert.strictEqual(S.calls.length, 2, 'two pages'); const st = S.store['ovn:2026-12-07']; assert.strictEqual(st.barsDone, true); assert.deepStrictEqual(st.bars.SPY, [['2026-12-07T06:00:00Z', 1, 2, 0.5, 1.5, 250, 7], ['2026-12-07T06:01:00Z', 1.5, 2, 1, 1.6, 100, 3]]); assert.strictEqual(st.bars.QQQ.length, 1);
  await S.tick('2026-12-07T04:40:00-05:00'); assert.strictEqual(S.calls.length, 2, 'done: no more calls');
  const N = mk({}, '2026-12-07T04:30:00-05:00'); await N.tick(); assert.strictEqual(N.calls.length, 0, 'nothing recorded that night: no bars call');
});
t('bars failure: error text kept, retried every 5 minutes, given up after 3 tries (barsDone true) so it never loops', async () => {
  const S = mk({ ap: async (p, qs) => { S.calls.push([p, qs]); throw new Error('alpaca 403 no boats'); } }, '2026-12-07T04:30:00-05:00'); S.store['ovn:2026-12-07'] = { v: 1, day: '2026-12-07', started: 'x', m: {}, probe: [], bars: {}, barsTries: 0, barsDone: false, sum: {}, counts: { polls: 1, errs: 0 }, lastErr: '' };
  await S.tick('2026-12-07T04:30:00-05:00'); let st = S.store['ovn:2026-12-07']; assert.ok(/403/.test(st.barsErr)); assert.strictEqual(st.barsDone, false); assert.strictEqual(st.barsTries, 1);
  await S.tick('2026-12-07T04:32:00-05:00'); assert.strictEqual(S.calls.length, 1, 'wait 5 min'); await S.tick('2026-12-07T04:36:00-05:00'); await S.tick('2026-12-07T04:42:00-05:00'); st = S.store['ovn:2026-12-07']; assert.strictEqual(st.barsTries, 3); assert.strictEqual(st.barsDone, true);
  await S.tick('2026-12-07T04:50:00-05:00'); assert.strictEqual(S.calls.length, 3, 'stopped');
});
t('never throws: a failing quote call, a failing save and a failing load are absorbed and counted', async () => {
  const S = mk({ ap: async () => { throw new Error('boom'); } }, '2026-12-06T21:00:05-05:00'); await S.tick(); assert.ok(S.rec.state().counts.errs >= 1);
  const K = mk({ kset: async () => { throw new Error('db down'); }, kget: async () => { throw new Error('db down'); } }, '2026-12-06T21:00:05-05:00'); await K.tick(); assert.ok(K.rec.state(), 'still has state');
});
t('summary: median, p90 and share of minutes with spread <= 2c / <= 5c, from valid minutes only', () => {
  const rows = {}; [0.01, 0.02, 0.04, 0.10].forEach((sp, i) => { rows['21:0' + i] = { n: 4, bad: 0, bid: 100, ask: 100 + sp, smin: sp, smax: sp }; }); rows['21:09'] = { n: 2, bad: 2, bid: 0, ask: 0, smin: null, smax: null };
  const s = R.summarize({ m: { SPY: rows, QQQ: {} } }).SPY; assert.strictEqual(s.minutes, 5); assert.strictEqual(s.validMinutes, 4); assert.strictEqual(s.spreadMedian, 0.03); assert.strictEqual(s.shareLE2c, 0.5); assert.strictEqual(s.shareLE5c, 0.75); assert.strictEqual(s.polls, 18);
});
t('source guards: record only (no order or trading-API words, no POST, data host only through ap), wired in server.js with kill switch OVERNIGHT_REC, a 5 s tick and a boot flag', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'overnight_rec.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.ok(!/apTrade|alpacaBuy|alpacaSell|\/v2\/orders|paper-api|\bPOST\b|\bfetch\(|https?:/i.test(src), 'no order or network code of its own'); assert.ok(!/process\.env/.test(src));
  assert.ok(/const OVR = \(USE_ALPACA && process\.env\.OVERNIGHT_REC !== '0'\) \? require\('\.\/src\/overnight_rec\.js'\)\.create\(\{ ap, kget, kset, now: \(\) => Date\.now\(\), slog \}\) : null;/.test(SRV));
  assert.ok(/if \(OVR\) \{ setInterval\(\(\) => \{ OVR\.tick\(\); \}, 5000\); \}/.test(SRV)); assert.ok(/overnightRec: !!OVR/.test(SRV));
});
(async () => { let pass = 0; for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n.slice(0, 150)); } catch (e) { console.log('FAIL ' + n.slice(0, 150) + '\n  ' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
