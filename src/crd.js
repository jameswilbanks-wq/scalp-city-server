/* CRYPTO 1-HOUR DIP BOOK (CRD). James 2026-12-12: "why don't you build the dip buying. i want to see this in action before we throw it away totally ... show me the $ after fees so there is no deception. we will start with a negative baseline. that is fine ... keep the 4 hour book as is but build this 2nd book."
   PAPER ONLY. REAL ORDERS in the Alpaca PAPER account when the server injects d.buy/d.sell, otherwise simulated at the live bid/ask. Deterministic code; this module never touches the network, everything comes in through `d`.
   Rule (crypto/edge_scan.py, dev only, gross +0.04% to +0.12% per trade vs 0.60% round-trip fees, so EXPECTED TO LOSE after fees; docs/crypto-spec.md): long only, BTC/USD on 5-minute bars and ETH/USD on 15-minute bars.
   Enter when the last closed bar's close is 1% or more under the close one hour earlier (within 3 minutes of the bar close). Sell one hour later at market. Disaster stop 2% under the fill (NOT tested in the scan). One position at a time across both coins.
   State lives in kv `crd`. Every trade stores its fees, so the deck shows net $ after fees, the fees, and the gross before fees. */
'use strict';
const K = Object.freeze({ BARS: Object.freeze({ 'BTC/USD': 5, 'ETH/USD': 15 }), LOOK_MS: 3600000, HOLD_MS: 3600000, DROP: 0.01, STOP: 0.02, FEE: 0.0025, SLIP: 0.0002, RISK: 5, START: 2000,
  DAY_LOSS: -20, PAUSE_AFTER: 5, DD_HALT: 0.10, MAX_DAY: 8, ENTRY_WINDOW_MS: 3 * 60000, QUOTE_MS: 120000, MAX_SPREAD: 0.002, STALE_BARS: 4 });
const SYMS = Object.keys(K.BARS);
const barMs = sym => K.BARS[sym] * 60000;
const r2 = v => Math.round(v * 100) / 100, r6 = v => Math.round(v * 1e6) / 1e6;
const day = ms => new Date(ms).toISOString().slice(0, 10);
const fresh = () => ({ v: 1, equity: K.START, peak: K.START, open: [], trades: [], seen: {}, dayKey: '', dayPnl: 0, dayN: 0, losses: 0, pausedDay: null, halted: null, notes: [], rejected: [], st: {}, since: Date.now() });

/* bars: closed bars of this symbol, oldest first [{ t (ms, bar start), o, h, l, c, v }] */
function signal(sym, bars) {
  const n = bars.length, bm = barMs(sym); if (n < 2) return { ok: false, why: 'not enough bars yet (' + n + ')' };
  const b = bars[n - 1]; let ref = null;
  for (let i = n - 1; i >= 0; i--) if (bars[i].t <= b.t - K.LOOK_MS) { ref = bars[i]; break; }
  if (!ref || b.t - ref.t > K.LOOK_MS + 2 * bm) return { ok: false, why: 'not enough history for the 1-hour look-back' };
  const chg = b.c / ref.c - 1;
  if (!(chg <= -K.DROP)) return { ok: false, why: 'no dip (1h change ' + (100 * chg).toFixed(2) + '%, needs -' + 100 * K.DROP + '%)', chg };
  return { ok: true, chg, ref: b.c };
}
/* planned $ loss per unit at the stop including both fees and slip; quantity = the smaller of $RISK / that and what the equity buys outright (no leverage) */
function size(equity, ask, stop) {
  const e = ask * (1 + K.SLIP), unit = e * (1 + K.FEE) - stop * (1 - K.SLIP) * (1 - K.FEE); if (!(unit > 0)) return 0;
  return Math.max(0, Math.floor(Math.min(K.RISK / unit, equity / (e * (1 + K.FEE))) * 1e6) / 1e6);
}
function gate(st, now) {
  if (st.halted) return 'halted: ' + st.halted;
  if (st.open.length) return 'a position is already open';
  if (st.dayKey === day(now) && st.dayPnl <= K.DAY_LOSS) return 'daily loss limit $' + Math.abs(K.DAY_LOSS);
  if (st.dayKey === day(now) && st.dayN >= K.MAX_DAY) return 'daily entry limit';
  if (st.losses >= K.PAUSE_AFTER && st.pausedDay === day(now)) return 'paused after ' + K.PAUSE_AFTER + ' losses in a row (until tomorrow UTC)';
  return null;
}
function rollDay(st, now) {
  const dk = day(now); if (st.dayKey !== dk) { st.dayKey = dk; st.dayPnl = 0; st.dayN = 0; }
  if (st.losses >= K.PAUSE_AFTER && !st.pausedDay) st.pausedDay = dk;
  if (st.pausedDay && st.pausedDay !== dk) { st.losses = 0; st.pausedDay = null; }
}
const note = (st, now, text) => { const l = st.notes[st.notes.length - 1]; if (l && l.text === text) { l.t = now; return; } st.notes.push({ t: now, text }); if (st.notes.length > 30) st.notes.shift(); };

function create(d) { // d: { now, load() -> state|null, save(state), bars(sym), quote(sym) -> {bid, ask, t}|null, blocked?(sym) -> text|null, buy?(sym, qty, cid), sell?(sym, qty, cid), logSignal? }
  let st = null, busy = false;
  const spread = q => (q.ask - q.bid) / ((q.ask + q.bid) / 2);
  const cid = (k, sym, now) => 'crd-' + k + '-' + sym.slice(0, 3).toLowerCase() + '-' + now;
  function record(p, sold, proceeds, fees, pnl, reason, now) {
    st.trades.push({ sym: p.sym, qty: r6(sold), entryT: p.t0, entry: p.entry, exitT: now, exit: r6(proceeds / (sold || 1)), fees: r2(fees), gross: r2(pnl + fees), pnl, reason, stop: p.stop, real: !!p.real }); if (st.trades.length > 300) st.trades.shift();
    st.open = st.open.filter(x => x !== p); st.equity = r2(st.equity + pnl); st.peak = Math.max(st.peak, st.equity); st.dayPnl = r2(st.dayPnl + pnl); st.losses = pnl <= 0 ? st.losses + 1 : 0;
    note(st, now, p.sym + ': closed (' + reason + ') ' + (pnl >= 0 ? '+' : '') + '$' + pnl.toFixed(2) + ' after $' + fees.toFixed(2) + ' fees');
    if (d.logSignal) try { d.logSignal(p.sym, { dir: 1, trig: 'crd' }, null, 'closed', 'crypto dip ' + reason + ' ' + pnl); } catch (e) { /* logging only */ }
    if (1 - st.equity / st.peak >= K.DD_HALT - 1e-12 && !st.halted) { st.halted = 'drawdown ' + (100 * (1 - st.equity / st.peak)).toFixed(1) + '% from the peak reached the ' + (100 * K.DD_HALT) + '% limit; stays stopped until reset'; note(st, now, 'EMERGENCY STOP: ' + st.halted); }
  }
  /* true when closed, false when it stays (a sell that did not fill is retried on the next tick) */
  async function closeOut(p, bid, reason, now) {
    if (p.real && d.sell) {
      const o = await d.sell(p.sym, p.qty, cid('x', p.sym, now));
      if (o && o.noPosition) { const px = bid * (1 - K.SLIP), fees = p.qty * px * K.FEE + (p.buyFee || 0), pnl = r2(p.qty * (px - p.entry) - fees); record(p, p.qty, p.qty * px, fees, pnl, 'reconciled (no position at Alpaca)', now); return true; }
      if (!o || !(o.filled > 0)) { p.exiting = reason; note(st, now, p.sym + ': sell did not go through (' + ((o && o.why) || 'no answer') + '), retrying'); return false; }
      p.sold = (p.sold || 0) + o.filled; p.proceeds = (p.proceeds || 0) + o.filled * o.avg; p.qty = r6(p.qty - o.filled);
      if (p.qty * bid >= 1) { p.exiting = reason; note(st, now, p.sym + ': partly sold, ' + p.qty + ' left, retrying'); return false; }
      const sellFee = p.proceeds * K.FEE, fees = sellFee + (p.buyFee || 0), pnl = r2(p.proceeds - sellFee - p.cost); // cost already holds the coin taken as the buy fee
      record(p, p.sold, p.proceeds, fees, pnl, reason, now); return true;
    }
    const px = bid * (1 - K.SLIP), fees = p.qty * (p.entry + px) * K.FEE, pnl = r2(p.qty * (px - p.entry) - fees); record(p, p.qty, p.qty * px, fees, pnl, reason, now); return true;
  }
  async function tick() {
    if (busy) return; busy = true;
    try {
      const now = d.now(); if (!st) st = (await d.load()) || fresh(); st.v = 1; let dirty = false; rollDay(st, now);
      for (const sym of SYMS) {
        const bars = await d.bars(sym), bm = barMs(sym); if (!bars || bars.length < 2) continue; const last = bars[bars.length - 1];
        if (now - (last.t + bm) > K.STALE_BARS * bm) { st.st[sym] = { t: now, bar: last.t, ok: false, why: 'bars are stale (last closed bar ' + new Date(last.t).toISOString().slice(0, 16) + 'Z)' }; note(st, now, sym + ': data is stale, not trading'); continue; }
        const q = d.quote(sym), qOk = q && q.bid > 0 && q.ask > 0 && now - q.t <= K.QUOTE_MS;
        const pos = st.open.find(p => p.sym === sym);
        if (pos && (qOk || pos.manual || pos.exiting)) {
          const bid = qOk ? q.bid : (pos.live && pos.live.bid) || pos.entry;
          if (qOk) { pos.live = { bid: q.bid, ask: q.ask, t: now }; pos.peak = Math.max(pos.peak || 0, q.bid); }
          const why = pos.manual ? 'manual' : pos.exiting || (qOk && q.bid <= pos.stop ? 'stop' : now - pos.t0 >= K.HOLD_MS ? 'time (1 hour)' : null);
          if (why) { await closeOut(pos, bid, why, now); dirty = true; }
        }
        if (st.seen[sym] !== last.t) { // a new closed bar: look for an entry once
          const s = signal(sym, bars), wasSeen = st.seen[sym]; st.seen[sym] = last.t; dirty = true;
          st.st[sym] = { t: now, bar: last.t, ok: s.ok, why: s.ok ? 'dip: ' + (100 * s.chg).toFixed(2) + '% in 1h' : s.why };
          if (s.ok && wasSeen !== undefined && !st.open.some(p => p.sym === sym)) {
            const g = gate(st, now), late = now - (last.t + bm) > K.ENTRY_WINDOW_MS, blk = d.blocked && d.blocked(sym);
            if (g || blk || late || !qOk || spread(q) > K.MAX_SPREAD) { const why = g || blk || (late ? 'bar closed over 3 minutes ago' : !qOk ? 'no fresh quote' : 'spread over ' + (100 * K.MAX_SPREAD) + '%'); st.rejected.push({ t: now, sym, why, ref: s.ref }); if (st.rejected.length > 100) st.rejected.shift(); note(st, now, sym + ': dip skipped, ' + why); continue; }
            const fill = q.ask * (1 + K.SLIP), stop = fill * (1 - K.STOP), qty = size(st.equity, q.ask, stop); if (!(qty > 0)) { note(st, now, sym + ': size came out zero'); continue; }
            let np;
            if (d.buy) { // real paper order
              const o = await d.buy(sym, qty, cid('b', sym, now));
              if (!o || !(o.filled > 0)) { st.rejected.push({ t: now, sym, why: 'order not filled: ' + ((o && o.why) || 'no answer'), ref: s.ref }); note(st, now, sym + ': buy order did not fill, ' + ((o && o.why) || 'no answer')); continue; }
              const held = o.held > 0 ? o.held : o.filled;
              np = { sym, qty: r6(held), entry: r6(o.avg), stop: r6(o.avg * (1 - K.STOP)), t0: now, barT: last.t, real: true, orderId: o.id, cost: o.filled * o.avg, buyFee: Math.max(0, (o.filled - held) * o.avg), live: { bid: q.bid, ask: q.ask, t: now }, peak: q.bid };
            } else np = { sym, qty, entry: r6(fill), stop: r6(stop), t0: now, barT: last.t, live: { bid: q.bid, ask: q.ask, t: now }, peak: q.bid };
            st.open.push(np); st.dayN++;
            note(st, now, sym + ': bought ' + np.qty + ' @ ' + np.entry + (np.real ? ' (Alpaca paper order)' : ' (simulated)') + ' after a ' + (100 * s.chg).toFixed(2) + '% hourly drop, sells in 1 hour, stop ' + np.stop);
            if (d.logSignal) try { d.logSignal(sym, { dir: 1, trig: 'crd' }, null, 'entered', 'crypto dip long ' + np.qty + ' @ ' + np.entry); } catch (e) { /* logging only */ }
          }
        }
      }
      if (dirty || st.open.length) { st.t = now; await d.save(st); }
    } finally { busy = false; }
  }
  const ready = () => st ? null : { ok: false, error: 'the dip book has not started yet' };
  async function manualClose(sym) { const e = ready(); if (e) return e; const ps = st.open.filter(p => !sym || p.sym === sym); if (!ps.length) return { ok: false, error: 'no open dip position' + (sym ? ' for ' + sym : '') }; ps.forEach(p => { p.manual = true; }); await d.save(st); return { ok: true, queued: ps.length, note: 'closing at the next check (within about 20 seconds)' }; }
  async function halt(why) { const e = ready(); if (e) return e; st.halted = why || 'emergency stop (deck button)'; st.open.forEach(p => { p.manual = true; }); note(st, d.now(), 'EMERGENCY STOP: ' + st.halted); await d.save(st); return { ok: true, halted: st.halted, closing: st.open.length }; }
  async function resume() { const e = ready(); if (e) return e; if (!st.halted) return { ok: true, note: 'was not stopped' }; note(st, d.now(), 'resumed by hand after: ' + st.halted); st.halted = null; st.peak = Math.max(st.equity, st.peak); await d.save(st); return { ok: true }; }
  return { tick, state: () => st, reset: () => { st = null; }, manualClose, halt, resume };
}
module.exports = { K, SYMS, barMs, signal, size, gate, rollDay, fresh, create, day };
