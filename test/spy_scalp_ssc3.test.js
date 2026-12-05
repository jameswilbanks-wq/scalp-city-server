/* ssc3 = ssc2 (price cap 300) + the FULL session (signals 09:45 to 15:29 ET) + a second engine on QQQ + rejected-signal logging (James 2026-12-05: "yes, build ssc3 with the full session and QQQ").
   Proves: the new options change only what they name; the defaults (ssc, ssc2) are unchanged; QQQ uses its own contract root, bars and kv key; rejected signals keep their last quote only when asked; the server wires it with no order path.
   Run: node test/spy_scalp_ssc3.test.js   (no network, no keys) */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), S = require('../src/spy_scalp_paper.js');
const ROOT = path.join(__dirname, '..'), tests = [], t = (n, f) => tests.push([n, f]);
const DAY = '2026-12-07', SRV = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
// a state that fires a CALL on the next bar: rising VWAP vs 6 bars ago, previous bar low <= prev VWAP <= prev close, close above max(prev high, VWAP)
const primed = () => { const s = S.newState(); s.gross = 1000; s.weighted = 100 * 1000; s.history = [[99.5, 99.6, 99.4, 99.5], [99.6, 99.7, 99.5, 99.6], [99.7, 99.8, 99.6, 99.7], [99.8, 99.9, 99.7, 99.8], [99.9, 100, 99.8, 99.9], [100.2, 100.3, 99.9, 100]]; return s; };
const bar = minute => ({ endMs: S.etMs(DAY, minute), minute, c: 100.6, h: 100.7, l: 100.1, v: 1000 });

t('default engine (ssc, ssc2): a signal at 10:00 is found, one at 11:40 (minute 700) and at 15:00 is not; the contract root is SPY', () => {
  const a = primed(), ev = S.onBar(a, bar(600), DAY); assert.strictEqual(ev.filter(x => x.k === 'signal').length, 1); assert.strictEqual(a.pending.sym, 'SPY261207C00101000');
  assert.strictEqual(S.onBar(primed(), bar(700), DAY).filter(x => x.k === 'signal').length, 0); assert.strictEqual(S.onBar(primed(), bar(900), DAY).filter(x => x.k === 'signal').length, 0);
});
t('full session option (sigLast 929): signals now appear at 11:40 and 15:00 but still not at 15:30 (minute 930); the window start is unchanged', () => {
  const o = { sigLast: 929 };
  assert.strictEqual(S.onBar(primed(), bar(700), DAY, o).filter(x => x.k === 'signal').length, 1); assert.strictEqual(S.onBar(primed(), bar(900), DAY, o).filter(x => x.k === 'signal').length, 1);
  assert.strictEqual(S.onBar(primed(), bar(929), DAY, o).filter(x => x.k === 'signal').length, 1); assert.strictEqual(S.onBar(primed(), bar(930), DAY, o).filter(x => x.k === 'signal').length, 0); assert.strictEqual(S.onBar(primed(), bar(584), DAY, o).filter(x => x.k === 'signal').length, 0);
});
t('QQQ root: the option symbol uses QQQ and a $1 strike from the close; SPY default unchanged', () => {
  const s = primed(); S.onBar(s, bar(600), DAY, { sigLast: 929, root: 'QQQ' }); assert.strictEqual(s.pending.sym, 'QQQ261207C00101000'); assert.strictEqual(S.osym(DAY, 'P', 731), 'SPY261207P00731000'); assert.strictEqual(S.osym(DAY, 'P', 731, 'QQQ'), 'QQQ261207P00731000');
});
t('the other rules are untouched with the new options: a quote with a 3c spread is still rejected, a 1c spread at price 219 fills with cap 300, trades cap 6 and the -$40 day limit still block signals', () => {
  const o = { sigLast: 929, root: 'QQQ' }, a = primed(); S.onBar(a, bar(600), DAY, o); S.onQuote(a, a.pending.t + 1500, a.pending.sym, 217, 220, 10, 10, 300); assert.strictEqual(a.fills, 0); assert.strictEqual(a.pending.rej.spread, 1);
  const b = primed(); S.onBar(b, bar(600), DAY, o); S.onQuote(b, b.pending.t + 1500, b.pending.sym, 217, 218, 10, 10, 300); assert.strictEqual(b.fills, 1); assert.strictEqual(b.pos.price, 219);
  const c = primed(); c.trades = new Array(6).fill({}); assert.strictEqual(S.onBar(c, bar(800), DAY, o).filter(x => x.k === 'signal').length, 0, '6 trades a day cap');
  const d = primed(); d.pnl = -40.5; assert.strictEqual(S.onBar(d, bar(800), DAY, o).filter(x => x.k === 'signal').length, 0, 'down $40 stops new signals');
});
t('rejection logging (rejLog): a signal the gate rejects leaves its last quote and reasons in eng.rejected; without the option the state has no q and no rejected list', () => {
  const on = primed(); S.onBar(on, bar(600), DAY, { sigLast: 929 }); S.onQuote(on, on.pending.t + 1500, on.pending.sym, 200, 207, 3, 4, 300, { rejLog: true }); S.expire(on, on.pending.t + 6000, []);
  assert.strictEqual(on.rejected.length, 1); assert.deepStrictEqual(on.rejected[0].q.slice(0, 4), [200, 207, 3, 4]); assert.strictEqual(on.rejected[0].rej.spread, 1); assert.strictEqual(on.pending, null); assert.strictEqual(on.expired, 1);
  const off = primed(); S.onBar(off, bar(600), DAY); S.onQuote(off, off.pending.t + 1500, off.pending.sym, 200, 207, 3, 4, 300); assert.strictEqual(off.pending.q, undefined); S.expire(off, off.pending.t + 6000, []); assert.strictEqual(off.rejected, undefined, 'ssc/ssc2 state shape unchanged');
});
t('a rejected-then-filled signal is not logged as rejected', () => {
  const s = primed(); S.onBar(s, bar(600), DAY, {}); S.onQuote(s, s.pending.t + 1500, s.pending.sym, 200, 207, 3, 4, 300, { rejLog: true }); S.onQuote(s, s.pending.t + 2500, s.pending.sym, 217, 218, 10, 10, 300, { rejLog: true });
  assert.strictEqual(s.fills, 1); assert.strictEqual(s.rejected, undefined);
});
const mkDeps = (extra, nowMs) => { const calls = [], writes = {}; return { calls, writes, deps: Object.assign({ ap: async (p, q) => { calls.push([p, q]); if (p === '/v2/stocks/bars') { const sym = q.symbols, bars = []; for (let m = 571; m <= 600; m++) bars.push({ t: new Date(S.etMs(DAY, m - 1)).toISOString(), c: 100, h: 100, l: 100, v: 1000 }); return { bars: { [sym]: bars } }; } return { quotes: {} }; }, kget: async () => null, kset: async (k, v) => { writes[k] = JSON.parse(JSON.stringify(v)); }, now: () => nowMs, slog: () => {} }, extra) }; };
t('QQQ engine end to end: asks Alpaca for QQQ bars, writes kv ssc3q:<day> and says so in variant.rules; the SPY engine asks for SPY and writes ssc3:<day>', async () => {
  const q = mkDeps({ key: 'ssc3q', symbol: 'QQQ', cap: 300, sigLast: 929, lastBar: 935, windowClose: 941, rejLog: true }, S.etMs(DAY, 600) + 2000); await S.create(q.deps).tick();
  assert.ok(q.calls.some(c => c[0] === '/v2/stocks/bars' && c[1].symbols === 'QQQ')); assert.ok(!q.calls.some(c => c[1] && c[1].symbols === 'SPY')); assert.ok(q.writes['ssc3q:' + DAY], 'kv key'); assert.ok(/QQQ/.test(q.writes['ssc3q:' + DAY].variant.rules) && /300/.test(q.writes['ssc3q:' + DAY].variant.rules) && /15:29/.test(q.writes['ssc3q:' + DAY].variant.rules));
  const s = mkDeps({ key: 'ssc3', cap: 300, sigLast: 929, lastBar: 935, windowClose: 941, rejLog: true }, S.etMs(DAY, 600) + 2000); await S.create(s.deps).tick(); assert.ok(s.calls.some(c => c[1].symbols === 'SPY')); assert.ok(s.writes['ssc3:' + DAY]);
});
t('the ssc3 window really runs to 15:41: it still works at 14:00, and finalises (final: true, no more data calls) at 15:41; the default book is closed at 14:00', async () => {
  const mid = mkDeps({ key: 'ssc3', cap: 300, sigLast: 929, lastBar: 935, windowClose: 941 }, S.etMs(DAY, 840) + 2000); await S.create(mid.deps).tick(); assert.ok(mid.calls.length > 0, 'ssc3 is working at 14:00');
  const def = mkDeps({ key: 'ssc' }, S.etMs(DAY, 840) + 2000); await S.create(def.deps).tick(); assert.strictEqual(def.calls.length, 0, 'the default book does nothing after 11:41');
  const end = mkDeps({ key: 'ssc3', cap: 300, sigLast: 929, lastBar: 935, windowClose: 941 }, S.etMs(DAY, 941) + 2000); end.deps.kget = async () => ({ v: 1, day: DAY, eng: S.newState(), counts: { polls: 0, quoteErr: 0, noQuote: 0, drops: {}, lateSignals: 0 }, gaps: [], halt: '', curPath: [], final: false, unresolved: null }); await S.create(end.deps).tick();
  assert.strictEqual(end.writes['ssc3:' + DAY].final, true); assert.strictEqual(end.calls.length, 0);
});
t('server wiring: ssc3 (SPY) and ssc3q (QQQ) get cap 300, sigLast 929, lastBar 935, windowClose 941, rejLog; ssc and ssc2 lines are unchanged; kill switch SPYSCALP3; ticks, heartbeat and boot log include them', () => {
  assert.ok(/const SSCP = \(USE_ALPACA && process\.env\.SPYSCALP !== '0'\) \? require\('\.\/src\/spy_scalp_paper\.js'\)\.create\(\{ ap, kget, kset, now: \(\) => Date\.now\(\), slog, feed: process\.env\.SPYSCALP_FEED === 'opra' \? 'opra' : 'indicative' \}\) : null;/.test(SRV), 'ssc line unchanged');
  assert.ok(/key: 'ssc2', cap: 300 \}\) : null;/.test(SRV), 'ssc2 line unchanged');
  assert.ok(/cap: 300, sigLast: 929, lastBar: 935, windowClose: 941, rejLog: true/.test(SRV)); assert.ok(/\{ key: 'ssc3', symbol: 'SPY' \}/.test(SRV) && /\{ key: 'ssc3q', symbol: 'QQQ' \}/.test(SRV)); assert.ok(/SPYSCALP3 !== '0'/.test(SRV));
  assert.ok(/if \(SSCP3\) \{ setInterval/.test(SRV) && /SSCP3Q\.tick\(\)/.test(SRV) && /ssc3q: \(typeof SSCP3Q/.test(SRV) && /spyScalpPaper3q: !!SSCP3Q/.test(SRV));
  const blk = SRV.slice(SRV.indexOf('const SSC3_OPTS'), SRV.indexOf('const SSCP3Q')).replace(/\/\*[\s\S]*?\*\//g, ''); assert.ok(!/apTrade|alpacaBuy|alpacaSell|orderPost|place/i.test(blk), 'no order path');
});
t('module guard: still no order function in the engine', () => { const src = fs.readFileSync(path.join(ROOT, 'src', 'spy_scalp_paper.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/no orders/g, ''); assert.ok(!/apTrade|alpacaBuy|alpacaSell|\borders?\b|\bsubmit|\bplace\b|\/v2\/orders/i.test(src), 'no order words in code'); });
(async () => { let pass = 0; for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.log('FAIL ' + n + '\n  ' + (e && e.stack || e)); process.exitCode = 1; } } console.log(pass + '/' + tests.length + ' passed'); })();
