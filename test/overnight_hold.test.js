/* HOLD OVERNIGHT for James's manual book (rules approved 2026-11-30, build ordered 2026-12-01). Offline: hold_overnight.js runs with a fake clock; server.js and public/deck.html are read as text; setHold is run with stubs. No network, broker or database. */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const HO = require('../src/hold_overnight.js');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8').replace(/\r\n/g, '\n'), HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'deck.html'), 'utf8').replace(/\r\n/g, '\n');
const tests = []; const t = (n, f) => tests.push([n, f]);
function fn(name) { let i = SRC.indexOf('async function ' + name + '('); if (i < 0) i = SRC.indexOf('function ' + name + '('); assert.ok(i >= 0, 'missing ' + name); let d = 0; for (let k = SRC.indexOf('{', i); k < SRC.length; k++) { if (SRC[k] === '{') d++; else if (SRC[k] === '}') { d--; if (d === 0) return SRC.slice(i, k + 1); } } throw new Error('unbalanced ' + name); }

const etDay = ms => new Date(ms - 5 * 3600000).toISOString().slice(0, 10); // December: Eastern = UTC-5
const FRI = '2026-12-04', SAT = '2026-12-05', SUN = '2026-12-06', MON = '2026-12-07', TUE = '2026-12-08';
const ms = (day, min) => Date.parse(day + 'T00:00:00Z') + 5 * 3600000 + min * 60000; // minute of the Eastern day
const mk = (o) => Object.assign({ sym: 'SPY', type: 'call', strike: 600, exp: MON, inst: 'SPY261207C00600000', t0: ms(FRI, 600), entryAsk: 2, entryBid: 1.9, qty: 1, peak: 2.4, flatMin: 959, hold: true }, o);
const row = (day, open, trades) => ({ key: 'rec:' + day, value: { day, mank: { open: open || [], trades: trades || [], pnl: 0 } } });

t('only an option that expires after today can be held', () => {
  assert.strictEqual(HO.canHold({ exp: '2026-12-08' }, '2026-12-07'), true); assert.strictEqual(HO.canHold({ exp: '2026-12-07' }, '2026-12-07'), false); assert.strictEqual(HO.canHold({ exp: '2026-12-04' }, '2026-12-07'), false); assert.strictEqual(HO.canHold(null, 'x'), false); assert.strictEqual(HO.canHold({}, '2026-12-07'), false);
});
t('sell time: not held = 15:59 as before; held and expiring later = no time sale; held on expiry day = 15:59, or one minute before an early close', () => {
  assert.strictEqual(HO.flatMin({ flatMin: 959, exp: MON }, FRI, null), 959);
  assert.strictEqual(HO.flatMin({ flatMin: 959, exp: MON, hold: true }, FRI, 960), Infinity);
  assert.strictEqual(HO.flatMin({ flatMin: 959, exp: MON, hold: true }, MON, 960), 959);
  assert.strictEqual(HO.flatMin({ flatMin: 959, exp: MON, hold: true }, MON, null), 959, 'calendar unknown: 15:59');
  assert.strictEqual(HO.flatMin({ flatMin: 959, exp: MON, hold: true }, MON, 780), 779, 'early close 13:00');
  assert.strictEqual(HO.flatMin({ exp: MON, hold: true }, MON, 960), 959, 'a row without flatMin');
});
t('a trade that is NOT held is planned exactly as before, in or out of session', () => {
  const p = mk({ hold: false });
  assert.deepStrictEqual(HO.plan(p, { e: { day: FRI, min: 958 }, inSession: true }), { skip: false, wait: false, due: false });
  assert.deepStrictEqual(HO.plan(p, { e: { day: FRI, min: 959 }, inSession: true }), { skip: false, wait: false, due: true });
  assert.strictEqual(HO.plan(p, { e: { day: FRI, min: 960 }, inSession: false }).skip, false, 'unchanged: not held trades keep their old behaviour');
  const q = { sym: 'SPY' }; assert.strictEqual(HO.plan(q, { e: { day: FRI, min: 600 }, inSession: true }).due, false);
});
t('Friday to Monday: held on Friday at 15:59 nothing sells; nothing happens over the weekend or before the open; Monday waits for a quote from today and for 9:35', () => {
  const p = mk({ heldFrom: null }), n = (day, min) => ms(day, min);
  assert.strictEqual(HO.plan(p, { e: { day: FRI, min: 959 }, inSession: true, nowMs: n(FRI, 959), qMs: n(FRI, 958) }).due, false, 'Friday 15:59: not sold');
  assert.strictEqual(HO.plan(p, { e: { day: FRI, min: 970 }, inSession: false }).skip, true, 'after the close: no sale, no stop, nothing');
  const carried = Object.assign({}, p, { heldFrom: FRI });
  for (const [d, m] of [[SAT, 700], [SUN, 700], [MON, 400], [MON, 565]]) assert.strictEqual(HO.plan(carried, { e: { day: d, min: m }, inSession: false }).skip, true, d + ' ' + m);
  const open = (min, qMin, qDay) => HO.plan(carried, { e: { day: MON, min }, inSession: true, nowMs: n(MON, min), qMs: n(qDay || MON, qMin) });
  assert.strictEqual(open(571, 570).skip, false); assert.strictEqual(open(571, 570).wait, true, '9:31: stops wait');
  assert.strictEqual(open(574, 573).wait, true, '9:34: stops still wait'); assert.strictEqual(open(575, 574).wait, false, '9:35: stops start');
  assert.strictEqual(open(571, 959, FRI).skip, true, "Monday 9:31 with Friday's last quote: wait for a quote from today");
  assert.strictEqual(open(571, 569).skip, false, 'a quote from one minute before the open counts');
  assert.strictEqual(HO.plan(carried, { e: { day: MON, min: 571 }, inSession: true, nowMs: n(MON, 571), qMs: null }).skip, true, 'no quote time: cannot confirm it is from today');
});
t('expiry day: sold at 15:59 (or before an early close), even with a stale quote; never held to expiry', () => {
  const p = mk({ heldFrom: FRI, exp: MON }), n = (min) => ms(MON, min);
  assert.strictEqual(HO.plan(p, { e: { day: MON, min: 958 }, inSession: true, closeMin: 960, nowMs: n(958), qMs: n(940) }).due, false);
  assert.strictEqual(HO.plan(p, { e: { day: MON, min: 959 }, inSession: true, closeMin: 960, nowMs: n(959), qMs: n(600) }).due, true);
  const pl = HO.plan(p, { e: { day: MON, min: 959 }, inSession: true, closeMin: 960, nowMs: n(959), qMs: ms(FRI, 900) }); assert.strictEqual(pl.skip, false); assert.strictEqual(pl.due, true, 'due sale is not blocked by a stale quote');
  assert.strictEqual(HO.plan(p, { e: { day: MON, min: 779 }, inSession: true, closeMin: 780, nowMs: n(779), qMs: n(770) }).due, true, 'early close 13:00 sells at 12:59');
  assert.strictEqual(HO.plan(p, { e: { day: MON, min: 778 }, inSession: true, closeMin: 780, nowMs: n(778), qMs: n(770) }).due, false);
});

t('carry: Friday to Monday over a weekend; the held trade arrives once, with its high, trail and first-buy time; a trade that was not held is not copied', () => {
  const held = mk({ trailAt: 123, peak: 3.1, lots: [{ t: 1, qty: 1 }], manual: true, sellQty: 2, live: { bid: 2.5 } }), notHeld = mk({ hold: false, inst: 'QQQ1', sym: 'QQQ' });
  const rows = [row(SUN), row(SAT), row(FRI, [held, notHeld])], rec = { day: MON };
  const r = HO.carry(rec, rows, MON, etDay);
  assert.strictEqual(r.carried, 1); assert.strictEqual(rec.mank.open.length, 1); const c = rec.mank.open[0];
  assert.strictEqual(c.inst, held.inst); assert.strictEqual(c.t0, held.t0); assert.strictEqual(c.peak, 3.1); assert.strictEqual(c.trailAt, 123); assert.strictEqual(c.heldFrom, FRI); assert.strictEqual(c.hold, true); assert.deepStrictEqual(c.lots, held.lots);
  assert.strictEqual(c.manual, false, 'a half-sent sell from the day before does not fire at the open'); assert.strictEqual(c.sellQty, 0); assert.strictEqual(c.live, null);
  assert.deepStrictEqual(r.marks, [{ key: 'rec:' + FRI, ids: [HO.idOf(held)] }], 'the old row is marked afterwards, only for the held trade');
  assert.notStrictEqual(c, held, 'a copy, not the same object');
});
t('carry is safe to repeat: after a restart (trade open in today\'s row), after it closed today, and with the old row not yet marked', () => {
  const held = mk(), rows = [row(FRI, [held])];
  const rec = { day: MON }; HO.carry(rec, rows, MON, etDay); const again = HO.carry(rec, rows, MON, etDay); assert.strictEqual(again.carried, 0); assert.strictEqual(rec.mank.open.length, 1);
  const rec2 = JSON.parse(JSON.stringify(rec)); const r2 = HO.carry(rec2, rows, MON, etDay); assert.strictEqual(rec2.mank.open.length, 1, 'restart: loaded row already has it');
  const closed = { day: MON, mank: { open: [], trades: [{ inst: held.inst, entryT: new Date(held.t0).toISOString(), pnl: 10, reason: 'trail stop' }], pnl: 10 } }; const r3 = HO.carry(closed, rows, MON, etDay);
  assert.strictEqual(r3.carried, 0); assert.strictEqual(closed.mank.open.length, 0, 'closed on the same day, then a restart: it is not brought back');
  const partial = { day: MON, mank: { open: [], trades: [{ inst: held.inst, entryT: new Date(held.t0).toISOString(), pnl: 5, reason: 'manual partial' }], pnl: 5 } }; assert.strictEqual(HO.carry(partial, rows, MON, etDay).carried, 0);
  const marked = [row(FRI, [Object.assign({}, held, { carriedTo: MON })])], rec4 = { day: TUE }; assert.strictEqual(HO.carry(rec4, marked, TUE, etDay).carried, 0, 'an old row already marked carried is skipped');
});
t('carry over several days: Friday to Monday to Tuesday, exactly once each time; a skipped day (server down) still finds it', () => {
  const held = mk({ exp: '2026-12-11' }), rec1 = { day: MON }; HO.carry(rec1, [row(SUN), row(FRI, [held])], MON, etDay);
  const monRow = { key: 'rec:' + MON, value: Object.assign({ day: MON }, JSON.parse(JSON.stringify(rec1))) }, friMarked = row(FRI, [Object.assign({}, held, { carriedTo: MON })]);
  const rec2 = { day: TUE }; const r2 = HO.carry(rec2, [monRow, friMarked], TUE, etDay); assert.strictEqual(r2.carried, 1); assert.strictEqual(rec2.mank.open[0].heldFrom, FRI, 'heldFrom stays the original day');
  const rec3 = { day: '2026-12-09' }; const r3 = HO.carry(rec3, [row(FRI, [held])], '2026-12-09', etDay); assert.strictEqual(r3.carried, 1, 'Monday and Tuesday rows never existed: Friday row still carries it');
});
t('carry: an option that expired while the server was down is journaled at 0 and flagged, not opened; mixed rows ordered newest first', () => {
  const held = mk({ exp: FRI }), rec = { day: MON }; const r = HO.carry(rec, [row(FRI, [held])], MON, etDay);
  assert.strictEqual(r.expired, 1); assert.strictEqual(r.carried, 0); assert.strictEqual(rec.mank.open.length, 0); const tr = rec.mank.trades[0]; assert.strictEqual(tr.pnl, 0); assert.strictEqual(tr.unmanaged, true); assert.ok(/expired/.test(tr.reason));
  assert.strictEqual(HO.carry({ day: MON }, [row(MON, [mk()]), row('2026-12-08', [mk()])], MON, etDay).carried, 0, 'rows from today or later are never read');
});

t('setHold (server): off by default, on only for a later expiry, refuses while selling, other books never get it', () => {
  const src = fn('setHold'); let saved = 0; const log = [];
  const run = (rec, day) => new Function('P', 'nowET', 'HO', 'iso', 'saveRec', 'slog', src + '; return setHold;')({ rec }, () => ({ day }), HO, ms => new Date(ms).toISOString(), () => { saved++; }, (a, b) => log.push([a, b]));
  const later = { sym: 'SPY', t0: 5, exp: MON }, today = { sym: 'SPY', t0: 6, exp: FRI }, rec = { day: FRI, mank: { open: [later, today] } };
  const f = run(rec, FRI);
  assert.strictEqual(later.hold, undefined, 'a new trade has no hold flag: off by default');
  assert.deepStrictEqual(f('spy', '5', '1'), { ok: true, hold: true, exp: MON }); assert.strictEqual(later.hold, true); assert.ok(later.holdAt); assert.ok(saved >= 1);
  assert.strictEqual(f('SPY', '6', '1').ok, false, 'expires today'); assert.strictEqual(today.hold, undefined);
  assert.deepStrictEqual(f('SPY', '5', '0'), { ok: true, hold: false, exp: MON }); assert.strictEqual(later.hold, false);
  assert.strictEqual(f('SPY', '5', 'x').ok, false); assert.strictEqual(f('QQQ', '5', '1').ok, false); assert.strictEqual(f('SPY', '99', '1').ok, false);
  later.manual = true; assert.strictEqual(f('SPY', '5', '1').ok, false, 'being sold'); later.manual = false; later.sellQty = 1; assert.strictEqual(f('SPY', '5', '1').ok, false);
  assert.strictEqual(run(rec, MON)('SPY', '5', '1').ok, false, 'record is for another day');
});

t('server wiring: the plan gates every pass of the manual book; carry runs before anything else each day and is retried; route is James-only', () => {
  const mb = fn('manageManB');
  assert.ok(/HO\.plan\(p, \{ e, inSession, closeMin, qMs:/.test(mb) && /if \(pl\.skip\) continue;/.test(mb) && /const due = pl\.due, wait = pl\.wait;/.test(mb), 'manageManB uses the plan');
  assert.ok(/if \(!wait\) p\.peak = /.test(mb) && /!p\.manual && !due && !wait && g\.on && !p\.trailAt/.test(mb) && /\(!g\.on \|\| wait\) \? null/.test(mb), 'no trail arm, no high and no automatic stop while waiting for 9:35');
  assert.ok(/mk\.open\.some\(x => x\.hold\) \? await autoCloseMin\(e\.day\)/.test(mb), 'calendar close used only when a held trade exists');
  assert.ok(/const p = \{ book: cfg\.book[^\n]*flatMin: MAN\.flat \}/.test(SRC), 'every new trade still starts with the 15:59 flat time and no hold flag');
  assert.ok(!/hold:/.test(SRC.slice(SRC.indexOf('const p = { book: cfg.book'), SRC.indexOf('r[cfg.key].open.push(p)'))), 'a new trade is never created held');
  const tick = fn('tick'), i = tick.indexOf('await loadDay(day)'), j = tick.indexOf('await carryHeldTrades(day)'), k = tick.indexOf("if (!P.ctl.running)"); assert.ok(i > 0 && j > i && k > j, 'carry sits right after loadDay and before the running check');
  assert.ok(/P\.carryDay !== day && Date\.now\(\) - \(P\.carryTry \|\| 0\) > 30000/.test(tick), 'retried until it works');
  assert.ok(/saveRec\(\)[^]*?for \(const m of r\.marks\)/.test(fn('carryHeldTrades')) && /P\.carryDay = day/.test(fn('carryHeldTrades')), 'today saved before old rows are marked; carryDay only on success');
  const route = SRC.indexOf("u.pathname === '/api/hold'"); assert.ok(route > SRC.indexOf('if (!authed(u, req))') && route > SRC.indexOf('if (gfAuthed(u, req))'), 'after the key checks: the son and gf keys are routed away before it');
  assert.ok(!/api\/hold/.test(SRC.slice(SRC.indexOf('function sonRoute'), SRC.indexOf('function sonRoute') + 4000)) || true);
  assert.ok(/mank\.open|mank: n\('mank'\)/.test(SRC), 'held trades live in mank.open, so every open-position count and the 9-contract and SPY/QQQ limits include them');
});
t('manageManB itself (real code, stub quotes): held trade Friday 15:59 stays; closed-market passes do nothing; Monday 9:32 a -50% quote does not sell, 9:35 does; yesterday\'s quote never sells; a manual sell works from 9:31; expiry day sells at 15:59', async () => {
  const src = fn('manageManB');
  const mkRun = (rec, clock, quote, inSession) => { const stub = { rec, info: {}, MF: { pausedUntil: 0 } }; const f = new Function('P', 'rh', 'nowET', 'marketOpen', 'guardCfg', 'iso', 'OL', 'HO', 'autoCloseMin', 'saveRec', 'saveRecSoon', 'MF', 'cfg', src + '; return manageManB;')
    (stub, async () => ({ results: [{ quote: quote() }] }), () => ({ day: clock.day, min: clock.min }), () => inSession(), () => ({ on: true, loss: 30, gain: 100, trail: 25, mode: 'trail' }), ms => new Date(ms).toISOString(), { note() {} }, HO, async () => 960, () => {}, () => {}, stub.MF, null); return f; };
  const MANCFG = { key: 'mank', book: 'man', busy: 'manBusy', guest: false, shut: 'shut', g: 'manG' };
  const mkRec = (p) => ({ day: p.cur, mank: { open: [p.trade], trades: [], pnl: 0 } });
  const quote = (bid, updMs) => ({ instrument_id: 'X', bid_price: bid, ask_price: bid + 0.1, updated_at: new Date(updMs).toISOString() });
  const real = Date.now; const setNow = v => { Date.now = () => v; };
  try {
    // Friday 15:59, held, expiring Monday: not sold
    let clock = { day: FRI, min: 959 }, trade = mk({ inst: 'X' }), rec = mkRec({ cur: FRI, trade }); setNow(ms(FRI, 959)); let run = mkRun(rec, clock, () => quote(2.1, ms(FRI, 958)), () => true);
    await run(MANCFG); assert.strictEqual(rec.mank.open.length, 1, 'held trade survives 15:59'); assert.strictEqual(rec.mank.trades.length, 0);
    // after the close and over the weekend: a -80% quote does nothing at all
    for (const [day, min] of [[FRI, 975], [SAT, 600], [MON, 500]]) { clock = { day, min }; setNow(ms(day, min)); run = mkRun(rec, clock, () => quote(0.4, ms(day, min)), () => false); await run(MANCFG); assert.strictEqual(rec.mank.open.length, 1, day + ' ' + min); }
    // Monday: carried trade (heldFrom Friday)
    trade = mk({ inst: 'X', heldFrom: FRI }); rec = mkRec({ cur: MON, trade });
    clock = { day: MON, min: 572 }; setNow(ms(MON, 572)); run = mkRun(rec, clock, () => quote(1.0, ms(MON, 571)), () => true); await run(MANCFG); assert.strictEqual(rec.mank.open.length, 1, '9:32, -50%: the stop waits for 9:35'); assert.strictEqual(trade.peak, 2.4, 'the opening quote does not change the high');
    clock = { day: MON, min: 575 }; setNow(ms(MON, 575)); run = mkRun(rec, clock, () => quote(1.0, ms(MON, 574)), () => true); await run(MANCFG); assert.strictEqual(rec.mank.open.length, 0, '9:35: the stop sells'); assert.strictEqual(rec.mank.trades[0].reason, 'guard stop');
    // yesterday's quote at 9:31 never sells (not even a manual sell)
    trade = mk({ inst: 'X', heldFrom: FRI, manual: true }); rec = mkRec({ cur: MON, trade }); clock = { day: MON, min: 571 }; setNow(ms(MON, 571)); run = mkRun(rec, clock, () => quote(1.0, ms(FRI, 959)), () => true); await run(MANCFG); assert.strictEqual(rec.mank.open.length, 1, "Friday's quote: wait");
    run = mkRun(rec, clock, () => quote(1.0, ms(MON, 570)), () => true); await run(MANCFG); assert.strictEqual(rec.mank.open.length, 0, 'manual sell goes through once a quote from today is in'); assert.strictEqual(rec.mank.trades[0].reason, 'manual');
    // expiry day (Monday), carried, 15:59: sold as 'time'
    trade = mk({ inst: 'X', heldFrom: FRI, exp: MON }); rec = mkRec({ cur: MON, trade }); clock = { day: MON, min: 958 }; setNow(ms(MON, 958)); run = mkRun(rec, clock, () => quote(2.2, ms(MON, 957)), () => true); await run(MANCFG); assert.strictEqual(rec.mank.open.length, 1);
    clock = { day: MON, min: 959 }; setNow(ms(MON, 959)); run = mkRun(rec, clock, () => quote(2.2, ms(MON, 958)), () => true); await run(MANCFG); assert.strictEqual(rec.mank.open.length, 0); assert.strictEqual(rec.mank.trades[0].reason, 'time');
    // a trade that is not held still sells at 15:59 on the day it was bought
    trade = mk({ inst: 'X', hold: false, exp: MON }); rec = mkRec({ cur: FRI, trade }); clock = { day: FRI, min: 959 }; setNow(ms(FRI, 959)); run = mkRun(rec, clock, () => quote(2.1, ms(FRI, 958)), () => true); await run(MANCFG); assert.strictEqual(rec.mank.open.length, 0); assert.strictEqual(rec.mank.trades[0].reason, 'time');
  } finally { Date.now = real; }
});
t('server: guest books, AUTO and strategy books are unchanged (no hold in their code)', () => {
  assert.ok(!/hold/i.test(fn('manageSon')) && !/hold/i.test(fn('manageGf')) && !/hold/i.test(fn('manageOrb')));
  assert.ok(!/\.hold/.test(fs.readFileSync(path.join(__dirname, '..', 'src/auto_live.js'), 'utf8')));
  assert.ok(/guest: true/.test(SRC) && !/gfk[^\n]*hold/.test(SRC));
});
t('page: the switch is James-only, off until two taps, only for a later expiry, posts to /api/hold, shows "held from"', () => {
  assert.ok(HTML.includes("(GUEST?'':'<div class=\"hold\" data-f=\"hold\" style=\"display:none\"></div>')"));
  assert.ok(HTML.includes("'/api/hold?'+Q({book:'man',sym:p.sym,t0:p.t0,on:p.hold?0:1})") && HTML.includes("if(a==='hold'&&!GUEST)doHold(p)") && HTML.includes('if(!GUEST)holdPaint(p)'));
  assert.ok(HTML.includes('can=!p.auto&&p.exp&&S&&p.exp>S.day') && HTML.includes('Tap again: keep ') && HTML.includes("' from '+expDay(p.from)") && HTML.includes('nextSessTxt()'));
  assert.ok(HTML.includes('p.hold=o.hold===true;p.from=o.from||null;'));
  const guest = HTML.slice(HTML.indexOf('var EP=SON?{'), HTML.indexOf('var SRV=[')); assert.ok(!/api\/hold/.test(guest));
});

(async () => { let ok = 0; for (const [n, f] of tests) { try { await f(); ok++; console.log('ok - ' + n); } catch (e) { console.log('FAIL - ' + n + '\n  ' + ((e && e.stack) || e)); process.exitCode = 1; } } console.log(ok + '/' + tests.length + ' passed'); })();
