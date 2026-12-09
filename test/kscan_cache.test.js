/* Egress guard (James 2026-12-09, Supabase 15 GB of 5 GB): kscan('rec:', n) must be cached in memory and take today's row from P.rec, not re-read 200 rows on every deck call. Source-text check, server.js is CRLF. */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const body = (src.match(/async function kscan\([\s\S]*?\r?\nfunction withLive[\s\S]*?\r?\n\}/) || [''])[0];
assert.ok(body, 'kscan and withLive found');
assert.ok(/prefix === 'rec:' && c && now - c\.at < 900000/.test(body), 'rec: scan served from a 15 minute cache');
assert.ok(/out\.push\(\{ key, value: rec \}\)/.test(body), "today's row comes from P.rec");
console.log('kscan cache: all passed');
