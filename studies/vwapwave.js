/* VWAP Wave strategy engine (bt55, docs/vwap-wave-study-spec.md; James 2026-12-07: "Build this strategy and package it for Claude code").
   PURE FUNCTIONS ONLY: no network, files, orders or server state. Used by studies/study_vwap_wave.js and test/vwap_wave.test.js; a later shadow book could import the same rules.
   A 1-minute bar is { m, o, h, l, c, v } where m = minute of the ET day the bar STARTS (570 = 09:30). A 5-minute slot k covers 570+5k .. 574+5k. */
'use strict';
const OPEN = 570, SLOTS = 78, FIRST_SLOT = 6, LAST_SLOT = 65, FLAT_MIN = 954, STOP_BUF = 0.02, MIN_MINUTES = 380;
const FROZEN = Object.freeze({ k: 1.0, accept: 3, minRR: 1.0, delta: 0.05, insideNeed: 5, insideOf: 6, exitInside: 6 });
// SIP sale-condition codes that are not a regular-way print at the market price at that moment.
const BAD_CONDITIONS = new Set(['B', 'C', 'G', 'H', 'M', 'N', 'P', 'Q', 'R', 'T', 'U', 'V', 'W', 'Z', '4', '6', '7', '9', 'O']);

/* Builds the 5-minute bars with VWAP and bands as of each bar's close. A slot with no 1-minute bar is null. */
function build(mins, k) {
  const slots = new Array(SLOTS).fill(null);
  let pv = 0, vv = 0, ppv = 0;
  for (const b of mins) {
    const s = Math.floor((b.m - OPEN) / 5); if (s < 0 || s >= SLOTS) continue;
    const tp = (b.h + b.l + b.c) / 3; pv += tp * b.v; vv += b.v; ppv += tp * tp * b.v;
    let x = slots[s];
    if (!x) x = slots[s] = { o: b.o, h: b.h, l: b.l, c: b.c };
    else { x.h = Math.max(x.h, b.h); x.l = Math.min(x.l, b.l); x.c = b.c; }
    if (vv > 0) { const vwap = pv / vv, sd = Math.sqrt(Math.max(0, ppv / vv - vwap * vwap)); x.vwap = vwap; x.up = vwap + k * sd; x.lo = vwap - k * sd; }
  }
  return slots;
}

/* regimes[t] = the regime in force BEFORE slot t closed: 'up', 'down', 'balance' or null. Uses only slots < t. */
function regimes(b5, P) {
  const out = []; let disc = 0, above = 0, below = 0, inside = 0; const hist = [];
  for (let t = 0; t < SLOTS; t++) {
    const recent = hist.slice(-P.insideOf);
    out.push(disc === 1 ? 'up' : disc === -1 ? 'down' : recent.length === P.insideOf && recent.filter(Boolean).length >= P.insideNeed ? 'balance' : null);
    const x = b5[t];
    if (!x || x.vwap === undefined) { above = below = inside = 0; hist.push(false); continue; }
    const isAbove = x.c > x.up, isBelow = x.c < x.lo, isIn = !isAbove && !isBelow;
    above = isAbove ? above + 1 : 0; below = isBelow ? below + 1 : 0; inside = isIn ? inside + 1 : 0; hist.push(isIn);
    if (disc === 1 && (x.c < x.vwap || inside >= P.exitInside)) disc = 0;
    if (disc === -1 && (x.c > x.vwap || inside >= P.exitInside)) disc = 0;
    if (above >= P.accept) disc = 1;
    if (below >= P.accept) disc = -1;
  }
  return out;
}

/* Steps 2 and 3 on slot t. Returns { side, setup, level } or null. */
function rejection(b5, reg, t) {
  const x = b5[t], p = b5[t - 1], r = reg[t];
  if (!x || !p || p.vwap === undefined || !r) return null;
  const red = x.c < x.o, green = x.c > x.o;
  if (r === 'balance') {
    const s = x.h >= p.up && x.c < p.up && red, l = x.l <= p.lo && x.c > p.lo && green;
    if (s === l) return null;
    return s ? { side: -1, setup: 'balance', level: 'upper' } : { side: 1, setup: 'balance', level: 'lower' };
  }
  if (r === 'up') {
    if (x.l <= p.vwap) return x.c > p.vwap && green ? { side: 1, setup: 'trend', level: 'vwap' } : null;
    return x.l <= p.up && x.c > p.up && green ? { side: 1, setup: 'trend', level: 'upper' } : null;
  }
  if (x.h >= p.vwap) return x.c < p.vwap && red ? { side: -1, setup: 'trend', level: 'vwap' } : null;
  return x.h >= p.lo && x.c < p.lo && red ? { side: -1, setup: 'trend', level: 'lower' } : null;
}

/* All price-only signals of a session, with stop and target fixed from data up to the signal bar's close. */
function signals(mins, P) {
  const b5 = build(mins, P.k), reg = regimes(b5, P), out = [];
  let hi = -Infinity, lo = Infinity;
  for (let t = 0; t < SLOTS; t++) {
    const x = b5[t]; if (x) { hi = Math.max(hi, x.h); lo = Math.min(lo, x.l); }
    if (t < FIRST_SLOT || t > LAST_SLOT) continue;
    const r = rejection(b5, reg, t); if (!r) continue;
    const stop = Math.round((r.side === 1 ? x.l - STOP_BUF : x.h + STOP_BUF) * 100) / 100;
    const target = r.setup === 'balance' ? x.vwap : r.side === 1 ? hi : lo;
    out.push(Object.assign({ t, stop, target, barOpen: x.o }, r));
  }
  return out;
}

/* Fills from the 1-minute bar at index i: exit by stop, target or the flat minute. Stop first if both. */
function walk(mins, i, side, stop, target) {
  const entry = mins[i].o;
  let last = null;
  for (let j = i; j < mins.length && mins[j].m <= FLAT_MIN; j++) {
    const b = mins[j]; last = b;
    if (side === 1 ? b.o <= stop : b.o >= stop) return { exit: b.o, why: 'stop', exitMin: b.m };
    if (side === 1 ? b.l <= stop : b.h >= stop) return { exit: stop, why: 'stop', exitMin: b.m };
    if (side === 1 ? b.h >= target : b.l <= target) return { exit: target, why: 'target', exitMin: b.m };
  }
  return last ? { exit: last.c, why: 'flat', exitMin: last.m } : { exit: entry, why: 'flat', exitMin: mins[i].m };
}

const firstIdxAtOrAfter = (mins, m) => { for (let i = 0; i < mins.length; i++) if (mins[i].m >= m) return i; return -1; };

/* One signal -> trade, or { skip } if the entry is past stop or target or the reward is too small. */
function trade(mins, sig, P) {
  const i = firstIdxAtOrAfter(mins, OPEN + 5 * (sig.t + 1));
  if (i < 0 || mins[i].m > FLAT_MIN) return { skip: 'noEntryBar' };
  const entry = mins[i].o, risk = (entry - sig.stop) * sig.side, reward = (sig.target - entry) * sig.side;
  if (!(risk > 0) || !(reward > 0)) return { skip: 'gapped' };
  if (reward < P.minRR * risk - 1e-9) return { skip: 'reward' };
  const w = walk(mins, i, sig.side, sig.stop, sig.target);
  return { t: sig.t, side: sig.side, setup: sig.setup, level: sig.level, entryMin: mins[i].m, entry, stop: sig.stop, target: sig.target, risk, reward, rr: reward / risk,
    exit: w.exit, why: w.why, exitMin: w.exitMin, pnl: (w.exit - entry) * sig.side, R: (w.exit - entry) * sig.side / risk };
}

/* Tick-rule delta of one 5-minute bar. trades: [{ p, s, c: [codes] }] oldest first. */
function delta(trades, barOpen) {
  let prev = barOpen, sign = 0, buy = 0, sell = 0, bigBuy = 0, bigSell = 0, n = 0;
  for (const x of trades) {
    if ((x.c || []).some(c => BAD_CONDITIONS.has(c))) continue;
    if (!(x.p > 0) || !(x.s > 0)) continue;
    if (x.p > prev) sign = 1; else if (x.p < prev) sign = -1;
    prev = x.p; n++;
    if (sign === 1) { buy += x.s; if (x.s >= 1000) bigBuy += x.s; } else if (sign === -1) { sell += x.s; if (x.s >= 1000) bigSell += x.s; }
  }
  const ratio = (a, b) => a + b > 0 ? (a - b) / (a + b) : null;
  return { n, ratio: ratio(buy, sell), bigRatio: ratio(bigBuy, bigSell) };
}

/* One session, both arms. flowOf(slot) returns delta() output, or undefined when arm C is not wanted. */
function session(mins, P, flowOf) {
  const sigs = signals(mins, P);
  const run = filter => {
    const trades = [], skips = {}; let busyUntil = -1;
    for (const s of sigs) {
      if (OPEN + 5 * (s.t + 1) <= busyUntil) { skips.inTrade = (skips.inTrade || 0) + 1; continue; }
      const f = filter ? filter(s) : null;
      if (filter && !f) { skips.flow = (skips.flow || 0) + 1; continue; }
      const tr = trade(mins, s, P);
      if (tr.skip) { skips[tr.skip] = (skips[tr.skip] || 0) + 1; continue; }
      if (f) { tr.deltaRatio = f.ratio; tr.bigRatio = f.bigRatio; }
      busyUntil = tr.exitMin; trades.push(tr);
    }
    return { trades, skips };
  };
  const flow = flowOf && (s => { const d = flowOf(s.t); if (!d) throw new Error('missing order flow for slot ' + s.t); return d.ratio !== null && d.ratio * s.side >= P.delta - 1e-12 ? d : null; });
  return { signals: sigs, B: run(null), C: flow ? run(flow) : null };
}

module.exports = { build, regimes, rejection, signals, walk, trade, delta, session, firstIdxAtOrAfter, FROZEN, BAD_CONDITIONS,
  CONST: { OPEN, SLOTS, FIRST_SLOT, LAST_SLOT, FLAT_MIN, STOP_BUF, MIN_MINUTES } };
