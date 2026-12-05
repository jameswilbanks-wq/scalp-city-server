/* MTZ steps 1-2 local runner (docs/mtz-demand-zone-spec.md). RESEARCH ONLY: reads the cached bt38 SIP bars on this PC; no network, no keys, no orders, no server, no Supabase.
   Counts signals and draws 15 setups. It computes NO exits and NO returns. The holdout (2025 on) is never opened: only the 2016-2024 files are read and the cutoff is applied before any computation.
   Run: node tools/run_mtz_local.js            (counts + charts)
        node tools/run_mtz_local.js --verify   (also re-derives every entry, all arms, from data cut off at its entry minute) */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const REPO = path.join(__dirname, '..');
const M = require('../studies/study_mtz.js'), { prep, rng } = require('../studies/study_sig.js');
const ROOT = path.join(REPO, 'harness_local'), CACHE = path.join(ROOT, 'sig', 'cache'), OUT = path.join(ROOT, 'mtz', 'out');
const SYMS = ['SPY', 'QQQ'], YEARS = [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024], CUTOFF = '2024-12-31', SEED = 20261128, N_PLOTS = 15, SPACING = 45;
const period = day => day <= '2021-12-31' ? 'dev' : 'val';
const calendar = JSON.parse(fs.readFileSync(path.join(ROOT, 'ger', 'calendar.json'), 'utf8'));
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(path.join(REPO, f))).digest('hex');

function load(sym) {
  const raw = { t: [], o: [], h: [], l: [], c: [], v: [] };
  for (const y of YEARS) { const d = JSON.parse(fs.readFileSync(path.join(CACHE, sym + '_' + y + '.json'), 'utf8')); for (const k of Object.keys(raw)) for (const x of d[k]) raw[k].push(x); }
  const P = prep(raw, { calendar, cutoffDay: CUTOFF }), bars = P.bars.filter(b => !P.closeMin[b.day]); // half days removed entirely (note N1)
  const perDay = {}; bars.forEach(b => { perDay[b.day] = (perDay[b.day] || 0) + 1; });
  const want = calendar.filter(x => x.date <= CUTOFF && x.date >= '2016-01-01' && x.close === '16:00').map(x => x.date);
  const dq = { sessions: Object.keys(perDay).length, calendarFullSessions: want.length, missingSessions: want.filter(d => !perDay[d]), halfDaysRemoved: Object.keys(P.closeMin).filter(d => d <= CUTOFF).length,
    minutes: bars.length, missingMinutes: Object.values(perDay).reduce((a, n) => a + (390 - n), 0), worstDay: Object.entries(perDay).sort((a, b) => a[1] - b[1])[0], duplicate: P.dq.duplicate, outOfOrder: P.dq.outOfOrder, badPrice: P.dq.badPrice, last: bars[bars.length - 1].day };
  if (dq.last > CUTOFF) throw new Error('holdout data present');
  return { bars, dq };
}

const bump = (o, k) => { o[k] = (o[k] || 0) + 1; };
function tally(res) {
  const out = {};
  for (const per of ['dev', 'val']) {
    const zs = res.zones.filter(z => period(z.day) === per), zf = { formed: zs.length }; zs.forEach(z => bump(zf, z.end || 'still open at end of data'));
    const tc = res.touches.filter(x => period(x.day) === per), arms = {};
    for (const a of Object.keys(M.ARMS)) {
      const ds = res.decisions.filter(d => d.arm === a && period(d.day) === per), sig = ds.filter(d => d.ok), why = {}; ds.filter(d => !d.ok).forEach(d => bump(why, d.why));
      arms[a] = { setups: ds.length, signals: sig.length, symbolDays: new Set(sig.map(d => d.day)).size, removed: why };
    }
    out[per] = { zones: zf, touches: tc.length, touchesTrendUp: tc.filter(x => x.trendOk).length, arms };
  }
  return out;
}
const median = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/* every entry (all four arms) again, using only what existed at its entry minute (the entry minute itself reduced to its open) */
function verifyAll(bars, res) {
  const ix = new Map(res.days.map((d, i) => [d.day, i])), done = {}, runs = new Map();
  for (const d of res.decisions.filter(x => x.ok)) {
    const D = res.days[ix.get(d.day)]; let i = D.start; while (bars[i].min !== d.entryMin) i++;
    let r = runs.get(i); if (!r) { const b = bars[i], cut = bars.slice(0, i); cut.push(Object.assign({}, b, { h: b.o, l: b.o, c: b.o, v: 0 })); r = M.run(cut, { asOf: d.entryKey }); runs.set(i, r); }
    const z = res.zones[d.zoneId], m = r.decisions.find(x => x.arm === d.arm && x.ok && x.entryKey === d.entryKey && x.touchKey === d.touchKey);
    const same = m && ['entry', 'stop', 'vwap', 'rr', 'shiftKey', 'pivotKey', 'pivotPrice', 'pullLow'].every(k => m[k] === d[k]) && r.zones[m.zoneId].lo === z.lo && r.zones[m.zoneId].hi === z.hi && r.zones[m.zoneId].liveKey === z.liveKey;
    if (!same) throw new Error('look-ahead check failed: ' + d.arm + ' ' + d.day + ' entry key ' + d.entryKey);
    bump(done, d.arm);
  }
  return done;
}
/* a charted touch again, from data that ends when its touch bar closes */
function verifyTouch(bars, res, T) {
  const D = res.days[T.di], end = res.five[T.fi].endMin; let i = D.start; while (i <= D.end && bars[i].min < end) i++;
  const r = M.run(bars.slice(0, i), { asOf: T.key }), m = r.touches.find(x => x.key === T.key), a = res.zones[T.zoneId], b = m && r.zones[m.zoneId];
  if (!(b && b.lo === a.lo && b.hi === a.hi && b.liveKey === a.liveKey && m.trendOk === T.trendOk)) throw new Error('look-ahead check failed on a charted touch ' + T.day);
}

/* ---------- charts: every panel stops at what was known at the entry minute ---------- */
const hhmm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const f2 = x => x.toFixed(2);
function panel(title, bars, o) {
  const W = 1100, H = o.h || 260, L = 8, R = 118, T = 22, B = 20, pw = W - L - R, ph = H - T - B, slots = bars.length + (o.extra || 1), sw = pw / slots;
  let lo = Math.min(...bars.map(b => b.l)), hi = Math.max(...bars.map(b => b.h)); (o.include || []).concat((o.curve || []).map(p => p[1]), o.zone ? [o.zone.lo, o.zone.hi] : []).forEach(v => { lo = Math.min(lo, v); hi = Math.max(hi, v); });
  const pad = (hi - lo) * 0.07 || 0.1; lo -= pad; hi += pad;
  const x = i => L + sw * (i + 0.5), y = v => T + ph * (hi - v) / (hi - lo);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${title}"><text x="${L}" y="14" class="ttl">${title}</text>`;
  for (let g = 0; g <= 4; g++) { const v = lo + (hi - lo) * g / 4; s += `<line x1="${L}" x2="${L + pw}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L + pw + 4}" y="${y(v) + 3}" class="ax">${f2(v)}</text>`; }
  let prevDay = null, lastLab = -999;
  bars.forEach((b, i) => { if (b.day !== prevDay) { if (prevDay !== null) s += `<line x1="${x(i) - sw / 2}" x2="${x(i) - sw / 2}" y1="${T}" y2="${T + ph}" class="day"/>`; if (x(i) - lastLab > 62) { s += `<text x="${x(i)}" y="${H - 6}" class="ax">${b.day.slice(5)}</text>`; lastLab = x(i); } prevDay = b.day; } });
  if (o.zone) { const x0 = x(Math.max(0, o.zone.from)) - sw / 2; s += `<rect x="${x0}" y="${y(o.zone.hi)}" width="${L + pw - x0}" height="${Math.max(1, y(o.zone.lo) - y(o.zone.hi))}" class="zone"/>`; }
  bars.forEach((b, i) => { const up = b.c >= b.o, cls = (o.mark && o.mark[i]) || (up ? 'up' : 'dn'), top = y(Math.max(b.o, b.c)), ht = Math.max(1, Math.abs(y(b.o) - y(b.c))), bw = Math.max(1, sw * 0.65); s += `<line x1="${x(i)}" x2="${x(i)}" y1="${y(b.h)}" y2="${y(b.l)}" class="${cls}"/><rect x="${x(i) - bw / 2}" y="${top}" width="${bw}" height="${ht}" class="${cls}"/>`; });
  if (o.curve) s += `<polyline class="vwap" points="${o.curve.map(p => x(p[0]) + ',' + y(p[1])).join(' ')}"/>`;
  const labels = [];
  (o.lines || []).forEach(l => { s += `<line x1="${x(Math.max(0, l.from || 0)) - sw / 2}" x2="${L + pw}" y1="${y(l.v)}" y2="${y(l.v)}" class="${l.cls}"/>`; labels.push({ y: y(l.v), text: l.label + ' ' + f2(l.v), cls: l.cls }); });
  labels.sort((a, b) => a.y - b.y); let last = -99; labels.forEach(l => { const ly = Math.max(l.y - 2, last + 11); last = ly; s += `<text x="${L + pw - 4}" y="${ly}" text-anchor="end" class="lab ${l.cls}">${l.text}</text>`; });
  (o.points || []).forEach(p => { if (p.i < 0 || p.i >= slots) return; s += `<circle cx="${x(p.i)}" cy="${y(p.v)}" r="3.5" class="pt"/><text x="${x(p.i)}" y="${y(p.v) + (p.below ? 15 : -7)}" text-anchor="middle" class="lab">${p.label}</text>`; });
  return s + '</svg>';
}
/* d = null: the chart stops at the close of the touch bar. d = an entry decision: it stops at the entry. */
function chart(id, head, sym, bars, res, T, d) {
  const z = res.zones[T.zoneId], F = res.five[T.fi], D = res.days[T.di], asOf = d ? d.entryKey : T.key, endMin = d ? d.entryMin : F.endMin;
  /* 4h: closed bars as of the touch (when the trend was judged), at most 80 (about 40 days) */
  const n4 = M.countUpTo(res.h4, T.key), s4 = Math.max(0, n4 - 80, Math.min(n4 - 40, Math.min(...T.trend.highs.concat(T.trend.lows).map(p => p.i)) - 3)), b4 = res.h4.slice(s4, n4);
  const pts = T.trend.highs.map((p, k) => ({ i: p.i - s4, v: p.price, label: 'H' + (k + 1) })).concat(T.trend.lows.map((p, k) => ({ i: p.i - s4, v: p.price, label: 'L' + (k + 1), below: true })));
  const p4 = panel('4-hour: trend as known at the touch (H2 above H1, L2 above L1, last close above L2)', b4, { h: 230, points: pts });
  const n30 = M.countUpTo(res.m30, asOf), s30 = Math.max(0, z.baseI - 24), b30 = res.m30.slice(s30, n30), mark = {}; mark[z.baseI - s30] = 'base'; mark[z.dispI - s30] = 'disp';
  const p30 = panel('30-minute: displacement bar (blue), base bar (orange), zone (shaded)', b30, { mark, zone: { from: z.baseI - s30, lo: z.lo, hi: z.hi }, extra: 2, lines: [{ v: z.hi, cls: 'zl', label: 'zone high', from: z.baseI - s30 }, { v: z.lo, cls: 'zl', label: 'zone low', from: z.baseI - s30 }] });
  const si = d ? res.five.findIndex(f => f.key === d.shiftKey) : T.fi, pi = d ? res.five.findIndex(f => f.key === d.pivotKey) : -1, s5 = Math.max(0, d ? Math.min(T.fi - 36, pi - 4) : T.fi - 40), b5 = res.five.slice(s5, si + 1), vw = [];
  let pv = 0, vv = 0; for (let i = D.start; i <= D.end && bars[i].min < endMin; i++) { const q = bars[i]; pv += (q.h + q.l + q.c) / 3 * q.v; vv += q.v; const k = b5.findIndex(f => f.day === q.day && q.min >= f.startMin && q.min < f.endMin); if (k >= 0 && (i === D.end || bars[i + 1].min >= endMin || bars[i + 1].min >= b5[k].endMin)) vw.push([k, pv / vv]); }
  const mk5 = {}; mk5[T.fi - s5] = 'base'; if (d) mk5[si - s5] = 'disp';
  const lines = d ? [{ v: d.vwap, cls: 'tg', label: 'VWAP at entry (target)', from: b5.length }, { v: d.entry, cls: 'en', label: 'entry', from: b5.length }, { v: d.stop, cls: 'st', label: 'stop', from: b5.length }, { v: d.pivotPrice, cls: 'pv', label: 'pivot broken', from: pi - s5 }] : [];
  const p5 = panel(d ? '5-minute: touch bar (orange), shift bar (blue). Nothing after the entry is drawn' : '5-minute: touch bar (orange) is the last bar drawn. Purple line = VWAP', b5, { h: 290, mark: mk5, zone: { from: 0, lo: z.lo, hi: z.hi }, extra: d ? 7 : 5, curve: vw, include: d ? [d.vwap, d.stop, d.entry] : [z.lo, z.hi], lines, points: d ? [{ i: pi - s5, v: d.pivotPrice, label: 'pivot' }, { i: b5.length, v: d.entry, label: 'entry', below: true }] : [] });
  const zb = res.m30[z.dispI], age = T.di - z.formDi;
  let txt = `Zone ${f2(z.lo)} to ${f2(z.hi)} (width ${f2(z.hi - z.lo)}), from the displacement bar that closed ${zb.day} ${hhmm(zb.endMin)} (${age === 0 ? 'the same day as the touch' : age + ' trading day' + (age === 1 ? '' : 's') + ' before the touch'}). Displacement range ${(z.range / z.atrPrior).toFixed(1)} x ATR. Touch bar closed ${hhmm(F.endMin)}.`;
  if (d) txt += ` Shift bar closed ${hhmm(res.five[si].endMin)}. Entry ${f2(d.entry)}, stop ${f2(d.stop)} (${f2(d.entry - d.stop)} below), target ${f2(d.vwap)}; planned reward/risk ${d.rr.toFixed(1)}.`;
  return `<section id="${id}"><h2>${head} &middot; ${sym} ${T.day}</h2><p>${txt}</p><p class="ask">Is the shaded box what you would call the demand zone? &#9744; yes &#9744; no, I would draw it: ______</p>${p4}${p30}${p5}</section>`;
}
const CSS = `:root{--bg:#fff;--fg:#17202a;--mut:#667;--grid:#e6e8ec;--up:#1a8f5a;--dn:#c0392b;--base:#e67e22;--disp:#2563eb;--zone:rgba(37,99,235,.13)}
@media (prefers-color-scheme:dark){:root{--bg:#10141a;--fg:#e8ecf1;--mut:#99a3b0;--grid:#262d37;--up:#37c284;--dn:#ef6a5b;--base:#ffab4a;--disp:#6ea0ff;--zone:rgba(110,160,255,.18)}}
body{background:var(--bg);color:var(--fg);font:14px system-ui,sans-serif;margin:0 auto;max-width:1120px;padding:16px}svg{width:100%;height:auto;display:block;margin:6px 0 14px}h2{margin:34px 0 4px;border-top:2px solid var(--grid);padding-top:14px}.ask{font-weight:600}
.ttl{font:600 12px system-ui;fill:var(--fg)}.ax{font-size:10px;fill:var(--mut)}.grid{stroke:var(--grid)}.day{stroke:var(--grid);stroke-dasharray:2 3}line.up,rect.up{stroke:var(--up);fill:var(--up)}line.dn,rect.dn{stroke:var(--dn);fill:var(--dn)}line.base,rect.base{stroke:var(--base);fill:var(--base)}line.disp,rect.disp{stroke:var(--disp);fill:var(--disp)}
.zone{fill:var(--zone)}.vwap{fill:none;stroke:#a855f7;stroke-width:1.6}line.zl{stroke:var(--disp);stroke-dasharray:3 3}line.tg{stroke:#a855f7;stroke-dasharray:6 3}line.en{stroke:var(--fg)}line.st{stroke:var(--dn);stroke-dasharray:6 3}line.pv{stroke:var(--base);stroke-dasharray:2 2}.lab{font-size:10.5px;fill:var(--fg);paint-order:stroke;stroke:var(--bg);stroke-width:3px}.pt{fill:var(--fg)}`;

(function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const verify = process.argv.includes('--verify'), data = {}, summary = { spec: sha('docs/mtz-demand-zone-spec.md'), engine: sha('studies/study_mtz.js'), runner: sha('tools/run_mtz_local.js'), cutoff: CUTOFF, seed: SEED, syms: {} };
  for (const sym of SYMS) {
    const L = load(sym), res = M.run(L.bars); data[sym] = { bars: L.bars, res };
    const entries = {}; for (const a of Object.keys(M.ARMS)) { const s = res.decisions.filter(d => d.arm === a && d.ok); const stop = s.map(d => d.entry - d.stop); entries[a] = { medianStopDistance: median(stop), medianPlannedRR: median(s.map(d => d.rr)), medianCost012InR: median(stop.map(x => 0.12 / x)) }; }
    const byYear = {}; for (const d of res.decisions) if (d.ok) { const y = d.day.slice(0, 4); byYear[y] = byYear[y] || {}; bump(byYear[y], d.arm); }
    summary.syms[sym] = { dataQuality: L.dq, counts: tally(res), byYear, entryFacts: entries };
    if (verify) { const t0 = Date.now(); summary.syms[sym].entriesRederivedFromCutData = verifyAll(L.bars, res); summary.syms[sym].verifySeconds = Math.round((Date.now() - t0) / 1000); }
  }
  /* the A3 signals (any period) are charted separately; then 15 dev uptrend zone touches, SPY and QQQ pooled (note N23) */
  const dayNo = new Map(calendar.map((x, i) => [x.date, i])), extra = [], pool = [];
  for (const sym of SYMS) { const res = data[sym].res; for (const d of res.decisions) if (d.arm === 'A3' && d.ok) extra.push({ sym, d, T: res.touches.find(t => t.zoneId === d.zoneId) }); for (const T of res.touches) if (T.trendOk && period(T.day) === 'dev') pool.push({ sym, T }); }
  pool.sort((a, b) => a.T.day === b.T.day ? (a.sym < b.sym ? -1 : a.sym > b.sym ? 1 : a.T.key - b.T.key) : a.T.day < b.T.day ? -1 : 1);
  const R = rng(SEED), order = pool.slice(); for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); const t = order[i]; order[i] = order[j]; order[j] = t; }
  const picked = []; let skipped = 0, taken = extra.map(e => dayNo.get(e.T.day));
  for (const c of order) { if (picked.length >= N_PLOTS) break; const n = dayNo.get(c.T.day); if (taken.some(x => Math.abs(x - n) <= SPACING)) { skipped++; continue; } taken.push(n); picked.push(c); }
  picked.sort((a, b) => a.T.day < b.T.day ? -1 : 1);
  picked.forEach(p => verifyTouch(data[p.sym].bars, data[p.sym].res, p.T));
  summary.plots = { pool: pool.length, drawn: picked.length, skippedForSpacing: skipped, chartedTouchesRederivedFromCutData: picked.length, list: picked.map((p, i) => ({ n: i + 1, sym: p.sym, day: p.T.day, touchBarClosed: hhmm(p.T.key % 10000) })), a3Charts: extra.map(e => ({ sym: e.sym, day: e.d.day, entry: hhmm(e.d.entryMin), period: period(e.d.day) })) };
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MTZ zone check</title><style>${CSS}</style><h1>MTZ: is this your demand zone?</h1>
<p><b>Charts 1 to ${picked.length}</b> were drawn at random (seed ${SEED}) from ${pool.length} zone touches that happened in a 4-hour uptrend, SPY and QQQ, 2016-2021. Each one stops when the 5-minute bar that touched the zone closes. What happened next is left out on purpose.</p>
<p><b>The last chart</b> is the only full A3 setup found in 2016-2024. It stops at the entry. No outcome has been calculated for any chart.</p><p>Prices are Alpaca split- and dividend-adjusted bars, so older prices differ from what was quoted that day.</p>
<p>For each: is the shaded box what you mean by a demand zone? If not, how would you draw it?</p>${picked.map((p, i) => chart('s' + (i + 1), (i + 1) + '. Zone touch', p.sym, data[p.sym].bars, data[p.sym].res, p.T, null)).join('\n')}
${extra.map((e, i) => chart('a' + (i + 1), 'A3 signal (' + (period(e.d.day) === 'val' ? '2022-2024' : '2016-2021') + '), entry ' + hhmm(e.d.entryMin) + ' ET', e.sym, data[e.sym].bars, data[e.sym].res, e.T, e.d)).join('\n')}`;
  fs.writeFileSync(path.join(OUT, 'mtz_setups.html'), html);
  fs.writeFileSync(path.join(OUT, 'mtz_steps12.json'), JSON.stringify(summary, null, 1));
  console.log(JSON.stringify(summary, (k, v) => k === 'byYear' ? JSON.stringify(v) : v, 1));
})();
