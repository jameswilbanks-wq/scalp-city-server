/* 9AM book (James 2026-12-09: "build this strategy out for us to create a new book called 9am", docs/9am-spec-DRAFT.md, study docs/am9-study-spec.md).
   PAPER ONLY, SIMULATED FILLS. No broker order of any kind. Deterministic code. Everything outside comes in through `d`.
   analyze(bars, opt) is a pure function, shared with the study: it reads COMPLETED 1-minute bars { min, h, l, c } (minute of the ET day the bar starts) in order and never looks ahead,
   so the answer for a day so far is the same prefix of the answer for the whole day. Our reading of a reel: the first-hour candle's high and low, a sweep of one side that closes back
   inside, a displacement candle through the swing, entry on the pullback into the gap. Untested: forward paper is the only evidence. */
'use strict';
const K = Object.freeze({
  CAND_FROM: 570, CAND_TO: 629, MIN_BARS: 55, RANGE_MIN: 0.0015, RANGE_MAX: 0.008, TICK: 0.01, RETURN_MIN: 5, DISP_MIN: 15, ENTRY_MIN: 15, LAST_SWEEP: 719, LAST_ENTRY: 720, EXIT: 780,
  STOP_BUF: 0.02, STOP_MAX: 0.003, MIN_RR: 1.5, TARGET_FRAC: 1,
  ITM: 1, SPREAD: 0.02, PREM: 400, FILL_MS: 10000, FRESH_MS: 15000, STALE_MS: 180000, PX_MS: 20000, PSTOP: 0.35, MAX_DAY: 2, LOSS: -150
});
const SYMS = ['SPY', 'QQQ'];
const r2 = v => Math.round(v * 100) / 100, r3 = v => Math.round(v * 1000) / 1000;
const book = r => { const k = r.am9k = r.am9k || { open: [], trades: [], pnl: 0, done: {}, st: {} }; k.missed = k.missed || []; k.notes = k.notes || []; k.done = k.done || {}; k.st = k.st || {}; return k; };

/* The edge is the near side of the gap, or the middle of the displacement bar when there is no gap (opt.MID_ONLY: always the middle, a study arm).
   stage: wait (candle not complete), incomplete, skip (final, why), watching (no sweep yet), nosweep (final), swept (waiting for displacement or the next bar),
   expired (final), toofar / norr (final: zone found but the trade is not allowed), ready (sig). */
function analyze(all, opt) {
  const o = Object.assign({}, K, opt || {}), bars = (all || []).filter(b => b && b.h > 0).slice().sort((a, b) => a.min - b.min);
  const cand = bars.filter(b => b.min >= o.CAND_FROM && b.min <= o.CAND_TO), last = bars.length ? bars[bars.length - 1].min : -1;
  if (last < o.CAND_TO) return { stage: 'wait' };
  if (cand.length < o.MIN_BARS) return { stage: 'incomplete', n: cand.length };
  const H = Math.max(...cand.map(b => b.h)), L = Math.min(...cand.map(b => b.l)), ref = cand[cand.length - 1].c, base = { H, L }, pct = (H - L) / ref;
  if (!(pct >= o.RANGE_MIN - 1e-12 && pct <= o.RANGE_MAX + 1e-12)) return Object.assign(base, { stage: 'skip', why: 'range ' + r3(pct * 100) + '% of price is outside 0.15% to 0.80%' });
  /* sweep: a bar at least 1c beyond a level that closes back inside it within RETURN_MIN minutes (start bar included). Staying beyond for that long kills that side for the day. */
  const pend = { high: null, low: null }, dead = { high: false, low: false };
  let sw = null, ki = -1;
  for (let i = 0; i < bars.length && !sw; i++) {
    const b = bars[i]; if (b.min <= o.CAND_TO) continue;
    if (b.min > o.LAST_SWEEP) break;
    for (const side of ['high', 'low']) {
      if (dead[side] || sw) continue;
      const hi = side === 'high', beyond = hi ? b.h >= H + o.TICK - 1e-9 : b.l <= L - o.TICK + 1e-9, back = hi ? b.c <= H + 1e-9 : b.c >= L - 1e-9;
      if (!pend[side] && beyond) pend[side] = { min0: b.min, S: hi ? b.h : b.l };
      else if (pend[side]) pend[side].S = hi ? Math.max(pend[side].S, b.h) : Math.min(pend[side].S, b.l);
      const p = pend[side]; if (!p) continue;
      if (back) { sw = { side, S: p.S, ret: b }; ki = i; }
      else if (b.min >= p.min0 + o.RETURN_MIN - 1) { pend[side] = null; dead[side] = true; }
    }
  }
  if (!sw) return Object.assign(base, { stage: (last >= o.LAST_SWEEP || (dead.high && dead.low)) ? 'nosweep' : 'watching' });
  const dir = sw.side === 'high' ? -1 : 1, three = bars.slice(Math.max(0, ki - 2), ki + 1), swing = dir === -1 ? Math.min(...three.map(b => b.l)) : Math.max(...three.map(b => b.h));
  const sweep = Object.assign({}, base, { dir, side: sw.side, S: sw.S, retMin: sw.ret.min, swing });
  /* displacement: the first bar within DISP_MIN minutes of the return bar that closes through the swing */
  let j = -1;
  for (let i = ki + 1; i < bars.length; i++) { const b = bars[i]; if (b.min > sw.ret.min + o.DISP_MIN) break; if (dir === -1 ? b.c < swing - 1e-9 : b.c > swing + 1e-9) { j = i; break; } }
  if (j < 0) return Object.assign(sweep, { stage: last > sw.ret.min + o.DISP_MIN ? 'expired' : 'swept', why: 'no displacement' });
  const A = bars[j - 1], D = bars[j], C = bars[j + 1];
  if (!C) return Object.assign(sweep, { stage: 'swept', dMin: D.min, why: 'waiting for the next bar' });
  const gap = dir === -1 ? A.l > C.h + 1e-9 : A.h < C.l - 1e-9, useGap = gap && !o.MID_ONLY, edge = useGap ? (dir === -1 ? C.h : C.l) : (D.h + D.l) / 2;
  const kind = useGap ? 'fvg' : 'mid', stop = dir === -1 ? sw.S + o.STOP_BUF : sw.S - o.STOP_BUF;
  const full = dir === -1 ? edge - L : H - edge, target = dir === -1 ? edge - full * o.TARGET_FRAC : edge + full * o.TARGET_FRAC;
  const risk = dir === -1 ? stop - edge : edge - stop, reward = dir === -1 ? edge - target : target - edge; // both positive for a sane trade
  const sig = { dir, side: sw.side, H, L, S: sw.S, swing, kind, edge: r2(edge), stop: r2(stop), target: r2(target), risk: r3(risk), reward: r3(reward), dMin: D.min, cMin: C.min, deadline: Math.min(D.min + o.ENTRY_MIN, o.LAST_ENTRY - 1), retMin: sw.ret.min };
  if (!(risk > 0) || risk / edge > o.STOP_MAX + 1e-12) return Object.assign(sweep, { stage: 'toofar', sig, why: 'the stop is ' + r3(risk) + ' away, over 0.30% of price' });
  if (!(full > 0) || full / risk < o.MIN_RR - 1e-9) return Object.assign(sweep, { stage: 'norr', sig, why: 'reward over risk ' + r2(full / risk) + ' is under ' + o.MIN_RR }); // measured to the other side of the range even when a study arm takes profit sooner
  return Object.assign(sweep, { stage: 'ready', sig });
}
const FINAL = new Set(['skip', 'nosweep', 'expired', 'toofar', 'norr']);
/* has the live price reached the entry edge without already being past the stop or the target */
const touched = (sig, p) => sig.dir === -1 ? p >= sig.edge - 1e-9 && p < sig.stop && p > sig.target : p <= sig.edge + 1e-9 && p > sig.stop && p < sig.target;

function create(d) { // d: { now, rec, save, minOf, on(r) -> why|null, bars(sym) -> today's completed bars, price(sym) -> {p,t}|null, pick, quotes, logSignal }
  let busy = false;
  const pending = {};
  const note = (k, text) => { const last = k.notes[k.notes.length - 1]; if (last && last.text === text) { last.t = d.now(); return; } k.notes.push({ t: d.now(), text }); if (k.notes.length > 20) k.notes.shift(); };
  const gate = (r, k) => d.on(r) || (k.pnl <= K.LOSS ? 'daily loss limit' : null) || (k.trades.length + k.open.length + Object.keys(pending).length >= K.MAX_DAY ? 'daily trade limit' : null);

  async function look(r, k, now) {
    const m = d.minOf(now);
    for (const sym of SYMS) {
      if (k.done[sym] || pending[sym] || k.open.some(p => p.sym === sym)) continue;
      const bars = d.bars(sym); if (!bars || !bars.length) continue;
      const a = analyze(bars), s = { stage: a.stage, why: a.why || '', H: a.H, L: a.L, dir: a.dir, edge: a.sig && a.sig.edge, stop: a.sig && a.sig.stop, target: a.sig && a.sig.target };
      if (JSON.stringify(k.st[sym]) !== JSON.stringify(s)) { k.st[sym] = s; d.save(); }
      if (FINAL.has(a.stage)) { k.done[sym] = a.stage + (a.why ? ': ' + a.why : ''); note(k, sym + ': no trade today, ' + k.done[sym]); d.save(); continue; }
      if (a.stage !== 'ready') continue;
      const sig = a.sig, dir = sig.dir, tag = sym + ' ' + (dir === 1 ? 'call' : 'put');
      if (m > sig.deadline) { k.done[sym] = 'the zone was not retested in time'; note(k, tag + ': no trade, ' + k.done[sym]); d.save(); continue; }
      if (gate(r, k)) continue;
      const q = d.price(sym); if (!q || now - q.t > K.PX_MS || !touched(sig, q.p)) continue;
      let pk; try { pk = await d.pick(sym, dir, q.p - dir * K.ITM, Infinity /* James 2026-12-10: no price cap while paper testing */); } catch (e) { pk = { why: 'could not load option data' }; }
      if (pk.why) { note(k, tag + ': skipped, ' + pk.why); continue; }
      if (pk.exp !== r.day) { note(k, tag + ': skipped, no same-day option'); continue; }
      if (pk.ask - pk.bid > K.SPREAD + 1e-9) { note(k, tag + ': skipped, bid-ask over 2 cents'); continue; }
      const t = d.now(); if (d.rec() !== r || gate(r, k) || k.done[sym]) continue;
      k.done[sym] = 'taken'; // one per symbol per day, taken or skipped
      pending[sym] = { r, sym, dir, sig, u: q.p, inst: pk.inst, type: pk.type, strike: pk.strike, exp: pk.exp, t, ask: pk.ask, limit: Math.floor((pk.ask + pk.bid) / 2 * 100 + 1e-6) / 100 };
      d.save();
    }
  }

  /* about every 2 s: looks for a retest of a ready zone, fills the pending order, manages the open trades */
  async function tick() {
    const r = d.rec(); if (!r || busy) return;
    for (const s of Object.keys(pending)) if (pending[s].r !== r) delete pending[s];
    busy = true;
    try {
      const k = book(r), now = d.now();
      await look(r, k, now);
      const waiting = Object.values(pending), due = k.missed.filter(m => m.mktPnl === undefined);
      if (!waiting.length && !k.open.length && !due.length) return;
      const by = await d.quotes([...waiting.map(o => o.inst), ...k.open.map(p => p.inst), ...due.map(m => m.inst)].filter(Boolean)), n2 = d.now();
      const quote = inst => { const q = by[inst]; if (!q) return null; return { bid: +q.bid_price, ask: +q.ask_price, age: q.updated_at ? n2 - Date.parse(q.updated_at) : null }; };
      for (const o of waiting) {
        const q = quote(o.inst), good = q && q.ask > 0 && (q.age === null || q.age <= K.FRESH_MS);
        if (d.on(r)) { delete pending[o.sym]; continue; }
        if (good && n2 - o.t <= K.FILL_MS && q.ask <= o.limit + 1e-9) {
          const s = o.sig;
          k.open.push({ book: 'am9', sym: o.sym, dir: o.dir, type: o.type, strike: o.strike, exp: o.exp, inst: o.inst, qty: 1, t0: n2, entryAsk: o.limit, signalAsk: o.ask, uEntry: o.u, edge: s.edge, stopU: s.stop, targetU: s.target, H: s.H, L: s.L, S: s.S, kind: s.kind, rr: r2(s.reward / s.risk), live: { bid: q.bid, ask: q.ask, t: n2 } });
          delete pending[o.sym]; note(k, o.sym + ' ' + o.type + ': bought at the limit');
          d.logSignal(o.sym, { dir: o.dir, trig: 'am9' }, null, 'entered', '9am 1x ' + o.type + ' ' + o.strike + ' @ limit $' + o.limit.toFixed(2) + ' (' + s.side + ' sweep, stop ' + s.stop + ', target ' + s.target + ')');
        } else if (n2 - o.t > K.FILL_MS) {
          k.missed.push({ sym: o.sym, type: o.type, inst: o.inst, t: o.t, limit: o.limit, signalAsk: o.ask }); if (k.missed.length > 50) k.missed.shift();
          delete pending[o.sym]; note(k, o.sym + ' ' + o.type + ': not filled in 10 s, missed');
        }
      }
      for (const p of k.open.slice()) {
        const q = quote(p.inst); if (!q || !(q.bid >= 0)) continue;
        const stale = q.age !== null && q.age > K.STALE_MS, u = d.price(p.sym), uOk = !!u && n2 - u.t <= K.PX_MS;
        p.live = { bid: q.bid, ask: q.ask, t: n2, age: q.age };
        if (!stale) p.peak = Math.max(p.peak || 0, q.bid);
        let reason = null;
        if (p.manual) reason = 'manual';
        else if (uOk && (p.dir === -1 ? u.p >= p.stopU - 1e-9 : u.p <= p.stopU + 1e-9)) reason = 'stop';
        else if (uOk && (p.dir === -1 ? u.p <= p.targetU + 1e-9 : u.p >= p.targetU - 1e-9)) reason = 'target';
        else if (!stale && q.bid <= p.entryAsk * (1 - K.PSTOP) + 1e-9) reason = 'premium stop';
        else if (d.minOf(n2) >= K.EXIT) reason = 'time';
        if (!reason) continue;
        const pnl = r2((q.bid - p.entryAsk) * 100);
        k.trades.push({ sym: p.sym, type: p.type, strike: p.strike, exp: p.exp, qty: 1, entryT: new Date(p.t0).toISOString(), entryAsk: p.entryAsk, signalAsk: p.signalAsk, exitT: new Date(n2).toISOString(), exitBid: q.bid, exitAsk: q.ask, pnl, mktPnl: r2((q.bid - p.signalAsk) * 100), peakBid: p.peak, reason, inst: p.inst, trig: 'am9', kind: p.kind, H: p.H, L: p.L, S: p.S, edge: p.edge, stopU: p.stopU, targetU: p.targetU, uEntry: p.uEntry, uExit: uOk ? u.p : null, rr: p.rr, exitQAge: q.age });
        k.pnl = r2(k.pnl + pnl); k.open = k.open.filter(x => x !== p);
      }
      for (const m of due) { const q = quote(m.inst); if (q && q.bid >= 0 && n2 - m.t >= 120000) m.mktPnl = r2((q.bid - m.signalAsk) * 100); else if (n2 - m.t > 600000) m.mktPnl = null; }
      d.save();
    } finally { busy = false; }
  }
  /* true while a ready zone waits for its retest or a trade is open: the server then reads the live price itself if the book feed has none */
  const wants = () => { const r = d.rec(), k = r && r.am9k; return !!k && (k.open.length > 0 || Object.keys(pending).length > 0 || SYMS.some(s => !k.done[s] && k.st[s] && k.st[s].stage === 'ready')); };
  return { tick, wants, pending: sym => pending[sym] || null };
}
module.exports = { K, SYMS, book, analyze, touched, FINAL, create };
