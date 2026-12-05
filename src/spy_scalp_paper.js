'use strict';
/* SPY SCALPER forward PAPER book (James 2026-12-03: "can we just push the spy scalper to live now. let's get some data going." -> asked what "live" means -> "Both": record quotes AND paper-trade it on the server).
   PAPER = SIMULATED FILLS AT OBSERVED QUOTES. This module has NO order function: it is handed a market-DATA reader (ap), the key-value store (kget/kset), a clock and a logger, and nothing else.
   It never places, cancels or changes an order at any broker, touches no other book, stop or limit, and nothing reads its output to decide anything. (Routing real Alpaca paper orders would be a separate decision.)
   RULES = spy_scalper.py, FROZEN (commit 4512364), ported 1:1; a test replays the six self-test scenarios and a differential test replays random sessions through BOTH this file and spy_scalper.py and requires identical trades.
   Any change to a rule is a new counted variant, not an edit:
   - Completed 1-minute SPY bars labeled by END time, VWAP of (h+l+c)/3 weighted by volume from the 09:31 bar, history of the 6 previous bars. Signals only for bar-end minutes 585..689 (09:45 to 11:29).
     Call: VWAP rising vs 6 bars ago, previous bar low <= prev VWAP <= prev close, close > max(prev high, VWAP). Put: mirrored. Strike = int(close + 0.5), same-day SPY option (OCC symbol).
   - Entry on a quote received 1 s to 5 s after the bar end: price = ask + 1 cent; needs bid > 0, ask - bid <= 2 cents, both sizes >= 1, price + 2 fees <= 150 cents, cash used + price + fee <= 2000 cents.
   - Exit: target +12 cents (bid - entry price), stop -8, or 4 minutes after entry; filled at the next quote >= 1 s after the trigger at bid - 1 cent (bid > 0, bid size >= 1). Fee 0.65 USD per side per contract.
     Units: prices are cents per share, so net is in USD per contract (1 cent x 100 shares = 1 USD); nothing is multiplied by 100.
   - After an exit a 3-minute cooldown; at most 6 trades a day; no new signal once the day's net is <= -40.
   DATA, STATED, NOT HIDDEN (variants, not rule changes):
   - Bars are Alpaca IEX 1-minute bars (spy_scalper_data.py used SIP bars for the replay dataset). IEX volumes are a small share of the tape, so the VWAP differs from the SIP one.
   - Option quotes are Alpaca "indicative" latest quotes (a derivative of OPRA, not the real NBBO), POLLED about once a second only while a signal is pending or a position is open. A poll is not a tick stream: updates between polls are lost.
     Row time = local receipt time. A quote whose vendor time is more than 15 s old at receipt, with a missing field, crossed, or not a whole cent is DROPPED AND COUNTED, never repaired.
   - A missing or invalid bar minute stops new signals for the day (spy_scalper.py would refuse the whole session) and is recorded. A position still open after 11:41 ET is recorded as unresolved, never guessed.
   - A signal found more than 5 s after its bar end (the bar arrived late) still counts as a signal and expires, as the Python rules would do; counts are kept for signals, expired signals, each rejection reason and fills.
   Storage: one kv key per day "ssc:YYYY-MM-DD" = { v, day, variant, eng:{...state...}, counts, gaps, halt, curPath, final, unresolved }; each finished trade carries its own polled quote path. No secrets. Kill switch: environment variable SPYSCALP=0. */
const FEE = 0.65, SLIP = 1, HIST = 6, QSTALE_S = 15, SIG_FIRST = 585, SIG_LAST = 689, LAST_BAR = 695, WINDOW_OPEN = 570, WINDOW_CLOSE = 701, PATH_CAP = 700;
const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const et = ms => { const p = {}; fmt.formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; }); return { day: p.year + '-' + p.month + '-' + p.day, min: (+p.hour % 24) * 60 + +p.minute }; };
const etMs = (day, min) => { let t = Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) + min * 60000 + 5 * 3600000; if (et(t).min !== min) t -= 3600000; return t; };
const isWeekday = day => { const d = new Date(day + 'T12:00:00Z').getUTCDay(); return d >= 1 && d <= 5; };
const r2 = x => Number(x.toFixed(2));
const osym = (day, side, strike, root) => (root || 'SPY') + day.slice(2, 4) + day.slice(5, 7) + day.slice(8, 10) + side + String(strike * 1000).padStart(8, '0');
const wholeCent = x => Math.abs(x * 100 - Math.round(x * 100)) < 1e-6;
const cents = x => Math.round(x * 100);

function newState() { return { history: [], gross: 0, weighted: 0, pnl: 0, usedCash: 0, trades: [], pending: null, pos: null, exitOrder: null, cooldown: null, signals: 0, expired: 0, fills: 0, reject: {}, lastEnd: WINDOW_OPEN }; }

/** A pending signal older than 5 s is dropped (spy_scalper.py: checked on every row). Its rejection reasons are counted once. */
function expire(s, tMs, ev) {
  if (s.pending && tMs > s.pending.t + 5000) {
    s.expired++; Object.keys(s.pending.rej).forEach(k => { s.reject[k] = (s.reject[k] || 0) + 1; });
    if (s.pending.q && Object.keys(s.pending.rej).length) { (s.rejected || (s.rejected = [])).push({ sym: s.pending.sym, t: new Date(s.pending.t).toISOString(), q: s.pending.q, rej: Object.assign({}, s.pending.rej) }); if (s.rejected.length > 100) s.rejected.shift(); } // ssc3 only (rejLog): the last quote the gate saw for a rejected signal, so a rejection leaves data
    if (ev) ev.push({ k: 'expire', sym: s.pending.sym }); s.pending = null;
  }
}

/** One completed bar. bar = { endMs, minute (bar-end minute of day), c, h, l, v }, day = 'YYYY-MM-DD'. Returns events. */
function onBar(s, bar, day, o) { // o (optional, ssc3): { sigLast: last signal bar-end minute, root: option root symbol }; omitted = the frozen SPY 09:45-11:29 rules
  const ev = []; expire(s, bar.endMs, ev); const SL = o && o.sigLast > 0 ? o.sigLast : SIG_LAST;
  const { c, h, l, v, minute } = bar;
  s.gross += v; s.weighted += (h + l + c) / 3 * v;
  const vwap = s.weighted / s.gross;
  if (s.history.length === HIST && minute >= SIG_FIRST && minute <= SL && !s.pending && !s.pos && s.trades.length < 6 && s.pnl > -40 && (s.cooldown === null || bar.endMs >= s.cooldown)) {
    const [pc, ph, pl, pv] = s.history[HIST - 1], rising = vwap > s.history[0][3], falling = vwap < s.history[0][3];
    let side = null;
    if (rising && pl <= pv && pv <= pc && c > Math.max(ph, vwap)) side = 'C';
    if (falling && pc <= pv && pv <= ph && c < Math.min(pl, vwap)) side = 'P';
    if (side) { const strike = Math.floor(Math.round(c * 10000) / 10000 + 0.5), sym = osym(day, side, strike, o && o.root); s.pending = { sym, t: bar.endMs, side, close: c, rej: {} }; s.signals++; ev.push({ k: 'signal', sym, side, c, vwap }); }
  }
  s.history.push([c, h, l, vwap]); if (s.history.length > HIST) s.history.shift();
  return ev;
}

/** One option quote at receipt time tMs, prices in whole cents. Returns events. A bad quote (bid < 0 or ask < bid) must be filtered out by the caller. */
function onQuote(s, tMs, sym, bid, ask, bidSize, askSize, capC, o) { // o (optional, ssc3): { rejLog: true } keeps the last quote seen for a rejected signal // capC: entry price cap in cents (default 150 = the frozen rule; the ssc2 variant passes 300)
  const CAP = capC > 0 ? capC : 150, ev = []; expire(s, tMs, ev);
  if (s.pos && sym === s.pos.sym && tMs - s.pos.t > 240000 && !s.exitOrder) s.exitOrder = { t: s.pos.t + 240000, reason: 'time' };
  if (s.pos && sym === s.pos.sym) {
    if (s.exitOrder && tMs >= s.exitOrder.t + 1000 && bid > 0 && bidSize >= 1) {
      const exitC = Math.max(0, bid - SLIP), net = r2(exitC - s.pos.price - 2 * FEE);
      s.trades.push({ contract: sym, entry: new Date(s.pos.t).toISOString(), exit: new Date(tMs).toISOString(), entry_cents: s.pos.price, exit_cents: exitC, net, reason: s.exitOrder.reason });
      s.pnl += net; ev.push({ k: 'exit', sym, net, reason: s.exitOrder.reason }); s.pos = null; s.exitOrder = null; s.cooldown = tMs + 180000;
    } else if (!s.exitOrder && bidSize >= 1) {
      const move = bid - s.pos.price;
      if (move >= 12 || move <= -8) { s.exitOrder = { t: tMs, reason: move >= 12 ? 'target' : 'stop' }; ev.push({ k: 'trigger', reason: s.exitOrder.reason }); }
    }
  } else if (s.pending && sym === s.pending.sym && tMs >= s.pending.t + 1000) {
    const price = ask + SLIP, rej = s.pending.rej; if (o && o.rejLog) s.pending.q = [bid, ask, bidSize, askSize, new Date(tMs).toISOString()];
    if (!(bid > 0)) rej.no_bid = 1; if (ask - bid > 2) rej.spread = 1; if (Math.min(askSize, bidSize) < 1) rej.size = 1; if (price + 2 * FEE > CAP) rej.price_cap = 1; if (s.usedCash + price + FEE > 2000) rej.cash = 1;
    if (bid > 0 && ask - bid <= 2 && Math.min(askSize, bidSize) >= 1 && price + 2 * FEE <= CAP && s.usedCash + price + FEE <= 2000) {
      s.pos = { sym, t: tMs, price }; s.usedCash += price + FEE; s.fills++; s.pending = null; ev.push({ k: 'entry', sym, price });
    }
  }
  return ev;
}

function create(deps) {
  const D = deps, G = { rec: null, busy: false, err: '', lastSave: 0, saved: '' };
  const KEY = D.key || 'ssc', CAP = D.cap > 0 ? D.cap : 150; // defaults = the frozen book; ssc2 passes key 'ssc2' and cap 300
  /* ssc3 (James 2026-12-05: "yes, build ssc3 with the full session and QQQ"): optional symbol (QQQ), last signal minute, last bar minute, window close minute and rejection logging. All default to the frozen SPY 09:45-11:29 values, so ssc and ssc2 are unchanged. */
  const SYM = D.symbol || 'SPY', LB = D.lastBar > 0 ? D.lastBar : LAST_BAR, WC = D.windowClose > 0 ? D.windowClose : WINDOW_CLOSE, BO = (D.sigLast > 0 || SYM !== 'SPY') ? { sigLast: D.sigLast, root: SYM } : undefined, QO = D.rejLog ? { rejLog: true } : undefined;
  const FEED =D.feed === 'opra' ? 'opra' : 'indicative', log = (tag, o) => { try { if (D.slog) D.slog(tag, o); } catch (e) { /* logging never throws */ } };
  const fresh = day => ({ v: 1, day, started: new Date(D.now()).toISOString(), variant: { rules: 'spy_scalper.py frozen, commit 4512364' + (CAP !== 150 ? ' EXCEPT entry price cap ' + CAP + ' cents (variant ' + KEY + ')' : '') + (SYM !== 'SPY' || D.sigLast > 0 ? '; symbol ' + SYM + ', signals 09:45 to ' + Math.floor((D.sigLast > 0 ? D.sigLast : SIG_LAST) / 60) + ':' + String((D.sigLast > 0 ? D.sigLast : SIG_LAST) % 60).padStart(2, '0') + ' ET' : ''), bars: 'alpaca iex 1-min', quotes: FEED + ' latest quote polled ~1 s while a signal is pending or a position is open', staleMaxS: QSTALE_S, fills: 'simulated at observed quotes, no orders' }, eng: newState(), counts: { polls: 0, quoteErr: 0, noQuote: 0, drops: {}, lateSignals: 0 }, gaps: [], halt: '', curPath: [], final: false, unresolved: null });
  async function save(force) {
    const js = JSON.stringify(G.rec), t = D.now(); if (js === G.saved) return;
    if (!force && t - G.lastSave < 5000) return;
    await D.kset(KEY + ':' + G.rec.day, G.rec); G.saved = js; G.lastSave = t;
  }
  async function getBars(day, ms) { const d = await D.ap('/v2/stocks/bars', { symbols: SYM, timeframe: '1Min', start: new Date(etMs(day, WINDOW_OPEN)).toISOString(), end: new Date(ms).toISOString(), feed: 'iex', limit: 10000, adjustment: 'raw', sort: 'asc' }); return (d.bars || {})[SYM] || []; }
  /** Feed every newly completed bar (in order) to the engine. Returns true if something important happened (signal). */
  async function barStage(rec, ms, e) {
    const E = rec.eng, target = Math.min(e.min, LB); if (target < 571 || E.lastEnd >= target) return false;
    if (ms - etMs(rec.day, e.min) < 1000) return false; // the bar that ended at hh:mm:00 is asked for from hh:mm:01
    const have = new Map(); (await getBars(rec.day, ms)).forEach(b => { const end = Date.parse(b.t) + 60000; if (end <= ms) have.set(et(end).min, b); });
    let important = false;
    for (let m = E.lastEnd + 1; m <= target; m++) {
      const endMs = etMs(rec.day, m), b = have.get(m);
      if (rec.halt) { E.lastEnd = m; continue; }
      if (!b) { if (m === target && ms - endMs < 30000) return important; rec.halt = 'missing bar minute ' + m; rec.gaps.push(m); E.lastEnd = m; log(KEY + '_halt', { reason: rec.halt }); important = true; continue; }
      const c = +b.c, h = +b.h, l = +b.l, v = +b.v;
      if (![c, h, l, v].every(Number.isFinite) || !(l > 0 && l <= c && c <= h) || !(v > 0)) { rec.halt = 'invalid bar minute ' + m; rec.gaps.push(m); E.lastEnd = m; log(KEY + '_halt', { reason: rec.halt }); important = true; continue; }
      const ev = onBar(E, { endMs, minute: m, c, h, l, v }, rec.day, BO); E.lastEnd = m;
      ev.forEach(x => { if (x.k === 'signal') { important = true; rec.curPath = []; if (ms - endMs > 5000) rec.counts.lateSignals++; log(KEY + '_signal', { sym: x.sym, c: x.c, lateS: Math.round((ms - endMs) / 1000) }); } if (x.k === 'expire') log(KEY + '_expire', { sym: x.sym }); });
    }
    return important;
  }
  async function quoteStage(rec, ms) {
    const E = rec.eng, ev0 = []; expire(E, ms, ev0); ev0.forEach(x => log(KEY + '_expire', { sym: x.sym }));
    const sym = E.pos ? E.pos.sym : E.pending ? E.pending.sym : null; if (!sym) return ev0.length > 0;
    let j; rec.counts.polls++;
    try { j = await D.ap('/v1beta1/options/quotes/latest', { symbols: sym, feed: FEED }); } catch (err) { rec.counts.quoteErr++; G.err = KEY + ' quotes: ' + String(err && err.message || err).slice(0, 100); return false; }
    const rx = D.now(), q = (j.quotes || {})[sym], drop = why => { rec.counts.drops[why] = (rec.counts.drops[why] || 0) + 1; return false; };
    if (!q) { rec.counts.noQuote++; return false; }
    if (![q.bp, q.ap, q.bs, q.as].every(x => typeof x === 'number' && Number.isFinite(x))) return drop('missing_field');
    if (!(q.ap > 0) || q.bp < 0 || q.ap < q.bp) return drop('crossed_or_zero');
    if (!wholeCent(q.bp) || !wholeCent(q.ap)) return drop('not_whole_cent');
    if (q.bs < 0 || q.as < 0) return drop('bad_size');
    const vt = q.t ? Date.parse(q.t) : NaN; if (!Number.isFinite(vt) || rx - vt > QSTALE_S * 1000) return drop('stale');
    const last = rec.curPath[rec.curPath.length - 1];
    if (!last || last[1] !== q.bp || last[2] !== q.ap || last[3] !== q.bs || last[4] !== q.as) { if (rec.curPath.length < PATH_CAP) rec.curPath.push([new Date(rx).toISOString(), q.bp, q.ap, q.bs, q.as, q.t]); }
    const ev = onQuote(E, rx, sym, cents(q.bp), cents(q.ap), q.bs, q.as, CAP, QO); let important = false;
    ev.forEach(x => {
      if (x.k === 'entry') { important = true; log(KEY + '_entry', { sym: x.sym, price: x.price }); }
      if (x.k === 'trigger') log(KEY + '_trigger', { reason: x.reason });
      if (x.k === 'exit') { important = true; E.trades[E.trades.length - 1].path = rec.curPath.slice(); rec.curPath = []; log(KEY + '_exit', { sym: x.sym, net: x.net, reason: x.reason }); }
      if (x.k === 'expire') { important = true; log(KEY + '_expire', { sym: x.sym }); }
    });
    return important;
  }
  async function tick() {
    if (G.busy) return; G.busy = true; G.err = '';
    try {
      const ms = D.now(), e = et(ms); if (!isWeekday(e.day) || e.min < WINDOW_OPEN || e.min > WC) return;
      if (!G.rec || G.rec.day !== e.day) G.rec = (await D.kget(KEY + ':' + e.day)) || fresh(e.day), G.saved = JSON.stringify(G.rec);
      const rec = G.rec; if (rec.final) return;
      if (e.min === WC) { if (rec.eng.pos) { rec.unresolved = Object.assign({}, rec.eng.pos, { entry: new Date(rec.eng.pos.t).toISOString() }); log(KEY + '_unresolved', { sym: rec.eng.pos.sym }); } rec.final = true; await save(true); return; }
      let important = await barStage(rec, ms, e);
      if (await quoteStage(rec, ms)) important = true;
      await save(important || !G.saved);
    } catch (err) { G.err = KEY + ': ' + String(err && err.message || err).slice(0, 120); } finally { G.busy = false; }
  }
  return { tick, err: () => G.err, open: () => (G.rec && G.rec.eng && G.rec.eng.pos ? 1 : 0), rec: () => G.rec };
}
module.exports = { create, newState, onBar, onQuote, expire, osym, et, etMs, FEE, SLIP };
