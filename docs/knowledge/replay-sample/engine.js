// Channel lines, computed one minute at a time. step(i) reads bars 0..i only.
// Our own rules (the host states none for anchors, break size or expiry). Display sample; nothing trades on this.
'use strict';
var RULES = {
  scales: [{ name: 'short', k: 3, life: 90 }, { name: 'long', k: 8, life: 180 }], // k = minutes each side that confirm a turn
  tol: 0.10,        // dollars: how close counts as a touch, how far past counts as outside
  bigBody: 1.5,     // large candle = body at least this multiple of the median of the prior 20
  minWidth: 0.20,   // narrower channels are ignored
  retestBars: 15    // a broken line is watched this long for a return
};
function val(l, i) { return l.p + l.m * (i - l.x); }
function median(a) { var s = a.slice().sort(function (x, y) { return x - y; }); return s.length ? s[Math.floor(s.length / 2)] : 0; }
function makeEngine(bars) { // bar = [minute, open, high, low, close]
  var st = { lines: [], events: [], pivots: {}, nextId: 1 };
  RULES.scales.forEach(function (s) { st.pivots[s.name] = { hi: [], lo: [] }; });
  function ev(i, line, kind, price) { st.events.push({ i: i, id: line.id, kind: kind, price: +price.toFixed(2), rail: line.rail, dir: line.dir, scale: line.scale }); }
  function isPivot(j, k, col, sign) {
    for (var q = j - k; q <= j + k; q++) {
      if (q === j) continue;
      var d = sign * (bars[j][col] - bars[q][col]);
      if (d < 0 || (d === 0 && q < j)) return false;
    }
    return true;
  }
  function addChannel(i, scale, dir, a, b) { // dir 1 rising (base through lows), -1 falling (base through highs)
    var col = dir === 1 ? 3 : 2, other = dir === 1 ? 2 : 3;
    var m = (bars[b][col] - bars[a][col]) / (b - a), base = { x: a, p: bars[a][col], m: m };
    var q, width = 0;
    for (q = a; q <= i; q++) if (dir * (val(base, q) - bars[q][4]) > RULES.tol) return; // closed through the base already
    for (q = a; q <= b; q++) width = Math.max(width, dir * (bars[q][other] - val(base, q)));
    if (width < RULES.minWidth) return;
    var par = { x: a, p: base.p + dir * width, m: m };
    for (q = b + 1; q <= i; q++) if (dir * (bars[q][4] - val(par, q)) > RULES.tol) return;
    var dup = st.lines.some(function (l) {
      return l.rail === 'base' && l.dir === dir && l.broke === null && l.dead === null && Math.abs(l.m - m) <= 0.2 * Math.abs(m) && Math.abs(val(l, i) - val(base, i)) < 0.20;
    });
    if (dup) return;
    var channel = st.nextId;
    [['base', base, dir === 1 ? -1 : 1], ['parallel', par, dir === 1 ? 1 : -1]].forEach(function (r) {
      st.lines.push({ id: st.nextId++, channel: channel, rail: r[0], out: r[2], dir: dir, scale: scale.name, life: scale.life,
        x: r[1].x, p: r[1].p, m: m, a: a, b: b, born: i, broke: null, dead: null, retested: false, lastTouch: -99, outside: 0 });
    });
  }
  function judge(i, l) { // out: +1 outward is up (a top line), -1 outward is down (a bottom line)
    var o = bars[i][1], h = bars[i][2], lo = bars[i][3], c = bars[i][4], v = val(l, i), T = RULES.tol;
    var past = l.out * (c - v); // > 0 means the close is on the outside
    if (l.broke === null) {
      var prior = bars.slice(Math.max(0, i - 20), i).map(function (b) { return Math.abs(b[4] - b[1]); });
      var big = prior.length >= 5 && Math.abs(c - o) >= RULES.bigBody * median(prior) && l.out * (c - o) > 0;
      l.outside = past > T ? l.outside + 1 : 0;
      if (past > T && (big || l.outside >= 2)) { l.broke = i; ev(i, l, big ? 'break-big' : 'break-two', c); return; }
      var reach = l.out === 1 ? h : lo;
      if (l.out * (reach - v) >= -T && past < -T && l.out * (c - o) < 0 && i - l.lastTouch > 3) { l.lastTouch = i; ev(i, l, 'rejected', reach); }
      if (i - l.b > l.life) l.dead = i;
    } else {
      if (past < -T) { ev(i, l, 'false-break', c); l.dead = i; return; }
      var back = l.out === 1 ? lo : h;
      if (!l.retested && i - l.broke >= 2 && l.out * (back - v) <= T && past > 0 && l.out * (c - o) > 0) { l.retested = true; ev(i, l, 'failed-return', back); }
      if (i - l.broke >= RULES.retestBars) l.dead = i;
    }
  }
  st.step = function (i) {
    st.lines.forEach(function (l) { if (l.dead === null && i > l.born) judge(i, l); }); // a line is only tested after it exists
    RULES.scales.forEach(function (s) {
      var j = i - s.k; if (j - s.k < 0) return;
      var P = st.pivots[s.name];
      if (isPivot(j, s.k, 3, -1)) { var pl = P.lo[P.lo.length - 1]; P.lo.push(j); if (pl !== undefined && bars[j][3] > bars[pl][3]) addChannel(i, s, 1, pl, j); }
      if (isPivot(j, s.k, 2, 1)) { var ph = P.hi[P.hi.length - 1]; P.hi.push(j); if (ph !== undefined && bars[j][2] < bars[ph][2]) addChannel(i, s, -1, ph, j); }
    });
  };
  return st;
}
if (typeof module !== 'undefined') module.exports = { makeEngine: makeEngine, RULES: RULES, val: val };
