/* MTZ multi-timeframe demand zone pullback, steps 1-2 ONLY (docs/mtz-demand-zone-spec.md, sections 4 and 11). RESEARCH ONLY: pure functions; no network, env, orders or kv. Never loaded by server.js.
   This file finds zones, touches, shifts and ENTRY DECISIONS. It deliberately contains no exit, return or profit calculation: nothing after the entry minute is read for a signal.
   Input: 1-minute regular-session bars, half days already removed: [{t,o,h,l,c,v,day,min}] in time order. Time key = dayIndex*10000 + ET minute; a higher-timeframe bar is usable only when its key (scheduled end) <= now. */
'use strict';
const OPEN = 570, CLOSE = 960;
const CFG = { atrN: 14, dispAtr: 1.5, dispTop: 0.25, breakN: 10, baseBack: 3, expireDays: 20, pivotW: 2, shiftMins: 60, entryFrom: 600, entryTo: 900, stopBuf: 0.0002, minRR: 1.5 };
const ARMS = { A1: { trend: false, shift: false }, A2: { trend: true, shift: false }, A3: { trend: true, shift: true }, A5: { trend: false, shift: true } };

function indexDays(bars) { const days = []; bars.forEach((b, i) => { let d = days[days.length - 1]; if (!d || d.day !== b.day) { d = { day: b.day, start: i, end: i }; days.push(d); } d.end = i; }); return days; }

/* aggregate to N-minute bars aligned to 9:30; asOf (a time key) drops bars not yet closed at that moment */
function agg(bars, days, N, asOf) {
  const out = [];
  days.forEach((D, di) => {
    let cur = null;
    for (let i = D.start; i <= D.end; i++) {
      const b = bars[i], k = Math.floor((b.min - OPEN) / N);
      if (!cur || cur.k !== k) { const s = OPEN + k * N, e = Math.min(s + N, CLOSE); cur = { k, di, day: D.day, startMin: s, endMin: e, startKey: di * 10000 + s, key: di * 10000 + e, o: b.o, h: b.h, l: b.l, c: b.c, i0: i }; out.push(cur); }
      else { if (b.h > cur.h) cur.h = b.h; if (b.l < cur.l) cur.l = b.l; cur.c = b.c; }
    }
  });
  return asOf === undefined ? out : out.filter(x => x.key <= asOf);
}

/* pivots: strictly beyond the w bars on each side; known only when the w-th bar after has closed (confKey) */
function pivots(s, w) {
  const hi = [], lo = [];
  for (let i = w; i + w < s.length; i++) {
    let H = true, L = true; for (let j = 1; j <= w; j++) { if (!(s[i].h > s[i - j].h && s[i].h > s[i + j].h)) H = false; if (!(s[i].l < s[i - j].l && s[i].l < s[i + j].l)) L = false; }
    if (H) hi.push({ i, price: s[i].h, confI: i + w, confKey: s[i + w].key }); if (L) lo.push({ i, price: s[i].l, confI: i + w, confKey: s[i + w].key });
  }
  return { hi, lo };
}
/* how many items of a time-ordered list are known at time key T (pivots use confKey, bars use key) */
function countUpTo(arr, T) { let a = 0, b = arr.length; while (a < b) { const m = (a + b) >> 1, k = arr[m].confKey !== undefined ? arr[m].confKey : arr[m].key; if (k <= T) a = m + 1; else b = m; } return a; }

/* 4h trend as known at time key T */
function trendAt(h4, pv, T) {
  const nb = countUpTo(h4, T), nh = countUpTo(pv.hi, T), nl = countUpTo(pv.lo, T);
  if (!nb || nh < 2 || nl < 2) return { ok: false, why: 'not enough pivots' };
  const last = h4[nb - 1], h1 = pv.hi[nh - 2], h2 = pv.hi[nh - 1], l1 = pv.lo[nl - 2], l2 = pv.lo[nl - 1];
  return { ok: h2.price > h1.price && l2.price > l1.price && last.c > l2.price, highs: [h1, h2], lows: [l1, l2], lastBar: nb - 1 };
}

/* Wilder ATR; atr[j] uses bars up to and including j */
function wilder(s, n) {
  const atr = new Array(s.length).fill(null); let sum = 0, a = null;
  for (let j = 0; j < s.length; j++) {
    const b = s[j], pc = j ? s[j - 1].c : null, tr = pc === null ? b.h - b.l : Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
    if (j < n) { sum += tr; if (j === n - 1) a = sum / n; } else a = (a * (n - 1) + tr) / n;
    atr[j] = a;
  }
  return atr;
}

/* is 30m bar j a displacement bar with a base? returns the zone or null. Reads only bars <= j. */
function zoneAt(m30, atr, j, cfg) {
  if (j < Math.max(cfg.breakN, cfg.atrN, cfg.baseBack)) return null;
  const b = m30[j], range = b.h - b.l, prior = atr[j - 1];
  if (!(prior > 0) || !(b.c > b.o) || !(range >= cfg.dispAtr * prior) || !(b.c >= b.h - cfg.dispTop * range)) return null;
  for (let k = j - cfg.breakN; k < j; k++) if (!(b.c > m30[k].h)) return null;
  for (let k = j - 1; k >= j - cfg.baseBack; k--) if (m30[k].c < m30[k].o) return { baseI: k, dispI: j, lo: m30[k].l, hi: m30[k].h, formDi: b.di, liveKey: b.key, atrPrior: prior, range };
  return null;
}

/* entry decision after signal bar S: next 1-minute open, window, stop, VWAP from completed minutes, reward filter */
function entryAfter(bars, days, S, refLow, cfg) {
  const D = days[S.di]; let idx = -1; for (let i = S.i0; i <= D.end; i++) if (bars[i].min >= S.endMin) { idx = i; break; }
  if (idx < 0) return { why: 'no next minute' };
  const b = bars[idx], m = b.min, at = S.di * 10000 + m, no = why => ({ why, entryKey: at }); if (m < cfg.entryFrom || m > cfg.entryTo) return no('outside 10:00-15:00');
  const entry = b.o, stop = refLow * (1 - cfg.stopBuf); if (!(entry > stop)) return no('entry at or below stop');
  let pv = 0, vv = 0; for (let i = D.start; i < idx; i++) { const q = bars[i]; pv += (q.h + q.l + q.c) / 3 * q.v; vv += q.v; }
  if (!vv) return no('no volume for VWAP');
  const vwap = pv / vv; if (!(vwap > entry)) return no('VWAP not above entry');
  const rr = (vwap - entry) / (entry - stop); if (!(rr >= cfg.minRR)) return no('reward under 1.5R');
  return { ok: true, entryIdx: idx, entryMin: m, entryKey: at, entry, stop, vwap, rr };
}

/* the 5m structure shift after touch bar index fi. Walks forward one closed bar at a time; each decision uses bars <= that bar. */
function findShift(five, pv5, fi, zone, cfg) {
  const F = five[fi]; let low = F.l;
  for (let q = fi; q < five.length; q++) {
    const B = five[q]; if (B.di !== F.di || B.key - F.key > cfg.shiftMins) break;
    if (B.l < low) low = B.l;
    if (B.c < zone.lo) return { why: 'cancelled: 5m close below zone', atKey: B.key };
    if (q === fi) continue;
    for (let k = countUpTo(pv5.hi, B.key) - 1; k >= 0; k--) { const p = pv5.hi[k]; if (p.price > low) { if (B.c > p.price) return { ok: true, barI: q, low, pivot: p, atKey: B.key }; break; } }
  }
  return { why: 'no shift within 60 min', atKey: F.di * 10000 + Math.min(CLOSE, F.endMin + cfg.shiftMins) }; // only known once the window has passed
}

/* run one symbol. opts: { asOf, cfg } */
function run(bars, opts) {
  opts = opts || {}; const cfg = Object.assign({}, CFG, opts.cfg), days = indexDays(bars);
  const five = agg(bars, days, 5, opts.asOf), m30 = agg(bars, days, 30, opts.asOf), h4 = agg(bars, days, 240, opts.asOf);
  const pv5 = pivots(five, cfg.pivotW), pv4 = pivots(h4, cfg.pivotW), atr = wilder(m30, cfg.atrN);
  const zones = [], touches = [], decisions = [], usedBase = new Set(); let live = [], z = 0;
  const retire = (zn, why, key) => { zn.end = why; zn.endKey = key; };
  const expire = (di, key) => { live = live.filter(y => { if (di - y.formDi > cfg.expireDays) { retire(y, 'expired', key); return false; } return true; }); };
  for (let fi = 0; fi < five.length; fi++) {
    const F = five[fi];
    for (; z < m30.length && m30[z].key <= F.startKey; z++) { // 30m bars already closed when this 5m bar starts
      const b = m30[z]; expire(b.di, b.key);
      live = live.filter(y => { if (b.c < y.lo) { retire(y, 'dead: 30m close below', b.key); return false; } return true; });
      const nz = zoneAt(m30, atr, z, cfg); if (!nz || usedBase.has(nz.baseI)) continue;
      usedBase.add(nz.baseI); nz.id = zones.length; nz.day = b.day;
      live = live.filter(y => { if (y.lo <= nz.hi && nz.lo <= y.hi) { retire(y, 'superseded by newer overlapping zone', b.key); return false; } return true; });
      zones.push(nz); live.push(nz);
    }
    expire(F.di, F.startKey);
    const hit = live.filter(y => F.l <= y.hi); if (!hit.length) continue;
    const use = hit.reduce((a, y) => y.liveKey > a.liveKey ? y : a);
    hit.forEach(y => retire(y, y === use ? 'touched' : 'used up alongside a newer zone', F.key));
    live = live.filter(y => !hit.includes(y));
    const tr = trendAt(h4, pv4, F.key);
    touches.push({ zoneId: use.id, fi, day: F.day, di: F.di, key: F.key, touchStartMin: F.startMin, trendOk: tr.ok, trend: tr });
    const sh = findShift(five, pv5, fi, use, cfg);
    for (const arm of Object.keys(ARMS)) {
      const a = ARMS[arm], d = { arm, zoneId: use.id, day: F.day, touchKey: F.key };
      if (a.trend && !tr.ok) { d.why = 'trend not up'; d.atKey = F.key; }
      else if (a.shift && !sh.ok) { d.why = sh.why; d.atKey = sh.atKey; }
      else {
        const S = a.shift ? five[sh.barI] : F, e = entryAfter(bars, days, S, a.shift ? sh.low : use.lo, cfg);
        if (a.shift) { d.shiftKey = S.key; d.pivotKey = five[sh.pivot.i].key; d.pivotPrice = sh.pivot.price; d.pullLow = sh.low; }
        Object.assign(d, e); d.atKey = e.entryKey !== undefined ? e.entryKey : S.key;
      }
      decisions.push(d);
    }
  }
  return { zones, touches, decisions, five, m30, h4, days, pv4, pv5 };
}

module.exports = { run, agg, pivots, trendAt, wilder, zoneAt, entryAfter, findShift, indexDays, countUpTo, CFG, ARMS };
