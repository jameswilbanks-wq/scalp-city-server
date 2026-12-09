/* Option volume lines. Run: node test/opt_vol.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), O = require('../src/opt_vol.js');
const m = O.merge({}, { SPY: { t: 100, rows: [[725, 5, 2], [726, -1, 0], ['x', 1, 1]] }, TSLA: { t: 100, rows: [[1, 1, 1]] } }, 110, 1000000);
assert.deepStrictEqual(m, { SPY: { at: 990000, rows: [[725, 5, 2]] } });
assert.deepStrictEqual(O.merge(m, undefined, 0, 0), m, 'a message without volume keeps the last reading');
assert.deepStrictEqual([Object.keys(O.fresh(m, 990000 + O.KEEP_MS)), Object.keys(O.fresh(m, 990001 + O.KEEP_MS))], [['SPY'], []]);
const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'deck.html'), 'utf8'), cut = (a, b) => HTML.slice(HTML.indexOf(a), HTML.indexOf(b));
const src = cut('function volPick(', 'function flowStatus(');
const pick = new Function(src + ';return volPick')();
const v = pick([[720, 1, 9], [721, 1, 1], [722, 5, 5], [724, 20, 30], [725, 60, 40], [726, 10, 0], [727, 1, 0], [730, 30, 0]], 724.4);
assert.deepStrictEqual(v.list.map(r => r.k), [730, 726, 725, 724, 722, 720], 'three busiest each side, highest first');
assert.deepStrictEqual([v.up.k, v.dn.k, v.max], [725, 724, 100]);
// draw the real chart code with stand-in page elements
const els = {}, fld = (p, k) => els[k] || (els[k] = { querySelector: () => null, setAttribute() {}, clientWidth: 360 });
const d = { to: 1, from: 0, lo: 723.5, hi: 724.8, step: 0.05, last: { p: 724.4 }, line: [[0, 724], [30, 724.4]], bubbles: [], profile: [[724, 10]], poc: 724 };
const env = { fld, FL: { SPY: { d } }, FLoff: false, GUEST: false, L: a => a, esc: a => a, hm: () => '', flowStatus: () => 'x', flowLevels: () => ({ up: null, dn: null }), S: { now: 5000, ovol: { SPY: { at: 4000, rows: [[724, 20, 30], [725, 60, 5]] } } }, volPick: pick };
const paint = new Function(...Object.keys(env), cut('function flowPaint(', '/* ADD CONTRACTS') + ';return flowPaint')(...Object.values(env));
paint({ sym: 'SPY' });
assert.ok(els.flchart.innerHTML.includes('725 · 65k calls') === false && els.flchart.innerHTML.includes('725 · 65 calls'), 'line label');
assert.strictEqual(els.flvol.textContent, 'Option volume today: ▲ next up 725 (+0.60, 65 calls) · ▼ next down 724 (-0.40, 50 both)');
env.S.now = 400000; paint({ sym: 'SPY' }); assert.ok(els.flvol.textContent.includes('waiting for your PC'), 'old volume is not drawn');
// live Moomoo price on the chart (SPY and QQQ only, fresh under 15 s)
env.S.now = 5000; env.S.bpx = { SPY: { p: 724.45, t: 1000 } }; const keyBefore = els.flchart.innerHTML; paint({ sym: 'SPY' });
assert.ok(els.flchart.innerHTML.includes('Live 724.45'), 'live price tag drawn'); assert.ok(els.flst.textContent.includes('Moomoo'), 'status says where it comes from');
env.S.bpx = { SPY: { p: 724.45, t: 1 } }; env.S.now = 20000; paint({ sym: 'SPY' }); assert.ok(!els.flchart.innerHTML.includes('Live 724.45'), 'a price older than 15 s is not drawn');
env.S.bpx = { SPY: { p: 724.45, t: 19000 } }; env.FL.TSLA = { d }; paint({ sym: 'TSLA' }); assert.ok(!els.flchart.innerHTML.includes('Live 724.45'), 'other tickers never get it');
assert.ok(/P\.bookPx\[k\] = \{ p: pr/.test(fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8')) && /out\.bpx = /.test(fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8')), 'server stores and sends it');
console.log('option volume lines: all passed');
