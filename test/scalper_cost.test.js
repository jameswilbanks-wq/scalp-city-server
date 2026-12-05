/* bt49 SPY scalper cost study (studies/study_scalper_cost.js, spec docs/scalper-cost-study-spec.md). Synthetic quote paths with hand-computed expectations; no network, no files, no orders. Run: node test/scalper_cost.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const S = require('../studies/study_scalper_cost.js');
let pass = 0; const tests = [], t = (n, f) => tests.push([n, f]);
const D = '2026-12-04', OFF = '-05:00', C = 'SPY261204C00730000', P = 'SPY261204P00730000';
const ts = hhmmss => D + 'T' + hhmmss + '.000000' + OFF;
const line = (hhmmss, c, bid, ask, bs, as) => [ts(hhmmss), 'quote', '', '', '', '', c, bid, ask, bs === undefined ? 10 : bs, as === undefined ? 10 : as].join(',');
const rows = (...ls) => S.parseQuotes(ls.join('\n')).rows, T0 = Date.parse(D + 'T09:45:00' + OFF), V0 = S.VARIANTS[0];
const group = rr => { const m = {}; rr.forEach(x => (m[x.c] || (m[x.c] = [])).push(x)); return m; };

t('parse: keeps whole-cent sane quotes, drops and counts crossed, fractional and zero-ask rows, ignores bar rows, reads the offset', () => {
  const p = S.parseQuotes([line('09:45:02', C, 1.00, 1.01), line('09:45:03', C, 1.05, 1.01), line('09:45:04', C, 1.004, 1.02), line('09:45:05', C, 0, 0), ts('09:45:00') + ',bar,731,731.5,730.9,1000,,,,,'].join('\n'));
  assert.strictEqual(p.rows.length, 1); assert.deepStrictEqual(p.drops, { crossed_or_zero: 2, not_whole_cent: 1 }); assert.strictEqual(p.offset, OFF); assert.strictEqual(p.rows[0].bid, 100); assert.strictEqual(p.rows[0].ask, 101);
});
t('target: entry at ask+1 (102c), bid reaches +12c, exit at the NEXT quote >= 1 s later at bid-1: net 113 - 102 - 1.3 = 9.70', () => {
  const r = rows(line('09:45:02', C, 1.00, 1.01), line('09:46:00', C, 1.14, 1.15), line('09:46:00', C, 1.14, 1.15), line('09:46:05', C, 1.14, 1.15)), x = S.simulate(r, T0, V0);
  assert.strictEqual(x.status, 'done'); assert.strictEqual(x.why, 'target'); assert.strictEqual(x.price, 102); assert.strictEqual(x.exit, 113); assert.strictEqual(x.net, 9.7);
});
t('stop: bid falls 8c below the entry price, exit at bid-1: 93 - 102 - 1.3 = -10.30', () => {
  const x = S.simulate(rows(line('09:45:02', C, 1.00, 1.01), line('09:45:30', C, 0.94, 0.95), line('09:45:40', C, 0.94, 0.95)), T0, V0);
  assert.strictEqual(x.why, 'stop'); assert.strictEqual(x.net, -10.3);
});
t('a 2c spread leaves only 5c of stop room: entry bid 100 / ask 102 -> price 103, the entry bid is already -3c, a bid of 95 trips the -8c stop', () => {
  const x = S.simulate(rows(line('09:45:02', C, 1.00, 1.02), line('09:45:10', C, 0.95, 0.97), line('09:45:20', C, 0.95, 0.97)), T0, V0);
  assert.strictEqual(x.spread, 2); assert.strictEqual(x.price, 103); assert.strictEqual(x.why, 'stop'); assert.strictEqual(x.net, -10.3, '94 - 103 - 1.3');
});
t('time exit after 4 minutes: flat bid 100 -> exit 99, net 99 - 102 - 1.3 = -4.30', () => {
  const x = S.simulate(rows(line('09:45:02', C, 1.00, 1.01), line('09:47:00', C, 1.00, 1.01), line('09:49:10', C, 1.00, 1.01)), T0, V0);
  assert.strictEqual(x.why, 'time'); assert.strictEqual(x.net, -4.3);
});
t('gate: a 3c spread, a zero bid or a zero size is rejected before entry; a file that ends with the trade open is unresolved, not guessed', () => {
  assert.strictEqual(S.simulate(rows(line('09:45:02', C, 1.00, 1.03)), T0, V0).status, 'gate');
  assert.strictEqual(S.simulate(rows(line('09:45:02', C, 0, 0.02)), T0, V0).status, 'gate');
  assert.strictEqual(S.simulate(rows(line('09:45:02', C, 1.00, 1.01, 0, 5)), T0, V0).status, 'gate');
  assert.strictEqual(S.simulate(rows(line('09:45:02', C, 1.00, 1.01), line('09:46:00', C, 1.02, 1.03)), T0, V0).status, 'unresolved');
  assert.strictEqual(S.simulate(rows(line('09:44:00', C, 1.00, 1.01)), T0, V0).status, 'no_entry_quote');
});
t('the entry waits 1 s: a quote at 09:45:00.5 is skipped, the 09:45:02 quote is used', () => {
  const r = rows(D + 'T09:45:00.500000' + OFF + ',quote,,,,,' + C + ',0.90,0.91,10,10', line('09:45:02', C, 1.00, 1.01), line('09:50:00', C, 1.00, 1.01)), x = S.simulate(r, T0, V0); assert.strictEqual(x.price, 102);
});
t('ATM pair: the strike whose call and put mids are closest wins; a quote older than 15 s disqualifies a strike', () => {
  const sym = (side, k) => 'SPY261204' + side + '00' + k + '000', r = rows(
    line('09:44:59', sym('C', 729), 2.10, 2.12), line('09:44:59', sym('P', 729), 0.60, 0.62), line('09:44:59', sym('C', 730), 1.30, 1.32), line('09:44:59', sym('P', 730), 1.28, 1.30), line('09:44:59', sym('C', 731), 0.60, 0.62), line('09:44:59', sym('P', 731), 2.10, 2.12));
  assert.strictEqual(S.atmAt(group(r), T0).strike, 730);
  const old = rows(line('09:40:00', sym('C', 730), 1.30, 1.32), line('09:40:00', sym('P', 730), 1.28, 1.30)); assert.strictEqual(S.atmAt(group(old), T0), null);
});
t('session + study: one flat-quote session gives the zero-skill drag; round trip cost at a 1c spread = 1 + 2 + 1.3 = 4.3c; $30 line says not computed under 20 sessions', () => {
  const ls = []; for (let s = 9 * 3600 + 44 * 60; s <= 11 * 3600 + 40 * 60; s += 20) { const hh = String(Math.floor(s / 3600)).padStart(2, '0'), mm = String(Math.floor(s % 3600 / 60)).padStart(2, '0'), ss = String(s % 60).padStart(2, '0'); ls.push(line(hh + ':' + mm + ':' + ss, C, 1.00, 1.01), line(hh + ':' + mm + ':' + ss, P, 1.00, 1.01)); }
  const sess = S.runSession(D, ls.join('\n')), res = S.study([sess]), v0 = res.variants.V0.both;
  assert.ok(v0.resolved > 150, 'many entries resolve by time on a flat market, saw ' + v0.resolved); assert.strictEqual(v0.share.time, 1); assert.strictEqual(v0.meanNet, -4.3); assert.strictEqual(v0.roundTripCostC, 4.3); assert.strictEqual(v0.costShareOfTarget, Math.round(4.3 / 12 * 100) / 100);
  assert.ok(/not computed/.test(res.variants.V0.contractsFor30)); assert.strictEqual(res.spreadByHalfHour['09:30'].shareLE2, 1);
  const many = S.study(new Array(20).fill(sess)); assert.ok(/not positive/.test(many.variants.V0.contractsFor30), 'zero-skill mean -4.3: no contract count reaches $30');
});
t('source guard: research only, no network or order code, no env reads', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'studies', 'study_scalper_cost.js'), 'utf8') + fs.readFileSync(path.join(__dirname, '..', 'tools', 'run_scalper_cost_local.js'), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.ok(!/https?:|fetch\(|require\('(http|https|net)'\)|apTrade|process\.env|orders/.test(code), 'no network, order or env code');
});
(async () => { for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.log('FAIL ' + n + '\n  ' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
