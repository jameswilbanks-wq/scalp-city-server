/* CDR real order path (James 2026-12-05: "let's just move this from simulated only to live with paper money so we get a real idea of this trade").
   Real 4-leg (mleg) iron-condor limit orders against the Alpaca PAPER account only, 1 lot, shadowing the simulated CDR book. OFF unless CDR_REAL_ON=1. The simulated book makes every entry/exit decision; this module only mirrors it with real orders and records slippage.
   Separate from src/csk_orders.js on purpose (CSK is a live 2-leg call-spread path): only the leg-agnostic pieces (classify, fillPx, entryLadder) are imported. Client order ids start with 'cdr-' so the CSK reconciler (which watches 'csk-') never sees them.
   Pure logic + a small async state machine with an injected `api` ({place, get, cancel, getByCid}), testable with a mock broker. No network, no env reads, no keys in here: server.js supplies the paper-only api. */
'use strict';
const C = require('./csk_orders.js');
const STEP_MS = 15000, EXIT_RETRY_MS = 30000, EXIT_STEP_PX = 0.02, STEPS = 3, MAX_EXIT_REJECTS = 3, QTY_HARD_MAX = 1;
const TERMINAL = ['nofill', 'blocked', 'closed', 'exit_failed'];
const r2 = x => Math.round(x * 100) / 100, cents = x => (Math.round(x * 100) / 100).toFixed(2);
const legsOf = R => [R.instSP, R.instSC, R.instLP, R.instLC];
function cidOf(R, kind, n) { return ['cdr', R.sym, R.day, kind + n].join('-'); }
// entry credit starts at the quoted mid and steps toward the natural credit; never below max(0.03, simulated natural credit - 0.05)
const entryLadder = C.entryLadder;
// close debit starts at the natural debit and steps up $0.02 each step, never above the wing width (a condor cannot be worth more than that)
function exitLadder(nat, width) { const out = []; for (let k = 0; k <= STEPS; k++) out.push(Math.min(r2(width), r2(nat + EXIT_STEP_PX * k))); return out; }
// open: sell the short put and short call, buy the long put and long call, net CREDIT (negative limit price, sign confirmed on paper with CSK); close: the four opposite legs, net DEBIT
function mlegPayload(o) {
  const open = o.kind === 'open', px = open ? (o.creditSign === 1 ? 1 : -1) * o.price : o.price;
  // shorts of the condor are sold to open and bought to close; longs are bought to open and sold to close
  const leg = (sym, isShort) => ({ symbol: sym, ratio_qty: '1', side: (isShort === open) ? 'sell' : 'buy', position_intent: open ? (isShort ? 'sell_to_open' : 'buy_to_open') : (isShort ? 'buy_to_close' : 'sell_to_close') });
  return { order_class: 'mleg', qty: String(o.qty), type: 'limit', limit_price: cents(px), time_in_force: 'day', client_order_id: o.cid, legs: [leg(o.instSP, true), leg(o.instSC, true), leg(o.instLP, false), leg(o.instLC, false)] };
}
const fillPx = C.fillPx, classify = C.classify;
// deterministic pre-order risk checks; null when OK, else the reason
function riskCheck(c) {
  if (!c.on) return 'CDR_REAL_ON is off'; if (c.halted) return 'halted: ' + (c.haltWhy || 'reconciliation');
  if (!(c.qty >= 1) || c.qty > Math.min(c.qtyMax, QTY_HARD_MAX)) return 'quantity ' + c.qty + ' outside 1..' + Math.min(c.qtyMax, QTY_HARD_MAX);
  if (!(c.klp < c.ksp && c.ksp < c.ksc && c.ksc < c.klc)) return 'strikes are not long put < short put < short call < long call';
  if (c.regularDay !== true) return 'not a regular 16:00 close day (early close or unknown): no real order';
  if (c.bp !== null && c.bp !== undefined && c.bp < c.maxLoss * c.qty) return 'buying power $' + c.bp + ' below max loss $' + (c.maxLoss * c.qty);
  if (c.dayLoss <= -Math.abs(c.dayLimit)) return 'daily real loss limit reached ($' + c.dayLoss + ')';
  if (c.overlap) return 'legs overlap a live real position (' + c.overlap + '); Alpaca nets positions per contract';
  return null;
}
function newReal(p, cfg, now) {
  const R = { id: p.sym + '|' + p.exp, sym: p.sym, day: p.exp, exp: p.exp, qty: cfg.qty, width: p.width, ksp: p.ksp, klp: p.klp, ksc: p.ksc, klc: p.klc, instSP: p.instSP, instLP: p.instLP, instSC: p.instSC, instLC: p.instLC, creditNat: p.credit, creditMid: p.creditMid === undefined ? p.credit : p.creditMid, state: 'entering', since: now };
  R.entry = { ladder: entryLadder(R.creditMid, R.creditNat, R.creditNat), attempt: 0, orders: [], cid: null, orderId: null }; R.exit = null; return R;
}
function startExit(R, reason, natDebit, now) { if (R.state !== 'open') return false; R.state = 'exiting'; R.exitReason = reason; R.exit = { ladder: exitLadder(natDebit, R.width), attempt: 0, orders: [], cid: null, orderId: null, rejects: 0 }; R.exitSince = now; return true; }
// broker truth vs our records: unknown open cdr- orders, and positions in the four legs that differ from what we expect
function reconcile(list, openOrders, positions) {
  const problems = [], tracked = new Set(); list.forEach(R => [R.entry, R.exit].forEach(L => { if (L) { (L.orders || []).forEach(x => tracked.add(x.cid)); if (L.cid) tracked.add(L.cid); } }));
  (openOrders || []).forEach(o => { if (String(o.client_order_id || '').startsWith('cdr-') && !tracked.has(o.client_order_id)) problems.push('unknown open order ' + o.client_order_id); });
  const exp = {}, skip = new Set(), universe = new Set();
  list.forEach(R => { legsOf(R).forEach(s => universe.add(s)); if (R.state === 'entering') legsOf(R).forEach(s => skip.add(s));
    if (R.state === 'open' || R.state === 'exiting') { exp[R.instSP] = (exp[R.instSP] || 0) - R.qty; exp[R.instSC] = (exp[R.instSC] || 0) - R.qty; exp[R.instLP] = (exp[R.instLP] || 0) + R.qty; exp[R.instLC] = (exp[R.instLC] || 0) + R.qty; } });
  (positions || []).forEach(x => { if (!universe.has(x.symbol) || skip.has(x.symbol)) return; const q = (String(x.side).toLowerCase() === 'short' ? -1 : 1) * Math.abs(+x.qty); if (q !== (exp[x.symbol] || 0)) problems.push('position ' + x.symbol + ' is ' + q + ', expected ' + (exp[x.symbol] || 0)); });
  universe.forEach(s => { if (skip.has(s)) return; if ((exp[s] || 0) !== 0 && !(positions || []).some(x => x.symbol === s)) problems.push('missing position ' + s + ', expected ' + exp[s]); });
  return problems;
}
// true realized P&L of one condor from the broker's FILL activities: cash from every fill on its four contracts. A condor closed before expiry nets every leg to zero; if any leg has a non-zero net the result cannot be valued from cash alone, so null (unverified).
function pnlFromFills(R, fills) {
  const own = new Set(legsOf(R)); let cash = 0, n = 0; const net = {};
  for (const f of fills || []) { if (!own.has(f.symbol)) continue; const q = +f.qty, px = +f.price, buy = String(f.side).toLowerCase() === 'buy'; cash += (buy ? -1 : 1) * px * q; net[f.symbol] = (net[f.symbol] || 0) + (buy ? q : -q); n++; }
  if (!n) return null; if (Object.values(net).some(v => v !== 0)) return null; return r2(cash * 100);
}
async function place(R, ctx, side) {
  const L = R[side], n = L.attempt, px = L.ladder[Math.min(n, L.ladder.length - 1)], cid = cidOf(R, side === 'entry' ? 'e' : 'x', n);
  L.cid = cid; L.px = px; L.sentAt = ctx.now; L.canceling = false; L.orderId = null;
  const payload = mlegPayload({ kind: side === 'entry' ? 'open' : 'close', instSP: R.instSP, instSC: R.instSC, instLP: R.instLP, instLC: R.instLC, qty: R.qty, price: px, cid, creditSign: ctx.cfg && ctx.cfg.creditSign });
  try { const o = await ctx.api.place(payload); L.orderId = o.id; L.orders.push({ cid, px, id: o.id, at: ctx.now }); return 'placed'; }
  catch (e) {
    if (e && e.status === 422 && ctx.api.getByCid) { try { const o = await ctx.api.getByCid(cid); if (o && o.id) { L.orderId = o.id; L.orders.push({ cid, px, id: o.id, at: ctx.now, adopted: true }); return 'adopted'; } } catch (e2) {} }
    R.error = String(e && e.message || e).slice(0, 160);
    if (side === 'entry') { R.state = 'nofill'; R.why = 'order rejected: ' + R.error; return 'rejected'; }
    L.rejects = (L.rejects || 0) + 1; if (L.rejects >= MAX_EXIT_REJECTS) { R.state = 'exit_failed'; R.why = 'exit order rejected ' + L.rejects + 'x: ' + R.error; return 'exit_failed'; } return 'retry';
  }
}
async function advance(R, ctx) {
  if (TERMINAL.includes(R.state) || R.state === 'open') return;
  const side = R.state === 'entering' ? 'entry' : 'exit', L = R[side];
  if (!L.orderId) { // never placed, or the process died between sending and recording the id: adopt by client id before placing again
    if (L.cid && ctx.api.getByCid) { try { const o = await ctx.api.getByCid(L.cid); if (o && o.id) { L.orderId = o.id; return 'adopted'; } } catch (e) { if (!(e && e.status === 404)) return; } }
    if (side === 'exit' && ctx.afterCutoff) { R.state = 'exit_failed'; R.why = 'past 15:55 ET with the exit unfilled'; return 'exit_failed'; }
    return place(R, ctx, side);
  }
  let o; try { o = await ctx.api.get(L.orderId); } catch (e) { return; } // transient: retry next tick
  const c = classify(o, R.qty);
  if (c === 'filled') {
    const px = fillPx(o, side === 'entry' ? 'open' : 'close'); if (px === null) { R.alert = 'filled but net price unreadable'; return 'fill_price_unknown'; }
    if (side === 'entry') { R.state = 'open'; R.fillPx = px; R.filledAt = ctx.now; R.slip = r2(px - R.creditNat); R.fillS = Math.round((ctx.now - R.since) / 1000); return 'entry_filled'; }
    R.state = 'closed'; R.exitPx = px; R.closedAt = ctx.now; R.realPnl = r2((R.fillPx - px) * 100 * R.qty); return 'exit_filled';
  }
  if (c === 'partial') { R.alert = 'partial fill on ' + side; return 'partial'; }
  if (c === 'dead') {
    if (side === 'entry') { if (L.canceling && L.attempt < L.ladder.length - 1) { L.attempt++; return place(R, ctx, 'entry'); } R.state = 'nofill'; R.why = L.canceling ? 'no fill within ' + (L.ladder.length * STEP_MS / 1000) + 's' : 'order ' + o.status; return 'nofill'; }
    L.attempt++; if (L.attempt >= L.ladder.length) R.unfilledStop = true; if (ctx.afterCutoff) { R.state = 'exit_failed'; R.why = 'past 15:55 ET with the exit unfilled'; return 'exit_failed'; }
    if (!L.canceling) L.rejects = (L.rejects || 0) + 1; if ((L.rejects || 0) >= MAX_EXIT_REJECTS) { R.state = 'exit_failed'; R.why = 'exit order ' + o.status + ' ' + L.rejects + 'x'; return 'exit_failed'; }
    return place(R, ctx, 'exit');
  }
  const wait = side === 'exit' && L.attempt >= L.ladder.length - 1 ? EXIT_RETRY_MS : STEP_MS; // working
  if (!L.canceling && ctx.now - L.sentAt >= wait) { L.canceling = true; try { await ctx.api.cancel(L.orderId); } catch (e) {} return 'cancel_sent'; }
}
module.exports = { legsOf, cidOf, entryLadder, exitLadder, mlegPayload, fillPx, classify, riskCheck, newReal, startExit, reconcile, pnlFromFills, advance, TERMINAL, STEP_MS, QTY_HARD_MAX };
