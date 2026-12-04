// Sanity check of a raw bar file: 390 rows, OHLC consistent. Usage: node check_raw.js raw_DATE.txt
const L = require('fs').readFileSync(process.argv[2], 'utf8').trim().split('\n').map(s => s.split(' ').map(Number));
let bad = 0;
L.forEach((r, i) => { const [o, h, l, c] = r; if (r.length !== 4 || r.some(isNaN) || h < Math.max(o, c) || l > Math.min(o, c) || h < l) { bad++; console.log('BAD', i, r); } });
console.log(process.argv[2], 'rows', L.length, 'bad', bad, 'first', L[0].join(' '), 'last', L[L.length - 1].join(' '), 'hi', Math.max(...L.map(r => r[1])), 'lo', Math.min(...L.map(r => r[2])));
