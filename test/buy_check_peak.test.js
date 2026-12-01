/* James 2026-12-01: (1) the main book records its best bid again, so its trailing stop can arm (broken 2026-11-29..12-01: the line sat inside a comment);
   (2) a buy is blocked when the contract's call/put type does not match the button; (3) James's cards get a latest stock price that nothing but the page reads.
   Functions are cut out of server.js and given fakes. Run: node test/buy_check_peak.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8').replace(/\r\n/g, '\n');
function fn(name) { let i = SRC.indexOf('async function ' + name + '('); if (i < 0) i = SRC.indexOf('function ' + name + '('); assert.ok(i >= 0, 'missing ' + name); let d = 0; for (let k = SRC.indexOf(') {', i) + 2; k < SRC.length; k++) { if (SRC[k] === '{') d++; else if (SRC[k] === '}') { d--; if (d === 0) return SRC.slice(i, k + 1); } } throw new Error('unbalanced ' + name); }
const line = start => { const i = SRC.indexOf(start); assert.ok(i >= 0, 'missing ' + start); return SRC.slice(i, SRC.indexOf('\n', i)); };

async function main() {
  // 1. main book peak and trough, through the real managePos with the real exitReason
  const closed = [], P = { rec: {}, info: { SPY: null }, bars: { SPY: null } }; let bid = 2.0;
  const managePos = new Function('P', 'CFG', 'rh', 'OL', 'nowET', 'closePaper', 'pollSweepReal', 'alpacaSell1', 'saveRec', 'iso',
    fn('exitReason') + '\n' + fn('managePos') + '\nreturn managePos;')(P, { usd: null, premStop: 0.5, tpUp: 10, trailArm: 0.2, trailGap: 0.1, timeBars: 999 },
    async () => ({ results: [{ quote: { bid_price: String(bid), ask_price: String(bid + 0.02), updated_at: new Date().toISOString() } }] }),
    { note: () => {} }, () => ({ min: 700 }), (reason, b) => { closed.push([reason, b]); P.rec.pos = null; }, async () => {}, async () => ({}), () => {}, () => '');
  P.rec.pos = { sym: 'SPY', inst: 'x', dir: 1, trig: 'vwap', entryAsk: 2.0, t0: Date.now(), flatMin: 955, peak: 2.0 };
  await managePos(); bid = 2.6; await managePos();
  assert.strictEqual(P.rec.pos.peak, 2.6, 'best bid is recorded'); assert.strictEqual(P.rec.pos.trough, 2.0, 'worst bid is recorded');
  bid = 2.3; await managePos();
  assert.deepStrictEqual(closed, [['trail', 2.3]], 'trailing stop arms off the recorded peak and sells');

  // 2. contract check
  const occLine = line('function occ(sym)');
  const check = alpaca => new Function('USE_ALPACA', occLine + '\n' + fn('contractMismatch') + '\nreturn contractMismatch;')(alpaca);
  const live = check(true);
  assert.strictEqual(live({ type: 'put', inst: 'SPY261201P00738000' }, 'put'), '');
  assert.strictEqual(live({ type: 'call', inst: 'SPY261201C00738000' }, 'call'), '');
  assert.ok(/pressed put .* was call/.test(live({ type: 'put', inst: 'SPY261201C00738000' }, 'put')), 'a call code under a put label is blocked');
  assert.ok(live({ type: 'put', inst: 'garbage' }, 'put'), 'unreadable code is blocked');
  assert.ok(live({ type: 'call', inst: 'SPY261201C00738000' }, 'put'), 'wrong label is blocked');
  assert.strictEqual(check(false)({ type: 'call', inst: 'uuid' }, 'call'), '');
  const enter = fn('manualEnterB'), at = enter.indexOf('contractMismatch(pk, side)');
  assert.ok(at > 0 && at < enter.indexOf('mergeLot(') && at < enter.indexOf('.open.push('), 'checked before anything is bought');

  // 3. latest stock price: James only, throttled, read by the page payload alone
  const asked = [], Q = {}; let open = true;
  const lpxPoll = new Function('P', 'USE_ALPACA', 'marketOpen', 'MAN', 'ap', fn('lpxPoll') + '\nreturn lpxPoll;')(Q, true, () => open, { syms: ['SPY', 'QQQ'] },
    async (p, q) => { asked.push([p, q]); return { trades: { SPY: { p: 737.7, t: '2026-12-01T16:20:27Z' }, QQQ: { p: 0, t: 'bad' } } }; });
  lpxPoll(); lpxPoll(); await new Promise(r => setTimeout(r, 10)); lpxPoll();
  assert.strictEqual(asked.length, 1, 'one request within 4 s'); assert.deepStrictEqual(asked[0], ['/v2/stocks/trades/latest', { symbols: 'SPY,QQQ', feed: 'iex' }]);
  assert.deepStrictEqual(Object.keys(Q.lpx), ['SPY'], 'bad prices are dropped');
  open = false; Q.lpxAsk = 0; lpxPoll(); assert.strictEqual(asked.length, 1, 'nothing asked when the market is closed');
  assert.ok(/if \(!cfg\.guest\) \{ lpxPoll\(\); out\.lpx = P\.lpx \|\| \{\}; \}/.test(SRC), 'sent to James only');
  assert.strictEqual((SRC.match(/P\.lpx\b/g) || []).length, 3, 'P.lpx appears only in its comment, its one write and deckOut: trading code does not read it');
  console.log('buy_check_peak: all checks passed');
}
main().catch(e => { console.error(e); process.exit(1); });
