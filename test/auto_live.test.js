/* AUTO book, live version 2 (James 2026-11-28). Offline: the engine (auto_live.js) runs with stubbed quotes, prices and option picker; the server wiring and the page are read from server.js and public/deck.html; the real request handler is run with stubs for the access tests. No network, broker or database. */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const A = require('../src/auto_live.js');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8').replace(/\r\n/g, '\n'), HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'deck.html'), 'utf8').replace(/\r\n/g, '\n');
const tests = []; const t = (n, f) => tests.push([n, f]);
function fn(name) { let i = SRC.indexOf('async function ' + name + '('); if (i < 0) i = SRC.indexOf('function ' + name + '('); assert.ok(i >= 0, 'missing ' + name); let d = 0; for (let k = SRC.indexOf('{', i); k < SRC.length; k++) { if (SRC[k] === '{') d++; else if (SRC[k] === '}') { d--; if (d === 0) return SRC.slice(i, k + 1); } } throw new Error('unbalanced ' + name); }
const line = start => { const i = SRC.indexOf(start); assert.ok(i >= 0, 'missing ' + start); return SRC.slice(i, SRC.indexOf('\n', i)); };

/* ---- engine harness: time is "minute of the day" ---- */
const DAY = '2026-11-30', T0 = Date.parse(DAY + 'T05:00:00Z'); // 00:00 New York
const at = (min, sec) => T0 + min * 60000 + (sec || 0) * 1000;
function harness(o) {
  o = o || {};
  const h = { now: at(600), saves: 0, logs: [], picks: [], quote: {}, px: {}, open: true, early: false, close: 960, levels: [], ask: 2, corr: null, onPick: null };
  h.rec = Object.assign({ day: DAY, shut: '' }, o.rec || {});
  h.d = { master: o.master !== false, now: () => h.now, rec: () => h.rec, save: () => { h.saves++; }, logSignal: (...a) => h.logs.push(a), marketOpen: () => h.open, earlyOpen: () => h.early, minOf: ms => Math.floor((ms - T0) / 60000), dayOf: ms => new Date(ms - 5 * 3600000).toISOString().slice(0, 10),
    closeMin: async () => h.close, levels: () => h.levels, latest: async syms => { const out = {}; syms.forEach(s => { if (h.px[s]) out[s] = { p: h.px[s], t: h.now }; }); return out; },
    quotes: async ids => { const by = {}; ids.forEach(i => { if (h.quote[i]) by[i] = h.quote[i]; }); return by; },
    pick: async (sym, dir, px, cap) => { h.picks.push([sym, dir, px, cap]); if (h.onPick) h.onPick(); return { inst: 'id-' + sym, strike: 100, exp: DAY, type: dir > 0 ? 'call' : 'put', ask: h.ask, bid: h.ask - 0.02, qAge: 1000 }; }, corrBlocks: () => h.corr };
  h.engine = A.create(h.d);
  h.setQuote = (sym, bid, ageMs) => { h.quote['id-' + sym] = { bid_price: String(bid), ask_price: String(bid + 0.02), updated_at: new Date(h.now - (ageMs || 0)).toISOString() }; };
  /* one pass of the board for bar `min` (finished one minute later) */
  h.pass = async (min, rows, early) => { h.now = at(min + 1, 10); const out = {}; Object.keys(rows).forEach(s => { const r = rows[s]; out[s] = { asOf: at(min), stale: !!r.stale, px: 100, nBuy: r.nBuy || 0, nSell: r.nSell || 0, grp: { dir: r.dir, n: r.n || 3, ext: r.ext || 'none' } }; }); await h.engine.look(out, h.now, early); };
  return h;
}
const flatRow = { dir: 0 }, up = (n, extra) => Object.assign({ dir: 1, nBuy: n }, extra || {}), down = (n, extra) => Object.assign({ dir: -1, nSell: n }, extra || {});
async function openOne(h, sym, min) { min = min || 600; await h.pass(min, { [sym]: flatRow }); await h.pass(min + 1, { [sym]: up(4) }); return ((h.rec.autok && h.rec.autok.open) || []).find(p => p.sym === sym); }

t('auto buys SPY and QQQ only (James 2026-11-30); the manual list keeps all ten; the session is 9:30 to close, flat one minute before it', () => {
  assert.deepStrictEqual(A.SYMS, ['SPY', 'QQQ']);
  const m = /\bMAN = \{ syms: (\[[^\]]*\])/.exec(SRC);assert.deepStrictEqual(JSON.parse(m[1].replace(/'/g, '"')), ['SPY', 'QQQ', 'AAPL', 'MSFT', 'GOOGL', 'AMZN', 'NVDA', 'META', 'TSLA', 'PLTR']);
  assert.deepStrictEqual(A.hours(960), { first: 585, last: 955, flat: 974 }); /* 2026-12-07: regular day keeps managing to 16:14 */ assert.deepStrictEqual(A.hours(780), { first: 585, last: 775, flat: 779 }); // first entry 9:45 ET (James 2026-12-01, "a yes" and "9:45 ET")
});
t('version 3: no entry before 9:45 ET, entry allowed from 9:45', async () => {
  const early = harness({ rec: { autoOn: true } }); await openOne(early, 'SPY', 582); assert.strictEqual(early.rec.autok.open.length, 0, 'an entry attempted at 9:43-9:44 is skipped');
  const ok = harness({ rec: { autoOn: true } }); await openOne(ok, 'SPY', 584); assert.strictEqual(ok.rec.autok.open.length, 1, 'an entry at 9:45 goes through');
});
t('switch: a day record without the flag is OFF (no entry), only a real true turns it on, AUTO_ON=0 and Stop for the day block it', async () => {
  for (const [rec, master] of [[{}, true], [{ autoOn: 'false' }, true], [{ autoOn: 1 }, true], [{ autoOn: true }, false], [{ autoOn: true, shut: 'stopped by you' }, true]]) {
    const h = harness({ rec, master }); await openOne(h, 'SPY'); assert.strictEqual(h.rec.autok.open.length, 0, JSON.stringify(rec) + master); assert.strictEqual(h.picks.length, 0);
  }
});
t('the first reading of the day never triggers; a NEW direction buys exactly one contract, once', async () => {
  const h = harness({ rec: { autoOn: true } });
  await h.pass(600, { SPY: up(5) }); assert.strictEqual(h.rec.autok.open.length, 0, 'already pointing up at the first look');
  await h.pass(601, { SPY: flatRow }); await h.pass(602, { SPY: up(4) });
  const p = h.rec.autok.open[0]; assert.ok(p); assert.strictEqual(p.qty, 1); assert.strictEqual(p.type, 'call'); assert.strictEqual(p.flatMin, 974); assert.strictEqual(h.picks[0][3], Infinity, 'no premium cap (James 2026-12-10, paper testing)'); assert.strictEqual(h.logs[0][1].trig, 'auto');
  await h.pass(603, { SPY: up(4) }); await h.pass(602, { SPY: up(4) }); assert.strictEqual(h.rec.autok.open.length, 1); assert.strictEqual(h.picks.length, 1);
});
t('a down trigger buys a put; stale, stretched or old rows are ignored', async () => {
  const h = harness({ rec: { autoOn: true } }); await h.pass(600, { QQQ: flatRow }); await h.pass(601, { QQQ: down(4) }); assert.strictEqual(h.rec.autok.open[0].type, 'put');
  const s = harness({ rec: { autoOn: true } }); await s.pass(600, { SPY: flatRow }); await s.pass(601, { SPY: up(4, { stale: true }) }); assert.strictEqual(s.rec.autok.open.length, 0);
  await s.pass(602, { SPY: up(4, { ext: 'up' }) }); assert.strictEqual(s.rec.autok.open.length, 0, 'stretched');
  const o = harness({ rec: { autoOn: true } }); await o.pass(600, { SPY: flatRow }); o.now = at(610); await o.engine.look({ SPY: { asOf: at(601), grp: { dir: 1, n: 3, ext: 'none' }, nBuy: 4, px: 100 } }, o.now); assert.strictEqual(o.rec.autok.open.length, 0, 'older than 150 s');
});
t('preference: the ticker with the most signals pointing the trade way goes first', async () => {
  const h = harness({ rec: { autoOn: true } });
  await h.pass(600, { SPY: flatRow, QQQ: flatRow });
  await h.pass(601, { SPY: up(3), QQQ: down(6, { n: 4 }) });
  assert.deepStrictEqual(h.rec.autok.open.map(p => p.sym), ['QQQ', 'SPY'], 'both, best first');
});
t('same day only (James 2026-11-30): an option that expires later is refused and noted; today\'s is bought', async () => {
  const h = harness({ rec: { autoOn: true } }); const real = h.d.pick; h.d.pick = async (...a) => Object.assign(await real(...a), { exp: '2026-12-01' });
  await openOne(h, 'SPY'); assert.strictEqual(h.picks.length, 1); assert.strictEqual(h.rec.autok.open.length, 0); assert.strictEqual(h.logs.length, 0);
  assert.ok(h.rec.autok.notes.some(n => /SPY call: skipped, no same-day option \(nearest expires 2026-12-01\)/.test(n.text)), JSON.stringify(h.rec.autok.notes));
  const s = harness({ rec: { autoOn: true } }); await openOne(s, 'QQQ'); assert.strictEqual(s.rec.autok.open[0].exp, DAY);
});
t('a signal on any other stock never reaches the option picker', async () => {
  const h = harness({ rec: { autoOn: true } }), rows = x => ['AAPL', 'MSFT', 'GOOGL', 'AMZN', 'NVDA', 'META', 'TSLA', 'PLTR'].reduce((o, s) => { o[s] = x; return o; }, {});
  await h.pass(600, rows(flatRow)); await h.pass(601, rows(up(6))); assert.strictEqual(h.picks.length, 0); assert.strictEqual(h.rec.autok.open.length, 0);
});
t('every ticker on the list can be open at the same time, one each (James 2026-11-30: no limit on open trades)', async () => {
  const h = harness({ rec: { autoOn: true } }), rows = x => A.SYMS.reduce((o, s) => { o[s] = x; return o; }, {});
  await h.pass(600, rows(flatRow)); await h.pass(601, rows(up(4)));
  assert.deepStrictEqual(h.rec.autok.open.map(p => p.sym).sort(), A.SYMS.slice().sort());
  await h.pass(602, rows(flatRow)); await h.pass(603, rows(up(4))); assert.strictEqual(h.rec.autok.open.length, A.SYMS.length, 'a second one in the same ticker is never opened');
  assert.ok(h.rec.autok.notes.some(n => /already open in this symbol/.test(n.text)));
});
t('opposite side on the other ticker is tagged and shadow-logged, never blocked (James 2026-12-02: "yes build A and B")', async () => {
  const h = harness({ rec: { autoOn: true } });
  await h.pass(600, { QQQ: flatRow, SPY: flatRow }); await h.pass(601, { QQQ: down(4), SPY: flatRow });
  assert.deepStrictEqual(h.rec.autok.open.map(p => p.sym), ['QQQ']); assert.strictEqual(h.rec.autok.open[0].opposed, null);
  await h.pass(602, { QQQ: down(4), SPY: up(4) });
  const spy = h.rec.autok.open.find(p => p.sym === 'SPY'); assert.ok(spy, 'still enters');
  assert.deepStrictEqual({ sym: spy.opposed.sym, type: spy.opposed.type }, { sym: 'QQQ', type: 'put' });
  assert.strictEqual(h.rec.autok.shadow.length, 1); assert.ok(/would have been blocked: opposite side open in QQQ/.test(h.rec.autok.shadow[0].why));
  const s = harness({ rec: { autoOn: true } }); await s.pass(600, { QQQ: flatRow, SPY: flatRow }); await s.pass(601, { QQQ: up(4), SPY: up(4) });
  assert.strictEqual(s.rec.autok.open.length, 2); assert.ok(s.rec.autok.open.every(p => p.opposed === null)); assert.ok(!s.rec.autok.shadow);
});
t('a ticker with no contract under the cap is skipped and the next one is tried', async () => {
  const h = harness({ rec: { autoOn: true } }); const real = h.d.pick; h.d.pick = async (sym, ...r) => (sym === 'QQQ' ? { why: 'nothing near the money under $400 with a tight spread (cheapest ask $612)' } : real(sym, ...r));
  await h.pass(600, { QQQ: flatRow, SPY: flatRow }); await h.pass(601, { QQQ: up(6), SPY: up(4) });
  assert.deepStrictEqual(h.rec.autok.open.map(p => p.sym), ['SPY']); assert.ok(h.rec.autok.notes.some(n => /QQQ call: skipped, nothing near the money/.test(n.text)));
});
t('no levels, no room, the SPY/QQQ cap or no closing time: no entry, and the reason is noted', async () => {
  for (const [set, re] of [[x => { x.levels = null; }, /levels not loaded/], [x => { x.levels = [99.9, 100.05]; }, /room/], [x => { x.corr = { next: 700 }; }, /combined cap/], [x => { x.close = null; }, /closing time/]]) {
    const h = harness({ rec: { autoOn: true } }); set(h); await openOne(h, 'SPY'); assert.strictEqual(h.rec.autok.open.length, 0, String(re)); assert.ok(h.rec.autok.notes.some(n => re.test(n.text)), String(re) + ' ' + JSON.stringify(h.rec.autok.notes));
  }
});
t('turning the switch off while the option quote loads cancels the entry', async () => {
  const h = harness({ rec: { autoOn: true } }); h.onPick = () => { h.rec.autoOn = false; }; await openOne(h, 'SPY'); assert.strictEqual(h.picks.length, 1); assert.strictEqual(h.rec.autok.open.length, 0);
});
t('+100% sells at once, even with the switch off, ahead of every other automatic exit', async () => {
  const h = harness({ rec: { autoOn: true } }); const p = await openOne(h, 'SPY'); h.rec.autoOn = false;
  h.now += 20000; h.setQuote('SPY', 3.99); h.px.SPY = 100; await h.engine.manage(); assert.strictEqual(h.rec.autok.open.length, 1, 'bid 3.99 on a 2.00 buy is not 100%');
  p.flip = true; h.now += 20000; h.setQuote('SPY', 4.00); h.px.SPY = 50; await h.engine.manage();
  const tr = h.rec.autok.trades[0]; assert.strictEqual(tr.reason, 'auto target 100%'); assert.strictEqual(tr.exitBid, 4); assert.strictEqual(tr.pnl, 200); assert.strictEqual(h.rec.autok.pnl, 200); assert.strictEqual(tr.trig, 'auto');
});
t('a stale option quote does not trigger the 100% sell or any price exit', async () => {
  const h = harness({ rec: { autoOn: true } }); await openOne(h, 'SPY'); h.now += 20000; h.setQuote('SPY', 4.5, 10 * 60000); await h.engine.manage(); assert.strictEqual(h.rec.autok.open.length, 1);
});
t('your Close button sells, with a fresh or a stale quote', async () => {
  for (const age of [0, 10 * 60000]) { const h = harness({ rec: { autoOn: true } }); const p = await openOne(h, 'SPY'); p.manual = true; h.now += 20000; h.setQuote('SPY', 2.1, age); await h.engine.manage(); assert.strictEqual(h.rec.autok.trades[0].reason, 'manual'); assert.strictEqual(h.rec.autok.open.length, 0); }
});
t('exits: option stop, give-back, stock stop on a fresh price, trend flip, no progress, end of day', async () => {
  const run = async setup => { const h = harness({ rec: { autoOn: true } }); await openOne(h, 'SPY'); await setup(h); return h.rec.autok.trades.map(x => x.reason); };
  const step = async (h, bid, u, plus) => { h.now += plus || 20000; h.setQuote('SPY', bid); h.px = u ? { SPY: u } : {}; await h.engine.manage(); };
  assert.deepStrictEqual(await run(h => step(h, 1.40, 100)), ['option stop']);
  assert.deepStrictEqual(await run(async h => { await step(h, 3.2, 100.2); await step(h, 2.6, 100.2); }), ['option give-back']);
  assert.deepStrictEqual(await run(h => step(h, 1.9, 99.6)), ['stock stop']);
  assert.deepStrictEqual(await run(async h => { await h.pass(602, { SPY: up(4) }); await h.pass(603, { SPY: down(4) }); await step(h, 1.9, 100); }), ['trend flip']);
  assert.deepStrictEqual(await run(h => step(h, 1.9, 100, 31 * 60000)), ['no progress']);
  assert.deepStrictEqual(await run(async h => { h.now = at(974, 5); h.setQuote('SPY', 1.9); h.px = { SPY: 100 }; await h.engine.manage(); }), ['time']); // 16:14 since 2026-12-07 (was 15:59)
});
t('version 3 break-even: once the bid has reached +15%, a fall back to the price paid sells; give-back, option stop and the +100% sell keep their place', async () => {
  const run = async setup => { const h = harness({ rec: { autoOn: true } }); const p = await openOne(h, 'SPY'); assert.strictEqual(p.entryAsk, 2); await setup(h); return { reasons: h.rec.autok.trades.map(x => x.reason), open: h.rec.autok.open.length, pnl: h.rec.autok.pnl }; };
  const step = async (h, bid, u) => { h.now += 20000; h.setQuote('SPY', bid); h.px = { SPY: u || 100.2 }; await h.engine.manage(); };
  assert.deepStrictEqual(await run(async h => { await step(h, 2.3); await step(h, 2.0); }), { reasons: ['break-even'], open: 0, pnl: 0 }, 'peak exactly +15%, back to 2.00: sells at 0');
  assert.deepStrictEqual(await run(async h => { await step(h, 2.29); await step(h, 2.0); }), { reasons: [], open: 1, pnl: 0 }, 'peak +14.5%: not armed');
  assert.deepStrictEqual(await run(async h => { await step(h, 2.4); await step(h, 2.01); }), { reasons: [], open: 1, pnl: 0 }, 'armed but still above the price paid: held');
  assert.deepStrictEqual(await run(async h => { await step(h, 2.4); await step(h, 1.4); }), { reasons: ['option stop'], open: 0, pnl: -60 }, 'a gap straight through the stop is the option stop');
  assert.deepStrictEqual(await run(async h => { await step(h, 3.2); await step(h, 2.6); }).then(x => x.reasons), ['option give-back'], 'give-back is checked first');
  assert.deepStrictEqual(await run(async h => { await step(h, 2.4); await step(h, 2.0, 99.6); }).then(x => x.reasons), ['break-even'], 'break-even comes before the stock stop');
  assert.strictEqual(A.L.BE_ARM, 0.15);
});
t('version 3: the 5 s loop and the tick can never close one position twice; the 5 s loop is on the shared busy lock with a rate-limit rest', async () => {
  const h = harness({ rec: { autoOn: true } }); await openOne(h, 'SPY'); h.now += 20000; h.setQuote('SPY', 1.40); h.px = { SPY: 100 };
  await Promise.all([h.engine.manage(), h.engine.manage(), h.engine.manage()]); assert.strictEqual(h.rec.autok.trades.length, 1); assert.strictEqual(h.rec.autok.pnl, -60);
  const fa = SRC.slice(SRC.indexOf('async function fastAuto()'), SRC.indexOf('async function manageSon()'));
  assert.ok(/if \(P\.busy \|\| !P\.ctl\.running \|\| !S\.connected \|\| !ak \|\| !ak\.open\.length \|\| !\(marketOpen\(now\) \|\| autoOffSession\(now\)\)/.test(fa) && fa.includes('P.busy = true') && fa.includes('finally { P.busy = false') && fa.includes('AF.pausedUntil = Date.now() + 60000') && fa.includes('await AUTO.manage()'), 'same guards as fastMan');
  assert.ok(!/AUTO\.look|manageManB|mank/.test(fa), 'only the auto exits run in the 5 s loop');
  assert.ok(/AUTO_FAST_MS > 0\) setInterval\(\(\) => \{ fastAuto\(\); \}, Math\.max\(2000, AUTO_FAST_MS\)\)/.test(SRC));
});
t('hours: entries run to 5 minutes before the close, early close included', async () => {
  for (const [close, bar, n] of [[960, 953, 1], [960, 955, 0], [780, 773, 1], [780, 775, 0]]) { const h = harness({ rec: { autoOn: true } }); h.close = close; await openOne(h, 'SPY', bar - 1); assert.strictEqual(h.rec.autok.open.length, n, close + ' ' + bar); }
});
t('no daily limit: many earlier trades and losses in the journal do not stop a new entry (James 2026-11-30)', async () => {
  const closed = (sym, pnl, min) => ({ sym, pnl, exitT: new Date(at(min)).toISOString() });
  const many = []; for (let i = 0; i < 12; i++) many.push(closed(['QQQ', 'AAPL', 'META'][i % 3], -5, 570 + i));
  const h = harness({ rec: { autoOn: true, autok: { open: [], trades: many, pnl: -60 } } }); await openOne(h, 'SPY'); assert.strictEqual(h.rec.autok.open.length, 1);
});
t('the 15 minute wait after an exit still holds after a restart, and ends at 15 minutes', async () => {
  const trades = [{ sym: 'SPY', pnl: 5, exitT: new Date(at(595)).toISOString() }];
  const h = harness({ rec: { autoOn: true, autok: { open: [], trades, pnl: 0 } } }); await openOne(h, 'SPY'); assert.strictEqual(h.rec.autok.open.length, 0);
  assert.ok(h.rec.autok.notes.some(n => /SPY call: skipped, waiting 15 minutes/.test(n.text)));
  /* skip log (James 2026-12-02): every skip is counted by reason and logged with SPY's price; the 12-note buffer is unchanged */
  assert.strictEqual(h.rec.autok.skips['waiting 15 minutes after the last exit'], 1);
  assert.strictEqual(h.rec.autok.skipLog.length, 1); assert.strictEqual(h.rec.autok.skipLog[0].sym, 'SPY'); assert.strictEqual(h.rec.autok.skipLog[0].side, 'call'); assert.ok(h.rec.autok.skipLog[0].px > 0, 'price logged');
  assert.strictEqual(A.blocked({ open: {}, lastExit: { SPY: 595 } }, 'SPY', 609), 'waiting 15 minutes after the last exit'); assert.strictEqual(A.blocked({ open: {}, lastExit: { SPY: 595 } }, 'SPY', 610), null);
});

/* ---- server wiring ---- */
t('server: the switch is a positive flag set only by POST /api/autoday after the key check; new days start off', () => {
  const auth = SRC.indexOf('if (!authed(u, req))'), i = SRC.indexOf("u.pathname === '/api/autoday'"); assert.ok(auth > 0 && i > auth);
  const rt = line("    if (req.method === 'POST' && u.pathname === '/api/autoday')"); assert.ok(/on !== '1' && on !== '0'/.test(rt) && /P\.rec\.autoOn = on === '1'/.test(rt) && /saveRec\(\)/.test(rt) && /503/.test(rt) && /!AUTO_ON/.test(rt));
  assert.strictEqual(SRC.split('autoOn = ').length - 1, 1, 'nothing else sets it'); assert.ok(!/autoOn/.test(fn('newRec')));
});
t('server: the auto code places no broker order, and the tick, close button, risk cap and heartbeat include it', () => {
  const blk = SRC.slice(SRC.indexOf('/* AUTO BOOK (James 2026-11-28'), SRC.indexOf('async function manageAuto()')) + fs.readFileSync(path.join(__dirname, '..', 'src/auto_live.js'), 'utf8');
  assert.ok(!/apTrade\(|alpacaBuy|alpacaSell|place_|\/v2\/orders/.test(blk), 'no order call');
  assert.ok(/try \{ if \(open\) await AUTO\.look\(P\.sg, P\.sgAt\); await manageAuto\(\);/.test(SRC)); assert.ok(/const MANUAL_BOOKS = \{ auto: \['autok', \(\) => AUTO\.manage\(\)\]/.test(SRC)); assert.ok(/autok: n\('autok'\)/.test(SRC));
  assert.ok(!/AUTO\.|manageAuto|autok/.test(fn('sigTick')), 'the signal board stays display only');
  const sum = new Function('CORR_GROUPS', fn('corrGroupOpenRiskUSD') + '\nreturn corrGroupOpenRiskUSD;')(['SPY', 'QQQ']);
  assert.strictEqual(sum({ autok: { open: [{ sym: 'SPY', entryAsk: 2.5 }, { sym: 'NVDA', entryAsk: 3 }] } }), 250);
});
t('server: live levels fail closed without today\'s higher-timeframe levels and yesterday\'s volume profile', () => {
  const P = { lvxSt: {}, lv: {} }, f = new Function('P', 'AutoLive', fn('autoLevels') + '\nreturn autoLevels;')(P, A);
  assert.strictEqual(f('SPY', DAY), null); P.lvxSt.SPY = { htf: { ref: '2026-11-25', pdh: 1 }, vp: { poc: 1 } }; assert.strictEqual(f('SPY', DAY), null, 'old day');
  P.lvxSt.SPY = { htf: { ref: DAY, pdh: 101, pdl: 99, pdc: 100, pwh: 102, pwl: 98, pmh: 103, pml: 97 }, vp: { poc: 100.1, vah: 100.5, val: 99.5 } };
  assert.strictEqual(f('SPY', DAY).length, 10); P.lv.SPY = { orh: 100.8, orl: 99.2 }; assert.strictEqual(f('SPY', DAY).length, 12);
});
t('access: the son and gf keys cannot reach the auto switch or close an auto trade; James can', async () => {
  const h0 = SRC.indexOf('const server = http.createServer('), HANDLER = SRC.slice(h0, SRC.indexOf('\n});', h0) + 4);
  const keys = new Function('ADMIN_KEY', 'SON_KEY', 'process', [line('const authed'), line('const sonAuthed'), line('const GF_KEY'), line('const gfAuthed')].join('\n') + '\nreturn { authed, sonAuthed, gfAuthed };')('A', 'S', { env: { SON_KEY: 'S', GF_KEY: 'G' } });
  const touched = [], P = { rec: { day: DAY, gfk: { open: [] }, sonk: { open: [] }, autok: { open: [{ sym: 'NVDA', t0: 5 }] } } };
  const stub = name => () => { touched.push(name); return Promise.resolve({ ok: true }); };
  const base = { http: { createServer: f => f }, ADMIN_KEY: 'A', SON_KEY: 'S', GF_KEY: 'G', authed: keys.authed, sonAuthed: keys.sonAuthed, gfAuthed: keys.gfAuthed, send: (res, code, body) => { res.out = { code, body }; return res.out; }, S: { authUrl: '', connected: true, transport: {} }, P, AUTO_ON: true, MAN: {}, HIST: {}, BT: {}, WATCH: null, GUIDES: {},
    SONCFG: { key: 'sonk', book: 'son', who: 'son', shut: 'sonShut', guest: true }, GFCFG: { key: 'gfk', book: 'gf', who: 'gf', shut: 'gfShut', guest: true }, MANCFG: { guest: false }, setImmediate: () => {} };
  const scope = new Proxy(base, { has: (o, k) => typeof k === 'string' && !(k in globalThis) && k !== 'arguments', get: (o, k) => k === Symbol.unscopables ? undefined : (k in o ? o[k] : stub(String(k))) });
  const make = code => new Function('scope', 'with (scope) { ' + code + ' }')(scope), routes = make([fn('guestRoute'), fn('sonRoute'), fn('gfRoute')].join('\n') + '\nreturn { sonRoute, gfRoute };'); base.sonRoute = routes.sonRoute; base.gfRoute = routes.gfRoute;
  const server = make(HANDLER + '\nreturn server;');
  const go = async (method, url, key) => { const res = { out: null, writeHead(c) { this.out = { code: c }; }, end() {} }; touched.length = 0; await server({ method, url: url + (key ? (url.indexOf('?') < 0 ? '?' : '&') + 'key=' + key : ''), headers: {} }, res); return { code: res.out && res.out.code, body: res.out && res.out.body, touched: touched.slice() }; };
  for (const key of ['S', 'G', 'wrong', '']) for (const url of ['/api/autoday?on=1', '/api/closebook?book=auto&sym=NVDA&t0=5']) { const r = await go('POST', url, key); assert.notStrictEqual(r.code, 200, key + ' ' + url); assert.deepStrictEqual(r.touched, [], key + ' ' + url + ' ' + r.touched); }
  assert.strictEqual(P.rec.autoOn, undefined);
  const on = await go('POST', '/api/autoday?on=1', 'A'); assert.strictEqual(on.code, 200); assert.strictEqual(P.rec.autoOn, true);
  const off = await go('POST', '/api/autoday?on=0', 'A'); assert.strictEqual(off.code, 200); assert.strictEqual(P.rec.autoOn, false);
  await go('GET', '/api/autoday?on=1', 'A'); assert.strictEqual(P.rec.autoOn, false, 'GET does not switch it');
  const c = await go('POST', '/api/closebook?book=auto&sym=NVDA&t0=5', 'A'); assert.deepStrictEqual(c.touched, ['manualCloseBook']);
});
t('page data: only James\'s payload carries the auto block', () => {
  const d = fn('deckOut'), i = d.indexOf('out.auto = autoOut(r)'); assert.ok(i > 0); const before = d.slice(0, i); assert.ok(/if \(!cfg\.guest\)/.test(before.slice(before.lastIndexOf('\n'))), 'inside the James-only line');
  assert.strictEqual(SRC.split('autoOut(r)').length - 1, 2, 'defined once, used once');
});
t('page: the switch is hidden until James mode, posts to /api/autoday, auto cards have their own close and are labelled', () => {
  assert.ok(/id="autoOn"[^>]*style="display:none"/.test(HTML)); assert.ok(HTML.includes('if(!GUEST)autoPaint();')); assert.ok(HTML.includes("call('/api/autoday?on='+(on?1:0),'POST')"));
  assert.ok(HTML.includes("p.auto?'/api/closebook?'+Q({book:'auto',sym:p.sym,t0:p.t0}):EP.close(")); assert.ok(HTML.includes('(!GUEST&&S.auto?S.auto.open:[])')); assert.ok(HTML.includes('filter(function(p){return !p.auto});if(!ps.length)'), 'Close all manual leaves auto trades alone');
  const guest = HTML.slice(HTML.indexOf('var EP=SON?{'), HTML.indexOf('var SRV=[')); assert.ok(!/autoday|book:'auto'/.test(guest));
});

t('2026-12-07 extended hours: open auto trades keep every exit to 16:14 on a regular day and are sold then; an early-close day is unchanged', async () => {
  const h = harness({ rec: { autoOn: true } }); const p = await openOne(h, 'SPY', 949); assert.ok(p); assert.strictEqual(p.flatMin, 974);
  h.now = at(960, 30); h.setQuote('SPY', 2.1); await h.engine.manage(); assert.strictEqual(h.rec.autok.open.length, 1, 'still open after 16:00 (the old flat time was 15:59)');
  h.now = at(974, 10); h.setQuote('SPY', 2.1); await h.engine.manage(); assert.strictEqual(h.rec.autok.open.length, 0); assert.strictEqual(h.rec.autok.trades[0].reason, 'time');
  const e = harness({ rec: { autoOn: true }, }); e.close = 780; const q = await openOne(e, 'SPY', 770); assert.strictEqual(q.flatMin, 779);
  const g = harness({ rec: { autoOn: true } }); await openOne(g, 'SPY', 949); g.now = at(962); g.setQuote('SPY', 1.2); g.px = {}; await g.engine.manage(); assert.strictEqual(g.rec.autok.open.length, 0, 'the option stop still works after 16:00');
});
t('2026-12-07 early session: entries 7:30-9:25 only on the early board with the switch on; 9:25-9:45 stays closed; the early board never leaks into the regular one', async () => {
  const on = harness({ rec: { autoOn: true } }); on.early = true; on.open = false;
  await on.pass(500, { SPY: flatRow }, true); await on.pass(501, { SPY: up(4) }, true); const p = on.rec.autok.open[0]; assert.ok(p, 'early entry'); assert.strictEqual(p.early, true); assert.strictEqual(p.flatMin, 974);
  assert.ok(on.rec.autok.lastE && on.rec.autok.lastE.SPY && Object.keys(on.rec.autok.last).length === 0, 'its own last-direction store');
  const off = harness({ rec: {} }); off.early = true; off.open = false; await off.pass(500, { SPY: flatRow }, true); await off.pass(501, { SPY: up(4) }, true); assert.strictEqual((off.rec.autok.open || []).length, 0, 'switch off, no early entry');
  const gap = harness({ rec: { autoOn: true } }); gap.early = false; gap.open = false; await gap.pass(566, { SPY: flatRow }, true); await gap.pass(567, { SPY: up(4) }, true); assert.strictEqual((gap.rec.autok.open || []).length, 0, '9:26-9:29: not open');
  const mid = harness({ rec: { autoOn: true } }); mid.early = true; mid.open = false; await mid.pass(565, { SPY: flatRow }, true); await mid.pass(566, { SPY: up(4) }, true); assert.strictEqual((mid.rec.autok.open || []).length, 0, 'an entry at 9:26 is outside the early window');
  const hand = harness({ rec: { autoOn: true } }); hand.early = true; hand.open = false; await hand.pass(500, { SPY: up(4) }, true); hand.early = false; hand.open = true; await hand.pass(590, { SPY: up(4) }); assert.strictEqual((hand.rec.autok.open || []).length, 0, 'the first regular reading only sets the start, whatever the early board said');
  assert.strictEqual(A.inWindow(450, true, A.hours(960)), true); assert.strictEqual(A.inWindow(565, true, A.hours(960)), true); assert.strictEqual(A.inWindow(566, true, A.hours(960)), false); assert.strictEqual(A.inWindow(584, false, A.hours(960)), false); assert.strictEqual(A.inWindow(585, false, A.hours(960)), true);
});
t('2026-12-07 server wiring: the off-hours hook runs before the early return, early entries need the switch, exits run without it, only the auto book gets the manual close and 5 s loop outside 9:30-16:00', () => {
  const tk = SRC.slice(SRC.indexOf('async function tick()'), SRC.indexOf('P.scan = open ? CFG.syms : EXT_SYMS;')); assert.ok(tk.indexOf('await autoOffHours()') > 0 && tk.indexOf('await autoOffHours()') < tk.indexOf("if (!open && !ext)"), 'hook before the early return'); assert.ok(tk.includes('if (!open) { try { await autoOffHours()'));
  const ao = fn('autoOffHours'); assert.ok(/if \(r\.autok && r\.autok\.open\.length\) await AUTO\.manage\(\);/.test(ao), 'exits do not need AUTO_ON or the switch'); assert.ok(ao.includes('autoEarlyNow(now) && AUTO_ON && r.autoOn === true'), 'entries need the server switch and the page switch'); assert.ok(ao.includes('AUTO.look(P.sgE.rows, P.sgE.at, true)'));
  const wins = line('const autoEarlyNow'), off = line('const autoOffSession'); assert.ok(wins.includes('m >= 450 && m <= 565')); assert.ok(off.includes('(m >= 450 && m < 570) || (m >= 960 && m < 975)'));
  assert.ok(SRC.includes("!(book === 'auto' && autoOffSession(Date.now()))"), 'manual close of an auto trade after 16:00'); assert.ok(!/P\.sg\b[^E]*autoEarly/.test(fn('autoEarlySignals')), 'the early board does not touch P.sg');
  assert.ok(fn('autoEarlySignals').includes('pBars(sym, true)'), 'extended-hours bars'); assert.ok(line('const AUTO = AutoLive.create').includes('earlyOpen: () => autoEarlyNow(Date.now())'));
});

(async () => { let ok = 0; for (const [n, f] of tests) { try { await f(); ok++; console.log('ok - ' + n); } catch (e) { console.log('FAIL - ' + n + '\n  ' + ((e && e.stack) || e)); process.exitCode = 1; } } console.log(ok + '/' + tests.length + ' passed'); })();
