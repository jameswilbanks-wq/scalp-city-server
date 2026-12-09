/* Local runner for bt55, the VWAP Wave study (docs/vwap-wave-study-spec.md). RESEARCH ONLY: runs on this PC, GET requests to Alpaca market data only (data.alpaca.markets). No server, Supabase, orders or trading endpoint.
   Keys come from env vars ALPACA_KEY_ID and ALPACA_SECRET and are never printed or saved. Downloads are cached in harness_local/vwapwave/ (gitignored), so a stopped run resumes.
   Refuses to download on weekdays 09:25 to 16:05 ET.
   node tools/run_vwap_wave_local.js count              # bars, signal count and trade-download size. No returns.
   node tools/run_vwap_wave_local.js day 2026-12-04 SPY # list one day's signals and fills for eyeballing on a chart
   node tools/run_vwap_wave_local.js run                # the one full run; writes harness_local/vwapwave/bt55.json */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto'), cp = require('child_process'), zlib = require('zlib');
const W = require('../studies/vwapwave.js'), S = require('../studies/study_vwap_wave.js');

const REPO = path.join(__dirname, '..'), SPEC = 'docs/vwap-wave-study-spec.md';
const HOST = 'https://data.alpaca.markets';

/* NYSE 13:00 closes inside the study range. After-hours bars can lift one past the 380-minute filter, so they are dropped by date. */
const HALF_DAYS = new Set(['2021-11-26', '2022-11-25', '2023-07-03', '2023-11-24', '2024-07-03', '2024-11-29', '2024-12-24', '2025-07-03', '2025-11-28', '2025-12-24', '2026-11-27']);

/* The live server's stops read Alpaca with a key that may be the same account as this PC's, and the data rate limit is per account. So no downloading on weekdays 09:25 to 16:05 ET. */
function marketBusy(ms) { const e = et(ms), dow = new Date(e.day + 'T12:00:00Z').getUTCDay(); return dow >= 1 && dow <= 5 && e.min >= 565 && e.min < 965; }

const isFrozen = text => /FROZEN \d{4}-\d{2}-\d{2}/.test(String(text).split(/\r?\n/)[0]);

const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const et = ms => { const p = {}; fmt.formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; }); return { day: p.year + '-' + p.month + '-' + p.day, min: (+p.hour % 24) * 60 + +p.minute }; };
/* UTC ISO time of an ET minute on a given day (handles daylight saving). */
function utcOf(day, min) {
  for (const off of [4, 5]) { const ms = Date.parse(day + 'T00:00:00Z') + (min + off * 60) * 60000, e = et(ms); if (e.day === day && e.min === min) return new Date(ms).toISOString(); }
  throw new Error('no UTC time for ' + day + ' ' + min);
}

function client(env, fetchFn, gapMs, now) {
  const sleep = ms => new Promise(r => setTimeout(r, ms)); let last = 0;
  const get = async function (pathName, query) {
    const u = new URL(HOST + pathName); Object.entries(query).forEach(([k, v]) => { if (v !== undefined && v !== '') u.searchParams.set(k, v); });
    for (let attempt = 1; ; attempt++) {
      if (marketBusy(now())) throw new Error('Stopped: the market is open (weekdays 09:25 to 16:05 ET) and the live server may share this data limit. Downloads are cached; run the same command again after the close.');
      const wait = last + gapMs - Date.now(); if (wait > 0) await sleep(wait); last = Date.now();
      let res;
      try { res = await fetchFn(u, { headers: { 'APCA-API-KEY-ID': env.ALPACA_KEY_ID, 'APCA-API-SECRET-KEY': env.ALPACA_SECRET }, signal: AbortSignal.timeout(30000) }); }
      catch (e) { if (attempt >= 6) throw e; await sleep(2000 * attempt); continue; }
      if (res.ok) { if (!res.text) return res.json(); const txt = await res.text(); get.stats.bytes += txt.length; get.stats.calls++; return JSON.parse(txt); }
      if ((res.status === 429 || res.status >= 500) && attempt < 6) { await sleep(res.status === 429 ? 20000 : 3000 * attempt); continue; }
      throw new Error('Alpaca ' + res.status + ' on ' + pathName + ': ' + (await res.text()).slice(0, 200));
    }
  };
  get.stats = { bytes: 0, calls: 0 }; // uncompressed JSON bytes read; the wire size may be smaller
  return get;
}

const writeJson = (f, v) => { fs.writeFileSync(f + '.tmp', zlib.gzipSync(JSON.stringify(v))); fs.renameSync(f + '.tmp', f); };
const readJson = f => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)));

/* One year of regular-session 1-minute bars -> { day: [bars] }. */
async function yearBars(get, cache, sym, year, lastDay, log) {
  const f = path.join(cache, 'bars_' + sym + '_' + year + '.json.gz');
  if (fs.existsSync(f)) return readJson(f);
  const days = {}; let token, pages = 0;
  const end = year + '-12-31' > lastDay ? lastDay : year + '-12-31';
  do {
    const d = await get('/v2/stocks/' + sym + '/bars', { timeframe: '1Min', start: year + '-01-01T00:00:00Z', end: end + 'T23:59:59Z', feed: 'sip', adjustment: 'raw', limit: 10000, page_token: token });
    for (const b of d.bars || []) { const e = et(Date.parse(b.t)); if (e.min < 570 || e.min >= 960) continue; (days[e.day] = days[e.day] || []).push({ m: e.min, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }); }
    token = d.next_page_token; if (++pages % 10 === 0) log(sym + ' ' + year + ' bars page ' + pages);
  } while (token);
  Object.values(days).forEach(a => a.sort((x, y) => x.m - y.m));
  writeJson(f, days); return days;
}

async function loadBars(get, cache, log) {
  const data = {}, excluded = {}, first = S.CONST.DEV[0], last = S.CONST.HOLD[1];
  for (const sym of S.CONST.SYMS) {
    data[sym] = []; excluded[sym] = 0;
    for (let y = +first.slice(0, 4); y <= +last.slice(0, 4); y++) {
      const days = await yearBars(get, cache, sym, y, last, log);
      for (const day of Object.keys(days).sort()) {
        if (day < first || day > last) continue;
        if (HALF_DAYS.has(day) || days[day].length < W.CONST.MIN_MINUTES) { excluded[sym]++; continue; }
        data[sym].push({ day, mins: days[day] });
      }
    }
    log(sym + ': ' + data[sym].length + ' full sessions, ' + excluded[sym] + ' short sessions excluded');
    if (!data[sym].length || data[sym][0].day > first.slice(0, 8) + '10') throw new Error(sym + ' history does not start at ' + first + '. The spec says stop here and tell James.');
  }
  return { data, excluded };
}

/* Trades of one 5-minute bar, reduced to delta() output. Cached one line per bar. */
function flowStore(cache) {
  const f = path.join(cache, 'flow.jsonl'), map = new Map();
  if (fs.existsSync(f)) for (const line of fs.readFileSync(f, 'utf8').split('\n')) { if (!line) continue; try { const x = JSON.parse(line); map.set(x.key, x.d); } catch (e) { /* half-written last line after a stop: refetched */ } }
  return { has: k => map.has(k), get: k => map.get(k), put: (k, d) => { map.set(k, d); fs.appendFileSync(f, JSON.stringify({ key: k, d }) + '\n'); } };
}

async function barDelta(get, n) {
  const startMin = 570 + 5 * n.slot, trades = []; let token;
  do {
    const d = await get('/v2/stocks/' + n.sym + '/trades', { start: utcOf(n.day, startMin), end: utcOf(n.day, startMin + 5), feed: 'sip', limit: 10000, sort: 'asc', page_token: token });
    const endMs = Date.parse(utcOf(n.day, startMin + 5)); // the API's end is inclusive, so a print stamped exactly at the next bar's start is dropped here
    for (const t of d.trades || []) { if (Date.parse(t.t) >= endMs) continue; trades.push({ p: t.p, s: t.s, c: t.c }); }
    token = d.next_page_token;
  } while (token);
  const out = W.delta(trades, n.barOpen);
  if (!out.n) throw new Error('no trades for ' + n.sym + ' ' + n.day + ' slot ' + n.slot + '. Check SIP trade access before going on.');
  return out;
}

async function fillFlow(get, store, needs, log) {
  const todo = needs.filter(n => !store.has(n.sym + '|' + n.day + '|' + n.slot));
  log('order flow: ' + needs.length + ' signal bars, ' + (needs.length - todo.length) + ' cached, ' + todo.length + ' to download');
  let done = 0;
  for (const n of todo) { store.put(n.sym + '|' + n.day + '|' + n.slot, await barDelta(get, n)); if (++done % 100 === 0) log('order flow ' + done + '/' + todo.length); }
}

const hm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');

async function main(argv, deps) {
  deps = deps || {};
  const env = deps.env || process.env, root = deps.root || REPO, log = deps.log || (m => console.log(new Date().toISOString().slice(11, 19) + ' ' + m));
  const [mode, day, sym] = argv;
  if (!['count', 'day', 'run'].includes(mode)) throw new Error('usage: node tools/run_vwap_wave_local.js count | day YYYY-MM-DD SPY | run');
  if (!isFrozen(fs.readFileSync(path.join(root, SPEC), 'utf8'))) throw new Error(SPEC + ' is not FROZEN yet. James approves it, then the first line gets "FROZEN <date>". No data is read before that.');
  if (!env.ALPACA_KEY_ID || !env.ALPACA_SECRET) throw new Error('Set ALPACA_KEY_ID and ALPACA_SECRET in this window first (paper keys are fine).');
  const out = path.join(root, 'harness_local', 'vwapwave'), cache = path.join(out, 'cache'); fs.mkdirSync(cache, { recursive: true });
  const get = client(env, deps.fetch || fetch, deps.gap === undefined ? 600 : deps.gap, deps.now || Date.now), store = flowStore(cache);

  if (mode === 'day') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '') || !S.CONST.SYMS.includes(sym)) throw new Error('usage: day YYYY-MM-DD SPY|QQQ');
    const days = await yearBars(get, cache, sym, +day.slice(0, 4), S.CONST.HOLD[1], log), mins = days[day];
    if (!mins) throw new Error('no bars for ' + sym + ' on ' + day);
    const needs = W.signals(mins, W.FROZEN).map(g => ({ sym, day, slot: g.t, barOpen: g.barOpen }));
    await fillFlow(get, store, needs, log);
    const r = W.session(mins, W.FROZEN, slot => store.get(sym + '|' + day + '|' + slot));
    for (const g of r.signals) {
      const d = store.get(sym + '|' + day + '|' + g.t);
      log(hm(570 + 5 * g.t) + ' ET bar  ' + (g.side === 1 ? 'LONG ' : 'SHORT') + ' ' + g.setup + ' at ' + g.level + '  stop ' + g.stop.toFixed(2) + '  target ' + g.target.toFixed(2) + '  delta ' + (d.ratio === null ? 'n/a' : d.ratio.toFixed(2)));
    }
    for (const t of r.C.trades) log('FULL SYSTEM fill ' + hm(t.entryMin) + ' at ' + t.entry.toFixed(2) + ' -> ' + t.why + ' ' + hm(t.exitMin) + ' at ' + t.exit.toFixed(2) + ' (' + t.R.toFixed(2) + ' R gross)');
    if (!r.signals.length) log('no signals');
    return r;
  }

  const { data, excluded } = await loadBars(get, cache, log), needs = S.flowNeeds(data);
  if (mode === 'count') {
    const frozen = S.CONST.SYMS.map(s => s + ' ' + data[s].reduce((n, d) => n + W.signals(d.mins, W.FROZEN).length, 0)).join(', ');
    const todo = needs.filter(n => !store.has(n.sym + '|' + n.day + '|' + n.slot)).length;
    log('price signals at the frozen setting: ' + frozen);
    const mb = x => Math.round(x / 1048576) + ' MB';
    log('price-bar download this far: ' + get.stats.calls + ' pages, ' + mb(get.stats.bytes) + ' (uncompressed JSON, cached after first use)');
    log('5-minute bars needing trades (all grid cells): ' + needs.length + ', not yet cached: ' + todo);
    const pool = needs.filter(n => !store.has(n.sym + '|' + n.day + '|' + n.slot)), picks = [0, 1, 2].map(i => pool[Math.floor((i + 0.5) * pool.length / 3)]).filter(Boolean);
    let est = null;
    if (picks.length) {
      const b0 = get.stats.bytes, c0 = get.stats.calls;
      for (const n of picks) store.put(n.sym + '|' + n.day + '|' + n.slot, await barDelta(get, n)); // sampled bars stay cached for the run
      const perBar = (get.stats.bytes - b0) / picks.length, pages = (get.stats.calls - c0) / picks.length;
      est = { sampledBars: picks.length, pagesPerBar: pages, mbPerBar: perBar / 1048576, totalGB: perBar * todo / 1073741824, totalHours: pages * todo * 0.6 / 3600 };
      log('sampled ' + picks.length + ' signal bars (' + picks.map(n => n.sym + ' ' + n.day + ' slot ' + n.slot).join('; ') + '): about ' + pages.toFixed(1) + ' pages and ' + (perBar / 1048576).toFixed(1) + ' MB per bar');
      log('ESTIMATE for the order-flow download (3-bar sample, rough): about ' + est.totalGB.toFixed(1) + ' GB of uncompressed JSON and at least ' + est.totalHours.toFixed(1) + ' hours at 0.6 s per call');
    }
    return { needs: needs.length, todo, est };
  }

  const outFile = path.join(out, 'bt55.json');
  if (fs.existsSync(outFile)) throw new Error(outFile + ' already exists. The study runs once; a changed rule is a new study.');
  await fillFlow(get, store, needs, log);
  const res = S.analyze(data, (s, d, slot) => store.get(s + '|' + d + '|' + slot), { log, draws: deps.draws, boot: deps.boot });
  const sha = f => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n')).digest('hex');
  const hashes = {}; [SPEC, 'studies/vwapwave.js', 'studies/study_vwap_wave.js', 'tools/run_vwap_wave_local.js'].forEach(f => { hashes[f] = sha(f); });
  let commit = 'unknown'; try { commit = cp.execSync('git rev-parse --short HEAD', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch (e) { /* no git */ }
  const trades = res.trades; delete res.trades;
  Object.assign(res, { ranAt: new Date().toISOString(), commit, sha256LF: hashes, excludedShortSessions: excluded });
  fs.writeFileSync(path.join(out, 'bt55_trades.json'), JSON.stringify(trades));
  fs.writeFileSync(outFile, JSON.stringify(res, null, 1));
  for (const p of ['dev', 'holdout']) for (const a of ['B', 'C']) { const x = res.periods[p][a]; log(p + ' ' + a + ': n=' + x.n + ' netR=' + x.meanNetR + ' excess=' + x.meanExcessR + ' CI=' + JSON.stringify(x.excessCI) + ' netR@12c=' + x.atCost['12c'].meanNetR); }
  for (const label of Object.keys(res.grid)) for (const p of ['dev', 'holdout']) { const g = res.grid[label][p]; log('grid ' + label + ' ' + p + ': B n=' + g.B.n + ' netR=' + g.B.meanNetR + ' | C n=' + g.C.n + ' netR=' + g.C.meanNetR); }
  log('VERDICT: ' + res.verdict.verdict + ' (' + res.verdict.why + '). Order flow adds value: ' + res.orderFlowAddsValue);
  log('saved ' + outFile);
  return res;
}

module.exports = { main, loadBars, isFrozen, utcOf, et, marketBusy };
if (require.main === module) main(process.argv.slice(2)).catch(e => { console.error('ERROR: ' + e.message); process.exit(1); });
