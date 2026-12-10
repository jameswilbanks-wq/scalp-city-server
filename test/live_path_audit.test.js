/* bt69 live bid/ask path audit (studies/study_live_path_audit.js, docs/live-path-exit-audit-spec.md FROZEN 2026-12-10; James: "yes build bt69"): offline checks on stub kv rows. No network. */
'use strict';
const assert = require('assert');
const A = require('../studies/study_live_path_audit.js');
const t0 = Date.parse('2026-12-10T15:00:00Z'), iso = s => new Date(t0 + s * 1000).toISOString();
// entry ask 2.00; bid path 2.0 -> 2.6 (+30%) -> 3.0 (+50%) -> 2.6 -> 2.2; real exit 2.1 at 300 s
const paths = { ['QQQ|' + t0]: { book: 'orb5', sym: 'QQQ', t0, pts: [[0, 1.98, 2], [60, 2.6, 2.62], [120, 3.0, 3.02], [180, 2.6, 2.62], [240, 2.2, 2.22], [900, 9, 9.1]] } };
const rec = { orbk: { trades: [
  { sym: 'QQQ', entryT: iso(0), exitT: iso(300), entryAsk: 2, entryBid: 1.98, exitBid: 2.1, exitAsk: 2.12, reason: 'x', qty: 1 },
  { sym: 'SPY', entryT: iso(5), exitT: iso(60), entryAsk: 1, exitBid: 1 },
  { sym: 'SPY', entryT: iso(9), exitT: iso(60), lAsk: 1 }] }, csk: { open: [] } };
const J = A.joinDay('2026-12-10', paths, rec);
assert.strictEqual(J.trades.length, 1); assert.strictEqual(J.trades[0].pts.length, 5, 'points after the exit are dropped');
assert.deepStrictEqual(J.skipped.map(s => s.why), ['no path', 'not a single option with entry ask and exit bid']);
const a = A.audit(J.trades[0]), rep = n => a.rep[A.VARIANTS.findIndex(v => v.name === n)];
assert.strictEqual(a.peakPct, 50); assert.strictEqual(a.worstPct, -1); assert.strictEqual(a.captured, 0.1, '(2.1-2)/(3-2)');
assert.strictEqual(a.live, 10); assert.deepStrictEqual(a.spreadIn, { usd: 0.02, pctMid: 1.01 });
assert.strictEqual(rep('A arm +30% give back 30%'), 60, 'peak 3.0, floor 2.7, first bid below is 2.6');
assert.strictEqual(rep('A arm +100% give back 30%'), 10, 'never armed: the live exit');
assert.strictEqual(rep('B sell all at +50%'), 100); assert.strictEqual(rep('B sell all at +100%'), 10);
assert.strictEqual(rep('D3 stall 10 min'), 10, 'trade ended before 10 minutes');
const S = A.summarize(J.trades, 2);
assert.strictEqual(S.orbk.trades, 1); assert.strictEqual(S.orbk.livePerDay, 5); assert.ok(/descriptive only/.test(S.orbk.verdict));
assert.strictEqual(S.orbk.replay['B sell all at +50%'].changed, 1);
/* AUTO books and GSW feed the same path log since 2026-12-10 (James: "yes"); server.js re-runs bt69 every 28 days */
const fs = require('fs'), path = require('path'), src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
['src/auto_live.js', 'src/book_auto.js', 'src/gamma_switch.js'].forEach(f => assert.ok(src(f).includes("require('./openlog.js').note(r.day, p,"), f + ' logs its open-position quotes'));
assert.ok(/MAX_POS = 120/.test(src('src/openlog.js'))); assert.ok(/kget\('bt69last'\)/.test(src('server.js')) && /< 28\) return/.test(src('server.js')));
console.log('live_path_audit: all checks passed');
