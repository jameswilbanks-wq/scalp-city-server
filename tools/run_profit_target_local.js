/* Local runner for bt56, the profit-target study (docs/profit-target-study-spec.md). RESEARCH ONLY: GET requests to Alpaca market data (data.alpaca.markets). No server, Supabase, orders or trading endpoints.
   node tools/run_profit_target_local.js check   # no network: builds the AUTO signals from the cached bars and counts triggers. No option price, no result.
   node tools/run_profit_target_local.js bt68    # bt68 AUTO fade exits + removals (docs/auto-exit-grid-study-spec.md, FROZEN 2026-12-10): bt56's cache only, after bt56 ran.
   node tools/run_profit_target_local.js run     # after 16:15 ET. Needs env ALPACA_KEY_ID and ALPACA_SECRET (never printed or saved). Cached, so a stopped run resumes. */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');
const S = require('../studies/study_profit_target.js'), A = require('../studies/study_auto.js'), R = require('../src/auto_rules.js');
const REPO = path.join(__dirname, '..'), DIR = process.env.BT56_DIR || path.join(REPO, 'harness_local', 'profit_target'), CACHE = path.join(DIR, 'cache');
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

function loadAuto(sym) {
  const col = { t: [], o: [], h: [], l: [], c: [], v: [] };
  for (const y of [2023, 2024, 2025, 2026]) { const d = JSON.parse(fs.readFileSync(path.join(REPO, 'harness_local', 'sig', 'cache', sym + '_' + y + '.json'), 'utf8')); for (const k of Object.keys(col)) for (const v of d[k]) col[k].push(v); }
  const calendar = JSON.parse(fs.readFileSync(path.join(REPO, 'harness_local', 'ger', 'calendar.json'), 'utf8'));
  return A.buildSym(A.prep(col, { calendar }), {});
}

async function orbRows(sym, rows, skip, sessions) {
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
      const t = S.orbTrade(plan, B, await optBars(occOf(sym, D, plan.dir, plan.e)));
      if (t.skip) skip('orb: ' + t.skip); else rows.push({ book: 'orb15', sym, day: D, pin: t.pin, g: t.g });
    }
    if (++n % 100 === 0) log(sym + ' ORB15 ' + n + ' of ' + list.length);
  }
}
async function autoRows(sym, rows, skip, rows57, dayFn) {
  log(sym + ': building AUTO signals (a few minutes)');
  const data = loadAuto(sym), list = Object.keys(data).sort().filter(d => d >= FROM && d <= TO);
  /* the cached bars are dividend-adjusted; option strikes are not. First minute raw / adjusted gives each day's factor. */
  const raw = await cached('rawopen_' + sym, async () => { const out = {}; await pages('/v2/stocks/' + sym + '/bars', { timeframe: '1Min', start: FROM + 'T00:00:00Z', end: '2026-11-12T00:00:00Z', feed: 'sip', limit: 10000, adjustment: 'raw' }, d => (d.bars || []).forEach(b => { const t = Date.parse(b.t), e = et(t); if (e.min === 570) out[e.day] = b.o; })); return out; });
  let n = 0;
  for (const D of list) {
    const o = data[D], f = raw[D] / o.bars[0].o;
    if (o.bars[0].min !== 570 || !(f > 0.9 && f < 1.15)) { skip('auto: no price factor for the day'); continue; }
    const trades = await (dayFn || S.autoDay)(o, (price, side) => optBars(occOf(sym, D, side, price * f)), why => skip('auto: ' + why));
    trades.forEach(t => { rows.push({ book: 'auto', sym, day: D, pin: t.pin, g: t.g, m: t.m }); rows57.push({ book: 'auto', sym, day: D, pin: t.pin, g: t.tr }); });
    if (++n % 100 === 0) log(sym + ' AUTO ' + n + ' of ' + list.length);
  }
}

async function main(cmd) {
  if (cmd === 'check') {
    for (const sym of ['SPY', 'QQQ']) {
      const data = loadAuto(sym), list = Object.keys(data).sort().filter(d => d >= FROM && d <= TO); let n = 0;
      for (const D of list) { const o = data[D]; for (let i = 2; i < o.bars.length; i++) if (o.bars[i - 1].min >= R.K.FROM && o.st[i - 1] && o.st[i - 2] && R.trigger(o.st[i - 2].dir, o.st[i - 1])) n++; }
      log(sym + ': ' + list.length + ' sessions ' + list[0] + ' to ' + list[list.length - 1] + ', raw triggers per day ' + (n / list.length).toFixed(2));
    }
    return;
  }
  if (cmd === 'bt68') {
    const T = require('../studies/study_auto_exit_grid.js'), f56 = path.join(DIR, 'bt56.json');
    if (!fs.existsSync(f56)) throw new Error('Run bt56 first (node tools/run_profit_target_local.js run).');
    const rows = [], skipped = {}, skip = k => { skipped[k] = (skipped[k] || 0) + 1; }, sessions = new Set();
    for (const sym of ['SPY', 'QQQ']) { await orbRows(sym, [], () => {}, sessions); await autoRows(sym, rows, skip, [], T.autoDay68); }
    const days = [...sessions].sort(), bySplit = { dev: days.filter(d => d < '2026-01-01'), conf: days.filter(d => d >= '2026-01-01') };
    log('analysing ' + rows.length + ' AUTO trades');
    const analysis = T.analyze(rows, bySplit, 2000), control = T.gate(analysis.results, JSON.parse(fs.readFileSync(f56, 'utf8')).analysis.auto);
    const out = { key: 'bt68', ranAt: new Date().toISOString(), sha256: { spec: sha('docs/auto-exit-grid-study-spec.md'), study: sha('studies/study_auto_exit_grid.js'), runner: sha('tools/run_profit_target_local.js') }, sessions: { dev: bySplit.dev.length, conf: bySplit.conf.length }, skipped, control, analysis };
    fs.writeFileSync(path.join(DIR, 'bt68.json'), JSON.stringify(out));
    console.log('control gate (L0 matches bt56 AUTO control): ' + (control.ok ? 'OK' : 'FAILED, treat results as unverified'));
    for (const name of T.NAMES) { const a = analysis.results[name]; console.log(name.padEnd(24) + a.verdict.padEnd(15) + 'pooled $' + a.pooled.avg01 + ' / $' + a.pooled.avg03 + '  dev $' + a.periods.dev.avg01 + '  conf $' + a.periods.conf.avg01 + '  per day $' + a.pooled.perDay01 + ' ' + JSON.stringify(a.pooled.ci95avg) + '  win ' + a.pooled.winPct + '%'); }
    console.log('done: ' + path.join(DIR, 'bt68.json'));
    return;
  }
  if (cmd === 'bt72') { /* AUTO entry variants (docs/auto-entry-study-spec.md, FROZEN 2026-12-11): bt56's cache only, after bt56 ran. E9 (opposite side) needs option bars that were never downloaded: not run. */
    const T = require('../studies/study_auto_entry.js'), f56 = path.join(DIR, 'bt56.json');
    if (!fs.existsSync(f56)) throw new Error('Run bt56 first (node tools/run_profit_target_local.js run).');
    const rows = [], orb = {}, skipped = {}, skip = k => { skipped[k] = (skipped[k] || 0) + 1; }, sessions = new Set();
    for (const sym of ['SPY', 'QQQ']) {
      await orbRows(sym, [], () => {}, sessions);
      const days = await cached('orb5m_' + sym, async () => { throw new Error('orb5m_' + sym + ' is not cached: run bt56 first'); }); /* bt56's own plan: first 15-minute candle that closes beyond the 9:30-9:44 range */
      Object.keys(days).sort().forEach(D => { const B = days[D]; if (B.length < 70 || B[0].min !== 570 || B[1].min !== 575 || B[2].min !== 580) return; const orH = Math.max(B[0].h, B[1].h, B[2].h), orL = Math.min(B[0].l, B[1].l, B[2].l);
        for (let k = 3; k + 2 < B.length - 1; k += 3) { if (B[k].min > 900) break; if (B[k + 2].min !== B[k].min + 10) break; const c = B[k + 2].c, dir = c > orH ? 1 : c < orL ? -1 : 0; if (dir) { orb[sym + '|' + D] = { dir, t: B[k + 3].t }; break; } } });
      const tmp = []; await autoRows(sym, tmp, skip, [], T.autoDay72);
      tmp.forEach(r => rows.push({ sym: r.sym, day: r.day, pin: r.pin, g: r.g[0], m: r.m }));
    }
    const days = [...sessions].sort(), bySplit = { dev: days.filter(d => d < '2026-01-01'), conf: days.filter(d => d >= '2026-01-01') };
    log('analysing ' + rows.length + ' AUTO trades');
    const analysis = T.analyze(rows, orb, bySplit, 2000), b56 = JSON.parse(fs.readFileSync(f56, 'utf8')).analysis.auto.control.cells, c = analysis.results.control.periods;
    const gate = ['SPY|dev', 'SPY|conf', 'QQQ|dev', 'QQQ|conf'].map(k => { const [sy, pr] = k.split('|'), r = rows.filter(x => x.sym === sy && (x.day < '2026-01-01' ? 'dev' : 'conf') === pr); return { cell: k, bt56: [b56[k].n, b56[k].avg01], here: [r.length, Math.round(100 * r.reduce((a, x) => a + x.g - 2, 0) / r.length) / 100] }; });
    const gateOk = gate.every(x => x.bt56[0] === x.here[0] && Math.abs(x.bt56[1] - x.here[1]) <= 0.02);
    const out = { key: 'bt72', ranAt: new Date().toISOString(), sha256: { spec: sha('docs/auto-entry-study-spec.md'), study: sha('studies/study_auto_entry.js'), runner: sha('tools/run_profit_target_local.js') }, sessions: { dev: bySplit.dev.length, conf: bySplit.conf.length }, skipped, controlGate: { ok: gateOk, gate }, e9: 'NOT RUN: needs option bars for the opposite side, never downloaded (no Alpaca key on this PC)', analysis, rows };
    fs.writeFileSync(path.join(DIR, 'bt72.json'), JSON.stringify(out));
    console.log('control gate (control reproduces bt56 AUTO cells): ' + (gateOk ? 'OK' : 'FAILED, treat results as unverified') + ' ' + JSON.stringify(gate));
    console.log('hours chosen on development: ' + JSON.stringify(analysis.hours));
    for (const name of T.NAMES) { const a = analysis.results[name], d = a.periods.dev, f = a.periods.conf; console.log(name.padEnd(40) + a.verdict.padEnd(18) + 'dev n ' + d.n + ' $' + d.avg01 + ' (ctl $' + d.ctl01 + ', diff ' + JSON.stringify(d.ci95delta) + ', beats random ' + d.beatsRandom + ')  conf n ' + f.n + ' $' + f.avg01 + ' (ctl $' + f.ctl01 + ', diff ' + JSON.stringify(f.ci95delta) + ', beats random ' + f.beatsRandom + ')  per day dev $' + d.perDay01 + ' conf $' + f.perDay01); }
    console.log('done: ' + path.join(DIR, 'bt72.json'));
    return;
  }
  if (cmd !== 'run') throw new Error('usage: node tools/run_profit_target_local.js check|run|bt68|bt72');
  if (!process.env.ALPACA_KEY_ID || !process.env.ALPACA_SECRET) throw new Error('Set ALPACA_KEY_ID and ALPACA_SECRET in this window first.');
  if (busy(Date.now())) throw new Error('Run this after 16:15 ET (3:15 PM Central).');
  fs.mkdirSync(CACHE, { recursive: true });
  const rows = [], skipped = {}, skip = k => { skipped[k] = (skipped[k] || 0) + 1; }, sessions = new Set(), rows57 = [];
  for (const sym of ['SPY', 'QQQ']) { await orbRows(sym, rows, skip, sessions); await autoRows(sym, rows, skip, rows57); }
  const days = [...sessions].sort(), bySplit = { dev: days.filter(d => d < '2026-01-01'), conf: days.filter(d => d >= '2026-01-01') };
  log('analysing');
  const analysis = S.analyze(rows, bySplit), control = S.controlGate(analysis);
  const out = { key: 'bt56', ranAt: new Date().toISOString(), sha256: { spec: sha('docs/profit-target-study-spec.md'), study: sha('studies/study_profit_target.js'), runner: sha('tools/run_profit_target_local.js') }, sessions: { dev: bySplit.dev.length, conf: bySplit.conf.length }, skipped, control, analysis };
  fs.writeFileSync(path.join(DIR, 'bt56.json'), JSON.stringify(out));
  fs.writeFileSync(path.join(DIR, 'rows.json'), JSON.stringify(rows));
  console.log('control gate (ORB15 matches bt27): ' + (control.ok ? 'OK' : 'FAILED, treat results as unverified'));
  for (const book of Object.keys(analysis)) for (const name of S.NAMES) { const a = analysis[book][name]; console.log(book.padEnd(6) + name.padEnd(13) + a.verdict.padEnd(15) + 'dev $' + a.periods.dev.avg01 + '/trade  holdout $' + a.periods.conf.avg01 + '/trade'); }
  /* bt57: the AUTO trail test on the same trades and option bars */
  const a57 = S.analyze(rows57, bySplit, 2000, S.TRAIL_NAMES);
  fs.writeFileSync(path.join(DIR, 'bt57.json'), JSON.stringify({ key: 'bt57', ranAt: out.ranAt, sha256: { spec: sha('docs/auto-trail-study-spec.md'), study: out.sha256.study, runner: out.sha256.runner }, sessions: out.sessions, skipped, control, analysis: a57 }));
  console.log('--- AUTO trail test (bt57) ---');
  for (const name of S.TRAIL_NAMES) { const a = a57.auto[name]; console.log(name.padEnd(22) + a.verdict.padEnd(15) + 'dev $' + a.periods.dev.avg01 + '/trade  holdout $' + a.periods.conf.avg01 + '/trade'); }
  console.log('done: ' + path.join(DIR, 'bt56.json') + ' and bt57.json');
}
main(process.argv[2]).catch(e => { console.error(String(e && e.message || e)); process.exit(1); });
