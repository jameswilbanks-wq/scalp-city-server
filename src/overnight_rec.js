/* Overnight recorder (James 2026-12-05: "yes, item 1", after "let's think of a stock only trading book strategy that can take advantage of this").
   RECORD ONLY. Measures what the Nasdaq 23/5 overnight session looks like for SPY and QQQ so any stock strategy is priced from data, not assumed (docs/OVERNIGHT_23H.md).
   No order path, no trading API, no book or signal reads it; every call is a GET on Alpaca's market-data host through the injected `ap`.
   One kv row per trade date, key `ovn:YYYY-MM-DD`, covering the evening before (20:00 ET Sun..Thu) through 04:00 ET (Mon..Fri):
     m[SYM]['HH:MM']  per-minute summary of the free `overnight` latest-quote feed polled every 15 s: n polls, last bid/ask/sizes, quote age (s), min/max spread, crossed/empty count
     probe[]          every 5 min: does our key get sip / iex / boats quotes overnight (ok, error text, bid/ask, age)
     bars[SYM]        after 04:20 ET: the whole session as 1-minute BOATS bars [t, o, h, l, c, v, n] (that feed is 15 min delayed on the free plan)
     sum[SYM]         polls, valid-quote minutes, median and p90 of the per-minute spread, share of minutes with spread <= 2c / <= 5c
   Kill switch OVERNIGHT_REC=0. Never throws. */
'use strict';
const { etMs } = require('./spy_scalp_paper.js');
const SYMS = ['SPY', 'QQQ'], POLL_MS = 15000, PROBE_MS = 300000, BARS_FROM = 260 /* 04:20 ET */, BARS_UNTIL = 540, FEEDS = ['sip', 'iex', 'boats'], KEEP_PROBES = 400;
const FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' });
function etp(ms) { const o = {}; FMT.formatToParts(new Date(ms)).forEach(p => { o[p.type] = p.value; }); return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour, mi: +o.minute, wd: o.weekday }; }
const ymd = (y, mo, d) => y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
const shift = (day, n) => { const t = new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10) + n)); return t.toISOString().slice(0, 10); };
const hhmm = p => String(p.h).padStart(2, '0') + ':' + String(p.mi).padStart(2, '0');
/* The trade date an instant belongs to while the overnight session is running, else null. Evenings 20:00 to 23:59 (Sun..Thu) belong to the NEXT calendar day; 00:00 to 03:59 (Mon..Fri) to the same day. */
function sessionOf(ms) {
  const p = etp(ms), m = p.h * 60 + p.mi, day = ymd(p.y, p.mo, p.d);
  if (m >= 1200) return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu'].includes(p.wd) ? shift(day, 1) : null;
  if (m < 240) return ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].includes(p.wd) ? day : null;
  return null;
}
const med = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
const q = (a, f) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(f * s.length))]; };
const r4 = x => Math.round(x * 10000) / 10000;

function summarize(rec) {
  const sum = {};
  SYMS.forEach(s => {
    const rows = Object.keys((rec.m && rec.m[s]) || {}).map(k => rec.m[s][k]), good = rows.filter(x => x.bid > 0 && x.ask > 0 && x.ask >= x.bid), sp = good.map(x => r4(x.ask - x.bid));
    sum[s] = { polls: rows.reduce((a, x) => a + x.n, 0), minutes: rows.length, validMinutes: good.length, spreadMedian: med(sp), spreadP90: q(sp, 0.9), shareLE2c: sp.length ? r4(sp.filter(x => x <= 0.02).length / sp.length) : null, shareLE5c: sp.length ? r4(sp.filter(x => x <= 0.05).length / sp.length) : null };
  });
  return sum;
}
const fresh = day => ({ v: 1, day, started: null, m: {}, probe: [], bars: {}, barsTries: 0, barsDone: false, sum: {}, counts: { polls: 0, errs: 0 }, lastErr: '' });

function create(D) {
  const log = (tag, o) => { try { if (D.slog) D.slog(tag, o); } catch (e) { /* logging never throws */ } };
  let rec = null, lastPoll = 0, lastProbe = 0, lastFlushMin = '', busy = false, lastBarsTry = 0;
  const err = (r, e) => { r.counts.errs++; r.lastErr = String(e && e.message || e).slice(0, 140); };
  async function load(day) { if (rec && rec.day === day) return rec; let r = null; try { r = await D.kget('ovn:' + day); } catch (e) { r = null; } rec = (r && r.v === 1) ? r : fresh(day); ['m', 'probe', 'bars', 'sum', 'counts'].forEach(k => { if (rec[k] === undefined) rec[k] = fresh(day)[k]; }); return rec; }
  async function flush() { try { rec.sum = summarize(rec); await D.kset('ovn:' + rec.day, rec); } catch (e) { log('ovn_save_error', { e: String(e && e.message || e).slice(0, 120) }); } }
  function oneQuote(j, s, nowMs) { const x = j && j.quotes && j.quotes[s]; if (!x) return null; const t = x.t ? Date.parse(x.t) : NaN; return { bid: +x.bp, ask: +x.ap, bs: +x.bs, as: +x.as, age: Number.isFinite(t) ? Math.round((nowMs - t) / 1000) : null }; }
  async function poll(nowMs, p) {
    lastPoll = nowMs; rec.counts.polls++; if (!rec.started) rec.started = new Date(nowMs).toISOString();
    let j; try { j = await D.ap('/v2/stocks/quotes/latest', { symbols: SYMS.join(','), feed: 'overnight' }); } catch (e) { err(rec, e); return; }
    const key = hhmm(p);
    SYMS.forEach(s => {
      const x = oneQuote(j, s, nowMs), mm = (rec.m[s] = rec.m[s] || {}), row = (mm[key] = mm[key] || { n: 0, bad: 0, bid: null, ask: null, bs: null, as: null, age: null, smin: null, smax: null });
      row.n++; if (!x) { row.bad++; return; }
      row.bid = x.bid; row.ask = x.ask; row.bs = x.bs; row.as = x.as; row.age = x.age;
      if (!(x.bid > 0 && x.ask > 0 && x.ask >= x.bid)) { row.bad++; return; }
      const sp = r4(x.ask - x.bid); row.smin = row.smin === null ? sp : Math.min(row.smin, sp); row.smax = row.smax === null ? sp : Math.max(row.smax, sp);
    });
    if (key !== lastFlushMin) { lastFlushMin = key; await flush(); }
  }
  async function probe(nowMs, p) {
    lastProbe = nowMs;
    for (const feed of FEEDS) {
      const e = { t: hhmm(p), feed, ok: false };
      try { const j = await D.ap('/v2/stocks/quotes/latest', { symbols: 'SPY', feed }), x = oneQuote(j, 'SPY', nowMs); e.ok = !!x; if (x) { e.bid = x.bid; e.ask = x.ask; e.age = x.age; } else e.err = 'no quote returned'; } catch (er) { e.err = String(er && er.message || er).slice(0, 100); }
      rec.probe.push(e);
    }
    while (rec.probe.length > KEEP_PROBES) rec.probe.shift();
  }
  async function getBars(day, nowMs) {
    lastBarsTry = nowMs; rec.barsTries++;
    const start = new Date(etMs(shift(day, -1), 1200)).toISOString(), end = new Date(etMs(day, 240)).toISOString(), out = {}; let tok = '';
    try {
      for (let i = 0; i < 6; i++) {
        const j = await D.ap('/v2/stocks/bars', { symbols: SYMS.join(','), timeframe: '1Min', start, end, feed: 'boats', limit: 10000, adjustment: 'raw', sort: 'asc', page_token: tok || undefined });
        Object.keys(j.bars || {}).forEach(s => { (out[s] = out[s] || []).push(...j.bars[s].map(b => [b.t, b.o, b.h, b.l, b.c, b.v, b.n])); });
        tok = j.next_page_token || ''; if (!tok) break;
      }
      rec.bars = out; rec.barsDone = true; rec.barsErr = '';
    } catch (e) { rec.barsErr = String(e && e.message || e).slice(0, 140); err(rec, e); if (rec.barsTries >= 3) rec.barsDone = true; }
    await flush();
  }
  async function tick() {
    if (busy) return; busy = true;
    try {
      const nowMs = D.now(), p = etp(nowMs), day = sessionOf(nowMs), m = p.h * 60 + p.mi;
      if (day) {
        await load(day);
        if (nowMs - lastPoll >= POLL_MS) await poll(nowMs, p);
        if (nowMs - lastProbe >= PROBE_MS) await probe(nowMs, p);
      } else if (m >= BARS_FROM && m < BARS_UNTIL && ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].includes(p.wd) && nowMs - lastBarsTry >= 300000) {
        const d = ymd(p.y, p.mo, p.d); await load(d);
        if (rec.started && !rec.barsDone) await getBars(d, nowMs);
      }
    } catch (e) { log('ovn_error', { e: String(e && e.message || e).slice(0, 120) }); } finally { busy = false; }
  }
  return { tick, state: () => rec };
}

module.exports = { create, sessionOf, summarize, SYMS };
