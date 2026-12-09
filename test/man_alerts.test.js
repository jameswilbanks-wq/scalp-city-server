/* Manual-trade alerts (man_alerts.js; James 2026-12-02: "1,2, and 3 can be implimented"). DISPLAY ONLY. Behaviour under test: late-day alert counts trades opened from 14:00 ET and only fires in 14:00-16:00; give-back fires only when a position that peaked $30+ is at or below break-even and no trail is armed; size alert fires for 2+ contracts opened after 10:30 ET; scan never writes; log writes only mk.alertLog, once per key, capped; wiring in server.js and city.html is display-only. No network, no orders. Run: node test/man_alerts.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), MA = require('../src/man_alerts.js');
const tests = [], t = (n, f) => tests.push([n, f]);
const et = ms => { const d = new Date(ms - 5 * 3600000); return { min: d.getUTCHours() * 60 + d.getUTCMinutes() }; }; // December: ET = UTC-5
const at = (h, m) => Date.UTC(2026, 11, 2, h + 5, m, 0); // ET clock time on 2026-12-02 as ms
const op = (o) => Object.assign({ sym: 'SPY', strike: 738, type: 'call', qty: 1, entryAsk: 2.0, peak: 2.0, t0: at(11, 0), live: { bid: 2.0 } }, o || {});
t('late: no trade from 14:00 means no alert; a trade opened 14:05 fires between 14:00 and 16:00 only, with count, wins and P&L', () => {
  assert.deepStrictEqual(MA.alerts({ trades: [{ entryT: new Date(at(13, 50)).toISOString(), pnl: 10 }], open: [] }, 870, et), []);
  const mk = { trades: [{ entryT: new Date(at(14, 5)).toISOString(), pnl: -40 }, { entryT: new Date(at(14, 20)).toISOString(), pnl: 25 }], open: [op({ t0: at(14, 40) })] };
  const a = MA.alerts(mk, 14 * 60 + 45, et); assert.strictEqual(a.length, 1); assert.strictEqual(a[0].id, 'late'); assert.ok(/3 trades opened since 2 pm/.test(a[0].text) && /2 closed, 1 won, -\$15/.test(a[0].text), a[0].text);
  assert.deepStrictEqual(MA.alerts(mk, 13 * 60 + 59, et), []); assert.deepStrictEqual(MA.alerts(mk, 960, et), []);
});
t('giveback: peaked $30+ and now at or below break-even fires; still up, small peak, trail armed or no quote do not', () => {
  const fire = MA.alerts({ trades: [], open: [op({ peak: 2.4, live: { bid: 1.98 } })] }, 700, et); assert.strictEqual(fire.length, 1); assert.strictEqual(fire[0].id, 'giveback'); assert.ok(/was up \$40, now -\$2/.test(fire[0].text), fire[0].text);
  assert.strictEqual(MA.alerts({ open: [op({ peak: 2.4, live: { bid: 2.1 } })] }, 700, et).length, 0, 'still above break-even');
  assert.strictEqual(MA.alerts({ open: [op({ peak: 2.25, live: { bid: 1.9 } })] }, 700, et).length, 0, 'peak only $25');
  assert.strictEqual(MA.alerts({ open: [op({ peak: 3.5, live: { bid: 1.9 }, trailAt: 1 })] }, 700, et).length, 0, 'trail armed');
  assert.strictEqual(MA.alerts({ open: [op({ peak: 2.4, live: null })] }, 700, et).length, 0, 'no quote');
  assert.strictEqual(MA.alerts({ open: [op({ qty: 2, t0: at(10, 0), peak: 2.2, live: { bid: 2.0 } })] }, 700, et).length, 1, 'two contracts: $40 up counts qty');
});
t('size: 2+ contracts opened after 10:30 fires, 1 contract or before 10:30 does not', () => {
  const a = MA.alerts({ open: [op({ qty: 2, t0: at(10, 45) })] }, 700, et); assert.strictEqual(a.length, 1); assert.strictEqual(a[0].id, 'size'); assert.ok(/2 contracts on SPY 738C/.test(a[0].text));
  assert.strictEqual(MA.alerts({ open: [op({ qty: 2, t0: at(10, 15) })] }, 700, et).length, 0); assert.strictEqual(MA.alerts({ open: [op({ qty: 1, t0: at(11, 0) })] }, 700, et).length, 0);
  assert.ok(/SPY 738P/.test(MA.alerts({ open: [op({ qty: 3, type: 'put', t0: at(12, 0) })] }, 700, et)[0].text));
});
t('goal: realized $400+ fires the A+ warning during the session, stronger wording after a trade opened past the goal; below $400, or outside 9:30-16:00, nothing', () => {
  const tr = (en, ex, pnl) => ({ entryT: new Date(at(...en)).toISOString(), exitT: new Date(at(...ex)).toISOString(), pnl });
  const base = [tr([9, 35], [9, 50], 250), tr([10, 0], [10, 30], 160)]; // 410 realized by 10:30
  const a = MA.alerts({ trades: base, open: [] }, 11 * 60, et); assert.strictEqual(a.length, 1); assert.strictEqual(a[0].id, 'goal'); assert.ok(/up \$410 today, past your \$400 goal/.test(a[0].text) && /A\+ setup/.test(a[0].text), a[0].text);
  const b = MA.alerts({ trades: base, open: [op({ t0: at(11, 5) })] }, 11 * 60 + 10, et).filter(x => x.id === 'goal'); assert.ok(/opened 1 trade since reaching it/.test(b[0].text), b[0].text);
  const c = MA.alerts({ trades: base.concat([tr([10, 45], [10, 55], -30)]), open: [] }, 11 * 60, et).filter(x => x.id === 'goal'); assert.ok(/up \$380/.test((c[0] || { text: '' }).text) === false && c.length === 0, 'back under $400 means no alert');
  assert.strictEqual(MA.alerts({ trades: [tr([9, 35], [9, 50], 399)], open: [] }, 11 * 60, et).length, 0, '$399 is below the goal');
  assert.strictEqual(MA.alerts({ trades: base, open: [] }, 16 * 60, et).length, 0, 'after the close'); assert.strictEqual(MA.alerts({ trades: base, open: [] }, 9 * 60, et).length, 0, 'before the open');
  const mk = { trades: base, open: [] }; assert.strictEqual(MA.log(mk, 11 * 60, et, 5), 1); assert.strictEqual(MA.log(mk, 11 * 60 + 1, et, 6), 0);
});
t('scan never writes; log writes only alertLog, once per key, and is capped', () => {
  const mk = { trades: [], open: [op({ qty: 2, t0: at(11, 0), peak: 2.4, live: { bid: 1.9 } })] }, before = JSON.stringify(mk); MA.scan(mk, 700, et); MA.alerts(mk, 700, et); assert.strictEqual(JSON.stringify(mk), before);
  assert.strictEqual(MA.log(mk, 700, et, 123), 2); assert.strictEqual(MA.log(mk, 701, et, 456), 0); assert.deepStrictEqual(Object.keys(mk).sort(), ['alertLog', 'open', 'trades']);
  assert.ok(mk.alertLog.every(x => x.t === 123) && mk.alertLog.map(x => x.id).sort().join() === 'giveback,size');
  const big = { open: [], alertLog: Array.from({ length: 300 }, (_, i) => ({ key: 'k' + i })) }; MA.log(big, 700, et, 1); assert.strictEqual(big.alertLog.length, 200);
  assert.strictEqual(MA.log(null, 700, et, 1), 0); assert.deepStrictEqual(MA.alerts(null, 700, et), []);
});
t('longhold (James 2026-12-09, over two hours): fires at 120 minutes open with the time and P&L, flags only that position, not before 2h, not for held-overnight or carried positions, not after the close', () => {
  const f = (o, nowMin) => MA.alerts({ open: [op(o)] }, nowMin, et).filter(x => x.id === 'longhold');
  assert.strictEqual(f({ t0: at(9, 54) }, 11 * 60 + 53).length, 0, '1h59m');
  const a = f({ t0: at(9, 54), qty: 3, entryAsk: 2.0, live: { bid: 1.5 } }, 12 * 60 + 7); assert.strictEqual(a.length, 1); assert.ok(/SPY 738C has been open 2h 13m and is -\$150\./.test(a[0].text) && /9 for -\$1,315/.test(a[0].text), a[0].text);
  assert.strictEqual(f({ t0: at(10, 0) }, 12 * 60).length, 1, 'exactly 2h');
  assert.ok(!/ and is /.test(f({ t0: at(9, 54), live: null }, 13 * 60)[0].text), 'no quote, no P&L claim');
  assert.strictEqual(f({ t0: at(9, 54), hold: true }, 13 * 60).length, 0, 'overnight hold on purpose'); assert.strictEqual(f({ t0: at(9, 54), carriedTo: '2026-12-02' }, 13 * 60).length, 0);
  assert.strictEqual(f({ t0: at(15, 0) }, 10 * 60).length, 0, 'opened an earlier day: negative minutes'); assert.strictEqual(f({ t0: at(9, 54) }, 960).length, 0, 'after the close');
  const mk = { open: [op({ t0: at(9, 54) }), op({ t0: at(11, 30), sym: 'QQQ' })] }; assert.strictEqual(MA.alerts(mk, 12 * 60 + 5, et).filter(x => x.id === 'longhold').length, 1, 'only the old position');
  assert.ok(MA.log(mk, 12 * 60 + 5, et, 5) >= 1 && mk.alertLog.some(x => x.id === 'longhold'), 'logged once for the later check'); const n = mk.alertLog.length; MA.log(mk, 12 * 60 + 6, et, 6); assert.strictEqual(mk.alertLog.length, n);
  const D = fs.readFileSync(path.join(__dirname, '..', 'public', 'deck.html'), 'utf8'); assert.ok(/x\.id==='longhold'/.test(D) && /holdflash/.test(D) && /prefers-reduced-motion/.test(D) && /body\.v3 \.t3al \.hold/.test(D), 'deck flashes the line, scoped to body.v3, honours reduced motion');
});
t('wiring: server.js only calls it inside try/catch, never for guest books, and puts the result under od.al; city.html only paints text', () => {
  const S = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), H = fs.readFileSync(path.join(__dirname, '..', 'public', 'city.html'), 'utf8');
  assert.strictEqual((S.match(/man_alerts\.js/g) || []).length, 1); assert.ok(/if \(!cfg\.guest\) \{ try \{ MA\.log\(mk, e\.min, Engine\.et, now0\); \} catch/.test(S)); assert.ok(/al: manAlertsSafe\(r\.mank\)/.test(S));
  assert.strictEqual((S.match(/\bMA\./g) || []).length, 2, 'only log and alerts are used');
  const code = fs.readFileSync(path.join(__dirname, '..', 'src/man_alerts.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''); assert.ok(!/rh\(|apTrade|\/v2\/orders|place_|fetch\(|https?:\/\/|process\.env|saveRec|closePaper|\.sellQty|\.manual\s*=/.test(code), 'no order, network or save of its own');
  const i = H.indexOf('odAlertPaint:function'), fnText = H.slice(i, H.indexOf('},\r\n', i)); assert.ok(/textContent/.test(fnText) && !/innerHTML/.test(fnText));
});
(async () => { let ok = 0; for (const [n, f] of tests) { try { await f(); ok++; console.log('ok - ' + n); } catch (e) { console.log('FAIL - ' + n + '\n  ' + ((e && e.stack) || e)); process.exitCode = 1; } } console.log(ok + '/' + tests.length + ' passed'); })();
