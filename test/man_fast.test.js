/* 5-second check of James's manual trades (server.js fastMan, James 2026-11-30). Runs offline: the function is cut out of server.js and given fakes. Run: node test/man_fast.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
function fn(name) { const i = SRC.indexOf('async function ' + name + '('); assert.ok(i >= 0, 'missing ' + name); let d = 0; for (let k = SRC.indexOf('{', SRC.indexOf(')', i)); k < SRC.length; k++) { if (SRC[k] === '{') d++; else if (SRC[k] === '}') { d--; if (d === 0) return SRC.slice(i, k + 1); } } throw new Error('unbalanced'); }
const tests = []; const t = (n, f) => tests.push([n, f]);

function rig(o) {
  o = o || {};
  const calls = [];
  const P = Object.assign({ busy: false, ctl: { running: true }, lastTick: Date.now() - 5000, rec: { day: 'D', mank: { open: [{ sym: 'SPY' }], trades: [] }, sonk: { open: [{ sym: 'QQQ' }], trades: [] } } }, o.P || {});
  const MF = { n: 0, last: null, pausedUntil: o.pausedUntil || 0 };
  const manage = async (cfg, lazy) => { calls.push({ key: cfg.key, lazy, busyDuring: P.busy }); if (o.boom) throw new Error('boom'); };
  const f = new Function('P', 'S', 'MF', 'MANCFG', 'TICK_MS', 'marketOpen', 'nowET', 'manageManB', fn('fastMan') + '\nreturn fastMan;')(P, { connected: o.connected !== false }, MF, { key: 'mank' }, 20000, () => o.market !== false, () => ({ day: 'D' }), manage);
  return { f, P, MF, calls };
}

t('an open manual trade is checked, under the tick lock, lazy save, James book only; the lock is released', async () => {
  const r = rig(); await r.f();
  assert.deepStrictEqual(r.calls, [{ key: 'mank', lazy: true, busyDuring: true }]); assert.strictEqual(r.P.busy, false); assert.strictEqual(r.MF.n, 1); assert.ok(r.MF.last);
});
t('does nothing when busy, stopped, disconnected, market closed, no manual trade, or the day record is old', async () => {
  for (const o of [{ P: { busy: true } }, { P: { ctl: { running: false } } }, { connected: false }, { market: false }, { P: { rec: { day: 'D', mank: { open: [] } } } }, { P: { rec: { day: 'OLD', mank: { open: [{}] } } } }, { P: { rec: null } }]) {
    const r = rig(o); await r.f(); assert.strictEqual(r.calls.length, 0, JSON.stringify(o));
  }
});
t('stands down when the next tick is nearly due or no tick has run, and while resting after a rate limit', async () => {
  for (const o of [{ P: { lastTick: Date.now() - 19000 } }, { P: { lastTick: 0 } }, { pausedUntil: Date.now() + 30000 }]) { const r = rig(o); await r.f(); assert.strictEqual(r.calls.length, 0); }
  const r = rig({ P: { lastTick: Date.now() - 15500 } }); await r.f(); assert.strictEqual(r.calls.length, 1, 'the 15 s pass still runs');
});
t('a failure releases the lock', async () => { const r = rig({ boom: true }); await r.f(); assert.strictEqual(r.P.busy, false); assert.strictEqual(r.MF.n, 0); });
t('wiring: 5 s default, MAN_FAST_MS=0 turns it off, one timer, the tick still saves every pass, a 429 rests the loop', async () => {
  assert.ok(SRC.includes("const MAN_FAST_MS = process.env.MAN_FAST_MS === undefined ? 5000 : +process.env.MAN_FAST_MS || 0"));
  assert.ok(SRC.includes('if (MAN_FAST_MS > 0) setInterval(() => { fastMan(); }, Math.max(2000, MAN_FAST_MS));'));
  assert.strictEqual(SRC.split('fastMan(); }').length - 1, 1);
  assert.ok(SRC.includes('if (lazy && mk.trades.length === n0) saveRecSoon(); else saveRec();'));
  assert.ok(SRC.includes('async function manageMan() { return manageManB(MANCFG); }'), 'the tick path passes no lazy flag');
  assert.ok(SRC.includes('MF.pausedUntil = Date.now() + 60000'));
});

(async () => { let ok = 0; for (const [n, f] of tests) { try { await f(); ok++; console.log('ok - ' + n); } catch (e) { console.log('FAIL - ' + n + '\n  ' + (e && e.stack || e)); process.exitCode = 1; } } console.log(ok + '/' + tests.length + ' passed'); })();
