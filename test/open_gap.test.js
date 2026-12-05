/* Nasdaq 23-hour session (due Sunday 2026-12-06), James 2026-12-05: "yes, do 1 and 2".
   1) Pins the hours gating: Sunday evening, overnight (21:00-04:00 ET) and weekends stay CLOSED for every book; regular hours and the existing extended windows are unchanged.
      It evaluates the real marketOpen and extSession text out of server.js, so a change there fails here.
   2) The open-gap log (src/open_gap.js): prior REGULAR close -> 09:30 open, immune to extended-hours bars mixed into the lists; logging only.
   Run: node test/open_gap.test.js   (no network, no keys) */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const OG = require('../src/open_gap.js'), Engine = require('../src/engine.js');
const SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), tests = [], t = (n, f) => tests.push([n, f]);
const grab = re => { const m = re.exec(SRV); assert.ok(m, 'not found in server.js: ' + re); return m[0]; };
const code = [grab(/^const win2 = .*$/m), grab(/^const EXT_WIN = .*$/m), grab(/^function marketOpen\(ms\) \{[\s\S]*?\r?\n\}/m), grab(/^function extSession\(ms\) \{[\s\S]*?\r?\n\}/m)].join('\n');
const H = vm.runInNewContext(code + '\n({ marketOpen, extSession })', { Engine, Intl, process: { env: {} } });
const at = s => Date.parse(s); // all in EST (-05:00), December

t('overnight session hours are closed for every book: Sunday 21:00-23:59, Monday 00:00-04:00, Friday 20:00 and 23:00, Saturday noon', () => {
  ['2026-12-06T21:00:00-05:00', '2026-12-06T23:59:00-05:00', '2026-12-07T00:00:00-05:00', '2026-12-07T02:30:00-05:00', '2026-12-07T03:59:00-05:00', '2026-12-04T20:00:00-05:00', '2026-12-04T23:00:00-05:00', '2026-12-05T12:00:00-05:00', '2026-12-06T12:00:00-05:00'].forEach(s => {
    assert.strictEqual(H.marketOpen(at(s)), false, 'marketOpen must be false at ' + s); assert.strictEqual(H.extSession(at(s)), null, 'extSession must be null at ' + s);
  });
});
t('regular hours unchanged: open 09:30 through 15:59 on a weekday, closed at 09:29 and at 16:00; weekend 10:00 closed', () => {
  assert.strictEqual(H.marketOpen(at('2026-12-07T09:30:00-05:00')), true); assert.strictEqual(H.marketOpen(at('2026-12-07T15:59:00-05:00')), true);
  assert.strictEqual(H.marketOpen(at('2026-12-07T09:29:00-05:00')), false); assert.strictEqual(H.marketOpen(at('2026-12-07T16:00:00-05:00')), false); assert.strictEqual(H.marketOpen(at('2026-12-05T10:00:00-05:00')), false);
});
t('existing extended windows unchanged: pre 07:30-09:25 and post 16:00-16:15 on weekdays only; 04:00-07:29 and 16:15-20:00 are not trading windows', () => {
  assert.strictEqual(H.extSession(at('2026-12-07T08:00:00-05:00')).name, 'pre'); assert.strictEqual(H.extSession(at('2026-12-07T16:05:00-05:00')).name, 'post');
  assert.strictEqual(H.extSession(at('2026-12-07T05:00:00-05:00')), null); assert.strictEqual(H.extSession(at('2026-12-07T07:29:00-05:00')), null); assert.strictEqual(H.extSession(at('2026-12-07T16:15:00-05:00')), null); assert.strictEqual(H.extSession(at('2026-12-07T18:00:00-05:00')), null);
  assert.strictEqual(H.extSession(at('2026-12-05T08:00:00-05:00')), null, 'Saturday');
});
const B = (day, min, o, c) => ({ day, min, o, h: Math.max(o, c), l: Math.min(o, c), c });
t('gap: prior regular close (15:59) to today 09:30 open, with percent', () => {
  const bars = [B('2026-12-04', 570, 99, 99.5), B('2026-12-04', 959, 100.2, 100), B('2026-12-07', 570, 101, 101.2), B('2026-12-07', 571, 101.2, 101.4)], g = OG.gapFor(bars, '2026-12-07');
  assert.deepStrictEqual(g, { prevDay: '2026-12-04', prevClose: 100, prevCloseMin: 959, open: 101, gap: 1, gapPct: 1, extBarsPrior: 0, extBarsToday: 0 });
});
t('extended-hours bars mixed into the lists never become the prior close or the open: 16:20 and 05:00 bars are counted, not used', () => {
  const bars = [B('2026-12-04', 959, 100.2, 100), B('2026-12-04', 980, 100, 103), B('2026-12-07', 300, 104, 105), B('2026-12-07', 570, 101, 101.2)], g = OG.gapFor(bars, '2026-12-07');
  assert.strictEqual(g.prevClose, 100); assert.strictEqual(g.prevCloseMin, 959); assert.strictEqual(g.open, 101); assert.strictEqual(g.extBarsPrior, 1); assert.strictEqual(g.extBarsToday, 1);
});
t('gap is null (never guessed) with no prior day, no regular bar yesterday, a first bar after 09:30, bad prices, or empty input', () => {
  assert.strictEqual(OG.gapFor([B('2026-12-07', 570, 101, 101.2)], '2026-12-07'), null);
  assert.strictEqual(OG.gapFor([B('2026-12-04', 980, 100, 103), B('2026-12-07', 570, 101, 101.2)], '2026-12-07'), null);
  assert.strictEqual(OG.gapFor([B('2026-12-04', 959, 100, 100), B('2026-12-07', 575, 101, 101.2)], '2026-12-07'), null);
  assert.strictEqual(OG.gapFor([B('2026-12-04', 959, 0, 0), B('2026-12-07', 570, 101, 101.2)], '2026-12-07'), null);
  assert.strictEqual(OG.gapFor([], '2026-12-07'), null); assert.strictEqual(OG.gapFor(undefined, '2026-12-07'), null); assert.strictEqual(OG.gapFor([B('2026-12-04', 959, 1, 1)], ''), null);
});
t('gapAll: one entry per symbol that has a gap, skips symbols with none, negative gap and a multi-day list use the newest prior day', () => {
  const bars = { SPY: [B('2026-12-03', 959, 90, 90), B('2026-12-04', 959, 100, 100), B('2026-12-07', 570, 99, 99.1)], QQQ: [B('2026-12-07', 570, 5, 5)], IWM: undefined }, g = OG.gapAll(bars, ['SPY', 'QQQ', 'IWM'], '2026-12-07');
  assert.deepStrictEqual(Object.keys(g), ['SPY']); assert.strictEqual(g.SPY.prevDay, '2026-12-04'); assert.strictEqual(g.SPY.gap, -1); assert.strictEqual(g.SPY.gapPct, -1);
});
t('wiring and guards: server.js logs once per day inside try/catch and only while open; module has no I/O, env, network or order code', () => {
  assert.ok(/try \{ if \(open && P\.rec && !P\.rec\.gap && nowET\(\)\.min >= 571\) \{ const g = OG\.gapAll\(P\.bars, P\.scan, day\); if \(Object\.keys\(g\)\.length\) \{ P\.rec\.gap = g; saveRec\(\); \} \} \} catch \(e\)/.test(SRV), 'tick wiring');
  assert.ok(/const OG = require\('\.\/src\/open_gap\.js'\)/.test(SRV));
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'open_gap.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.ok(!/require\(|process\.|fetch|https?:|apTrade|\border/i.test(src), 'pure module');
});
(async () => { let pass = 0; for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.log('FAIL ' + n + '\n  ' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
