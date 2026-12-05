'use strict';
/* GFB forward SHADOW log (James 2026-12-03: "yes to 1, 2 and 3"; proposal docs/gfb-hold-expiry-proposal.md; Stage 0 result docs/EXPERIMENT_LOG.md 2026-12-03, kv bt40).
   LOGGING ONLY. This module has no order function: the only things it is given are a market-DATA reader (ap), the key-value store (kget/kset), a clock and a logger.
   It never places, cancels or changes an order at any broker, never touches a book, a strategy, a stop or a risk limit, and nothing reads its output to decide anything.
   Rules FROZEN 2026-12-03 BEFORE the first logged day (changing any of them is a new counted variant, not an edit):
   - Each trading day, for SPY and QQQ, one simulated 0DTE iron butterfly per cell: variant A (center = the integer strike nearest spot, a tie goes to the lower), wing W2 and W3 of the study:
     SPY $2 and $3; QQQ 0.27% and 0.405% of spot rounded to a whole dollar (minimum 1). 4 cells per day (SPY W2, SPY W3, QQQ W2, QQQ W3). Same wing rule as study_gfb.js wingFor (a test keeps them equal).
   - Spot = close of the last 1-minute IEX bar that STARTED at 13:25-13:29 ET (a bar starting 13:30 or later is never used). Day open = open of the 09:30 bar (regime tag only: trend if |spot/open - 1| >= 0.5%).
   - Entry at the first tick from 13:30 ET. IMPORTANT, VERIFIED 2026-12-03 in Alpaca's docs (Historical Option Data, "Data sources"): the free "indicative" options feed is "a free derivative of the original OPRA feed: the quotes are not actual OPRA quotes, they're just indicative derivatives".
     So the bid/ask logged here are Alpaca's INDICATIVE quotes (feed "indicative", the feed this server already uses), NOT the real consolidated NBBO. They are better evidence about spreads than the modeled h, but they do not by themselves prove what a real fill would cost. The real OPRA feed needs the paid Algo Trader Plus plan; deps.feed can switch to "opra" (each record stores the feed used; switching is a new counted variant).
     Sell the two body legs at the bid, buy the two wings at the ask.
     Retry rules: only DATA problems are retried within 13:30-13:35 (no 13:25-13:29 bar yet, request error, empty snapshot). A stale, bad or missing-strike quote is a skip on the first tick that gets quotes, not retried.
     credit = bid(short call) + bid(short put) - ask(long call) - ask(long put). Skipped and counted, never hidden: no spot, no 0DTE quotes, missing strike, stale quote (older than 300 s), bad quote (ask <= 0, bid < 0, ask < bid, or a body bid <= 0),
     credit not strictly between 0 and W. A day the server was not running in the window leaves NO record (counted by whoever reads it as "not logged"). An early-close day (market shuts 13:00 ET) has no 13:25-13:29 bar, so it is logged as "no spot".
   - Outcome E: exit at 15:45 ET (retried until 15:50) at observed quotes: buy the body at the ask, sell the wings at the bid; cost = clamp(that, 0, W). Net = (credit - cost) x 100 per one-contract fly. A missed exit is logged as missed (not guessed).
   - Outcome H: held to expiry, no exit cost, settled at the close of the last 1-minute IEX bar that started at or before 15:59 ET; net = (credit - min(|u - C|, W)) x 100. After 16:15 ET the daily bar close (feed sip) is requested ONCE as a check field only; the free plan may refuse it, in which case the error text is stored and nothing else depends on it.
   - Every record keeps bid, ask and quote time of all four legs at entry and at exit, plus the mid-based credit and cost, so a stress spread can be applied later.
   - Judgment (pre-registered in the proposal): no verdict before 100 logged trading days per cell; averages are over ALL trading days with skips counted; H and E are paired from the same entry.
   Storage: one kv key per day, "gfb:YYYY-MM-DD" = { v, day, syms:{SPY:{done,spot,open,C,skip}}, cells:[{sym,w,W,C,spot,open,regime,entryT,feed,status:'open'|'skip',skip,credit,creditMid,legs:{sc|sp|lc|lp:{s,bp,ap,t,ageS}},
   exit:{t,cost,costMid,clamped,net,legs}|{missed,reason}, settle:{u,src,H}|{missed}}], dailyClose }. No secrets are stored. Kill switch: environment variable GFB_SHADOW=0. */
const DEC_MIN = 810, ENTRY_LAST = 815, EXIT_MIN = 945, EXIT_LAST = 950, SETTLE_MIN = 961, SETTLE_GIVEUP = 1020, DAILY_MIN = 975, STALE_MS = 300000, TREND = 0.005;
const CELLS = [{ sym: 'SPY', w: 2 }, { sym: 'SPY', w: 3 }, { sym: 'QQQ', w: 2 }, { sym: 'QQQ', w: 3 }];
const SYMS = ['SPY', 'QQQ'], QPCT = [0.00135, 0.0027, 0.00405];
const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const et = ms => { const p = {}; fmt.formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; }); return { day: p.year + '-' + p.month + '-' + p.day, min: (+p.hour % 24) * 60 + +p.minute }; };
const etMs = (day, min) => { let t = Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) + min * 60000 + 5 * 3600000; if (et(t).min !== min) t -= 3600000; return t; };
const isWeekday = day => { const d = new Date(day + 'T12:00:00Z').getUTCDay(); return d >= 1 && d <= 5; };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v)), r4 = x => Math.round(x * 10000) / 10000, r2 = x => Math.round(x * 100) / 100;
const wingFor = (sym, w, spot) => (sym === 'QQQ' ? Math.max(1, Math.round(QPCT[w - 1] * spot)) : w);
const centerOf = spot => Math.ceil(spot - 0.5); // nearest integer strike, a tie goes to the lower
const osym = (sym, day, type, k) => sym + day.slice(2, 4) + day.slice(5, 7) + day.slice(8, 10) + type + String(Math.round(k * 1000)).padStart(8, '0');
function legSyms(sym, day, C, W) { return { sc: osym(sym, day, 'C', C), sp: osym(sym, day, 'P', C), lc: osym(sym, day, 'C', C + W), lp: osym(sym, day, 'P', C - W) }; }
const LEGS = ['sc', 'sp', 'lc', 'lp'];
/** One snapshot entry -> { bp, ap, t } or null. */
function quoteOf(z) { const q = z && z.latestQuote; return q && typeof q.bp === 'number' && typeof q.ap === 'number' ? { bp: q.bp, ap: q.ap, t: q.t || null } : null; }
function legInfo(sym, q, nowMs) { return { s: sym, bp: q.bp, ap: q.ap, t: q.t, ageS: q.t ? Math.round((nowMs - Date.parse(q.t)) / 1000) : null }; }
/** Checks the four quotes of one fly. Returns { skip } or { legs }. Entry needs a body bid > 0; both entry and exit need ask > 0 and ask >= bid >= 0; stale = older than 300 s or no time. */
function checkQuotes(syms, snaps, nowMs, entry) {
  const legs = {};
  for (const k of LEGS) {
    const q = quoteOf((snaps || {})[syms[k]]); if (!q) return { skip: 'no strike' };
    if (!(q.ap > 0) || !(q.bp >= 0) || q.ap < q.bp || (entry && (k === 'sc' || k === 'sp') && !(q.bp > 0))) return { skip: 'bad quote' };
    if (!q.t || !(nowMs - Date.parse(q.t) <= STALE_MS)) return { skip: 'stale quote' };
    legs[k] = legInfo(syms[k], q, nowMs);
  }
  return { legs };
}
/** Entry: sell the body at the bid, buy the wings at the ask. */
function entryFly(syms, snaps, W, nowMs) {
  const c = checkQuotes(syms, snaps, nowMs, true); if (c.skip) return c; const L = c.legs;
  const credit = L.sc.bp + L.sp.bp - L.lc.ap - L.lp.ap; if (!(credit > 0 && credit < W)) return { skip: 'credit out of range', legs: L, credit: r4(credit) };
  return { ok: true, legs: L, credit: r4(credit), creditMid: r4((L.sc.bp + L.sc.ap) / 2 + (L.sp.bp + L.sp.ap) / 2 - (L.lc.bp + L.lc.ap) / 2 - (L.lp.bp + L.lp.ap) / 2) };
}
/** Exit E: buy the body back at the ask, sell the wings at the bid; clamped to [0, W]. */
function exitFly(syms, snaps, W, credit, nowMs) {
  const c = checkQuotes(syms, snaps, nowMs, false); if (c.skip) return { skip: c.skip };
  const L = c.legs, raw = L.sc.ap + L.sp.ap - L.lc.bp - L.lp.bp, cost = clamp(raw, 0, W);
  return { ok: true, legs: L, cost: r4(cost), clamped: raw < 0 || raw > W, costMid: r4((L.sc.bp + L.sc.ap) / 2 + (L.sp.bp + L.sp.ap) / 2 - (L.lc.bp + L.lc.ap) / 2 - (L.lp.bp + L.lp.ap) / 2), net: r2((credit - cost) * 100) };
}
/** Outcome H: held to expiry, intrinsic only, no exit cost. */
const settleH = (credit, C, W, u) => r2((credit - Math.min(Math.abs(u - C), W)) * 100);
/** Spot and open from 1-minute bars (each { t, o, c }); only bars that started before 13:30 ET count for spot. */
function spotFrom(bars) {
  let open = null, spot = null, any = false;
  (bars || []).forEach(b => { const e = et(Date.parse(b.t)); any = true; if (e.min === 570 && open === null) open = b.o; if (e.min >= DEC_MIN - 5 && e.min <= DEC_MIN - 1) spot = b.c; });
  return { spot, open, any };
}
function create(deps) {
  const D = deps, G = { rec: null, busy: false, err: '' };
  const FEED = D.feed === 'opra' ? 'opra' : 'indicative', log = (tag, o) => { try { if (D.slog) D.slog(tag, o); } catch (e) { /* logging never throws */ } };
  async function bars(sym, day, a, b) { const d = await D.ap('/v2/stocks/bars', { symbols: sym, timeframe: '1Min', start: new Date(etMs(day, a)).toISOString(), end: new Date(etMs(day, b)).toISOString(), feed: 'iex', limit: 10000, adjustment: 'raw', sort: 'asc' }); return ((d.bars || {})[sym]) || []; }
  async function snapsFor(list) { const d = await D.ap('/v1beta1/options/snapshots', { symbols: list.join(','), feed: FEED }); return d.snapshots || {}; }
  const save = async () => { await D.kset('gfb:' + G.rec.day, G.rec); };
  async function entryStage(rec, ms, min) {
    for (const sym of SYMS) {
      const S = rec.syms[sym] || {}; if (S.done) continue;
      const bs = await bars(sym, rec.day, 570, DEC_MIN); const sp = spotFrom(bs);
      if (!sp.any) continue; // no bars at all (holiday, feed down): nothing is logged, retried until the window closes
      const fail = reason => { rec.syms[sym] = S; S.done = true; S.skip = reason; CELLS.filter(c => c.sym === sym).forEach(c => { rec.cells.push({ sym, w: c.w, status: 'skip', skip: reason }); }); log('gfb_skip', { sym, reason }); };
      if (sp.spot === null) { if (min >= DEC_MIN + 2) fail('no spot'); continue; }
      const C = centerOf(sp.spot), regime = sp.open > 0 ? (Math.abs(sp.spot / sp.open - 1) >= TREND ? 'trend' : 'range') : null;
      const cells = CELLS.filter(c => c.sym === sym).map(c => Object.assign({}, c)), want = {}; cells.forEach(c => { const W = wingFor(sym, c.w, sp.spot); c.W = W; want[c.w] = legSyms(sym, rec.day, C, W); });
      const list = Array.from(new Set([].concat(...Object.values(want).map(o => LEGS.map(k => o[k])))));
      let snaps; try { snaps = await snapsFor(list); } catch (e) { if (min >= ENTRY_LAST) { fail('quote error'); } else G.err = 'gfb quotes: ' + String(e && e.message || e).slice(0, 100); continue; }
      if (!Object.keys(snaps).length) { if (min >= ENTRY_LAST) fail('no 0dte quotes'); continue; }
      rec.syms[sym] = S; S.done = true; S.spot = sp.spot; S.open = sp.open; S.C = C;
      cells.forEach(c => {
        const syms = want[c.w], res = entryFly(syms, snaps, c.W, ms), cell = { sym, w: c.w, W: c.W, C, spot: sp.spot, open: sp.open, regime, entryT: new Date(ms).toISOString(), feed: FEED };
        if (res.ok) Object.assign(cell, { status: 'open', credit: res.credit, creditMid: res.creditMid, legs: res.legs }); else Object.assign(cell, { status: 'skip', skip: res.skip, credit: res.credit === undefined ? null : res.credit, legs: res.legs || null });
        rec.cells.push(cell); log('gfb_entry', { sym, w: c.w, C, W: c.W, status: cell.status, skip: cell.skip || '', credit: cell.credit === undefined ? null : cell.credit });
      });
    }
  }
  async function exitStage(rec, ms, min) {
    const open = rec.cells.filter(c => c.status === 'open' && !c.exit); if (!open.length) return;
    for (const sym of SYMS) {
      const cs = open.filter(c => c.sym === sym); if (!cs.length) continue;
      const list = Array.from(new Set([].concat(...cs.map(c => LEGS.map(k => c.legs[k].s))))); let snaps = null;
      try { snaps = await snapsFor(list); } catch (e) { G.err = 'gfb exit quotes: ' + String(e && e.message || e).slice(0, 100); }
      cs.forEach(c => {
        const syms = {}; LEGS.forEach(k => { syms[k] = c.legs[k].s; });
        const res = snaps ? exitFly(syms, snaps, c.W, c.credit, ms) : { skip: 'quote error' };
        if (res.ok) { c.exit = { t: new Date(ms).toISOString(), cost: res.cost, costMid: res.costMid, clamped: res.clamped, net: res.net, legs: res.legs }; log('gfb_exit', { sym, w: c.w, net: res.net }); }
        else if (min >= EXIT_LAST) { c.exit = { missed: true, reason: res.skip, t: new Date(ms).toISOString() }; log('gfb_exit_missed', { sym, w: c.w, reason: res.skip }); }
      });
    }
  }
  async function settleStage(rec, ms, min) {
    for (const sym of SYMS) {
      const cs = rec.cells.filter(c => c.sym === sym && c.status === 'open' && !c.settle); if (!cs.length) continue;
      let u = null; try { const bs = await bars(sym, rec.day, 950, 960), last = bs.filter(b => et(Date.parse(b.t)).min <= 959).pop(); u = last ? last.c : null; } catch (e) { G.err = 'gfb settle bars: ' + String(e && e.message || e).slice(0, 100); }
      if (u === null) { if (min >= SETTLE_GIVEUP) cs.forEach(c => { c.settle = { missed: true }; }); continue; }
      cs.forEach(c => { c.settle = { u, src: 'iex 1-min bar close at or before 15:59', H: settleH(c.credit, c.C, c.W, u) }; log('gfb_settle', { sym, w: c.w, u, H: c.settle.H }); });
    }
    if (min >= DAILY_MIN && !rec.dailyClose && rec.cells.some(c => c.settle && !c.settle.missed)) {
      rec.dailyClose = {};
      for (const sym of SYMS) { try { const d = await D.ap('/v2/stocks/bars', { symbols: sym, timeframe: '1Day', start: rec.day, end: rec.day, feed: 'sip', adjustment: 'raw' }), b = ((d.bars || {})[sym] || [])[0]; rec.dailyClose[sym] = b ? { c: b.c, feed: 'sip' } : { none: true }; } catch (e) { rec.dailyClose[sym] = { err: String(e && e.message || e).slice(0, 60) }; } }
    }
  }
  async function tick() {
    if (G.busy) return; G.busy = true; G.err = '';
    try {
      const ms = D.now(), e = et(ms); if (!isWeekday(e.day)) return;
      const inEntry = e.min >= DEC_MIN && e.min <= ENTRY_LAST, inExit = e.min >= EXIT_MIN && e.min <= EXIT_LAST, inSettle = e.min >= SETTLE_MIN;
      if (!inEntry && !inExit && !inSettle) return;
      if (!G.rec || G.rec.day !== e.day) G.rec = (await D.kget('gfb:' + e.day)) || { v: 1, day: e.day, syms: {}, cells: [] };
      const rec = G.rec, before = JSON.stringify(rec);
      if (inEntry) await entryStage(rec, ms, e.min);
      if (inExit) await exitStage(rec, ms, e.min);
      if (inSettle && e.min <= 1380) await settleStage(rec, ms, e.min);
      if (JSON.stringify(rec) !== before) await save();
    } catch (err) { G.err = 'gfb: ' + String(err && err.message || err).slice(0, 120); } finally { G.busy = false; }
  }
  return { tick, err: () => G.err };
}
module.exports = { create, wingFor, centerOf, osym, legSyms, checkQuotes, entryFly, exitFly, settleH, spotFrom, et, etMs, CELLS, DEC_MIN, STALE_MS };
