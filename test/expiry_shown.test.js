// Expiry shown beside the buy buttons (James 2026-11-30). Offline: functions are read from server.js and public/deck.html.
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8').replace(/\r\n/g, '\n');
const SRC = read('server.js'), HTML = read('public/deck.html');
function fn(src, name) { const i = src.indexOf('function ' + name + '('); assert.ok(i >= 0, 'missing ' + name); let d = 0; for (let k = src.indexOf('{', i); k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}' && !--d) return src.slice(i, k + 1); } throw new Error('unclosed ' + name); }
let ok = 0; const t = (n, f) => { try { f(); ok++; console.log('ok - ' + n); } catch (e) { console.log('FAIL - ' + n + '\n  ' + e.stack); process.exitCode = 1; } };

t('server: the shown date comes from the same picker as the buy, today or the next one listed; no chain = no date', () => {
  const P = { chain: { SPY: { dates: ['2026-12-01', '2026-12-02'] }, PLTR: { dates: ['2026-12-04'] }, AAPL: { dates: [] } } };
  const f = new Function('P', 'MAN', 'nowET', fn(SRC, 'pickExpiry') + fn(SRC, 'nextExps') + 'return nextExps;')(P, { syms: ['SPY', 'PLTR', 'AAPL', 'NVDA'] }, () => ({ day: '2026-12-01' }));
  assert.deepStrictEqual(f(), { SPY: '2026-12-01', PLTR: '2026-12-04' });
  assert.ok(SRC.includes('await pickContract(sym, dir, px, cap, 0)'), 'the manual buy still asks the picker for the nearest listed expiry');
});
t('page: today is plain, a later date is highlighted and says NOT today', () => {
  const S = { day: '2026-12-01', exps: { SPY: '2026-12-01', PLTR: '2026-12-04' } };
  const mk = guest => new Function('S', 'GUEST', fn(HTML, 'expDay') + '\n' + fn(HTML, 'expShort') + '\n' + fn(HTML, 'expLong') + '\nreturn { expShort, expLong };')(S, guest);
  const a = mk(false);
  assert.strictEqual(a.expShort('SPY'), '<i class="exd">exp today</i>'); assert.strictEqual(a.expShort('PLTR'), '<i class="exd later">exp Fri 12/4</i>'); assert.strictEqual(a.expShort('NVDA'), '');
  assert.strictEqual(a.expLong('2026-12-01'), 'Expires today'); assert.strictEqual(a.expLong('2026-12-04'), 'Expires Fri 12/4, NOT today');
  assert.strictEqual(mk(true).expShort('PLTR'), '', 'guest pages show nothing new');
});
t('page: the list row, the preview, the after-buy message and the open card all carry it, James only', () => {
  assert.ok(HTML.includes("+expShort(s)+(GUEST?'</span>':'</button>')"));
  assert.ok(HTML.includes('var x=!GUEST&&S.exps&&S.exps[PV.sym];if(x)n=expLong(x)'));
  assert.ok(HTML.includes("(!GUEST&&r.exp?'. '+expLong(r.exp):'')"));
  assert.ok(HTML.includes("!GUEST&&p.exp&&p.exp!==(S&&S.day)?'<span class=\"later\">expires '"));
});
t('guest page data never carries the date list', () => {
  const d = fn(SRC, 'deckOut'); assert.strictEqual(SRC.split('out.exps = nextExps()').length - 1, 1);
  const at = d.indexOf('out.exps = nextExps()'), before = d.slice(0, at); assert.ok(/if \(!cfg\.guest\)/.test(before.slice(before.lastIndexOf('\n'))));
});
console.log(ok + '/4 passed');
