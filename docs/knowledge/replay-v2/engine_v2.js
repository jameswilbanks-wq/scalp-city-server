// v2 lines, computed one minute at a time. step(i) reads bars 0..i only. Rules frozen in docs/knowledge/algo-levels.md ("v2 + moving averages", 2026-12-01).
// Research only: nothing here trades or is used by the server. bar = [o,h,l,c] at index = minutes since 9:30 ET.
'use strict';
const R = { scales: [{ k: 3, name: 'short' }, { k: 8, name: 'long' }], life: 180, minWidth: 0.20, closeTol: 0.10, copyReach: 1.00, dupSlope: 0.2, dupDist: 0.20 };
const val = (l, i) => l.p + l.m * (i - l.x);

// variant: '0' channels only (v1 turns), 'A' nearest angle within $1 one per turn (primary), 'B' every angle within $1, 'C' most recently listed angle
function makeV2(bars, variant) {
  const H = 1, L = 2, C = 3;
  const st = { lines: [], angles: [], pivots: {}, nextId: 1, nextAngle: 1 };
  R.scales.forEach(s => { st.pivots[s.name] = { hi: [], lo: [] }; });
  function isPivot(j, k, col, sign) {
    for (let q = j - k; q <= j + k; q++) {
      if (q === j) continue;
      const d = sign * (bars[j][col] - bars[q][col]);
      if (d < 0 || (d === 0 && q < j)) return false;
    }
    return true;
  }
  const alive = (l, i) => i - l.born <= R.life;
  function dup(i, m, pAtI) { // same direction, same slope within 20%, within $0.20 right now
    return st.lines.some(l => alive(l, i) && Math.sign(l.m) === Math.sign(m) && Math.abs(l.m - m) <= R.dupSlope * Math.abs(m) && Math.abs(val(l, i) - pAtI) < R.dupDist);
  }
  function push(i, x, p, m, angle, origin, scale) {
    st.lines.push({ id: st.nextId++, x, p, m, angle, origin, scale, born: i });
  }
  function addChannel(i, s, dir, a, b) { // dir 1 rising (base through lows), -1 falling (base through highs). Same tests as v1.
    const col = dir === 1 ? L : H, other = dir === 1 ? H : L;
    const m = (bars[b][col] - bars[a][col]) / (b - a), base = { x: a, p: bars[a][col], m };
    let width = 0, q;
    for (q = a; q <= i; q++) if (dir * (val(base, q) - bars[q][C]) > R.closeTol) return; // already closed through the base
    for (q = a; q <= b; q++) width = Math.max(width, dir * (bars[q][other] - val(base, q)));
    if (width < R.minWidth) return;
    const par = { x: a, p: base.p + dir * width, m };
    for (q = b + 1; q <= i; q++) if (dir * (bars[q][C] - val(par, q)) > R.closeTol) return;
    if (dup(i, m, val(base, i))) return;
    const id = st.nextAngle++; st.angles.push({ id, dir, m });
    push(i, base.x, base.p, m, id, 'channel', s.name); push(i, par.x, par.p, m, id, 'channel', s.name);
  }
  function copyThrough(i, dir, j, price, s) { // dir 1: rising angles through a low, -1: falling angles through a high
    if (variant === '0') return;
    const cand = st.angles.filter(a => a.dir === dir).map(a => {
      let last = null; st.lines.forEach(l => { if (l.angle === a.id) last = l; });
      return { a, dist: last ? Math.abs(val(last, j) - price) : Infinity };
    });
    let pick = [];
    if (variant === 'A') pick = cand.filter(c => c.dist <= R.copyReach).sort((u, v) => u.dist - v.dist).slice(0, 1);
    else if (variant === 'B') pick = cand.filter(c => c.dist <= R.copyReach);
    else if (variant === 'C') pick = cand.slice(-1);
    pick.forEach(c => { if (!dup(i, c.a.m, price + c.a.m * (i - j))) push(i, j, price, c.a.m, c.a.id, 'copy', s.name); });
  }
  st.step = function (i) {
    R.scales.forEach(s => {
      const j = i - s.k; if (j - s.k < 0) return;
      const P = st.pivots[s.name];
      if (isPivot(j, s.k, L, -1)) { const pl = P.lo[P.lo.length - 1]; P.lo.push(j); if (pl !== undefined && bars[j][L] > bars[pl][L]) addChannel(i, s, 1, pl, j); copyThrough(i, 1, j, bars[j][L], s); }
      if (isPivot(j, s.k, H, 1)) { const ph = P.hi[P.hi.length - 1]; P.hi.push(j); if (ph !== undefined && bars[j][H] < bars[ph][H]) addChannel(i, s, -1, ph, j); copyThrough(i, -1, j, bars[j][H], s); }
    });
  };
  return st;
}
module.exports = { makeV2, R, val };
