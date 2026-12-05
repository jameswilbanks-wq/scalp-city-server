/* Extended-hours recorder (James 2026-12-05: "2. yes", answering "extend the recorder (record-only) to also cover after-hours (16:00 to 20:00) and pre-market (04:00 to 09:25) quotes for SPY and QQQ").
   RECORD ONLY. Measures spreads, quote ages and volume for SPY and QQQ in the two extended sessions around the regular day, where a gap-fade or gap-follow idea would have to trade, so any such idea is priced from data (docs/OVERNIGHT_23H.md).
   Sits beside src/overnight_rec.js (which covers 20:00 to 04:00 ET); the two never share state. No order path, no trading API, no book or signal reads it; every call is a GET on Alpaca's market-data host through the injected `ap`.
   One kv row per calendar trading day, key `ext:YYYY-MM-DD`, Mon..Fri, windows 04:00-09:25 ET (pre) and 16:00-20:00 ET (post):
     m[SYM]['HH:MM']  per-minute summary of the `iex` latest-quote feed polled every 15 s: n polls, last bid/ask/sizes, quote age (s), min/max spread, crossed/empty count
     s[SYM]['HH:MM']  the same for the `sip` feed, ONLY once a probe has shown our key can read it (otherwise empty)
     probe[]          every 5 min: does our key get sip / iex latest quotes in these windows (ok, error text, bid/ask, age)
     bars[SYM]        after 20:20 ET: 1-minute bars [t, o, h, l, c, v, n] for the extended minutes only (not 09:30-16:00), feed sip else iex, 15 min delayed on the free plan; barsFeed says which
     sum              per feed, symbol and window (pre/post): minutes, valid minutes, median and p90 spread, share of minutes with spread <= 2c / <= 5c
   IEX is one venue's book, not the national best bid and offer: its spreads can be wider or missing. The sip rows (when readable) are the better measure; the probe says whether they exist. Holidays are not filtered: a closed day just records empty or stale quotes.
   Kill switch EXT_REC=0. Never throws. */
'use strict';
const { etMs } = require('./spy_scalp_paper.js');
const SYMS = ['SPY', 'QQQ'], POLL_MS = 15000, PROBE_MS = 300000, FLUSH_MS = 300000, PRE = [240, 565], POST = [960, 1200], BARS_FROM = 1220 /* 20:20 ET */, BARS_RETRY_MS = 300000, KEEP_PROBES = 400, WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' });
function etp(ms) { const o = {}; FMT.formatToParts(new Date(ms)).forEach(p => { o[p.type] = p.value; }); return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour, mi: +o.minute, wd: o.weekday }; }
const ymd = (y, mo, d) => y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
const hhmm = p => String(p.h).padStart(2, '0') + ':' + String(p.mi).padStart(2, '0');
/* { day, win } while an extended window is running on a weekday, else null. pre = 04:00 to 09:24, post = 16:00 to 19:59 ET. */
function windowOf(ms) {
  const p = etp(ms), m = p.h * 60 + p.mi; if (!WEEKDAYS.includes(p.wd)) return null; const day = ymd(p.y, p.mo, p.d);
  if (m >= PRE[0] && m < PRE[1]) return { day, win: 'pre' }; if (m >= POST[0] && m < POST[1]) return { day, win: 'post' }; return null;
}
const winOfKey = k => { const m = +k.slice(0, 2) * 60 + +k.slice(3, 5); return m >= PRE[0] && m < PRE[1] ? 'pre' : m >= POST[0] && m < POST[1] ? 'post' : null; };
const med = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
const q = (a, f) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(f * s.length))]; };
const r4 = x => Math.round(x * 10000) / 10000;

function summarize(rec) {
  const sum = {};
  [['iex', rec.m], ['sip', rec.s]].forEach(([feed, src]) => SYMS.forEach(s => ['pre', 'post'].forEach(w => {
    const keys = Object.keys((src && src[s]) || {}).filter(k => winOfKey(k) === w); if (!keys.length) return;
    const rows = keys.map(k => src[s][k]), good = rows.filter(x => x.bid > 0 && x.ask > 0 && x.ask >= x.bid), sp = good.map(x => r4(x.ask - x.bid));
    ((sum[feed] = sum[feed] || {})[s] = sum[feed][s] || {})[w] = { polls: rows.reduce((a, x) => a + x.n, 0), minutes: rows.length, validMinutes: good.length, spreadMedian: med(sp), spreadP90: q(sp, 0.9), shareLE2c: sp.length ? r4(sp.filter(x => x <= 0.02).length / sp.length) : null, shareLE5c: sp.length ? r4(sp.filter(x => x <= 0.05).length / sp.length) : null };
  })));
  return sum;
}
const fresh = day => ({ v: 1, day, started: null, m: {}, s: {}, probe: [], bars: {}, barsFeed: null, barsTries: 0, barsDone: false, sipOk: false, sum: {}, counts: { polls: 0, errs: 0 }, lastErr: '' });

function create(D) {
  const log = (tag, o) => { try { if (D.slog) D.slog(tag, o); } catch (e) { /* logging never throws */ } };
  let rec = null, lastPoll = 0, lastProbe = 0, lastFlush = 0, lastBarsTry = 0, wasIn = false, busy = false;
  const err = (r, e) => { r.counts.errs++; r.lastErr = String(e && e.message || e).slice(0, 140); };
  async function load(day) { if (rec && rec.day === day) return rec; let r = null; try { r = await D.kget('ext:' + day); } catch (e) { r = null; } rec = (r && r.v === 1) ? r : fresh(day); const f = fresh(day); Object.keys(f).forEach(k => { if (rec[k] === undefined) rec[k] = f[k]; }); lastFlush = D.now(); return rec; }
  async function flush() { try { rec.sum = summarize(rec); lastFlush = D.now(); await D.kset('ext:' + rec.day, rec); } catch (e) { log('ext_save_error', { e: String(e && e.message || e).slice(0, 120) }); } }
  function oneQuote(j, s, nowMs) { const x = j && j.quotes && j.quotes[s]; if (!x) return null; const t = x.t ? Date.parse(x.t) : NaN; return { bid: +x.bp, ask: +x.ap, bs: +x.bs, as: +x.as, age: Number.isFinite(t) ? Math.round((nowMs - t) / 1000) : null }; }
  function fold(store, j, nowMs, key) {
    SYMS.forEach(s => {
      const x = oneQuote(j, s, nowMs), mm = (store[s] = store[s] || {}), row = (mm[key] = mm[key] || { n: 0, bad: 0, bid: null, ask: null, bs: null, as: null, age: null, smin: null, smax: null });
      row.n++; if (!x) { row.bad++; return; }
      row.bid = x.bid; row.ask = x.ask; row.bs = x.bs; row.as = x.as; row.age = x.age;
      if (!(x.bid > 0 && x.ask > 0 && x.ask >= x.bid)) { row.bad++; return; }
      const sp = r4(x.ask - x.bid); row.smin = row.smin === null ? sp : Math.min(row.smin, sp); row.smax = row.smax === null ? sp : Math.max(row.smax, sp);
    });
  }
  async function poll(nowMs, p) {
    lastPoll = nowMs; rec.counts.polls++; if (!rec.started) rec.started = new Date(nowMs).toISOString(); const key = hhmm(p);
    try { fold(rec.m, await D.ap('/v2/stocks/quotes/latest', { symbols: SYMS.join(','), feed: 'iex' }), nowMs, key); } catch (e) { err(rec, e); }
    if (rec.sipOk) { try { fold(rec.s, await D.ap('/v2/stocks/quotes/latest', { symbols: SYMS.join(','), feed: 'sip' }), nowMs, key); } catch (e) { err(rec, e); } }
  }
  async function probe(nowMs, p) {
    lastProbe = nowMs;
    for (const feed of ['sip', 'iex']) {
      const e = { t: hhmm(p), feed, ok: false };
      try { const j = await D.ap('/v2/stocks/quotes/latest', { symbols: 'SPY', feed }), x = oneQuote(j, 'SPY', nowMs); e.ok = !!x; if (x) { e.bid = x.bid; e.ask = x.ask; e.age = x.age; } else e.err = 'no quote returned'; } catch (er) { e.err = String(er && er.message || er).slice(0, 100); }
      if (feed === 'sip') rec.sipOk = e.ok; rec.probe.push(e);
    }
    while (rec.probe.length > KEEP_PROBES) rec.probe.shift();
  }
  async function getBars(day, nowMs) {
    lastBarsTry = nowMs; rec.barsTries++; const start = new Date(etMs(day, 240)).toISOString(), end = new Date(etMs(day, 1200)).toISOString(); let lastE = null;
    for (const feed of ['sip', 'iex']) {
      try {
        const out = {}; let tok = '';
        for (let i = 0; i < 6; i++) {
          const j = await D.ap('/v2/stocks/bars', { symbols: SYMS.join(','), timeframe: '1Min', start, end, feed, limit: 10000, adjustment: 'raw', sort: 'asc', page_token: tok || undefined });
          Object.keys(j.bars || {}).forEach(s => { (out[s] = out[s] || []).push(...j.bars[s].map(b => [b.t, b.o, b.h, b.l, b.c, b.v, b.n]).filter(b => { const e = etp(Date.parse(b[0])), m = e.h * 60 + e.mi; return !(m >= 570 && m < 960); })); });
          tok = j.next_page_token || ''; if (!tok) break;
        }
        rec.bars = out; rec.barsFeed = feed; rec.barsDone = true; rec.barsErr = ''; lastE = null; break;
      } catch (e) { lastE = e; }
    }
    if (lastE) { rec.barsErr = String(lastE && lastE.message || lastE).slice(0, 140); err(rec, lastE); if (rec.barsTries >= 3) rec.barsDone = true; }
    await flush();
  }
  async function tick() {
    if (busy) return; busy = true;
    try {
      const nowMs = D.now(), p = etp(nowMs), w = windowOf(nowMs), m = p.h * 60 + p.mi;
      if (w) {
        await load(w.day); wasIn = true;
        if (nowMs - lastProbe >= PROBE_MS) await probe(nowMs, p);
        if (nowMs - lastPoll >= POLL_MS) await poll(nowMs, p);
        if (nowMs - lastFlush >= FLUSH_MS) await flush();
      } else {
        if (wasIn && rec) { wasIn = false; await flush(); }
        if (m >= BARS_FROM && WEEKDAYS.includes(p.wd) && nowMs - lastBarsTry >= BARS_RETRY_MS) { const d = ymd(p.y, p.mo, p.d); await load(d); if (rec.started && !rec.barsDone) await getBars(d, nowMs); }
      }
    } catch (e) { log('ext_error', { e: String(e && e.message || e).slice(0, 120) }); } finally { busy = false; }
  }
  return { tick, state: () => rec };
}

module.exports = { create, windowOf, summarize, SYMS };
