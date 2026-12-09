/* Layout B (James 2026-12-08). Source-text and header-money checks on public/deck.html. */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'deck.html'), 'utf8');
const start = HTML.indexOf('/* LAYOUT B (James'), CSS = HTML.slice(start, HTML.indexOf('</style>', start)).replace(/\/\*[\s\S]*?\*\//g, '');
const rules = []; CSS.replace(/([^{}]+)\{[^{}]*\}/g, (m, sel) => { rules.push(sel); return m; });
assert.ok(rules.length > 30);
for (const sel of rules) if (!/^\s*@media/.test(sel)) for (const one of sel.split(',')) assert.ok(one.trim().startsWith('body.v3.b2'), 'unscoped: ' + one.trim());
assert.ok(HTML.includes("var B2=!GUEST&&document.body.classList.contains('v3')&&!/[?&]prev=1/.test(location.search);"), 'James only, with a way back');
const bTotals = new Function(HTML.slice(HTML.indexOf('function bTotals('), HTML.indexOf('function bPaint(')) + ';return bTotals')();
const T = bTotals({ pnl: 50, dayAll: 70, books: { v1a: { pnl: -10 }, v3: { pnl: 5 } }, ssc: { closed: [{ pnl: 2 }], open: [] }, cdr: { open: [{ pl: 3 }] }, others: [{ book: 'cdr' }, { book: 'csk', pl: 4 }, { book: 'orb', entry: 2, bid: 2.1, qty: 1 }] }, 8, 1);
// bots: 70-50 closed, -10+5 v-books, 2 scalper, open 1+3+4+10 = 35
assert.deepStrictEqual([T.mine, Math.round(T.bots), Math.round(T.all), Math.round(T.open)], [58, 35, 93, 26]);
console.log('deck layout B: all passed');
