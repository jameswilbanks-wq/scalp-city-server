/* Order-book watcher: a line-by-line port of tools/book_panel.py's Watcher (James 2026-12-11: "yes" to running the order-book feed on the server so his PC
   need not be online). Same constants, same calls (HOLDING, PULLED, EATEN), same "side in control" and stack rules. SHADOW ONLY for now: its output is
   compared with the PC panel's feed and nothing trades on it. Prices are whole cents; t is seconds. */
'use strict';
const BAND = 5, NEAR = 30, LARGE_X = 3, LARGE_S = 10, PULL_AWAY = 5, PULL_LEFT = 0.3, TOUCH = 3, HOLD_S = 5, HOLD_LEFT = 0.5, FLICKER_S = 1, GAP_S = 5, CONTROL_S = 10;
const STACK_N = 3, STACK_GAP = 10, STACK_SHARES = 15000, STACK_END_S = 3, FOLLOW_S = [60, 300, 900];
const median = a => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const key = (side, band) => side + '|' + band, part = k => { const i = k.indexOf('|'); return [k.slice(0, i), +k.slice(i + 1)]; };
function bands(levels, side) {
  const out = new Map(); for (const [price, volume] of levels) { const c = Math.round(price * 100), b = side === 'buyers' ? Math.floor(c / BAND) * BAND : Math.ceil(c / BAND) * BAND; out.set(b, (out.get(b) || 0) + volume); } return out;
}
class Watcher {
  constructor(sym) { this.sym = sym; this.last = null; this.mid = null; this.walls = new Map(); this.pending = new Map(); this.sizes = { buyers: new Map(), sellers: new Map() }; this.shares = []; this.live = {}; this.follow = []; }
  dist(side, band) { const edge = side === 'buyers' ? band + BAND - 1 : band - BAND + 1; return Math.max(0, side === 'buyers' ? this.mid - edge : edge - this.mid); }
  reset() { this.walls.clear(); this.pending.clear(); this.shares = []; }
  // bids/asks: [[price, volume], ...] best first. Returns the calls made right now.
  update(t, bids, asks) {
    if (!bids.length || !asks.length) return [];
    const best = { buyers: Math.round(bids[0][0] * 100), sellers: Math.round(asks[0][0] * 100) };
    if (best.buyers > best.sellers) return []; // crossed book
    if (this.last !== null && t - this.last > GAP_S) this.reset();
    this.last = t; this.mid = (best.buyers + best.sellers) / 2;
    const calls = [];
    for (const [side, levels] of [['buyers', bids], ['sellers', asks]]) {
      const sizes = this.sizes[side] = bands(levels, side); if (sizes.size < 5) continue;
      const bs = [...sizes.keys()], far = side === 'buyers' ? Math.min(...bs) : Math.max(...bs), typical = median(bs.filter(b => b !== far).map(b => sizes.get(b)));
      for (const [band, size] of sizes) {
        const k = key(side, band);
        if (this.walls.has(k) || size < LARGE_X * typical || this.dist(side, band) > NEAR) this.pending.delete(k);
        else { if (!this.pending.has(k)) this.pending.set(k, t); if (t - this.pending.get(k) >= LARGE_S) { this.pending.delete(k); this.walls.set(k, { peak: size, touch: null, low: null, through: null, held: false }); } }
      }
      for (const k of [...this.pending.keys()]) { const [s, b] = part(k); if (s === side && !sizes.has(b)) this.pending.delete(k); }
      for (const k of [...this.walls.keys()]) { const [s, b] = part(k); if (s !== side) continue; const c = this.check(t, k, sizes.get(b) || 0, best); if (c) calls.push(c); }
    }
    const near = {}; for (const side of ['buyers', 'sellers']) { let n = 0; for (const [b, v] of this.sizes[side]) if (this.dist(side, b) <= NEAR) n += v; near[side] = n; }
    const tot = near.buyers + near.sellers; if (tot) this.shares = this.shares.filter(x => t - x[0] <= CONTROL_S).concat([[t, near.buyers / tot]]);
    return calls;
  }
  check(t, k, size, best) {
    const [side, band] = part(k), w = this.walls.get(k), away = this.dist(side, band);
    const call = kind => ({ sym: this.sym, kind, side, level: band / 100, size: Math.trunc(size), peak: Math.trunc(w.peak), price: Math.round(this.mid / 100 * 1000) / 1000 });
    if (side === 'buyers' ? best.buyers < band : best.sellers > band) {
      w.through = w.through === null ? t : w.through; if (t - w.through >= FLICKER_S) { this.walls.delete(k); return call('EATEN'); } return null;
    }
    w.through = null;
    if (away > NEAR) this.walls.delete(k);
    else if (away > PULL_AWAY) {
      w.touch = null; if (away > 2 * PULL_AWAY) w.held = false;
      if (size < PULL_LEFT * w.peak) { w.low = w.low === null ? t : w.low; if (t - w.low >= FLICKER_S) { this.walls.delete(k); return call('PULLED'); } }
      else { w.low = null; w.peak = Math.max(w.peak, size); }
    } else {
      w.low = null;
      if (away > TOUCH || size < HOLD_LEFT * w.peak) w.touch = null;
      else { w.touch = w.touch === null ? t : w.touch; if (!w.held && t - w.touch >= HOLD_S) { w.held = true; return call('HOLDING'); } }
    }
    return null;
  }
  control() { return this.shares.length ? Math.round(this.shares.reduce((a, x) => a + x[1], 0) / this.shares.length * 100) / 100 : null; }
  stackOf(side) {
    const runs = []; let run = [];
    for (const b of [...this.walls.keys()].map(part).filter(x => x[0] === side).map(x => x[1]).sort((x, y) => x - y)) { if (run.length && b - run[run.length - 1] > STACK_GAP) { runs.push(run); run = []; } run.push(b); }
    runs.push(run); const found = [];
    for (const r of runs) { const total = r.reduce((a, b) => a + (this.sizes[side].get(b) || 0), 0); if (r.length >= STACK_N && total >= STACK_SHARES) { const near = side === 'buyers' ? r[r.length - 1] : r[0], far = side === 'buyers' ? r[0] : r[r.length - 1]; found.push({ side, near, far, n: r.length, total: Math.trunc(total), bands: r }); } }
    return found.length ? found.reduce((a, x) => this.dist(side, x.near) < this.dist(side, a.near) ? x : a) : null;
  }
  // Stacks from forming until gone STACK_END_S, then the price 1, 5 and 15 minutes later. Returns finished rows (log only).
  track(t, calls) {
    const done = [];
    if (this.last === t) for (const side of ['buyers', 'sellers']) {
      const st = this.stackOf(side); let lv = this.live[side];
      if (st && !lv) lv = this.live[side] = { t0: t, p0: this.mid, peak: 0, n: 0, near: st.near, pmin: this.mid, pmax: this.mid, gone: null, calls: new Set() };
      if (!lv) continue;
      lv.pmin = Math.min(lv.pmin, this.mid); lv.pmax = Math.max(lv.pmax, this.mid); calls.filter(c => c.side === side).forEach(c => lv.calls.add(c.kind));
      if (st) { Object.assign(lv, { gone: null, peak: Math.max(lv.peak, st.total), n: Math.max(lv.n, st.n), near: st.near }); continue; }
      lv.gone = lv.gone === null ? t : lv.gone;
      if (t - lv.gone >= STACK_END_S) {
        delete this.live[side]; const k = lv.calls, r3 = x => Math.round(x / 100 * 1000) / 1000;
        this.follow.push({ t_end: t, p_end: this.mid, row: { id: this.sym + '|' + side + '|' + Math.trunc(lv.t0), t0: Math.round(lv.t0 * 10) / 10, sym: this.sym, side, n: lv.n, peak: Math.trunc(lv.peak), near: lv.near / 100, p0: r3(lv.p0), p_end: r3(this.mid),
          dur_s: Math.round(t - STACK_END_S - lv.t0), pmin: r3(lv.pmin), pmax: r3(lv.pmax), outcome: k.has('EATEN') ? 'EATEN' : k.has('PULLED') ? 'PULLED' : k.has('HOLDING') ? 'HELD' : 'FADED' } });
      }
    }
    for (const f of this.follow.slice()) {
      for (const h of FOLLOW_S) { const kk = 'm' + h; if (!(kk in f.row) && this.last === t && t - f.t_end >= h) f.row[kk] = Math.round((this.mid - f.p_end) / 100 * 1000) / 1000; }
      if (FOLLOW_S.every(h => ('m' + h) in f.row)) { this.follow.splice(this.follow.indexOf(f), 1); done.push(f.row); }
    }
    return done;
  }
  flush() { const rows = this.follow.map(f => Object.assign({ m60: null, m300: null, m900: null }, f.row)); this.live = {}; this.follow = []; return rows; }
  // The same per-symbol summary the PC panel posts to /api/bookfeed.
  summary() { return { price: Math.round(this.mid / 100 * 1000) / 1000, control: this.control(), walls: [...this.walls.keys()].map(part).map(([side, b]) => ({ side, level: b / 100, size: Math.trunc(this.sizes[side].get(b) || 0) })) }; }
}
// The cloud pushes one book per exchange (Nasdaq TotalView, NYSE Arca) for the same symbol; the panel sees one book. Sum the volume at each price, best first.
function merge(books) {
  const side = (name, desc) => { const m = new Map(); books.forEach(b => (b[name] || []).forEach(([p, v]) => { if (p > 0 && v > 0) m.set(p, (m.get(p) || 0) + v); })); return [...m].sort((a, b) => desc ? b[0] - a[0] : a[0] - b[0]); };
  return { bids: side('bids', true), asks: side('asks', false) };
}
module.exports = { Watcher, bands, merge, K: { BAND, NEAR, STACK_SHARES } };
