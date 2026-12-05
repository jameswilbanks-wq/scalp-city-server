/* CSK quote-path LOGGING (James 2026-12-03: "yes, do the logging"). Logging only: decimation, cap, own kv key, serialized writes, and the trading lines untouched. Run: node test/csk_path_log.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
function cut(src, name) { const i = src.indexOf('function ' + name + '('); assert.ok(i >= 0, name); let d = 0; for (let k = src.indexOf('{', i); k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}') { d--; if (d === 0) return src.slice(i, k + 1); } } }
let pass = 0; const tests = []; const t = (n, f) => tests.push([n, f]);
const load = (store, clock) => new Function('CSK', 'P', 'kget', 'kset', 'Date', 'let cskPathQ = Promise.resolve();\n' + cut(SRV, 'cskPathPoint') + '\n' + cut(SRV, 'cskPathSave') + '\nreturn { cskPathPoint, cskPathSave, q: () => cskPathQ };')({ stop: 3 }, { rec: { day: '2026-12-04' } }, async k => store[k] ? JSON.parse(store[k]) : null, async (k, v) => { await new Promise(r => setTimeout(r, 5)); store[k] = JSON.stringify(v); }, clock);
const clk = (start) => { let n = start; const D = { now: () => n }; D.set = x => { n = x; }; return D; };
t('points: first read kept; same price within 55 s skipped; 2c move or 55 s later kept; stop-multiple flip kept; capped at 400', () => {
  const D = clk(1e12), L = load({}, D), p = { creditMid: 0.2 };
  L.cskPathPoint(p, 0.2, 0.2, 700); D.set(1e12 + 20000); L.cskPathPoint(p, 0.2, 0.2, 700); assert.strictEqual(p.path.length, 1, 'same price 20 s later: skipped');
  D.set(1e12 + 40000); L.cskPathPoint(p, 0.23, 0.2, 700); assert.strictEqual(p.path.length, 2, '3c move: kept');
  D.set(1e12 + 50000); L.cskPathPoint(p, 0.23, 0.65, 700); assert.strictEqual(p.path.length, 3, 'mid crossed 3x credit: flag flips, kept'); assert.strictEqual(p.path[2][4], 1);
  D.set(1e12 + 110000); L.cskPathPoint(p, 0.23, 0.65, 700); assert.strictEqual(p.path.length, 4, '55 s later: kept');
  for (let i = 0; i < 600; i++) { D.set(1e12 + 200000 + i * 60000); L.cskPathPoint(p, 0.23, 0.65, 700); } assert.strictEqual(p.path.length, 400, 'cap');
});
t('save: its own key cskpath:DAY, rec row untouched, writes serialized so two closes at once both survive', async () => {
  const store = {}, L = load(store, clk(1e12)); const P1 = { sym: 'SPY', width: 2, path: [[1, 0.2, 0.2, 700, 0]] }, P2 = { sym: 'QQQ', width: 2, path: [[1, 0.1, 0.1, 600, 0]] };
  L.cskPathSave(P1, { sym: 'SPY', slot: 1, strike: 740, kl: 742, creditNat: 0.21, creditMid: 0.2, entryT: 'a', exitT: 'b', reason: 'stop 3x credit', pnl: -64 }); L.cskPathSave(P2, { sym: 'QQQ', slot: 1, strike: 674, kl: 676, creditNat: 0.1, creditMid: 0.1, entryT: 'a', exitT: 'b', reason: 'expired worthless', pnl: 42 });
  await L.q(); const v = JSON.parse(store['cskpath:2026-12-04']); assert.deepStrictEqual(v.paths.map(x => x.sym), ['SPY', 'QQQ']); assert.strictEqual(v.paths[0].reason, 'stop 3x credit'); assert.strictEqual(v.paths[0].width, 2); assert.deepStrictEqual(Object.keys(store), ['cskpath:2026-12-04']);
  L.cskPathSave({ path: [] }, { sym: 'X' }); L.cskPathSave({}, { sym: 'X' }); L.cskPathSave(P1, null); await L.q(); assert.strictEqual(JSON.parse(store['cskpath:2026-12-04']).paths.length, 2, 'no path / no trade: nothing written');
});
t('a failing store cannot throw into the book', async () => {
  const L = new Function('CSK', 'P', 'kget', 'kset', 'Date', 'let cskPathQ = Promise.resolve();\n' + cut(SRV, 'cskPathPoint') + '\n' + cut(SRV, 'cskPathSave') + '\nreturn { cskPathSave, q: () => cskPathQ };')({ stop: 3 }, { rec: { day: 'd' } }, async () => { throw new Error('db down'); }, async () => { throw new Error('db down'); }, { now: () => 1 });
  L.cskPathSave({ width: 2, path: [[1, 1, 1, 1, 0]] }, { sym: 'SPY' }); await L.q();
});
t('wiring: both calls sit in try blocks; the stop, entry and close decision lines are unchanged; no path in the deck or order code; nothing reads p.path', () => {
  assert.ok(/p\.live = \{ closeNat: nat, closeMid: mid, t: Date\.now\(\), u \};\r?\n\s+try \{ cskPathPoint\(p, nat, mid, u\); \} catch \(err\) \{ \/\* logging only \*\/ \}\r?\n\s+if \(p\.manual\)/.test(SRV));
  assert.ok(/k\.open = k\.open\.filter\(x => x !== p\);\r?\n\s+try \{ cskPathSave\(p, k\.trades\[k\.trades\.length - 1\]\); \} catch \(err\) \{ \/\* logging only \*\/ \}\r?\n\s+try \{ cskRealOnClose\(/.test(SRV));
  assert.ok(SRV.includes("if (CSK.stop && fresh && mid >= CSK.stop * Math.max(p.creditMid, 0.01)) { p.stopHits = (p.stopHits || 0) + 1; } else p.stopHits = 0;") && SRV.includes("if (CSK.stop && p.stopHits >= 2) { cskClose(p, nat, mid, u, 'stop ' + CSK.stop + 'x credit'); continue; } }"), '3x stop lines identical');
  const uses = SRV.match(/\.path\b/g) || []; const nonLog = SRV.split('\n').filter(l => /\bp\.path\b|\.path\s*=/.test(l) && !/cskPath|const now = Date\.now\(\), pa = p\.path|const pa = p\.path|path: pa/.test(l)); assert.deepStrictEqual(nonLog, [], 'no other line reads or writes p.path');
  assert.ok(!/orderPost|apTrade|place|\/orders/.test(cut(SRV, 'cskPathPoint') + cut(SRV, 'cskPathSave')));
});
(async () => { for (const [n, f] of tests) { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.log('FAIL ' + n + '\n' + (e && e.stack || e)); } } console.log(pass + '/' + tests.length + ' passed'); process.exit(pass === tests.length ? 0 : 1); })();
