/* GAMMA SWITCH book (James 2026-12-08: "yes, build the gamma switch"), docs/gamma-switch-proposal.md.
   PAPER ONLY, SIMULATED FILLS. No broker order of any kind. Deterministic code. Everything outside comes in through `d`.
   Below the gamma flip: trade a confirmed wall break. Above it: trade the bounce off stacked walls. Signals come from the live book (book_auto.js). */
'use strict';
const B = require('./book_auto.js');
const K = Object.freeze({ MAX_DAY: 10, FIRST: 585, LAST: 900, LATE: 955, ITM: 1, SPREAD: 0.02, PREM: 400, FILL_MS: 10000, STOP: 0.20, ARM: 0.10, FLOOR: 0.05, FLIP_MS: 5000, FEED_MS: 8000, FRESH_MS: 15000, STALE_MS: 180000, PAUSE_USD: -500, PAUSE_N: 100, FLIP_MAX: 0.015 });
const r2 = v => Math.round(v * 100) / 100;
const book = r => { const k = r.gswk = r.gswk || { open: [], trades: [], pnl: 0 }; k.notes = k.notes || []; return k; };

/* which signals the gamma side allows: 'run' (net gamma at this price is negative: follow breaks) or 'stall' (positive: bounce off stacks). The flip level is the nearest zero crossing and can face either way,
   so net gamma decides; when it disagrees with "below the flip = negative", the reading is unclear and nothing is traded. */
function regime(g, price) {
  if (!g || !(price > 0) || !g.netUSD) return null;
  /* PREP 2026-12-11 (not live until James approves): net gamma was negative on all 4 recorded days and the flip sat 1-5% away from the price (SPY 729-738 vs 702-709 on 12-11), so the book was always 'run' and the gamma side told us nothing. A flip farther than FLIP_MAX from the price, or none within the scan, is an unclear reading: no trade. */
  if (!(g.flip > 0) || Math.abs(g.flip - price) / price > K.FLIP_MAX) return null;
  if (g.flip > 0 && (price < g.flip) !== (g.netUSD < 0)) return null;
  return g.netUSD < 0 ? 'run' : 'stall';
}
const allowed = (reg, kind) => (reg === 'run' && kind === 'EATEN') || (reg === 'stall' && kind === 'STACK');

function create(d) { // d: { now, rec, save, minOf, on(r) -> why|null, gex(sym) -> today's {flip, netUSD}|null, pick, quotes, logSignal, state() -> {n,pnl,paused}|null, saveState() }
  let feed = { at: 0, syms: {} }, busy = false, looking = false; // separate locks: a quote poll must not drop a signal
  const pending = {}, against = {}; // one waiting order per symbol; since when the book has been against an open trade
  const note = (k, text) => { const last = k.notes[k.notes.length - 1]; if (last && last.text === text) { last.t = d.now(); return; } k.notes.push({ t: d.now(), text }); if (k.notes.length > 12) k.notes.shift(); };
  function why(r, k, sym, now) {
    const st = d.state(), m = d.minOf(now);
    if (!st) return 'starting up';
    return d.on(r) || (st.paused ? 'paused: ' + st.paused : null) || (m < K.FIRST || m >= K.LAST ? 'outside 9:45-15:00' : null)
      || (pending[sym] || k.open.some(p => p.sym === sym) ? 'one already open' : null) || (k.trades.length + k.open.length + Object.keys(pending).length >= K.MAX_DAY ? 'daily trade limit' : null);
  }
  async function onFeed(syms, news) {
    feed = { at: d.now(), syms };
    const r = d.rec(); if (!r || !news.length || looking) return; looking = true;
    try {
      for (const c of news) {
        const k = book(r), x = syms[c.sym]; if (!x) continue;
        const g = d.gex(c.sym), reg = regime(g, x.price), dir = B.sideOf(c), tag = c.sym + ' ' + (dir === 1 ? 'call' : 'put');
        if (!reg) { note(k, c.sym + ': no clear gamma reading'); continue; }
        if (!allowed(reg, c.kind) || why(r, k, c.sym, d.now()) || !B.agrees(x.control, dir)) continue;
        if (B.stack(x, dir === 1 ? 'sellers' : 'buyers')) { note(k, tag + ': skipped, a stack of walls is in the way'); continue; }
        let pk; try { pk = await d.pick(c.sym, dir, x.price - dir * K.ITM, Infinity /* James 2026-12-10: no price cap while paper testing */); } catch (e) { pk = { why: 'could not load option data' }; }
        if (pk.why) { note(k, tag + ': skipped, ' + pk.why); continue; }
        if (pk.exp !== r.day) { note(k, tag + ': skipped, no same-day option'); continue; }
        if (pk.ask - pk.bid > K.SPREAD + 1e-9) { note(k, tag + ': skipped, bid-ask over 2 cents'); continue; }
        const now = d.now(); if (d.rec() !== r || why(r, k, c.sym, now)) continue;
        pending[c.sym] = { r, sym: c.sym, dir, kind: c.kind, level: c.level, reg, flip: g.flip, inst: pk.inst, type: pk.type, strike: pk.strike, exp: pk.exp, t: now, ask: pk.ask, limit: Math.floor((pk.ask + pk.bid) * 50 + 1e-6) / 100 };
      }
    } finally { looking = false; }
  }
  /* is the live book on the other side of this trade, and has it stayed there FLIP_MS */
  function turned(p, now) {
    const x = now - feed.at <= K.FEED_MS ? feed.syms[p.sym] : null, key = p.sym + p.t0;
    if (!x || !B.agrees(x.control, -p.dir)) { delete against[key]; return false; }
    against[key] = against[key] || now; return now - against[key] >= K.FLIP_MS;
  }
  /* about every 2 s: fills waiting orders, then holds or sells */
  async function tick() {
    const r = d.rec(); if (!r || busy) return;
    for (const s of Object.keys(pending)) if (pending[s].r !== r) delete pending[s];
    const waiting = Object.values(pending), had = r.gswk; if (!waiting.length && !(had && had.open.length)) return;
    busy = true;
    try {
      const k = book(r), by = await d.quotes([...waiting.map(o => o.inst), ...k.open.map(p => p.inst)]), now = d.now();
      const quote = inst => { const q = by[inst]; if (!q) return null; return { bid: +q.bid_price, ask: +q.ask_price, age: q.updated_at ? now - Date.parse(q.updated_at) : null }; };
      for (const o of waiting) {
        const q = quote(o.inst), good = q && q.ask > 0 && (q.age === null || q.age <= K.FRESH_MS), late = now - o.t >= K.FILL_MS;
        const atMid = good && !late && q.ask <= o.limit + 1e-9;
        if (d.on(r) || (late && !good)) { delete pending[o.sym]; continue; }
        if (!atMid && !late) continue;
        const px = atMid ? o.limit : q.ask;
        k.open.push({ book: 'gsw', sym: o.sym, dir: o.dir, type: o.type, strike: o.strike, exp: o.exp, inst: o.inst, qty: 1, t0: now, entryAsk: px, signalAsk: o.ask, fillIn: atMid ? 'mid' : 'market', kind: o.kind, level: o.level, reg: o.reg, flip: o.flip, live: { bid: q.bid, ask: q.ask, t: now } });
        delete pending[o.sym];
        d.logSignal(o.sym, { dir: o.dir, trig: 'gsw' }, null, 'entered', 'gamma switch 1x ' + o.type + ' ' + o.strike + ' @ $' + px.toFixed(2) + (o.reg === 'run' ? ' (wall broke below the flip)' : ' (bounce off stacked walls above the flip)'));
      }
      for (const p of k.open.slice()) {
        const q = quote(p.inst); if (!q || !(q.bid >= 0)) continue;
        const stale = q.age !== null && q.age > K.STALE_MS;
        p.live = { bid: q.bid, ask: q.ask, t: now, age: q.age }; try { require('./openlog.js').note(r.day, p, q.bid, q.ask, now); } catch (e) { /* logging only */ } // bt69 path log (James 2026-12-10: "yes")
        if (!stale) p.peak = Math.max(p.peak || 0, q.bid);
        const flipped = turned(p, now), armed = (p.peak || 0) >= p.entryAsk * (1 + K.ARM) - 1e-9;
        let reason = null;
        if (p.manual) reason = 'manual';
        else if (!stale && q.bid <= p.entryAsk * (1 - K.STOP) + 1e-9) reason = 'stop';
        else if (!stale && armed && q.bid <= p.entryAsk * (1 + K.FLOOR) + 1e-9) reason = 'locked';
        else if (!stale && flipped) reason = 'book turned';
        else if (d.minOf(now) >= K.LATE) reason = 'time';
        if (!reason) continue;
        const pnl = r2((q.bid - p.entryAsk) * 100);
        k.trades.push({ sym: p.sym, type: p.type, strike: p.strike, exp: p.exp, qty: 1, entryT: new Date(p.t0).toISOString(), entryAsk: p.entryAsk, signalAsk: p.signalAsk, fillIn: p.fillIn, exitT: new Date(now).toISOString(), exitBid: q.bid, exitAsk: q.ask, pnl, peakBid: p.peak, reason, inst: p.inst, trig: 'gsw', kind: p.kind, level: p.level, reg: p.reg, flip: p.flip, exitQAge: q.age });
        k.pnl = r2(k.pnl + pnl); k.open = k.open.filter(x => x !== p); delete against[p.sym + p.t0];
        const st = d.state(); if (st) { st.n++; st.pnl = r2(st.pnl + pnl); /* total-loss pause removed James 2026-12-10 (paper testing) */ d.saveState(); }
      }
      d.save();
    } finally { busy = false; }
  }
  return { onFeed, tick, pending: sym => pending[sym] || null };
}
module.exports = { K, book, regime, allowed, create };
