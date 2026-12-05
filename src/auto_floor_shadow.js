'use strict';
/* AUTO STOP-FLOOR SHADOW (LOGGING ONLY; James 2026-12-04: "stop floor" then "yes" to a forward shadow, after bt46 showed a wider floor cut the stock-history loss: docs/auto-stop-floor-spec.md). For every REAL auto trade it records, on live option bids and live stock prices, what the same exits would have done if the stock-stop distance FLOOR were 0.20% or 0.25% instead of 0.10%. It never closes, opens, sizes or changes anything: auto_live.js and auto_rules.js are not touched and nothing reads this module's output to decide anything.
   NO ORDER PATH: it is handed an option-quote reader, a stock-price reader, the price levels, the key-value store, a clock and the journal, and nothing else. Kill switch: environment variable AUTOFLOORSH=0 (read in server.js).
   VARIANTS (frozen here): F0 floor 0.10% (control: today's rules replayed, the shadow's own error against the real exit), F2 0.20%, F3 0.25%. Everything else is the live exit function (auto_live.exitReason: +100% target, time, option stop 30%, give-back, break-even, stock stop with ratchet, no-progress); the trend-flip exit is NOT replayed (it needs the signal board). A wider floor can fail the room test (nearest level ahead at least 1.5 x stop away): such a trade is recorded as SKIPPED (it would not have been taken), not as a result. Fills at the bid, before fees. Polled every 10 s (the real book also checks every 5 s), so small timing differences are expected.
   Storage: kv autosh2:YYYY-MM-DD = { v, day, trades: [{ id, sym, type, inst, entryT, entryAsk, entryU, side, flatMin, real, vars: { F0: { tr, peak, done } | { skipped } } }], sum }. A restart reloads the day and carries on. */
const R = require('./auto_rules.js'), AL = require('./auto_live.js'), L = AL.L;
const VARIANTS = Object.freeze({ F0: 0.0010, F2: 0.0020, F3: 0.0025 }), K = Object.freeze({ POLL_MS: 10000, STALE_MS: 180000 }), EPS = 1e-9;
const r2 = x => Math.round(x * 100) / 100;
/* same arithmetic as R.plan with the stop floor passed in (tested equal to R.plan at 0.10%) */
function planWith(floor) {
  const KK = R.K;
  return function plan(side, entry, levels) {
    if (!(entry > 0) || (side !== 1 && side !== -1)) return { ok: false, why: 'no price' };
    let ahead = null, behind = null;
    for (const Lv of levels || []) { if (side * (Lv - entry) > EPS) { if (ahead === null || side * (Lv - ahead) < 0) ahead = Lv; } else if (behind === null || side * (Lv - behind) > 0) behind = Lv; }
    const raw = behind === null ? Infinity : Math.abs(entry - behind) + KK.BUFFER * entry, S = Math.min(KK.STOP_MAX * entry, Math.max(floor * entry, raw)), room = ahead === null ? Infinity : Math.abs(ahead - entry) / S;
    if (room + EPS < KK.ROOM) return { ok: false, why: 'not enough room to the next level', S, target: ahead, behind, room };
    return { ok: true, S, target: ahead, behind, room };
  };
}
function summarize(data) {
  const sum = { n: data.trades.length, real: { n: 0, total: 0 } };
  for (const id of Object.keys(VARIANTS)) sum[id] = { n: 0, total: 0, open: 0, skipped: 0 };
  for (const t of data.trades) {
    if (t.real) { sum.real.n++; sum.real.total = r2(sum.real.total + t.real.pnl); }
    for (const id of Object.keys(VARIANTS)) { const v = t.vars[id]; if (!v) continue; if (v.skipped) sum[id].skipped++; else if (v.done) { sum[id].n++; sum[id].total = r2(sum[id].total + v.done.pnl); } else sum[id].open++; }
  }
  return sum;
}
function create(d) { // d: { rec, quotes(ids) -> { id: { bid_price, ask_price, updated_at } }, latest(syms) -> { sym: { p, t } }, levels(sym, day), kget, kset, now, minOf, dayOf, marketOpen }
  const G = { day: null, data: null, saved: '', err: '', pausedUntil: 0, busy: false, lastPoll: 0, lastSave: 0 };
  const fresh = day => ({ v: 1, day, started: new Date(d.now()).toISOString(), variants: VARIANTS, note: 'logging only; live exits with a different stock-stop floor; trend flip not replayed; fills at the bid; before fees', trades: [], sum: null });
  async function save(force) { const s = JSON.stringify(G.data); if (!force && s === G.saved) return; G.saved = s; G.lastSave = d.now(); await d.kset('autosh2:' + G.data.day, G.data); }
  function register(r) {
    const k = r.autok; let changed = false; if (!k) return false;
    for (const p of k.open || []) {
      if (!p.inst || !(p.entryAsk > 0) || !(p.entryU > 0) || (p.dir !== 1 && p.dir !== -1)) continue;
      const id = p.sym + '|' + p.t0; if (G.data.trades.some(t => t.id === id)) continue;
      let lv = null; try { lv = d.levels(p.sym, r.day); } catch (e) { /* recorded as skipped below */ }
      const vars = {}, m0 = d.minOf(p.t0);
      for (const vid of Object.keys(VARIANTS)) {
        if (!lv) { vars[vid] = { skipped: 'no levels' }; continue; }
        const pl = planWith(VARIANTS[vid])(p.dir, p.entryU, lv);
        vars[vid] = pl.ok ? { tr: R.openTrade(p.dir, p.entryU, pl, m0), peak: p.entryBid || p.entryAsk, done: null } : { skipped: pl.why };
      }
      G.data.trades.push({ id, sym: p.sym, type: p.type, inst: p.inst, entryT: new Date(p.t0).toISOString(), entryAsk: p.entryAsk, entryU: p.entryU, side: p.dir, flatMin: p.flatMin || 959, real: null, lastBid: null, vars }); changed = true;
    }
    for (const t of k.trades || []) { const id = t.sym + '|' + Date.parse(t.entryT), x = G.data.trades.find(z => z.id === id); if (x && !x.real) { x.real = { exitT: t.exitT, exitBid: t.exitBid, pnl: t.pnl, reason: t.reason, exitU: t.exitU, stopU: t.stopU }; changed = true; } }
    return changed;
  }
  const active = () => G.data.trades.filter(t => Object.keys(VARIANTS).some(id => t.vars[id] && !t.vars[id].skipped && !t.vars[id].done));
  async function tick() {
    if (G.busy) return; G.busy = true;
    try {
      const now = d.now(), r = d.rec(); if (!r || !r.day || r.day !== d.dayOf(now)) return;
      if (G.day !== r.day) { G.data = (await d.kget('autosh2:' + r.day)) || fresh(r.day); G.day = r.day; G.saved = JSON.stringify(G.data); }
      let important = register(r); const min = d.minOf(now), act = active();
      if (act.length && now >= G.pausedUntil && now - G.lastPoll >= K.POLL_MS && d.marketOpen()) {
        G.lastPoll = now; let by = {}, px = {};
        try { by = await d.quotes(act.map(t => t.inst)); G.err = ''; } catch (err) { G.err = 'autosh2 quotes: ' + String(err && err.message || err).slice(0, 100); if (/\b429\b/.test(String(err && err.message))) G.pausedUntil = now + 60000; }
        try { px = await d.latest(Array.from(new Set(act.map(t => t.sym)))) || {}; } catch (err) { /* option and time exits still run, as in the real book */ }
        for (const t of act) {
          const q = by[t.inst], bid = q ? +q.bid_price : NaN, age = q && q.updated_at ? now - Date.parse(q.updated_at) : null, ok = !!q && bid >= 0, fr = ok && (age === null || age <= K.STALE_MS), s = px[t.sym], u = s && now - s.t <= L.PRICE_FRESH_MS ? s.p : null;
          if (ok) t.lastBid = bid;
          for (const id of Object.keys(VARIANTS)) {
            const v = t.vars[id]; if (!v || v.skipped || v.done) continue;
            if (!ok) { if (min >= t.flatMin) { const lb = t.lastBid || 0; v.done = { exitT: new Date(now).toISOString(), bid: lb, pnl: r2((lb - t.entryAsk) * 100), reason: 'time, no quote (last seen bid)', u }; important = true; } continue; }
            if (fr) v.peak = Math.max(v.peak || 0, bid);
            const why = AL.exitReason({ entryAsk: t.entryAsk, peak: v.peak, flatMin: t.flatMin, tr: v.tr }, { bid, u, min, fresh: fr }); if (!why) continue;
            v.done = { exitT: new Date(now).toISOString(), bid, pnl: r2((bid - t.entryAsk) * 100), reason: why, u }; important = true;
          }
        }
      }
      if (important) { G.data.sum = summarize(G.data); await save(true); } else if (now - G.lastSave >= 60000) await save(false);
    } catch (err) { G.err = 'autosh2: ' + String(err && err.message || err).slice(0, 100); } finally { G.busy = false; }
  }
  return { tick, err: () => G.err, open: () => (G.data ? active().length : 0), data: () => G.data };
}
module.exports = { create, planWith, summarize, VARIANTS, K };
