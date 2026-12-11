/* AUTO v2 gate and exit, AUTO v3 book, and the live-book feed they read (docs/auto-v2-v3-spec.md, James 2026-12-08 "build both").
   PAPER ONLY, SIMULATED FILLS. No broker order of any kind. Deterministic code. Everything outside comes in through `d`. */
'use strict';
const K = Object.freeze({ FEED_MS: 8000, SIG_MS: 5000, PEAK: 3000, CTL: 0.55, FIRST: 585, LAST: 900, GAP_MS: 10000, MAX_DAY: 100, LOSS: -100, ITM: 1, SPREAD: 0.02, PREM: 400, FILL_MS: 10000, ARM: 0.07, FLOOR: 0.05, TRAIL: 0.03, LATE: 955, STOP: 0.06, HOLD_MS: 120000, FRESH_MS: 15000, STALE_MS: 180000, CONFIRM_MS: 5000, CONFIRM_MAX: 12000, PAST: 0.02, STACK_N: 3, STACK_GAP: 0.10, STACK_SHARES: 15000, STACK_AGAIN: 60000, VER: 4 });
const SYMS = ['SPY', 'QQQ'];
const r2 = v => Math.round(v * 100) / 100;
const book = r => { const k = r.auto3k = r.auto3k || { open: [], trades: [], pnl: 0 }; k.missed = k.missed || []; k.notes = k.notes || []; return k; };
/* +1 = call, -1 = put */
const sideOf = c => (c.kind !== 'EATEN') === (c.side === 'buyers') ? 1 : -1;
const agrees = (ctl, dir) => typeof ctl === 'number' && (dir === 1 ? ctl >= K.CTL - 1e-9 : ctl <= 1 - K.CTL + 1e-9);
/* James 2026-12-08: three walls lined up on one side usually hold, more so when big. 3+ walls, neighbours at most 10c apart, 15,000+ shares together. Returns { near: the one closest to price, total } or null. */
function stack(x, side) {
  const w = x.walls.filter(a => a.side === side && +a.level > 0).sort((a, b) => a.level - b.level);
  let run = [];
  const done = () => { const total = run.reduce((t, a) => t + (+a.size || 0), 0); return run.length >= K.STACK_N && total >= K.STACK_SHARES ? { near: side === 'buyers' ? run[run.length - 1].level : run[0].level, total } : null; };
  for (const a of w) { if (run.length && a.level - run[run.length - 1].level > K.STACK_GAP + 1e-9) { const hit = done(); if (hit) return hit; run = []; } run.push(a); }
  return done();
}

function create(d) { // d: { now, rec, save, minOf, on(r) -> why|null, latest(syms), pick(sym, dir, px, cap), quotes(ids), logSignal }
  let feed = { at: 0, syms: {} }, eaten = [], pending = null, lastDone = 0, busy = false;
  const breaks = {}, stacked = {}; // a break waiting 5 s to prove itself; when each stack was last signalled
  const seen = new Set();
  const fresh = sym => d.now() - feed.at <= K.FEED_MS ? feed.syms[sym] : null;
  const note = (k, text) => { const last = k.notes[k.notes.length - 1]; if (last && last.text === text) { last.t = d.now(); return; } k.notes.push({ t: d.now(), text }); if (k.notes.length > 12) k.notes.shift(); };

  /* v2 rules B1 and B2: why an entry is refused, or null */
  function gate(sym, dir) {
    const x = fresh(sym); if (!x) return 'no live book';
    if (stack(x, dir === 1 ? 'sellers' : 'buyers')) return 'a stack of walls is in the way'; /* James 2026-12-08: only 3 stacked walls refuse; one wall anywhere refused every v2 entry */
    if (!agrees(x.control, dir)) return 'the book does not agree';
    return null;
  }
  /* v2 rule B3 */
  function wallExit(p) { const x = fresh(p.sym); if (x && stack(x, p.dir === 1 ? 'buyers' : 'sellers')) return null; /* a stack on our side: stay */ return eaten.some(c => c.sym === p.sym && c.at >= p.t0 && c.side === (p.dir === 1 ? 'buyers' : 'sellers')) ? 'wall broke' : null; }

  /* one message from the panel. Ages are measured with the sender's own clock (msg.now - call.t), so a wrong PC clock cannot make an old call look new. */
  function onFeed(msg) {
    const now = d.now(), syms = {}, news = [];
    for (const s of SYMS) {
      const x = msg && msg.syms && msg.syms[s]; if (!x || !(+x.price > 0)) continue;
      syms[s] = { price: +x.price, control: typeof x.control === 'number' ? x.control : null, walls: Array.isArray(x.walls) ? x.walls.filter(w => w && (w.side === 'buyers' || w.side === 'sellers')).slice(0, 20) : [] };
    }
    feed = { at: now, syms };
    for (const c of (Array.isArray(msg && msg.calls) ? msg.calls.slice(-40) : [])) {
      if (!c || !syms[c.sym] || (c.kind !== 'HOLDING' && c.kind !== 'EATEN') || (c.side !== 'buyers' && c.side !== 'sellers')) continue;
      const id = [c.t, c.sym, c.kind, c.side, c.level].join('|'); if (seen.has(id)) continue; seen.add(id);
      const age = Math.max(0, (+msg.now - +c.t) * 1000);
      if (c.kind === 'EATEN') eaten.push({ sym: c.sym, side: c.side, at: now - age });
      if (age <= K.SIG_MS && +c.peak >= K.PEAK) { if (c.kind === 'EATEN') breaks[c.sym] = { c, at: now - age }; else news.push(c); }
    }
    eaten = eaten.slice(-200); if (seen.size > 5000) seen.clear();
    for (const s of SYMS) { // a break counts only if price is still past the level 5 s later
      const b = breaks[s]; if (!b || now - b.at < K.CONFIRM_MS) continue; delete breaks[s];
      if (syms[s] && now - b.at <= K.CONFIRM_MAX && (syms[s].price - b.c.level) * sideOf(b.c) >= K.PAST - 1e-9) news.push(b.c);
    }
    for (const s of SYMS) for (const side of ['buyers', 'sellers']) { // price touching a stack: trade the hold
      const x = syms[s], st = x && stack(x, side); if (!st || Math.abs(x.price - st.near) > K.STACK_GAP + 1e-9 || now - (stacked[s + side] || 0) < K.STACK_AGAIN) continue;
      stacked[s + side] = now; news.push({ sym: s, kind: 'STACK', side, level: st.near, peak: st.total });
    }
    const other = d.onFeed ? Promise.resolve(d.onFeed(syms, news.slice())) : null; // the gamma switch book listens to the same signals
    const mine = news.length ? consider(news[news.length - 1]) : Promise.resolve();
    return other ? Promise.all([other, mine]) : mine;
  }

  function why3(r, k, now) {
    const m = d.minOf(now);
    return d.on(r) || (m < K.FIRST || m >= K.LAST ? 'outside 9:45-15:00' : null) || (k.open.length || pending ? 'one already open' : null)
      || (now - lastDone < K.GAP_MS ? 'waiting 10 seconds' : null) || (k.trades.length >= K.MAX_DAY ? 'daily trade limit' : null) || (k.pnl <= K.LOSS ? 'daily loss limit' : null);
  }
  async function consider(c) {
    const r = d.rec(); if (!r || busy) return; busy = true;
    try {
      const k = book(r), dir = sideOf(c), tag = c.sym + ' ' + (dir === 1 ? 'call' : 'put');
      if (why3(r, k, d.now()) || !agrees(feed.syms[c.sym].control, dir)) return;
      if (stack(feed.syms[c.sym], dir === 1 ? 'sellers' : 'buyers')) { note(k, tag + ': skipped, a stack of walls is in the way'); return; }
      let u = feed.syms[c.sym].price; try { const q = (await d.latest([c.sym]))[c.sym]; if (q && d.now() - q.t <= 20000) u = q.p; } catch (e) { /* the book price is used */ }
      let pk; try { pk = await d.pick(c.sym, dir, u - dir * K.ITM, Infinity /* James 2026-12-10: no price cap while paper testing */); } catch (e) { pk = { why: 'could not load option data' }; }
      if (pk.why) { note(k, tag + ': skipped, ' + pk.why); return; }
      if (pk.exp !== r.day) { note(k, tag + ': skipped, no same-day option'); return; }
      if (pk.ask - pk.bid > K.SPREAD + 1e-9) { note(k, tag + ': skipped, bid-ask over 2 cents'); return; }
      const now = d.now(); if (d.rec() !== r || why3(r, k, now)) return;
      pending = { r, sym: c.sym, dir, kind: c.kind, level: c.level, inst: pk.inst, type: pk.type, strike: pk.strike, exp: pk.exp, t: now, ask: pk.ask, limit: Math.floor((pk.ask + pk.bid) / 2 * 100 + 1e-6) / 100 };
    } finally { busy = false; }
  }

  /* about every 2 s: fills the pending order, manages the open trade, finishes the missed-order records */
  async function tick() {
    const r = d.rec(); if (!r || busy) return;
    if (pending && pending.r !== r) pending = null;
    const had = r.auto3k, due = m => m.mktPnl === undefined && d.now() - m.t >= K.HOLD_MS; // a missed order is quoted once, when due
    if (!pending && !(had && (had.open.length || had.missed.some(due)))) return;
    busy = true;
    try {
      const k = book(r), waiting = k.missed.filter(due);
      const by = await d.quotes([pending && pending.inst, ...k.open.map(p => p.inst), ...waiting.map(m => m.inst)].filter(Boolean));
      const now = d.now();
      const quote = inst => { const q = by[inst]; if (!q) return null; return { bid: +q.bid_price, ask: +q.ask_price, age: q.updated_at ? now - Date.parse(q.updated_at) : null }; };
      if (pending) {
        const o = pending, q = quote(o.inst);
        if (q && q.ask > 0 && (q.age === null || q.age <= K.FRESH_MS) && q.ask <= o.limit + 1e-9 && now - o.t <= K.FILL_MS && !d.on(r)) {
          k.open.push({ book: 'auto3', sym: o.sym, dir: o.dir, type: o.type, strike: o.strike, exp: o.exp, inst: o.inst, qty: 1, t0: now, entryAsk: o.limit, signalAsk: o.ask, kind: o.kind, level: o.level, live: { bid: q.bid, ask: q.ask, t: now } });
          pending = null; note(k, o.sym + ' ' + o.type + ': bought at the limit');
          d.logSignal(o.sym, { dir: o.dir, trig: 'auto3' }, null, 'entered', 'auto v3 1x ' + o.type + ' ' + o.strike + ' @ limit $' + o.limit.toFixed(2));
        } else if (now - o.t > K.FILL_MS) {
          k.missed.push({ sym: o.sym, type: o.type, kind: o.kind, inst: o.inst, t: o.t, limit: o.limit, signalAsk: o.ask });
          if (k.missed.length > 100) k.missed.shift();
          pending = null; lastDone = now;
        }
      }
      for (const p of k.open.slice()) {
        const q = quote(p.inst), held = now - p.t0; if (!q || !(q.bid >= 0)) continue;
        const stale = q.age !== null && q.age > K.STALE_MS;
        p.live = { bid: q.bid, ask: q.ask, t: now, age: q.age }; try { require('./openlog.js').note(r.day, p, q.bid, q.ask, now); } catch (e) { /* logging only */ } // bt69 path log (James 2026-12-10: "yes")
        if (!stale) p.peak = Math.max(p.peak || 0, q.bid);
        /* James 2026-12-08: once up $7, never give back below $5, and follow $3 behind the best (dollars per contract). Sold at the bid then seen, so less is possible. */
        const armed = (p.peak || 0) >= p.entryAsk + K.ARM - 1e-9, floor = Math.max(p.entryAsk + K.FLOOR, (p.peak || 0) - K.TRAIL);
        /* James 2026-12-08: sell once the reason for the trade is gone. The line is 2c beyond the traded wall (or beyond the price at purchase, if that was already further), read from the live book. */
        const x = fresh(p.sym); if (x && p.cut === undefined && +p.level > 0) p.cut = r2((p.dir === 1 ? Math.min(p.level, x.price) : Math.max(p.level, x.price)) - p.dir * K.PAST);
        let reason = null; const px = q.bid;
        if (p.manual) reason = 'manual';
        else if (!stale && armed && q.bid <= floor + 1e-9) reason = 'locked';
        else if (!stale && x && p.cut !== undefined && (x.price - p.cut) * p.dir <= 1e-9) reason = 'level lost';
        else if (!stale && q.bid <= p.entryAsk * (1 - K.STOP) + 1e-9) reason = 'stop';
        else if ((!armed && held >= K.HOLD_MS) || d.minOf(now) >= K.LATE) reason = 'time';
        if (!reason) continue;
        const pnl = r2((px - p.entryAsk) * 100);
        k.trades.push({ sym: p.sym, type: p.type, strike: p.strike, exp: p.exp, qty: 1, entryT: new Date(p.t0).toISOString(), entryAsk: p.entryAsk, exitT: new Date(now).toISOString(), exitBid: px, exitAsk: q.ask, pnl, mktPnl: r2((q.bid - p.signalAsk) * 100), peakBid: p.peak, reason, inst: p.inst, trig: 'auto3', v: K.VER, kind: p.kind, level: p.level, cut: p.cut, exitQAge: q.age });
        k.pnl = r2(k.pnl + pnl); k.open = k.open.filter(x => x !== p); lastDone = now;
      }
      for (const m of waiting) { const q = quote(m.inst); if (q && q.bid >= 0 && now - m.t >= K.HOLD_MS) m.mktPnl = r2((q.bid - m.signalAsk) * 100); else if (now - m.t > 600000) m.mktPnl = null; }
      d.save();
    } finally { busy = false; }
  }

  return { onFeed, gate, wallExit, tick, feedAge: () => feed.at ? d.now() - feed.at : null, pending: () => pending };
}
module.exports = { K, SYMS, book, sideOf, agrees, stack, create };
