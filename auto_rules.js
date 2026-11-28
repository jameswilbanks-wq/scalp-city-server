/* AUTO book rules (docs/auto-trade-spec.md, approved by James 2026-11-28). Pure functions: no network, no clock, no orders, no state of their own. The stock-history test and any live use must call these same functions. */
'use strict';
const K = Object.freeze({
  SYMS: ['SPY', 'QQQ'], FROM: 600, LAST_ENTRY: 870, LAST_ENTRY_BEFORE_CLOSE: 90, FLAT_BEFORE_CLOSE: 30,
  BUFFER: 0.0003, STOP_MIN: 0.0010, STOP_MAX: 0.0035, ROOM: 1.5, TRAIL_AT_LEVEL: 0.5, TRAIL_NO_LEVEL: 1.0,
  PREM_STOP: 0.30, GIVEBACK_ARM: 0.50, GIVEBACK_KEEP: 0.5, NO_PROGRESS_MIN: 30, NO_PROGRESS_FRAC: 0.5,
  MAX_ENTRIES: 4, MAX_OPEN: 2, MAX_LOSSES: 2, COOLDOWN_MIN: 15, MAX_PREM: 400
});
const EPS = 1e-9;
const LEVEL_KEYS = ['pdh', 'pdl', 'pdc', 'pwh', 'pwl', 'pmh', 'pml', 'poc', 'vah', 'val', 'orh', 'orl'];
function levelList(o) { return LEVEL_KEYS.map(k => o && o[k]).filter(v => typeof v === 'number' && v > 0); }
function stretched(side, ext) { return side === 1 ? (ext === 'up' || ext === 'both') : (ext === 'down' || ext === 'both'); }
/* prevDir = trend direction on the previous completed bar; grp = signals.js grouped read on this bar. Returns +1 (call), -1 (put) or 0. */
function trigger(prevDir, grp) {
  if (!grp || prevDir === null || prevDir === undefined) return 0;
  const d = grp.dir; if ((d !== 1 && d !== -1) || prevDir === d || stretched(d, grp.ext)) return 0;
  return d;
}
function flipped(side, prevDir, dir) { return dir === -side && prevDir !== -side; }
function times(closeMin) { const c = closeMin || 960; return { lastEntry: Math.min(K.LAST_ENTRY, c - K.LAST_ENTRY_BEFORE_CLOSE), flat: c - K.FLAT_BEFORE_CLOSE }; }
/* stop distance and room test for an entry at price `entry` */
function plan(side, entry, levels) {
  if (!(entry > 0) || (side !== 1 && side !== -1)) return { ok: false, why: 'no price' };
  let ahead = null, behind = null;
  for (const L of levels || []) {
    if (side * (L - entry) > EPS) { if (ahead === null || side * (L - ahead) < 0) ahead = L; }
    else if (behind === null || side * (L - behind) > 0) behind = L;
  }
  const raw = behind === null ? Infinity : Math.abs(entry - behind) + K.BUFFER * entry;
  const S = Math.min(K.STOP_MAX * entry, Math.max(K.STOP_MIN * entry, raw));
  const room = ahead === null ? Infinity : Math.abs(ahead - entry) / S;
  if (room + EPS < K.ROOM) return { ok: false, why: 'not enough room to the next level', S, target: ahead, behind, room };
  return { ok: true, S, target: ahead, behind, room };
}
function openTrade(side, entry, p, min) { return { side, entry, S: p.S, target: p.target, room: p.room, stop: entry - side * p.S, best: entry, min0: min }; }
const bestGain = tr => tr.side * (tr.best - tr.entry);
function stopHit(tr, price) { return tr.side * (price - tr.stop) <= EPS; }
/* feed the most favourable price seen; the stop only ever moves in the trade's favour */
function advance(tr, price) {
  if (tr.side * (price - tr.best) > 0) tr.best = price;
  const g = bestGain(tr), up = x => { if (tr.side * (x - tr.stop) > 0) tr.stop = x; };
  if (g + EPS >= tr.S) up(tr.entry);
  if (tr.target !== null) { if (tr.side * (tr.best - tr.target) >= -EPS) up(tr.best - tr.side * K.TRAIL_AT_LEVEL * tr.S); }
  else if (g + EPS >= tr.S) up(tr.best - tr.side * K.TRAIL_NO_LEVEL * tr.S);
  return tr;
}
function noProgress(tr, min) { return min - tr.min0 >= K.NO_PROGRESS_MIN && bestGain(tr) + EPS < K.NO_PROGRESS_FRAC * tr.S; }
/* option exits: needs the price paid, the highest bid so far and the current bid */
function premiumExit(entryAsk, peakBid, bid) {
  if (!(entryAsk > 0) || !(bid >= 0)) return null;
  if (bid <= entryAsk * (1 - K.PREM_STOP) + EPS) return 'option stop';
  const peak = Math.max(peakBid || 0, bid);
  if (peak + EPS >= entryAsk * (1 + K.GIVEBACK_ARM) && bid <= entryAsk + K.GIVEBACK_KEEP * (peak - entryAsk) + EPS) return 'option give-back';
  return null;
}
function newDay() { return { entries: 0, losses: 0, open: {}, lastExit: {} }; }
function blocked(day, sym, min) {
  if (day.entries >= K.MAX_ENTRIES) return 'max entries today';
  if (day.losses >= K.MAX_LOSSES) return 'two losing trades today';
  if (day.open[sym]) return 'already open in this symbol';
  if (Object.keys(day.open).filter(s => day.open[s]).length >= K.MAX_OPEN) return 'two trades already open';
  if (day.lastExit[sym] !== undefined && min - day.lastExit[sym] < K.COOLDOWN_MIN) return 'waiting 15 minutes after the last exit';
  return null;
}
/* order for two candidates on the same bar: more trend signals agreeing, then more room per dollar risked, then SPY */
function rank(a, b) { return (b.n - a.n) || (a.room === b.room ? 0 : a.room > b.room ? -1 : 1) || K.SYMS.indexOf(a.sym) - K.SYMS.indexOf(b.sym); }
module.exports = { K, LEVEL_KEYS, levelList, stretched, trigger, flipped, times, plan, openTrade, bestGain, stopHit, advance, noProgress, premiumExit, newDay, blocked, rank };
