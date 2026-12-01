// Open-trade tabs on James's page (James 2026-11-30). Offline: functions are read from public/deck.html.
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'public/deck.html'), 'utf8').replace(/\r\n/g, '\n');
function fn(name) { const i = HTML.indexOf('function ' + name + '('); assert.ok(i >= 0, 'missing ' + name); let d = 0; for (let k = HTML.indexOf('{', i); k < HTML.length; k++) { if (HTML[k] === '{') d++; else if (HTML[k] === '}' && --d === 0) return HTML.slice(i, k + 1); } throw new Error('unclosed ' + name); }
let ok = 0; const t = (n, f) => { try { f(); ok++; console.log('ok - ' + n); } catch (e) { console.log('FAIL - ' + n + '\n  ' + e.stack); process.exitCode = 1; } };
const next = new Function(fn('tabNext') + 'return tabNext;')();

t('first load starts on the newest trade; nothing open = no tab', () => {
  assert.strictEqual(next(['a', 'b', 'c'], [], null, null, false), 'c');
  assert.strictEqual(next([], ['a'], 'a', null, false), null);
});
t('stays on the chosen tab when another trade opens (an auto entry never moves him)', () => {
  assert.strictEqual(next(['a', 'b', 'c'], ['a', 'b'], 'a', null, false), 'a');
});
t('his own buy opens that tab, unless the shown card is waiting on a tap or an order', () => {
  assert.strictEqual(next(['a', 'b', 'n'], ['a', 'b'], 'a', 'n', false), 'n');
  assert.strictEqual(next(['a', 'b', 'n'], ['a', 'b'], 'a', 'n', true), 'a');
  assert.strictEqual(next(['a', 'b'], ['a', 'b'], 'a', 'n', false), 'a', 'not on the page yet: stay');
  assert.strictEqual(next(['b', 'n'], ['a', 'b'], 'a', 'n', true), 'n', 'a closed card cannot hold the screen');
});
t('closing the shown trade takes the one that slid into its place, else the one before', () => {
  assert.strictEqual(next(['a', 'c'], ['a', 'b', 'c'], 'b', null, false), 'c');
  assert.strictEqual(next(['a', 'b'], ['a', 'b', 'c'], 'c', null, false), 'b');
  assert.strictEqual(next(['d'], ['a', 'b', 'c', 'd'], 'b', null, false), 'd');
});
t('near stop: two thirds of the stop in force; off with guardrails off; auto uses its own 30%', () => {
  const near = (G, p) => new Function('G', 'function pct(p){return p.has?p.bid/p.entry-1:0}' + fn('nearStop') + 'return nearStop;')(G)(p);
  const at = (bid, auto) => ({ has: true, entry: 1, bid, auto });
  assert.strictEqual(near({ on: true, loss: 30 }, at(0.79)), true);
  assert.strictEqual(near({ on: true, loss: 30 }, at(0.81)), false);
  assert.strictEqual(near({ on: true, loss: 15 }, at(0.89)), true, 'a tighter stop warns sooner');
  assert.strictEqual(near({ on: false, loss: 30 }, at(0.5)), false);
  assert.strictEqual(near({ on: false, loss: 60 }, at(0.79, true)), true);
  assert.strictEqual(near({ on: true, loss: 30 }, { has: false, entry: 1, bid: 0.1 }), false);
});
t('trail mark uses the same test as the card text', () => {
  const armed = (G, p) => new Function('G', fn('trailArmed') + 'return trailArmed;')(G)(p);
  const G = { on: true, mode: 'trail', gain: 50 };
  assert.strictEqual(armed(G, { entry: 1, peak: 1.5 }), true);
  assert.strictEqual(armed(G, { entry: 1, peak: 1.49 }), false);
  assert.strictEqual(armed(G, { entry: 1, peak: 2, auto: true }), false);
  assert.ok(HTML.includes('armedT=trailArmed(p);'));
});
t('guest pages: no tabs and their sell buttons keep the old words', () => {
  assert.ok(fn('tabsSync').includes('if(GUEST)return;'));
  assert.ok(fn('tabsDraw').includes('if(GUEST)return;'));
  assert.ok(fn('tabsShow').includes('!GUEST&&tabOrder.length>1'));
  const mk = guest => new Function('GUEST', 'L', 'esc', 'addHTML', 'addMax', 'tradeName', fn('actHTML') + 'return actHTML;')(guest, (en, es) => guest ? es : en, String, () => '', () => 0, p => p.sym + ' ' + p.type.toUpperCase());
  const p = { id: 'x', sym: 'SPY', type: 'call', qty: 2 }, one = Object.assign({}, p, { qty: 1 });
  assert.ok(mk(false)(p).includes('>Sell all 2 SPY CALL</button>'));
  assert.ok(mk(false)(one).includes('>Sell 1 SPY CALL</button>'));
  assert.ok(mk(false)(Object.assign({ confirm: true, pick: 1 }, p)).includes('Yes, sell 1 of 2 SPY CALL now'));
  assert.ok(mk(true)(p).includes('>Los 2</button>'));
  assert.ok(mk(true)(one).includes('>Cerrar operación</button>'));
  assert.ok(mk(true)(Object.assign({ confirm: true, pick: 1 }, p)).includes('Sí, vender 1 de 2 ahora'));
});
t('two trades with the same stock and side get the strike in their names', () => {
  const name = open => new Function('list', fn('tradeName') + 'return tradeName;')(() => open);
  const a = { sym: 'SPY', type: 'call', strike: 731 }, b = { sym: 'SPY', type: 'call', strike: 733, auto: true };
  assert.strictEqual(name([a])(a), 'SPY CALL');
  assert.strictEqual(name([a, b])(a), 'SPY 731 CALL');
  assert.strictEqual(name([a, b])(b), 'SPY 733 CALL (auto)');
});
console.log(ok + ' passed');
