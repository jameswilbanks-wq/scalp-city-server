/* Static repo guard (no network, no database, no modules loaded): every relative require('./x') / require('../x') literal in server.js, src/, studies/ and tools/ must point at a file that exists,
   and the repo root must hold no JavaScript besides server.js (live modules live in src/, study harnesses in studies/, local runners in tools/).
   Why: server.js loads ~45 study modules lazily inside setTimeout calls, so a wrong path would only show up as a silent runtime error long after boot. Run: node test/require_paths.test.js */
const assert = require('assert'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), tests = [], t = (n, f) => tests.push([n, f]);
const RE = /require\(\s*(['"])(\.{1,2}\/[^'"]+)\1\s*\)/g;
const files = ['server.js'];
['src', 'studies', 'tools'].forEach(d => fs.readdirSync(path.join(ROOT, d)).filter(f => f.endsWith('.js')).forEach(f => files.push(d + '/' + f)));

t('every relative require literal in server.js, src/, studies/ and tools/ resolves to an existing file', () => {
  const missing = [];
  let checked = 0;
  for (const f of files) {
    const code = fs.readFileSync(path.join(ROOT, f), 'utf8'); let m; RE.lastIndex = 0;
    while ((m = RE.exec(code))) {
      checked++;
      const base = path.resolve(ROOT, path.dirname(f), m[2]);
      if (!(fs.existsSync(base) && fs.statSync(base).isFile()) && !fs.existsSync(base + '.js')) missing.push(f + ' -> ' + m[2]);
    }
  }
  assert.deepStrictEqual(missing, [], 'unresolved requires: ' + missing.join('; '));
  assert.ok(checked >= 50, 'expected at least 50 relative requires (75 when written), saw ' + checked);
});

t('the repo root holds no JavaScript except server.js', () => {
  const stray = fs.readdirSync(ROOT).filter(f => f.endsWith('.js') && f !== 'server.js');
  assert.deepStrictEqual(stray, [], 'move these into src/, studies/ or tools/: ' + stray.join(', '));
});

t('server.js lazy study launchers all point into studies/', () => {
  const code = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  const lazy = (code.match(/await require\('\.\/[^']+'\)/g) || []);
  assert.ok(lazy.length >= 30, 'expected the lazy study launchers (about 45 when written), saw ' + lazy.length);
  const off = lazy.filter(s => !/\.\/studies\//.test(s));
  assert.deepStrictEqual(off, [], 'launchers outside studies/: ' + off.join(', '));
});

let f = 0; for (const [n, fn] of tests) { try { fn(); console.log('ok   ' + n); } catch (e) { f++; console.log('FAIL ' + n + '\n  ' + (e && e.message)); } }
console.log((tests.length - f) + '/' + tests.length + ' passed'); process.exit(f ? 1 : 0);
