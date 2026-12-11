/* Local runner for bt71, the OCS (ORB credit spread) backtest (docs/ocs-backtest-spec.md). RESEARCH ONLY, NO NETWORK: reads harness_local/sig/cache (1-minute SPY/QQQ, dividend-adjusted,
   corrected with the real 9:30 open as in bt70) and the option trade-bar caches already on disk. No server, Supabase, orders or trading endpoints.
   node tools/run_ocs_local.js check   # signals and how many spreads have both legs cached; no result
   node tools/run_ocs_local.js run     # Layer A (real cached option prices) + Layer B (modeled prices) + the decision; writes harness_local/ocs/bt71.json */
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const M = require('../studies/study_ocs.js'), SYMS = (process.argv[3] || 'SPY,QQQ').split(','); // 'run SPY' = the live book's symbol only
const REPO = path.join(__dirname, '..'), DIR = path.join(REPO, 'harness_local', 'ocs');
const CACHES = ['orb15_2', 'orb_exit_grid', 'profit_target'].map(d => path.join(REPO, 'harness_local', d, 'cache'));
const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const et = ms => { const p = {}; fmt.formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; }); return { day: p.year + '-' + p.month + '-' + p.day, min: (+p.hour % 24) * 60 + +p.minute }; };
function days(sym) {
  const out = {};
  for (let y = 2016; y <= 2026; y++) {
    const f = path.join(REPO, 'harness_local', 'sig', 'cache', sym + '_' + y + '.json'); if (!fs.existsSync(f)) continue;
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    for (let i = 0; i < d.t.length; i++) { const e = et(d.t[i]); if (e.min < 570 || e.min >= 960) continue; (out[e.day] = out[e.day] || []).push({ t: d.t[i], min: e.min, o: d.o[i], h: d.h[i], l: d.l[i], c: d.c[i] }); }
  }
  return out;
}
const RAW = {}; function factor(sym, day, today) {
  if (!RAW[sym]) { const f = path.join(REPO, 'harness_local', 'profit_target', 'cache', 'rawopen_' + sym + '.gz'); RAW[sym] = fs.existsSync(f) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(f))) : {}; }
  const raw = RAW[sym][day], b = today.find(x => x.min === 570); return raw > 0 && b && b.o > 0 ? raw / b.o : null;
}
const optCache = {}; function opt(o) { if (o in optCache) return optCache[o]; for (const d of CACHES) { const f = path.join(d, o + '.gz'); if (fs.existsSync(f)) return (optCache[o] = JSON.parse(zlib.gunzipSync(fs.readFileSync(f)))); } return (optCache[o] = null); }
function load() {
  const all = [];
  for (const sym of SYMS) {
    const D = days(sym), keys = Object.keys(D).sort();
    for (let i = 1; i < keys.length; i++) { const f = factor(sym, keys[i], D[keys[i]]), x = M.prepDay(sym, keys[i], D[keys[i]], D[keys[i - 1]], f || 1); x.realPx = !!f; all.push(x); } // no real open: modeled layer only (strike level then off by the dividend factor)
  }
  return all;
}
async function main(cmd) {
  fs.mkdirSync(DIR, { recursive: true });
  const all = load(), sig = all.filter(x => x.sig);
  if (cmd === 'check') {
    const a = sig.filter(x => x.realPx && x.day >= M.A_FROM && x.day <= M.A_TO), both = a.filter(x => opt(M.occ(x.sym, x.day, x.dir, x.ks)) && opt(M.occ(x.sym, x.day, x.dir, x.kl)));
    console.log('sessions ' + all.length + ' (both symbols), signals ' + sig.length + ', skips ' + JSON.stringify(M.count(all.filter(x => !x.sig).map(x => x.skip))));
    console.log('Layer A window ' + M.A_FROM + '..' + M.A_TO + ': ' + a.length + ' signals with a real price, ' + both.length + ' with both legs cached (' + M.count(both.map(x => x.sym + (x.dir > 0 ? ' put' : ' call'))) .toString() + ')');
    console.log(JSON.stringify(M.count(both.map(x => x.sym + (x.dir > 0 ? ' put' : ' call')))) + '  median short delta ' + (sig.map(x => x.dShort).sort((p, q) => p - q)[Math.floor(sig.length / 2)]));
    return;
  }
  const out = M.run(all, opt); out.spec_sha256 = crypto.createHash('sha256').update(fs.readFileSync(path.join(REPO, 'docs', 'ocs-backtest-spec.md'))).digest('hex');
  fs.writeFileSync(path.join(DIR, 'bt71' + (process.argv[3] ? '_' + SYMS.join('_') : '') + '.json'), JSON.stringify(out, null, 1)); console.log(M.report(out));
}
main(process.argv[2] || 'check').catch(e => { console.error(e.stack || e.message); process.exit(1); });
