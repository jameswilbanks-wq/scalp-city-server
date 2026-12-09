/* Today's option volume by strike for SPY/QQQ, sent by James's PC (tools/book_panel.py). DISPLAY ONLY: nothing here feeds an order, a signal or a risk limit. */
'use strict';
const SYMS = ['SPY', 'QQQ'], KEEP_MS = 180000;
function merge(cur, vol, sentAt, now) { // sentAt = the PC's clock when it posted, seconds
  const out = Object.assign({}, cur);
  for (const s of SYMS) {
    const v = vol && vol[s]; if (!v || !Array.isArray(v.rows)) continue;
    const rows = v.rows.slice(0, 80).filter(r => Array.isArray(r) && r.length === 3 && r.every(n => Number.isFinite(n) && n >= 0) && r[0] > 0);
    const age = (sentAt - v.t) * 1000; if (rows.length && Number.isFinite(age)) out[s] = { at: now - Math.max(0, age), rows };
  }
  return out;
}
const fresh = (cur, now) => Object.fromEntries(Object.entries(cur || {}).filter(([, v]) => now - v.at <= KEEP_MS));
module.exports = { merge, fresh, KEEP_MS };
