/* ssc2 = the SPY scalper variant with ONE rule changed: entry price cap 150 -> 300 cents (James 2026-12-04, option 1: "add a second variant book next to the current one", the current book kept as the control).
   Proves: the default (ssc) engine still uses 150 and the key 'ssc'; the variant uses 300 and its own key; nothing else differs; the server wires ssc2 with cap 300 and leaves the ssc line unchanged.
   Run: node test/spy_scalp_variant.test.js   (no network, no keys) */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), S = require('../src/spy_scalp_paper.js');
const ROOT = path.join(__dirname, '..'), tests = [], t = (n, f) => tests.push([n, f]);
const DAY = '2026-12-04', T0 = S.etMs(DAY, 600), SYM = 'SPY261204P00732000';
const pending = () => { const s = S.newState(); s.pending = { sym: SYM, t: T0, side: 'P', close: 732.23, rej: {} }; return s; };

t('default cap (150): a 218-cent entry with a 1-cent spread is rejected as price_cap, not filled', () => {
  const s = pending(); S.onQuote(s, T0 + 1500, SYM, 217, 218, 10, 10);
  assert.strictEqual(s.pos, null); assert.strictEqual(s.fills, 0); assert.strictEqual(s.pending.rej.price_cap, 1); assert.ok(!s.pending.rej.spread);
});
t('cap 300: the same quote fills at ask + 1 cent = 219, and nothing else is checked differently', () => {
  const s = pending(); S.onQuote(s, T0 + 1500, SYM, 217, 218, 10, 10, 300);
  assert.strictEqual(s.fills, 1); assert.strictEqual(s.pos.price, 219); assert.strictEqual(s.pending, null);
});
t('cap 300 still rejects a wide spread (> 2 cents), a zero bid, a missing size, and a price over 300', () => {
  let s = pending(); S.onQuote(s, T0 + 1500, SYM, 206, 217, 10, 10, 300); assert.strictEqual(s.fills, 0); assert.strictEqual(s.pending.rej.spread, 1);
  s = pending(); S.onQuote(s, T0 + 1500, SYM, 0, 218, 10, 10, 300); assert.strictEqual(s.fills, 0); assert.strictEqual(s.pending.rej.no_bid, 1);
  s = pending(); S.onQuote(s, T0 + 1500, SYM, 217, 218, 0, 10, 300); assert.strictEqual(s.fills, 0); assert.strictEqual(s.pending.rej.size, 1);
  s = pending(); S.onQuote(s, T0 + 1500, SYM, 329, 330, 10, 10, 300); assert.strictEqual(s.fills, 0); assert.strictEqual(s.pending.rej.price_cap, 1);
});
t('exit rules are identical: target +12 gives the same trade with either cap', () => {
  const a = pending(), b = pending(); S.onQuote(a, T0 + 1500, SYM, 99, 100, 5, 5); S.onQuote(b, T0 + 1500, SYM, 99, 100, 5, 5, 300);
  S.onQuote(a, T0 + 3000, SYM, 113, 114, 5, 5); S.onQuote(b, T0 + 3000, SYM, 113, 114, 5, 5, 300);
  S.onQuote(a, T0 + 4500, SYM, 113, 114, 5, 5); S.onQuote(b, T0 + 4500, SYM, 113, 114, 5, 5, 300);
  assert.strictEqual(a.trades.length, 1); assert.deepStrictEqual(a.trades.map(x => [x.entry_cents, x.exit_cents, x.reason, x.net]), b.trades.map(x => [x.entry_cents, x.exit_cents, x.reason, x.net]));
});
t('create(): default instance writes ssc:DAY with no variant note; the variant writes ssc2:DAY and records its cap', async () => {
  const m = new Map(), mkv = { kget: async k => (m.has(k) ? JSON.parse(m.get(k)) : null), kset: async (k, v) => { m.set(k, JSON.stringify(v)); } }, now = S.etMs(DAY, 585) + 1200, ap = async () => ({ bars: { SPY: [] } });
  const base = S.create({ ap, kget: mkv.kget, kset: mkv.kset, now: () => now, slog: () => {} }), v2 = S.create({ ap, kget: mkv.kget, kset: mkv.kset, now: () => now, slog: () => {}, key: 'ssc2', cap: 300 });
  await base.tick(); await v2.tick();
  assert.ok(m.has('ssc:' + DAY) && m.has('ssc2:' + DAY), [...m.keys()].join());
  const r1 = JSON.parse(m.get('ssc:' + DAY)), r2 = JSON.parse(m.get('ssc2:' + DAY));
  assert.ok(!/EXCEPT/.test(r1.variant.rules), r1.variant.rules); assert.ok(/EXCEPT entry price cap 300 cents \(variant ssc2\)/.test(r2.variant.rules), r2.variant.rules);
});
t('server.js wiring: SSCP unchanged (no key, no cap); SSCP2 has key ssc2, cap 300 and its own kill switch; history still reads only the ssc book', () => {
  const src = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8'), lines = src.split('\n');
  const l1 = lines.find(l => l.startsWith('const SSCP = ')), l2 = lines.find(l => l.startsWith('const SSCP2 = '));
  assert.ok(l1 && !/\bkey:|\bcap:/.test(l1), 'SSCP line changed'); assert.ok(l2 && /key: 'ssc2'/.test(l2) && /cap: 300/.test(l2) && /SPYSCALP2 !== '0'/.test(l2), l2);
  const i = src.indexOf('function sscOut'), j = src.indexOf('\nasync function sscHist'), k = src.indexOf('\n}', j); assert.ok(i > 0 && j > i && k > j);
  assert.ok(!/SSCP2/.test(src.slice(i, k)), 'deck/history code must not read SSCP2'); assert.ok(/kscan\('ssc:'/.test(src.slice(j, k)), "history still scans 'ssc:' only");
});
t('the variant module still has no order path (same forbidden words as the frozen book test)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/spy_scalp_paper.js'), 'utf8'), code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  ['/orders', 'paper-api', 'apTrade', 'POST', 'fetch(', 'require(', 'process.env', 'https://', 'supabase', 'APCA'].forEach(w => assert.ok(!code.includes(w), 'forbidden word: ' + w));
});

(async () => { let fails = 0; for (const [n, f] of tests) { try { await f(); console.log('ok -', n); } catch (e) { fails++; console.log('FAIL -', n, '\n   ', e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n    ') : e); } } console.log(fails ? 'FAILED ' + fails : 'all passed (' + tests.length + ')'); process.exit(fails ? 1 : 0); })();
