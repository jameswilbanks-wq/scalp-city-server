/* STACK LOG (James 2026-12-09: "yes build those 1,2"). LOG ONLY: nothing here is read by an entry, an exit, a stop or a signal.
   The book panel on James's PC finds "stacks" (3+ big walls on one side, the server's own definition in book_auto.js) and sends each finished one
   with where price went 1, 5 and 15 minutes later. The server keeps them in kv `stack:YYYY-MM-DD` so a week of them can be graded (docs/EXPERIMENT_LOG.md).
   clean(rows) accepts only the fields below; merge(cur, rows) adds new ids and returns the new list, or null when nothing is new. */
'use strict';
const OUT = ['EATEN', 'PULLED', 'HELD', 'FADED'], SIDES = ['buyers', 'sellers'], SYMS = ['SPY', 'QQQ'], KEEP = 500, MAX_MSG = 20;
const num = v => typeof v === 'number' && Number.isFinite(v) ? v : null;
function clean(rows) {
  const out = [];
  for (const r of (Array.isArray(rows) ? rows.slice(0, MAX_MSG) : [])) {
    if (!r || !SYMS.includes(r.sym) || !SIDES.includes(r.side) || !OUT.includes(r.outcome) || typeof r.id !== 'string' || r.id.length > 60) continue;
    const t0 = num(r.t0), n = num(r.n), peak = num(r.peak), near = num(r.near), p0 = num(r.p0), pEnd = num(r.p_end); if ([t0, n, peak, near, p0, pEnd].some(v => v === null)) continue;
    out.push({ id: r.id, t0, at: String(r.at || '').slice(0, 25), sym: r.sym, side: r.side, n, peak, near, p0, p_end: pEnd, dur_s: num(r.dur_s), pmin: num(r.pmin), pmax: num(r.pmax), outcome: r.outcome, m60: num(r.m60), m300: num(r.m300), m900: num(r.m900) });
  }
  return out;
}
function merge(cur, rows) {
  const have = new Set((Array.isArray(cur) ? cur : []).map(r => r.id)), fresh = rows.filter(r => !have.has(r.id));
  return fresh.length ? (Array.isArray(cur) ? cur : []).concat(fresh).slice(-KEEP) : null;
}
module.exports = { clean, merge, OUT, KEEP, MAX_MSG };
