/* CRYPTO 4-hour breakout book (CRY). James 2026-12-12: "i want to have one cryto running 24/7 ... i will allow you to use your best brains to figure this out and pick the best strategy ... i want this running today."
   PAPER ONLY. REAL ORDERS in the Alpaca PAPER account when the server injects d.buy/d.sell (James 2026-12-12: "real alpaca paper orders"); otherwise simulated at the live bid/ask. Deterministic code. This module never touches the network: everything comes in through `d`.
   Rule = variant G of crypto/backtest2.py (the least-bad of 12 designs tried, NONE profitable after fees in dev; docs/crypto-spec.md): long only, 4-hour bars, close at or above the prior 20 bars' highest high,
   above the 50-bar mean, stop 2 x ATR(14) below, exit when a 4-hour close falls under the lowest low of the previous 6 bars, or after 60 bars. BTC/USD and ETH/USD, one position at a time across both.
   State lives in kv `cry` (positions last days, so it is not in the daily journal). Account guards apply to the whole book. */
'use strict';
const K = Object.freeze({ BAR_MS: 4 * 3600 * 1000, N: 20, F: 50, ATRN: 14, ATRK: 2, MIN_STOP: 0.004, TRAIL: 6, MAX_HOLD: 60, FEE: 0.0025, SLIP: 0.0002, RISK: 5, START: 2000,
  DAY_LOSS: -20, PAUSE_AFTER: 3, DD_HALT: 0.05, MAX_DAY: 6, ENTRY_WINDOW_MS: 20 * 60 * 1000, QUOTE_MS: 120000, MAX_SPREAD: 0.002 });
const SYMS = ['BTC/USD', 'ETH/USD'];
const r2 = v => Math.round(v * 100) / 100, r6 = v => Math.round(v * 1e6) / 1e6;
const day = ms => new Date(ms).toISOString().slice(0, 10);
const fresh = () => ({ v: 1, equity: K.START, peak: K.START, open: [], trades: [], seen: {}, dayKey: '', dayPnl: 0, dayN: 0, losses: 0, pausedDay: null, halted: null, notes: [], rejected: [], st: {}, since: Date.now() });

/* bars: closed 4-hour bars, oldest first [{ t (ms, bar start), o, h, l, c, v }]. Returns { ok, why } and on ok the entry reference numbers. A history that straddles a gap (a bar missing) does not count. */
function signal(bars) {
  const n = bars.length; if (n < K.F + 1) return { ok: false, why: 'not enough bars yet (' + n + ')' };
  const h = bars, b = h[n - 1];
  if (h[n - 1].t - h[n - K.F].t > K.F * K.BAR_MS * 1.5) return { ok: false, why: 'gaps in the recent bars' };
  const hi = Math.max(...h.slice(n - K.N - 1, n - 1).map(x => x.h)), sma = h.slice(n - K.F).reduce((a, x) => a + x.c, 0) / K.F;
  if (!(b.c >= hi)) return { ok: false, why: 'no breakout (close ' + b.c + ' under the ' + K.N + '-bar high ' + hi + ')' };
  if (!(b.c > sma)) return { ok: false, why: 'below the ' + K.F + '-bar mean' };
  const tr = h.slice(n - K.ATRN).map((x, i) => { const pc = h[n - K.ATRN - 1 + i].c; return Math.max(x.h - x.l, Math.abs(x.h - pc), Math.abs(x.l - pc)); }), atr = tr.reduce((a, x) => a + x, 0) / K.ATRN;
  return { ok: true, atr, sd: K.ATRK * atr, hi, sma, ref: b.c };
}
/* planned $ loss per unit including both fees and slip; quantity is the smaller of $RISK / that and what the equity buys outright (no leverage) */
function size(equity, ask, stop) {
  const e = ask * (1 + K.SLIP), unit = e * (1 + K.FEE) - stop * (1 - K.SLIP) * (1 - K.FEE); if (!(unit > 0)) return 0;
  return Math.max(0, Math.floor(Math.min(K.RISK / unit, equity / (e * (1 + K.FEE))) * 1e6) / 1e6);
}
/* a closed bar after entry: trail (4-hour close under the lowest low of the previous TRAIL bars, once TRAIL bars have passed) or the hold limit. bars = closed bars; pos.barT = start of the last closed bar at entry. */
function onBar(pos, bars) {
  const after = bars.filter(x => x.t > pos.barT), n = bars.length; if (!after.length) return null;
  const b = bars[n - 1];
  if (after.length >= K.TRAIL && b.c < Math.min(...bars.slice(n - 1 - K.TRAIL, n - 1).map(x => x.l))) return 'trail';
  if (after.length >= K.MAX_HOLD) return 'time';
  return null;
}
/* account-wide guard: the reason a NEW entry must wait, or null */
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

function create(d) { // d: { now, load() -> state|null, save(state), bars(sym), quote(sym) -> {bid, ask, t}|null, buy?(sym, qty, cid) -> {filled, avg, held, id}|null, sell?(sym, qty, cid) -> {filled, avg, noPosition?, why?}|null, logSignal? }
  // With d.buy / d.sell the book places REAL ORDERS in the Alpaca PAPER account (the server injects them; this module never touches the network) and journals the actual fills. Without them it simulates at the live bid/ask.
  let st = null, busy = false;
  const spread = q => (q.ask - q.bid) / ((q.ask + q.bid) / 2);
  const cid = (k, sym, now) => 'cry-' + k + '-' + sym.slice(0, 3).toLowerCase() + '-' + now;
  function record(p, sold, proceeds, fees, pnl, reason, now) {
    st.trades.push({ sym: p.sym, qty: r6(sold), entryT: p.t0, entry: p.entry, exitT: now, exit: r6(proceeds / (sold || 1)), fees: r2(fees), pnl, reason, stop: p.stop, real: !!p.real }); if (st.trades.length > 300) st.trades.shift();
    st.open = st.open.filter(x => x !== p); st.equity = r2(st.equity + pnl); st.peak = Math.max(st.peak, st.equity); st.dayPnl = r2(st.dayPnl + pnl); st.losses = pnl <= 0 ? st.losses + 1 : 0;
    note(st, now, p.sym + ': closed (' + reason + ') ' + (pnl >= 0 ? '+' : '') + '$' + pnl.toFixed(2));
    if (d.logSignal) try { d.logSignal(p.sym, { dir: 1, trig: 'cry' }, null, 'closed', 'crypto ' + reason + ' ' + pnl); } catch (e) { /* logging only */ }
    if (1 - st.equity / st.peak >= K.DD_HALT - 1e-12 && !st.halted) { st.halted = 'drawdown ' + (100 * (1 - st.equity / st.peak)).toFixed(1) + '% from the peak reached the ' + (100 * K.DD_HALT) + '% limit; stays stopped until reset'; note(st, now, 'EMERGENCY STOP: ' + st.halted); }
  }
  /* true when the position is closed, false when it stays (a sell that did not fill is retried on the next tick) */
  async function closeOut(p, bid, reason, now) {
    if (p.real && d.sell) {
      const o = await d.sell(p.sym, p.qty, cid('x', p.sym, now));
      if (o && o.noPosition) { // Alpaca holds nothing for it (closed somewhere else): book it at the bid and say so
        const px = bid * (1 - K.SLIP), fees = p.qty * px * K.FEE + (p.buyFee || 0), pnl = r2(p.qty * (px - p.entry) - fees); record(p, p.qty, p.qty * px, fees, pnl, 'reconciled (no position at Alpaca)', now); return true;
      }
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
        const bars = await d.bars(sym); if (!bars || bars.length < 2) continue; const last = bars[bars.length - 1];
        if (now - (last.t + K.BAR_MS) > 2 * K.BAR_MS) { st.st[sym] = { t: now, bar: last.t, ok: false, why: 'bars are stale (last closed bar ' + new Date(last.t).toISOString().slice(0, 16) + 'Z)' }; note(st, now, sym + ': data is stale, not trading'); continue; } // never act on old bars
        const q = d.quote(sym), qOk = q && q.bid > 0 && q.ask > 0 && now - q.t <= K.QUOTE_MS;
        const pos = st.open.find(p => p.sym === sym);
        if (pos && (qOk || pos.manual || pos.exiting)) {
          const bid = qOk ? q.bid : (pos.live && pos.live.bid) || pos.entry;
          if (qOk) { pos.live = { bid: q.bid, ask: q.ask, t: now }; pos.peak = Math.max(pos.peak || 0, q.bid); }
          let why = pos.manual ? 'manual' : pos.exiting || (qOk && q.bid <= pos.stop ? 'stop' : null);
          if (!why && qOk && st.seen[sym] !== last.t) why = onBar(pos, bars);
          if (why) { await closeOut(pos, bid, why, now); dirty = true; }
        }
        if (st.seen[sym] !== last.t) { // a new closed bar: look for an entry once
          const s = signal(bars), wasSeen = st.seen[sym]; st.seen[sym] = last.t; dirty = true;
          st.st[sym] = { t: now, bar: last.t, ok: s.ok, why: s.ok ? 'breakout' : s.why };
          if (s.ok && wasSeen !== undefined && !st.open.some(p => p.sym === sym)) {
            const g = gate(st, now), late = now - (last.t + K.BAR_MS) > K.ENTRY_WINDOW_MS;
            if (g || late || !qOk || spread(q) > K.MAX_SPREAD) { const why = g || (late ? 'bar closed over 20 minutes ago' : !qOk ? 'no fresh quote' : 'spread over ' + (100 * K.MAX_SPREAD) + '%'); st.rejected.push({ t: now, sym, why, ref: s.ref }); if (st.rejected.length > 100) st.rejected.shift(); note(st, now, sym + ': breakout skipped, ' + why); continue; }
            const fill = q.ask * (1 + K.SLIP), stop = fill - s.sd; if (s.sd / fill < K.MIN_STOP) { st.rejected.push({ t: now, sym, why: 'stop under ' + (100 * K.MIN_STOP) + '% of price', ref: s.ref }); continue; }
            const qty = size(st.equity, q.ask, stop); if (!(qty > 0)) { note(st, now, sym + ': size came out zero'); continue; }
            let np;
            if (d.buy) { // real paper order
              const o = await d.buy(sym, qty, cid('b', sym, now));
              if (!o || !(o.filled > 0)) { st.rejected.push({ t: now, sym, why: 'order not filled: ' + ((o && o.why) || 'no answer'), ref: s.ref }); note(st, now, sym + ': buy order did not fill, ' + ((o && o.why) || 'no answer')); continue; }
              const held = o.held > 0 ? o.held : o.filled;
              np = { sym, qty: r6(held), entry: r6(o.avg), stop: r6(o.avg - s.sd), t0: now, barT: last.t, atr: r6(s.atr), real: true, orderId: o.id, cost: o.filled * o.avg, buyFee: Math.max(0, (o.filled - held) * o.avg), live: { bid: q.bid, ask: q.ask, t: now }, peak: q.bid };
            } else np = { sym, qty, entry: r6(fill), stop: r6(stop), t0: now, barT: last.t, atr: r6(s.atr), live: { bid: q.bid, ask: q.ask, t: now }, peak: q.bid };
            st.open.push(np); st.dayN++;
            note(st, now, sym + ': bought ' + np.qty + ' @ ' + np.entry + (np.real ? ' (Alpaca paper order)' : ' (simulated)') + ' (breakout of ' + s.hi + ', stop ' + np.stop + ')');
            if (d.logSignal) try { d.logSignal(sym, { dir: 1, trig: 'cry' }, null, 'entered', 'crypto long ' + np.qty + ' @ ' + np.entry + ' stop ' + np.stop); } catch (e) { /* logging only */ }
          }
        }
      }
      if (dirty || st.open.length) { st.t = now; await d.save(st); }
    } finally { busy = false; }
  }
  /* deck buttons. Each returns { ok, ... }; the next tick does the selling. */
  const ready = () => st ? null : { ok: false, error: 'the crypto book has not started yet' };
  async function manualClose(sym) { const e = ready(); if (e) return e; const ps = st.open.filter(p => !sym || p.sym === sym); if (!ps.length) return { ok: false, error: 'no open crypto position' + (sym ? ' for ' + sym : '') }; ps.forEach(p => { p.manual = true; }); await d.save(st); return { ok: true, queued: ps.length, note: 'closing at the next check (within about 20 seconds)' }; }
  async function halt(why) { const e = ready(); if (e) return e; st.halted = why || 'emergency stop (deck button)'; st.open.forEach(p => { p.manual = true; }); note(st, d.now(), 'EMERGENCY STOP: ' + st.halted); await d.save(st); return { ok: true, halted: st.halted, closing: st.open.length }; }
  async function resume() { const e = ready(); if (e) return e; if (!st.halted) return { ok: true, note: 'was not stopped' }; note(st, d.now(), 'resumed by hand after: ' + st.halted); st.halted = null; st.peak = Math.max(st.equity, st.peak); await d.save(st); return { ok: true }; }
  return { tick, state: () => st, reset: () => { st = null; }, manualClose, halt, resume };
}
module.exports = { K, SYMS, signal, size, onBar, gate, rollDay, fresh, create, day };
