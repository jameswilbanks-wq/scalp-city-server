'use strict';
/* AUTO EXIT AND LATE-ENTRY SHADOW (LOGGING ONLY; spec docs/auto-exit-entry-shadow-spec.md, FROZEN 2026-12-07; James: "yes, draft that spec", then "approved as written, build it"). For every REAL auto trade it records the option bid, ask and stock price every 10 s while the real trade is open, and replays the live exits with four break-even settings on those live quotes. Entry rules G1 (no entry from 15:30 ET) and G2 (none within 30 minutes after an option stop) are worked out from the real trade list in the summary. It never closes, opens, sizes or changes anything: auto_live.js and auto_rules.js are not touched and nothing reads this module's output to decide anything.
   NO ORDER PATH: it is handed an option-quote reader, a stock-price reader, the key-value store, a clock and the journal, and nothing else. Kill switch: environment variable AUTOEXITSH=0 (read in server.js).
   VARIANTS (frozen): E0 control = live rules (break-even arms at +15%, sells when the bid is back to the price paid); E1 no break-even exit; E2 arms at +30%; E3 arms at +15% and sells at 90% of the price paid. Everything else is a copy of auto_live.exitReason (+100% target, time, option stop 30%, give-back, stock stop with ratchet, no-progress); the trend-flip exit is NOT replayed. The stock-stop state is cloned from the live trade when it is first seen. Fills at the bid, before fees. Polled every 10 s (the real book also checks every 5 s), so small timing differences are expected: E0 minus the real result is the shadow's own error.
   Storage: kv autosh3:YYYY-MM-DD = { v, day, trades: [{ id, sym, type, inst, entryT, entryMin, entryAsk, entryU, flatMin, real, path: [[sec, bid, ask, u]], vars: { E0: { tr, peak, done } } }], sum }. Path points are capped at 400 per trade and stop once the real exit is attached. A restart reloads the day and carries on. */
const R = require('./auto_rules.js'), AL = require('./auto_live.js'), L = AL.L;
const VARIANTS = Object.freeze({ E0: { arm: 0.15, keep: 1.0 }, E1: null, E2: { arm: 0.30, keep: 1.0 }, E3: { arm: 0.15, keep: 0.9 } });
const K = Object.freeze({ POLL_MS: 10000, STALE_MS: 180000, PATH_CAP: 400, LATE_MIN: 930, STOP_WAIT_MS: 30 * 60000 }), EPS = 1e-9;
const r2 = x => Math.round(x * 100) / 100;
/* copy of auto_live.exitReason in which only the break-even line takes the variant (be = { arm, keep } or null for none) */
function exitReasonWith(be) {
  return function (p, o) {
    if (p.manual) return 'manual';
    if (o.fresh && o.bid >= p.entryAsk * (1 + L.TARGET) - EPS) return 'auto target 100%';
    if (o.min >= p.flatMin) return 'time';
    if (!o.fresh) return null;
    const prem = R.premiumExit(p.entryAsk, p.peak, o.bid); if (prem) return prem;
    if (be && (p.peak || 0) >= p.entryAsk * (1 + be.arm) - EPS && o.bid <= p.entryAsk * be.keep + EPS) return 'break-even';
    if (o.u > 0) { if (R.stopHit(p.tr, o.u)) return 'stock stop'; R.advance(p.tr, o.u); }
    if (p.flip) return 'trend flip';
    if (R.noProgress(p.tr, o.min)) return 'no progress';
    return null;
  };
}
const EXITS = Object.freeze(Object.keys(VARIANTS).reduce((a, id) => { a[id] = exitReasonWith(VARIANTS[id]); return a; }, {}));
function summarize(data) {
  const ids = Object.keys(VARIANTS), T = data.trades || [];
  const grp = pred => {
    const s = { real: { n: 0, total: 0 }, err0: 0 };
    ids.forEach(id => { s[id] = { n: 0, total: 0, open: 0 }; });
    T.filter(pred).forEach(t => {
      if (t.real) { s.real.n++; s.real.total = r2(s.real.total + t.real.pnl); }
      ids.forEach(id => { const v = t.vars[id]; if (!v) return; if (v.done) { s[id].n++; s[id].total = r2(s[id].total + v.done.pnl); } else s[id].open++; });
      if (t.real && t.vars.E0 && t.vars.E0.done) s.err0 = r2(s.err0 + Math.abs(t.vars.E0.done.pnl - t.real.pnl));
    });
    return s;
  };
  const reg = T.filter(t => t.real && t.entryMin >= 570), stops = reg.filter(t => t.real.reason === 'option stop').map(t => Date.parse(t.real.exitT)).filter(x => x > 0);
  const gsum = f => { const k = reg.filter(f); return { n: k.length, total: r2(k.reduce((a, t) => a + t.real.pnl, 0)) }; };
  const G = { G0: gsum(() => true), G1: gsum(t => t.entryMin < K.LATE_MIN), G2: gsum(t => { const e = Date.parse(t.entryT); return !stops.some(x => x <= e && e < x + K.STOP_WAIT_MS); }) };
  return { n: T.length, regular: grp(t => t.entryMin >= 570), early: grp(t => t.entryMin < 570), G, note: 'G variants use regular-session real trades with a real exit only; dropping a trade ignores knock-on effects' };
}
function create(d) { // d: { rec, quotes(ids) -> { id: { bid_price, ask_price, updated_at } }, latest(syms) -> { sym: { p, t } }, kget, kset, now, minOf, dayOf, live }
  const G = { day: null, data: null, saved: '', err: '', pausedUntil: 0, busy: false, lastPoll: 0, lastSave: 0 };
  const fresh = day => ({ v: 1, day, started: new Date(d.now()).toISOString(), variants: VARIANTS, note: 'logging only; live exits with the break-even setting varied; trend flip not replayed; fills at the bid; before fees', trades: [], sum: null });
  async function save(force) { const s = JSON.stringify(G.data); if (!force && s === G.saved) return; G.saved = s; G.lastSave = d.now(); await d.kset('autosh3:' + G.data.day, G.data); }
  function register(r) {
    const k = r.autok; let changed = false; if (!k) return false;
    for (const p of k.open || []) {
      if (!p.inst || !(p.entryAsk > 0) || !p.tr) continue;
      const id = p.sym + '|' + p.t0; if (G.data.trades.some(t => t.id === id)) continue;
      const vars = {}; for (const vid of Object.keys(VARIANTS)) vars[vid] = { tr: JSON.parse(JSON.stringify(p.tr)), peak: p.peak || p.entryBid || p.entryAsk, done: null };
      G.data.trades.push({ id, sym: p.sym, type: p.type, inst: p.inst, entryT: new Date(p.t0).toISOString(), entryMin: d.minOf(p.t0), entryAsk: p.entryAsk, entryU: p.entryU, flatMin: p.flatMin || 959, real: null, lastBid: null, path: [[0, p.entryBid || null, p.entryAsk, p.entryU || null]], vars }); changed = true;
    }
    for (const t of k.trades || []) { const id = t.sym + '|' + Date.parse(t.entryT), x = G.data.trades.find(z => z.id === id); if (x && !x.real) { x.real = { exitT: t.exitT, exitBid: t.exitBid, pnl: t.pnl, reason: t.reason, exitU: t.exitU }; changed = true; } }
    return changed;
  }
  const active = () => G.data.trades.filter(t => !t.real || Object.keys(VARIANTS).some(id => t.vars[id] && !t.vars[id].done));
  async function tick() {
    if (G.busy) return; G.busy = true;
    try {
      const now = d.now(), r = d.rec(); if (!r || !r.day || r.day !== d.dayOf(now)) return;
      if (G.day !== r.day) { G.data = (await d.kget('autosh3:' + r.day)) || fresh(r.day); G.day = r.day; G.saved = JSON.stringify(G.data); }
      let important = register(r); const min = d.minOf(now), act = active();
      if (act.length && now >= G.pausedUntil && now - G.lastPoll >= K.POLL_MS && d.live()) {
        G.lastPoll = now; let by = {}, px = {};
        try { by = await d.quotes(act.map(t => t.inst)); G.err = ''; } catch (err) { G.err = 'autosh3 quotes: ' + String(err && err.message || err).slice(0, 100); if (/\b429\b/.test(String(err && err.message))) G.pausedUntil = now + 60000; }
        try { px = await d.latest(Array.from(new Set(act.map(t => t.sym)))) || {}; } catch (err) { /* option and time exits still run, as in the real book */ }
        for (const t of act) {
          const q = by[t.inst], bid = q ? +q.bid_price : NaN, ask = q ? +q.ask_price : null, age = q && q.updated_at ? now - Date.parse(q.updated_at) : null, ok = !!q && bid >= 0, fr = ok && (age === null || age <= K.STALE_MS), s = px[t.sym], u = s && now - s.t <= L.PRICE_FRESH_MS ? s.p : null;
          if (ok) t.lastBid = bid;
          if (!t.real && t.path.length < K.PATH_CAP) t.path.push([Math.round((now - Date.parse(t.entryT)) / 1000), ok ? bid : null, ok ? ask : null, u]);
          for (const id of Object.keys(VARIANTS)) {
            const v = t.vars[id]; if (!v || v.done) continue;
            if (!ok) { if (min >= t.flatMin) { const lb = t.lastBid || 0; v.done = { exitT: new Date(now).toISOString(), bid: lb, pnl: r2((lb - t.entryAsk) * 100), reason: 'time, no quote (last seen bid)', u }; important = true; } continue; }
            if (fr) v.peak = Math.max(v.peak || 0, bid);
            const why = EXITS[id]({ entryAsk: t.entryAsk, peak: v.peak, flatMin: t.flatMin, tr: v.tr }, { bid, u, min, fresh: fr }); if (!why) continue;
            v.done = { exitT: new Date(now).toISOString(), bid, pnl: r2((bid - t.entryAsk) * 100), reason: why, u }; important = true;
          }
        }
      }
      if (important) { G.data.sum = summarize(G.data); await save(true); } else if (now - G.lastSave >= 60000) await save(false);
    } catch (err) { G.err = 'autosh3: ' + String(err && err.message || err).slice(0, 100); } finally { G.busy = false; }
  }
  return { tick, err: () => G.err, open: () => (G.data ? active().length : 0), data: () => G.data };
}
module.exports = { create, exitReasonWith, summarize, VARIANTS, K };
