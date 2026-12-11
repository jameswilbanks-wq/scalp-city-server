/* Local runner for bt70, the ORB15-2 backtest (docs/orb15-2-backtest-spec.md, FROZEN 2026-12-10). RESEARCH ONLY: GET requests to Alpaca market data (data.alpaca.markets) only when an option's bars are not cached. No server, Supabase, orders or trading endpoints.
   node tools/run_orb15_2_local.js layerb   # no network: Layer B, underlying R per model, 2016-2023. Writes harness_local/orb15_2/layerB.json.
   node tools/run_orb15_2_local.js check    # no network: Layer A signals 2024-03-01 to 2026-11-11 and how many of their option bars are already cached. No result.
   node tools/run_orb15_2_local.js run      # Layer A + the decision. Option bars missing from every cache are fetched: needs env ALPACA_KEY_ID and ALPACA_SECRET (never printed or saved) and runs only after 16:15 ET. Cached, so a stopped run resumes. */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');
const S = require('../studies/study_orb15_2.js');
const REPO = path.join(__dirname, '..'), DIR = path.join(REPO, 'harness_local', 'orb15_2'), CACHE = path.join(DIR, 'cache');
const READ_CACHES = [CACHE, path.join(REPO, 'harness_local', 'orb_exit_grid', 'cache'), path.join(REPO, 'harness_local', 'profit_target', 'cache')];
const A_FROM = '2024-03-01', A_TO = '2026-11-11', B_FROM = '2016-01-01', B_TO = '2023-12-31', HOST = 'https://data.alpaca.markets';
const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const et = ms => { const p = {}; fmt.formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; }); return { day: p.year + '-' + p.month + '-' + p.day, min: (+p.hour % 24) * 60 + +p.minute }; };
const busy = ms => { const e = et(ms), dow = new Date(e.day + 'T12:00:00Z').getUTCDay(); return dow >= 1 && dow <= 5 && e.min >= 565 && e.min < 975; };
const log = m => console.log(new Date().toISOString().slice(11, 19) + ' ' + m);
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(path.join(REPO, f))).digest('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* one symbol's regular-session 1-minute bars by ET day, { t, min, o, h, l, c, v } */
function days(sym, from, to) {
  const out = {};
  for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) {
    const f = path.join(REPO, 'harness_local', 'sig', 'cache', sym + '_' + y + '.json'); if (!fs.existsSync(f)) continue;
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    for (let i = 0; i < d.t.length; i++) { const e = et(d.t[i]); if (e.min < 570 || e.min >= 960 || e.day < from || e.day > to) continue; (out[e.day] = out[e.day] || []).push({ t: d.t[i], min: e.min, o: d.o[i], h: d.h[i], l: d.l[i], c: d.c[i], v: d.v[i] }); }
  }
  return out;
}
/* sessions = days with a complete opening range (15 bars 9:30-9:44) in either symbol */
const fullOR = b => b.filter(x => x.min >= 570 && x.min <= 584).length >= 15;
/* every trade signal: [{ sym, day, model, s, u }] plus skip counts */
function trades(from, to, skip) {
  const out = [], sess = new Set();
  for (const sym of ['SPY', 'QQQ']) {
    const D = days(sym, from, to);
    for (const day of Object.keys(D).sort()) {
      const today = D[day]; if (!fullOR(today)) { skip('opening range incomplete'); continue; } sess.add(day);
      for (const s of S.signals(today)) {
        if (s.skip) { skip(s.model + ': filter (' + s.skip.replace(/[0-9.]+/g, '#') + ')'); continue; }
        const u = S.underExit(today, s); if (u.skip) { skip(s.model + ': ' + u.skip); continue; }
        out.push({ sym, day, model: s.model, s, u, f: realFactor(sym, day, today) });
      }
    }
  }
  return { list: out, sessions: [...sess].sort() };
}
/* FIX 2026-12-11 (after the first run's control gate failed): harness_local/sig/cache holds DIVIDEND-ADJUSTED prices (adjustment 'all', SIP feed), e.g. SPY 2024-03-01 9:30 at 492.83 vs the real 508.98,
   so strikes were picked from adjusted prices. A dividend adjustment scales a whole day by one factor, so signals, stops, targets and R are unchanged; only the strike needs the real price.
   Factor = the real 9:30 open (bt56's unadjusted rawopen_<sym> cache) / the cached 9:30 open. A day without a real open is skipped ('no real price'). */
const RAWOPEN = {}; function realFactor(sym, day, today) {
  if (!RAWOPEN[sym]) { const f = path.join(REPO, 'harness_local', 'profit_target', 'cache', 'rawopen_' + sym + '.gz'); RAWOPEN[sym] = fs.existsSync(f) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(f))) : {}; }
  const raw = RAWOPEN[sym][day], b = today.find(x => x.min === 570); return raw > 0 && b && b.o > 0 ? raw / b.o : null;
}
function counter() { const o = {}; return { o, add: k => { o[k] = (o[k] || 0) + 1; } }; }
function findCached(occ) { for (const d of READ_CACHES) { const f = path.join(d, occ + '.gz'); if (fs.existsSync(f)) return JSON.parse(zlib.gunzipSync(fs.readFileSync(f))); } return null; }

let last = 0;
async function get(p, query) {
  const u = new URL(HOST + p); Object.entries(query).forEach(([k, v]) => { if (v !== undefined && v !== '') u.searchParams.set(k, v); });
  for (let attempt = 1; ; attempt++) {
    if (busy(Date.now())) throw new Error('Stopped: weekdays 09:25 to 16:15 ET the live server may share this data limit. Run the same command again after 16:15 ET.');
    const wait = last + 350 - Date.now(); if (wait > 0) await sleep(wait); last = Date.now();
    let res; try { res = await fetch(u, { headers: { 'APCA-API-KEY-ID': process.env.ALPACA_KEY_ID, 'APCA-API-SECRET-KEY': process.env.ALPACA_SECRET }, signal: AbortSignal.timeout(30000) }); }
    catch (e) { if (attempt >= 6) throw e; await sleep(2000 * attempt); continue; }
    if (res.ok) return res.json();
    if ((res.status === 429 || res.status >= 500) && attempt < 6) { await sleep(res.status === 429 ? 20000 : 3000 * attempt); continue; }
    throw new Error('Alpaca ' + res.status + ' on ' + p);
  }
}
async function optBars(occ) {
  const have = findCached(occ); if (have) return have;
  const x = occ.slice(3), day = '20' + x.slice(0, 2) + '-' + x.slice(2, 4) + '-' + x.slice(4, 6), out = []; let token;
  do { const d = await get('/v1beta1/options/bars', { symbols: occ, timeframe: '1Min', start: day + 'T08:00:00Z', end: day + 'T23:00:00Z', limit: 10000, page_token: token }); ((d.bars || {})[occ] || []).forEach(b => out.push({ t: Date.parse(b.t), o: b.o, c: b.c })); token = d.next_page_token; } while (token);
  const f = path.join(CACHE, occ + '.gz'); fs.writeFileSync(f + '.tmp', zlib.gzipSync(JSON.stringify(out))); fs.renameSync(f + '.tmp', f); return out;
}
function layerB() {
  const k = counter(), T = trades(B_FROM, B_TO, k.add), rB = {};
  T.list.forEach(t => { (rB[t.model] = rB[t.model] || []).push(t.u.r); });
  return { from: B_FROM, to: B_TO, sessions: T.sessions.length, skipped: k.o, rB };
}

async function main(cmd) {
  fs.mkdirSync(CACHE, { recursive: true });
  if (cmd === 'layerb') {
    const b = layerB(); fs.writeFileSync(path.join(DIR, 'layerB.json'), JSON.stringify(b));
    log('Layer B ' + B_FROM + ' to ' + B_TO + ', ' + b.sessions + ' sessions (underlying R per trade, no costs):');
    for (const m of ['orb15'].concat(S.MODELS)) { const a = b.rB[m] || []; console.log('  ' + m.padEnd(10) + ' trades ' + String(a.length).padStart(5) + '  avg R ' + (a.length ? (a.reduce((s, v) => s + v, 0) / a.length).toFixed(3) : '-')); }
    return;
  }
  const k = counter(), T = trades(A_FROM, A_TO, k.add), occs = [...new Set(T.list.filter(t => t.f).map(t => S.occOf(t.sym, t.day, t.s.dir, t.s.bar.c * t.f)))], missing = occs.filter(o => !findCached(o));
  if (cmd === 'check') {
    log('Layer A ' + A_FROM + ' to ' + A_TO + ': ' + T.sessions.length + ' sessions, ' + T.list.length + ' trades (incl. the ORB15 control), ' + occs.length + ' option contracts, ' + missing.length + ' not cached yet');
    const by = {}; T.list.forEach(t => { by[t.model] = (by[t.model] || 0) + 1; }); console.log('  trades by model: ' + JSON.stringify(by));
    return;
  }
  if (cmd !== 'run') throw new Error('usage: node tools/run_orb15_2_local.js layerb|check|run');
  if (missing.length) {
    if (!process.env.ALPACA_KEY_ID || !process.env.ALPACA_SECRET) throw new Error(missing.length + ' option contracts are not cached. Set ALPACA_KEY_ID and ALPACA_SECRET in this window first.');
    if (busy(Date.now())) throw new Error('Run this after 16:15 ET (3:15 PM Central).');
  }
  const rows = []; let n = 0;
  for (const t of T.list) {
    if (!t.f) { k.add(t.model + ': no real price'); continue; }
    const o = S.optTrade(t.s, t.u, await optBars(S.occOf(t.sym, t.day, t.s.dir, t.s.bar.c * t.f)));
    if (o.skip) k.add(t.model + ': ' + o.skip); else rows.push({ sym: t.sym, day: t.day, model: t.model, g: Math.round(o.g * 100) / 100, why: o.why, pin: o.pin });
    if (++n % 200 === 0) log(n + ' of ' + T.list.length + ' trades priced');
  }
  const b = fs.existsSync(path.join(DIR, 'layerB.json')) ? JSON.parse(fs.readFileSync(path.join(DIR, 'layerB.json'), 'utf8')) : layerB();
  const sess = { dev: T.sessions.filter(d => d < '2026-01-01'), conf: T.sessions.filter(d => d >= '2026-01-01') };
  const analysis = S.analyze(rows, b.rB, sess);
  const out = { key: 'bt70', ranAt: new Date().toISOString(), sha256: { spec: sha('docs/orb15-2-backtest-spec.md'), study: sha('studies/study_orb15_2.js'), runner: sha('tools/run_orb15_2_local.js'), orb15b: sha('src/orb15b.js'), orb15: sha('src/orb15.js') }, sessions: { dev: sess.dev.length, conf: sess.conf.length, layerB: b.sessions }, skipped: k.o, layerBSkipped: b.skipped, analysis };
  out.fix = 'strikes from real prices (dividend-adjusted cache corrected, 2026-12-11); first run (adjusted strikes) kept as bt70_run1_adjusted_strikes.json';
  if (fs.existsSync(path.join(DIR, 'bt70.json')) && !fs.existsSync(path.join(DIR, 'bt70_run1_adjusted_strikes.json'))) fs.renameSync(path.join(DIR, 'bt70.json'), path.join(DIR, 'bt70_run1_adjusted_strikes.json'));
  fs.writeFileSync(path.join(DIR, 'bt70.json'), JSON.stringify(out)); fs.writeFileSync(path.join(DIR, 'rows.json'), JSON.stringify(rows));
  console.log('control gate (C0 vs bt27 L0 ' + S.BT27.avg01 + ' on ' + S.BT27.n + '): C0 ' + analysis.gate.avg01 + ' on ' + analysis.gate.n + ' -> ' + (analysis.gate.ok ? 'OK' : 'FAILED, treat results as unverified'));
  for (const m of ['orb15'].concat(S.MODELS)) { const a = analysis.results[m]; console.log(m.padEnd(10) + a.verdict.padEnd(15) + 'n ' + a.pooled01.n + '  $/trade ' + a.pooled01.avg + ' / ' + a.pooled03.avg + '  dev ' + a.dev01.avg + ' (' + a.dev01.n + ')  conf ' + a.conf01.avg + ' (' + a.conf01.n + ')  per day ' + a.pooled01.perDay + '  ci ' + JSON.stringify(a.ci993) + '  win ' + a.pooled01.win + '%  drop5 ' + a.pooled01.dropBest5 + '  layerB R ' + a.layerB.avgR + ' (' + a.layerB.n + ')'); }
  const bk = analysis.book; console.log('BOOK ' + bk.verdict + ': book $' + bk.book.perDay01 + '/day (' + bk.book.trades + ' trades) vs ORB15 $' + bk.c0.perDay01 + '/day; diff ' + JSON.stringify(bk.diff));
  console.log('done: ' + path.join(DIR, 'bt70.json'));
}
main(process.argv[2]).catch(e => { console.error(String(e && e.message || e)); process.exit(1); });
