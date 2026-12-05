/* Open-gap log (James 2026-12-05: "yes, do 1 and 2" after Nasdaq's 23-hour session was due to start Sunday 2026-12-06).
   LOGGING ONLY. Pure functions, no I/O, no orders, no signal reads this. It records, once per day, for each scanned symbol:
   the previous REGULAR-session close (last bar with 09:30 <= minute < 16:00), today's 09:30 open, and the gap between them,
   plus how many extended-hours bars were mixed into the bar lists, so before/after the 23-hour regime can be compared (FP's overnight-reversion
   bias and the opening-range signals both lean on "prior close -> open"). Bars are {day, min, o, h, l, c}. Spec: docs/OVERNIGHT_23H.md. */
'use strict';
const OPEN = 570, CLOSE = 960, r = (x, n) => Math.round(x * Math.pow(10, n)) / Math.pow(10, n);

function gapFor(bars, day) {
  if (!Array.isArray(bars) || !bars.length || !day) return null;
  const today = bars.filter(b => b.day === day), prior = bars.filter(b => b.day < day);
  const first = today.find(b => b.min >= OPEN && b.min < CLOSE);
  if (!first || first.min !== OPEN || !prior.length) return null; // only a true 09:30 first bar counts; a late first bar would make the gap misleading
  const pd = prior[prior.length - 1].day, pdBars = prior.filter(b => b.day === pd), reg = pdBars.filter(b => b.min >= OPEN && b.min < CLOSE);
  if (!reg.length) return null;
  const last = reg[reg.length - 1], pc = last.c, o = first.o;
  if (!(pc > 0) || !(o > 0)) return null;
  return { prevDay: pd, prevClose: r(pc, 4), prevCloseMin: last.min, open: r(o, 4), gap: r(o - pc, 4), gapPct: r((o - pc) / pc * 100, 4), extBarsPrior: pdBars.length - reg.length, extBarsToday: today.filter(b => b.min < OPEN || b.min >= CLOSE).length };
}

function gapAll(barsBySym, syms, day) {
  const out = {};
  (syms || []).forEach(s => { const g = gapFor(barsBySym && barsBySym[s], day); if (g) out[s] = g; });
  return out;
}

module.exports = { gapFor, gapAll, OPEN, CLOSE };
