/* Light deck (James 2026-12-05: chose mockup 3, light only, "go push now"). Behaviour under test: the new look is a style layer scoped to body.v3, switched on only for James's page (never /son or /gf) and off with &old=1; it adds no endpoint, no network call and no markup id. Source-text test of public/deck.html. */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'deck.html'), 'utf8');
let pass = 0; const tests = []; const t = (n, f) => tests.push([n, f]);

const start = HTML.indexOf('/* LIGHT DECK'), open = HTML.lastIndexOf('<style>', start), close = HTML.indexOf('</style>', start);
const CSS = HTML.slice(open + 7, close).replace(/\/\*[\s\S]*?\*\//g, '');

t('the light layer exists, sits before the WEB marker and before the first script', () => {
  assert.ok(start > 0 && open > 0 && close > start, 'LIGHT DECK style block found');
  assert.ok(close < HTML.indexOf('<!--WEB-->'), 'inside the styles, before the marker');
  assert.ok(close < HTML.indexOf('<script>'), 'no script tag before it, so the page test that reads from the first <script> still holds');
});
t('every rule in the light layer starts with body.v3, so nothing leaks to /son or /gf', () => {
  const rules = []; CSS.replace(/([^{}]+)\{[^{}]*\}/g, (m, sel) => { rules.push(sel); return m; });
  assert.ok(rules.length > 40, 'rules found: ' + rules.length);
  for (const sel of rules) { if (/^\s*@media/.test(sel)) continue; for (const one of sel.split(',')) assert.ok(one.trim().startsWith('body.v3'), 'unscoped selector: ' + one.trim()); }
});
t('the switch is one line in the page script: only when not a guest and not &old=1', () => {
  const m = HTML.match(/if\(!GUEST&&!\/\[\?&\]old=1\/\.test\(location\.search\)\)document\.body\.classList\.add\('v3'\)/);
  assert.ok(m, 'switch present'); assert.strictEqual(HTML.split("classList.add('v3')").length - 1, 1, 'added in exactly one place');
  assert.ok(HTML.indexOf(m[0]) > HTML.indexOf('GUEST=SON||GF'), 'after GUEST is defined');
});
t('display only: no url(), @import or fetch in the layer, and the ids the page script uses are untouched', () => {
  assert.ok(!/url\(|@import|fetch\(/i.test(CSS), 'no external load in the layer');
  for (const id of ['t3', 't3Al', 't3All', 'cards', 'otabs', 'tickers', 'tape', 'grOn', 'closeAll', 'stopDay', 'cskOn', 'calG']) assert.ok(HTML.includes('id="' + id + '"'), 'id ' + id);
  assert.ok(HTML.includes('<!--WEB-->'), 'WEB marker kept');
});
t('light palette: the layer sets a light background and colour scheme, and turns capitals off', () => {
  assert.ok(/body\.v3\{[^}]*--bg:#f0f3f6/.test(CSS) && /color-scheme:light/.test(CSS));
  assert.ok(/text-transform:none/.test(CSS), 'uppercase turned off in the layer');
});

(async () => { for (const [n, f] of tests) { try { await f(); pass++; console.log('PASS', n); } catch (e) { console.log('FAIL', n, '\n  ', e && e.message); } } console.log(pass + '/' + tests.length + ' passed'); if (pass !== tests.length) process.exit(1); })();
