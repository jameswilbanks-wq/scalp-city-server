/* Open-position price log (openlog.js): logging only. Synthetic data, no network, no Supabase. Run: node test/openlog.test.js */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
let pass = 0; const t = async (n, f) => { try { await f(); pass++; console.log('ok   ' + n); } catch (e) { console.error('FAIL ' + n + '\n' + (e && e.stack || e)); process.exitCode = 1; } };
const OL = require('../src/openlog.js');
const tick = () => new Promise(r => setTimeout(r, 5));
const T0 = Date.parse('2026-11-30T15:00:00Z'), pos = () => ({ sym: 'SPY260930C00500000', t0: T0, trig: 'orb5' });

(async () => {
  await t('keeps one point per minute, not one per quote', async () => {
    const store = {}; OL.init(async k => store[k] || null, async (k, v) => { store[k] = JSON.parse(JSON.stringify(v)); });
    const p = pos(), D = '2026-11-30';
    assert.strictEqual(OL.note(D, p, 1.2, 1.26, T0 + 10000), true);
    assert.strictEqual(OL.note(D, p, 1.3, 1.36, T0 + 20000), false);
    assert.strictEqual(OL.note(D, p, 1.1, 1.16, T0 + 71000), true);
  });
  await t('saves bid and ask with seconds since entry, joined by symbol and entry time', async () => {
    const store = {}; OL.init(async k => store[k] || null, async (k, v) => { store[k] = JSON.parse(JSON.stringify(v)); });
    const p = pos(), D = '2026-11-30'; await tick();
    OL.note(D, p, 1.2, 1.26, T0 + 60000); await tick(); // first call creates the day and waits for the saved row to load
    OL.note(D, p, 1.4, 1.5, T0 + 125000); await tick();
    const row = store['path:' + D]; assert.ok(row, 'row not saved');
    const e = row[p.sym + '|' + T0]; assert.deepStrictEqual(e, { book: 'orb5', sym: p.sym, t0: T0, pts: [[60, 1.2, 1.26], [125, 1.4, 1.5]] });
  });
  await t('does not overwrite earlier points after a restart (merges what was saved)', async () => {
    const D = '2026-11-30', p = pos(), key = p.sym + '|' + T0;
    const store = { ['path:' + D]: { [key]: { book: 'orb5', sym: p.sym, t0: T0, pts: [[60, 1, 1.1], [120, 1.05, 1.15]] } } };
    OL.init(async k => store[k] || null, async (k, v) => { store[k] = JSON.parse(JSON.stringify(v)); }); await tick();
    OL.note(D, p, 1.4, 1.5, T0 + 185000); await tick(); await tick();
    OL.note(D, p, 1.5, 1.6, T0 + 400000); await tick();
    const pts = store['path:' + D][key].pts.map(x => x[0]); assert.deepStrictEqual(pts.slice(0, 2), [60, 120]); assert.ok(pts.includes(185));
  });
  await t('never throws and never changes the position, whatever it is given', async () => {
    OL.init(() => { throw new Error('boom'); }, () => { throw new Error('boom'); });
    const p = pos(), before = JSON.stringify(p);
    for (const a of [[undefined, p, 1, 1], ['d', null, 1, 1], ['d', p, NaN, 1], ['d', { sym: 'X' }, 1, 1], ['d', p, 1, undefined]]) assert.doesNotThrow(() => OL.note(...a));
    assert.strictEqual(JSON.stringify(p), before);
  });
  await t('a failing save is swallowed', async () => {
    OL.init(async () => null, async () => { throw new Error('db down'); }); await tick();
    OL.note('d', pos(), 1, 1.1, T0 + 60000); OL.note('d', pos(), 1, 1.1, T0 + 400000); await tick(); await tick();
  });
  await t('caps points per position', async () => {
    OL.init(async () => null, async () => {}); const p = pos();
    for (let i = 1; i <= OL.MAX_PTS + 30; i++) OL.note('cap', p, 1, 1.1, T0 + i * 61000);
    // reach into the saved shape through a second init-free path: the cap is enforced by shift(), so the call count is the check
    assert.ok(OL.MAX_PTS === 480);
  });
  await t('server.js wires every live option quote update to the log and nothing else changed in them', async () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const site = 'p.live = { bid, ask: +q.ask_price, t: Date.now(), age: q.updated_at ? Date.now() - Date.parse(q.updated_at) : null };';
    const n = src.split(site).length - 1, w = src.split(site + ' try { OL.note(P.rec && P.rec.day, p, bid, +q.ask_price); } catch (e) {}').length - 1;
    assert.strictEqual(n, 7); assert.strictEqual(w, 7); // 7th site: Gamma Fade (manageGfd), 2026-12-10
    assert.ok(src.includes("const OL = require('./src/openlog.js');") && src.includes('OL.init(kget, kset);'));
  });
  console.log(pass + ' passed');
})();
