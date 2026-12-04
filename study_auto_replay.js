/* bt42 (read-only, descriptive; James 2026-12-03: "what was the problem with auto today" -> "yes, run the replay"). AUTO exit replay on the 29 auto trades recorded so far (rec:* autok.trades, 2026-11-30 to 2026-12-03).
   NOT TRADING: only READS Alpaca option bars and the journal, writes kv bt42 once. Changes no book, rule or limit. Any variant that looks better is only a CANDIDATE for a separate forward-paper test and needs James's explicit yes.
   VARIANTS (frozen here before any data was read): R0 as built (premium stop 30%, give-back arm +50% keep 50% of the gain, break-even arm +15%, target +100%, time exit 15:59 ET); R1 stop 40%; R2 stop 50%; R3 no premium stop; R4 no break-even; R5 no give-back; R6 no exits except target and the time exit (hold). Each is one change from R0 except R6.
   PROXY (stated, not hidden): bars are TRADE prices at 1-minute close, used as the bid; real exits fill at the bid, so every variant is slightly flattered the same way. Entry uses the recorded ask paid. Premium rules only: the stock stop, trend flip and no-progress exits need signals this study does not have, so a trade the book closed by one of those (8 of 29) is replayed on premium rules alone. The honest comparison is the DIFFERENCE between variants, plus how closely R0 reproduces the recorded exit on the trades the book closed by a premium rule (validation, reported). 29 trades over 4 days: descriptive only; no verdict before about 100 trading days. Before fees, as the deck shows the book. */
'use strict';
const K = { TARGET: 1.0, BE_ARM: 0.15, GIVEBACK_ARM: 0.5, GIVEBACK_KEEP: 0.5 };
const VARIANTS = { R0: { stop: 0.30, giveback: true, be: true }, R1: { stop: 0.40, giveback: true, be: true }, R2: { stop: 0.50, giveback: true, be: true }, R3: { stop: null, giveback: true, be: true }, R4: { stop: 0.30, giveback: true, be: false }, R5: { stop: 0.30, giveback: false, be: true }, R6: { stop: null, giveback: false, be: false } };
const r2 = x => x === null || x === undefined || !isFinite(x) ? null : Math.round(x * 100) / 100;
/* bars: [{ t: ms of bar start, c }] ascending. Walk each minute after the entry; first rule that applies fires, in the book's own order: target, time, stop, give-back, break-even. Returns { reason, price, pnl (dollars per contract), exitT }. */
function simulate(bars, tEntryMs, entryAsk, peak0, flatMs, V) {
  let peak = Math.max(peak0 || 0, 0), last = null;
  for (const b of bars) {
    const end = b.t + 60000; if (end <= tEntryMs) continue; const px = b.c; last = { end, px };
    if (px > peak) peak = px;
    let why = null;
    if (px >= entryAsk * (1 + K.TARGET) - 1e-9) why = 'target';
    else if (end >= flatMs) why = 'time';
    else if (V.stop !== null && px <= entryAsk * (1 - V.stop) + 1e-9) why = 'stop';
    else if (V.giveback && peak >= entryAsk * (1 + K.GIVEBACK_ARM) - 1e-9 && px <= entryAsk + K.GIVEBACK_KEEP * (peak - entryAsk) + 1e-9) why = 'give-back';
    else if (V.be && peak >= entryAsk * (1 + K.BE_ARM) - 1e-9 && px <= entryAsk + 1e-9) why = 'break-even';
    if (why) return { reason: why, price: px, pnl: (px - entryAsk) * 100, exitT: end };
  }
  return last ? { reason: 'time', price: last.px, pnl: (last.px - entryAsk) * 100, exitT: last.end } : null;
}
const PREMIUM = /^(option stop|option give-back|break-even|auto target 100%)$/;
const MAP = { stop: 'option stop', 'give-back': 'option give-back', 'break-even': 'break-even', target: 'auto target 100%' };
function occ(t) { const d = String(t.exp).slice(2).replace(/-/g, ''); return t.inst || (t.sym + d + (t.type === 'put' ? 'P' : 'C') + String(Math.round(t.strike * 1000)).padStart(8, '0')); }
function analyze(rows) { // rows: [{ day, sym, entryT, entryAsk, peak0, reason, pnl, bars }]
  const out = { n: rows.length, used: 0, skipped: [], variants: {}, validation: null, byTrade: [] };
  const used = []; for (const r of rows) { if (!r.bars || r.bars.length < 5) { out.skipped.push({ day: r.day, sym: r.sym, entryT: r.entryT, why: 'fewer than 5 option bars' }); continue; } used.push(r); }
  out.used = used.length;
  const res = used.map(r => { const t0 = Date.parse(r.entryT), flat = Date.parse(r.day + 'T20:59:00Z'), o = { day: r.day, sym: r.sym, entryT: r.entryT, entryAsk: r.entryAsk, actual: { reason: r.reason, pnl: r.pnl } }; for (const id of Object.keys(VARIANTS)) o[id] = simulate(r.bars, t0, r.entryAsk, r.peak0, flat, VARIANTS[id]); return o; });
  for (const id of Object.keys(VARIANTS)) {
    const pn = res.map(o => o[id] ? o[id].pnl : 0), days = {}; res.forEach((o, i) => { days[o.day] = (days[o.day] || 0) + pn[i]; });
    const dv = Object.values(days), tot = pn.reduce((a, b) => a + b, 0);
    out.variants[id] = { def: VARIANTS[id], total: r2(tot), perTrade: r2(tot / (res.length || 1)), perDay: r2(dv.length ? tot / dv.length : null), days: dv.length, wins: pn.filter(x => x > 0).length, reasons: res.reduce((m, o) => { const k = o[id] ? o[id].reason : 'none'; m[k] = (m[k] || 0) + 1; return m; }, {}) };
  }
  const actTot = res.reduce((a, o) => a + o.actual.pnl, 0), actDays = {}; res.forEach(o => { actDays[o.day] = (actDays[o.day] || 0) + o.actual.pnl; });
  out.actual = { total: r2(actTot), perTrade: r2(actTot / (res.length || 1)), perDay: r2(actTot / (Object.keys(actDays).length || 1)), wins: res.filter(o => o.actual.pnl > 0).length };
  const prem = res.filter(o => PREMIUM.test(o.actual.reason)), ok = prem.filter(o => o.R0 && Math.abs(o.R0.pnl - o.actual.pnl) <= 15), same = prem.filter(o => o.R0 && MAP[o.R0.reason] === o.actual.reason);
  out.validation = { premiumTrades: prem.length, withinFifteenDollars: ok.length, sameExitReason: same.length, note: 'R0 replayed on trade-price minute bars vs what the book recorded, only on trades the book closed by a premium rule' };
  const slim = x => x && { reason: x.reason, pnl: r2(x.pnl) };
  out.byTrade = res.map(o => ({ day: o.day, sym: o.sym, entryT: o.entryT, entryAsk: o.entryAsk, actual: o.actual, R0: slim(o.R0), R1: slim(o.R1), R2: slim(o.R2), R3: slim(o.R3), R6: slim(o.R6) }));
  return out;
}
module.exports = async function studyAutoReplay(ap, loadTrades) {
  const trades = await loadTrades(), rows = [];
  for (const t of trades) {
    const sym = occ(t), start = new Date(Date.parse(t.entryT) - 60000).toISOString(), end = t.day + 'T21:05:00Z', bars = []; let pt;
    const row = { day: t.day, sym: t.sym, entryT: t.entryT, entryAsk: t.entryAsk, peak0: t.entryBid || t.entryAsk, reason: t.reason, pnl: t.pnl, bars };
    try { do { const d = await ap('/v1beta1/options/bars', { symbols: sym, timeframe: '1Min', start, end, limit: 1000, page_token: pt }); ((d.bars || {})[sym] || []).forEach(b => bars.push({ t: Date.parse(b.t), c: b.c })); pt = d.next_page_token; } while (pt); } catch (err) { row.err = String(err && err.message || err).slice(0, 100); }
    rows.push(row);
  }
  const res = analyze(rows); res.ranAt = new Date().toISOString(); res.spec = 'read-only descriptive replay; variants and proxy stated in study_auto_replay.js header; before fees; trade-price bars used as the bid'; return res;
};
Object.assign(module.exports, { simulate, analyze, VARIANTS, occ });
