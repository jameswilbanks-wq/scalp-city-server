/* bt69 (read-only; James 2026-12-10: "yes to all three", "add 20% and 30% then freeze", then "yes build bt69"): exit audit on the live bid/ask paths
   per docs/live-path-exit-audit-spec.md (FROZEN 2026-12-10). Pure functions: no network, no orders, nothing live. server.js feeds it kv path:* and rec:* rows.
   DESCRIPTIVE ONLY: no verdict below 100 closed trades per book (spec section 4). Money is $ per contract (x100), entry at the entry ask, exits at a bid. */
'use strict';
const VARIANTS = [];
[0.3, 0.5, 0.75, 1].forEach(a => [0.3, 0.4].forEach(g => VARIANTS.push({ name: 'A arm +' + Math.round(a * 100) + '% give back ' + Math.round(g * 100) + '%', a, g })));
[0.5, 1].forEach(t => VARIANTS.push({ name: 'B sell all at +' + Math.round(t * 100) + '%', t }));
VARIANTS.push({ name: 'D3 stall 10 min', stall: 600 });
const r2 = x => Math.round(x * 100) / 100, mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;

/* one day: paths = kv path:DAY ({ "sym|t0": {book,sym,t0,pts:[[sec,bid,ask]]} }), rec = kv rec:DAY. Joins every closed single-option trade by sym + entry time. */
function joinDay(day, paths, rec) {
  const out = [], skipped = [], P = paths || {};
  for (const book of Object.keys(rec || {})) {
    const tr = rec[book] && Array.isArray(rec[book].trades) ? rec[book].trades : null; if (!tr) continue;
    for (const t of tr) {
      if (!t || !t.sym || !t.entryT) continue;
      if (!(t.entryAsk > 0) || !(t.exitBid >= 0) || !t.exitT) { skipped.push({ day, book, sym: t.sym, entryT: t.entryT, why: 'not a single option with entry ask and exit bid' }); continue; }
      const t0 = Date.parse(t.entryT), e = P[t.sym + '|' + t0], xs = (Date.parse(t.exitT) - t0) / 1000;
      const pts = e && Array.isArray(e.pts) ? e.pts.filter(p => p[0] <= xs && p[1] > 0) : [];
      if (pts.length < 2) { skipped.push({ day, book, sym: t.sym, entryT: t.entryT, why: e ? 'fewer than 2 path points' : 'no path' }); continue; }
      out.push({ day, book, sym: t.sym, entryT: t.entryT, reason: t.reason || null, qty: t.qty || 1, entryAsk: t.entryAsk, entryBid: t.entryBid > 0 ? t.entryBid : null, exitBid: t.exitBid, exitAsk: t.exitAsk > 0 ? t.exitAsk : null, xs, pts });
    }
  }
  return { trades: out, skipped };
}

/* measures 1-3 and the replay (measure 4) for one joined trade */
function audit(T) {
  const pin = T.entryAsk, bids = T.pts.map(p => p[1]).concat([T.exitBid]), peak = Math.max(...bids), worst = Math.min(...bids), g = b => r2((b - pin) * 100);
  const spr = (a, b) => a > 0 && b > 0 ? { usd: r2(a - b), pctMid: r2(100 * (a - b) / ((a + b) / 2)) } : null;
  const live = g(T.exitBid), rep = VARIANTS.map(v => {
    let pk = pin, tPk = 0;
    for (const [s, b] of T.pts) {
      if (b > pk) { pk = b; tPk = s; }
      if (v.a !== undefined && pk >= pin * (1 + v.a) - 1e-9 && b <= pk - v.g * (pk - pin) + 1e-9) return g(b);
      if (v.t !== undefined && b >= pin * (1 + v.t) - 1e-9) return g(b);
      if (v.stall && b >= pin * 1.2 - 1e-9 && s - tPk >= v.stall) return g(b);
    }
    return live;
  });
  return { peakPct: r2(100 * (peak / pin - 1)), worstPct: r2(100 * (worst / pin - 1)), captured: peak > pin ? r2((T.exitBid - pin) / (peak - pin)) : null,
    spreadIn: spr(pin, T.entryBid), spreadOut: spr(T.exitAsk, T.exitBid), live, rep };
}

/* per-book summary over all joined trades; days = sessions the path log covered */
function summarize(trades, days) {
  const books = {};
  trades.forEach(T => { (books[T.book] = books[T.book] || []).push(Object.assign({ T }, audit(T))); });
  const res = {};
  for (const [book, A] of Object.entries(books)) {
    const avg = f => { const v = A.map(f).filter(x => x !== null && x !== undefined); return v.length ? r2(mean(v)) : null; };
    res[book] = { trades: A.length, daysWithTrades: new Set(A.map(a => a.T.day)).size, verdict: A.length < 100 ? 'descriptive only (under 100 trades)' : 'descriptive (spec gives no verdict rule)',
      avgPeakPct: avg(a => a.peakPct), avgWorstPct: avg(a => a.worstPct), avgCaptured: avg(a => a.captured), tradesWithPeakAboveEntry: A.filter(a => a.captured !== null).length,
      avgSpreadInUsd: avg(a => a.spreadIn && a.spreadIn.usd), avgSpreadInPctMid: avg(a => a.spreadIn && a.spreadIn.pctMid), avgSpreadOutUsd: avg(a => a.spreadOut && a.spreadOut.usd), avgSpreadOutPctMid: avg(a => a.spreadOut && a.spreadOut.pctMid),
      liveAvgPerTrade: avg(a => a.live), livePerDay: r2(A.reduce((s, a) => s + a.live, 0) / days),
      replay: Object.fromEntries(VARIANTS.map((v, k) => [v.name, { avgPerTrade: avg(a => a.rep[k]), perDay: r2(A.reduce((s, a) => s + a.rep[k], 0) / days), changed: A.filter(a => a.rep[k] !== a.live).length }])) };
  }
  return res;
}

module.exports = { VARIANTS, joinDay, audit, summarize };
