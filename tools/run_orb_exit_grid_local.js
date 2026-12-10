/* Local runner for bt66, the ORB15 exit grid and momentum-fade study (docs/orb-exit-grid-study-spec.md, FROZEN 2026-12-10). RESEARCH ONLY: GET requests to Alpaca market data (data.alpaca.markets). No server, Supabase, orders or trading endpoints.
   Same data steps as tools/run_profit_target_local.js (bt27 entries, real 1-minute option bars); the underlying's 1-minute bars come from the cached harness_local/sig files.
   node tools/run_orb_exit_grid_local.js check   # no network: counts the sessions that have cached 1-minute underlying bars. No result.
   node tools/run_orb_exit_grid_local.js run     # after 16:15 ET. Needs env ALPACA_KEY_ID and ALPACA_SECRET (never printed or saved). Cached, so a stopped run resumes.
   node tools/run_orb_exit_grid_local.js bt67    # bt67 premium-stop levels (docs/orb-premium-stop-study-spec.md, FROZEN 2026-12-10): reads the bt66 cache only; no keys needed when the cache is complete.
   Set BT66_CACHE to the profit_target cache folder to reuse option bars from an earlier bt56 run. */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');
const S = require('../studies/study_orb_exit_grid.js'), T = require('../studies/study_orb_premium_stop.js');
const REPO = path.join(__dirname, '..'), DIR = process.env.BT66_DIR || path.join(REPO, 'harness_local', 'orb_exit_grid'), CACHE = process.env.BT66_CACHE || path.join(DIR, 'cache');
const FROM = '2024-03-01', TO = '2026-11-11', HOST = 'https://data.alpaca.markets';
const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const et = ms => { const p = {}; fmt.formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; }); return { day: p.year + '-' + p.month + '-' + p.day, min: (+p.hour % 24) * 60 + +p.minute }; };
const busy = ms => { const e = et(ms), dow = new Date(e.day + 'T12:00:00Z').getUTCDay(); return dow >= 1 && dow <= 5 && e.min >= 565 && e.min < 975; };
const log = m => console.log(new Date().toISOString().slice(11, 19) + ' ' + m);
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(path.join(REPO, f))).digest('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));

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
async function cached(name, make) {
  const f = path.join(CACHE, name + '.gz');
  if (fs.existsSync(f)) return JSON.parse(zlib.gunzipSync(fs.readFileSync(f)));
  const v = await make(); fs.writeFileSync(f + '.tmp', zlib.gzipSync(JSON.stringify(v))); fs.renameSync(f + '.tmp', f); return v;
}
async function pages(p, query, take) { let token; do { const d = await get(p, Object.assign({ page_token: token }, query)); take(d); token = d.next_page_token; } while (token); }
const optBars = occ => cached(occ, async () => {
  const x = occ.slice(3), day = '20' + x.slice(0, 2) + '-' + x.slice(2, 4) + '-' + x.slice(4, 6), out = [];
  await pages('/v1beta1/options/bars', { symbols: occ, timeframe: '1Min', start: day + 'T08:00:00Z', end: day + 'T23:00:00Z', limit: 10000 }, d => ((d.bars || {})[occ] || []).forEach(b => out.push({ t: Date.parse(b.t), o: b.o, c: b.c })));
  return out;
});
const occOf = (sym, day, side, price) => sym + day.slice(2, 4) + day.slice(5, 7) + day.slice(8, 10) + (side > 0 ? 'C' : 'P') + String(Math.round(price) * 1000).padStart(8, '0');


/* the underlying's 1-minute bars by ET day, 9:30-15:59 only: { t, c, v } */
function underDays(sym) {
  const out = {};
  for (const y of [2024, 2025, 2026]) {
    const d = JSON.parse(fs.readFileSync(path.join(REPO, 'harness_local', 'sig', 'cache', sym + '_' + y + '.json'), 'utf8'));
    for (let i = 0; i < d.t.length; i++) { const e = et(d.t[i]); if (e.min < 570 || e.min >= 960) continue; (out[e.day] = out[e.day] || []).push({ t: d.t[i], c: d.c[i], v: d.v[i] }); }
  }
  return out;
}

async function orbRows(sym, rows, skip, sessions, U, mode) {
  /* bt27's data and entry steps (study_orb_exit.js), unchanged */
  const days = await cached('orb5m_' + sym, async () => {
    const out = {};
    await pages('/v2/stocks/' + sym + '/bars', { timeframe: '5Min', start: FROM + 'T00:00:00Z', end: '2026-11-12T00:00:00Z', feed: 'iex', limit: 10000, adjustment: 'split' }, d => (d.bars || []).forEach(b => { const t = Date.parse(b.t), e = et(t); if (e.min < 570 || e.min >= 960) return; (out[e.day] = out[e.day] || []).push({ t, min: e.min, o: b.o, h: b.h, l: b.l, c: b.c }); }));
    return out;
  });
  const list = Object.keys(days).sort().filter(d => days[d].length >= 70 && days[d][0].min === 570 && days[d][1].min === 575 && days[d][2].min === 580);
  let n = 0;
  for (const D of list) {
    sessions.add(D);
    const B = days[D], orH = Math.max(B[0].h, B[1].h, B[2].h), orL = Math.min(B[0].l, B[1].l, B[2].l);
    let plan = null;
    for (let k = 3; k + 2 < B.length - 1; k += 3) { if (B[k].min > 900) break; if (B[k + 2].min !== B[k].min + 10) { skip('orb: gap in 15-minute candle'); break; } const c = B[k + 2].c, dir = c > orH ? 1 : c < orL ? -1 : 0; if (dir) { plan = { dir, k1: k + 3 }; break; } }
    if (plan) {
      plan.e = B[plan.k1].o; plan.tIn = B[plan.k1].t; plan.stop0 = plan.dir > 0 ? orL : orH; plan.R = Math.abs(plan.e - plan.stop0);
      const arr = await optBars(occOf(sym, D, plan.dir, plan.e));
      if (mode === 'bt67') { const t = T.stopTrade(plan, B, arr); if (t.skip) skip('orb: ' + t.skip); else rows.push({ sym, day: D, pin: t.pin, g: t.g }); }
      else { const t = S.orbExitTrade(plan, B, arr, U[D] ? S.features(U[D]) : null);
      if (t.skip) skip('orb: ' + t.skip); else rows.push({ sym, day: D, pin: t.pin, x: t.x, orc: t.orc }); }
    }
    if (++n % 100 === 0) log(sym + ' ORB15 ' + n + ' of ' + list.length);
  }
}

async function main(cmd) {
  if (cmd === 'check') {
    for (const sym of ['SPY', 'QQQ']) { const U = underDays(sym), days = Object.keys(U).filter(d => d >= FROM && d <= TO), full = days.filter(d => U[d].length >= 380); log(sym + ': ' + days.length + ' sessions with cached 1-minute bars (' + full.length + ' with 380+ bars) ' + days[0] + ' to ' + days[days.length - 1]); }
    return;
  }
  if (cmd === 'bt67') {
    if (!fs.existsSync(CACHE)) throw new Error('No bt66 cache at ' + CACHE + '; run bt66 first.');
    const rows = [], skipped = {}, skip = k => { skipped[k] = (skipped[k] || 0) + 1; }, sessions = new Set();
    for (const sym of ['SPY', 'QQQ']) await orbRows(sym, rows, skip, sessions, {}, 'bt67');
    const days = [...sessions].sort(), bySplit = { dev: days.filter(d => d < '2026-01-01'), conf: days.filter(d => d >= '2026-01-01') };
    log('analysing ' + rows.length + ' trades');
    const analysis = T.analyze(rows, bySplit, 2000);
    const out = { key: 'bt67', ranAt: new Date().toISOString(), sha256: { spec: sha('docs/orb-premium-stop-study-spec.md'), study: sha('studies/study_orb_premium_stop.js'), runner: sha('tools/run_orb_exit_grid_local.js') }, sessions: { dev: bySplit.dev.length, conf: bySplit.conf.length }, skipped, analysis };
    fs.writeFileSync(path.join(DIR, 'bt67.json'), JSON.stringify(out));
    console.log('control gate (L0 matches bt27): ' + (analysis.gate.ok ? 'OK' : 'FAILED, treat results as unverified'));
    for (const name of T.NAMES) { const a = analysis.results[name]; console.log(name.padEnd(34) + a.verdict.padEnd(18) + 'pooled $' + a.pooled.avg01 + ' / $' + a.pooled.avg03 + '  dev $' + a.periods.dev.avg01 + '  conf $' + a.periods.conf.avg01 + '  per day $' + a.pooled.perDay01 + '  worst trade $' + a.worstTrade01 + '  worst day $' + a.pooled.worstDay); }
    console.log('done: ' + path.join(DIR, 'bt67.json'));
    return;
  }
  if (cmd !== 'run') throw new Error('usage: node tools/run_orb_exit_grid_local.js check|run|bt67');
  if (!process.env.ALPACA_KEY_ID || !process.env.ALPACA_SECRET) throw new Error('Set ALPACA_KEY_ID and ALPACA_SECRET in this window first.');
  if (busy(Date.now())) throw new Error('Run this after 16:15 ET (3:15 PM Central).');
  fs.mkdirSync(CACHE, { recursive: true });
  const rows = [], skipped = {}, skip = k => { skipped[k] = (skipped[k] || 0) + 1; }, sessions = new Set();
  for (const sym of ['SPY', 'QQQ']) await orbRows(sym, rows, skip, sessions, underDays(sym));
  const days = [...sessions].sort(), bySplit = { dev: days.filter(d => d < '2026-01-01'), conf: days.filter(d => d >= '2026-01-01') };
  log('analysing ' + rows.length + ' trades');
  const analysis = S.analyze(rows, bySplit, 2000);
  const out = { key: 'bt66', ranAt: new Date().toISOString(), sha256: { spec: sha('docs/orb-exit-grid-study-spec.md'), study: sha('studies/study_orb_exit_grid.js'), runner: sha('tools/run_orb_exit_grid_local.js') }, sessions: { dev: bySplit.dev.length, conf: bySplit.conf.length }, skipped, analysis };
  fs.writeFileSync(path.join(DIR, 'bt66.json'), JSON.stringify(out));
  fs.writeFileSync(path.join(DIR, 'rows.json'), JSON.stringify(rows));
  console.log('control gate (L0 matches bt27): ' + (analysis.gate.ok ? 'OK' : 'FAILED, treat results as unverified'));
  console.log('selected on development: best A = ' + analysis.selected.bestA + '; best two D = ' + analysis.selected.bestD.join(', '));
  console.log('oracle (best close, unattainable), avg per trade at $0.01: ' + Object.entries(analysis.oracle).map(([k, c]) => k + ' $' + c.avg01).join('  '));
  for (const name of S.NAMES) { const a = analysis.results[name]; console.log(name.padEnd(34) + a.verdict.padEnd(14) + 'dev $' + a.periods.dev.avg01 + '  conf $' + a.periods.conf.avg01 + '  per trade, per day $' + a.pooled.perDay01 + (a.selectedOnDev ? '  [selected on dev]' : '')); }
  console.log('done: ' + path.join(DIR, 'bt66.json'));
}
main(process.argv[2]).catch(e => { console.error(String(e && e.message || e)); process.exit(1); });
