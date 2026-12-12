/* EXHAUSTION book (James 2026-12-11: "build this strategy out. exhaustion", reel instagram.com/reel/Dg0wx7iCSES, spec docs/exhaustion-spec.md).
   PAPER ONLY, SIMULATED FILLS. No broker order of any kind. Deterministic code. Everything outside comes in through `d`.
   What the reel shows (frames only, no audio, no captions; the full guide is sent by DM): a 5 minute chart with a 9 EMA on the close and a second smooth line that resets at the session start (read as VWAP),
   a long run of candles away from both lines, a circled rejection candle with a long wick at the end of it, and the words "Enter on the BREAK of the candle"; the mirror image after a flush. The second reel labels the slow line VWAP. Everything with a number below is OUR choice (marked P in the spec), not his.
   analyze(bars) is a pure function: it reads COMPLETED 1-minute bars { min, o, h, l, c, v } of one ET day in order, groups them into 5 minute bars, and never looks ahead. */
'use strict';
const K = Object.freeze({
  BAR: 5, OPEN: 570, FIRST_END: 615, LAST_SETUP: 870, LAST_ENTRY: 900, EXIT: 930, EMA_N: 9, RUN_N: 8, RUN_MIN: 6, WICK: 0.5, VOL_MULT: 1.5,
  STRETCH_VWAP: 0.003, STRETCH_EMA: 0.0015, TICK: 0.01, STOP_BUF: 0.01, STOP_MAX: 0.003, MIN_RR: 1.5, ENTRY_MIN: 15, CHASE: 0.25,
  ITM: 1, SPREAD: 0.02, FILL_MS: 10000, FRESH_MS: 15000, STALE_MS: 180000, PX_MS: 20000, PSTOP: 0.35, MAX_DAY: 2, LOSS: -150
});
const SYMS = ['SPY', 'QQQ'];
const r2 = v => Math.round(v * 100) / 100, r3 = v => Math.round(v * 1000) / 1000, r4 = v => Math.round(v * 10000) / 10000;
const book = r => { const k = r.exhk = r.exhk || { open: [], trades: [], pnl: 0, done: {}, st: {} }; k.missed = k.missed || []; k.notes = k.notes || []; k.done = k.done || {}; k.st = k.st || {}; return k; };

/* 1-minute bars -> completed 5 minute bars with the session VWAP and the 9 EMA of the closes at the end of each.
   A 5 minute bar is complete once a bar of the next one exists. Volume missing or zero everywhere: every minute weighs the same. */
function bars5(all, opt) {
  const o = Object.assign({}, K, opt || {}), src = (all || []).filter(b => b && b.h > 0 && b.l > 0 && b.c > 0 && b.min >= o.OPEN).slice().sort((a, b) => a.min - b.min);
  if (!src.length) return [];
  const anyV = src.some(b => b.v > 0), out = [];
  let pv = 0, vv = 0, cur = null, ema = null;
  const close = () => {
    if (!cur) return;
    cur.vwap = vv > 0 ? pv / vv : cur.c;
    out.push(cur);
    const n = out.length, a = 2 / (o.EMA_N + 1);
    if (n === o.EMA_N) ema = out.reduce((s, x) => s + x.c, 0) / o.EMA_N; // seed: simple average of the first 9 closes
    else if (n > o.EMA_N) ema = cur.c * a + ema * (1 - a);
    cur.ema = n >= o.EMA_N ? ema : null;
  };
  for (const b of src) {
    const s = b.min - ((b.min - o.OPEN) % o.BAR);
    if (!cur || cur.s !== s) { close(); cur = { s, o: b.o > 0 ? b.o : b.c, h: b.h, l: b.l, c: b.c, v: 0 }; } // a group closes only when a bar of a later group arrives, so the newest group is never returned
    else { cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; }
    cur.v += b.v > 0 ? b.v : 0;
    const w = anyV ? (b.v > 0 ? b.v : 0) : 1; pv += (b.h + b.l + b.c) / 3 * w; vv += w; // added after close(), so a group's VWAP covers up to its own last minute
  }
  return out;
}

/* Setup, read from two reels (frames only): a long run of candles in one direction, far from the 9 EMA and the VWAP; then a rejection candle X at the end of the run
   (a small body with a long wick on the far side); enter on the BREAK of X's low (short) or X's high (long); stop just past X's wick; target back at the VWAP.
   Short: at least RUN_MIN of the RUN_N bars before X closed up, the bar before X closed above both lines, X's high is at least STRETCH_VWAP above the VWAP and STRETCH_EMA above the 9 EMA,
   X's upper wick is at least WICK of its range, and X's volume is at least VOL_MULT times the average of the run ("trapped volume"; a pullback has small candles and no volume spike). Long: the mirror. Every number is ours (P in the spec), the reels do not state any. */
function setups(b5, opt) {
  const o = Object.assign({}, K, opt || {}), out = [];
  for (let i = o.RUN_N; i < b5.length; i++) {
    const X = b5[i], end = X.s + o.BAR; if (!(X.ema > 0) || end < o.FIRST_END || X.s > o.LAST_SETUP) continue;
    const prev = b5[i - 1], run = b5.slice(i - o.RUN_N, i), range = X.h - X.l; if (!(range > 0)) continue;
    for (const dir of [-1, 1]) {
      const wick = dir === -1 ? X.h - Math.max(X.o, X.c) : Math.min(X.o, X.c) - X.l;
      if (wick / range < o.WICK - 1e-12) continue;
      const avgV = run.reduce((a, x) => a + x.v, 0) / run.length; if (o.VOL_MULT > 0 && !(avgV > 0 && X.v >= o.VOL_MULT * avgV - 1e-9)) continue; // trapped volume: the turn candle trades a spike of volume; no volume data, no trade
      if (run.filter(x => dir === -1 ? x.c > x.o : x.c < x.o).length < o.RUN_MIN) continue;
      if (dir === -1 ? !(prev.c > X.ema && prev.c > X.vwap) : !(prev.c < X.ema && prev.c < X.vwap)) continue;
      if (dir === -1 ? !((X.h - X.vwap) / X.vwap >= o.STRETCH_VWAP - 1e-12 && (X.h - X.ema) / X.ema >= o.STRETCH_EMA - 1e-12) : !((X.vwap - X.l) / X.vwap >= o.STRETCH_VWAP - 1e-12 && (X.ema - X.l) / X.ema >= o.STRETCH_EMA - 1e-12)) continue;
      const S = dir === -1 ? X.h : X.l, edge = dir === -1 ? X.l : X.h, stop = dir === -1 ? S + o.STOP_BUF : S - o.STOP_BUF, target = X.vwap;
      const risk = dir === -1 ? stop - edge : edge - stop, reward = dir === -1 ? edge - target : target - edge;
      const sig = { dir, S: r2(S), edge: r2(edge), stop: r2(stop), target: r2(target), risk: r3(risk), reward: r3(reward), eMin: X.s, vwap: r2(X.vwap), ema: r2(X.ema), deadline: Math.min(end + o.ENTRY_MIN - 1, o.LAST_ENTRY - 1) };
      if (!(risk > 0)) { out.push({ i, sig, bad: 'no room for a stop' }); continue; }
      if (risk / edge > o.STOP_MAX + 1e-12) { out.push({ i, sig, bad: 'the stop is ' + r3(risk) + ' away, over 0.30% of price' }); continue; }
      if (!(reward > 0) || reward / risk < o.MIN_RR - 1e-9) { out.push({ i, sig, bad: 'reward over risk ' + r2(Math.max(0, reward) / risk) + ' is under ' + o.MIN_RR }); continue; }
      out.push({ i, sig });
    }
  }
  return out;
}

/* stage: wait (before the first bar can finish), watching (no usable setup), ready (sig: waiting for the break), nosetup (final, the day is over for entries).
   The newest usable setup whose entry window is still open wins; older ones are never traded after a newer one appears. */
function analyze(all, opt) {
  const o = Object.assign({}, K, opt || {}), src = (all || []).filter(b => b && b.h > 0);
  const last = src.length ? Math.max(...src.map(b => b.min)) : -1;
  if (last < o.FIRST_END) return { stage: 'wait' };
  const b5 = bars5(src, o), all5 = setups(b5, o), good = all5.filter(x => !x.bad), skipped = all5.filter(x => x.bad);
  const inWindow = good.filter(x => last <= x.sig.deadline);
  /* a setup dies when price trades through its stop (past the wick) after the turn candle completed: the reel enters only on the break, with the wick still intact */
  const hit = x => src.some(b => b.min >= x.sig.eMin + o.BAR && (x.sig.dir === -1 ? b.h >= x.sig.stop - 1e-9 : b.l <= x.sig.stop + 1e-9));
  const open = inWindow.filter(x => !hit(x));
  if (open.length) { const x = open[open.length - 1]; return { stage: 'ready', sig: x.sig, n: good.length }; }
  const why = inWindow.length ? 'stop hit before the break' : skipped.length ? skipped[skipped.length - 1].bad : '';
  return { stage: last >= o.LAST_ENTRY - 1 ? 'nosetup' : 'watching', why, n: good.length };
}
const FINAL = new Set(['nosetup']);
/* the live price has broken the edge, has not run more than CHASE x the risk past it, and is not already past the stop or the target */
const touched = (sig, p, chase) => { const c = chase === undefined ? K.CHASE : chase; return sig.dir === -1 ? p <= sig.edge + 1e-9 && p >= sig.edge - c * sig.risk - 1e-9 && p < sig.stop && p > sig.target : p >= sig.edge - 1e-9 && p <= sig.edge + c * sig.risk + 1e-9 && p > sig.stop && p < sig.target; };

function create(d) { // d: { now, rec, save, minOf, on(r) -> why|null, bars(sym) -> today's completed 1-minute bars, price(sym) -> {p,t}|null, pick, quotes, logSignal }
  let busy = false;
  const pending = {};
  const note = (k, text) => { const last = k.notes[k.notes.length - 1]; if (last && last.text === text) { last.t = d.now(); return; } k.notes.push({ t: d.now(), text }); if (k.notes.length > 20) k.notes.shift(); };
  const gate = (r, k) => d.on(r) || (k.pnl <= K.LOSS ? 'daily loss limit' : null) || (k.trades.length + k.open.length + Object.keys(pending).length >= K.MAX_DAY ? 'daily trade limit' : null);

  async function look(r, k, now) {
    const m = d.minOf(now);
    for (const sym of SYMS) {
      if (k.done[sym] || pending[sym] || k.open.some(p => p.sym === sym)) continue;
      const bars = d.bars(sym); if (!bars || !bars.length) continue;
      const a = analyze(bars), s = { stage: a.stage, why: a.why || '', dir: a.sig && a.sig.dir, edge: a.sig && a.sig.edge, stop: a.sig && a.sig.stop, target: a.sig && a.sig.target, eMin: a.sig && a.sig.eMin };
      if (JSON.stringify(k.st[sym]) !== JSON.stringify(s)) { k.st[sym] = s; d.save(); }
      if (FINAL.has(a.stage)) { k.done[sym] = 'no usable setup today' + (a.why ? ': ' + a.why : ''); note(k, sym + ': ' + k.done[sym]); d.save(); continue; }
      if (a.stage !== 'ready') continue;
      const sig = a.sig, dir = sig.dir, tag = sym + ' ' + (dir === 1 ? 'call' : 'put');
      if (m > sig.deadline || gate(r, k)) continue;
      const q = d.price(sym); if (!q || now - q.t > K.PX_MS || !touched(sig, q.p)) continue;
      let pk; try { pk = await d.pick(sym, dir, q.p - dir * K.ITM, Infinity /* no price cap while paper testing, as the other books */); } catch (e) { pk = { why: 'could not load option data' }; }
      if (pk.why) { note(k, tag + ': skipped, ' + pk.why); continue; }
      if (pk.exp !== r.day) { note(k, tag + ': skipped, no same-day option'); continue; }
      if (pk.ask - pk.bid > K.SPREAD + 1e-9) { note(k, tag + ': skipped, bid-ask over 2 cents'); continue; }
      if (d.rec() !== r || gate(r, k) || k.done[sym]) continue;
      k.done[sym] = 'taken'; // one trade per symbol per day
      pending[sym] = { r, sym, dir, sig, u: q.p, inst: pk.inst, type: pk.type, strike: pk.strike, exp: pk.exp, t: d.now(), ask: pk.ask, limit: Math.floor((pk.ask + pk.bid) / 2 * 100 + 1e-6) / 100 };
      d.save();
    }
  }

  /* about every 2 s: looks for the break of a ready setup, fills the pending order, manages the open trades */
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
          k.open.push({ book: 'exh', sym: o.sym, dir: o.dir, type: o.type, strike: o.strike, exp: o.exp, inst: o.inst, qty: 1, t0: n2, entryAsk: o.limit, signalAsk: o.ask, uEntry: o.u, edge: s.edge, stopU: s.stop, targetU: s.target, S: s.S, vwap: s.vwap, rr: r2(s.reward / s.risk), live: { bid: q.bid, ask: q.ask, t: n2 } });
          delete pending[o.sym]; note(k, o.sym + ' ' + o.type + ': bought at the limit');
          d.logSignal(o.sym, { dir: o.dir, trig: 'exh' }, null, 'entered', 'exhaustion 1x ' + o.type + ' ' + o.strike + ' @ limit $' + o.limit.toFixed(2) + ' (break of ' + s.edge + ', stop ' + s.stop + ', target ' + s.target + ')');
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
        k.trades.push({ sym: p.sym, type: p.type, strike: p.strike, exp: p.exp, qty: 1, entryT: new Date(p.t0).toISOString(), entryAsk: p.entryAsk, signalAsk: p.signalAsk, exitT: new Date(n2).toISOString(), exitBid: q.bid, exitAsk: q.ask, pnl, mktPnl: r2((q.bid - p.signalAsk) * 100), peakBid: p.peak, reason, inst: p.inst, trig: 'exh', S: p.S, vwap: p.vwap, edge: p.edge, stopU: p.stopU, targetU: p.targetU, rr: p.rr, uEntry: p.uEntry, uExit: uOk ? u.p : null });
        k.pnl = r2(k.pnl + pnl); k.open = k.open.filter(x => x !== p);
      }
      for (const m of due) { const q = quote(m.inst); if (q && q.bid >= 0 && n2 - m.t >= 120000) m.mktPnl = r2((q.bid - m.signalAsk) * 100); else if (n2 - m.t > 600000) m.mktPnl = null; }
      d.save();
    } finally { busy = false; }
  }
  /* true while a ready setup waits for its break or a trade is open: the server then reads the live price itself if the book feed has none */
  const wants = () => { const r = d.rec(), k = r && r.exhk; return !!k && (k.open.length > 0 || Object.keys(pending).length > 0 || SYMS.some(s => !k.done[s] && k.st[s] && k.st[s].stage === 'ready')); };
  return { tick, wants, pending: sym => pending[sym] || null };
}
module.exports = { K, SYMS, book, bars5, setups, analyze, touched, FINAL, create, r4 };
