// Daily simple moving averages that include the CURRENT price, as the host's chart does.
// maAt(day, price): SMA_N = (last N-1 daily closes strictly before `day` + price) / N. Never reads `day` or later closes.
'use strict';
const fs = require('fs'), path = require('path');
const rows = fs.readFileSync(path.join(__dirname, 'daily_closes_spy_2026.txt'), 'utf8').split('\n').filter(l => /^\d{4}-/.test(l)).map(l => l.split(' '));
const days = rows.map(r => r[0]), closes = rows.map(r => +r[1]);
const PERIODS = [5, 20, 200]; // fixed set, 2026-12-01 (advisor-reviewed); nothing else is scored in the main run
function maAt(day, price) {
  const k = days.filter(d => d < day).length; // number of closes strictly before `day`
  const out = {};
  for (const n of PERIODS) { if (k < n - 1) { out[n] = null; continue; } let s = price; for (let i = k - (n - 1); i < k; i++) s += closes[i]; out[n] = s / n; }
  return out;
}
module.exports = { maAt, PERIODS, days, closes };
if (require.main === module) {
  const D = require('fs').readFileSync(path.join(__dirname, 'raw_2026-12-01.txt'), 'utf8').trim().split('\n').map(s => s.split(' ').map(Number));
  const m = maAt('2026-12-01', D[94][3]); // 11:04 ET close
  console.log('closes', closes.length, 'first', days[0], 'last', days[days.length - 1]);
  console.log('12-01 11:04 price', D[94][3], 'MA5/20/200', PERIODS.map(n => m[n].toFixed(2)).join(' / '), ' earlier study: 726.98 / 736.53 / 733.87');
  console.log('prior closes available before 11-20:', days.filter(d => d < '2026-11-20').length, '(need 199 for the 200-day)');
}
