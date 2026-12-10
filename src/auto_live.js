/* AUTO book, LIVE VERSION 2 (James 2026-11-28: "push this to live only on my page ... toggle switch ... entire trading time ... spy, qqq, and mag 7 with pltr ... override and close out any order early ... preference to the ticker with the most positive signals. auto close any order that reaches 100% no matter what").
   PAPER ONLY, SIMULATED FILLS (buy at the ask, sell at the bid). No broker order of any kind is sent from this file. Deterministic code only.
   NOT VALIDATED: the version 1 rules FAILED the stock-history test (bt39) and the version 2 changes are untested. The test files (auto_rules.js, study_auto.js) are unchanged; this file reuses their functions.
   Everything outside comes in through `d`, so the tests run offline. */
'use strict';
const R = require('./auto_rules.js');

/* James 2026-11-30: "auto buys will be same day only and spy qqq only". New entries: these two, and only an option that expires today (checked after the pick, in enter()). */
const SYMS = ['SPY', 'QQQ'];
/* James 2026-12-01 (VERSION 3, after the 12-01 review of 18 trades): "a yes, b. yes c. yes". (a) first entry 9:45 ET (was 9:30: the 5 entries before 9:38 ET went 1 won, -$160). (b) BE_ARM: once the bid has been up 15% on the price paid, sell if it falls back to the price paid. (c) exits are also checked every 5 s (server.js fastAuto). Untested, picked from the same 18 trades; forward paper only. */
/* James 2026-12-07 (Alpaca opened extended-hours options on SPY and QQQ): "manage orders until 16:15 and let's open trades during the early session also if rules are met and auto is turned on". (1) On a regular 16:00 close the open auto trades keep every exit and are sold at 16:14 (SPY/QQQ options trade to 16:15); entries still stop 5 minutes before the close. (2) New entries are also allowed 7:30-9:25 ET from a separate early board of the SAME seven signals on extended-hours bars (the opening range is blank before 10:00, so VWAP, EMA and MACD must all agree). 9:25-9:45 stays closed to entries (the 12-01 rule). Fails closed: stale bars, stale option quotes (120 s) or missing levels skip the entry. Untested forward paper only. */
const L = Object.freeze({ EARLY_FIRST: 450, EARLY_LAST: 565, POST_FLAT: 974, REG_CLOSE: 960, FIRST_MIN: 585, BE_ARM: 0.15, LAST_BEFORE_CLOSE: 5, FLAT_BEFORE_CLOSE: 1, TARGET: 1.0, SIG_FRESH_MS: 150000, PRICE_FRESH_MS: 120000, QUOTE_STALE_MS: 180000 });
const hours = close => ({ first: L.FIRST_MIN, last: close - L.LAST_BEFORE_CLOSE, flat: close === L.REG_CLOSE ? L.POST_FLAT : close - L.FLAT_BEFORE_CLOSE });
const inWindow = (min, early, H) => early ? min >= L.EARLY_FIRST && min <= L.EARLY_LAST : min >= H.first && min <= H.last;
const r2 = v => Math.round(v * 100) / 100;
const book = r => { const k = r.autok = r.autok || { open: [], trades: [], pnl: 0 }; k.last = k.last || {}; k.notes = k.notes || []; return k; };

/* open tickers and last exit times are rebuilt from the journal, so a restart cannot forget them */
function dayState(k, minOf) {
  const s = R.newDay(); s.entries = k.open.length + k.trades.length; s.losses = k.trades.filter(t => t.pnl < 0).length;
  k.open.forEach(p => { s.open[p.sym] = p; }); k.trades.forEach(t => { const m = minOf(Date.parse(t.exitT)); if (s.lastExit[t.sym] === undefined || m > s.lastExit[t.sym]) s.lastExit[t.sym] = m; });
  return s;
}
/* NO DAILY LIMITS (James 2026-11-30: "no limit trading ... trade as much as possible to work out the bugs and get as much data as possible", then "yes" to the table).
   Removed here: 4 entries a day, stop after 2 losing trades, 2 open at once. Kept: 1 open per ticker (so at most one per ticker in SYMS) and the 15-minute wait after an exit.
   auto_rules.js keeps its frozen numbers for the study; only this live book stops using the three. The $400 premium cap and the SPY/QQQ combined cap are checked in enter(). */
function blocked(day, sym, min) {
  if (day.open[sym]) return 'already open in this symbol';
  if (day.lastExit[sym] !== undefined && min - day.lastExit[sym] < R.K.COOLDOWN_MIN) return 'waiting 15 minutes after the last exit';
  return null;
}
/* James's preference: most signals (all seven) pointing the trade's way, then more trend signals, then more room per dollar risked, then list order */
function rank(a, b) { return (b.agree - a.agree) || (b.trendN - a.trendN) || (a.room === b.room ? 0 : a.room > b.room ? -1 : 1) || SYMS.indexOf(a.sym) - SYMS.indexOf(b.sym); }

/* exits for one open position, first one that applies. May ratchet p.tr. u = fresh stock price or null. fresh = the option quote is recent. */
function exitReason(p, o) {
  if (p.manual) return 'manual';
  if (o.fresh && o.bid >= p.entryAsk * (1 + L.TARGET) - 1e-9) return 'auto target 100%'; // James: no matter what; before every automatic exit
  if (o.min >= p.flatMin) return 'time';
  if (!o.fresh) return null;
  const prem = R.premiumExit(p.entryAsk, p.peak, o.bid); if (prem) return prem;
  if ((p.peak || 0) >= p.entryAsk * (1 + L.BE_ARM) - 1e-9 && o.bid <= p.entryAsk + 1e-9) return 'break-even'; // version 3: was up 15%, now back to the price paid (the +50% give-back above fires first when both apply)
  if (o.u > 0) { if (R.stopHit(p.tr, o.u)) return 'stock stop'; R.advance(p.tr, o.u); }
  if (p.flip) return 'trend flip';
  if (R.noProgress(p.tr, o.min)) return 'no progress';
  return null;
}

function create(d) {
  const KEY = d.key || 'autok', NAME = d.name || 'auto', bk = r => { r[KEY] = r[KEY] || { open: [], trades: [], pnl: 0 }; const k = r[KEY]; k.last = k.last || {}; k.notes = k.notes || []; return k; }; // AUTO v2 reuses this engine
  let seenPass = null, busy = false;
  /* James 2026-12-02 ("yes" to skip-count logging): the 12-note buffer below forgets skips within hours. Every skip is also counted by reason (k.skips) and logged with the stock price (k.skipLog, newest 300), so a later review can see what price did after each one. Logging only: no entry or exit rule reads these. */
  const ctxPx = {};
  const note = (k, text) => {
    const m = /^(SPY|QQQ) (call|put): skipped, (.+)$/.exec(text);
    if (m) {
      const why = m[3].replace(/\$\d+/g, '$N'); k.skips = k.skips || {}; k.skips[why] = (k.skips[why] || 0) + 1;
      k.skipLog = k.skipLog || []; k.skipLog.push({ t: d.now(), sym: m[1], side: m[2], why, px: ctxPx[m[1]] || null }); if (k.skipLog.length > 300) k.skipLog.shift();
    }
    const last = k.notes[k.notes.length - 1]; if (last && last.text === text) { last.t = d.now(); return; } k.notes.push({ t: d.now(), text }); if (k.notes.length > 12) k.notes.shift();
  };

  /* read one completed pass of the signal board. Keeps each ticker's last direction in today's journal; the first reading of the day only sets the starting point. Returns entry candidates. */
  function observe(r, rows, early) {
    const k = bk(r), now = d.now(), out = [], last = early ? (k.lastE = k.lastE || {}) : k.last; // the early board (extended-hours bars, VWAP from the first bar) keeps its own last direction so the 9:30 handoff to the regular board can never look like a new signal
    for (const sym of SYMS) {
      const x = rows[sym]; if (!x || x.stale || !x.grp || !(x.asOf > 0) || d.dayOf(x.asOf) !== r.day) continue;
      const prev = last[sym]; if (prev && x.asOf <= prev.t) continue;
      last[sym] = { t: x.asOf, dir: x.grp.dir };
      if (!prev) continue;
      for (const p of k.open) if (p.sym === sym && x.asOf >= Math.floor(p.t0 / 60000) * 60000 && R.flipped(p.dir, prev.dir, x.grp.dir)) p.flip = true;
      if (now - (x.asOf + 60000) > L.SIG_FRESH_MS) continue;
      const side = R.trigger(prev.dir, x.grp); if (!side) continue;
      out.push({ sym, side, agree: side === 1 ? x.nBuy : x.nSell, trendN: x.grp.n, px: x.px });
    }
    return out;
  }

  const offWhy = (r, early) => !d.master ? 'switched off on the server (AUTO_ON=0)' : r.autoOn !== true ? 'off' : r.shut ? 'stopped for the day' : !(early ? d.earlyOpen && d.earlyOpen() : d.marketOpen()) ? 'market closed' : null;

  async function enter(r, cands, early) {
    const k = bk(r); if (offWhy(r, early) || !cands.length) return;
    const close = await d.closeMin(r.day); if (!close) { note(k, 'no entries: today\'s closing time could not be read'); return; }
    const H = hours(close), min = d.minOf(d.now()); if (!inWindow(min, early, H)) return;
    let px = {}; try { px = await d.latest(cands.map(c => c.sym)); } catch (e) { /* the signal price is used */ }
    const ready = [];
    for (const c of cands) {
      ctxPx[c.sym] = c.px; // for the skip log only
      const levels = d.levels(c.sym, r.day); if (!levels) { note(k, c.sym + ': skipped, price levels not loaded yet'); continue; }
      const q = px[c.sym], price = q && d.now() - q.t <= L.PRICE_FRESH_MS ? q.p : c.px, p = R.plan(c.side, price, levels); ctxPx[c.sym] = price;
      if (!p.ok) { note(k, c.sym + ' ' + (c.side === 1 ? 'call' : 'put') + ': skipped, ' + p.why); continue; }
      ready.push(Object.assign({}, c, { price, plan: p, room: p.room }));
    }
    ready.sort(rank);
    for (const c of ready) {
      const side = c.side === 1 ? 'call' : 'put', tag = c.sym + ' ' + side;
      const why = offWhy(r, early) || blocked(dayState(k, d.minOf), c.sym, d.minOf(d.now())); if (why) { note(k, tag + ': skipped, ' + why); continue; }
      const no = d.gate && d.gate(c.sym, c.side); if (no) { note(k, tag + ': skipped, ' + no); continue; }
      let pk; try { pk = await d.pick(c.sym, c.side, c.price, R.K.MAX_PREM); } catch (e) { pk = { why: 'could not load option data' }; }
      if (pk.why) { note(k, tag + ': skipped, ' + pk.why); continue; }
      if (pk.exp !== r.day) { note(k, tag + ': skipped, no same-day option (nearest expires ' + pk.exp + ')'); continue; } // the shared picker returns the nearest listed expiry, which is not always today
      const cost = r2(pk.ask * 100);
      if (cost > R.K.MAX_PREM) { note(k, tag + ': skipped, costs $' + cost.toFixed(0) + ', over the $' + R.K.MAX_PREM + ' limit'); continue; }
      const now = d.now(), m = d.minOf(now), late = d.rec() !== r ? 'the day changed' : offWhy(r, early) || blocked(dayState(k, d.minOf), c.sym, m) || (!inWindow(m, early, H) ? 'too late in the day' : null); // everything is checked again after the wait for the option quote
      if (late) { note(k, tag + ': skipped, ' + late); continue; }
      const corr = d.corrBlocks(r, c.sym, cost); if (corr) { note(k, tag + ': skipped, SPY/QQQ open risk would be $' + corr.next.toFixed(0) + ', over the combined cap'); continue; }
      /* James 2026-12-02 ("yes build A and B"): tag only, nothing is blocked. If the other ticker holds the opposite side right now, the new trade carries `opposed` and a shadow row records that a block rule would have skipped it. */
      const opp = k.open.find(x => x.sym !== c.sym && x.dir === -c.side && !x.manual);
      const opposed = opp ? { sym: opp.sym, type: opp.type, t0: opp.t0 } : null;
      if (opposed) { k.shadow = k.shadow || []; k.shadow.push({ t: now, sym: c.sym, side, why: 'would have been blocked: opposite side open in ' + opp.sym, px: c.price }); if (k.shadow.length > 100) k.shadow.shift(); }
      k.open.push({ opposed, book: NAME, sym: c.sym, dir: c.side, type: pk.type, strike: pk.strike, exp: pk.exp, inst: pk.inst, qty: 1, t0: now, entryAsk: pk.ask, entryBid: pk.bid, entryU: c.price, qAge: pk.qAge, iv: pk.iv, delta: pk.delta, peak: pk.bid, flatMin: d.regularOnly ? close - L.FLAT_BEFORE_CLOSE : H.flat, agree: c.agree, trendN: c.trendN, early: early || undefined, tr: R.openTrade(c.side, c.price, c.plan, m) });
      note(k, tag + ': bought, ' + c.agree + ' of 7 signals agreed');
      d.logSignal(c.sym, { dir: c.side, trig: NAME }, c.price, 'entered', NAME + ' 1x ' + pk.type + ' ' + pk.strike + ' exp ' + pk.exp + ' @ ask $' + pk.ask.toFixed(2) + ' (' + c.agree + ' of 7 signals)');
      d.save();
    }
  }

  /* called from tick() while the market is open. Acts once per finished pass of the signal board, so all tickers are ranked against each other. */
  async function look(rows, passAt, early) {
    const r = d.rec(); if (!r || busy || !passAt || passAt === seenPass) return;
    busy = true;
    try { seenPass = passAt; await enter(r, observe(r, rows || {}, early), early); d.save(); } finally { busy = false; }
  }

  let managing = false; // the 5 s loop, the 20 s tick and a manual close all call manage(); only one pass at a time, so one position can never be closed twice
  async function manage() {
    if (managing) return; managing = true;
    try { await manageOnce(); } finally { managing = false; }
  }
  async function manageOnce() {
    const r = d.rec(), k = r && r[KEY]; if (!k || !k.open.length) return;
    const by = await d.quotes(k.open.map(p => p.inst));
    let px = {}; try { px = await d.latest(Array.from(new Set(k.open.map(p => p.sym)))); } catch (e) { /* option and time exits still run */ }
    for (const p of k.open.slice()) {
      const q = by[p.inst]; if (!q) continue; const bid = +q.bid_price; if (!(bid >= 0)) continue;
      const now = d.now(), age = q.updated_at ? now - Date.parse(q.updated_at) : null, fresh = age === null || age <= L.QUOTE_STALE_MS, min = d.minOf(now);
      if (!fresh && !p.manual && min < p.flatMin) continue;
      const s = px[p.sym], u = s && now - s.t <= L.PRICE_FRESH_MS ? s.p : null;
      if (fresh) p.peak = Math.max(p.peak || 0, bid);
      p.live = { bid, ask: +q.ask_price, t: now, age }; if (u) p.u = u; try { require('./openlog.js').note(r.day, p, bid, +q.ask_price, now); } catch (e) { /* logging only */ } // bt69 path log (James 2026-12-10: "yes")
      const reason = exitReason(p, { bid, u, min, fresh }) || (fresh && d.extraExit && d.extraExit(p)); if (!reason) continue;
      const pnl = r2((bid - p.entryAsk) * 100);
      k.trades.push({ sym: p.sym, type: p.type, strike: p.strike, exp: p.exp, qty: 1, entryT: new Date(p.t0).toISOString(), entryAsk: p.entryAsk, entryBid: p.entryBid, exitT: new Date(now).toISOString(), exitBid: bid, exitAsk: +q.ask_price, pnl, peakBid: p.peak, reason, inst: p.inst, trig: NAME, entryU: p.entryU, exitU: u, stopU: p.tr.stop, targetU: p.tr.target, agree: p.agree, trendN: p.trendN, entryQAge: p.qAge, exitQAge: age, opposed: p.opposed || null });
      k.pnl = r2(k.pnl + pnl); k.open = k.open.filter(x => x !== p);
    }
    d.save();
  }
  return { look, manage, observe, enter };
}
module.exports = { inWindow, levelList: R.levelList, SYMS, L, hours, book, dayState, blocked, rank, exitReason, create };
