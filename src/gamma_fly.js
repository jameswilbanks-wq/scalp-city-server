/* GAMMA PIN FLY (GPF) rules, pure (James 2026-12-11: "do the same thing with this one" for the @sniperprosystem reel "One SPX trade at 1:30 PM. Then we walk away.").
   The reel: at 1:30 PM Eastern, after the gamma levels update, find the Absolute Gamma level and sell an iron butterfly there (a call credit spread and a put credit
   spread with the same sold strike), 0DTE, then sit back and let theta work; the market would generally drift back toward that level. No profit target, no stop.
   Our choices (the reel does not say): SPY stands in for SPX; Absolute Gamma = the strike with the largest UNSIGNED gamma x open interest (calls plus puts),
   same-day expiry only (kAll, over the loader's 0-7 day window, is logged beside it); wings $2 on SPY (GPF_WING); the first gamma reading taken at or after 13:30,
   given up at 13:45; held to the close and settled at SPY's last price. */
'use strict';
const LX = require('./levels_ext.js');
const K = { AT: 810, LATE: 825, WING: 2 };
const T = (exp, nowMs) => Math.max((Date.parse(exp + 'T16:00:00-05:00') - nowMs) / (365 * 864e5), 30 / (365 * 1440));
// rows {sym,type,strike,oi,exp}; iv {occ: impliedVolatility}. Returns the strike with the largest unsigned gamma exposure, or null.
function absGamma(rows, iv, spot, nowMs) {
  const g = {}; (rows || []).forEach(r => { const v = iv && iv[r.sym]; if (!(r.oi > 0 && v > 0 && r.strike > 0)) return; g[r.strike] = (g[r.strike] || 0) + LX.bsGamma(spot, r.strike, T(r.exp, nowMs), v) * r.oi * 100 * spot * spot * 0.01; });
  let best = null; Object.keys(g).forEach(k => { if (g[k] > 0 && (best === null || g[k] > g[best])) best = k; }); return best === null ? null : +best;
}
// The level from the first gamma reading of today taken at or after 13:30; null = not ready yet.
function level(st, spot, nowMs, day) {
  if (!st || !st.oiRows || !st.ivMap || !st.gexAt || st.oiRef !== day || !(spot > 0)) return null;
  const at = LX.etOf(st.gexAt); if (at.day !== day || at.min < K.AT) return null;
  const k0 = absGamma(st.oiRows.filter(r => r.exp === day), st.ivMap, spot, nowMs); if (k0 === null) return null;
  return { k: k0, kAll: absGamma(st.oiRows, st.ivMap, spot, nowMs), gexAt: st.gexAt };
}
// 2026-12-11: GPF found no reading at 13:30-13:45 and logged only that. This says which condition failed (shown in the skip row), nothing else.
function why(st, spot, nowMs, day) {
  if (!st) return 'no levels state'; const n = a => (a ? a.length : 0), ivN = st.ivMap ? Object.keys(st.ivMap).length : 0, at = st.gexAt ? LX.etOf(st.gexAt) : null;
  const rows = n(st.oiRows), today = n((st.oiRows || []).filter(r => r.exp === day));
  return 'oiRef ' + st.oiRef + ', oiRows ' + rows + ' (' + today + ' expiring today), iv ' + ivN + ', gamma read ' + (at ? at.day + ' ' + Math.floor(at.min / 60) + ':' + String(at.min % 60).padStart(2, '0') + ' ET' : 'never') + ', gexErr ' + (st.gexErr || 'none') + ', absGamma ' + (absGamma((st.oiRows || []).filter(r => r.exp === day), st.ivMap, spot, nowMs));
}
// Iron fly value at expiry: the in-the-money short leg, capped at the wing.
const settle = (k, w, last) => Math.min(w, Math.abs(last - k));
module.exports = { K, absGamma, level, why, settle };
