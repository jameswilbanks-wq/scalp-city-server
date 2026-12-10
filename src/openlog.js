/* Open-position price log (James 2026-11-29). LOGGING ONLY: it never reads or changes a position, an order, a stop or any decision.
   While an option position is open, the quote the server already fetched (bid, ask) is kept once a minute, so exit ideas can be tested later
   on the real path instead of only the best bid (peak). No extra API calls. Saved in scalp.kv key  path:YYYY-MM-DD  as
   { "sym|t0ms" : { book, sym, t0, pts: [[secondsSinceEntry, bid, ask], ...] } }.  Join to a trade by sym and entryT (= iso(t0)).
   Every failure is swallowed: a logging problem must never touch trading. */
'use strict';
const EVERY_MS = 60000, FLUSH_MS = 20000, MAX_PTS = 480, MAX_POS = 120; // 120 since AUTO and GSW books joined the log (2026-12-10) // a save is tried when a new minute point was added and 20 s passed since the last save
const S = { kget: null, kset: null, days: {}, lastFlush: 0 };

function init(kget, kset) { S.kget = kget; S.kset = kset; S.days = {}; S.lastFlush = 0; }

function dayState(day) {
  let d = S.days[day];
  if (!d) {
    d = S.days[day] = { loaded: false, data: {}, dirty: false };
    if (S.kget) Promise.resolve().then(() => S.kget('path:' + day)).then(v => {
      if (v && typeof v === 'object') for (const k of Object.keys(v)) { const mine = d.data[k]; if (!mine) d.data[k] = v[k]; else if (v[k] && Array.isArray(v[k].pts)) { const seen = new Set(mine.pts.map(p => p[0])); mine.pts = v[k].pts.filter(p => !seen.has(p[0])).concat(mine.pts).sort((a, b) => a[0] - b[0]).slice(-MAX_PTS); } }
      d.loaded = true;
    }).catch(() => { d.loaded = true; });
    else d.loaded = true;
  }
  return d;
}

/* Called right after the server stores a fresh option quote on an open position. */
function note(day, p, bid, ask, now) {
  try {
    if (!day || !p || !(p.t0 > 0) || !p.sym || !(bid >= 0)) return false;
    now = now || Date.now();
    const d = dayState(day), key = p.sym + '|' + p.t0;
    let e = d.data[key];
    if (!e) { if (Object.keys(d.data).length >= MAX_POS) return false; e = d.data[key] = { book: p.book || p.trig || null, sym: p.sym, t0: p.t0, pts: [] }; }
    const sec = Math.round((now - p.t0) / 1000), last = e.pts[e.pts.length - 1];
    let added = false;
    if (!last || (sec - last[0]) * 1000 >= EVERY_MS) {
      e.pts.push([sec, Math.round(bid * 1000) / 1000, ask > 0 ? Math.round(ask * 1000) / 1000 : null]);
      if (e.pts.length > MAX_PTS) e.pts.shift();
      d.dirty = true; added = true;
    }
    if (d.dirty && d.loaded && S.kset && now - S.lastFlush >= FLUSH_MS) {
      S.lastFlush = now; d.dirty = false;
      Promise.resolve().then(() => S.kset('path:' + day, d.data)).catch(() => { d.dirty = true; });
    }
    return added;
  } catch (e) { return false; }
}

module.exports = { init, note, EVERY_MS, FLUSH_MS, MAX_PTS };
