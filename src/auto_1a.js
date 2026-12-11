/* AUTO v1a rules. James 2026-12-10, after bt68: "remove all the exit strategies i made up for auto v1a and let's add this exit for auto v1a. we will keep auto v1 as is
   and compare the two", then "for v1a drop my 50 take and -10 cut. keep v1s exits and add the two bar exit" and "Remove it" (the +$150 daily shut-off of 2026-12-08).
   So AUTO v1a = AUTO v1's entries and exits, plus bt68's D1 exit: once the option bid is up 20% or more on the price paid, sell when the stock has closed
   two finished 1-minute bars in a row against the trade (calls: two lower closes; puts: two higher closes). Same definition as studies/study_orb_exit_grid.js fades()[0].
   bt68 (2026-12-10): on 4,625 backtest trades this exit lost $0.75 per trade less than v1's exits (-$3.29 vs -$4.04), still a loss; NOT SUPPORTED by the five criteria.
   Live difference stated: the backtest checked the +20% on the same bar's option close; live checks the current bid whenever the exit runs. */
'use strict';
const K = Object.freeze({ UP: 0.2 });
/* bars = the server's finished 1-minute bars for the ticker ({ t, c, day }); only the latest session's bars count */
function exit(p, bars, now) {
  if (!p || !p.live || !(p.entryAsk > 0) || !(p.live.bid >= p.entryAsk * (1 + K.UP) - 1e-9) || !Array.isArray(bars) || bars.length < 3) return null;
  const dir = p.dir === -1 || p.type === 'put' ? -1 : 1, done = bars.filter(b => b.t + 60000 <= now), last = done[done.length - 1]; if (!last) return null;
  const day = done.filter(b => b.day === last.day); if (day.length < 3) return null;
  const [a, b, c] = day.slice(-3).map(x => x.c);
  return dir * (c - b) < 0 && dir * (b - a) < 0 ? 'two bars against' : null;
}
module.exports = { K, exit };
