/* GFB exit-time curve (option 3 of James 2026-12-03: "yes to 1, 2 and 3"; proposal docs/gfb-hold-expiry-proposal.md section 5). RESEARCH ONLY, DESCRIPTIVE ONLY: reads Alpaca market data into the local cache gfb_data/, writes nothing to Supabase, no orders,
   no server.js launcher, not deployed. Run locally: node studies/study_gfb_exit.js fetch SPY | fetch QQQ | run   (fetch needs APCA_API_KEY_ID and APCA_API_SECRET_KEY in the LOCAL environment; they are never printed or stored)
   QUESTION: in the Stage 0 data, where between 15:45 and the close does the hold-to-close reference edge appear? Exit at 15:45 (the Stage 0 reference), 15:50, 15:55, 15:59 ET, with modeled fills.
   RULES FROZEN 2026-12-03 BEFORE ANY OF THE NEW BARS WAS FETCHED OR RUN:
   - Cells: variant A (center = the listed strike nearest spot, a tie to the lower), SPY W2 and W3 ($2, $3), QQQ W2 and W3 (0.27% and 0.405% of spot, whole dollars): 4 cells. Entry exactly as Stage 0 (13:30 decision, bars up to 13:29, modeled spread h, credit rule, skips counted).
   - Exit at minute m: the same rule as Stage 0 (each leg needs a bar that STARTED at least 1 minute before m and within 5 minutes before m, bought at close + h, sold at close - h, 4 legs, value clamped to [0, W] + 4h). m = 950, 955, 959 are the 3 NEW counted variants per cell (12 in all); m = 945 and the hold-to-close reference are printed for comparison only and are not new.
   - Fill model: h = $0.01 base, $0.03 stress; fees 0 (the paper account). Same dev/lock split as Stage 0 (lock from 2026-01-01). THE LOCK PERIOD WAS ALREADY SEEN IN STAGE 0, so nothing here can validate anything: no labels, no pass rule, no ranking is printed.
   - Reported per cell, split and m: n traded, no-exit count (a leg without a recent trade is excluded and counted; late in the day far-out wings often do not trade, so this count matters and is printed, never hidden), win %, average net per fly at h = .01 and .03, worst, and dollars per day over ALL sessions of the split (days not traded count as 0).
   - Data: Stage 0 cache for 13:20-15:45, plus a TAIL file per day and symbol (optx_SYM_YYYY-MM-DD.json = { 'C740': [[startMin, close], ...], ... }) with 1-minute option bars that START 15:46-15:59 ET, for the 6 leg strikes of the 2 cells of that symbol (call center, call center+W2/W3, put center, put center-W2/W3). Days without a tail file are counted as "no tail", not guessed. */
'use strict';
const fs = require('fs'), path = require('path'), G = require('./study_gfb.js');
const DIR = process.env.GFB_DIR || path.join(__dirname, '..', 'gfb_data'), FROM = '2024-03-01', TO = '2026-12-02', SPLIT = '2026-01-01';
const EXITS = [945, 950, 955, 959], CELLS = [['SPY', 2], ['SPY', 3], ['QQQ', 2], ['QQQ', 3]], H = [0.01, 0.03];
const sleep = ms => new Promise(s => setTimeout(s, ms));
const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const et = ms => { const p = {}; fmt.formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; }); return { day: p.year + '-' + p.month + '-' + p.day, min: (+p.hour % 24) * 60 + +p.minute }; };
const etMs = (day, min) => { let t = Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) + min * 60000 + 5 * 3600000; if (et(t).min !== min) t -= 3600000; return t; };
const osym = (sym, day, type, k) => sym + day.slice(2, 4) + day.slice(5, 7) + day.slice(8, 10) + type + String(Math.round(k * 1000)).padStart(8, '0');
async function get(url) {
  const id = process.env.APCA_API_KEY_ID, sec = process.env.APCA_API_SECRET_KEY; if (!id || !sec) throw new Error('set APCA_API_KEY_ID and APCA_API_SECRET_KEY in the local environment first');
  for (let a = 0; a < 5; a++) { const r = await fetch(url, { headers: { 'APCA-API-KEY-ID': id, 'APCA-API-SECRET-KEY': sec } }); if (r.ok) return r.json(); if (r.status === 429 || r.status >= 500) { await sleep(2000 * (a + 1)); continue; } throw new Error('data API ' + r.status); }
  throw new Error('data API retries exhausted');
}
/** The leg symbols (key 'C740' style -> OCC symbol) of the cells of one symbol on one day. */
function tailLegs(sym, day, spot) {
  const C = Math.ceil(spot - 0.5), keys = {}; [2, 3].forEach(w => { const W = G.wingFor(sym, w, spot); keys['C' + C] = 1; keys['P' + C] = 1; keys['C' + (C + W)] = 1; keys['P' + (C - W)] = 1; });
  const idx = {}; Object.keys(keys).forEach(k => { idx[osym(sym, day, k[0], +k.slice(1))] = k; }); return idx;
}
async function fetchTail(sym, day, spot) {
  const idx = tailLegs(sym, day, spot), out = {}; let tok = null;
  do {
    const j = await get('https://data.alpaca.markets/v1beta1/options/bars?symbols=' + Object.keys(idx).join(',') + '&timeframe=1Min&limit=10000&start=' + new Date(etMs(day, 946)).toISOString() + '&end=' + new Date(etMs(day, 960)).toISOString() + (tok ? '&page_token=' + tok : ''));
    Object.keys(j.bars || {}).forEach(s => { (out[idx[s]] = out[idx[s]] || []).push(...j.bars[s].map(b => [et(Date.parse(b.t)).min, b.c])); }); tok = j.next_page_token; await sleep(400);
  } while (tok);
  Object.keys(out).forEach(k => out[k].sort((a, b) => a[0] - b[0])); return out;
}
/** Adds the tail bars (start minutes after the cached ones) to a day object's option arrays. Returns true if a tail file existed. */
function mergeTail(day) {
  const f = path.join(DIR, 'optx_' + day.sym + '_' + day.day + '.json'); if (!fs.existsSync(f)) return false;
  const T = JSON.parse(fs.readFileSync(f, 'utf8')); Object.keys(T).forEach(k => { const base = day.opt[k] || (day.opt[k] = []), last = base.length ? base[base.length - 1][0] : -1; T[k].forEach(b => { if (b[0] > last) base.push(b); }); }); return true;
}
const sum = a => a.reduce((s, v) => s + v, 0);
function cellRows(sym, L) {
  const rows = [], nSess = { T: L.sessions.filter(d => d < SPLIT).length, L: L.sessions.filter(d => d >= SPLIT).length }, tail = L.days.map(d => ({ d, has: mergeTail(d) }));
  const noTail = { T: tail.filter(x => !x.has && x.d.split === 'T').length, L: tail.filter(x => !x.has && x.d.split === 'L').length };
  for (const [s, w] of CELLS.filter(c => c[0] === sym)) for (const sp of ['T', 'L']) for (const m of EXITS) {
    const days = tail.filter(x => x.has && x.d.split === sp).map(x => x.d), byH = {};
    for (const h of H) { const res = days.map(d => G.tradeFly(d, G.centerOf('A', d), G.wingFor(sym, w, d.spot), m, h, 0)), ok = res.filter(r => r.ok); byH[h] = { nets: ok.map(r => r.net), noexit: res.filter(r => r.noexit).length, skips: res.filter(r => r.skip).length }; }
    const a = byH[0.01], b = byH[0.03], st = G.stats(a.nets);
    rows.push({ sym, w, sp, exit: m, isNew: m !== 945, n: st.n, noexit: a.noexit, skips: a.skips, noTail: noTail[sp], win: st.win === undefined ? null : st.win, avg01: st.n ? st.avg : null, avg03: b.nets.length ? sum(b.nets) / b.nets.length : null, worst: st.n ? st.worst : null, perDay01: nSess[sp] ? sum(a.nets) / nSess[sp] : null, perDay03: nSess[sp] ? sum(b.nets) / nSess[sp] : null });
  }
  return rows;
}
if (require.main === module) (async () => {
  const [cmd, a, b, c] = process.argv.slice(2);
  if (cmd === 'fetch') {
    const sym = a, from = b || FROM, to = c || TO, sf = path.join(DIR, sym + '_stock.json'); if (!fs.existsSync(sf)) throw new Error('no stock cache; run study_gfb.js fetch ' + sym + ' first'); const S = JSON.parse(fs.readFileSync(sf, 'utf8')); let n = 0, miss = 0;
    for (const d of Object.keys(S).sort()) { if (d < from || d > to || S[d].early || S[d].spot === null) continue; const f = path.join(DIR, 'optx_' + sym + '_' + d + '.json'); if (fs.existsSync(f)) continue;
      try { fs.writeFileSync(f, JSON.stringify(await fetchTail(sym, d, S[d].spot))); n++; } catch (e) { miss++; console.log(d, 'failed:', String(e.message).slice(0, 80)); } if (n % 50 === 0 && n) console.log(sym, n, 'tail days fetched'); }
    console.log(sym, 'done:', n, 'new tail days,', miss, 'failed (re-run to retry)');
  } else if (cmd === 'run') {
    const all = []; console.log('DESCRIPTIVE ONLY. Stage 0 lock was already seen; no labels, no pass rule. Modeled spread (h per leg per fill). noexit = excluded for lack of a recent trade on a leg. $/day over ALL sessions of the split.');
    for (const sym of ['SPY', 'QQQ']) { const L = G.loadDays(sym); if (!L) { console.log(sym + ': no cache'); continue; } const rows = cellRows(sym, L); all.push(...rows);
      console.log('\n=== ' + sym + ' ===\ncell split exit |   n noexit skips noTail  win  avg@.01 avg@.03  worst  $/day@.01 $/day@.03');
      rows.forEach(r => { const f = x => (x === null ? '  --' : x.toFixed(1)); console.log('W' + r.w + '  ' + r.sp + '    ' + (r.exit === 945 ? '15:45*' : r.exit === 950 ? '15:50 ' : r.exit === 955 ? '15:55 ' : '15:59 ') + ' | ' + String(r.n).padStart(4) + ' ' + String(r.noexit).padStart(5) + ' ' + String(r.skips).padStart(5) + ' ' + String(r.noTail).padStart(6) + ' ' + (r.win === null ? ' --' : (100 * r.win).toFixed(0) + '%') + ' ' + f(r.avg01) + ' ' + f(r.avg03) + ' ' + f(r.worst) + ' ' + f(r.perDay01) + ' ' + f(r.perDay03)); });
      console.log('(* = the Stage 0 15:45 exit, for comparison, not a new variant)'); }
    fs.writeFileSync(path.join(DIR, 'gfb_exit_results.json'), JSON.stringify({ rules: { EXITS, CELLS, H, SPLIT }, rows: all }, null, 1)); console.log('\nsaved gfb_data/gfb_exit_results.json (local only, nothing uploaded)');
  } else console.log('usage: node studies/study_gfb_exit.js fetch SYM [FROM TO] | run');
})().catch(e => { console.error(e.message); process.exitCode = 1; });
module.exports = { tailLegs, mergeTail, cellRows, EXITS, CELLS };
