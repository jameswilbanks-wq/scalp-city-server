'use strict';
/* HOLD OVERNIGHT, James's manual book only (rules approved by James 2026-11-30: "yes, rules look correct. approved."; build ordered 2026-12-01: "1. yes build and push").
   Pure functions, no I/O, so a fake clock can test them (test/overnight_hold.test.js). server.js wires them into manageManB, the new-day step of tick() and POST /api/hold.
   Paper only: nothing here sends an order to any broker. Spec: docs/overnight-hold-spec.md. */
const WAIT_MIN = 575; // 9:35 ET: no automatic stop on a trade carried from an earlier day before this (opening quotes can be wide). A manual sell works from 9:30.
const FLAT_DEFAULT = 959; // 15:59 ET, the existing manual flat time (MAN.flat)

/* the switch is only offered for options that expire AFTER today */
const canHold = (p, day) => !!p && typeof p.exp === 'string' && p.exp > day;

/* minute (ET) at which the trade must be sold on `day`; Infinity = no time sale today.
   Not held: unchanged (15:59). Held and expiring later: no time sale. Held on expiry day: one minute before the calendar close (early closes), never held to expiry. */
function flatMin(p, day, closeMin) {
  const f = p.flatMin > 0 ? p.flatMin : FLAT_DEFAULT;
  if (!p.hold) return f;
  if (p.exp > day) return Infinity;
  return Math.min(f, (closeMin > 0 ? closeMin : 960) - 1);
}

/* a quote counts as "from today's session" when it was updated no earlier than one minute before the open */
function quoteFromToday(qMs, nowMs, e) {
  if (!(qMs > 0)) return false;
  return qMs >= nowMs - (e.min - 570 + 1) * 60000;
}

/* What may happen to ONE open trade right now.
   o = { e: {day, min} (ET now), inSession: market is open 9:30 to the close, closeMin: today's calendar close minute or null, qMs: quote updated_at in ms or null, nowMs }
   A trade that is not held behaves exactly as before: { skip:false, wait:false, due: e.min >= flatMin }.
   A held trade: nothing at all outside the session; a trade carried from an earlier day also waits for a quote from today (unless the sale is due); automatic stops wait until 9:35 ET. */
function plan(p, o) {
  const e = o.e;
  if (!p.hold) return { skip: false, wait: false, due: e.min >= flatMin(p, e.day, o.closeMin) };
  if (!o.inSession) return { skip: true, wait: false, due: false, why: 'market closed' };
  const due = e.min >= flatMin(p, e.day, o.closeMin), carried = !!p.heldFrom && p.heldFrom !== e.day;
  if (carried && !due && !quoteFromToday(o.qMs, o.nowMs, e)) return { skip: true, wait: false, due, why: 'no quote from today yet' };
  return { skip: false, wait: carried && e.min < WAIT_MIN, due };
}

const idOf = p => String(p.inst) + '|' + String(p.t0);

/* Carry held, still-open trades from earlier day rows into today's record.
   rec   today's record (already loaded, or new). rec.mank is created if missing.
   rows  earlier day rows [{ key: 'rec:YYYY-MM-DD', value }], any order. Only keys before today are read.
   etDay(ms) -> 'YYYY-MM-DD' (Eastern) of a timestamp.
   Safe to run twice and after a restart: a trade already open or already closed in today's record (same contract and first-buy time) is never added again.
   Returns { carried, expired, marks: [{ key, ids }] }. The caller saves today's record FIRST, then writes carriedTo into each old row for `marks` (so a crash in between can only cause a harmless second look, never a lost trade). */
function carry(rec, rows, day, etDay) {
  const mk = rec.mank = rec.mank || { open: [], trades: [], pnl: 0 };
  mk.open = mk.open || []; mk.trades = mk.trades || [];
  const seen = new Set(mk.open.map(idOf).concat(mk.trades.map(t => String(t.inst) + '|' + Date.parse(t.entryT))));
  const out = { carried: 0, expired: 0, marks: [] };
  const old = (rows || []).filter(r => r && r.key && r.key < 'rec:' + day && r.value && r.value.mank).sort((a, b) => (a.key < b.key ? 1 : -1));
  for (const r of old) {
    const ids = [];
    for (const p of (r.value.mank.open || [])) {
      if (p.hold !== true || p.carriedTo) continue;
      const id = idOf(p); ids.push(id);
      if (seen.has(id)) continue; seen.add(id);
      if (p.exp < day) { // expired while the server was down: it was never sold, and its settlement is unknown, so it is journaled at 0 and flagged (same as the existing "left open overnight" row)
        mk.trades.push({ sym: p.sym, type: p.type, strike: p.strike, exp: p.exp, entryT: new Date(p.t0).toISOString(), entryAsk: p.entryAsk, exitBid: null, pnl: 0, reason: 'unmanaged: expired while the server was not running (paper)', unmanaged: true, inst: p.inst, trig: 'manual', qty: p.qty });
        out.expired++; continue;
      }
      const c = Object.assign({}, p, { live: null, manual: false, sellQty: 0, heldFrom: p.heldFrom || etDay(p.t0) });
      delete c.carriedTo; mk.open.push(c); out.carried++;
    }
    if (ids.length) out.marks.push({ key: r.key, ids });
  }
  return out;
}

module.exports = { WAIT_MIN, canHold, flatMin, quoteFromToday, plan, carry, idOf };
