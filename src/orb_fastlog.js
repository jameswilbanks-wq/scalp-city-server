/* ORB15 fast price log (James 2026-12-05: "yes, build 1 and 4 for ORB15"; item 4 = "measure first, with logging only").
   LOGGING ONLY: it never reads or changes a position, an order, a stop, a bar or any decision, and it has no trading path of its own.
   While an ORB option position is open, every price check the server makes (the 20 s tick AND the fast loop between ticks) is kept as one
   point when the bid, ask or the quote's own timestamp changed (plus a heartbeat point every 30 s so a quiet quote still shows the logger was alive).
   Saved in scalp.kv key  orbq:YYYY-MM-DD  as  { "sym|t0ms": { sym, t0, qty, polls, pts: [[dt, bid, ask, qdt], ...], x: [dt, bid, reason, via] } }
   dt = seconds since entry (0.1 s), qdt = the quote's OWN timestamp as seconds since entry (null if the feed gave none). If qdt stops moving between polls, faster
   polling buys nothing; if it moves, the delay cost can be measured on this path. x = the exit marker (via = 'fast' or 'tick').
   Every failure is swallowed: a logging problem must never touch trading. Kill switch ORB_FASTLOG=0 (server.js does not load this module then). */
'use strict';
const HEARTBEAT_MS = 30000, FLUSH_MS = 30000, MAX_PTS = 2500, MAX_POS = 20;
const S = { kget: null, kset: null, days: {}, lastFlush: 0 };

function init(kget, kset) { S.kget = kget; S.kset = kset; S.days = {}; S.lastFlush = 0; }

function dayState(day) {
  let d = S.days[day];
  if (!d) {
    d = S.days[day] = { loaded: false, data: {}, dirty: false, last: {} };
    const done = () => { // loaded: anything noted while the load was running (even an exit on the very first check) is saved now, not lost
      d.loaded = true;
      if (d.dirty && S.kset) { d.dirty = false; S.lastFlush = Date.now(); Promise.resolve().then(() => S.kset('orbq:' + day, d.data)).catch(() => { d.dirty = true; }); }
    };
    if (S.kget) Promise.resolve().then(() => S.kget('orbq:' + day)).then(v => { // after a restart, keep what was saved before
      if (v && typeof v === 'object') for (const k of Object.keys(v)) { const mine = d.data[k]; if (!mine) d.data[k] = v[k]; else if (v[k] && Array.isArray(v[k].pts)) { const seen = new Set(mine.pts.map(p => p[0])); mine.pts = v[k].pts.filter(p => !seen.has(p[0])).concat(mine.pts); if (!mine.x && v[k].x) mine.x = v[k].x; mine.polls = (mine.polls || 0) + (v[k].polls || 0); } }
      done();
    }).catch(done);
    else done();
  }
  return d;
}
const r1 = n => Math.round(n * 10) / 10, r3 = n => Math.round(n * 1000) / 1000;

function flush(d, force, now) {
  if (!d.dirty || !d.loaded || !S.kset) return false;
  if (!force && now - S.lastFlush < FLUSH_MS) return false;
  S.lastFlush = now; d.dirty = false;
  return true;
}

/* Called right after the server stores a fresh option quote on an open ORB position. quoteIso = the raw quote timestamp (updated_at). */
function note(day, p, bid, ask, quoteIso, now) {
  try {
    if (!day || !p || !(p.t0 > 0) || !p.sym || !(bid >= 0)) return false;
    now = now || Date.now();
    const d = dayState(day), key = p.sym + '|' + p.t0;
    let e = d.data[key];
    if (!e) { if (Object.keys(d.data).length >= MAX_POS) return false; e = d.data[key] = { sym: p.sym, t0: p.t0, qty: p.qty || 1, polls: 0, pts: [] }; }
    e.polls++;
    const qt = quoteIso ? Date.parse(quoteIso) : NaN, qdt = qt > 0 ? r1((qt - p.t0) / 1000) : null, dt = r1((now - p.t0) / 1000), a = ask > 0 ? r3(ask) : null, b = r3(bid);
    const last = e.pts[e.pts.length - 1];
    if (!last || last[1] !== b || last[2] !== a || last[3] !== qdt || dt - last[0] >= HEARTBEAT_MS / 1000) {
      e.pts.push([dt, b, a, qdt]); if (e.pts.length > MAX_PTS) e.pts.shift(); d.dirty = true;
    }
    if (flush(d, false, now)) Promise.resolve().then(() => S.kset('orbq:' + day, d.data)).catch(() => { d.dirty = true; });
    return true;
  } catch (e) { return false; }
}

/* Called when the ORB book closes a position: the exit marker, and an immediate save. via = 'fast' (the between-ticks loop) or 'tick'. */
function exit(day, p, bid, reason, via, now) {
  try {
    if (!day || !p || !(p.t0 > 0) || !p.sym) return false;
    now = now || Date.now();
    const d = dayState(day), e = d.data[p.sym + '|' + p.t0]; if (!e) return false;
    e.x = [r1((now - p.t0) / 1000), r3(+bid), String(reason || ''), via === 'fast' ? 'fast' : 'tick']; d.dirty = true;
    if (flush(d, true, now)) Promise.resolve().then(() => S.kset('orbq:' + day, d.data)).catch(() => { d.dirty = true; });
    return true;
  } catch (e) { return false; }
}

module.exports = { init, note, exit, HEARTBEAT_MS, FLUSH_MS, MAX_PTS, MAX_POS };
