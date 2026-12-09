/* MANUAL-TRADE ALERTS (James 2026-12-02: "are there any bells and whistles you can suggest that may alert me when i may be doing something stupid" ... "1,2, and 3 can be implimented"). DISPLAY ONLY: warnings shown on the manual (on-demand) page. Never blocks, sizes, sells or changes an order; reads the manual book (mank) only. Three alerts, from the manual-trade review of 2026-12-02 (docs/EXPERIMENT_LOG.md; 93 trades, 6 days, small sample, historical, not a forecast):
   late: a manual trade was opened at or after 14:00 ET today (record 11-24 to 12-02: 17 trades from 14:00, 5 wins, -$639).
   giveback: an open manual position that was up $30 or more at its peak is now at or below break-even (13 of the 28 guard stops had been up $30+ first, -$784).
   size: 2 or more contracts opened after 10:30 ET (2-contract trades averaged +$6 vs +$32 for 1; mixed with a choppier week).
   goal (James 2026-12-02, "this better be a A+ setup trade"): today's realized manual P&L is at or above $400 (his daily goal); stronger wording once a trade is opened after the goal was reached.
   longhold (James 2026-12-09, "flashing warning to close the 4 hour trade out ... let's say over two hours"): an open manual position that has been open 2 hours or more today (record 11-09 to 12-09: 9 manual trades held over 2 hours, -$1,315, worst -$763 on 12-09). Positions held overnight on purpose are skipped. Never closes anything; the guards are untouched.
   Every firing is logged once in mk.alertLog (capped) so a later read-only study can check whether flagged trades did worse than unflagged ones. */
'use strict';
const HOLD_MIN = 120, LATE_MIN = 840, SIZE_MIN = 630, CLOSE_MIN = 960, GIVEBACK_USD = 30, GOAL_USD = 400, LOG_CAP = 200;
const usd = v => (v < 0 ? '-$' : '$') + Math.abs(Math.round(v));
const tag = p => p.sym + ' ' + p.strike + (p.type === 'put' ? 'P' : 'C');
// Returns [{ id, key, sym, text }] for the manual book mk at ET minute nowMin. et(ms) -> { min }. Pure: never writes to mk.
function scan(mk, nowMin, et) {
  const out = []; if (!mk) return out;
  const entryMin = t => { const ms = typeof t === 'number' ? t : Date.parse(t); return Number.isFinite(ms) ? et(ms).min : null; };
  if (nowMin >= LATE_MIN && nowMin < CLOSE_MIN) {
    const tr = (mk.trades || []).filter(t => { const m = entryMin(t.entryT); return m !== null && m >= LATE_MIN; }), op = (mk.open || []).filter(p => { const m = entryMin(p.t0); return m !== null && m >= LATE_MIN; });
    if (tr.length + op.length) {
      const w = tr.filter(t => t.pnl > 0).length, pnl = tr.reduce((s, t) => s + (t.pnl || 0), 0);
      out.push({ id: 'late', key: 'late', sym: null, text: 'Late-day check: ' + (tr.length + op.length) + ' trade' + (tr.length + op.length === 1 ? '' : 's') + ' opened since 2 pm today (' + tr.length + ' closed, ' + w + ' won, ' + usd(pnl) + '). Your record 11-24 to 12-02: 17 trades from 2 pm, 5 wins, -$639 (small sample).' });
    }
  }
  if (nowMin >= 570 && nowMin < CLOSE_MIN) { // goal: James 2026-12-02 "if i'm up $400 already in a day, give me an alert if i try to trade again. This better be a A+ setup trade". Realized P&L of today's closed manual trades.
    const tr = (mk.trades || []).slice().sort((a, b) => Date.parse(a.exitT) - Date.parse(b.exitT)), pnl = tr.reduce((s, t) => s + (t.pnl || 0), 0);
    if (pnl >= GOAL_USD) {
      let cum = 0, goalT = null; for (const x of tr) { cum += x.pnl || 0; if (cum >= GOAL_USD) { goalT = Date.parse(x.exitT); break; } }
      const after = (mk.open || []).filter(p => goalT !== null && p.t0 > goalT).length + tr.filter(x => goalT !== null && Date.parse(x.entryT) > goalT).length;
      out.push({ id: 'goal', key: after ? 'goal|after|' + after : 'goal', sym: null, text: after ? 'Goal check: you are up ' + usd(pnl) + ' today (goal $' + GOAL_USD + ') and have opened ' + after + ' trade' + (after === 1 ? '' : 's') + ' since reaching it. This better be an A+ setup.' : 'Goal check: you are up ' + usd(pnl) + ' today, past your $' + GOAL_USD + ' goal. If you trade again, this better be an A+ setup.' });
    }
  }
  (mk.open || []).forEach(p => {
    const bid = p.live && p.live.bid >= 0 ? p.live.bid : null, q = p.qty || 1;
    if (bid !== null && !p.trailAt && p.peak > 0 && p.entryAsk > 0) {
      const up = (p.peak - p.entryAsk) * 100 * q, now = (bid - p.entryAsk) * 100 * q;
      if (up >= GIVEBACK_USD && now <= 0) out.push({ id: 'giveback', key: 'giveback|' + p.t0, sym: p.sym, text: 'Give-back: ' + tag(p) + ' was up ' + usd(up) + ', now ' + usd(now) + '. 13 of your 28 guard stops had been up $30 or more first.' });
    }
    { const m0 = entryMin(p.t0), held = m0 === null ? 0 : nowMin - m0; // minutes open today (ET clock); a negative value means it was opened on an earlier day
      if (!p.hold && !p.carriedTo && held >= HOLD_MIN && nowMin < CLOSE_MIN) out.push({ id: 'longhold', key: 'longhold|' + p.t0, sym: p.sym, text: 'Long hold: ' + tag(p) + ' has been open ' + Math.floor(held / 60) + 'h ' + String(held % 60).padStart(2, '0') + 'm' + (bid !== null ? ' and is ' + usd((bid - p.entryAsk) * 100 * q) : '') + '. Over 2 hours your manual trades are 9 for -$1,315 (11-09 to 12-09, worst -$763). Close it or decide why not.' }); }
    const m = entryMin(p.t0);
    if (q >= 2 && m !== null && m >= SIZE_MIN) out.push({ id: 'size', key: 'size|' + p.t0, sym: p.sym, text: 'Size check: ' + q + ' contracts on ' + tag(p) + ' opened after 10:30. Your 2-contract trades averaged +$6 vs +$32 for 1 (11-24 to 12-02; small sample, mixed with a choppier week).' });
  });
  return out;
}
const alerts = (mk, nowMin, et) => scan(mk, nowMin, et).map(a => ({ id: a.id, text: a.text }));
// Logs each new alert once per key (for the later usefulness check). Writes only mk.alertLog. Returns how many were added.
function log(mk, nowMin, et, nowMs) {
  if (!mk) return 0; const L = mk.alertLog = mk.alertLog || []; let n = 0;
  scan(mk, nowMin, et).forEach(a => { if (L.some(x => x.key === a.key)) return; const p = a.sym ? (mk.open || []).find(o => a.key.endsWith('|' + o.t0)) : null; L.push({ t: nowMs, key: a.key, id: a.id, sym: a.sym, qty: p ? p.qty : null, t0: p ? p.t0 : null }); n++; });
  while (L.length > LOG_CAP) L.shift();
  return n;
}
module.exports = { scan, alerts, log, LATE_MIN, SIZE_MIN, GIVEBACK_USD, HOLD_MIN };
