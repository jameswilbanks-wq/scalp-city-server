'use strict';
/* AUTO EXIT SHADOW (LOGGING ONLY; James 2026-12-03: "yes, build the shadow", after the bt42 replay of the auto exits). For every REAL auto trade it records, on the live bid, what five premium-exit rule sets would have done on the same entry, up to the book's own time exit. It never closes, opens, sizes or changes anything: the real auto book (auto_live.js, auto_rules.js) is not touched and nothing reads this module's output to decide anything.
   NO ORDER PATH: it is handed an option-QUOTE reader, the key-value store, a clock and a logger, and nothing else. Kill switch: environment variable AUTOSHADOW=0 (read in server.js).
   VARIANTS (frozen here; premium rules only, same order as the book: target, time, stop, give-back, break-even; fills at the bid, before fees, as the deck shows the book):
     S0 stop 30% + give-back + break-even (today's premium rules: the control that shows how close a premium-only shadow is to the real exits)
     S1 stop 40%   S2 stop 50%   S3 no premium stop (give-back and break-even stay)   S6 hold: only the +100% target and the time exit.
   The real book also has a stock stop, trend flip and no-progress exit; the shadow does not replay those (they need signals it does not have), as in bt42.
   Storage: one kv key per day, autosh:YYYY-MM-DD = { v, day, trades: [{ id, sym, type, strike, inst, entryT, entryAsk, entryBid, flatMin, peak, real, vars, path }], sum }. A trade is registered while it is OPEN in the journal (one first seen already closed is not registered). A restart reloads the day and carries on. */
const K = { TARGET: 1.0, BE_ARM: 0.15, GB_ARM: 0.5, GB_KEEP: 0.5, STALE_MS: 180000, POLL_MS: 10000, PATH_CAP: 500, END_MIN: 960 };
const VARIANTS = { S0: { stop: 0.30, gb: true, be: true }, S1: { stop: 0.40, gb: true, be: true }, S2: { stop: 0.50, gb: true, be: true }, S3: { stop: null, gb: true, be: true }, S6: { stop: null, gb: false, be: false } };
const r2 = x => Math.round(x * 100) / 100;
/* one variant, one reading. Returns the exit reason or null. */
function step(V, entryAsk, peak, bid, fresh, min, flatMin) {
  if (fresh && bid >= entryAsk * (1 + K.TARGET) - 1e-9) return 'target';
  if (min >= flatMin) return 'time';
  if (!fresh) return null;
  if (V.stop !== null && bid <= entryAsk * (1 - V.stop) + 1e-9) return 'stop';
  if (V.gb && peak >= entryAsk * (1 + K.GB_ARM) - 1e-9 && bid <= entryAsk + K.GB_KEEP * (peak - entryAsk) + 1e-9) return 'give-back';
  if (V.be && peak >= entryAsk * (1 + K.BE_ARM) - 1e-9 && bid <= entryAsk + 1e-9) return 'break-even';
  return null;
}
function summarize(day) {
  const sum = { n: day.trades.length, real: { total: 0, n: 0 } };
  for (const id of Object.keys(VARIANTS)) sum[id] = { total: 0, n: 0, open: 0 };
  for (const t of day.trades) {
    if (t.real) { sum.real.total = r2(sum.real.total + t.real.pnl); sum.real.n++; }
    for (const id of Object.keys(VARIANTS)) { const v = t.vars[id]; if (v) { sum[id].total = r2(sum[id].total + v.pnl); sum[id].n++; } else sum[id].open++; }
  }
  return sum;
}
function create(d) { // d: { rec, quotes(ids) -> { id: { bid_price, ask_price, updated_at } }, kget, kset, now, minOf, dayOf, marketOpen }
  const G = { day: null, data: null, saved: '', err: '', pausedUntil: 0, busy: false, lastPoll: 0, lastSave: 0 };
  const fresh = day => ({ v: 1, day, started: new Date(d.now()).toISOString(), variants: VARIANTS, note: 'logging only; premium rules; fills at the bid; before fees', trades: [], sum: null });
  async function save(force) { const s = JSON.stringify(G.data); if (!force && s === G.saved) return; G.saved = s; G.lastSave = d.now(); await d.kset('autosh:' + G.data.day, G.data); }
  function register(r) {
    const k = r.autok; let changed = false; if (!k) return false;
    for (const p of k.open || []) {
      if (!p.inst || !(p.entryAsk > 0)) continue;
      const id = p.sym + '|' + p.t0; if (G.data.trades.some(t => t.id === id)) continue;
      G.data.trades.push({ id, sym: p.sym, type: p.type, strike: p.strike, inst: p.inst, entryT: new Date(p.t0).toISOString(), entryAsk: p.entryAsk, entryBid: p.entryBid || null, flatMin: p.flatMin || 959, peak: p.entryBid || p.entryAsk, real: null, vars: {}, path: [] }); changed = true;
    }
    for (const t of k.trades || []) { const id = t.sym + '|' + Date.parse(t.entryT), x = G.data.trades.find(z => z.id === id); if (x && !x.real) { x.real = { exitT: t.exitT, exitBid: t.exitBid, pnl: t.pnl, reason: t.reason }; changed = true; } }
    return changed;
  }
  const active = () => G.data.trades.filter(t => Object.keys(VARIANTS).some(id => !t.vars[id]));
  async function tick() {
    if (G.busy) return; G.busy = true;
    try {
      const now = d.now(), r = d.rec(); if (!r || !r.day || r.day !== d.dayOf(now)) return;
      if (G.day !== r.day) { G.data = (await d.kget('autosh:' + r.day)) || fresh(r.day); G.day = r.day; G.saved = JSON.stringify(G.data); }
      let important = register(r); const min = d.minOf(now), act = active();
      if (act.length && now >= G.pausedUntil && now - G.lastPoll >= K.POLL_MS && d.marketOpen()) {
        G.lastPoll = now; let by = {};
        try { by = await d.quotes(act.map(t => t.inst)); G.err = ''; } catch (err) { G.err = 'autosh quotes: ' + String(err && err.message || err).slice(0, 100); if (/\b429\b/.test(String(err && err.message))) G.pausedUntil = now + 60000; }
        for (const t of act) {
          const q = by[t.inst], bid = q ? +q.bid_price : NaN, ask = q ? +q.ask_price : NaN, age = q && q.updated_at ? now - Date.parse(q.updated_at) : null, ok = !!q && bid >= 0, fr = ok && (age === null || age <= K.STALE_MS);
          if (ok) {
            if (fr && bid > t.peak) t.peak = bid; const last = t.path[t.path.length - 1];
            if (t.path.length < K.PATH_CAP && (!last || now - last[0] >= 30000 || Math.abs(bid - last[1]) >= 0.02)) t.path.push([now, bid, ask]);
          }
          for (const id of Object.keys(VARIANTS)) {
            if (t.vars[id]) continue;
            if (!ok) { if (min >= t.flatMin) { const lb = t.path.length ? t.path[t.path.length - 1][1] : t.entryBid || 0; t.vars[id] = { exitT: new Date(now).toISOString(), bid: lb, pnl: r2((lb - t.entryAsk) * 100), reason: 'time, no quote (last seen bid)' }; important = true; } continue; }
            const why = step(VARIANTS[id], t.entryAsk, t.peak, bid, fr, min, t.flatMin); if (!why) continue;
            t.vars[id] = { exitT: new Date(now).toISOString(), bid, pnl: r2((bid - t.entryAsk) * 100), reason: why }; important = true;
          }
        }
      }
      if (important) { G.data.sum = summarize(G.data); await save(true); } else if (now - G.lastSave >= 60000) await save(false);
    } catch (err) { G.err = 'autosh: ' + String(err && err.message || err).slice(0, 100); } finally { G.busy = false; }
  }
  return { tick, err: () => G.err, open: () => (G.data ? active().length : 0), data: () => G.data };
}
module.exports = { create, step, summarize, VARIANTS, K };
