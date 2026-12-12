'use strict';
/* Scalp City server: always-on PAPER trading. It never places, cancels or changes an order at a real broker:
   the only Robinhood tools it is allowed to call are read-only (see READ_ONLY below). The one exception (James
   approved 2026-11-12) is the sweep real-order pilot below: it submits real orders, but only to Alpaca's own
   PAPER trading account (paper-api.alpaca.markets, hardcoded, see ALPACA_PAPER_TRADING_BASE) to validate whether
   our simulated fills are realistic before anything goes live. No money, real or otherwise, is actually at risk;
   SWEEP_REAL_ORDERS=0 turns it off and sweep reverts to the same simulated fills as every other book. */
const http = require('http');
const crypto = require('crypto');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { UnauthorizedError } = require('@modelcontextprotocol/sdk/client/auth.js');
const Engine = require('./src/engine.js');
const Orb15 = require('./src/orb15.js');
const Orb15B = require('./src/orb15b.js');
const OCS = require('./src/orb_cs.js');
const GPF = require('./src/gamma_fly.js'); // Gamma pin fly book (James 2026-12-11), rules and our choices in the file header // ORB credit spread book (James 2026-12-11), rules in src/orb_cs.js
const GFade = require('./src/gamma_fade.js');
const AiOverlay = require('./src/ai_overlay.js');
const OrderFlow = require('./src/orderflow.js');
const AutoLive = require('./src/auto_live.js');
const GammaSwitch = require('./src/gamma_switch.js'); // James 2026-12-08, docs/gamma-switch-proposal.md
const Am9 = require('./src/am9.js'); // 9AM book (James 2026-12-09), docs/9am-spec-DRAFT.md, study docs/am9-study-spec.md
const Cry = require('./src/cry.js'); // Crypto 4-hour book (James 2026-12-12), docs/crypto-spec.md
const Crd = require('./src/crd.js'); // Crypto 1-hour dip book (James 2026-12-12: "build the dip buying ... show me the $ after fees"), docs/crypto-spec.md
const Exh = require('./src/exh.js'); // Exhaustion book (James 2026-12-11), docs/exhaustion-spec.md
const BookAuto = require('./src/book_auto.js'); // AUTO v2 and v3 (James 2026-12-08), docs/auto-v2-v3-spec.md
const MA = require('./src/man_alerts.js'); // James 2026-12-02: "1,2, and 3 can be implimented": display-only warnings on the manual page (late entry, give-back, size); never touches an order; docs/EXPERIMENT_LOG.md 2026-12-02
const manAlertsSafe = mk => { try { return MA.alerts(mk, nowET().min, Engine.et); } catch (e) { return []; } };
const OG = require('./src/open_gap.js'); // open-gap LOG (James 2026-12-05 "yes, do 1 and 2", Nasdaq 23-hour session): prior regular close -> 09:30 open per symbol, logging only
const ML = require('./src/manlimit.js'); // James's manual book: simulated limit orders (James 2026-12-10 "yes, build it"); pure rules, see docs/manual-limit-orders-spec.md
const HO = require('./src/hold_overnight.js'); // James's manual book: hold a trade overnight (James 2026-12-01 "yes build and push"); pure rules, see docs/overnight-hold-spec.md
const OL = require('./src/openlog.js');
const OFL = process.env.ORB_FASTLOG !== '0' ? require('./src/orb_fastlog.js') : null; // ORB15 fast price log, logging only (James 2026-12-05); ORB_FASTLOG=0 turns it off

const PORT = +process.env.PORT || 3000;
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const ADMIN_KEY = process.env.ADMIN_KEY || '';
const RH_URL = process.env.RH_MCP_URL || 'https://agent.robinhood.com/mcp/trading';
const TICK_MS = +process.env.TICK_MS || 20000;
const READ_ONLY = new Set(['get_accounts', 'get_equity_quotes', 'get_equity_historicals', 'get_option_chains',
  'get_option_instruments', 'get_option_quotes', 'get_option_positions', 'get_option_orders', 'get_portfolio']);

/* ---------- storage: Postgres key/value (tokens + journal survive restarts) ---------- */
let pool = null; const mem = new Map();
async function initStore() {
  if (!process.env.DATABASE_URL) { console.log('No DATABASE_URL: using memory only (login and journal are lost on restart)'); return; }
  const { Pool } = require('pg');
  pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.PGSSL === 'off' ? false : { rejectUnauthorized: false }, max: 3 });
  try { await pool.query('create table if not exists scalp.kv (key text primary key, value jsonb not null, updated timestamptz not null default now())'); } catch (e) { /* table is created ahead of time by the owner */ }
  await pool.query('select 1 from scalp.kv limit 1');
}
async function kget(k) {
  if (!pool) return mem.has(k) ? JSON.parse(mem.get(k)) : null;
  const r = await pool.query('select value from scalp.kv where key=$1', [k]); return r.rows.length ? r.rows[0].value : null;
}
async function kset(k, v) {
  if (!pool) { mem.set(k, JSON.stringify(v)); return; }
  await pool.query('insert into scalp.kv(key,value,updated) values($1,$2,now()) on conflict(key) do update set value=excluded.value, updated=now()', [k, JSON.stringify(v)]);
}
OL.init(kget, kset); if (OFL) OFL.init(kget, kset);
async function kscan(prefix, limit) {
  if (!pool) return [...mem.keys()].filter(k => k.startsWith(prefix)).sort().reverse().slice(0, limit).map(k => ({ key: k, value: JSON.parse(mem.get(k)) }));
  /* EGRESS FIX (James 2026-12-09, Supabase showed 15 GB of 5 GB): every deck/city/history call used to re-read up to 200 whole day rows (about 250 kB) from the database, 49,000 times. Past days never change, so the rec: scan is kept in memory for 15 min, and today's row is swapped for the live in-memory one (same data, no database read). Other prefixes keep the plain read. */
  const c = SCAN[prefix + '|' + limit], now = Date.now();
  if (prefix === 'rec:' && c && now - c.at < 900000) return withLive(c.rows);
  const r = await pool.query('select key, value from scalp.kv where key like $1 order by key desc limit $2', [prefix + '%', limit]);
  if (prefix === 'rec:') { SCAN[prefix + '|' + limit] = { at: now, rows: r.rows }; return withLive(r.rows); }
  return r.rows;
}
const SCAN = {}; // cache for kscan('rec:', n)
function withLive(rows) { // today's row comes from memory (the server saves P.rec to the database anyway)
  let rec = null; try { rec = P.rec; } catch (e) { /* P not built yet at boot */ } if (!rec || !rec.day) return rows;
  const key = 'rec:' + rec.day, out = rows.filter(x => x.key !== key); out.push({ key, value: rec }); out.sort((a, b) => a.key < b.key ? 1 : -1); return out;
}
async function kdel(k) { if (!pool) mem.delete(k); else await pool.query('delete from scalp.kv where key=$1', [k]); }

/* ---------- Robinhood MCP connection with OAuth (one-time login, then refresh tokens) ---------- */
const S = { client: null, transport: null, connected: false, needsLogin: false, authUrl: '', err: '', lastOk: 0, connecting: false };
const provider = {
  get redirectUrl() { return PUBLIC_URL + '/oauth/callback'; },
  get clientMetadata() {
    return { client_name: 'Scalp City paper bot', redirect_uris: [PUBLIC_URL + '/oauth/callback'], grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'], token_endpoint_auth_method: 'none' };
  },
  async clientInformation() { return (await kget('oauth_client')) || undefined; },
  async saveClientInformation(i) { await kset('oauth_client', i); },
  async tokens() { return (await kget('oauth_tokens')) || undefined; },
  async saveTokens(t) {
    const old = (await kget('oauth_tokens')) || {};
    await kset('oauth_tokens', Object.assign({}, old, t, { saved_at: Date.now() }));
  },
  async redirectToAuthorization(url) { S.authUrl = url.toString(); S.needsLogin = true; console.log('AUTHURL', S.authUrl); },
  async saveCodeVerifier(v) { await kset('oauth_verifier', { v }); },
  async codeVerifier() { const r = await kget('oauth_verifier'); if (!r) throw new Error('no code verifier'); return r.v; },
  async invalidateCredentials(scope) {
    if (scope === 'all' || scope === 'tokens') await kdel('oauth_tokens');
    if (scope === 'all' || scope === 'client') await kdel('oauth_client');
    if (scope === 'all' || scope === 'verifier') await kdel('oauth_verifier');
  },
};
async function connect() {
  if (USE_ALPACA) { S.connected = true; S.needsLogin = false; S.err = ''; S.lastOk = Date.now(); return; }
  if (S.connecting) return; S.connecting = true;
  try {
    try { if (S.client) await S.client.close(); } catch (e) { }
    S.transport = new StreamableHTTPClientTransport(new URL(RH_URL), { authProvider: provider });
    S.client = new Client({ name: 'scalp-city-server', version: '1.0.0' }, { capabilities: {} });
    await S.client.connect(S.transport);
    S.connected = true; S.needsLogin = false; S.err = ''; S.lastOk = Date.now(); S.authUrl = '';
    console.log('Connected to Robinhood MCP');
  } catch (e) {
    S.connected = false;
    if (e instanceof UnauthorizedError || /unauthor/i.test(String(e && e.message))) { S.needsLogin = true; S.err = 'Needs login'; console.log('Robinhood login needed'); }
    else { S.err = 'connect: ' + String(e && e.message || e).slice(0, 200); console.log(S.err); }
  } finally { S.connecting = false; }
}

/* ---------- market-data feed: Alpaca (free keys) in place of the Robinhood read tools ---------- */
const AK = process.env.ALPACA_KEY_ID, AS = process.env.ALPACA_SECRET, USE_ALPACA = !!(AK && AS);
/* Time limits on every Alpaca request (James 2026-11-28). tick() waits on these calls and will not start again until they return, so a hung request must not hold the exit checks. The limit covers the response AND the body download. The helper never sends anything twice. */
const ALPACA_READ_MS = 15000, ALPACA_TRADE_MS = 15000;
/* ALPACA REQUEST COUNTER (James 2026-12-05, "let's do what you recommend"): counts only, never changes a request. Every call through alpacaFetch is noted (time, host, status) for 10 minutes; the heartbeat reports the last 60 s, the busiest minute of the last 10, and 429s. It does NOT see requests made by other modules with their own fetch (the SPY scalper, the overnight recorder, python tools), so real use is at least this. */
const RQ = { rows: [] };
function rqNote(url, status) { try { const now = Date.now(); RQ.rows.push([now, /paper-api/.test(String(url)) ? 'trade' : 'data', status]); const cut = now - 600000; while (RQ.rows.length && RQ.rows[0][0] < cut) RQ.rows.shift(); } catch (e) {} }
function rqStats(now) { now = now || Date.now(); const cut = now - 600000, rows = RQ.rows.filter(r => r[0] >= cut), per = {}; rows.forEach(r => { const m = Math.floor(r[0] / 60000); per[m] = (per[m] || 0) + 1; }); return { last60s: rows.filter(r => r[0] >= now - 60000).length, peakMin10: Math.max.apply(null, [0].concat(Object.keys(per).map(k => per[k]))), n429: rows.filter(r => r[2] === 429).length, nTimeout: rows.filter(r => r[2] === 'timeout').length, data: rows.filter(r => r[1] === 'data').length, trade: rows.filter(r => r[1] === 'trade').length }; }
async function alpacaFetch(url, opts, ms) {
  try { const r = await fetch(url, Object.assign({}, opts, { signal: AbortSignal.timeout(ms) })); rqNote(url, r.status); return { ok: r.ok, status: r.status, text: await r.text() }; }
  catch (e) { if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) { rqNote(url, 'timeout'); throw Object.assign(new Error('alpaca timed out after ' + ms / 1000 + ' s: ' + new URL(url).pathname), { code: 'timeout' }); } throw e; }
}
async function ap(path, qs) {
  const u = new URL('https://data.alpaca.markets' + path); Object.keys(qs || {}).forEach(k => { if (qs[k] !== undefined && qs[k] !== '') u.searchParams.set(k, qs[k]); });
  const r = await alpacaFetch(u, { headers: { 'APCA-API-KEY-ID': AK, 'APCA-API-SECRET-KEY': AS, accept: 'application/json' } }, ALPACA_READ_MS);
  if (!r.ok) throw Object.assign(new Error('alpaca ' + r.status + ' ' + r.text.slice(0, 160)), { code: 'tool_error' });
  return JSON.parse(r.text);
}
function occ(sym) { const m = /^(.*?)(\d{6})([CP])(\d{8})$/.exec(sym); return m ? { root: m[1], exp: '20' + m[2].slice(0, 2) + '-' + m[2].slice(2, 4) + '-' + m[2].slice(4, 6), type: m[3] === 'C' ? 'call' : 'put', strike: +m[4] / 1000 } : null; }
/* ---------- Alpaca PAPER trading orders (sweep pilot, James approved 2026-11-12): real orders against Alpaca's own paper
   account, to test whether our simulated fills (ask-at-signal, bid-at-exit) are realistic before going live. SAFETY: the
   base URL below is hardcoded to the paper endpoint and never read from env or any variable, so even a live-account key
   pasted here fails auth instead of risking a real order; this is the only place that ever talks to Alpaca's trading API
   (as opposed to the data feed in ap() above). SWEEP_REAL_ORDERS=0 turns this off and sweep reverts to simulated fills. */
const ALPACA_PAPER_TRADING_BASE = 'https://paper-api.alpaca.markets';
const SWEEP_REAL_ORDERS = process.env.SWEEP_REAL_ORDERS !== '0';
/* GET-only reader for Alpaca's PAPER trading base (market calendar and option contracts, for the deck's price levels). It sends no body and no method but GET, so it can never place or change an order. */
async function apTradeGet(path, qs) {
  const u = new URL(ALPACA_PAPER_TRADING_BASE + path); Object.keys(qs || {}).forEach(k => { if (qs[k] !== undefined && qs[k] !== '') u.searchParams.set(k, qs[k]); });
  const r = await alpacaFetch(u, { method: 'GET', headers: { 'APCA-API-KEY-ID': AK, 'APCA-API-SECRET-KEY': AS, accept: 'application/json' } }, ALPACA_READ_MS);
  if (!r.ok) throw Object.assign(new Error('alpaca get ' + r.status + ' ' + r.text.slice(0, 120)), { code: 'tool_error' });
  return JSON.parse(r.text);
}
async function apTrade(method, path, body) {
  let r;
  try { r = await alpacaFetch(ALPACA_PAPER_TRADING_BASE + path, { method, headers: Object.assign({ 'APCA-API-KEY-ID': AK, 'APCA-API-SECRET-KEY': AS, accept: 'application/json' }, body ? { 'content-type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined }, ALPACA_TRADE_MS); }
  catch (e) { if (e.code === 'timeout' && method === 'POST' && path === '/v2/orders' && body && body.client_order_id) return apOrderAfterTimeout(body.client_order_id, e); throw e; }
  const txt = r.text; let j; try { j = txt ? JSON.parse(txt) : {}; } catch (e) { j = { raw: txt }; }
  if (!r.ok) throw Object.assign(new Error('alpaca trade ' + r.status + ' ' + JSON.stringify(j).slice(0, 200)), { code: 'tool_error', status: r.status });
  return j;
}
/* An order that timed out may still have reached Alpaca. Look it up once by our own client id: found = hand it back as if the send had answered (the callers then follow its fill as usual). Not found, or the lookup fails = report the timeout. The order is never sent again from here. */
async function apOrderAfterTimeout(cid, err) {
  let o = null, why = 'not found';
  try { o = await apTrade('GET', '/v2/orders:by_client_order_id?client_order_id=' + encodeURIComponent(cid)); } catch (e) { why = e.status === 404 ? 'not found' : 'lookup failed'; }
  if (o && o.id) { slog('alpaca_order_adopted', { cid, status: o.status }); return o; }
  slog('alpaca_order_unknown', { cid, lookup: why });
  throw err;
}
async function alpacaBuy1(sym, qty, cid) { return apTrade('POST', '/v2/orders', { symbol: sym, qty: String(qty), side: 'buy', type: 'market', time_in_force: 'day', client_order_id: cid }); }
async function alpacaBuyLimit(sym, qty, cid, limitPx) { return apTrade('POST', '/v2/orders', { symbol: sym, qty: String(qty), side: 'buy', type: 'limit', limit_price: (Math.round(limitPx * 100) / 100).toFixed(2), time_in_force: 'day', client_order_id: cid }); } // SWEEPX_LIMIT: entry only; exits stay market orders
async function alpacaSell1(sym, qty, cid) { return apTrade('POST', '/v2/orders', { symbol: sym, qty: String(qty), side: 'sell', type: 'market', time_in_force: 'day', client_order_id: cid }); }
async function alpacaOrderStatus(id) { return apTrade('GET', '/v2/orders/' + id); }
/* ---------- Wheel strategy (James's second, separate Alpaca paper account, added Nov 13): its own key pair,
   never shared with AK/AS above or any other book, so this strategy's account is fully isolated from the rest
   of Scalp City. Same safety rule as apTrade: hardcoded to the paper endpoint, never reads a base URL from env.
   Boot-time check only for now, read-only (GET /v2/account) -- confirms the account is reachable and records its
   real balance/margin figures before any trading logic is wired, since the real overnight buying power (vs. the
   4x day-trading figure) was still an open question when these keys were added. WHEEL_ON=1 required to trade;
   not set yet -- this block only ever reads the account until James approves the actual entry/exit rules. */
const WAK = process.env.WHEEL_ALPACA_KEY_ID, WAS = process.env.WHEEL_ALPACA_SECRET;
async function wheelTrade(method, path, body) {
  const r = await alpacaFetch(ALPACA_PAPER_TRADING_BASE + path, { method, headers: Object.assign({ 'APCA-API-KEY-ID': WAK, 'APCA-API-SECRET-KEY': WAS, accept: 'application/json' }, body ? { 'content-type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined }, ALPACA_TRADE_MS);
  const txt = r.text; let j; try { j = txt ? JSON.parse(txt) : {}; } catch (e) { j = { raw: txt }; }
  if (!r.ok) throw Object.assign(new Error('wheel alpaca ' + r.status + ' ' + JSON.stringify(j).slice(0, 200)), { code: 'tool_error', status: r.status });
  return j;
}
if (WAK && WAS) {
  setTimeout(async () => {
    try {
      const acc = await wheelTrade('GET', '/v2/account');
      await kset('wheel_account_check', {
        checked: new Date().toISOString(), status: acc.status, account_number: acc.account_number,
        equity: acc.equity, cash: acc.cash, buying_power: acc.buying_power, regt_buying_power: acc.regt_buying_power,
        non_marginable_buying_power: acc.non_marginable_buying_power, options_buying_power: acc.options_buying_power,
        multiplier: acc.multiplier, options_trading_level: acc.options_trading_level, pattern_day_trader: acc.pattern_day_trader,
      });
    } catch (e) { try { await kset('wheel_account_check', { error: String(e && e.message || e), checked: new Date().toISOString() }); } catch (e2) {} }
  }, 60000);
}
/* Second wheel-strategy paper account ("Wheel2", $4,000, added Nov 13) -- James asked to connect it for the wheel strategy too.
   Its own key pair, isolated from WAK/WAS above and everything else, same hardcoded-paper-endpoint safety rule as wheelTrade().
   Read-only boot check only, same as the first wheel account -- WHEEL2_ON isn't read anywhere yet, so nothing trades here until
   entry/exit logic is written and James approves it. Not yet decided whether this replaces or sits alongside the first wheel
   account (James flagged for this): $4,000 doesn't cover 100 shares of AMZN/TSLA/PLTR, so the underlying/sizing for THIS
   account specifically is still an open question raised back to him. */
const W2AK = process.env.WHEEL2_ALPACA_KEY_ID, W2AS = process.env.WHEEL2_ALPACA_SECRET;
async function wheel2Trade(method, path, body) {
  const r = await alpacaFetch(ALPACA_PAPER_TRADING_BASE + path, { method, headers: Object.assign({ 'APCA-API-KEY-ID': W2AK, 'APCA-API-SECRET-KEY': W2AS, accept: 'application/json' }, body ? { 'content-type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined }, ALPACA_TRADE_MS);
  const txt = r.text; let j; try { j = txt ? JSON.parse(txt) : {}; } catch (e) { j = { raw: txt }; }
  if (!r.ok) throw Object.assign(new Error('wheel2 alpaca ' + r.status + ' ' + JSON.stringify(j).slice(0, 200)), { code: 'tool_error', status: r.status });
  return j;
}
if (W2AK && W2AS) {
  setTimeout(async () => {
    try {
      const acc = await wheel2Trade('GET', '/v2/account');
      await kset('wheel2_account_check', {
        checked: new Date().toISOString(), status: acc.status, account_number: acc.account_number,
        equity: acc.equity, cash: acc.cash, buying_power: acc.buying_power, regt_buying_power: acc.regt_buying_power,
        non_marginable_buying_power: acc.non_marginable_buying_power, options_buying_power: acc.options_buying_power,
        multiplier: acc.multiplier, options_trading_level: acc.options_trading_level, pattern_day_trader: acc.pattern_day_trader,
      });
    } catch (e) { try { await kset('wheel2_account_check', { error: String(e && e.message || e), checked: new Date().toISOString() }); } catch (e2) {} }
  }, 75000);
}
/* Wheel2 book: QQQ monthly put credit spread (James approved 2026-11-13 after study_wheel_csp_spread.js /
   bt21). bt20 showed naked cash-secured QQQ puts working well (+362/mo implied at 5% OTM) but a true
   cash-secured put needs strike*100 in cash (~65k/contract at QQQ's price), which doesn't fit this
   $40,000 account -- not even one contract. A put credit spread (sell the short put, buy a further-OTM
   put for protection) cuts margin to roughly the spread width*100 instead. bt21 found 2% OTM / 1%-of-
   price width keeps nearly all the practical edge (+$175/mo implied, PF 2.77, 92% win, n=12; real
   strikes in that backtest ran 6-7 points wide, so margin here should run about $600-700/contract --
   confirmed against the Alpaca mleg docs, 2026-11-13).
   Entry: once no position is open, pick the expiry 28-49 days out closest to 37 (3rd Friday, same
   pickExpiry logic as the backtest), sell the real listed put nearest 2% OTM, buy the real listed put
   nearest (that strike - 1% of the day's price) further OTM.
   Exit: close at 50% of the credit received, or at 21 days to expiration if that comes first -- NEVER
   held to expiration (same rule bt19-21 tested), so assignment/exercise mechanics never come into play.
   Runs once per CALENDAR DAY, not every tick -- this is a monthly-cadence strategy. Market data (chain/
   quotes) comes from the shared market-data feed (ap/optSnaps), same as every other book in this
   codebase; only order placement uses the isolated Wheel2 account (wheel2Trade). Orders use Alpaca's
   multi-leg ("mleg") market order type so both legs fill together or not at all.
   WHEEL2_CSP_ON=1 required to place real orders -- while off, the FULL decision logic (including
   tracking a simulated open position across days, so the exit side gets exercised too) still runs every
   day and is written to kv 'wheel2_csp_dryrun', so the signal can be inspected before trading is turned
   on. WHEEL2_CSP_SYM/OTM/WIDTH/QTY override the symbol/OTM%/width%/contracts-per-cycle defaults below. */
const WHEEL2_CSP_ON = process.env.WHEEL2_CSP_ON === '1';
const W2CSP = { sym: process.env.WHEEL2_CSP_SYM || 'QQQ', otm: +process.env.WHEEL2_CSP_OTM || 0.02, widthPct: +process.env.WHEEL2_CSP_WIDTH || 0.01, qty: +process.env.WHEEL2_CSP_QTY || 1 };
function w2ThirdFriday(y, m) { const first = new Date(Date.UTC(y, m - 1, 1)), dow = first.getUTCDay(), fri = 1 + ((5 - dow + 7) % 7); return new Date(Date.UTC(y, m - 1, fri + 14)); }
function w2PickExpiry(entryDateStr) {
  const e = new Date(entryDateStr + 'T00:00:00Z'), cands = [];
  for (let dm = 0; dm <= 2; dm++) { const d0 = new Date(e); d0.setUTCMonth(d0.getUTCMonth() + dm); const tf = w2ThirdFriday(d0.getUTCFullYear(), d0.getUTCMonth() + 1); const diff = Math.round((tf - e) / 864e5); if (diff >= 28 && diff <= 49) cands.push({ tf, diff }); }
  if (!cands.length) return null;
  cands.sort((a, b) => Math.abs(a.diff - 37) - Math.abs(b.diff - 37));
  return cands[0].tf.toISOString().slice(0, 10);
}
async function w2PutChain(sym, expiry) {
  const snaps = await optSnaps(sym, { expiration_date: expiry, type: 'put' });
  const rows = [];
  Object.keys(snaps).forEach(k => {
    const o = occ(k); if (!o || o.type !== 'put') return;
    const z = snaps[k], q = z.latestQuote || {}, bid = +q.bp, ask = +q.ap;
    if (!(bid >= 0) || !(ask >= 0) || !(ask > bid)) return;
    rows.push({ sym: k, strike: o.strike, bid, ask, mid: (bid + ask) / 2 });
  });
  return rows.sort((a, b) => a.strike - b.strike);
}
async function wheel2CspTick() {
  if (!W2AK || !W2AS) return; // not configured
  const today = nowET().day;
  let st = (await kget('wheel2_csp')) || { open: null, trades: [], pnl: 0, lastCheck: null };
  if (st.lastCheck === today) return; // once/day -- monthly cadence, no need to poll more often
  st.lastCheck = today;
  const dryRun = { checked: new Date().toISOString(), on: WHEEL2_CSP_ON };
  try {
    if (st.open) {
      const o = st.open;
      const snaps = await optSnaps(o.sym, { expiration_date: o.expiry, type: 'put' });
      const legOf = k => { const z = snaps[k], q = z && z.latestQuote; return (q && q.bp !== undefined) ? { bid: +q.bp, ask: +q.ap } : null; };
      const sLeg = legOf(o.shortSym), lLeg = legOf(o.longSym);
      if (!sLeg || !lLeg) dryRun.note = 'no live quote for open legs yet';
      else {
        const spreadVal = (sLeg.bid + sLeg.ask) / 2 - (lLeg.bid + lLeg.ask) / 2;
        const daysToExp = Math.round((Date.parse(o.expiry + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 864e5);
        let why = null;
        if (spreadVal <= o.credit * 0.5) why = 'profit50'; else if (daysToExp <= 21) why = 'dte21';
        dryRun.openPosition = Object.assign({}, o, { spreadVal: Math.round(spreadVal * 100) / 100, daysToExp, wouldClose: !!why, why });
        if (why) {
          if (WHEEL2_CSP_ON) {
            await wheel2Trade('POST', '/v2/orders', { order_class: 'mleg', qty: String(o.qty), type: 'market', time_in_force: 'day', legs: [
              { symbol: o.shortSym, ratio_qty: '1', side: 'buy', position_intent: 'buy_to_close' },
              { symbol: o.longSym, ratio_qty: '1', side: 'sell', position_intent: 'sell_to_close' }
            ] });
          }
          const pnl = Math.round((o.credit - spreadVal) * 100 * o.qty * 100) / 100;
          st.trades.push({ sym: o.sym, shortStrike: o.shortStrike, longStrike: o.longStrike, expiry: o.expiry, entryDate: o.entryDate, exitDate: today, credit: o.credit, exitValue: Math.round(spreadVal * 100) / 100, qty: o.qty, pnl, why, placed: WHEEL2_CSP_ON, shortSym: o.shortSym, longSym: o.longSym });
          st.pnl = Math.round((st.pnl + pnl) * 100) / 100;
          st.open = null;
        }
      }
    } else {
      const expiry = w2PickExpiry(today);
      if (!expiry) dryRun.note = 'no valid monthly expiry in range today';
      else {
        const d = await ap('/v2/stocks/' + W2CSP.sym + '/bars', { timeframe: '1Day', start: iso(Date.now() - 2 * 864e5), end: iso(Date.now() - 20 * 60000), feed: 'iex', limit: 5, adjustment: 'raw' });
        const bars = d.bars || [], price = bars.length ? bars[bars.length - 1].c : null;
        if (!price) dryRun.note = 'no recent price for ' + W2CSP.sym;
        else {
          const chain = await w2PutChain(W2CSP.sym, expiry);
          const shortTarget = price * (1 - W2CSP.otm), width = price * W2CSP.widthPct;
          const usable = chain.filter(r => r.bid >= 0.02);
          const short = usable.slice().sort((a, b) => Math.abs(a.strike - shortTarget) - Math.abs(b.strike - shortTarget))[0];
          if (!short) dryRun.note = 'no usable short strike near ' + shortTarget.toFixed(2);
          else {
            const longTarget = short.strike - width;
            const long = usable.filter(r => r.strike < short.strike).sort((a, b) => Math.abs(a.strike - longTarget) - Math.abs(b.strike - longTarget))[0];
            if (!long) dryRun.note = 'no usable long strike near ' + longTarget.toFixed(2);
            else {
              const credit = Math.round((short.mid - long.mid) * 100) / 100;
              dryRun.proposedEntry = { sym: W2CSP.sym, expiry, price, shortStrike: short.strike, shortSym: short.sym, longStrike: long.strike, longSym: long.sym, width: short.strike - long.strike, credit, qty: W2CSP.qty };
              if (credit > 0.05) {
                if (WHEEL2_CSP_ON) {
                  await wheel2Trade('POST', '/v2/orders', { order_class: 'mleg', qty: String(W2CSP.qty), type: 'market', time_in_force: 'day', legs: [
                    { symbol: short.sym, ratio_qty: '1', side: 'sell', position_intent: 'sell_to_open' },
                    { symbol: long.sym, ratio_qty: '1', side: 'buy', position_intent: 'buy_to_open' }
                  ] });
                }
                st.open = { sym: W2CSP.sym, expiry, entryDate: today, shortStrike: short.strike, shortSym: short.sym, longStrike: long.strike, longSym: long.sym, credit, qty: W2CSP.qty, placed: WHEEL2_CSP_ON };
                dryRun.entered = true;
              } else dryRun.note = 'credit too small (' + credit + '), skipping';
            }
          }
        }
      }
    }
  } catch (e) { dryRun.error = String(e && e.message || e).slice(0, 200); }
  try { await kset('wheel2_csp', st); await kset('wheel2_csp_dryrun', dryRun); } catch (e) {}
}
async function optSnaps(under, qs) {
  const out = {}; let tok = '';
  for (let i = 0; i < 8; i++) {
    const d = await ap('/v1beta1/options/snapshots/' + under, Object.assign({ feed: 'indicative', limit: 1000, page_token: tok }, qs));
    Object.assign(out, d.snapshots || {}); tok = d.next_page_token || ''; if (!tok) break;
  }
  return out;
}
function qOf(sym, z) { const q = z.latestQuote || {}, g = z.greeks || {}; return { instrument_id: sym, ask_price: q.ap, bid_price: q.bp, updated_at: q.t, implied_volatility: z.impliedVolatility, delta: g.delta }; }
async function alpacaTool(tool, a) {
  if (tool === 'get_equity_historicals') {
    const d = await ap('/v2/stocks/bars', { symbols: a.symbols[0], timeframe: '1Min', start: a.start_time, end: a.end_time, feed: 'iex', limit: 10000, adjustment: 'raw' });
    const bars = ((d.bars || {})[a.symbols[0]] || []).map(b => ({ begins_at: b.t, open_price: b.o, high_price: b.h, low_price: b.l, close_price: b.c, volume: b.v }));
    return { results: [{ bars }] };
  }
  if (tool === 'get_option_chains') {
    const t = Date.now(), snaps = await optSnaps(a.underlying_symbol, { expiration_date_gte: new Date(t).toISOString().slice(0, 10), expiration_date_lte: new Date(t + 9 * 864e5).toISOString().slice(0, 10), type: 'call' });
    const dates = {}; Object.keys(snaps).forEach(k => { const o = occ(k); if (o) dates[o.exp] = 1; });
    return { chains: [{ id: a.underlying_symbol, can_open_position: true, settle_on_open: false, expiration_dates: Object.keys(dates).sort() }] };
  }
  if (tool === 'get_option_instruments') {
    const snaps = await optSnaps(a.chain_id, { expiration_date: a.expiration_dates, type: a.type });
    return { instruments: Object.keys(snaps).map(k => { const o = occ(k); return o && { id: k, strike_price: o.strike, state: 'active', tradability: 'tradable' }; }).filter(Boolean), next: '' };
  }
  if (tool === 'get_option_quotes') {
    const ids = a.instrument_ids, o = occ(ids[0]); if (!o) return { results: [] };
    const d = await ap('/v1beta1/options/snapshots', { symbols: ids.join(','), feed: 'indicative' });
    return { results: ids.map(id => (d.snapshots || {})[id] ? { quote: qOf(id, d.snapshots[id]) } : {}) };
  }
  if (tool === 'get_accounts' || tool === 'get_equity_quotes') return {};
  throw new Error('unsupported: ' + tool);
}
async function rh(tool, args) {
  if (!READ_ONLY.has(tool)) throw new Error('blocked: ' + tool + ' is not allowed in paper mode');
  if (USE_ALPACA) { const r = await alpacaTool(tool, args || {}); S.lastOk = Date.now(); return r; }
  if (!S.connected) throw Object.assign(new Error('not connected'), { code: 'not_connected' });
  let res;
  try { res = await S.client.callTool({ name: tool, arguments: args || {} }); }
  catch (e) {
    if (e instanceof UnauthorizedError || /unauthor|401/i.test(String(e && e.message))) { S.connected = false; S.needsLogin = true; }
    throw e;
  }
  if (res.isError) { const t = (res.content || []).map(c => c.text || '').join(' ').slice(0, 300); throw Object.assign(new Error(t || 'tool error'), { code: 'tool_error' }); }
  const txt = (res.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
  let j; try { j = JSON.parse(txt); } catch (e) { throw new Error('unreadable reply from ' + tool); }
  S.lastOk = Date.now();
  return j.data !== undefined ? j.data : j;
}

/* ---------- strategy (same rules as the web page, paper only) ---------- */
const ACCOUNT = process.env.ACCOUNT_NUMBER || '463657817';
/* Triggers (2026-11-10 study: only the liquidity sweep leaned our way; EMA/VWAP/ORB were coin flips or worse).
   Default (James, 2026-11-10 11:00 CT): sweep + ema, IWM excluded everywhere (EXCLUDE_SYMS). TRIGGERS=all or a list like sweep,ema,vwap changes it. CHOP_MAX skips a signal when price crossed VWAP that many times in the last 30 bars (0 = off). */
const TRIGS = (process.env.TRIGGERS || 'sweep,ema').split(',').map(x => x.trim());
const TRIG_CFG = TRIGS.includes('all') ? {} : { vwap: TRIGS.includes('vwap'), ema: TRIGS.includes('ema'), orb: TRIGS.includes('orb') }; // sweep is always on
const EMA_FILTER = process.env.EMA_FILTER !== '0'; // skip EMA crosses that agree with both EMA slope and VWAP side (EMA_FILTER=0 turns off)
const SWEEP_RUN = process.env.SWEEP_RUN !== '0'; // sweep trades use the wick stop + 1R underlying trail instead of the dollar exits
const CHOP_MAX = +process.env.CHOP_MAX || 0; // off by default: the study found sweep signals in chop did no worse (n=36)
const CFG = { maxPrem: +process.env.MAX_PREM || 250, dte: process.env.DTE === '0' ? 0 : 1, target: +process.env.DAILY_TARGET || 100, loss: +process.env.DAILY_LOSS || 50,
  syms: (process.env.SYMBOLS || 'QQQ,SPY,IWM').split(',').filter(x => !(process.env.EXCLUDE_SYMS === undefined ? 'IWM' : process.env.EXCLUDE_SYMS).split(',').includes(x)), maxTrades: 6, maxLosers: 3, premStop: .35, tpUp: .40, trailArm: .20, trailGap: .15, timeBars: 15, maxSpread: .12, cooldownMs: 5 * 60000 };
/* Extended hours (paper): NVDA and AAPL may also be scanned and traded before the open and after the close.
   Windows are ET minutes since midnight (env EXT_PRE / EXT_POST as "start-end"); defaults 7:30-9:25 and 16:00-16:15.
   Entries stop a few minutes before each window ends and every extended-hours trade is flattened before it closes. */
const EXT_SYMS = (process.env.EXT_SYMBOLS === undefined ? 'NVDA,AAPL' : process.env.EXT_SYMBOLS).split(',').map(x => x.trim().toUpperCase()).filter(Boolean);
const win2 = (v, d) => { const m = /^(\d+)-(\d+)$/.exec(v || ''); return m ? [+m[1], +m[2]] : d; };
const EXT_WIN = { pre: win2(process.env.EXT_PRE, [450, 565]), post: win2(process.env.EXT_POST, [960, 975]) };
const EXT_MAXPREM = +process.env.EXT_MAXPREM || 600; // NVDA/AAPL contracts cost more than the ETF cap; paper only
function extSession(ms) {
  const wd = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short' }).format(new Date(ms)); if (['Sat', 'Sun'].includes(wd)) return null;
  const m = Engine.et(ms).min;
  for (const n of ['pre', 'post']) { const w = EXT_WIN[n]; if (m >= w[0] && m < w[1]) return { name: n, flat: w[1] - 2, cfg: { startMin: w[0] + (n === 'pre' ? 5 : 1), lastEntry: w[1] - 5, orb: false, maxGap: 240000 } }; }
  return null;
}
const symActive = (sym, ms) => CFG.syms.includes(sym) ? marketOpen(ms) : (EXT_SYMS.includes(sym) && !!extSession(ms));
/* Dollar exits (James, 2026-11-10): the main exits use dollars per 1-contract trade instead of % of the premium.
   Take profit +$25, hard stop -$20, trail arms at +$12 and exits if it gives back $8 from the peak. Entries are skipped when the
   bid/ask spread alone is wider than $10 (it would eat the $20 stop). DOLLAR_EXITS=0 goes back to the percent rules. */
const USD = process.env.DOLLAR_EXITS === '0' ? null : { stop: 20, tp: 25, trailArm: 12, trailGap: 5, trailFrac: 0.4, runGap: 12, maxSpread: 10 };
const QTY = USD ? (+process.env.QTY || 2) : 1; // paper: 2 contracts, sell 1 at +$25 and let the other ride (needs dollar exits)
CFG.usd = USD;
/* Correlation-aware exposure cap (James approved acting on this 2026-11-14, from reviewing Alpaca's "Elite-Bot" writeup).
   SPY and QQQ move together, so each book capping its OWN risk doesn't cap what actually matters when several books
   are open on these symbols at once: the COMBINED open risk across all of them. This sums estimated max-loss dollars,
   by symbol group, across sweep/ORB/X9/FP (long single-leg premium) + CSK (credit-spread width minus credit) + CDR
   (its own pre-computed risk), and a new entry that would push the group's combined open risk over CORR_CAP_USD is
   skipped (logged, not silently dropped). CORR_GROUPS lists symbols treated as one correlated bucket; CORR_CAP_USD=0
   disables the cap entirely. Default $500 is a reasoned placeholder sized against the planned live per-trade/weekly
   caps in RISK_POLICY.md, NOT yet James-approved as a specific number — flagged there and in DECISIONS.md
   (2026-11-14) for his confirmation. */
const CORR_GROUPS = (process.env.CORR_GROUPS === undefined ? 'SPY,QQQ' : process.env.CORR_GROUPS).split(',').map(x => x.trim().toUpperCase()).filter(Boolean);
const CORR_CAP_USD = process.env.CORR_CAP_USD === '0' ? 0 : (+process.env.CORR_CAP_USD || 500);
function corrGroupOpenRiskUSD(rec, noManual) {
  if (!rec) return 0;
  let t = 0;
  if (rec.pos && CORR_GROUPS.includes(rec.pos.sym)) t += (rec.pos.entryAsk || 0) * 100 * (rec.pos.qty || 1);
  for (const p of (rec.orbk && rec.orbk.open || [])) if (CORR_GROUPS.includes(p.sym)) t += (p.entryAsk || 0) * 100;
  for (const p of (rec.x9k && rec.x9k.open || [])) if (CORR_GROUPS.includes(p.sym)) t += (p.entryAsk || 0) * 100;
  for (const p of (rec.fpk && rec.fpk.open || [])) if (CORR_GROUPS.includes(p.sym)) t += (p.entryAsk || 0) * 100;
  for (const p of (rec.csk && rec.csk.open || [])) if (CORR_GROUPS.includes(p.sym)) t += Math.max(0, (p.width || 0) * 100 - (p.creditNat || 0) * 100);
  for (const p of (rec.cdrk && rec.cdrk.open || [])) if (CORR_GROUPS.includes(p.sym)) t += (p.risk || 0);
  if (!noManual) for (const p of (rec.mank && rec.mank.open || [])) if (CORR_GROUPS.includes(p.sym)) t += (p.entryAsk || 0) * 100 * (p.qty || 1);
  for (const p of (rec.autok && rec.autok.open || [])) if (CORR_GROUPS.includes(p.sym)) t += (p.entryAsk || 0) * 100;
  return Math.round(t * 100) / 100;
}
/* CSK PRIORITY (James 2026-11-24: "give csk priority"; background: on 2026-11-24 two X9 calls used the cap room and the 12:30 CSK slot was skipped). Every book except CSK sees the room still owed to CSK entries that have not been made yet: one spread's worst-case risk (width x 100 minus about $40 of credit, $160 for a $2 spread) for each CSK symbol in a slot whose window has not ended and whose done-flag is not set. Once a slot is entered, skipped or its window ends, the reserve disappears. CSK's own check passes prio=true and ignores the reserve. No other rule changes. */
function cskReservedUSD(rec) {
  if (!CSK_ON || !rec || rec.shut || rec.cskOff) return 0;
  const e = nowET(), done = (rec.csk && rec.csk.done) || {}, slots = [{ tag: '', min: CSK.min }]; if (CSK2.on) slots.push({ tag: '@2', min: CSK2.min });
  let n = 0; for (const sl of slots) if (e.min < sl.min + 20) for (const sy of CSK.syms) if (CORR_GROUPS.includes(sy) && !done[sy + sl.tag]) n++;
  return n * Math.max(0, CSK.width * 100 - 40);
}
function manCapBlocks(book, sym, add) { // manual book only (James 2026-12-10): its own open trades in the SPY/QQQ group
  if (!CORR_CAP_USD || !CORR_GROUPS.includes(sym)) return null;
  const cur = ((book && book.open) || []).filter(p => CORR_GROUPS.includes(p.sym)).reduce((t, p) => t + (p.entryAsk || 0) * 100 * (p.qty || 1), 0), next = Math.round((cur + (add || 0)) * 100) / 100;
  return next > CORR_CAP_USD ? { cur, next } : null;
}
function corrCapBlocks(rec, sym, addRiskUSD, prio, noManual) { // noManual: James 2026-12-02, AUTO ignores his manual trades in the cap ("not allow my manual orders to stop any trigger of an auto order")
  if (!CORR_CAP_USD || !CORR_GROUPS.includes(sym)) return null;
  const cur = corrGroupOpenRiskUSD(rec, noManual) + (prio ? 0 : cskReservedUSD(rec)), next = Math.round((cur + (addRiskUSD || 0)) * 100) / 100;
  return next > CORR_CAP_USD ? { cur, next } : null;
}
/* AI trade-management overlay (James approved 2026-11-14, ported from his ai_trade_overlay.py prototype --
   see ai_overlay.js and claude/ai_trade_overlay.py). SHADOW-LOG ONLY: scoped to CDR to start. It is never
   awaited on the critical path and its decision is only appended to k.aiShadow for later comparison against
   CDR's own deterministic entries/exits -- it cannot block an entry, close a position, or change a stop.
   AI_OVERLAY_ON=0 (default) runs none of this at all -- no API key needed, zero cost, zero behavior change. */
const AI_OVERLAY_ON = process.env.AI_OVERLAY_ON === '1';
const AI_OVERLAY_MODEL = process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5';
const AI_OVERLAY_KEY = process.env.ANTHROPIC_API_KEY || '';
function aiShadowLog(k, kind, sym, snapshot) {
  if (!AI_OVERLAY_ON) return;
  if (!AI_OVERLAY_KEY) { P.aiOverlayErr = 'AI_OVERLAY_ON=1 but ANTHROPIC_API_KEY is not set'; return; }
  AiOverlay.decide(snapshot, { apiKey: AI_OVERLAY_KEY, model: AI_OVERLAY_MODEL }).then((decision) => {
    k.aiShadow = k.aiShadow || [];
    k.aiShadow.push({ t: Date.now(), kind, sym, decision });
    if (k.aiShadow.length > 100) k.aiShadow = k.aiShadow.slice(-100);
    saveRecSoon();
  }).catch((e) => { P.aiOverlayErr = String(e && e.message || e).slice(0, 160); });
}
const PROFB = { premStop: .12, tpUp: .40, trailArm: .05, trailGap: .06, timeBars: 15 };
const iso = ms => new Date(ms).toISOString();
const nowET = () => Engine.et(Date.now());
function marketOpen(ms) {
  const e = Engine.et(ms); const d = new Date(ms); const wd = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short' }).format(d);
  return !['Sat', 'Sun'].includes(wd) && e.min >= 570 && e.min < 960;
}
let WATCH = null; // tower list shared by every device (null = never set)
const P = { raw: {}, bars: {}, info: {}, chain: {}, inst: {}, seenSig: {}, rec: null, ctl: { running: false }, lastTick: 0, msg: 'Starting', busy: false, tickErr: '', saveErr: '' };
/* ---------- observability: logging only, no trading logic. Everything is wrapped so a logging failure can never affect a tick. ---------- */
function slog(tag, o) { try { console.log(JSON.stringify(Object.assign({ t: new Date().toISOString(), tag }, o || {}))); } catch (e) { /* never throw from logging */ } }
let _msgKey = '', _busyWarnAt = 0;
function noteMsg() { try { const k = String(P.msg || '').replace(/\d\d:\d\d:\d\d/, 'hh:mm:ss'); if (k !== _msgKey) { _msgKey = k; slog('status', { msg: P.msg }); } } catch (e) {} }
function heartbeat() {
  try {
    const rec = P.rec || {}, n = k => ((rec[k] || {}).open || []).length, scanBars = {};
    (P.scan || []).forEach(s => { scanBars[s] = P.bars[s] ? P.bars[s].length : 0; });
    slog('heartbeat', { running: !!(P.ctl && P.ctl.running), market: marketOpen(Date.now()), connected: !!S.connected, busy: !!P.busy, stage: P.stage || '',
      busyS: P.busySince ? Math.round((Date.now() - P.busySince) / 1000) : 0, lastTickAgoS: P.lastTick ? Math.round((Date.now() - P.lastTick) / 1000) : null,
      msg: P.msg, tickErr: P.tickErr, saveErr: P.saveErr,
      manFast: typeof MF === 'undefined' ? null : { n: MF.n, last: MF.last, paused: Date.now() < MF.pausedUntil },
      alpacaReq: typeof rqStats === 'undefined' ? null : rqStats(),
      orbFast: typeof ORBF === 'undefined' ? null : { ms: ORB_FAST_MS, n: ORBF.n, bars: ORBF.bars, last: ORBF.last, paused: Date.now() < ORBF.pausedUntil },
      autoFast: typeof AF === 'undefined' ? null : { n: AF.n, last: AF.last, paused: Date.now() < AF.pausedUntil },
      bookErr: { fp: P.fpErr || '', x9: P.x9Err || '', csk: P.cskErr || '', cdr: P.cdrErr || '', wheel2Csp: P.wheel2CspErr || '', orb: P.orbErr || '', orbn: P.orbnErr || '', vt: P.vtErr || '', auto: P.autoErr || '', gfb: (typeof GFBS !== 'undefined' && GFBS) ? GFBS.err() : '', ssc: (typeof SSCP !== 'undefined' && SSCP) ? SSCP.err() : '', ssc2: (typeof SSCP2 !== 'undefined' && SSCP2) ? SSCP2.err() : '', ssc3: (typeof SSCP3 !== 'undefined' && SSCP3) ? SSCP3.err() : '', ssc3q: (typeof SSCP3Q !== 'undefined' && SSCP3Q) ? SSCP3Q.err() : '', autosh: (typeof AUTOSH !== 'undefined' && AUTOSH) ? AUTOSH.err() : '' },
      books: (typeof bookDiag === 'function') ? bookDiag() : null,
      scanBars, day: rec.day || null, trades: (rec.trades || []).length, shut: rec.shut || '',
      open: { main: !!rec.pos, cry: typeof CRY === 'undefined' ? 0 : (((CRY.state() || {}).open) || []).length, crd: typeof CRD === 'undefined' ? 0 : (((CRD.state() || {}).open) || []).length, orbk: n('orbk'), orbnk: n('orbnk'), orb2k: n('orb2k'), ocsk: n('ocsk'), gpfk: n('gpfk'), gfdk: n('gfdk'), csk: n('csk'), x9k: n('x9k'), fpk: n('fpk'), cdrk: n('cdrk'), mank: n('mank'), sonk: n('sonk'), gfk: n('gfk'), autok: n('autok'), auto1ak: n('auto1ak'), auto2k: n('auto2k'), auto3k: n('auto3k'), gswk: n('gswk'), am9k: n('am9k'), exhk: n('exhk'), ssc: (typeof SSCP !== 'undefined' && SSCP) ? SSCP.open() : 0, ssc2: (typeof SSCP2 !== 'undefined' && SSCP2) ? SSCP2.open() : 0, ssc3: (typeof SSCP3 !== 'undefined' && SSCP3) ? SSCP3.open() : 0, ssc3q: (typeof SSCP3Q !== 'undefined' && SSCP3Q) ? SSCP3Q.open() : 0 } });
  } catch (e) { slog('heartbeat_error', { e: String((e && e.message) || e).slice(0, 100) }); }
}

async function pBars(sym, ext) {
  const now = Date.now(); let st = P.raw[sym];
  async function win(a, b) {
    const d = await rh('get_equity_historicals', { symbols: [sym], start_time: iso(a), end_time: iso(b), interval: 'minute', bounds: ext ? 'extended' : 'regular' });
    return ((d.results || [])[0] || {}).bars || [];
  }
  if (!st) {
    st = P.raw[sym] = {};
    const a = await win(now - 3 * 864e5, now - 1.5 * 864e5), b = await win(now - 1.5 * 864e5, now);
    a.concat(b).forEach(x => { st[Date.parse(x.begins_at)] = x; });
  } else {
    const ts = Object.keys(st).map(Number), last = ts.length ? Math.max.apply(null, ts) : now - 3600000;
    (await win(Math.min(last - 5 * 60000, now - 40 * 60000), now)).forEach(x => { st[Date.parse(x.begins_at)] = x; });
    const cut = now - 4 * 864e5; Object.keys(st).forEach(k => { if (+k < cut) delete st[k]; });
  }
  const list = Object.keys(st).map(k => st[k]).filter(x => Date.parse(x.begins_at) + 60000 <= Date.now());
  return Engine.prepare(list, { partial: true, ext: !!ext });
}
async function getChain(sym) {
  if (P.chain[sym] && Date.now() - P.chain[sym].at < 6 * 3600e3) return P.chain[sym];
  const d = await rh('get_option_chains', { underlying_symbol: sym });
  const ch = (d.chains || []).filter(c => c.can_open_position && !c.settle_on_open)[0];
  if (!ch) throw { code: 'no_chain' };
  return (P.chain[sym] = { id: ch.id, at: Date.now(), dates: (ch.expiration_dates || []).slice().sort() });
}
function pickExpiry(ch, dte) {
  const today = nowET().day, fut = ch.dates.filter(d => d >= today);
  if (!fut.length) return null; if (dte === 0) return fut[0]; return fut[0] === today ? fut[1] : fut[0];
}
/* EXPIRY DATES SHOWN BEFORE A BUY (James 2026-11-30: "give some indication so i know when they expire"). Display only: the same chain list and the same pickExpiry(ch, 0) the manual buy uses. James's page only. */
function nextExps() { const out = {}; for (const s of MAN.syms) { const ch = P.chain[s], x = ch && pickExpiry(ch, 0); if (x) out[s] = x; } return out; }
async function expTick() {
  if (P.expBusy || (!USE_ALPACA && !S.connected)) return;
  P.expBusy = true;
  try { for (const s of MAN.syms) { try { const ch = await getChain(s); if (!ch.dates.length) delete P.chain[s]; /* never keep an empty list: a buy must look again */ } catch (e) { /* that stock shows no date; buying is unaffected */ } } } finally { P.expBusy = false; }
}
async function getInst(chain, exp, type) {
  const key = chain.id + '|' + exp + '|' + type; if (P.inst[key]) return P.inst[key];
  const out = []; let cur = '';
  for (let i = 0; i < 6; i++) {
    const inp = { chain_id: chain.id, expiration_dates: exp, type }; if (cur) inp.cursor = cur;
    const d = await rh('get_option_instruments', inp);
    (d.instruments || []).forEach(x => { if (x.state === 'active' && x.tradability === 'tradable') out.push({ id: x.id, strike: +x.strike_price }); });
    cur = d.next || ''; if (!cur) break;
  }
  return (P.inst[key] = out);
}
async function pickContract(sym, dir, px, maxPrem, dteOverride) { // dteOverride (optional): 0 = the NEAREST listed expiry, today or later (NOT always same-day), 1 = the next one after today; omitted = CFG.dte
  maxPrem = maxPrem || CFG.maxPrem;
  const ch = await getChain(sym), exp = pickExpiry(ch, dteOverride === undefined ? CFG.dte : dteOverride);
  if (!exp) return { why: 'no expiry available' };
  const type = dir > 0 ? 'call' : 'put', list = await getInst(ch, exp, type);
  const lo = dir > 0 ? px - 2 : px - 8, hi = dir > 0 ? px + 8 : px + 2;
  const c = list.filter(x => x.strike >= lo && x.strike <= hi).sort((a, b) => Math.abs(a.strike - px) - Math.abs(b.strike - px)).slice(0, 20);
  if (!c.length) return { why: 'no strikes near the price' };
  const qd = await rh('get_option_quotes', { instrument_ids: c.map(x => x.id) }), byId = {};
  (qd.results || []).forEach(r => { if (r.quote) byId[r.quote.instrument_id] = r.quote; });
  let cheapest = null, stale = false; const _ages = [], _noq = c.filter(k => !byId[k.id]).length; // _ages/_noq: logging only
  for (const k of c) {
    const q = byId[k.id]; if (!q) continue;
    if (q.updated_at && Date.now() - Date.parse(q.updated_at) > 120000) { stale = true; _ages.push(Math.round((Date.now() - Date.parse(q.updated_at)) / 1000)); continue; }
    const ask = +q.ask_price, bid = +q.bid_price; if (!(ask > 0 && bid > 0)) continue;
    if (cheapest === null || ask < cheapest) cheapest = ask;
    if (ask * 100 > maxPrem) continue;
    if ((ask - bid) / ask > CFG.maxSpread) continue;
    if (CFG.usd && (ask - bid) * 100 > CFG.usd.maxSpread) continue;
    return { qAge: q.updated_at ? Date.now() - Date.parse(q.updated_at) : null, inst: k.id, strike: k.strike, exp, type, ask, bid, iv: +q.implied_volatility || null, delta: +q.delta || null };
  }
  { try { _ages.sort((a, b) => a - b); slog('quote_check', { sym, type, exp, candidates: c.length, noQuote: _noq, staleN: _ages.length, staleAgeS: _ages.length ? { min: _ages[0], med: _ages[_ages.length >> 1], max: _ages[_ages.length - 1] } : null, freshN: c.length - _noq - _ages.length, cheapestAsk: cheapest, result: cheapest === null ? (stale ? 'stale' : 'no live quotes') : 'filtered by premium/spread' }); } catch (e) {} }
  return { why: cheapest === null ? (stale ? 'option quotes are stale' : 'no live quotes') : 'nothing near the money under $' + maxPrem + ' with a tight spread (cheapest ask $' + (cheapest * 100).toFixed(0) + ')' };
}

function newRec(day) { return { day, cskOff: true /* James 2026-11-27: CSK auto entries start OFF each new day; the deck switch turns them on */, trades: [], signals: [], pnl: 0, losers: 0, shut: '', pos: null, blockUntil: 0, sh: { open: [], trades: [], pnl: 0 }, orbk: { open: [], trades: [], pnl: 0, done: {} }, cdrk: { open: [], trades: [], pnl: 0, done: {}, haltedToday: false } }; }
async function loadDay(day) { P.rec = (await kget('rec:' + day)) || newRec(day); P.rec.sh = P.rec.sh || { open: [], trades: [], pnl: 0 }; P.rec.orbk = P.rec.orbk || { open: [], trades: [], pnl: 0, done: {} }; P.rec.cdrk = P.rec.cdrk || { open: [], trades: [], pnl: 0, done: {}, haltedToday: false }; }
/* HOLD OVERNIGHT, carry step (James 2026-12-01). Held trades are copied from the newest earlier day rows into today's record, once (hold_overnight.js dedupes by contract and first-buy time). Today's record is saved BEFORE the old rows are marked carriedTo. P.carryDay is set only when it worked, so a database error is retried by the tick. */
async function carryHeldTrades(day) {
  try {
    const rows = (await kscan('rec:', 14)).filter(x => x.key < 'rec:' + day);
    const r = HO.carry(P.rec, rows, day, ms => Engine.et(ms).day);
    if (r.carried || r.expired) await saveRec();
    if (P.saveErr) throw new Error(P.saveErr);
    if (process.env.FREEZE_SAVE === '1') throw new Error('saves are frozen (FREEZE_SAVE=1): old rows are not marked');
    for (const m of r.marks) { const v = await kget(m.key), ids = new Set(m.ids); let n = 0; ((v && v.mank && v.mank.open) || []).forEach(p => { if (ids.has(HO.idOf(p)) && !p.carriedTo) { p.carriedTo = day; n++; } }); if (n) await kset(m.key, v); }
    P.carryDay = day; if (r.carried || r.expired) slog('hold_carry', { day, carried: r.carried, expired: r.expired });
  } catch (e) { slog('hold_carry_error', { day, e: String((e && e.message) || e).slice(0, 100) }); }
}
async function refreshNextSess(day) { // the next trading day after `day` from Alpaca's calendar, for the "Hold overnight" label (display only)
  if (!USE_ALPACA || P.nextSessDay === day || Date.now() - (P.nextSessTry || 0) < 60000) return;
  P.nextSessTry = Date.now();
  const end = new Date(Date.parse(day + 'T12:00:00Z') + 12 * 86400000).toISOString().slice(0, 10), rows = await apTradeGet('/v2/calendar', { start: day, end });
  const nx = (rows || []).map(x => x.date).filter(d => d > day).sort()[0]; if (nx) { P.nextSess = nx; P.nextSessDay = day; }
}
let saveQ = Promise.resolve();
function saveRec() {
  if (!P.rec) return saveQ;
  if (process.env.FREEZE_SAVE === '1') return saveQ; // temporary: lets a Supabase-side journal reset actually stick instead of being overwritten by this process's own in-memory copy on the next autosave. Unset once a reset is confirmed clean.
  const rec = JSON.parse(JSON.stringify(P.rec)); rec.updated = iso(Date.now());
  saveQ = saveQ.then(() => kset('rec:' + rec.day, rec)).then(() => { P.saveErr = ''; }).catch(e => { P.saveErr = 'journal not saving: ' + String(e.message || e).slice(0, 120); });
  return saveQ;
}
function logSignal(sym, sig, px, action, why) {
  P.rec.signals.push({ t: iso(Date.now()), sym, dir: sig.dir, trig: sig.trig, px, action, why: why || '' });
  if (P.rec.signals.length > 80) P.rec.signals.shift();
  slog('signal', { sym, trig: sig.trig, dir: sig.dir, px, action, why: why || '' }); // logging only
}
function shutCheck() {
  const r = P.rec;
  // PAPER ONLY: the daily trade cap, loser cap and loss limit are OFF while paper trading (James, 2026-11-09).
  // Set ENFORCE_LIMITS=1 to turn them back on. REVISIT BEFORE GOING LIVE.
  if (process.env.ENFORCE_LIMITS !== '1') return;
  if (process.env.STOP_AT_TARGET === '1' && r.pnl >= CFG.target) r.shut = 'target'; else if (r.pnl <= -CFG.loss) r.shut = 'loss';
  else if (r.losers >= CFG.maxLosers) r.shut = 'losers'; else if (r.trades.length >= CFG.maxTrades) r.shut = 'trades';
}
/* Eval-harness Part 2 (docs/eval-harness-spec.md, approved 2026-11-18): extra, OPTIONAL fields on the main-book trade row so a trade's outcome can be explained later.
   ADDITIVE ONLY and FAIL OPEN: it reads values already held in memory, never calls the network, never changes an entry, exit, size or risk rule, and returns {} if anything throws.
   strategyVersion: bump on any material change to the book so samples are never mixed across versions. mfe/mae are option dollars on the full position, measured from the entry price against the best/worst bid seen at monitoring ticks (not tick-by-tick). */
const MAIN_STRATEGY_VERSION = 'sweep-run-2'; // run-2 (2026-11-20): SWEEPX pack (limit entry, spread cap, time window, key-level and volume filters); run-1 = original rule
function rowExtras(p, bid) {
  try {
    const q = p.qty || 1, r3 = x => Math.round(x * 1000) / 1000, ok = x => typeof x === 'number' && isFinite(x), o = {};
    o.strategyVersion = p.trailR ? MAIN_STRATEGY_VERSION : 'main-' + (p.trig || 'unknown') + '-1';
    if (ok(p.qBid) && ok(p.qAsk)) { o.quotedBid = p.qBid; o.quotedAsk = p.qAsk; o.spreadIn = r3(p.qAsk - p.qBid); if (ok(p.entryAsk)) o.slippageVsMid = r3(p.entryAsk - (p.qBid + p.qAsk) / 2); }
    if (p.live && ok(p.live.ask) && ok(bid)) { o.exitAsk = p.live.ask; o.spreadOut = r3(p.live.ask - bid); }
    if (ok(p.t0)) o.holdMinutes = Math.round((Date.now() - p.t0) / 6000) / 10;
    if (ok(p.peak) && ok(p.entryAsk)) o.mfe = Math.round((p.peak - p.entryAsk) * 100 * q * 100) / 100;
    if (ok(p.trough) && ok(p.entryAsk)) o.mae = Math.round((p.trough - p.entryAsk) * 100 * q * 100) / 100;
    if (p.sym && p.trig && ok(p.sigT)) o.signalId = p.sym + '|' + p.trig + '|' + iso(p.sigT);
    return o;
  } catch (e) { return {}; }
}
function closePaper(reason, bid, info) {
  const p = P.rec.pos, q = p.qty || 1, hf = p.half || null, pnl = (hf ? hf.pnl : 0) + (bid - p.entryAsk) * 100 * (hf ? q - 1 : q);
  P.rec.trades.push(Object.assign({ run: p.trailR ? true : undefined, trailR: p.trailR ? Math.round(p.trailR * 100) / 100 : undefined, entryQAge: p.qAge, exitQAge: p.live ? p.live.age : undefined, qty: q, half: hf || undefined, sym: p.sym, type: p.type, strike: p.strike, exp: p.exp, inst: p.inst, entryT: iso(p.t0), entryAsk: p.entryAsk, entryBid: p.entryBid, entryU: p.entryU, exitT: iso(Date.now()), exitBid: bid, exitU: info && info.bar ? info.bar.c : null, pnl: Math.round(pnl * 100) / 100, peakBid: p.peak, reason, trig: p.trig, ext: p.ext, iv: p.iv, delta: p.delta }, rowExtras(p, bid)));
  P.rec.pnl = Math.round((P.rec.pnl + pnl) * 100) / 100; if (pnl < 0) P.rec.losers++;
  if (reason === 'stop' || reason === 'level' || reason === 'premium stop') P.rec.blockUntil = Date.now() + CFG.cooldownMs;
  P.rec.pos = null; shutCheck(); saveRec();
}
function exitReason(p, prof, bid, info, bars) {
  const m = nowET().min, dir = p.dir; let reason = '';
  if (m >= p.flatMin) reason = 'eod';
  /* SWEEP RUN exit (James approved 2026-11-10 after the year study: quick targets lost, a 1R chandelier trail was the best sweep exit, PF about 1.04): wick stop on the underlying, then the stop trails one stop-distance (R) behind the best price since entry. No +$25 target, no dollar trail, no -$20 premium stop, no level exit, no time stop; only a catastrophic -50% premium stop and the flat-before-close rule. Shadows keep profile B. SWEEP_RUN=0 reverts. */
  if (p.trailR) {
    if (!reason && bars) {
      let stop = p.stopU, best = p.entryU, moved = false;
      for (let i = 0; i < bars.length; i++) {
        const x = bars[i]; if (x.t <= p.sigT) continue;
        if (dir > 0 ? x.l <= stop : x.h >= stop) { reason = moved ? 'trail' : 'stop'; break; }
        best = dir > 0 ? Math.max(best, x.h) : Math.min(best, x.l);
        const ns = best - dir * p.trailR; if (dir * (ns - stop) > 0) { stop = ns; moved = true; }
      }
      p.stopNow = Math.round(stop * 100) / 100;
    }
    if (!reason && bid <= p.entryAsk * 0.5) reason = 'premium stop';
    return reason;
  }
  if (!reason && bars) {
    let adv = null;
    for (let i = bars.length - 1; i >= 0 && bars[i].t > (p.beT || p.sigT); i--) { const x = dir > 0 ? bars[i].l : bars[i].h; adv = adv === null ? x : (dir > 0 ? Math.min(adv, x) : Math.max(adv, x)); }
    if (adv !== null && dir * (adv - p.stopU) <= 0) reason = 'stop';
    const last = info && info.bar;
    if (!reason && p.trig === 'orb5' && p.tgtU !== undefined) { let fav = null; for (let i = bars.length - 1; i >= 0 && bars[i].t > p.sigT; i--) { const x = dir > 0 ? bars[i].h : bars[i].l; fav = fav === null ? x : (dir > 0 ? Math.max(fav, x) : Math.min(fav, x)); } if (fav !== null && dir * (fav - p.tgtU) >= 0) reason = 'orb target'; }
    if (!reason && p.trig !== 'orb5' && last && last.t > p.sigT) { const lvl = p.lvl !== undefined ? p.lvl : p.trig === 'vwap' ? last.vwap : p.trig === 'ema' ? last.e50 : (dir > 0 ? info.orH : info.orL); if (dir * (last.c - lvl) < 0) reason = 'level'; }
  }
  if (p.trig === 'orb5') { if (!reason && bid <= p.entryAsk * 0.5) reason = 'premium stop'; return reason; } // ORB5 is managed on the underlying only (stop = opposite side of the range, target = 2R), plus a catastrophic -50% premium stop and the flat-before-close rule
  if (prof.usd) {
    const d = x => Math.round(x * 100 * 100) / 100, pk = p.peak || bid, gain = d(bid - p.entryAsk), peakGain = d(pk - p.entryAsk), back = d(pk - bid);
    if (!reason && gain <= -prof.usd.stop) reason = 'premium stop';
    if (!reason && !p.half && gain >= prof.usd.tp) reason = 'target';
    if (!reason && peakGain >= prof.usd.trailArm && back >= Math.max(p.half ? prof.usd.runGap : prof.usd.trailGap, prof.usd.trailFrac * peakGain)) reason = 'trail'; // gives back 40% of the peak gain (min $5, runner min $12)
  } else {
    if (!reason && bid <= p.entryAsk * (1 - prof.premStop)) reason = 'premium stop';
    if (!reason && bid >= p.entryAsk * (1 + prof.tpUp)) reason = 'target';
    if (!reason && p.peak >= p.entryAsk * (1 + prof.trailArm) && bid <= p.peak * (1 - prof.trailGap)) reason = 'trail';
  }
  if (!reason && Date.now() - p.t0 >= prof.timeBars * 60000 && bid < p.entryAsk * 1.05) reason = 'time';
  return reason;
}
/* Sweep real-order pilot: resolve a pending Alpaca order (entry or exit fill) before any further management.
   Safe across restarts: the order id is persisted in the journal, so a redeploy just re-polls the same order next tick. */
async function pollSweepReal() {
  const p = P.rec.pos; if (!p || !p.real || !p.real.pending) return;
  let o; try { o = await alpacaOrderStatus(p.real.pending === 'entry' ? p.real.entryOrderId : p.real.exitOrderId); } catch (e) { return; } // transient error: retry next tick
  if (p.real.pending === 'entry') {
    if (o.status === 'filled') {
      const px = +o.filled_avg_price; p.entryAsk = px; p.entryBid = px; p.peak = px; p.real.pending = null; sweepxMark(P.rec, p.sxT, p.sym, { fill: 'filled', fillPx: px, fillS: Math.round((Date.now() - p.real.since) / 1000) }); saveRec();
    } else if (['canceled', 'expired', 'rejected'].includes(o.status)) {
      logSignal(p.sym, { trig: 'sweep', dir: p.dir }, p.entryU, 'skipped', 'sweep real entry order ' + o.status + ', never filled'); sweepxMark(P.rec, p.sxT, p.sym, { fill: o.status }); P.rec.pos = null; saveRec();
    } else if (Date.now() - p.real.since > (p.real.limit ? (p.real.ms || 30000) : 60000)) {
      try { await apTrade('DELETE', '/v2/orders/' + p.real.entryOrderId); } catch (e) {} // give up after a minute (market) or SWEEPX_LIMIT_MS (limit) of no fill
      if (p.real.limit) { // a limit order can fill in the instant before the cancel lands: re-read it before dropping the position, so a filled contract is never orphaned at the broker
        let o2; try { o2 = await alpacaOrderStatus(p.real.entryOrderId); } catch (e) { return; } // cannot confirm: keep the position pending and retry next tick
        if (o2.status === 'filled') { const px = +o2.filled_avg_price; p.entryAsk = px; p.entryBid = px; p.peak = px; p.real.pending = null; sweepxMark(P.rec, p.sxT, p.sym, { fill: 'filled', fillPx: px, fillS: Math.round((Date.now() - p.real.since) / 1000) }); saveRec(); return; }
        if (!['canceled', 'expired', 'rejected'].includes(o2.status)) return; // e.g. pending_cancel: resolved by the branch above next tick
      }
      logSignal(p.sym, { trig: 'sweep', dir: p.dir }, p.entryU, 'skipped', p.real.limit ? 'sweep limit entry $' + p.real.limit.toFixed(2) + ' not filled within ' + Math.round((p.real.ms || 30000) / 1000) + 's, canceled (not chased)' : 'sweep real entry order never filled within 60s, canceled'); sweepxMark(P.rec, p.sxT, p.sym, { fill: 'timeout' }); P.rec.pos = null; saveRec();
    }
  } else { // pending exit
    if (o.status === 'filled') { closePaper(p.real.exitReason, +o.filled_avg_price, p.real.exitInfo); }
    else if (['canceled', 'expired', 'rejected'].includes(o.status) && Date.now() - p.real.since > 10000) {
      // position is still open at Alpaca and still needs closing: resubmit with a fresh client order id
      const cid = 'sweep-exit-retry-' + Date.now();
      try { const o2 = await alpacaSell1(p.inst, p.qty || 1, cid); p.real.exitOrderId = o2.id; p.real.exitCid = cid; p.real.since = Date.now(); saveRec(); } catch (e) {}
    }
  }
}
async function managePos() {
  const p = P.rec.pos;
  if (p.trig === 'sweep' && p.real && p.real.pending) { await pollSweepReal(); return; } // real-order pilot: an entry or exit fill is still in flight, resolved above
  const info = P.info[p.sym], bars = P.bars[p.sym];
  const qd = await rh('get_option_quotes', { instrument_ids: [p.inst] }), q = ((qd.results || [])[0] || {}).quote; if (!q) return;
  const bid = +q.bid_price; if (!(bid >= 0)) return;
  if (q.updated_at && Date.now() - Date.parse(q.updated_at) > 180000) return;
  p.live = { bid, ask: +q.ask_price, t: Date.now(), age: q.updated_at ? Date.now() - Date.parse(q.updated_at) : null }; try { OL.note(P.rec && P.rec.day, p, bid, +q.ask_price); } catch (e) {} p.peak = Math.max(p.peak || 0, bid); try { p.trough = p.trough === undefined ? bid : Math.min(p.trough, bid); } catch (e) {} // OL.note is the open-position price log (openlog.js); trough is Part 2 logging only (mae), never read by any entry/exit rule
  const reason = exitReason(p, CFG, bid, info, bars);
  if (reason === 'target' && (p.qty || 1) > 1 && !p.half) { p.half = { t: iso(Date.now()), bid, pnl: Math.round((bid - p.entryAsk) * 10000) / 100, qty: 1 }; return; } // sold 1 of 2 at the target, the other rides
  if (!reason) return;
  if (p.trig === 'sweep' && p.real) { // real-order pilot: submit a real sell to close instead of using the quote bid as the exit price
    const cid = 'sweep-exit-' + p.t0 + '-' + Date.now();
    try {
      const o = await alpacaSell1(p.inst, p.qty || 1, cid);
      p.real.pending = 'exit'; p.real.exitOrderId = o.id; p.real.exitCid = cid; p.real.since = Date.now(); p.real.exitReason = reason; p.real.exitInfo = info; saveRec();
    } catch (e) { /* position stays open at Alpaca; retry submitting the close next tick */ }
    return;
  }
  closePaper(reason, bid, info);
}
/* fast loop: while a paper position is open, re-price it every 2 s (stops and the screen both see fresh prices) */
const FAST_MS = +process.env.FAST_MS || 2000;
async function fastPos() {
  if (P.busy || !P.ctl.running || !S.connected || !P.rec || !P.rec.pos || !symActive(P.rec.pos.sym, Date.now())) return;
  P.busy = true;
  try { if (P.rec && P.rec.pos) { await managePos(); if (P.rec.pos) saveRecSoon(); } } catch (e) { /* the 20 s tick will retry */ } finally { P.busy = false; }
}
let _sv = 0; function saveRecSoon() { if (Date.now() - _sv > 10000) { _sv = Date.now(); saveRec(); } }
function openShadow(p) { P.rec.sh.open.push({ sym: p.sym, dir: p.dir, type: p.type, strike: p.strike, exp: p.exp, inst: p.inst, t0: p.t0, sigT: p.sigT, entryAsk: p.entryAsk, entryBid: p.entryBid, entryU: p.entryU, stopU: p.stopU, trig: p.trig, lvl: p.lvl, peak: p.entryBid, flatMin: p.flatMin }); }
async function manageShadows() {
  const sh = P.rec.sh; if (!sh.open.length) return;
  try {
    const qd = await rh('get_option_quotes', { instrument_ids: sh.open.map(x => x.inst) }), by = {};
    (qd.results || []).forEach(z => { if (z.quote) by[z.quote.instrument_id] = z.quote; });
    for (const s of sh.open.slice()) {
      const q = by[s.inst]; if (!q) continue; const bid = +q.bid_price; if (!(bid >= 0)) continue;
      if (q.updated_at && Date.now() - Date.parse(q.updated_at) > 180000) continue;
      s.peak = Math.max(s.peak || 0, bid);
      const reason = exitReason(s, PROFB, bid, P.info[s.sym], P.bars[s.sym]);
      if (reason) {
        const pnl = Math.round((bid - s.entryAsk) * 10000) / 100;
        sh.trades.push({ sym: s.sym, type: s.type, strike: s.strike, exp: s.exp, entryT: iso(s.t0), entryAsk: s.entryAsk, exitT: iso(Date.now()), exitBid: bid, pnl, peakBid: s.peak, reason, trig: s.trig, prof: 'B', inst: s.inst });
        sh.pnl = Math.round((sh.pnl + pnl) * 100) / 100; sh.open = sh.open.filter(x => x !== s);
      }
    }
    saveRec();
  } catch (e) { /* never disturb the main paper trade */ }
}
/* ---------- ORB5 paper book (James approved 2026-11-10 after a year of data: profit factor about 1.08 with a 2R target, positive in both halves of the year, QQQ better than SPY; edge is small). Runs as its OWN 1-contract paper book next to the main sweep/EMA position, so neither blocks the other. Entry: first close beyond the 9:30-9:34 ET range after 9:35. Stop: opposite side of the range. Target: 2R on the underlying. Flat before the close. One trade per symbol per day. ORB_ON=0 turns it off. ---------- */
/* James 2026-12-04: "yes, let's scale this one up to 5 contracts. remove the cap for this one only. and let's gather data to improve this over time. you can go live with this asap." ORB book only: ORB_QTY contracts per trade (default 5; ORB_QTY=1 restores one contract), and ORB entries are not blocked by the correlation cap (ORB_CAP=on restores the check). Paper book, simulated fills at ask/bid regardless of size (a real 5-lot would likely fill worse). Other books' cap accounting is unchanged (an open ORB position still counts as 1 contract there). */
const ORB_QTY = Math.max(1, Math.floor(+process.env.ORB_QTY || 5)), ORB_CAP_ON = process.env.ORB_CAP === 'on';
const ORB_ON = process.env.ORB_ON !== '0', ORB_MODE = process.env.ORB_MODE === '5' ? '5' : '15', ORB_R = +process.env.ORB_R || (ORB_MODE === '15' ? 1.25 : 2), ORB_BE = process.env.ORB_BE === undefined ? (ORB_MODE === '15' ? 0.5 : 0) : +process.env.ORB_BE;
/* ORB15 (James approved 2026-11-12 after study bt13 on real 0DTE prices: positive in 2024-25 and in 2026 on SPY and QQQ, about +$7.50 to +$9 per trade, profit factor 1.11-1.19).
   Range = 9:30-9:44 ET. Signal = the FIRST 15-minute candle (9:45, 10:00, ...; starting by 15:00) that closes beyond the range. Stop = other side of the range, target 1.25R,
   stop moved to the entry once the trade has gone +0.5R. Out at 15:30 ET. ORB_MODE=5 brings back the old 5-minute version. */
function orb15Sig(s) {
  const bars = P.bars[s]; if (!bars || !bars.length) return null;
  const e = nowET(), today = bars.filter(b => b.day === e.day);
  return Orb15.find(today); // scans the whole day for the first breakout candle (orb15.js); a stale one is logged as a skip below, not lost silently
}
/* ORB-MID (James 2026-12-08: "the idea to offer midpoint is valid so let's give that a try"). Offers the midpoint for ORB_MID_MS on ORB entries, target exits and the 15:30 flat. Simulated fill only when the other side reaches the offer
   (buy: ask <= limit; sell: bid >= limit) on a quote at most 15 s old; otherwise the price then showing is taken, so no trade is skipped. Stops and manual closes are immediate, as before. Never throws. */
const ORB_MID_MS = 10000;
async function orbMidFill(inst, side, limit, px) {
  const t0 = Date.now();
  while (Date.now() - t0 < ORB_MID_MS) {
    await new Promise(res => setTimeout(res, 2000));
    try {
      const z = ((await rh('get_option_quotes', { instrument_ids: [inst] })).results || [])[0], q = z && z.quote; if (!q) continue;
      const now = side === 'buy' ? +q.ask_price : +q.bid_price; if (!(now > 0)) continue; px = now;
      if ((!q.updated_at || Date.now() - Date.parse(q.updated_at) <= 15000) && (side === 'buy' ? now <= limit + 1e-9 : now >= limit - 1e-9)) return { px: limit, via: 'mid', ms: Date.now() - t0 };
    } catch (e) {}
  }
  return { px, via: 'market', ms: Date.now() - t0 };
}
async function orbLook() {
  const r = P.rec; if (!ORB_ON || !r || r.shut || !marketOpen(Date.now())) return;
  r.orbk = r.orbk || { open: [], trades: [], pnl: 0, done: {} };
  for (const s of CFG.syms) {
    let inf = P.info[s], sig = inf && inf.orb5;
    if (ORB_MODE === '15') {
      const o = orb15Sig(s);
      if (o && o.incomplete) { // a candle has closed but the 9:30-9:44 range has fewer than 15 one-minute bars: say so once a day instead of staying silent
        r.orbk.warn = r.orbk.warn || {};
        if (!r.orbk.warn[s] && !r.orbk.done[s]) { r.orbk.warn[s] = true; logSignal(s, { dir: 0, trig: 'orb5' }, 0, 'skipped', 'orb15: opening range has only ' + o.n + ' of 15 one-minute bars, cannot form the range (retrying each tick)'); saveRec(); }
        continue;
      }
      sig = o && o.sig; inf = o ? Object.assign({}, inf, { bar: o.bar }) : inf;
    }
    if (!sig || r.orbk.done[s]) continue;
    r.orbk.done[s] = true; // one per symbol per day, taken or skipped
    if (Date.now() - (inf.bar.t + 60000) > 150000) { logSignal(s, sig, inf.bar.c, 'skipped', 'orb5 signal was more than 2 minutes old when seen'); continue; }
    let pk; try { pk = await pickContract(s, sig.dir, inf.bar.c, Infinity /* James 2026-12-10: no $ caps on bots while paper testing */); } catch (e) { pk = { why: 'could not load option data (' + ((e && e.code) || 'error') + ')' }; }
    if (pk.why) { logSignal(s, sig, inf.bar.c, 'skipped', 'orb5: ' + pk.why); continue; }
    { const corr = ORB_CAP_ON ? corrCapBlocks(r, s, (pk.ask || 0) * 100 * ORB_QTY) : null; if (corr) { logSignal(s, sig, inf.bar.c, 'skipped', 'orb5: would push ' + s + '-group open risk to $' + corr.next.toFixed(0) + ', over the $' + CORR_CAP_USD + ' correlation cap'); continue; } }
    const risk = Math.abs(inf.bar.c - sig.stopPx);
    const pos = { sym: s, dir: sig.dir, type: pk.type, strike: pk.strike, exp: pk.exp, inst: pk.inst, t0: Date.now(), sigT: inf.bar.t, entryAsk: pk.ask, entryBid: pk.bid, entryU: inf.bar.c, qAge: pk.qAge, stopU: sig.stopPx, tgtU: inf.bar.c + sig.dir * ORB_R * risk, riskU: Math.round(risk * 100) / 100, trig: 'orb5', orbV: ORB_MODE, be: ORB_BE, peak: pk.bid, iv: pk.iv, delta: pk.delta, flatMin: ORB_MODE === '15' ? 930 : CFG.dte === 0 ? 935 : 950, qty: ORB_QTY, rngPct: inf.bar.c ? Math.round(risk / inf.bar.c * 100000) / 1000 : null };
    const enter = f => { if (P.rec !== r) return; if (f) { pos.entryAsk = f.px; pos.fillIn = f.via; pos.fillInMs = f.ms; pos.t0 = Date.now(); } r.orbk.open.push(pos); logSignal(s, sig, pos.entryU, 'entered', 'orb' + ORB_MODE + ' ' + pk.type + ' ' + pk.strike + ' exp ' + pk.exp + ' x' + ORB_QTY + ' @ $' + pos.entryAsk.toFixed(2) + (pos.fillIn ? ' (' + pos.fillIn + ')' : '') + ', stop ' + sig.stopPx.toFixed(2) + ', target ' + pos.tgtU.toFixed(2)); saveRec(); };
    const mid = pk.bid > 0 && pk.ask > pk.bid ? Math.floor((pk.bid + pk.ask) * 50 + 1e-6) / 100 : null; // whole cents, rounded toward the bid
    if (mid === null) { enter(null); continue; }
    pos.signalAsk = pk.ask;
    orbMidFill(pk.inst, 'buy', mid, pk.ask).then(enter).catch(e => { P.orbErr = String(e && e.message || e).slice(0, 120); }); // not awaited: the tick keeps managing the other books. shortcut: a restart inside the 10 s wait drops that day's entry
  }
  saveRec();
}
async function manageOrb(fast) { // fast === true only from fastOrb (James 2026-12-05): same rules, same code; it just saves the journal only when something changed
  const ob = P.rec && P.rec.orbk; if (!ob || !ob.open.length) return;
  let changed = false;
  try {
    const qd = await rh('get_option_quotes', { instrument_ids: ob.open.map(x => x.inst) }), by = {};
    (qd.results || []).forEach(z => { if (z.quote) by[z.quote.instrument_id] = z.quote; });
    for (const p of ob.open.slice()) {
      const q = by[p.inst]; if (!q) continue; const bid = +q.bid_price; if (!(bid >= 0)) continue;
      if (!p.manual && q.updated_at && Date.now() - Date.parse(q.updated_at) > 180000) continue;
      p.peak = Math.max(p.peak || 0, bid); p.live = { bid, ask: +q.ask_price, t: Date.now(), age: q.updated_at ? Date.now() - Date.parse(q.updated_at) : null }; try { OL.note(P.rec && P.rec.day, p, bid, +q.ask_price); } catch (e) {} // open-position price log, logging only (openlog.js)
      try { if (OFL) OFL.note(P.rec && P.rec.day, p, bid, +q.ask_price, q.updated_at); } catch (e) {} // ORB15 fast price log (every check, with the quote's own timestamp), logging only (orb_fastlog.js)
      if (p.be && !p.beT) { for (const x of (P.bars[p.sym] || [])) { if (x.t <= p.sigT) continue; if (p.dir > 0 ? x.l <= p.stopU : x.h >= p.stopU) break; if (p.dir * ((p.dir > 0 ? x.h : x.l) - p.entryU) >= p.be * p.riskU) { p.stopU = p.entryU; p.beT = x.t; changed = true; break; } } } // break-even: from the bar AFTER the one that reached +0.5R
      if (p.closing && !p.fill && !p.manual && Date.now() - p.closingAt < 3 * ORB_MID_MS) continue; // waiting on the midpoint offer; after a restart the wait lapses and it sells at the bid
      const reason = p.manual ? 'manual' : p.closing || exitReason(p, {}, bid, P.info[p.sym], P.bars[p.sym]);
      if (reason) {
        const mid = bid > 0 && p.live.ask > bid ? Math.ceil((bid + p.live.ask) * 50 - 1e-6) / 100 : null; // whole cents, rounded toward the ask
        if (!p.manual && !p.closing && (reason === 'orb target' || reason === 'eod') && mid !== null) { p.closing = reason; p.closingAt = Date.now(); p.trigBid = bid; changed = true; orbMidFill(p.inst, 'sell', mid, bid).then(f => { p.fill = f; }).catch(() => {}); continue; }
        const px = p.fill && !p.manual ? p.fill.px : bid;
        const qty = p.qty || 1, pnl = Math.round((px - p.entryAsk) * 10000 * qty) / 100;
        let exU = null, mfeU = null, maeU = null; try { const bb = (P.bars[p.sym] || []).filter(x => x.t > p.sigT); if (bb.length) { exU = bb[bb.length - 1].c; const hi = Math.max.apply(null, bb.map(x => x.h)), lo = Math.min.apply(null, bb.map(x => x.l)); mfeU = Math.round((p.dir > 0 ? hi - p.entryU : p.entryU - lo) * 100) / 100; maeU = Math.round((p.dir > 0 ? lo - p.entryU : p.entryU - hi) * 100) / 100; } } catch (e) {} // data for later exit work: underlying at exit, best and worst move since entry in the trade's favour (logging only)
        ob.trades.push({ exitU: exU, mfeU, maeU, rngPct: p.rngPct, bidSz: q.bid_size === undefined ? null : +q.bid_size, sym: p.sym, type: p.type, strike: p.strike, exp: p.exp, entryT: iso(p.t0), entryAsk: p.entryAsk, entryBid: p.entryBid, exitT: iso(Date.now()), exitBid: px, exitAsk: p.live.ask, fillIn: p.fillIn || null, fillInMs: p.fillInMs, signalAsk: p.signalAsk, fillOut: p.fill && !p.manual ? p.fill.via : null, trigBid: p.trigBid || bid, mktPnl: Math.round(((p.trigBid || bid) - (p.signalAsk || p.entryAsk)) * 10000 * qty) / 100, spreadIn: Math.round(((p.signalAsk || p.entryAsk) - p.entryBid) * 100) / 100, spreadOut: Math.round((p.live.ask - bid) * 100) / 100, delta: p.delta, iv: p.iv, pnl, peakBid: p.peak, reason: reason === 'stop' && p.beT ? 'breakeven' : reason, trig: 'orb5', inst: p.inst, orbV: p.orbV, qty, entryU: p.entryU, stopU: p.stopU, tgtU: p.tgtU, riskU: p.riskU, entryQAge: p.qAge, exitQAge: p.live.age, via: fast === true ? 'fast' : 'tick' });
        ob.pnl = Math.round((ob.pnl + pnl) * 100) / 100; ob.open = ob.open.filter(x => x !== p); changed = true;
        try { if (OFL) OFL.exit(P.rec && P.rec.day, p, px, reason, fast === true ? 'fast' : 'tick'); } catch (e) {} // exit marker in the fast price log, logging only
      }
    }
    if (fast !== true || changed) saveRec(); // the 20 s tick saves every time, as before; the fast loop only when a trade closed or break-even moved (live prices are kept in memory and saved by the next tick)
  } catch (e) { try { ORBF.lastErr = String((e && e.message) || e).slice(0, 160); ORBF.errAt = Date.now(); } catch (e2) {} /* never disturb the main paper trade; the message is kept only so the fast loop can rest after a 429 */ }
}
/* ORBN-BEGIN ---------- ORBN: simulated paper book, bt28 variant C (James 2026-11-19: "deploy bt28"; read the caveat). The SAME ORB15 signal, entry, stop, 1.25R target, +0.5R break-even and 15:30 ET flat as the ORB book, but the option is the NEXT listed expiry (about 1DTE) instead of same-day. bt28 verdict: C FAILED the pre-registered criteria (QQQ lock +$2.97 n=211, 95% interval -$26.27 to +$34.54; SPY +$6.13 n=214, -$12.66 to +$27.14, at $0.03 per leg per fill; fails PF >= 1.10 on QQQ lock). It runs only to collect forward paper data at real quotes. SIMULATED fills (sell at bid, buy at ask), 1 contract, premium cap $150 (the bt28 'cap' rule). Own journal list r.orbnk. NOT counted in and NOT blocked by the cross-book correlation cap, never touches ORB, Sweep or any other book, fails open. ORBN_ON=0 turns it off. ---------- */
const ORBN_ON = process.env.ORBN_ON !== '0', ORBN_MAXPREM = +process.env.ORBN_MAXPREM || 150;
async function orbnLook() {
  const r = P.rec; if (!ORBN_ON || !r || r.shut || !marketOpen(Date.now())) return;
  r.orbnk = r.orbnk || { open: [], trades: [], pnl: 0, done: {} };
  for (const s of CFG.syms) {
    const o = orb15Sig(s); if (!o || o.incomplete || !o.sig || r.orbnk.done[s]) continue;
    const sig = o.sig, inf = Object.assign({}, P.info[s], { bar: o.bar }), lsig = Object.assign({}, sig, { trig: 'orbn' });
    r.orbnk.done[s] = true; // one per symbol per day, taken or skipped
    if (Date.now() - (inf.bar.t + 60000) > 150000) { logSignal(s, lsig, inf.bar.c, 'skipped', 'orbn signal was more than 2 minutes old when seen'); continue; }
    let pk; try { pk = await pickContract(s, sig.dir, inf.bar.c, ORBN_MAXPREM, 1); } catch (e) { pk = { why: 'could not load option data (' + ((e && e.code) || 'error') + ')' }; }
    if (pk.why) { logSignal(s, lsig, inf.bar.c, 'skipped', 'orbn: ' + pk.why); continue; }
    const risk = Math.abs(inf.bar.c - sig.stopPx);
    r.orbnk.open.push({ book: 'orbn', sym: s, dir: sig.dir, type: pk.type, strike: pk.strike, exp: pk.exp, inst: pk.inst, t0: Date.now(), sigT: inf.bar.t, entryAsk: pk.ask, entryBid: pk.bid, entryU: inf.bar.c, qAge: pk.qAge, stopU: sig.stopPx, tgtU: inf.bar.c + sig.dir * ORB_R * risk, riskU: Math.round(risk * 100) / 100, trig: 'orb5', orbV: '15', be: ORB_BE, peak: pk.bid, iv: pk.iv, delta: pk.delta, flatMin: 930 }); // trig 'orb5' only so exitReason() applies the identical, already validated ORB exit rules
    logSignal(s, lsig, inf.bar.c, 'entered', 'orbn (next expiry) ' + pk.type + ' ' + pk.strike + ' exp ' + pk.exp + ' @ ask $' + pk.ask.toFixed(2) + ', stop ' + sig.stopPx.toFixed(2) + ', target ' + (inf.bar.c + sig.dir * ORB_R * risk).toFixed(2));
  }
  saveRec();
}
async function manageOrbN(key = 'orbnk', tag = 'orbn') { // also manages ORB15-2 (key orb2k, tag orb2): same exits, own journal list
  const ob = P.rec && P.rec[key]; if (!ob || !ob.open.length) return;
  try {
    const qd = await rh('get_option_quotes', { instrument_ids: ob.open.map(x => x.inst) }), by = {};
    (qd.results || []).forEach(z => { if (z.quote) by[z.quote.instrument_id] = z.quote; });
    for (const p of ob.open.slice()) {
      const q = by[p.inst]; if (!q) continue; const bid = +q.bid_price; if (!(bid >= 0)) continue;
      if (!p.manual && q.updated_at && Date.now() - Date.parse(q.updated_at) > 180000) continue;
      p.peak = Math.max(p.peak || 0, bid); p.live = { bid, ask: +q.ask_price, t: Date.now(), age: q.updated_at ? Date.now() - Date.parse(q.updated_at) : null }; try { OL.note(P.rec && P.rec.day, p, bid, +q.ask_price); } catch (e) {} // open-position price log, logging only (openlog.js)
      if (p.be && !p.beT) { for (const x of (P.bars[p.sym] || [])) { if (x.t <= p.sigT) continue; if (p.dir > 0 ? x.l <= p.stopU : x.h >= p.stopU) break; if (p.dir * ((p.dir > 0 ? x.h : x.l) - p.entryU) >= p.be * p.riskU) { p.stopU = p.entryU; p.beT = x.t; break; } } }
      const reason = p.manual ? 'manual' : exitReason(p, {}, bid, P.info[p.sym], P.bars[p.sym]);
      if (reason) {
        const pnl = Math.round((bid - p.entryAsk) * 10000) / 100;
        ob.trades.push({ book: tag, sym: p.sym, type: p.type, strike: p.strike, exp: p.exp, entryT: iso(p.t0), entryAsk: p.entryAsk, entryBid: p.entryBid, exitT: iso(Date.now()), exitBid: bid, exitAsk: p.live.ask, spreadIn: Math.round((p.entryAsk - p.entryBid) * 100) / 100, spreadOut: Math.round((p.live.ask - bid) * 100) / 100, delta: p.delta, iv: p.iv, pnl, peakBid: p.peak, reason: reason === 'stop' && p.beT ? 'breakeven' : reason, trig: tag, model: p.model, vwap: p.vwap, brkVol: p.brkVol, orVol: p.orVol, inst: p.inst, orbV: p.orbV, qty: 1, entryU: p.entryU, stopU: p.stopU, tgtU: p.tgtU, riskU: p.riskU, entryQAge: p.qAge, exitQAge: p.live.age });
        ob.pnl = Math.round((ob.pnl + pnl) * 100) / 100; ob.open = ob.open.filter(x => x !== p);
      }
    }
    saveRec();
  } catch (e) { /* never disturb any other book */ }
}
/* ORB15-2 (James 2026-12-10: "let's skip and just add this as ORB15-2 for live paper book today", then "i want all the slides rules in it, retest, no matter what"; TsugiTrades 15Min ORB slides). UNTESTED, forward paper only: the bt65 study was skipped at his request. Six entry models from the slides, each at most once per symbol per day (taken or skipped): MOMENTUM (ORB15 15-minute first break) and MOMENTUM5 (first 5-minute break), each only on the right side of session VWAP, by 10:30 ET, with volume; RETEST_AM and RETEST_PM (after lunch, over-extended) of the broken edge; SWEEP flip (sweep one side, recover with a reversal candle, break the other); REJECTION wick at an edge. Definitions and numbers are in src/orb15b.js (the slides have none, the numbers are Claude's). Exits are ORB15's (stop per model, 1.25R target, +0.5R break-even, 15:30 flat). Same-day option, 1 contract per entry, SIMULATED fills (buy ask, sell bid, no midpoint offer). Own journal list r.orb2k (trades carry model); not counted in or blocked by the correlation cap; never touches another book. ORB2_ON=0 turns it off. */
const ORB2_ON = process.env.ORB2_ON !== '0';
async function orb2Look() {
  const r = P.rec; if (!ORB2_ON || !r || r.shut || !marketOpen(Date.now())) return;
  r.orb2k = r.orb2k || { open: [], trades: [], pnl: 0, done: {} };
  for (const s of CFG.syms) {
    const today = (P.bars[s] || []).filter(b => b.day === nowET().day), o = Orb15.find(today), list = [];
    if (o && !o.incomplete && o.sig) { const f = Orb15B.check(today, o); list.push({ model: 'momentum', sig: o.sig, bar: o.bar, f, why: f.ok ? null : f.why }); }
    for (const m of Object.keys(Orb15B.models)) { let c = null; try { c = Orb15B.models[m](today); } catch (e) { P.orb2Err = m + ': ' + String(e && e.message || e).slice(0, 100); } if (c) list.push({ model: m, sig: { dir: c.dir, trig: 'orb2', stopPx: c.stopPx }, bar: c.bar, f: c, why: c.why || null }); }
    for (const c of list) {
      const dk = s + ':' + c.model; if (r.orb2k.done[dk]) continue;
      const sig = c.sig, inf = Object.assign({}, P.info[s], { bar: c.bar }), lsig = Object.assign({}, sig, { trig: 'orb2' });
      r.orb2k.done[dk] = true; // one per symbol per model per day, taken or skipped
      if (c.why) { logSignal(s, lsig, inf.bar.c, 'skipped', 'orb15-2 ' + c.model + ': ' + c.why); continue; }
      if (Date.now() - (inf.bar.t + 60000) > 150000) { logSignal(s, lsig, inf.bar.c, 'skipped', 'orb15-2 ' + c.model + ' signal was more than 2 minutes old when seen'); continue; }
      const risk = Math.abs(inf.bar.c - sig.stopPx); if (!(risk > 0.0001 * inf.bar.c) || (sig.dir > 0 ? sig.stopPx >= inf.bar.c : sig.stopPx <= inf.bar.c)) { logSignal(s, lsig, inf.bar.c, 'skipped', 'orb15-2 ' + c.model + ': no usable stop distance'); continue; }
      let pk; try { pk = await pickContract(s, sig.dir, inf.bar.c, Infinity /* James 2026-12-10: no $ caps on bots while paper testing */); } catch (e) { pk = { why: 'could not load option data (' + ((e && e.code) || 'error') + ')' }; }
      if (pk.why) { logSignal(s, lsig, inf.bar.c, 'skipped', 'orb15-2 ' + c.model + ': ' + pk.why); continue; }
      r.orb2k.open.push({ book: 'orb2', model: c.model, sym: s, dir: sig.dir, type: pk.type, strike: pk.strike, exp: pk.exp, inst: pk.inst, t0: Date.now(), sigT: inf.bar.t, entryAsk: pk.ask, entryBid: pk.bid, entryU: inf.bar.c, qAge: pk.qAge, stopU: sig.stopPx, tgtU: inf.bar.c + sig.dir * ORB_R * risk, riskU: Math.round(risk * 100) / 100, trig: 'orb5', orbV: '15', be: ORB_BE, peak: pk.bid, iv: pk.iv, delta: pk.delta, flatMin: 930, vwap: c.f.vwap, brkVol: c.f.brkVol, orVol: c.f.orVol }); // trig 'orb5' only so exitReason() applies the identical, already validated ORB exit rules
      logSignal(s, lsig, inf.bar.c, 'entered', 'orb15-2 ' + c.model + ' ' + pk.type + ' ' + pk.strike + ' exp ' + pk.exp + ' @ ask $' + pk.ask.toFixed(2) + ', stop ' + sig.stopPx.toFixed(2) + ', target ' + (inf.bar.c + sig.dir * ORB_R * risk).toFixed(2));
    }
  }
  saveRec();
}
/* ORBN-END */
/* GAMMA FADE (GFD) paper book (James 2026-12-10: "yes, go. make sure and build it out for trading today with a scoreboard included"; spec docs/gamma-fade-spec.md; method of @sniperprosystem: gamma-exposure walls plus an overbought/oversold reversal signal). UNTESTED, forward paper only, SIMULATED fills (buy at the ask, sell at the bid), no broker order of any kind.
   SPY and QQQ, 1 contract, same-day option about $1 in the money, premium up to $400, bid-ask at most 2 cents (the Gamma switch's contract pick). Walls: the first reading of the day, frozen in the journal (gex walls, else the open-interest walls). Signal: src/gamma_fade.js (touch of a wall, 2-minute rejection candle, RSI 60/40 stand-in, VWAP day filter). One entry per wall per day, one open per symbol, 9:45-15:00 ET.
   Exits on the option price: +30% sell, -20% stop, once up 10% never give back below +5%, flat 15:30. Pause: at -$500 total, or an average below zero after 100 trades (kv gfdstate). Not counted in or blocked by the correlation cap; never touches another book. GFD_ON=0 turns it off. */
const GFD_ON = process.env.GFD_ON !== '0', GFD = Object.freeze({ FIRST: 585, LAST: 900, FLAT: 930, TGT: 0.30, STOP: 0.20, ARM: 0.10, FLOOR: 0.05, PREM: 400, ITM: 1, SPREAD: 0.02, PAUSE_USD: -500, PAUSE_N: 100, SYMS: ['SPY', 'QQQ'] });
const gfdBook = r => r.gfdk = r.gfdk || { open: [], trades: [], pnl: 0, done: {}, seen: {}, lv: {}, lastWhy: {} };
const wallPx = w => +(w && typeof w === 'object' ? w.strike : w);
function gfdLevels(r, s, day) {
  const k = gfdBook(r); if (k.lv[s]) return k.lv[s];
  const g = P.lvxSt && P.lvxSt[s] && P.lvxSt[s].gex; let cw = NaN, pw = NaN, src = '';
  if (g && Engine.et(g.asOf).day === day) { cw = wallPx(g.callWall); pw = wallPx(g.putWall); src = 'gex'; }
  if (!(cw > 0) && !(pw > 0)) { const o = P.oid && P.oid.day === day && P.oid.rec && P.oid.rec[s] && P.oid.rec[s].all; if (o) { cw = wallPx(o.callWall); pw = wallPx(o.putWall); src = 'oi'; } }
  if (!(cw > 0) && !(pw > 0)) return null;
  return k.lv[s] = { callWall: cw > 0 ? cw : null, putWall: pw > 0 ? pw : null, src, t: Date.now() };
}
async function gfdState() { if (!P.gfdSt) { const v = await kget('gfdstate'); P.gfdSt = (v && typeof v.n === 'number') ? v : { n: 0, pnl: 0, paused: '' }; } return P.gfdSt; }
async function gfdLook() {
  const r = P.rec; if (!GFD_ON || !r || r.shut || !marketOpen(Date.now())) return;
  const e = nowET(); if (e.min < GFD.FIRST || e.min > GFD.LAST) return; const st = await gfdState(); if (st.paused) return; const k = gfdBook(r);
  for (const s of GFD.SYMS) {
    const lv = gfdLevels(r, s, e.day); if (!lv) continue;
    const res = GFade.check(P.bars[s] || [], lv, Date.now()); if (!res.candle || k.seen[s] === res.candle.t) continue; k.seen[s] = res.candle.t; // each finished candle is judged once
    for (const c of res.cands) {
      const dk = s + ':' + c.level, lsig = { dir: c.dir, trig: 'gfd' }, head = 'gamma fade ' + c.level + ' wall ' + c.wall.toFixed(2) + ': ', px = c.candle.c; if (k.done[dk]) continue;
      const skip = why => { if (k.lastWhy[dk] !== why) { k.lastWhy[dk] = why; logSignal(s, lsig, px, 'skipped', head + why); } };
      if (c.why) { skip(c.why); continue; }
      if (Date.now() - (c.candle.t + 120000) > 150000) { skip('signal was more than 2 minutes old when seen'); continue; }
      if (k.open.some(p => p.sym === s)) { skip('already in a ' + s + ' trade'); continue; }
      let pk; try { pk = await pickContract(s, c.dir, px - c.dir * GFD.ITM, Infinity, 0); } catch (err) { pk = { why: 'could not load option data (' + ((err && err.code) || 'error') + ')' }; }
      if (pk.why) { skip(pk.why); continue; }
      if (pk.ask - pk.bid > GFD.SPREAD + 1e-9) { skip('bid-ask over 2 cents'); continue; }
      k.done[dk] = true; // one entry per wall per day
      k.open.push({ book: 'gfd', sym: s, dir: c.dir, level: c.level, wall: c.wall, rsi: c.rsi, rsiExt: c.rsiExt, crosses: c.crosses, type: pk.type, strike: pk.strike, exp: pk.exp, inst: pk.inst, t0: Date.now(), sigT: c.candle.t, entryAsk: pk.ask, entryBid: pk.bid, entryU: px, qAge: pk.qAge, peak: pk.bid, iv: pk.iv, delta: pk.delta });
      logSignal(s, lsig, px, 'entered', head + 'RSI ' + c.rsiExt + ' turned to ' + c.rsi + ', ' + pk.type + ' ' + pk.strike + ' exp ' + pk.exp + ' @ ask $' + pk.ask.toFixed(2));
    }
  }
  saveRec();
}
async function manageGfd() {
  const k = P.rec && P.rec.gfdk; if (!k || !k.open.length) return;
  try {
    const qd = await rh('get_option_quotes', { instrument_ids: k.open.map(x => x.inst) }), by = {};
    (qd.results || []).forEach(z => { if (z.quote) by[z.quote.instrument_id] = z.quote; });
    for (const p of k.open.slice()) {
      const q = by[p.inst]; if (!q) continue; const bid = +q.bid_price; if (!(bid >= 0)) continue;
      if (!p.manual && q.updated_at && Date.now() - Date.parse(q.updated_at) > 180000) continue;
      p.peak = Math.max(p.peak || 0, bid); p.live = { bid, ask: +q.ask_price, t: Date.now(), age: q.updated_at ? Date.now() - Date.parse(q.updated_at) : null }; try { OL.note(P.rec && P.rec.day, p, bid, +q.ask_price); } catch (e) {}
      const g = (bid - p.entryAsk) / p.entryAsk, reason = nowET().min >= GFD.FLAT ? 'eod' : g >= GFD.TGT ? 'target' : g <= -GFD.STOP ? 'stop' : (p.peak >= p.entryAsk * (1 + GFD.ARM) && bid <= p.entryAsk * (1 + GFD.FLOOR)) ? 'floor' : '';
      if (!reason) continue;
      const pnl = Math.round((bid - p.entryAsk) * 10000) / 100;
      k.trades.push({ book: 'gfd', sym: p.sym, type: p.type, strike: p.strike, exp: p.exp, entryT: iso(p.t0), entryAsk: p.entryAsk, entryBid: p.entryBid, exitT: iso(Date.now()), exitBid: bid, exitAsk: p.live.ask, spreadIn: Math.round((p.entryAsk - p.entryBid) * 100) / 100, spreadOut: Math.round((p.live.ask - bid) * 100) / 100, delta: p.delta, iv: p.iv, pnl, peakBid: p.peak, reason, trig: 'gfd', model: 'fade', level: p.level, wall: p.wall, rsi: p.rsi, rsiExt: p.rsiExt, crosses: p.crosses, inst: p.inst, qty: 1, entryU: p.entryU, entryQAge: p.qAge, exitQAge: p.live.age });
      k.pnl = Math.round((k.pnl + pnl) * 100) / 100; k.open = k.open.filter(x => x !== p);
      const st = await gfdState(); st.n++; st.pnl = Math.round((st.pnl + pnl) * 100) / 100; /* total-loss pause removed James 2026-12-10 (paper testing); n and pnl still counted */ kset('gfdstate', st).catch(() => {});
    }
    saveRec();
  } catch (err) { /* never disturb any other book */ }
}
/* ORBN-END-2 */
/* ---------- Call credit spread paper book (CSK). James approved 2026-11-11 after studies bt6/bt7 on real option prices: selling same-day call spreads from 11:00 ET on SPY and QQQ and HOLDING TO THE CLOSE was positive in both the tuning and the locked period on both symbols ($2 wide about +$4 to +$5 per spread per day at $0.01 per leg slippage, about 87-90% winners, worst day about -$200); closing at 15:30 lost and an underlying stop gave up most of the profit. The open question is the real bid/ask cost, so this book records live quotes. One spread per symbol per day: at 11:00 ET sell the call nearest 0.45% above the price and buy the call $2 higher (same-day expiry). Paper fill at the NATURAL price (sell at the bid, buy at the ask); the mid is recorded too. Held to the close and settled on the last price (capped at the width). It also records, without acting on them, the cost to close at 15:30 ET and when the price first closes above the short strike. Assignment and early-close risks at a real broker are NOT modeled. CSK_ON=0 turns it off. ---------- */
const CSK_ON = process.env.CSK_ON !== '0', CSK = { syms: (process.env.CSK_SYMS || 'SPY,QQQ').split(',').map(x => x.trim().toUpperCase()).filter(Boolean), pct: +process.env.CSK_PCT || 0.0045, width: +process.env.CSK_WIDTH || 2, min: +process.env.CSK_MIN || 660, stop: process.env.CSK_STOP === '0' ? 0 : (+process.env.CSK_STOP || 3) };
/* CSK2 (James approved 2026-11-20: "put that second one in live asap"): a SECOND entry window for the same call-spread rules (same 0.45% OTM short strike, $2 width, 3x stop, natural fills, correlation cap), default 12:30 ET (min 750), one spread per symbol per slot. UNTESTED hypothesis (no backtest of this entry time yet; see docs/STRATEGY_REGISTRY.md). Slot 1 keeps its original done-key (sym) so it is unchanged. CSK2_ON=0 turns the second slot off; CSK2_MIN moves it. */
const CSK2 = { on: process.env.CSK2_ON !== '0', min: +process.env.CSK2_MIN || 750 };
function cskSlot(min) { if (min >= CSK.min && min < CSK.min + 20) return { n: 1, tag: '' }; if (CSK2.on && min >= CSK2.min && min < CSK2.min + 20) return { n: 2, tag: '@2' }; return null; }
async function cskQuotes(ids) { const qd = await rh('get_option_quotes', { instrument_ids: ids }), by = {}; (qd.results || []).forEach(z => { if (z.quote) by[z.quote.instrument_id] = z.quote; }); return by; }
async function cskLook() {
  const r = P.rec; if (!CSK_ON || !r || r.shut || r.cskOff || !marketOpen(Date.now())) return; // r.cskOff = James's per-day CSK switch (2026-11-25): OFF stops new auto entries only, open spreads are still managed
  r.csk = r.csk ||{ open: [], trades: [], pnl: 0, done: {} };
  const e = nowET(), slot = cskSlot(e.min); if (!slot) return;
  for (const s of CSK.syms) {
    const dk = s + slot.tag; if (r.csk.done[dk]) continue; const inf = P.info[s]; if (!inf || !inf.bar) continue;
    r.csk.done[dk] = true; const px = inf.bar.c, fake = { dir: -1, trig: 'cspread' };
    try {
      const ch = await getChain(s), today = e.day; if (!ch.dates.includes(today)) { logSignal(s, fake, px, 'skipped', 'call spread: no same-day expiry'); continue; }
      const list = (await getInst(ch, today, 'call')).slice().sort((a, b) => a.strike - b.strike), want = px * (1 + CSK.pct);
      const sh = list.filter(x => x.strike >= px + 0.5).sort((a, b) => Math.abs(a.strike - want) - Math.abs(b.strike - want))[0], lg = sh && list.find(x => Math.abs(x.strike - (sh.strike + CSK.width)) < 0.01);
      if (!sh || !lg) { logSignal(s, fake, px, 'skipped', 'call spread: strikes not listed'); continue; }
      const q = await cskQuotes([sh.id, lg.id]), a = q[sh.id], b = q[lg.id];
      if (!a || !b) { logSignal(s, fake, px, 'skipped', 'call spread: no quotes'); continue; }
      const age = Math.max(Date.now() - Date.parse(a.updated_at || 0), Date.now() - Date.parse(b.updated_at || 0));
      if (age > 180000) { slog('quote_check', { sym: s, book: 'csk', exp: today, ageS: Math.round(age / 1000), result: 'stale' }); logSignal(s, fake, px, 'skipped', 'call spread: quotes are stale'); continue; }
      const sB = +a.bid_price, sA = +a.ask_price, lB = +b.bid_price, lA = +b.ask_price, nat = Math.round((sB - lA) * 100) / 100, mid = Math.round(((sB + sA) / 2 - (lB + lA) / 2) * 1000) / 1000;
      if (!(nat >= 0.03)) { logSignal(s, fake, px, 'skipped', 'call spread: credit under 3 cents at the bid/ask (' + nat.toFixed(2) + ', mid ' + mid.toFixed(2) + ')'); continue; }
      const width = lg.strike - sh.strike, addRisk = Math.max(0, width * 100 - nat * 100);
      /* SPY/QQQ open-risk cap removed for bots, James 2026-12-10 (paper testing) */
      r.csk.open.push({ sym: s, exp: today, ks: sh.strike, kl: lg.strike, instS: sh.id, instL: lg.id, t0: Date.now(), entryU: px, sBid: sB, sAsk: sA, lBid: lB, lAsk: lA, creditNat: nat, creditMid: mid, qAge: age, width, slot: slot.n });
      try { await cskRealEnter(r, r.csk.open[r.csk.open.length - 1]); } catch (err) { P.cskRealErr = String(err && err.message || err).slice(0, 120); }
      logSignal(s, fake, px, 'entered', 'sold call spread ' + sh.strike + '/' + lg.strike + ' exp ' + today + ' for $' + nat.toFixed(2) + ' at the bid/ask (mid $' + mid.toFixed(2) + ')');
    } catch (err) { logSignal(s, fake, px, 'skipped', 'call spread: could not load option data (' + ((err && err.code) || (err && err.message) || 'error') + ')'); }
  }
  saveRec();
}
/* LOGGING ONLY (James 2026-12-03: "yes, do the logging", after the CSK stop review). Saves each CSK spread's quote path while it is open, so the stops can be studied (how fast the spread value moved, whether the 3x trigger was a real move or a quote jump). One point at most about every 55 s, or when the natural close price moves 2 cents or the "mid at or above the stop multiple" flag flips; capped at 400 points. Point = [t ms, closeNat, closeMid, underlying, midOver3x]. On close the path goes to its own key cskpath:YYYY-MM-DD (not into the rec row). Nothing reads it: no entry, stop, exit, size or real-order code uses it. Every call is wrapped so a failure here cannot reach the book. */
let cskPathQ = Promise.resolve();
function cskPathPoint(p, nat, mid, u) {
  const now = Date.now(), pa = p.path = p.path || [], last = pa[pa.length - 1], over = CSK.stop && mid >= CSK.stop * Math.max(p.creditMid, 0.01) ? 1 : 0;
  if (pa.length >= 400) return;
  if (last && now - last[0] < 55000 && Math.abs(nat - last[1]) < 0.02 && over === last[4]) return;
  pa.push([now, nat, mid, u, over]);
}
function cskPathSave(p, tr) {
  const pa = p.path, day = P.rec && P.rec.day; if (!pa || !pa.length || !tr || !day) return;
  const row = { sym: tr.sym, slot: tr.slot, strike: tr.strike, kl: tr.kl, width: p.width, creditNat: tr.creditNat, creditMid: tr.creditMid, entryT: tr.entryT, exitT: tr.exitT, reason: tr.reason, pnl: tr.pnl, path: pa };
  cskPathQ = cskPathQ.then(async () => { try { const key = 'cskpath:' + day, cur = (await kget(key)) || { v: 1, day, fields: ['t_ms', 'closeNat', 'closeMid', 'underlying', 'midOverStop'], paths: [] }; cur.paths.push(row); await kset(key, cur); } catch (err) { /* logging only */ } });
}
function cskClose(p, costNat, costMid, u, reason) {
  const k = P.rec.csk, pnl = Math.round((p.creditNat - costNat) * 10000) / 100, pnlMid = Math.round((p.creditMid - costMid) * 10000) / 100;
  k.trades.push({ sym: p.sym, type: 'call spread', strike: p.ks, kl: p.kl, exp: p.exp, entryT: iso(p.t0), exitT: iso(Date.now()), entryU: p.entryU, closeU: u, creditNat: p.creditNat, creditMid: p.creditMid, sBid: p.sBid, sAsk: p.sAsk, lBid: p.lBid, lAsk: p.lAsk, closeNat: costNat, closeMid: costMid, pnl, pnlMid, reason, instS: p.instS, instL: p.instL, trig: 'cspread', qty: 1, slot: p.slot || 1, at330: p.at330 || null, ustop: p.ustop || null, pnl330: p.at330 ? Math.round((p.creditNat - p.at330.closeNat) * 10000) / 100 : null, pnlUstop: p.ustop ? Math.round((p.creditNat - p.ustop.closeNat) * 10000) / 100 : null });
  k.pnl = Math.round((k.pnl + pnl) * 100) / 100; k.open = k.open.filter(x => x !== p);
  try { cskPathSave(p, k.trades[k.trades.length - 1]); } catch (err) { /* logging only */ }
  try { cskRealOnClose(p, costNat, reason, /^expired/.test(reason), u); } catch (err) { P.cskRealErr = String(err && err.message || err).slice(0, 120); }
}
/* LOGGING ONLY (James 2026-12-02: "do whatever you think would improve our success rate"; no rule changed). After the close, every CSK trade that did NOT expire (3x stop or manual close) gets pnlHold = what the same spread would have made held to expiry at the natural credit, and holdU = the final price used. Same settle formula as the expiry branch of cskManage. Gives clean evidence on whether the 3x stop helps (see docs/knowledge/csk-review-2026-12-02.md). Nothing reads these fields. */
async function cskHoldFill(k) {
  const e = nowET(); if (e.min < 961 || marketOpen(Date.now()) || !P.rec) return;
  const need = k.trades.filter(t => t.pnlHold === undefined && !/^expired/.test(t.reason || '') && t.exp === P.rec.day && t.kl > t.strike && t.creditNat >= 0); if (!need.length) return;
  await ensureBars(Array.from(new Set(need.map(t => t.sym))));
  for (const t of need) { const bars = P.bars[t.sym], last = bars && bars.length ? bars[bars.length - 1].c : null; if (!(last > 0)) continue; const settle = Math.min(t.kl - t.strike, Math.max(0, last - t.strike)); t.pnlHold = Math.round((t.creditNat - settle) * 10000) / 100; t.holdU = last; }
  saveRec();
}
async function cskManage() {
  const k = P.rec && P.rec.csk; if (k) { try { await cskHoldFill(k); } catch (err) { /* logging only */ } }
  if (!k || !k.open.length) return;
  const e = nowET();
  try {
    if (e.min < 960 && marketOpen(Date.now())) {
      const q = await cskQuotes(k.open.flatMap(p => [p.instS, p.instL]));
      for (const p of k.open) {
        const a = q[p.instS], b = q[p.instL], u = P.info[p.sym] && P.info[p.sym].bar ? P.info[p.sym].bar.c : null; if (u !== null) p.lastU = u;
        if (a && b) { const nat = Math.round((+a.ask_price - +b.bid_price) * 100) / 100, mid = Math.round(((+a.bid_price + +a.ask_price) / 2 - (+b.bid_price + +b.ask_price) / 2) * 1000) / 1000, fresh = Math.max(Date.now() - Date.parse(a.updated_at || 0), Date.now() - Date.parse(b.updated_at || 0)) <= 180000; p.live = { closeNat: nat, closeMid: mid, t: Date.now(), u };
          try { cskPathPoint(p, nat, mid, u); } catch (err) { /* logging only */ }
          if (p.manual) { cskClose(p, nat, mid, u, 'manual close'); continue; } // James's manual close: buy back at the natural price (a real mirror order, if any, exits on its ladder)
          if (e.min >= 930 && !p.at330) p.at330 = { closeNat: nat, closeMid: mid, u, t: iso(Date.now()) };
          if (u !== null && u > p.ks && !p.ustop) p.ustop = { closeNat: nat, closeMid: mid, u, t: iso(Date.now()) };
          /* 3x STOP (James approved 2026-11-11 after study bt9: a 3x stop kept most of the hold-to-close average and cut the worst day from about -$200 to -$120/-$150; 2x and take-profit rules cost more than they saved). Fires only on two consecutive fresh reads with the MID (not the natural) at or above 3x the mid credit, so one wide quote cannot trigger it; the buy-back is filled at the natural price. CSK_STOP=0 turns it off; CSK_STOP=2.5 changes the multiple. */
          if (CSK.stop && fresh && mid >= CSK.stop * Math.max(p.creditMid, 0.01)) { p.stopHits = (p.stopHits || 0) + 1; } else p.stopHits = 0;
          if (CSK.stop && p.stopHits >= 2) { cskClose(p, nat, mid, u, 'stop ' + CSK.stop + 'x credit'); continue; } }
      }
    } else if (e.min >= 961) {
      try { await ensureBars(CSK.syms); } catch (err) {}
      for (const p of k.open.slice()) {
        const bars = P.bars[p.sym], last = bars && bars.length ? bars[bars.length - 1].c : p.lastU; if (last === null || last === undefined) continue;
        const settle = Math.min(p.width, Math.max(0, last - p.ks));
        cskClose(p, settle, settle, last, settle > 0 ? 'expired in the money' : 'expired worthless');
      }
    }
    saveRec();
  } catch (err) { P.cskErr = String(err && err.message || err).slice(0, 120); }
}
/* ORB CREDIT SPREAD (OCS) paper book (James 2026-12-11: "can you add this credit spread strategy" [@sniperprosystem reel], answers "Paper book now. also add if the price breaks below do the same but opposite", both directions, stop "test a few, pick by data"). UNTESTED, forward paper only; the backtest is owed (spec to freeze first). Rules in src/orb_cs.js: 9:30-10:30 range; first 1-minute close above the high sells a same-day put credit spread, below the low sells a call credit spread; short leg |delta| nearest 0.30, $1 wide; SPY only, one spread a day (the reel: "One trade and then we're done for the day"); break on a completed 2-minute candle (the reel's chart); entries 10:30-13:59 on regular 16:00-close days only; take profit when the mid is at or under half the mid credit on two fresh reads (bought back at the natural price); otherwise held to the close and settled like CSK. NO stop: candidate stops (back inside the range, 2x credit) are only logged on the trade. SIMULATED fills (sell at the bid, buy at the ask), no broker order of any kind. Own journal r.ocsk, own try/catch, not counted in or blocked by any other book. OCS_ON=0 turns entries off (open spreads are still managed). */
const OCS_ON = process.env.OCS_ON !== '0', OCS_SYMS = (process.env.OCS_SYMS || 'SPY').split(',').map(x => x.trim().toUpperCase()).filter(Boolean);
async function ocsLook() {
  const r = P.rec; if (!OCS_ON || !r || r.shut || !marketOpen(Date.now())) return;
  const k = r.ocsk = r.ocsk || { open: [], trades: [], pnl: 0, done: {} }, e = nowET(); if (e.min <= OCS.K.TO) return;
  for (const s of OCS_SYMS) {
    if (k.done[s]) continue;
    const today = (P.bars[s] || []).filter(b => b.day === e.day), sg = OCS.signal(today, e.min); if (!sg) continue;
    const fake = { dir: sg.dir || 0, trig: 'ocs' }, px = sg.bar ? sg.bar.c : (P.info[s] && P.info[s].bar ? P.info[s].bar.c : 0);
    if (sg.skip) { k.done[s] = true; logSignal(s, fake, px, 'skipped', 'orb credit spread: ' + sg.skip); continue; }
    if ((await autoCloseMin(e.day)) !== 960) { if (e.min > OCS.K.LAST) { k.done[s] = true; logSignal(s, fake, px, 'skipped', 'orb credit spread: not a regular 16:00 close day'); } continue; } // unknown calendar: retried next tick
    k.done[s] = true; const type = sg.dir > 0 ? 'put' : 'call', side = sg.dir > 0 ? 'put credit spread' : 'call credit spread';
    try {
      const ch = await getChain(s), today2 = e.day; if (!ch.dates.includes(today2)) { logSignal(s, fake, px, 'skipped', 'orb credit spread: no same-day expiry'); continue; }
      const list = await getInst(ch, today2, type), near = list.filter(x => sg.dir > 0 ? (x.strike < px && x.strike > px * 0.97) : (x.strike > px && x.strike < px * 1.03)).slice(0, 60);
      const q = near.length ? await cskQuotes(near.map(x => x.id)) : {}, Tyr = Math.max(960 - e.min - 1, 30) / (365 * 1440), dl = x => { const z = q[x.id]; if (!z) return NaN; const own = +z.delta; if (Number.isFinite(own) && own !== 0) return own; return OCS.impliedDelta(type, px, x.strike, (+z.bid_price + +z.ask_price) / 2, Tyr); }, sh = OCS.pickShort(near.map(x => ({ id: x.id, strike: x.strike, delta: dl(x) })), sg.dir, px);
      if (!sh) { logSignal(s, fake, px, 'skipped', 'orb credit spread: no ' + type + ' with a delta near 0.30'); continue; }
      const kl = OCS.longStrike(sh.strike, sg.dir), lg = list.find(x => Math.abs(x.strike - kl) < 0.01); if (!lg) { logSignal(s, fake, px, 'skipped', 'orb credit spread: long strike ' + kl + ' not listed'); continue; }
      const q2 = await cskQuotes([sh.id, lg.id]), a = q2[sh.id], b = q2[lg.id]; if (!a || !b) { logSignal(s, fake, px, 'skipped', 'orb credit spread: no quotes'); continue; }
      const age = Math.max(Date.now() - Date.parse(a.updated_at || 0), Date.now() - Date.parse(b.updated_at || 0)); if (age > 180000) { logSignal(s, fake, px, 'skipped', 'orb credit spread: quotes are stale'); continue; }
      const sB = +a.bid_price, sA = +a.ask_price, lB = +b.bid_price, lA = +b.ask_price, nat = Math.round((sB - lA) * 100) / 100, mid = Math.round(((sB + sA) / 2 - (lB + lA) / 2) * 1000) / 1000;
      if (!(nat >= 0.03)) { logSignal(s, fake, px, 'skipped', 'orb credit spread: credit under 3 cents at the bid/ask (' + nat.toFixed(2) + ')'); continue; }
      k.open.push({ book: 'ocs', sym: s, dir: sg.dir, type, exp: today2, ks: sh.strike, kl, instS: sh.id, instL: lg.id, delta: +a.delta || sh.delta, t0: Date.now(), sigT: sg.bar.t, entryU: px, hi: sg.rg.hi, lo: sg.rg.lo, sBid: sB, sAsk: sA, lBid: lB, lAsk: lA, creditNat: nat, creditMid: mid, width: OCS.K.WIDTH, qAge: age });
      logSignal(s, fake, px, 'entered', 'sold ' + side + ' ' + sh.strike + '/' + kl + ' (short delta ' + Math.abs(+sh.delta).toFixed(2) + ') for $' + nat.toFixed(2) + ' at the bid/ask after a break ' + (sg.dir > 0 ? 'above ' + sg.rg.hi : 'below ' + sg.rg.lo));
    } catch (err) { logSignal(s, fake, px, 'skipped', 'orb credit spread: could not load option data (' + ((err && err.code) || (err && err.message) || 'error') + ')'); }
  }
  saveRec();
}
function ocsClose(p, costNat, costMid, u, reason) {
  const k = P.rec.ocsk, pnl = Math.round((p.creditNat - costNat) * 10000) / 100, sv = x => x ? Object.assign({}, x, { pnl: Math.round((p.creditNat - x.closeNat) * 10000) / 100 }) : null;
  k.trades.push({ book: 'ocs', sym: p.sym, dir: p.dir, type: p.type + ' credit spread', strike: p.ks, kl: p.kl, exp: p.exp, delta: p.delta, entryT: iso(p.t0), exitT: iso(Date.now()), entryU: p.entryU, closeU: u, hi: p.hi, lo: p.lo, creditNat: p.creditNat, creditMid: p.creditMid, closeNat: costNat, closeMid: costMid, pnl, reason, instS: p.instS, instL: p.instL, trig: 'ocs', qty: 1, sInside: sv(p.sInside), s2x: sv(p.s2x) });
  k.pnl = Math.round((k.pnl + pnl) * 100) / 100; k.open = k.open.filter(x => x !== p);
}
async function ocsManage() {
  const k = P.rec && P.rec.ocsk; if (!k || !k.open.length) return;
  const e = nowET();
  if (e.min < 960 && marketOpen(Date.now())) {
    const q = await cskQuotes(k.open.flatMap(p => [p.instS, p.instL]));
    for (const p of k.open.slice()) {
      const a = q[p.instS], b = q[p.instL], u = P.info[p.sym] && P.info[p.sym].bar ? P.info[p.sym].bar.c : null; if (u !== null) p.lastU = u;
      if (!a || !b) continue;
      const nat = Math.round((+a.ask_price - +b.bid_price) * 100) / 100, mid = Math.round(((+a.bid_price + +a.ask_price) / 2 - (+b.bid_price + +b.ask_price) / 2) * 1000) / 1000, fresh = Math.max(Date.now() - Date.parse(a.updated_at || 0), Date.now() - Date.parse(b.updated_at || 0)) <= 180000;
      p.live = { closeNat: nat, closeMid: mid, t: Date.now(), u };
      if (u !== null) { try { OCS.shadowStops(p, u, nat, mid, iso(Date.now())); } catch (err) { /* logging only */ } }
      if (OCS.tpHit(p, mid, fresh)) ocsClose(p, nat, mid, u, 'take profit: 50% of the credit');
    }
  } else if (e.min >= 961) {
    try { await ensureBars(Array.from(new Set(k.open.map(p => p.sym)))); } catch (err) {}
    for (const p of k.open.slice()) {
      const bars = P.bars[p.sym], last = bars && bars.length ? bars[bars.length - 1].c : p.lastU; if (last === null || last === undefined) continue;
      const v = OCS.settle(p.dir, p.ks, p.width, last); ocsClose(p, v, v, last, v > 0 ? 'expired in the money' : 'expired worthless');
    }
  }
  saveRec();
}
/* ORB credit spread scoreboard payload (James 2026-12-10: "make sure and add scoreboard cards for any new book"). DISPLAY ONLY: reads r.ocsk, never writes. Open P&L = (credit - natural cost to close now) x 100, before fees. */
function ocsOut(r) {
  const k = (r && r.ocsk) || { open: [], trades: [], pnl: 0, done: {} }, e = nowET(), op = k.open || [], tr = k.trades || [], sigs = ((r && r.signals) || []).filter(x => x.trig === 'ocs'), leg = p => p.sym + ' ' + p.ks + '/' + p.kl + (p.dir > 0 ? 'P' : 'C');
  const syms = OCS_SYMS.map(s => { const o = op.find(p => p.sym === s), c = tr.filter(z => z.sym === s), last = sigs.filter(x => x.sym === s).slice(-1)[0], st = o ? 'in a spread' : c.length ? 'closed' : (k.done && k.done[s]) ? 'skipped' : e.min < 630 ? 'range forming until 10:30' : e.min > 839 ? 'window over' : 'watching for a break';
    return { sym: s, state: st, why: st === 'skipped' && last ? String(last.why || '').replace(/^orb credit spread: /, '').slice(0, 140) : '' }; });
  const state = !OCS_ON ? 'off' : (r && r.shut) ? 'stopped for today (' + r.shut + ')' : op.length ? 'in a spread' : !marketOpen(Date.now()) ? (e.min < 570 ? 'waits for the open' : 'market closed') : e.min < 630 ? 'range forming until 10:30' : e.min > 839 ? 'window over' : 'watching for a break';
  return { on: OCS_ON, state, pnl: k.pnl || 0, syms,
    open: op.map(p => { const c = p.live && Number.isFinite(p.live.closeNat) ? p.live.closeNat : null; return { sym: p.sym, desc: leg(p) + ' x1', credit: p.creditNat, cost: c, pl: c === null ? null : Math.round((p.creditNat - c) * 10000) / 100, delta: p.delta, t0: p.t0 }; }),
    closed: tr.map(t => ({ sym: t.sym, desc: t.sym + ' ' + t.strike + '/' + t.kl + (t.dir > 0 ? 'P' : 'C'), pnl: +t.pnl || 0, reason: t.reason || '', exitT: t.exitT || null })) };
}
/* GAMMA PIN FLY (GPF) paper book (James 2026-12-11: "do the same thing with this one" for the @sniperprosystem reel "One SPX trade at 1:30 PM. Then we walk away."; "I'm walking away so do it without my input"). UNTESTED (no historical open interest exists here to backtest the level), forward paper only. Rules in src/gamma_fly.js: from the first gamma reading taken at or after 13:30 ET, sell a same-day SPY iron butterfly centered on the Absolute Gamma strike (largest unsigned gamma x open interest, same-day expiry), wings GPF_WING (default $2); one a day; no profit target, no stop: held to the close and settled at SPY's last price. Regular 16:00-close days only; given up at 13:45 with a logged reason. SIMULATED fills (sell at the bid, buy at the ask), no broker order of any kind. Own journal r.gpfk, own try/catch, not counted in or blocked by any other book. GPF_ON=0 turns entries off (an open fly is still managed). */
const GPF_ON = process.env.GPF_ON !== '0', GPF_WING = +process.env.GPF_WING > 0 ? +process.env.GPF_WING : GPF.K.WING;
async function gpfLook() {
  const r = P.rec; if (!GPF_ON || !r || r.shut || !marketOpen(Date.now())) return;
  const e = nowET(); if (e.min < GPF.K.AT) return;
  const k = r.gpfk = r.gpfk || { open: [], trades: [], pnl: 0, done: {} }, s = 'SPY'; if (k.done[s]) return;
  const fake = { dir: 0, trig: 'gpf' }, px = P.info[s] && P.info[s].bar ? +P.info[s].bar.c : 0, skip = why => { k.done[s] = true; logSignal(s, fake, px, 'skipped', 'gamma pin fly: ' + why); saveRec(); };
  if ((await autoCloseMin(e.day)) !== 960) { if (e.min > GPF.K.LATE) skip('not a regular 16:00 close day'); return; } // unknown calendar: retried next tick
  const lv = GPF.level(P.lvxSt && P.lvxSt[s], px, Date.now(), e.day);
  if (!lv) { if (e.min > GPF.K.LATE) skip('no gamma reading from 13:30 on by 13:45 [' + GPF.why(P.lvxSt && P.lvxSt[s], px, Date.now(), e.day) + ']'); return; } // waits for the 13:30 gamma update
  k.done[s] = true; const K0 = lv.k, W = GPF_WING;
  try {
    const ch = await getChain(s); if (!ch.dates.includes(e.day)) return skip('no same-day expiry');
    const calls = await getInst(ch, e.day, 'call'), puts = await getInst(ch, e.day, 'put'), f = (l, x) => l.find(i => Math.abs(i.strike - x) < 0.01);
    const cS = f(calls, K0), pS = f(puts, K0), cL = f(calls, K0 + W), pL = f(puts, K0 - W); if (!cS || !pS || !cL || !pL) return skip('a leg of the ' + K0 + ' fly is not listed');
    const q = await cskQuotes([cS.id, pS.id, cL.id, pL.id]), a = q[cS.id], b = q[pS.id], c = q[cL.id], d = q[pL.id]; if (!a || !b || !c || !d) return skip('no quotes');
    const age = Math.max(...[a, b, c, d].map(x => Date.now() - Date.parse(x.updated_at || 0))); if (age > 180000) return skip('quotes are stale');
    const m = x => (+x.bid_price + +x.ask_price) / 2, nat = Math.round((+a.bid_price + +b.bid_price - +c.ask_price - +d.ask_price) * 100) / 100, mid = Math.round((m(a) + m(b) - m(c) - m(d)) * 1000) / 1000;
    if (!(nat >= 0.03 && nat < W)) return skip('credit ' + nat.toFixed(2) + ' at the bid/ask is not between 0.03 and the $' + W + ' wing');
    k.open.push({ book: 'gpf', sym: s, k: K0, kAll: lv.kAll, w: W, exp: e.day, ids: [cS.id, pS.id, cL.id, pL.id], t0: Date.now(), gexAt: lv.gexAt, entryU: px, creditNat: nat, creditMid: mid, qAge: age });
    logSignal(s, fake, px, 'entered', 'sold iron butterfly ' + (K0 - W) + '/' + K0 + '/' + (K0 + W) + ' at Absolute Gamma ' + K0 + ' for $' + nat.toFixed(2) + ' at the bid/ask (max loss $' + (W - nat).toFixed(2) + ')');
  } catch (err) { return skip('could not load option data (' + ((err && err.code) || (err && err.message) || 'error') + ')'); }
  saveRec();
}
function gpfClose(p, costNat, costMid, u, reason) {
  const k = P.rec.gpfk, pnl = Math.round((p.creditNat - costNat) * 10000) / 100;
  k.trades.push({ book: 'gpf', sym: p.sym, type: 'iron butterfly', strike: p.k, kAll: p.kAll, w: p.w, exp: p.exp, entryT: iso(p.t0), exitT: iso(Date.now()), entryU: p.entryU, closeU: u, creditNat: p.creditNat, creditMid: p.creditMid, closeNat: costNat, closeMid: costMid, pnl, reason, ids: p.ids, gexAt: p.gexAt, trig: 'gpf', qty: 1 });
  k.pnl = Math.round((k.pnl + pnl) * 100) / 100; k.open = k.open.filter(x => x !== p);
}
async function gpfManage() {
  const k = P.rec && P.rec.gpfk; if (!k || !k.open.length) return;
  const e = nowET();
  if (e.min < 960 && marketOpen(Date.now())) {
    const q = await cskQuotes(k.open.flatMap(p => p.ids)), m = x => (+x.bid_price + +x.ask_price) / 2;
    for (const p of k.open) {
      const [a, b, c, d] = p.ids.map(i => q[i]), u = P.info[p.sym] && P.info[p.sym].bar ? +P.info[p.sym].bar.c : null; if (u !== null) p.lastU = u;
      if (a && b && c && d) p.live = { closeNat: Math.round((+a.ask_price + +b.ask_price - +c.bid_price - +d.bid_price) * 100) / 100, closeMid: Math.round((m(a) + m(b) - m(c) - m(d)) * 1000) / 1000, t: Date.now(), u };
    }
  } else if (e.min >= 961) {
    try { await ensureBars(Array.from(new Set(k.open.map(p => p.sym)))); } catch (err) {}
    for (const p of k.open.slice()) {
      const bars = P.bars[p.sym], last = bars && bars.length ? bars[bars.length - 1].c : p.lastU; if (last === null || last === undefined) continue;
      const v = Math.round(GPF.settle(p.k, p.w, last) * 100) / 100; gpfClose(p, v, v, last, v >= p.w ? 'expired at max loss' : v < p.creditNat ? 'expired near the pin' : 'expired away from the pin');
    }
  }
  saveRec();
}
/* Gamma pin fly scoreboard payload (James 2026-12-10: "make sure and add scoreboard cards for any new book"). DISPLAY ONLY: reads r.gpfk, never writes. Open P&L = (credit - natural cost to close now) x 100, before fees. */
function gpfOut(r) {
  const k = (r && r.gpfk) || { open: [], trades: [], pnl: 0, done: {} }, e = nowET(), op = k.open || [], tr = k.trades || [], last = ((r && r.signals) || []).filter(x => x.trig === 'gpf').slice(-1)[0], fly = (sym, kk, w) => sym + ' ' + (kk - w) + '/' + kk + '/' + (kk + w) + ' fly';
  const state = !GPF_ON ? 'off' : (r && r.shut) ? 'stopped for today (' + r.shut + ')' : op.length ? 'in a fly' : tr.length ? 'closed' : (k.done && k.done.SPY) ? 'skipped' + (last ? ' (' + String(last.why || '').replace(/^gamma pin fly: /, '').slice(0, 140) + ')' : '')
    : !marketOpen(Date.now()) ? (e.min < 570 ? 'waits for the open' : 'market closed') : e.min < GPF.K.AT ? 'waits for 1:30 PM' : e.min > GPF.K.LATE ? 'window over' : 'reading the 1:30 gamma level';
  return { on: GPF_ON, state, wing: GPF_WING, pnl: k.pnl || 0,
    open: op.map(p => { const c = p.live && Number.isFinite(p.live.closeNat) ? p.live.closeNat : null; return { sym: p.sym, desc: fly(p.sym, p.k, p.w) + ' x1', k: p.k, credit: p.creditNat, cost: c, pl: c === null ? null : Math.round((p.creditNat - c) * 10000) / 100, t0: p.t0 }; }),
    closed: tr.map(t => ({ sym: t.sym, desc: fly(t.sym, t.strike, t.w), pnl: +t.pnl || 0, reason: t.reason || '', exitT: t.exitT || null })) };
}
/* CSK-REAL-BEGIN. CSK real order path, Phase 1 (James approved 2026-11-20: "D1 - yes D2 - yes D3 - ok D4 - yes existing"; spec docs/csk-order-path-spec.md). Mirrors each SIMULATED CSK spread with a real multi-leg limit order on the Alpaca PAPER account (apTrade is hardcoded to the paper endpoint; no live key exists here). OFF unless CSK_REAL_ON=1. The simulated book still makes every entry/exit decision and is untouched; this only adds real orders, reconciles them against Alpaca once a minute (two consecutive mismatches halt new real orders for the day) and records slippage. CSK_REAL_QTY (default 1, hard max 5) lots; CSK_REAL_DAYLIMIT (default 540) = daily real-loss halt in $. D2: at 15:50 ET real spreads with the underlying at/above the short strike or within 0.10% of it are closed (real orders only; the simulated book still holds to expiry). */
const CSKO = require('./src/csk_orders.js');
const CSK_REAL_ON = process.env.CSK_REAL_ON === '1', CSK_REAL_QTY = Math.min(5, Math.max(1, Math.floor(+process.env.CSK_REAL_QTY || 1))), CSK_REAL_DAYLIMIT = +process.env.CSK_REAL_DAYLIMIT || 540;
const cskRealApi = { place: p => apTrade('POST', '/v2/orders', p), get: id => apTrade('GET', '/v2/orders/' + id + '?nested=true'), cancel: id => apTrade('DELETE', '/v2/orders/' + id), getByCid: cid => apTrade('GET', '/v2/orders:by_client_order_id?client_order_id=' + encodeURIComponent(cid)), openOrders: () => apTrade('GET', '/v2/orders?status=open&limit=100'), positions: () => apTrade('GET', '/v2/positions'), fills: day => apTrade('GET', '/v2/account/activities/FILL?date=' + day + '&page_size=100') };
function cskRealState(r) { r.cskreal = r.cskreal || { list: [], halted: false, haltWhy: '', lastRecon: 0, reconMiss: 0 }; return r.cskreal; }
function cskRealDayLoss(st) { return Math.round(st.list.reduce((a, x) => a + (+x.realPnl || 0), 0) * 100) / 100; }
async function cskRealEnter(r, p) {
  if (!CSK_REAL_ON || !p) return; const st = cskRealState(r), R = CSKO.newReal(p, { qty: CSK_REAL_QTY }, Date.now()); p.realId = R.id; if (st.list.some(x => x.id === R.id)) return;
  let bp = NaN; try { const a = await apTrade('GET', '/v2/account'); bp = +a.options_buying_power; } catch (e) {}
  const why = isFinite(bp) ? CSKO.riskCheck({ on: true, halted: st.halted, haltWhy: st.haltWhy, qty: R.qty, qtyMax: CSK_REAL_QTY, ks: p.ks, kl: p.kl, expShort: p.exp, expLong: p.exp, bp, maxLoss: p.width * 100 - p.creditNat * 100, dayLoss: cskRealDayLoss(st), dayLimit: CSK_REAL_DAYLIMIT }) : 'account read failed, no real order sent';
  let why2 = why; if (!why2) { const ov = CSKO.legOverlap(st.list, R); if (ov) why2 = 'legs overlap live real spread ' + ov + ' (Alpaca nets positions per contract); no real order sent'; }
  if (!why2) { const liveC = ['entering', 'open', 'exiting', 'exit_failed'], held = new Set(); ((r.cdrreal && r.cdrreal.list) || []).forEach(x => { if (liveC.includes(x.state)) [x.instSP, x.instSC, x.instLP, x.instLC].forEach(y => held.add(y)); }); const hit = [R.short, R.long].find(y => held.has(y)); if (hit) why2 = 'leg ' + hit + ' is held by a live real CDR condor (Alpaca nets positions per contract); no real order sent'; } // 2026-12-05 James: "yes, add the CSK overlap check too"
  if (why2) { R.state = 'blocked'; R.why = why2; } st.list.push(R);
}
function cskRealOnClose(p, costNat, reason, expired, u) {
  const st = P.rec && P.rec.cskreal, R = st && p.realId ? st.list.find(x => x.id === p.realId) : null; if (!R) return;
  if (expired) { CSKO.settleReal(R, costNat, Date.now()); R.settleU = u === undefined ? null : u; return; }
  if (/^(stop|manual)/.test(reason) && !CSKO.startExit(R, reason, costNat, Date.now()) && R.state === 'entering') R.pendingStop = { reason, costNat };
}
async function cskRealTick() {
  const r = P.rec, st = r && r.cskreal; if (!st || !st.list.length) return;
  const e = nowET(), ctx = { now: Date.now(), api: cskRealApi, cfg: { creditSign: -1 }, afterCutoff: e.min >= 955 }; let changed = false;
  for (const R of st.list) {
    if (R.state === 'open' && R.pendingStop) { CSKO.startExit(R, R.pendingStop.reason, R.pendingStop.costNat, ctx.now); R.pendingStop = null; changed = true; }
    if (R.state === 'open' && !R.preChecked && e.min >= 940 && e.min < 945) {
      const u = P.info[R.sym] && P.info[R.sym].bar ? P.info[R.sym].bar.c : null;
      if (!R.pc && u !== null) { // MEASUREMENT ONLY (James yes 2026-11-24): what the 15:40 look saw for EVERY spread, closed or left to expire, so the cost of the pre-close can be studied later. Changes no decision.
        let nat = null; try { const q0 = await cskQuotes([R.instS, R.instL]), a0 = q0[R.instS], b0 = q0[R.instL]; if (a0 && b0) nat = Math.round((+a0.ask_price - +b0.bid_price) * 100) / 100; } catch (err) {}
        R.pc = { t: new Date(ctx.now).toISOString(), min: e.min, u, ks: R.ks, belowStrikePct: Math.round((R.ks - u) / R.ks * 100000) / 1000, closeNat: nat, wouldClose: CSKO.preCloseDecision(u, R.ks, 0.001) }; changed = true;
      }
      if (CSKO.preCloseDecision(u, R.ks, 0.001)) { try { const q = await cskQuotes([R.instS, R.instL]), a = q[R.instS], b = q[R.instL]; if (a && b) { CSKO.startExit(R, 'pre-close D2 (short ' + R.ks + ', underlying ' + u + ')', Math.max(0.01, Math.round((+a.ask_price - +b.bid_price) * 100) / 100), ctx.now); R.preChecked = true; changed = true; } } catch (err) {} }
      else if (u !== null) { R.preChecked = true; changed = true; }
    }
    if ((R.state === 'expired' || R.state === 'closed') && !R.verified && (R.vt || 0) < 12 && e.min >= 962) { // true P&L from Alpaca's fills (catches broker auto-liquidation); the journal figure assumed expiry
      R.vt = (R.vt || 0) + 1; try { const bar = P.info[R.sym] && P.info[R.sym].bar, p = CSKO.pnlFromFills(R, await cskRealApi.fills(R.day), R.settleU !== null && R.settleU !== undefined ? R.settleU : (bar ? bar.c : null)); if (p !== null) { R.realPnlJournal = R.realPnl; R.realPnl = p; R.verified = true; changed = true; } } catch (err) {}
    }
    const was = R.state; let ev; try { ev = await CSKO.advance(R, ctx); } catch (err) { R.error = String(err && err.message || err).slice(0, 160); }
    if (ev || R.state !== was) { changed = true; if (ev) slog('csk_real', { id: R.id, ev, state: R.state, why: R.why || null }); }
  }
  if (Date.now() - (st.lastRecon || 0) >= 60000 && st.list.some(x => !['nofill', 'blocked'].includes(x.state))) {
    st.lastRecon = Date.now(); changed = true;
    try { const probs = CSKO.reconcile(st.list, await cskRealApi.openOrders(), await cskRealApi.positions()); if (probs.length) { st.reconMiss = (st.reconMiss || 0) + 1; st.lastProblems = probs.slice(0, 5); if (st.reconMiss >= 2 && !st.halted) { st.halted = true; st.haltWhy = probs.join('; ').slice(0, 300); } } else st.reconMiss = 0; } catch (err) {}
  }
  if (changed) saveRec();
}
function cskRealSummary(r) { const st = r && r.cskreal; return st ? { on: CSK_REAL_ON, qty: CSK_REAL_QTY, halted: st.halted, haltWhy: st.haltWhy, dayLoss: cskRealDayLoss(st), problems: st.lastProblems || [], list: st.list.map(x => ({ id: x.id, state: x.state, why: x.why || null, credit: x.fillPx === undefined ? null : x.fillPx, slip: x.slip === undefined ? null : x.slip, pnl: x.realPnl === undefined ? null : x.realPnl })) } : null; }
/* CSK-REAL-END */
/* ---------- Opening-range iron condor paper book (CDR). James shared a standalone, test-covered Python prototype
   (bot.py/test_bot.py) on 2026-11-12 and asked to add it; ported here as a new book so it runs on the same always-on
   server as everything else, journaled the same way, instead of a separate kept-awake local process. One difference
   from the prototype: this port uses SIMULATED fills (natural bid/ask, like CSK/ORB/X9/FP) rather than submitting real
   Alpaca paper orders -- consistent with how every other book started, and simpler for a strategy that has not yet
   been backtested on real 0DTE option prices (the prototype's own unit tests cover order-handling mechanics only, per
   its README, not profitability). One attempt per symbol per day: the first opening hour (9:30-10:30 ET) must look
   choppy -- a narrow range (0.15%-1% of the midpoint), crossed at least 3 times, with a rejection wick near both the
   top and bottom of the range -- then, 70-180 minutes after the open while price is still back in the middle half of
   that range, sell an iron condor (short strikes beyond the range by $0.50 or 10% of range width, whichever is
   larger) at the best credit/width ratio found among $1/$2/$3 wings. Exits: 50% profit target, a $140-per-trade stop,
   two consecutive completed 5-minute closes outside the range, or a time exit 70 minutes before the close. Per-trade
   risk is capped at $200 (including a $20 fee/slippage reserve) and the day's reserved risk (realized losses, not
   reduced by realized profits, plus open risk) is capped at $400; a $280 combined realized daily loss halts the book
   for the rest of the day. CDR_ON=0 turns it off. ---------- */
const CDRP = require('./src/cdr_pricing.js');
const CDR_ON = process.env.CDR_ON !== '0';
const CDR = {
  syms: (process.env.CDR_SYMS || 'SPY,QQQ').split(',').map(x => x.trim().toUpperCase()).filter(Boolean),
  fee: +process.env.CDR_FEE || 20, tradeMax: +process.env.CDR_TRADE_MAX || 200, dailyMax: +process.env.CDR_DAILY_MAX || 400,
  tradeStop: +process.env.CDR_TRADE_STOP || 140, dailyStop: +process.env.CDR_DAILY_STOP || 280,
  entryFrom: 640, entryTo: 750, timeExit: 890, // ET minutes since midnight: 70-180 min after the 9:30 open; time exit 70 min before the 16:00 close
};
function fiveMin(bars, fromMin, toMin) {
  const out = [];
  for (let m = fromMin; m < toMin; m += 5) {
    const g = bars.filter(b => b.min >= m && b.min < m + 5); if (g.length < 5) continue;
    out.push({ o: g[0].o, h: Math.max(...g.map(x => x.h)), l: Math.min(...g.map(x => x.l)), c: g[g.length - 1].c, min: m });
  }
  return out;
}
/* Generic N-minute aggregator that keeps every field Engine's indicators()/x9At/x9Exit need (t, v, day), unlike
   fiveMin() above which only keeps o/h/l/c/min for its own one caller (cdrManage). Buckets by wall-clock time, not
   by index, and only emits a bucket once it has all n of its 1-minute bars (never a partial/forming candle). Used
   by the X9 book (2026-11-13, James approved switching it to 5-minute candles after bt12 showed 1-minute whipsawing
   -- EMA9/VWAP need to be recomputed fresh on the aggregated OHLC, not just resampled from the 1-minute indicators,
   since a 9-period EMA means something different on 5-minute bars than on 1-minute ones). */
function aggBars(bars, n) {
  const ms = n * 60000, by = {};
  bars.forEach(b => { const k = Math.floor(b.t / ms) * ms; (by[k] = by[k] || []).push(b); });
  return Object.keys(by).map(Number).sort((a, b) => a - b).filter(k => by[k].length === n).map(k => {
    const g = by[k];
    return { t: k, o: g[0].o, h: Math.max.apply(null, g.map(x => x.h)), l: Math.min.apply(null, g.map(x => x.l)), c: g[g.length - 1].c, v: g.reduce((s, x) => s + (x.v || 0), 0), day: g[0].day, min: g[0].min };
  });
}
function cdrRangeSig(sym) {
  const bars = P.bars[sym]; if (!bars || !bars.length) return null;
  const e = nowET(), today = bars.filter(b => b.day === e.day);
  const five = fiveMin(today, 570, 630); if (five.length !== 12) return null; // needs all 12 completed 5-min bars of the opening hour
  const low = Math.min(...five.map(b => b.l)), high = Math.max(...five.map(b => b.h)), mid = (low + high) / 2, width = high - low;
  if (!(width / mid >= 0.0015 && width / mid <= 0.01)) return null;
  const closes = five.map(b => b.c); let crosses = 0;
  for (let i = 1; i < closes.length; i++) if ((closes[i - 1] < mid) !== (closes[i] < mid)) crosses++;
  const rejHigh = five.some(b => b.h >= high - width * 0.15 && b.c < high - width * 0.25);
  const rejLow = five.some(b => b.l <= low + width * 0.15 && b.c > low + width * 0.25);
  if (crosses < 3 || !rejHigh || !rejLow) return null;
  const post = today.filter(b => b.min >= 630); if (!post.length) return null; // need at least one bar after the opening hour
  if (post.some(b => b.c < low || b.c > high)) return null; // an earlier breakout invalidates the day
  const last = post[post.length - 1];
  if (!(last.c >= low + width * 0.25 && last.c <= high - width * 0.25)) return null; // must currently be back in the middle half
  return { low, high, width };
}
async function cdrSelect(sym, bounds) {
  const e = nowET(), today = e.day, { low, high } = bounds, padding = Math.max(0.5, (high - low) * 0.1);
  const ch = await getChain(sym); if (!ch.dates.includes(today)) return { why: 'no same-day expiry' };
  const puts = await getInst(ch, today, 'put'), calls = await getInst(ch, today, 'call');
  const pCand = puts.filter(x => x.strike < low - padding).sort((a, b) => b.strike - a.strike).slice(0, 5);
  const cCand = calls.filter(x => x.strike > high + padding).sort((a, b) => a.strike - b.strike).slice(0, 5);
  if (!pCand.length || !cCand.length) return { why: 'no strikes listed beyond the range' };
  const byStrike = (list, k) => list.find(x => Math.abs(x.strike - k) < 0.01);
  const need = new Set();
  pCand.forEach(p => { need.add(p.id); [1, 2, 3].forEach(w => { const lp = byStrike(puts, p.strike - w); if (lp) need.add(lp.id); }); });
  cCand.forEach(c => { need.add(c.id); [1, 2, 3].forEach(w => { const lc = byStrike(calls, c.strike + w); if (lc) need.add(lc.id); }); });
  const q = await cskQuotes([...need]);
  const fresh = id => CDRP.quotesFreshForEntry(q, [id], Date.now(), 180000);
  let best = null;
  for (const sp of pCand) for (const sc of cCand) for (const w of [1, 2, 3]) {
    const lp = byStrike(puts, sp.strike - w), lc = byStrike(calls, sc.strike + w); if (!lp || !lc) continue;
    if (![sp.id, lp.id, sc.id, lc.id].every(fresh)) continue;
    const legIds = { sp: sp.id, lp: lp.id, sc: sc.id, lc: lc.id }, credit = CDRP.entryCredit(q, legIds), creditMid = CDRP.entryCreditMid(q, legIds);
    const risk = (w - credit) * 100 + CDR.fee;
    if (!(credit >= 0.20 && credit < w && credit / w >= 0.20)) continue;
    const ratio = credit / w; if (!best || ratio > best.ratio) best = { shortPut: sp, longPut: lp, shortCall: sc, longCall: lc, width: w, credit, creditMid, risk, ratio };
  }
  return best || { why: 'no condor met the credit/risk thresholds' };
}
function cdrReserved(k) { return k.trades.reduce((s, t) => s + Math.max(0, -t.pnl + CDR.fee), 0) + k.open.reduce((s, p) => s + p.risk, 0); } // realized losses (+fee reserve), not reduced by realized profits, plus open risk
async function cdrLook() {
  const r = P.rec; if (!CDR_ON || !r || r.shut || !marketOpen(Date.now())) return;
  r.cdrk = r.cdrk || { open: [], trades: [], pnl: 0, done: {}, haltedToday: false };
  const k = r.cdrk, e = nowET(); if (k.haltedToday || e.min < CDR.entryFrom || e.min > CDR.entryTo) return;
  if ((await autoCloseMin(e.day)) !== 960) return; // 2026-12-05: entries only on a confirmed regular 16:00 close; the 14:50 time exit and the entry window assume it (an early-close day would run into the close). Unknown calendar = no entry, retried next tick.
  for (const s of CDR.syms) {
    if (k.done[s]) continue; const bars = P.bars[s]; if (!bars || !bars.length) continue;
    const bounds = cdrRangeSig(s); if (!bounds) continue;
    k.done[s] = true; // one attempt per symbol per day, taken or skipped
    const px = bars[bars.length - 1].c, fake = { dir: 0, trig: 'condor' };
    let pick; try { pick = await cdrSelect(s, bounds); } catch (err) { pick = { why: 'could not load option data (' + ((err && err.code) || 'error') + ')' }; }
    if (pick.why) { logSignal(s, fake, px, 'skipped', 'condor: ' + pick.why); continue; }
    /* $200 per-condor and $400 daily budget removed, James 2026-12-10 (paper testing) */
    
    if (AI_OVERLAY_ON) { const nowS = Date.now() / 1000; aiShadowLog(k, 'entry', s, { now: nowS, market_at: nowS, market_open: true, position_units: 0, position_revision: s + ':' + e.day, base_exit: false, entries_allowed: true, risk_budget_usd: Math.round((CDR.dailyMax - cdrReserved(k)) * 100) / 100, candidate: { id: s + '-' + e.day + '-' + pick.shortPut.strike, description: 'Iron condor ' + pick.longPut.strike + '/' + pick.shortPut.strike + '/' + pick.shortCall.strike + '/' + pick.longCall.strike + ' exp ' + e.day + ', $' + pick.width + ' wings, credit $' + pick.credit.toFixed(2) + ', max risk $' + pick.risk.toFixed(2), risk_usd: pick.risk }, facts: [{ id: 'range', observed_at: nowS, max_age_seconds: 300, text: s + ' opening-range bounds ' + bounds.low.toFixed(2) + '-' + bounds.high.toFixed(2) + ' (this book\'s chop filter already confirmed choppy); current price ' + px.toFixed(2) + ', position back in the middle half of the range (entry condition).' }, { id: 'candidate_math', observed_at: nowS, max_age_seconds: 300, text: 'Condor credit $' + pick.credit.toFixed(2) + ' on $' + pick.width + ' wings (' + (pick.ratio * 100).toFixed(0) + '% credit/width), max defined risk $' + pick.risk.toFixed(2) + '. No news feed is wired into this system; absence of a news fact does not mean no news exists.' }] }); }
    k.open.push({ sym: s, exp: e.day, low: bounds.low, high: bounds.high, width: pick.width, credit: pick.credit, risk: pick.risk,
      ksp: pick.shortPut.strike, klp: pick.longPut.strike, ksc: pick.shortCall.strike, klc: pick.longCall.strike,
      instSP: pick.shortPut.id, instLP: pick.longPut.id, instSC: pick.shortCall.id, instLC: pick.longCall.id, creditMid: pick.creditMid, t0: Date.now() });
    try { await cdrRealEnter(r, k.open[k.open.length - 1]); } catch (err) { P.cdrRealErr = String(err && err.message || err).slice(0, 120); }
    logSignal(s, fake, px, 'entered', 'condor ' + pick.longPut.strike + '/' + pick.shortPut.strike + '/' + pick.shortCall.strike + '/' + pick.longCall.strike + ' exp ' + e.day + ', $' + pick.width + ' wings, credit $' + pick.credit.toFixed(2) + ', budgeted risk $' + pick.risk.toFixed(2));
  }
  saveRec();
}
function cdrClose(p, debit, reason) {
  const k = P.rec.cdrk, pnl = Math.round((p.credit - debit) * 10000) / 100;
  k.trades.push({ sym: p.sym, type: 'condor', width: p.width, ksp: p.ksp, klp: p.klp, ksc: p.ksc, klc: p.klc, exp: p.exp, entryT: iso(p.t0), exitT: iso(Date.now()), credit: p.credit, closeDebit: debit, pnl, reason, instSP: p.instSP, instLP: p.instLP, instSC: p.instSC, instLC: p.instLC, trig: 'condor', qty: 1 });
  k.pnl = Math.round((k.pnl + pnl) * 100) / 100; k.open = k.open.filter(x => x !== p);
  try { cdrRealOnClose(p, debit, reason); } catch (err) { P.cdrRealErr = String(err && err.message || err).slice(0, 120); }
}
function cdrTimeExit(day) { const c = AUTO_CLOSE[day] && AUTO_CLOSE[day].min; return c ? Math.min(CDR.timeExit, c - 70) : CDR.timeExit; } // 70 minutes before the real close when the calendar is known (regular day: 14:50)
async function cdrManage() {
  const k = P.rec && P.rec.cdrk; if (!k) return;
  const dayLoss = k.trades.reduce((s, t) => s + Math.max(0, -t.pnl), 0); if (dayLoss >= CDR.dailyStop) k.haltedToday = true;
  if (!k.open.length) return;
  try {
    const q = await cskQuotes(k.open.flatMap(p => [p.instSP, p.instLP, p.instSC, p.instLC])), e = nowET();
    for (const p of k.open.slice()) {
      const ids = [p.instSP, p.instLP, p.instSC, p.instLC];
      const have = CDRP.quotesFreshForClose(q, p, Date.now(), 180000); // 2026-12-05 fix: the old close debit used entry-side prices (always <= 0, floored at 0.01), so every condor "hit the profit target" instantly
      const debit = have ? CDRP.closeDebit(q, p) : null;
      p.live = debit === null ? p.live : { closeDebit: debit, t: Date.now() };
      if (p.manual) { const dm = debit !== null ? debit : (p.live && p.live.closeDebit !== undefined ? p.live.closeDebit : null); if (dm !== null) { cdrClose(p, Math.min(p.width, dm), 'manual close'); continue; } if (!k.haltedToday && e.min < cdrTimeExit(e.day)) continue; } // manual close; with no quote at all it waits (instead of the automatic stale-quote exit at the full wing width) unless the halt or time exit is due anyway
      let reason = null;
      if (k.haltedToday) reason = 'daily halt';
      else if (e.min >= cdrTimeExit(e.day)) reason = 'time exit';
      else if (debit === null) reason = 'stale/missing quotes';
      else if ((debit - p.credit) * 100 + CDR.fee >= CDR.tradeStop) reason = 'trade stop';
      else if (debit <= p.credit * 0.5) reason = 'profit target';
      else {
        const bars5 = fiveMin((P.bars[p.sym] || []).filter(b => b.day === e.day), 570, 1440);
        if (bars5.length >= 2) { const last2 = bars5.slice(-2); if (last2.every(b => b.c > p.high) || last2.every(b => b.c < p.low)) reason = 'range break'; }
      }
      if (reason) { cdrClose(p, debit === null ? p.width : Math.min(p.width, debit), reason); continue; }
      // Shadow-only AI check, throttled to ~60s per position so it never runs faster than the script's own
      // recommended review cadence and never multiplies API cost with the main TICK_MS loop.
      if (AI_OVERLAY_ON && debit !== null && (!p.aiNext || Date.now() >= p.aiNext)) {
        p.aiNext = Date.now() + 60000;
        const nowS = Date.now() / 1000, pnlIfClosedNow = Math.round((p.credit - Math.min(p.width, debit)) * 10000) / 100;
        aiShadowLog(k, 'manage', p.sym, { now: nowS, market_at: nowS, market_open: true, position_units: 1, position_revision: p.sym + ':' + p.exp + ':' + p.t0, base_exit: false, entries_allowed: false, risk_budget_usd: 0, candidate: null, facts: [
          { id: 'position', observed_at: nowS, max_age_seconds: 300, text: 'Open condor ' + p.sym + ' ' + p.klp + '/' + p.ksp + '/' + p.ksc + '/' + p.klc + ', credit received $' + p.credit.toFixed(2) + ', range was ' + p.low.toFixed(2) + '-' + p.high.toFixed(2) + ', opened ' + iso(p.t0) + ', exp ' + p.exp + '.' },
          { id: 'quote', observed_at: nowS, max_age_seconds: 200, text: 'Current cost to close (debit) $' + debit.toFixed(2) + '; P&L if closed now $' + pnlIfClosedNow.toFixed(2) + '. Baseline rule has NOT fired (no stop/target/range-break/time-exit condition met this check).' },
          { id: 'time', observed_at: nowS, max_age_seconds: 200, text: 'ET minute ' + e.min + ' of ' + CDR.timeExit + ' (time-exit minute); daily halt is ' + (k.haltedToday ? 'ON' : 'off') + '.' },
        ] });
      }
    }
    saveRec();
  } catch (err) { P.cdrErr = String(err && err.message || err).slice(0, 120); }
}
/* CDR-REAL-BEGIN. CDR real order path (James 2026-12-05: "let's just move this from simulated only to live with paper money so we get a real idea of this trade"). Mirrors each SIMULATED condor with a real 4-leg mleg limit order on the Alpaca PAPER account (apTrade is hardcoded to the paper endpoint; no live key exists here). OFF unless CDR_REAL_ON=1. The simulated book still makes every entry/exit decision; this adds real orders, reconciles them against Alpaca once a minute (two consecutive mismatches halt new real orders for the day) and records slippage. Quantity is hard-capped at 1 in src/cdr_orders.js. CDR_REAL_DAYLIMIT (default = CDR_DAILY_STOP 280) = daily real-loss halt in $. A new real condor is blocked when any of its four contracts is held by another real-order book (CSK mirror, Sweep): Alpaca nets positions per contract. Only CDR yields; the other books' entry rules are unchanged. */
const CDRO = require('./src/cdr_orders.js');
const CDR_REAL_ON = process.env.CDR_REAL_ON === '1', CDR_REAL_DAYLIMIT = +process.env.CDR_REAL_DAYLIMIT || CDR.dailyStop;
function cdrRealState(r) { r.cdrreal = r.cdrreal || { list: [], halted: false, haltWhy: '', lastRecon: 0, reconMiss: 0 }; return r.cdrreal; }
function cdrRealDayLoss(st) { return Math.round(st.list.reduce((a, x) => a + (+x.realPnl || 0), 0) * 100) / 100; }
function cdrRealLiveSymbols(r) { // option contracts that other real-order books hold or are working right now
  const s = new Set(), live = ['entering', 'open', 'exiting', 'exit_failed'];
  ((r.cskreal && r.cskreal.list) || []).forEach(x => { if (live.includes(x.state)) { s.add(x.short); s.add(x.long); } });
  if (r.pos && r.pos.real && r.pos.inst) s.add(r.pos.inst);
  ((r.cdrreal && r.cdrreal.list) || []).forEach(x => { if (live.includes(x.state)) CDRO.legsOf(x).forEach(y => s.add(y)); });
  return s;
}
async function cdrRealEnter(r, p) {
  if (!CDR_REAL_ON || !p) return; const st = cdrRealState(r), R = CDRO.newReal(p, { qty: 1 }, Date.now()); p.realId = R.id; if (st.list.some(x => x.id === R.id)) return;
  let bp = NaN; try { const a = await apTrade('GET', '/v2/account'); bp = +a.options_buying_power; } catch (e) {}
  let cm = null; try { cm = await autoCloseMin(p.exp); } catch (e) {}
  const live = cdrRealLiveSymbols(r), ov = CDRO.legsOf(R).find(x => live.has(x)) || null;
  const why = isFinite(bp) ? CDRO.riskCheck({ on: true, halted: st.halted, haltWhy: st.haltWhy, qty: R.qty, qtyMax: 1, klp: p.klp, ksp: p.ksp, ksc: p.ksc, klc: p.klc, regularDay: cm === 960, bp, maxLoss: p.width * 100 - p.credit * 100, dayLoss: cdrRealDayLoss(st), dayLimit: CDR_REAL_DAYLIMIT, overlap: ov }) : 'account read failed, no real order sent';
  if (why) { R.state = 'blocked'; R.why = why; } st.list.push(R); saveRec();
}
function cdrRealOnClose(p, debit, reason) { // the simulated book just closed p: mirror it with a real close (or queue it if the real entry has not filled yet)
  const st = P.rec && P.rec.cdrreal, R = st && p.realId ? st.list.find(x => x.id === p.realId) : null; if (!R) return;
  const nat = (reason === 'stale/missing quotes' && p.live && Number.isFinite(p.live.closeDebit)) ? Math.min(p.width, p.live.closeDebit) : debit; // never start a real close ladder at the full wing width when a live debit is known
  if (!CDRO.startExit(R, reason, nat, Date.now()) && R.state === 'entering') R.pendingStop = { reason, nat };
}
async function cdrRealTick() {
  const r = P.rec, st = r && r.cdrreal; if (!st || !st.list.length) return;
  const e = nowET(), ctx = { now: Date.now(), api: cskRealApi, cfg: { creditSign: -1 }, afterCutoff: e.min >= 955 }; let changed = false;
  for (const R of st.list) {
    if (R.state === 'open' && R.pendingStop) { CDRO.startExit(R, R.pendingStop.reason, R.pendingStop.nat, ctx.now); R.pendingStop = null; changed = true; }
    if (R.state === 'closed' && !R.verified && (R.vt || 0) < 12 && e.min >= 962) { // true P&L from Alpaca's fills; null (unverified) if any leg is left unclosed
      R.vt = (R.vt || 0) + 1; try { const pn = CDRO.pnlFromFills(R, await cskRealApi.fills(R.day)); if (pn !== null) { R.realPnlJournal = R.realPnl; R.realPnl = pn; R.verified = true; changed = true; } } catch (err) {}
    }
    const was = R.state; let ev; try { ev = await CDRO.advance(R, ctx); } catch (err) { R.error = String(err && err.message || err).slice(0, 160); }
    if (ev || R.state !== was) { changed = true; if (ev) slog('cdr_real', { id: R.id, ev, state: R.state, why: R.why || null }); }
  }
  if (Date.now() - (st.lastRecon || 0) >= 60000 && st.list.some(x => !['nofill', 'blocked'].includes(x.state))) {
    st.lastRecon = Date.now(); changed = true;
    try { const probs = CDRO.reconcile(st.list, await cskRealApi.openOrders(), await cskRealApi.positions()); if (probs.length) { st.reconMiss = (st.reconMiss || 0) + 1; st.lastProblems = probs.slice(0, 5); if (st.reconMiss >= 2 && !st.halted) { st.halted = true; st.haltWhy = probs.join('; ').slice(0, 300); } } else st.reconMiss = 0; } catch (err) {}
  }
  if (changed) saveRec();
}
function cdrRealSummary(r) { const st = r && r.cdrreal; return st ? { on: CDR_REAL_ON, halted: st.halted, haltWhy: st.haltWhy, dayLoss: cdrRealDayLoss(st), problems: st.lastProblems || [], list: st.list.map(x => ({ id: x.id, state: x.state, why: x.why || null, credit: x.fillPx === undefined ? null : x.fillPx, slip: x.slip === undefined ? null : x.slip, pnl: x.realPnl === undefined ? null : x.realPnl })) } : { on: CDR_REAL_ON, list: [] }; }
/* CDR-REAL-END */
/* ---------- X9 paper book: EMA9 x VWAP crossover (reel shared by James 2026-11-11, "@austin.daytrades" via "@algo.jan"; the reviewer's backtest claimed 174 trades, 55.8% winners, profit factor 2.17, +200% in about 8 months; the original trader claimed +$215k in October 2026). Rules as shown: EMA9 crosses above VWAP -> buy a call; EMA9 crosses below VWAP -> buy a put; exit when a candle closes back through EMA9 against the trade, or at -30% on the premium; no take-profit shown. Added: an opposite cross also exits, flat before the close, same-day at-the-money contract, 1 contract, one position per symbol in this book, entries 9:45 to 15:30 ET. Runs as its own book (journal field x9k) so it never blocks the other books. X9_ON=0 disables.
   Candle size (2026-11-13): switched from 1-minute to 5-minute. This project's own backtest (bt12, study_x9.js) of this
   exact rule set never reproduced the reel's claimed 55.8%-win/2.17-PF track record on 1-minute candles -- QQQ came
   back 31% win / 0.87 profit factor (losing), SPY 34% win / 1.03 (roughly breakeven), and the live book was tracking
   that: 1 win in 9 trades over 2026-11-12/13, nearly every loss a real unrealized gain (peakBid > entryAsk) that fully
   reversed before the EMA-cross-back exit fired -- a whipsaw pattern, not a bug (the signal/exit functions are the
   same Engine code the backtest uses). bt12's 5-minute variant backtested meaningfully better (QQQ: 28% win but +4.81
   avg/trade, PF 1.16 vs 1min's -2.47/0.87; the cross-back ("level") exits specifically go from roughly breakeven to
   PF 3.0-3.3 on both symbols), so this switches live to match. X9_TF (minutes per candle, default 5) controls it;
   X9_TF=1 restores the original 1-minute behavior. EMA9/VWAP are recomputed fresh on the aggregated OHLC via
   aggBars()+Engine.simulate(...,true) rather than resampled from the 1-minute indicators, since a 9-period EMA means
   something different at 5-minute resolution than at 1-minute -- matching exactly how study_x9.js's own 5min backtest
   frame was built. ---------- */
const X9_ON = process.env.X9_ON !== '0', X9 = { syms: (process.env.X9_SYMS || '').split(',').map(x => x.trim().toUpperCase()).filter(Boolean), stopPct: +process.env.X9_STOP || 30, tf: +process.env.X9_TF || 5, trailArm: +process.env.X9_TRAIL_ARM || 25, trailGive: process.env.X9_TRAIL_GIVE === undefined ? 0.5 : +process.env.X9_TRAIL_GIVE,
  // bt22 FULL data (2026-11-13) showed the trailing stop above is the wrong exit for QQQ: a flat take-profit does better there (avg $9.14/trade, PF1.33 vs trail's $5.53/PF1.25), while SPY only works with the trailing stop (every flat TP level is negative on SPY). So these symbols use a flat take-profit instead of the trailing stop:
  tpSyms: (process.env.X9_TP_SYMS || 'QQQ').split(',').map(x => x.trim().toUpperCase()).filter(Boolean), tpPct: +process.env.X9_TP_PCT || 70 };
// Trailing stop (added 2026-11-13, bt22): James noticed a live position sitting at +$90 unrealized with
// nothing selling -- correct, by design, the exit logic below had no profit target at all, only a trend-
// reversal exit (level/reverse), a -30% stop, and EOD, so a big gain just rode until the signal itself
// reversed, which can give most of it back first. bt22 tested both a fixed take-profit (every level from
// 50-100% of entry premium made results WORSE on both SPY and QQQ -- X9's edge comes from rare big trend
// runs that a fixed cap kills) and a trailing stop (arms once unrealized gain hits X9_TRAIL_ARM%, exits if
// it then falls back to X9_TRAIL_GIVE fraction of its peak) -- the trailing version clearly helped both
// symbols (QQQ: 18%win/PF1.16 -> 42%win/PF1.43; SPY: 27%win/PF0.98 -> 45%win/PF1.01), so that's what's
// wired in below. X9_TRAIL_ARM=0 (or a very high number) effectively disables it.
function x9Bars(sym) { // today's/recent bars at X9's configured candle size, indicators freshly computed on that size
  const bars1 = P.bars[sym]; if (!bars1 || bars1.length < 20) return null;
  if (X9.tf <= 1) return bars1;
  const bars = aggBars(bars1, X9.tf); if (bars.length < 20) return null;
  Engine.simulate(bars, {}, true); // populates e9/vwap4/e50/atr on this aggregate in place; doesn't touch P.bars
  return bars;
}
async function x9Look() {
  const r = P.rec; if (!X9_ON || !r || r.shut || !marketOpen(Date.now())) return;
  r.x9k = r.x9k || { open: [], trades: [], pnl: 0 };
  const e = nowET(); if (e.min < 585 || e.min > 930) return;
  for (const s of (X9.syms.length ? X9.syms : CFG.syms)) {
    const bars = x9Bars(s); if (!bars) continue;
    const q = bars.length - 1, b = bars[q]; if (b.day !== e.day || r.x9k.open.some(p => p.sym === s)) continue;
    const sig = Engine.x9At(bars, q); if (!sig) continue;
    const id = s + ':' + b.t; if (r.x9k.last === id) continue; r.x9k.last = id;
    if (Date.now() - (b.t + X9.tf * 60000) > 150000) { logSignal(s, sig, b.c, 'skipped', 'x9 signal was more than 2 minutes old when seen'); continue; }
    let pk; try { pk = await pickContract(s, sig.dir, b.c, Infinity); } catch (err) { pk = { why: 'could not load option data (' + ((err && err.code) || 'error') + ')' }; }
    if (pk.why) { logSignal(s, sig, b.c, 'skipped', 'x9: ' + pk.why); continue; }
    /* bot open-risk cap removed James 2026-12-10 */
    r.x9k.open.push({ sym: s, dir: sig.dir, type: pk.type, strike: pk.strike, exp: pk.exp, inst: pk.inst, t0: Date.now(), sigT: b.t, entryAsk: pk.ask, entryBid: pk.bid, entryU: b.c, qAge: pk.qAge, e9: Math.round(b.e9 * 100) / 100, trig: 'x9', peak: pk.bid, iv: pk.iv, delta: pk.delta, flatMin: CFG.dte === 0 ? 935 : 950 });
    logSignal(s, sig, b.c, 'entered', 'x9 ' + pk.type + ' ' + pk.strike + ' exp ' + pk.exp + ' @ ask $' + pk.ask.toFixed(2) + ' (EMA9 ' + b.e9.toFixed(2) + ' crossed ' + (sig.dir > 0 ? 'above' : 'below') + ' VWAP(OHLC/4) ' + b.vwap4.toFixed(2) + ')');
  }
  saveRec();
}
async function x9Manage() {
  const k = P.rec && P.rec.x9k; if (!k || !k.open.length) return;
  try {
    const qd = await rh('get_option_quotes', { instrument_ids: k.open.map(x => x.inst) }), by = {};
    (qd.results || []).forEach(z => { if (z.quote) by[z.quote.instrument_id] = z.quote; });
    const e = nowET();
    for (const p of k.open.slice()) {
      const q = by[p.inst]; if (!q) continue; const bid = +q.bid_price; if (!(bid >= 0)) continue;
      if (!p.manual && q.updated_at && Date.now() - Date.parse(q.updated_at) > 180000) continue;
      p.peak = Math.max(p.peak || 0, bid); p.live = { bid, ask: +q.ask_price, t: Date.now(), age: q.updated_at ? Date.now() - Date.parse(q.updated_at) : null }; try { OL.note(P.rec && P.rec.day, p, bid, +q.ask_price); } catch (e) {} // open-position price log, logging only (openlog.js)
      const bars = x9Bars(p.sym), last = bars && bars.length ? bars[bars.length - 1] : null; let reason = ''; // same candle size as entry (x9Bars), so exits read the same EMA9/VWAP the entry signal used
      if (last && last.t > p.sigT) { if (Engine.x9Exit(last, p.dir)) reason = 'level'; else { const x = Engine.x9At(bars, bars.length - 1); if (x && x.dir === -p.dir) reason = 'reverse'; } }
      if (!reason && p.entryAsk > 0) {
        const curPct = (bid / p.entryAsk - 1) * 100;
        if (X9.tpSyms.includes(p.sym)) { // flat take-profit (bt22 full data): best for QQQ
          if (curPct >= X9.tpPct) reason = 'target';
        } else { // trailing stop on the premium (bt22): arm once up X9.trailArm%, exit if it gives back X9.trailGive of the peak -- best for SPY
          const peakPct = (p.peak / p.entryAsk - 1) * 100;
          if (peakPct >= X9.trailArm && curPct <= peakPct * (1 - X9.trailGive)) reason = 'trail';
        }
      }
      if (!reason && bid <= p.entryAsk * (1 - X9.stopPct / 100)) reason = 'premium stop';
      if (!reason && e.min >= p.flatMin) reason = 'eod';
      if (!reason && !marketOpen(Date.now())) reason = 'eod';
      if (p.manual) reason = 'manual';
      if (reason) {
        const pnl = Math.round((bid - p.entryAsk) * 10000) / 100;
        k.trades.push({ sym: p.sym, type: p.type, strike: p.strike, exp: p.exp, entryT: iso(p.t0), entryAsk: p.entryAsk, exitT: iso(Date.now()), exitBid: bid, pnl, peakBid: p.peak, reason, inst: p.inst, trig: 'x9', qty: 1, entryU: p.entryU, exitU: last ? last.c : null, entryQAge: p.qAge, exitQAge: p.live.age });
        k.pnl = Math.round((k.pnl + pnl) * 100) / 100; k.open = k.open.filter(x => x !== p);
      }
    }
    saveRec();
  } catch (err) { P.x9Err = String(err && err.message || err).slice(0, 120); }
}
/* ---------- FP paper book: "fair pricing theory" (JJ Simon interview, youtu.be/KHEQ5g55dQ4, shared by James 2026-11-12). He trades NQ futures on 1-minute candles, first 90 minutes of the session; fair price = the 9:30 ET open price.
   Trade 1, continuation (once a day): in the direction of the first 1-minute candle, if it agrees with the higher-timeframe bias (the opposite of the overnight move: prior close -> today's open).
     His NQ numbers: stop 25 points, target 38 (about 0.10% and 0.15% of price); if the first candle is bigger than 25 points, both double (50/76).
   Trades 2+, reversion to the open (9:31-11:00 ET): a 1-minute DISPLACEMENT candle toward the open = body bigger than the previous candle's body AND closes beyond the previous candle's wick.
     Stop 0.10% of price, target the open price; taken only when the open is at least 1.5x the stop away (his 1:1.5 minimum). Stop for the day after 3 losses in a row.
   Here: same-day at-the-money call/put on SPY and QQQ, 1 contract, exits on the UNDERLYING stop/target, a -50% premium safety stop, out by 11:30 ET (his window ends 11:00), one position per symbol.
   Not used from the video: 8:30 ET news trades (before options open), the Asia and afternoon sessions, prop-firm sizing. Own book (journal field fpk). FP_ON=0 disables. ---------- */
const FP_ON = process.env.FP_ON !== '0', FP = { syms: (process.env.FP_SYMS || 'SPY,QQQ').split(',').map(x => x.trim().toUpperCase()).filter(Boolean), stopPct: +process.env.FP_STOP || 0.10, tgtPct: +process.env.FP_TGT || 0.15, bias: process.env.FP_BIAS !== '0' };
async function fpLook() {
  const r = P.rec; if (!FP_ON || !r || r.shut || !marketOpen(Date.now())) return;
  r.fpk = r.fpk || { open: [], trades: [], pnl: 0, st: {} };
  const e = nowET(); if (e.min < 571 || e.min > 660) return;
  for (const s of FP.syms) {
    const bars = P.bars[s]; if (!bars || !bars.length) continue;
    const today = bars.filter(b => b.day === e.day), first = today.find(b => b.min === 570); if (!first || today.length < 2) continue;
    const st = r.fpk.st[s] = r.fpk.st[s] || { fair: first.o, cont: false, losses: 0, last: null };
    st.fair = first.o;
    if (r.fpk.open.some(p => p.sym === s)) continue;
    const prev = bars.filter(b => b.day < e.day), prevClose = prev.length ? prev[prev.length - 1].c : null;
    const q = bars.length - 1, b = bars[q], p = bars[q - 1]; if (b.day !== e.day || st.last === b.t) continue;
    if (Date.now() - (b.t + 60000) > 150000) continue;
    let plan = null;
    if (!st.cont) {
      st.cont = true; // decided once, on the first chance
      const dir = first.c > first.o ? 1 : first.c < first.o ? -1 : 0, bias = prevClose ? (first.o > prevClose ? -1 : first.o < prevClose ? 1 : 0) : 0;
      const big = (first.h - first.l) > first.o * FP.stopPct / 100, mult = big ? 2 : 1;
      if (!dir) logSignal(s, { dir: 1, trig: 'fp' }, first.c, 'skipped', 'fp continuation: first candle had no color');
      else if (FP.bias && bias && bias !== dir) logSignal(s, { dir, trig: 'fp' }, first.c, 'skipped', 'fp continuation: first candle disagrees with the overnight-reversion bias');
      else if (b.min <= 572) plan = { kind: 'cont', dir, stopU: b.c - dir * b.c * FP.stopPct * mult / 100, tgtU: b.c + dir * b.c * FP.tgtPct * mult / 100 };
    }
    if (!plan && st.cont && st.losses < 3 && p && p.day === e.day && b.min >= 571 && b.min < 660) {
      const bodyB = Math.abs(b.c - b.o), bodyP = Math.abs(p.c - p.o), stopD = b.c * FP.stopPct / 100;
      if (b.c > st.fair && b.c < b.o && bodyB > bodyP && b.c < p.l && b.c - st.fair >= 1.5 * stopD) plan = { kind: 'rev', dir: -1, stopU: b.c + stopD, tgtU: st.fair };
      if (b.c < st.fair && b.c > b.o && bodyB > bodyP && b.c > p.h && st.fair - b.c >= 1.5 * stopD) plan = { kind: 'rev', dir: 1, stopU: b.c - stopD, tgtU: st.fair };
    }
    if (!plan) continue;
    st.last = b.t;
    const sig = { dir: plan.dir, trig: 'fp' };
    let pk; try { pk = await pickContract(s, plan.dir, b.c, Infinity); } catch (err) { pk = { why: 'could not load option data (' + ((err && err.code) || 'error') + ')' }; }
    if (pk.why) { logSignal(s, sig, b.c, 'skipped', 'fp ' + plan.kind + ': ' + pk.why); continue; }
    /* bot open-risk cap removed James 2026-12-10 */
    r.fpk.open.push({ sym: s, kind: plan.kind, dir: plan.dir, type: pk.type, strike: pk.strike, exp: pk.exp, inst: pk.inst, t0: Date.now(), sigT: b.t, entryAsk: pk.ask, entryBid: pk.bid, entryU: b.c, stopU: plan.stopU, tgtU: plan.tgtU, fair: st.fair, qAge: pk.qAge, trig: 'fp', peak: pk.bid });
    logSignal(s, sig, b.c, 'entered', 'fp ' + (plan.kind === 'cont' ? 'continuation' : 'reversion to the open ' + st.fair.toFixed(2)) + ': ' + pk.type + ' ' + pk.strike + ' @ ask $' + pk.ask.toFixed(2) + ', stop ' + plan.stopU.toFixed(2) + ', target ' + plan.tgtU.toFixed(2));
  }
  saveRec();
}
async function fpManage() {
  const k = P.rec && P.rec.fpk; if (!k || !k.open.length) return;
  try {
    const qd = await rh('get_option_quotes', { instrument_ids: k.open.map(x => x.inst) }), by = {};
    (qd.results || []).forEach(z => { if (z.quote) by[z.quote.instrument_id] = z.quote; });
    const e = nowET();
    for (const p of k.open.slice()) {
      const q = by[p.inst]; if (!q) continue; const bid = +q.bid_price; if (!(bid >= 0)) continue;
      if (!p.manual && q.updated_at && Date.now() - Date.parse(q.updated_at) > 180000) continue;
      p.peak = Math.max(p.peak || 0, bid); p.live = { bid, ask: +q.ask_price, t: Date.now(), age: q.updated_at ? Date.now() - Date.parse(q.updated_at) : null }; try { OL.note(P.rec && P.rec.day, p, bid, +q.ask_price); } catch (e) {} // open-position price log, logging only (openlog.js)
      const bars = (P.bars[p.sym] || []).filter(b => b.t > p.sigT); let reason = '';
      for (const x of bars) { if (p.dir > 0 ? x.l <= p.stopU : x.h >= p.stopU) { reason = 'stop'; break; } if (p.dir > 0 ? x.h >= p.tgtU : x.l <= p.tgtU) { reason = 'target'; break; } }
      if (!reason && bid <= p.entryAsk * 0.5) reason = 'premium stop';
      if (!reason && (e.min >= 690 || !marketOpen(Date.now()))) reason = 'time';
      if (p.manual) reason = 'manual';
      if (reason) {
        const pnl = Math.round((bid - p.entryAsk) * 10000) / 100, st = k.st[p.sym] || {};
        k.trades.push({ sym: p.sym, type: p.type, strike: p.strike, exp: p.exp, kind: p.kind, entryT: iso(p.t0), entryAsk: p.entryAsk, exitT: iso(Date.now()), exitBid: bid, pnl, peakBid: p.peak, reason, inst: p.inst, trig: 'fp', qty: 1, entryU: p.entryU, stopU: p.stopU, tgtU: p.tgtU, fair: p.fair, entryQAge: p.qAge, exitQAge: p.live.age });
        k.pnl = Math.round((k.pnl + pnl) * 100) / 100; k.open = k.open.filter(x => x !== p);
        if (p.kind === 'rev') st.losses = pnl > 0 ? 0 : (st.losses || 0) + 1;
      }
    }
    saveRec();
  } catch (err) { P.fpErr = String(err && err.message || err).slice(0, 120); }
}
/* ---------- Variant tracker (VT): logs EVERY raw sweep/EMA signal (taken or not, EMA-filtered or not, extra symbols too) and scores hypothetical exits on the underlying. Never trades; saved to kv key 'vt'. P&L model: 0.45 delta x underlying move x 100, minus $3 cost. ---------- */
const VT_EXTRA = (process.env.VT_EXTRA === undefined ? 'IWM' : process.env.VT_EXTRA).split(',').map(x => x.trim().toUpperCase()).filter(Boolean);
const VT_VARS = [['none', 5], ['none', 10], ['none', 15], ['wick', 10], ['wick', 15], ['atr1', 10]];
const VT = { doc: null, dirty: false };
function vtScore(bars, it) {
  const ie = bars.findIndex(b => b.t > it.t); if (ie < 0) return;
  const e = bars[ie];
  VT_VARS.forEach(([sn, N]) => {
    const key = sn + '/' + N; if (it.r[key] !== undefined) return;
    if (sn === 'wick' && (it.stopPx === undefined || it.stopPx === null)) return;
    if (bars.length <= ie + N - 1) return;
    const st = sn === 'wick' ? it.stopPx : sn === 'atr1' ? e.o - it.dir * (it.atr || 0) : null;
    let ex = null, hit = 0;
    for (let j = ie; j < ie + N && bars[j] && bars[j].day === e.day; j++) {
      const x = bars[j];
      if (st !== null && (it.dir > 0 ? x.l <= st : x.h >= st)) { ex = st; hit = 1; break; }
      ex = x.c;
    }
    if (ex === null) return;
    it.r[key] = [Math.round(it.dir * (ex - e.o) * 1000) / 1000, hit]; VT.dirty = true;
  });
}
function vtSum(items) {
  const g = {}, r2 = x => Math.round(x * 100) / 100;
  items.forEach(it => Object.keys(it.r).forEach(k => {
    const net = it.r[k][0] * 45 - 3;
    [it.trig + '|' + (it.filt ? 'filtered' : 'pass') + '|' + k, it.trig + '|ALL|' + k, it.sym + '|' + it.trig + '|' + k].forEach(key => {
      const c = g[key] = g[key] || { n: 0, w: 0, gw: 0, gl: 0, net: 0 };
      c.n++; c.net += net; if (net > 0) { c.w++; c.gw += net; } else c.gl += -net;
    });
  }));
  const out = {};
  Object.keys(g).sort().forEach(k => { const c = g[k]; out[k] = { n: c.n, win: Math.round(100 * c.w / c.n), avg: r2(c.net / c.n), total: r2(c.net), pf: c.gl ? r2(c.gw / c.gl) : null }; });
  return out;
}
async function vtTick() {
  if (!VT.doc) { VT.doc = (await kget('vt')) || { items: [] }; VT.doc.items = VT.doc.items || []; }
  const vb = {};
  for (const s of CFG.syms.concat(VT_EXTRA.filter(x => !CFG.syms.includes(x)))) {
    let bars = CFG.syms.includes(s) ? P.bars[s] : await pBars(s, false);
    if (!bars || bars.length < 60) continue; vb[s] = bars;
    const raw = Engine.latest(bars, Object.assign({ emaFilter: false }, TRIG_CFG)), inf = Engine.latest(bars, Object.assign({ emaFilter: true }, TRIG_CFG));
    if (raw && raw.signal) {
      const sg = raw.signal, id = s + ':' + raw.bar.t + ':' + sg.trig;
      if (!VT.doc.items.some(x => x.id === id)) { VT.doc.items.push({ id, sym: s, trig: sg.trig, dir: sg.dir, t: raw.bar.t, stopPx: sg.stopPx, atr: sg.atr, filt: !!(inf && inf.emaSkip), r: {} }); VT.dirty = true; }
    }
  }
  VT.doc.items.forEach(it => { if (vb[it.sym]) vtScore(vb[it.sym], it); });
  if (VT.dirty) {
    VT.doc.items = VT.doc.items.slice(-1500); VT.doc.sum = vtSum(VT.doc.items); VT.doc.updated = new Date().toISOString(); VT.dirty = false;
    await kset('vt', VT.doc);
  }
}
/* SWEEPX-BEGIN ---------- Sweep improvement pack (James approved 2026-11-19 night: ideas 1, 2 and 4, all live from 2026-11-20). Applies ONLY to trig 'sweep' on the main book. Each piece has its own switch (default ON; SWEEPX_ON=0 turns the whole pack off and restores the old behavior exactly):
   1 cost:   SWEEPX_LIMIT  entry is a LIMIT order at the quote mid rounded up to the cent (never above the ask), canceled after SWEEPX_LIMIT_MS (30 s) and NOT chased; exits stay market orders.
             SWEEPX_SPREAD skip when the quoted spread is above SWEEPX_MAXSPREAD ($0.03; logged live spreads were $0.02-$0.05).  SWEEPX_TIME only signal bars from 10:00 to 14:59 ET.
   2 levels: SWEEPX_LEVEL  the sweep bar must also poke through AND close back across a key level (prior-day high/low, 9:30-9:44 opening-range high/low). A filter on the existing 20-bar sweep signal, not a new signal. Premarket levels are not in the bar feed.
   4 volume: SWEEPX_RVOL   sweep-bar volume >= SWEEPX_RVOL_MIN (1.5) x the mean of the prior 20 bars of the day.
   Thresholds are fixed in advance, not tuned. Missing data (no prior day, short opening range, fewer than 10 prior bars, any error) FAILS OPEN for that gate. EVERY sweep signal, taken or blocked, is journaled in r.sweepx with its features, the gates that blocked it and (for limit entries) the fill outcome, so each idea can be judged separately afterwards. Not a validated edge: all three are untested hypotheses. ---------- */
const SWEEPX_ON = process.env.SWEEPX_ON !== '0', swx = k => SWEEPX_ON && process.env[k] !== '0';
const SWEEPX_LIMIT = swx('SWEEPX_LIMIT'), SWEEPX_SPREAD = swx('SWEEPX_SPREAD'), SWEEPX_TIME = swx('SWEEPX_TIME'), SWEEPX_LEVEL = swx('SWEEPX_LEVEL'), SWEEPX_RVOL = swx('SWEEPX_RVOL');
const SWEEPX_T0 = 600, SWEEPX_T1 = 900, SWEEPX_MAXSPREAD = +process.env.SWEEPX_MAXSPREAD || 0.03, SWEEPX_RVOL_MIN = +process.env.SWEEPX_RVOL_MIN || 1.5, SWEEPX_LIMIT_MS = +process.env.SWEEPX_LIMIT_MS || 30000;
function sweepxFeatures(bars, bar, dir) {
  const f = { tmin: bar.min, rvol: null, keyHit: [], keyNA: true, keys: {}, prevN: 0, orN: 0 }, rd = x => Math.round(x * 100) / 100;
  try {
    const sameDay = bars.filter(x => x.day === bar.day), prior = sameDay.filter(x => x.t < bar.t).slice(-20);
    if (prior.length >= 10) { const m = prior.reduce((a, x) => a + x.v, 0) / prior.length; if (m > 0) f.rvol = rd(bar.v / m); }
    const days = Array.from(new Set(bars.map(x => x.day))).filter(d => d < bar.day).sort(), pd = days[days.length - 1], keys = [];
    if (pd) { const pb = bars.filter(x => x.day === pd); f.prevN = pb.length; if (pb.length >= 370 && pb[0].min === 570) keys.push(['pdH', Math.max.apply(null, pb.map(x => x.h))], ['pdL', Math.min.apply(null, pb.map(x => x.l))]); } // a partial prior day (e.g. server started mid-session) is not trusted
    const orb = sameDay.filter(x => x.min >= 570 && x.min < 585); f.orN = orb.length;
    if (orb.length >= 13) keys.push(['orH', Math.max.apply(null, orb.map(x => x.h))], ['orL', Math.min.apply(null, orb.map(x => x.l))]);
    f.keyNA = keys.length === 0;
    keys.forEach(k => { f.keys[k[0]] = rd(k[1]); const n = k[0], K = k[1]; if (dir > 0 && n.slice(-1) === 'L' && bar.l < K && bar.c > K) f.keyHit.push(n); if (dir < 0 && n.slice(-1) === 'H' && bar.h > K && bar.c < K) f.keyHit.push(n); });
  } catch (e) { f.err = String((e && e.message) || e).slice(0, 80); }
  return f;
}
function sweepxBlocks(f, spread) {
  const b = [];
  if (SWEEPX_TIME && f.tmin !== undefined && (f.tmin < SWEEPX_T0 || f.tmin >= SWEEPX_T1)) b.push('time');
  if (SWEEPX_SPREAD && spread !== null && spread !== undefined && spread > SWEEPX_MAXSPREAD + 1e-9) b.push('spread');
  if (SWEEPX_LEVEL && !f.err && !f.keyNA && f.keyHit.length === 0) b.push('level');
  if (SWEEPX_RVOL && !f.err && f.rvol !== null && f.rvol < SWEEPX_RVOL_MIN) b.push('rvol');
  return b;
}
function sweepxLimitPx(bid, ask) { const mid = (bid + ask) / 2, px = Math.min(ask, Math.ceil(mid * 100 - 1e-9) / 100); return Math.round(Math.max(px, bid) * 100) / 100; }
function sweepxRecord(r, s, sig, inf, sx, action, extra) {
  r.sweepx = r.sweepx || [];
  const rec = Object.assign({ t: iso(Date.now()), sigT: inf.bar.t, sym: s, dir: sig.dir, px: inf.bar.c, lvl: sig.lvl, stopPx: sig.stopPx, action, spread: sx.spread === undefined ? null : sx.spread, blocks: sx.blocks || [] }, sx.f, extra || {});
  r.sweepx.push(rec); if (r.sweepx.length > 300) r.sweepx.shift(); return rec;
}
function sweepxMark(r, sigT, sym, patch) { try { if (!r || !r.sweepx || sigT === undefined) return; for (let i = r.sweepx.length - 1; i >= 0; i--) { const x = r.sweepx[i]; if (x.sigT === sigT && x.sym === sym) { Object.assign(x, patch); return; } } } catch (e) { /* logging only */ } }
/* SWEEPX-END */
async function lookForEntry() {
  const r = P.rec, fresh = [];
  (P.scan || CFG.syms).forEach(s => {
    const inf = P.info[s]; if (!inf || !inf.signal) return;
    if (P.seenSig[s] === inf.bar.t) return; P.seenSig[s] = inf.bar.t;
    if (CHOP_MAX > 0 && inf.chop >= CHOP_MAX) { logSignal(s, inf.signal, inf.bar.c, 'skipped', 'choppy: price crossed VWAP ' + inf.chop + ' times in 30 min'); return; }
    if (Date.now() - (inf.bar.t + 60000) > 150000) { logSignal(s, inf.signal, inf.bar.c, 'skipped', 'signal was more than 2 minutes old when seen'); return; }
    fresh.push(s);
  });
  for (let i = 0; i < fresh.length; i++) {
    const s = fresh[i], inf = P.info[s], sig = inf.signal;
    if (r.pos || i > 0) { logSignal(s, sig, inf.bar.c, 'skipped', r.pos ? 'a position is already open' : 'another symbol signaled first'); continue; }
    if (Date.now() < r.blockUntil) { logSignal(s, sig, inf.bar.c, 'skipped', 'cooling down after a stop'); continue; }
    let sx = null; if (SWEEPX_ON && sig.trig === 'sweep') { try { sx = { f: sweepxFeatures(P.bars[s] || [], inf.bar, sig.dir), blocks: [] }; } catch (e) { sx = null; } } // SWEEPX features, journaled for every sweep signal
    let pk; try { pk = await pickContract(s, sig.dir, inf.bar.c, Infinity /* main bot: $250 and extended-hours $600 caps removed James 2026-12-10 */); } catch (e) { pk = { why: 'could not load option data (' + ((e && e.code) || 'error') + ')' }; }
    if (pk.why) { if (sx) { try { sx.blocks = sweepxBlocks(sx.f, null); sweepxRecord(r, s, sig, inf, sx, 'no_contract', { why: pk.why.slice(0, 100) }); } catch (e) {} } logSignal(s, sig, inf.bar.c, 'skipped', pk.why); continue; }
    if (sx) { // SWEEPX gates (fail open on any error): a blocked signal is logged and journaled with its features, nothing else changes
      try {
        sx.spread = Math.round((pk.ask - pk.bid) * 100) / 100; sx.blocks = sweepxBlocks(sx.f, sx.spread);
        if (sx.blocks.length) { sweepxRecord(r, s, sig, inf, sx, 'blocked'); logSignal(s, sig, inf.bar.c, 'skipped', 'sweepx blocked [' + sx.blocks.join(',') + ']: spread $' + sx.spread.toFixed(2) + ', time ' + Math.floor(sx.f.tmin / 60) + ':' + String(sx.f.tmin % 60).padStart(2, '0') + ' ET, rvol ' + (sx.f.rvol === null ? 'n/a' : sx.f.rvol) + ', key levels hit ' + (sx.f.keyHit.length ? sx.f.keyHit.join('+') : (sx.f.keyNA ? 'n/a' : 'none'))); continue; }
      } catch (e) { sx.blocks = []; }
    }
    /* bot open-risk cap removed James 2026-12-10 */
    r.pos = { sym: s, dir: sig.dir, type: pk.type, strike: pk.strike, exp: pk.exp, inst: pk.inst, t0: Date.now(), sigT: inf.bar.t, entryAsk: pk.ask, entryBid: pk.bid, entryU: inf.bar.c, qAge: pk.qAge, qBid: pk.bid, qAsk: pk.ask, trough: pk.bid, qty: QTY,
      trailR: SWEEP_RUN && sig.trig === 'sweep' && sig.stopPx !== undefined && Math.abs(inf.bar.c - sig.stopPx) > 0.0001 * inf.bar.c ? Math.abs(inf.bar.c - sig.stopPx) : undefined, stopU: sig.stopPx !== undefined ? sig.stopPx : inf.bar.c - sig.dir * Math.max(sig.atr, 0.05), trig: sig.trig, lvl: sig.lvl, peak: pk.bid, iv: pk.iv, delta: pk.delta, flatMin: P.extNow && !CFG.syms.includes(s) ? P.extNow.flat : CFG.dte === 0 ? 935 : 950, ext: P.extNow && !CFG.syms.includes(s) ? P.extNow.name : undefined };
    if (SWEEP_REAL_ORDERS && sig.trig === 'sweep') {
      const cid = 'sweep-entry-' + r.pos.t0;
      try {
        const lim = SWEEPX_LIMIT ? sweepxLimitPx(pk.bid, pk.ask) : null; // SWEEPX_LIMIT: limit at the mid (rounded up to the cent, never above the ask); otherwise the old market order
        const o = lim !== null ? await alpacaBuyLimit(pk.inst, r.pos.qty, cid, lim) : await alpacaBuy1(pk.inst, r.pos.qty, cid);
        r.pos.real = { entryOrderId: o.id, entryCid: cid, pending: 'entry', since: Date.now() };
        if (lim !== null) { r.pos.real.limit = lim; r.pos.real.ms = SWEEPX_LIMIT_MS; }
        if (sx) { try { r.pos.sxT = inf.bar.t; sweepxRecord(r, s, sig, inf, sx, 'entered', { quotedBid: pk.bid, quotedAsk: pk.ask, limitPx: lim, orderType: lim !== null ? 'limit' : 'market' }); } catch (e2) {} }
      } catch (e) {
        logSignal(s, sig, inf.bar.c, 'skipped', 'sweep real order failed: ' + String(e && e.message || e).slice(0, 160));
        r.pos = null; continue;
      }
    }
    if (sx && r.pos.sxT === undefined) { try { r.pos.sxT = inf.bar.t; sweepxRecord(r, s, sig, inf, sx, 'entered', { quotedBid: pk.bid, quotedAsk: pk.ask, orderType: 'simulated' }); } catch (e2) {} }
    openShadow(r.pos);
    logSignal(s, sig, inf.bar.c, 'entered', pk.type + ' ' + pk.strike + ' exp ' + pk.exp + ' @ ask $' + pk.ask.toFixed(2) + (r.pos.real ? ' (real Alpaca paper order, pending fill)' : ''));
  }
  saveRec();
}
async function tick() {
  if (P.busy) { if (Date.now() - _busyWarnAt > 60000) { _busyWarnAt = Date.now(); slog('tick_skipped_busy', { stage: P.stage || '', busyS: P.busySince ? Math.round((Date.now() - P.busySince) / 1000) : 0 }); } return; }
  P.busy = true; P.busySince = Date.now(); P.stage = 'start';
  try {
    P.lastTick = Date.now();
    const day = nowET().day;
    if (!P.rec || P.rec.day !== day) {
      if (P.rec && P.rec.pos) {
        if (P.rec.pos.trig === 'sweep' && P.rec.pos.real) { try { await alpacaSell1(P.rec.pos.inst, P.rec.pos.qty || 1, 'sweep-flatten-eod-' + Date.now()); } catch (e) { /* best effort: log the gap below either way */ } }
        P.rec.trades.push({ sym: P.rec.pos.sym, type: P.rec.pos.type, strike: P.rec.pos.strike, exp: P.rec.pos.exp, entryT: iso(P.rec.pos.t0), entryAsk: P.rec.pos.entryAsk, exitBid: null, pnl: 0, reason: 'unmanaged: left open overnight (paper)', unmanaged: true, inst: P.rec.pos.inst }); P.rec.pos = null; await saveRec();
      }
      P.stage = 'loadDay'; P.seenSig = {}; if (P.rec && P.rec.mank && P.rec.mank.open.some(x => x.hold)) { try { await saveRec(); } catch (e) { /* the carry below reads the saved row */ } } await loadDay(day); slog('new_day', { day });
    }
    if (P.carryDay !== day && Date.now() - (P.carryTry || 0) > 30000) { P.carryTry = Date.now(); P.stage = 'carry'; await carryHeldTrades(day); } // held trades come from the saved earlier row: after a restart, a weekend or a holiday too; retried every 30 s until it works
    refreshNextSess(day).catch(() => {});
    // limits are off for paper: lift any automatic stop-for-the-day left in today's journal (keeps the manual one)
    if (process.env.ENFORCE_LIMITS !== '1' && P.rec && ['trades', 'losers', 'loss', 'target'].includes(P.rec.shut)) { P.rec.shut = ''; saveRec(); }
    if (!P.ctl.running) { P.msg = 'Stopped. Press START on the dashboard to begin.'; return; }
    if (!S.connected) { P.msg = S.needsLogin ? 'Waiting for Robinhood login.' : 'Reconnecting to Robinhood…'; if (!S.connecting && !S.needsLogin) await connect(); return; }
    const open = marketOpen(Date.now()), ext = open ? null : extSession(Date.now());
    P.extNow = ext;
    // an extended-hours trade must never be left open past its window: close it at the last price we saw
    const sp = P.rec.pos;
    if (sp && !CFG.syms.includes(sp.sym) && !symActive(sp.sym, Date.now())) { const lb = sp.live && sp.live.bid >= 0 ? sp.live.bid : sp.entryBid; closePaper('eod', lb, P.info[sp.sym] || null); }
    if (!open) { try { await autoOffHours(); P.autoErr = ''; } catch (e) { P.autoErr = String(e && e.message || e).slice(0, 120); slog('auto_error', { e: P.autoErr }); } } // auto book only: early session entries and the 9:25-9:30 / 16:00-16:15 exits
    if (!open && !ext) { P.msg = 'Market closed. Running and waiting for the open.'; return; }
    P.scan = open ? CFG.syms : EXT_SYMS;
    for (const s of P.scan) {
      P.stage = 'bars:' + s;
      const bars = await pBars(s, !open);
      if (bars.length >= 60) { P.bars[s] = bars; P.info[s] = Engine.latest(bars, Object.assign({ emaFilter: EMA_FILTER }, TRIG_CFG, open ? {} : ext.cfg)); }
    }
    try { if (open && P.rec && !P.rec.gap && nowET().min >= 571) { const g = OG.gapAll(P.bars, P.scan, day); if (Object.keys(g).length) { P.rec.gap = g; saveRec(); } } } catch (e) { /* logging only: never disturbs a book */ }
    P.stage = 'manage'; if (P.rec.pos) await managePos();
    P.stage = 'books'; await manageShadows();
    try { if (open) await fpLook(); await fpManage(); } catch (e) { P.fpErr = String(e && e.message || e).slice(0, 120); }
    try { if (open) await x9Look(); await x9Manage(); } catch (e) { P.x9Err = String(e && e.message || e).slice(0, 120); }
    try { if (open) await cskLook(); await cskManage(); } catch (e) { P.cskErr = String(e && e.message || e).slice(0, 120); }
    try { if (open) await ocsLook(); await ocsManage(); } catch (e) { P.ocsErr = String(e && e.message || e).slice(0, 120); } // ORB credit spread: own try/catch, never disturbs another book
    try { if (open) await gpfLook(); await gpfManage(); } catch (e) { P.gpfErr = String(e && e.message || e).slice(0, 120); } // Gamma pin fly: own try/catch, never disturbs another book
    try { await cskRealTick(); } catch (e) { P.cskRealErr = String(e && e.message || e).slice(0, 120); }
    try { if (open) await cdrLook(); await cdrManage(); } catch (e) { P.cdrErr = String(e && e.message || e).slice(0, 120); }
    try { await cdrRealTick(); } catch (e) { P.cdrRealErr = String(e && e.message || e).slice(0, 120); }
    try { if (open) await wheel2CspTick(); } catch (e) { P.wheel2CspErr = String(e && e.message || e).slice(0, 120); }
    if (open) { try { await orbLook(); await manageOrb(); } catch (e) { P.orbErr = String(e && e.message || e).slice(0, 120); } } else { try { await manageOrb(); } catch (e) {} }
    try { if (open) await orbnLook(); await manageOrbN(); } catch (e) { P.orbnErr = String(e && e.message || e).slice(0, 120); }
    try { if (open) await orb2Look(); await manageOrbN('orb2k', 'orb2'); } catch (e) { P.orb2Err = String(e && e.message || e).slice(0, 120); } // ORB15-2: own try/catch, never disturbs another book // ORBN: own try/catch so it can never disturb ORB, Sweep or any other book
    try { if (open) await gfdLook(); await manageGfd(); } catch (e) { P.gfdErr = String(e && e.message || e).slice(0, 120); } // Gamma Fade: own try/catch, never disturbs another book
    try { await manageMan(); } catch (e) { P.manErr = String(e && e.message || e).slice(0, 120); } // on-demand book: own try/catch
    try { await manageSon(); } catch (e) { P.sonErr = String(e && e.message || e).slice(0, 120); } // the son's book: own try/catch
    try { await manageGf(); } catch (e) { P.gfErr = String(e && e.message || e).slice(0, 120); } // the gf book: own try/catch
    try { if (open) await AUTO.look(P.sg, P.sgAt); await manageAuto(); P.autoErr = ''; } catch (e) { P.autoErr = String(e && e.message || e).slice(0, 120); slog('auto_error', { e: P.autoErr }); } // auto book (James): own try/catch
    try { if (open) await AUTO1A.look(P.sg, P.sgAt); await AUTO1A.manage(); } catch (e) { slog('auto1a_error', { e: String(e && e.message || e).slice(0, 120) }); }
    try { if (open) await AUTO2.look(P.sg, P.sgAt); await AUTO2.manage(); } catch (e) { P.bookErr = String(e && e.message || e).slice(0, 120); slog('auto2_error', { e: P.bookErr }); }
    if (open) { try { await vtTick(); } catch (e) { P.vtErr = String(e && e.message || e).slice(0, 120); } }
    P.stage = 'entry'; if (!P.rec.pos && !P.rec.shut) await lookForEntry();
    P.msg = P.rec.shut ? 'Done for the day (' + P.rec.shut + ').' : (ext ? 'Extended hours (' + ext.name + '-market): scanning ' + EXT_SYMS.join(', ') + '. Last check ' : 'Running. Last check ') + new Date().toISOString().slice(11, 19) + ' UTC.';
    P.tickErr = '';
  } catch (e) {
    P.tickErr = String((e && (e.code || e.message)) || e).slice(0, 160);
    P.msg = 'Could not check the market this round (' + P.tickErr + '). Retrying.';
  } finally { P.busy = false; P.busySince = 0; P.stage = ''; noteMsg(); }
}
/* Read-only sampler (logging only): once a minute while the market is open, fetch the quotes of the few nearest-the-money SPY and QQQ
   options with the same chain/expiry/quote calls pickContract uses, and log their ages. Shows whether and when the option feed goes
   stale without waiting for a signal. Never touches P.rec, never places or sizes anything, never throws, one sample in flight at a time. */
let _qsBusy = false;
async function quoteSample() {
  if (_qsBusy || !S.connected || !marketOpen(Date.now())) return; _qsBusy = true;
  try {
    for (const s of CFG.syms) {
      const inf = P.info[s], px = inf && inf.bar && inf.bar.c; if (!(px > 0)) continue;
      const ch = await getChain(s), exp = pickExpiry(ch, CFG.dte); if (!exp) continue;
      const out = { sym: s, exp, px };
      for (const type of ['call', 'put']) {
        const list = await getInst(ch, exp, type), c = list.slice().sort((a, b) => Math.abs(a.strike - px) - Math.abs(b.strike - px)).slice(0, 3); if (!c.length) continue;
        const qd = await rh('get_option_quotes', { instrument_ids: c.map(x => x.id) }), byId = {};
        (qd.results || []).forEach(r => { if (r.quote) byId[r.quote.instrument_id] = r.quote; });
        out[type] = c.map(k => { const q = byId[k.id]; return q ? { k: k.strike, ageS: q.updated_at ? Math.round((Date.now() - Date.parse(q.updated_at)) / 1000) : null, spread: +(q.ask_price - q.bid_price).toFixed(2) } : { k: k.strike, none: true }; });
      }
      slog('quote_sample', out);
    }
  } catch (e) { slog('quote_sample_error', { e: String((e && (e.code || e.message)) || e).slice(0, 100) }); } finally { _qsBusy = false; }
}
/* Read-only per-book scan state for the heartbeat and the dashboard. It mirrors each book's own time-window gate (same constants)
   but never changes any state and never decides anything; it only says why a book is quiet: off, outside its window, done for
   the day, or evaluated with no signal. Wrapped so it can never throw. */
function bookDiag() {
  try {
    const r = P.rec; if (!r) return null; const e = nowET(), m = e.min, open = marketOpen(Date.now());
    const cnt = k => ((r[k] || {}).open || []).length, closed = k => ((r[k] || {}).trades || []).length;
    const sigs = (r.signals || []), by = {}; sigs.forEach(s => { by[s.action] = (by[s.action] || 0) + 1; });
    const last = sigs.length ? sigs[sigs.length - 1] : null;
    const win = (on, a, b) => !on ? 'off' : (!open ? 'market closed' : (r.shut ? 'shut:' + r.shut : (m >= a && m <= b ? 'in window' : 'outside window')));
    return {
      etMin: m, signals: by, lastSignal: last ? { t: last.t, sym: last.sym, trig: last.trig, action: last.action, why: String(last.why || '').slice(0, 140) } : null,
      main: { open: !!r.pos, closed: (r.trades || []).length, state: r.shut ? 'shut:' + r.shut : (r.pos ? 'managing a position' : 'scanning') },
      orb: { state: win(ORB_ON, 570, 960), mode: ORB_MODE, done: Object.keys(((r.orbk || {}).done) || {}), warn: Object.keys(((r.orbk || {}).warn) || {}), open: cnt('orbk'), closed: closed('orbk') },
      csk: { state: win(CSK_ON, CSK.min, CSK.min + 19), window: [CSK.min, CSK.min + 19], done: Object.keys(((r.csk || {}).done) || {}), open: cnt('csk'), closed: closed('csk') },
      x9: { state: win(X9_ON, 585, 930), window: [585, 930], open: cnt('x9k'), closed: closed('x9k') },
      fp: { state: win(FP_ON, 571, 660), window: [571, 660], open: cnt('fpk'), closed: closed('fpk') },
      auto: { state: win(r.autoOn === true, 570, 955), open: cnt('autok'), closed: closed('autok') },
      cdr: { state: (r.cdrk && r.cdrk.haltedToday) ? 'halted today' : win(CDR_ON, CDR.entryFrom, CDR.entryTo), window: [CDR.entryFrom, CDR.entryTo], done: Object.keys(((r.cdrk || {}).done) || {}), open: cnt('cdrk'), closed: closed('cdrk') },
    };
  } catch (err) { return { error: String((err && err.message) || err).slice(0, 100) }; }
}
async function manualClose() {
  const p = P.rec && P.rec.pos; if (!p) return { ok: false, error: 'no open position' };
  if (P.busy) await new Promise(r => setTimeout(r, 1500));
  const qd = await rh('get_option_quotes', { instrument_ids: [p.inst] }), q = ((qd.results || [])[0] || {}).quote;
  const bid = q ? +q.bid_price : (p.live && p.live.bid); if (!(bid >= 0)) return { ok: false, error: 'no price' };
  closePaper('manual', bid, P.info[p.sym] || null); return { ok: true, bid };
}

/* Manual close of ANY open server paper position (James 2026-11-24: "when there is a orb, or x9 or csk open order there isn't a way to manually close out the trade"). The position is flagged and the book's own manage function closes it on a fresh price, so the journal row, P&L fields and (for CSK) the real mirror exit use exactly the normal close path; reason is 'manual' / 'manual close'. Paper only. The main Sweep position keeps its own /api/close. */
/* ON-DEMAND ORDER (MAN) -- James 2026-11-24: "create for me a on demand call or put order ... on demand 0DTE order creation. call/put? what symbol? and how many (1,2,3)?". A discretionary PAPER trade: James picks call or put, SPY or QQQ, and 1 to 3 contracts; the server buys the nearest-the-money SAME-DAY option at the ask (simulated fill, same contract picker as the ORB book, premium cap $400 per contract), journals it in its own list r.mank (separate from every strategy book and from the evidence for them), and manages it: manual Close at the bid any time, forced flat at 15:59 ET (the last minute before the 16:00 close; James 2026-11-24 asked for market close instead of 15:45), guardrails (see manGuardOn): auto-sell at -25% or +100% when the switch is ON, none when OFF; the loss is capped at the premium paid. No Alpaca order, no Robinhood order, paper only. Entries 9:35-15:55 ET, at most 3 open, still subject to the SPY/QQQ correlation cap (and the room reserved for CSK). Not a strategy: results are discretionary and are never mixed into backtest or forward evidence. */
const MAN_ON = process.env.MAN_ON !== '0', MAN = { syms: ['SPY', 'QQQ', 'AAPL', 'MSFT', 'GOOGL', 'AMZN', 'NVDA', 'META', 'TSLA', 'PLTR'], idx: ['SPY', 'QQQ'], maxCost: +process.env.MAN_MAXCOST || 1200, maxPremStk: +process.env.MAN_MAXPREM_STK || 800, maxQty: 3, maxCombined: 9, maxTotal: 9, maxOpen: 3, maxPrem: +process.env.MAN_MAXPREM || 400, from: 570, to: 960, flat: 959, gLoss: +process.env.MAN_GUARD_LOSS || 30, gGain: +process.env.MAN_GUARD_GAIN || 100, gTrail: +process.env.MAN_GUARD_TRAIL || 25 };
/* GUARDRAILS v2 (James 2026-11-27: "loss set for -30% and the gain set for 100% but instead of triggering a sell order, at 100% it triggers a trailing stop ... you set the trailing stop to what you think is best"). ON: sold at the bid at -30% or worse vs the price paid ('guard stop'). At +100% (bid at 2x the price paid) NOTHING is sold: a trailing stop is armed (p.trailAt) and the position is sold at the bid when it falls 25% (MAN.gTrail, env MAN_GUARD_TRAIL) below its highest bid so far ('trail stop'); so it can ride higher, and at arming the worst exit is about +50%. Once armed the -30% stop no longer applies (the trail is always far above it). Trail is simulated by the 20 s tick (no broker-resident order), so a fast drop can fill below the trail line; the 25% width is Claude's pick, not backtested. OFF: no guard sell and no arming. 15:59 flat in both modes. ORIGINAL v1 text follows. (James 2026-11-25: "auto sell at a loss of 25% or more and auto sell at a gain of 100% or more ... toggle switch ... if off, no auto sell at all"). ON (default): an open on-demand position is sold at the bid when it is down 25% or more, or up 100% or more, versus the price paid. OFF: no loss or gain auto-sell. The 15:59 ET market-close sell stays in BOTH modes (end-of-day bookkeeping, so nothing is left open past the close); that reading of "no auto sell at all" is flagged for James. The switch is saved in kv key man_guard, so it survives restarts. Checks run on the 20 s tick and fill at the bid seen then, so an exit can land past the 25% or 100% line. */
function manGuardOn() { return P.manGuard === undefined ? true : !!P.manGuard; }
/* TWO MANUAL BOOKS share one code path (2026-11-27, James: "one shared paper account ... keep all his stats separate ... a new page on mine"). MANCFG is James's on-demand book (r.mank, page /). SONCFG is his son's own book (r.sonk, page /son): own journal list, own stop flag r.sonShut, own busy flag, own guardrail settings (kv son_guard), no entry in James's signal list, no share of James's correlation cap, never counted by scoreOf or the days list. Simulated journal only: neither book sends a broker order. */
/* 2026-11-28 (James): a third page /gf, same as the son's but on screen in Latin American Spanish: book r.gfk, stop flag r.gfShut, guardrail settings kv gf_guard. guest = not James. */
const MANCFG = { key: 'mank', book: 'man', busy: 'manBusy', guest: false, shut: 'shut', g: 'manG' }, SONCFG = { key: 'sonk', book: 'son', busy: 'sonBusy', guest: true, who: 'son', shut: 'sonShut', g: 'sonG', gon: 'sonGuard', kv: 'son_guard' }, GFCFG = { key: 'gfk', book: 'gf', busy: 'gfBusy', guest: true, who: 'gf', shut: 'gfShut', g: 'gfG', gon: 'gfGuard', kv: 'gf_guard' };
/* GUARDRAIL SETTINGS (James 2026-11-27: on/off plus editable percentages, and a close-at-gain choice). Defaults stay MAN.gLoss 30 / gGain 100 / gTrail 25 with the trailing-stop mode. Bounds are enforced here, not on the page. mode 'trail' = +gain% arms the trailing stop (v2, default); mode 'close' = sell at the bid at +gain% ('guard target'). */
function cleanGuard(q) { const o = {}, n = (v, lo, hi) => { v = +v; return Number.isFinite(v) && v >= lo && v <= hi ? Math.round(v * 10) / 10 : undefined; }; if (q.loss !== undefined) o.loss = n(q.loss, 5, 90); if (q.gain !== undefined) o.gain = n(q.gain, 10, 1000); if (q.trail !== undefined) o.trail = n(q.trail, 5, 60); if (q.mode !== undefined) o.mode = q.mode === 'close' ? 'close' : q.mode === 'trail' ? 'trail' : undefined; Object.keys(o).forEach(k => { if (o[k] === undefined) delete o[k]; }); return o; }
function guardCfg(cfg) { const x = P[cfg.g] || {}, on = cfg.guest ? (P[cfg.gon] === undefined ? true : !!P[cfg.gon]) : manGuardOn(); return { on, loss: x.loss || MAN.gLoss, gain: x.gain || MAN.gGain, trail: x.trail || MAN.gTrail, mode: x.mode === 'close' ? 'close' : 'trail' }; }
async function manualEnter(sym, side, qty, add, opt) { return manualEnterB(MANCFG, sym, side, qty, add, opt); }
async function manualEnterSon(sym, side, qty) { return manualEnterB(SONCFG, sym, side, qty); }
async function manualEnterGf(sym, side, qty) { return manualEnterB(GFCFG, sym, side, qty); }
/* ONE TRADE PER OPTION (James 2026-11-30: "combine those two into one open trade, not two", then "all recommended"). Buying the SAME contract (same stock, call/put, strike, expiry) again adds to the open trade; a different contract is still its own trade. The price paid becomes the average, and every guardrail percentage uses it. A trailing stop that is already on STAYS on with its high. If it is not on yet, the high restarts at the add, so a high from before the add cannot switch the trail on and sell at once. Each buy is kept in p.lots. 3 per buy, 9 in one trade, 9 across a book's open trades. */
function mergeLot(p, pk, qty, now, u) {
  if (!p.lots) p.lots = [{ t: p.t0, qty: p.qty, ask: p.entryAsk, bid: p.entryBid, u: p.entryU, qAge: p.qAge }];
  const n = p.qty + qty, avg = (a, b) => Math.round((a * p.qty + b * qty) / n * 1e6) / 1e6;
  p.entryAsk = avg(p.entryAsk, pk.ask); p.entryBid = avg(p.entryBid, pk.bid); p.entryU = avg(p.entryU, u);
  p.qty = n; p.lots.push({ t: now, qty, ask: pk.ask, bid: pk.bid, u, qAge: pk.qAge });
  p.peak = p.trailAt ? Math.max(p.peak || 0, pk.bid) : pk.bid;
  return p;
}
/* BUY CHECK (James 2026-12-01: block a buy if the contract's call/put type does not match the button). With Alpaca the contract code itself is read, not only the label. Returns '' when it matches, else the reason. */
function contractMismatch(pk, side) {
  const code = USE_ALPACA ? occ(String(pk.inst)) : null;
  if (pk.type === side && (!USE_ALPACA || (code && code.type === side))) return '';
  return 'not bought: you pressed ' + side + ' but the contract picked was ' + (code ? code.type : pk.type === side ? 'unreadable' : pk.type) + ' (' + pk.inst + ')';
}
async function heldPick(p, cap) { // the exact contract already held, with the same quote, premium and spread checks pickContract makes
  const qd = await rh('get_option_quotes', { instrument_ids: [p.inst] }), q = (((qd.results || [])[0]) || {}).quote;
  if (!q) return { why: 'no live quotes' };
  if (q.updated_at && Date.now() - Date.parse(q.updated_at) > 120000) return { why: 'option quotes are stale' };
  const ask = +q.ask_price, bid = +q.bid_price; if (!(ask > 0 && bid > 0)) return { why: 'no live quotes' };
  if (ask * 100 > cap) return { why: 'this contract now costs $' + (ask * 100).toFixed(0) + ', over the $' + cap + ' per-contract limit' };
  if ((ask - bid) / ask > CFG.maxSpread || (CFG.usd && (ask - bid) * 100 > CFG.usd.maxSpread)) return { why: 'the gap between the buy and sell price is too wide right now' };
  return { qAge: q.updated_at ? Date.now() - Date.parse(q.updated_at) : null, inst: p.inst, strike: p.strike, exp: p.exp, type: p.type, ask, bid, iv: +q.implied_volatility || null, delta: +q.delta || null };
}
async function manualEnterB(cfg, sym, side, qty, add, opt) { // add (optional): t0 of an open trade; buys more of exactly that contract. opt (James's book only, LIMIT ORDERS 2026-12-10): {quote} returns the contract and its bid/ask without buying; {limit, inst} buys at the ask only if ask <= limit, else leaves a working order in r.mank.orders; {fill: {order, ask, bid}} is the fill of a working order (from manageManB): same checks, no re-pick, no busy lock, no await before the journal write
  opt = opt || {}; const fillO = opt.fill || null; if (add && opt.limit != null && opt.limit !== '') return { ok: false, error: 'a price is for new trades only; Add contracts buys at the ask' };
  const r = P.rec, now = Date.now(), lg = cfg.guest ? () => {} : logSignal; // a guest book (son, gf) never writes into James's signal list
  if (!MAN_ON) return { ok: false, error: 'on-demand orders are switched off (MAN_ON=0)' };
  if (!r) return { ok: false, error: 'the journal is not loaded yet' };
  const sh = r[cfg.shut]; if (sh) return { ok: false, error: 'trading is stopped for today (' + sh + ')' };
  if (!MAN.syms.includes(sym)) return { ok: false, error: 'symbol must be one of ' + MAN.syms.join(', ') };
  if (side !== 'call' && side !== 'put') return { ok: false, error: 'side must be call or put' };
  qty = +qty; if (!Number.isInteger(qty) || qty < 1 || qty > MAN.maxQty) return { ok: false, error: 'quantity must be 1 to ' + MAN.maxQty };
  if (!marketOpen(now)) return { ok: false, error: 'market is closed' };
  const e = nowET(); if (e.min < MAN.from || e.min >= MAN.to) return { ok: false, error: 'on-demand entries run 9:30 to 16:00 ET' };
  r[cfg.key] = r[cfg.key] || { open: [], trades: [], pnl: 0 };
  const heldT = () => r[cfg.key].open.find(x => x.sym === sym && String(x.t0) === String(add)), tooMany = n => 'that would make ' + n + ' contracts in one trade; the limit is ' + MAN.maxCombined, gone = 'that position is not open (it may have just closed)';
  const fullMsg = MAN.maxOpen + ' on-demand positions are already open; close one first';
  if (add) { const h = heldT(); if (!h || h.type !== side) return { ok: false, error: gone }; if (h.qty + qty > MAN.maxCombined) return { ok: false, error: tooMany(h.qty + qty) }; }
  else if (r[cfg.key].open.length >= MAN.maxOpen && !r[cfg.key].open.some(x => x.sym === sym && x.type === side)) return { ok: false, error: fullMsg }; // with room full, a buy can still go through if it turns out to be a contract already held
  if (!fillO && P[cfg.busy]) return { ok: false, error: 'another on-demand order is being placed, try again in a moment' };
  if (!fillO) P[cfg.busy] = true;
  try {
    let bar = P.info[sym] && P.info[sym].bar; if (fillO) bar = { c: (bar && bar.c) || fillO.order.u, t: now }; // SPY/QQQ are tracked by the server; the other symbols get a one-off minute-bar price
    if (!bar && !CFG.syms.includes(sym)) { try { const bs = await pBars(sym); bar = bs && bs[bs.length - 1]; } catch (err) { return { ok: false, error: 'could not load a ' + sym + ' price (' + ((err && (err.code || err.message)) || 'error') + ')' }; } }
    const px = bar && bar.c, dir = side === 'call' ? 1 : -1, sig = { dir, trig: 'manual' };
    if (!(px > 0) || now - (bar.t + 60000) > 300000) return { ok: false, error: 'no fresh ' + sym + ' price yet (older than 5 minutes)' };
    const cap = MAN.idx.includes(sym) ? MAN.maxPrem : MAN.maxPremStk;
    let pk; if (fillO) pk = Object.assign({}, fillO.order.pk, { ask: fillO.ask, bid: fillO.bid }); else try { const h = add ? heldT() : null; if (add && !h) return { ok: false, error: gone }; pk = h ? await heldPick(h, cap) : await pickContract(sym, dir, px, cap, 0); } catch (err) { pk = { why: 'could not load option data (' + ((err && err.code) || 'error') + ')' }; }
    if (pk.why) { lg(sym, sig, px, 'skipped', 'on-demand ' + side + ': ' + pk.why); saveRec(); return { ok: false, error: pk.why }; }
    const wrong = contractMismatch(pk, side); if (wrong) { lg(sym, sig, px, 'skipped', 'on-demand ' + side + ': ' + wrong); saveRec(); return { ok: false, error: wrong }; }
    if (opt.quote) return { ok: true, quote: true, sym, side, inst: pk.inst, type: pk.type, strike: pk.strike, exp: pk.exp, bid: pk.bid, ask: pk.ask };
    const lim = !fillO && opt.limit != null && opt.limit !== '' ? +opt.limit : null;
    if (lim != null) { if (opt.inst && opt.inst !== pk.inst) return { ok: false, error: 'the contract changed to ' + pk.type + ' ' + pk.strike + '; check the price again' }; const bad = ML.checkPx(lim, pk.ask * 2); if (bad) return { ok: false, error: bad }; }
    const rest = lim != null && pk.ask > lim + 1e-9; // the ask is above his price: the order waits
    const wk = cfg.key === 'mank' ? (r[cfg.key].orders || []).filter(o => o.st === 'w' && (!fillO || o !== fillO.order)) : [], wkQ = wk.reduce((n, o) => n + o.qty, 0); // working buys hold their room, so two orders cannot overfill
    if (P.rec !== r || r[cfg.shut]) return { ok: false, error: 'the trading day changed or stopped while the order was being placed' };
    const same = add ? heldT() : r[cfg.key].open.find(x => x.inst === pk.inst); // looked up again after the wait for the quote
    if (add && !same) return { ok: false, error: gone };
    if (same && (same.manual || same.sellQty)) return { ok: false, error: 'that trade is being sold right now; try again in a moment' };
    if (same && same.qty + qty > MAN.maxCombined) return { ok: false, error: tooMany(same.qty + qty) };
    if (!same && r[cfg.key].open.length + wk.length >= MAN.maxOpen) return { ok: false, error: wk.length ? fullMsg + ' or cancel a working order' : fullMsg };
    const total = r[cfg.key].open.reduce((n, x) => n + x.qty, 0) + qty + wkQ; // James 2026-11-30: at most 9 contracts open per book, counted across all its open trades
    if (total > MAN.maxTotal) return { ok: false, error: 'that would make ' + total + ' contracts open; the limit is ' + MAN.maxTotal + ' across all open trades' };
    const cost = Math.round((rest ? lim : pk.ask) * 100 * qty * 100) / 100;
    if (cost > MAN.maxCost) { const why = qty + 'x ' + sym + ' ' + pk.type + ' ' + pk.strike + ' costs $' + cost.toFixed(0) + ', over the $' + MAN.maxCost + ' per-order limit; try fewer contracts'; lg(sym, sig, px, 'skipped', 'on-demand ' + side + ': ' + why); saveRec(); return { ok: false, error: why }; }
    const corr = cfg.guest ? null : manCapBlocks(r[cfg.key], sym, cost); /* James 2026-12-10: the manual $500 cap counts only his own manual trades, never the bots' */ // a guest book is simulated and kept out of James's correlation cap. Adding to a trade that is already open ignores the room held for unmade CSK entries (James 2026-12-09, option 3: the reserve refused his 1-contract add); the cap itself still applies
    if (corr) { const why = 'would push ' + sym + '-group open risk to $' + corr.next.toFixed(0) + ', over the $' + CORR_CAP_USD + ' correlation cap'; lg(sym, sig, px, 'skipped', 'on-demand ' + side + ': ' + why); saveRec(); return { ok: false, error: why }; }
    if (rest) { const o = { id: 'o' + now + '-' + (r[cfg.key].orders || []).length, side, sym, qty, limit: lim, u: px, t: now, st: 'w', la: pk.ask, lb: pk.bid, pk: { inst: pk.inst, type: pk.type, strike: pk.strike, exp: pk.exp, iv: pk.iv, delta: pk.delta, qAge: pk.qAge } }; (r[cfg.key].orders = r[cfg.key].orders || []).push(o); lg(sym, sig, px, 'limit placed', 'on-demand limit buy ' + qty + 'x ' + pk.type + ' ' + pk.strike + ' exp ' + pk.exp + ' at $' + lim.toFixed(2) + ' (ask $' + pk.ask.toFixed(2) + ')'); saveRec(); return { ok: true, working: true, id: o.id, sym, type: pk.type, strike: pk.strike, exp: pk.exp, qty, limit: lim, ask: pk.ask, bid: pk.bid }; }
    const lnote = fillO ? ' (limit $' + fillO.order.limit.toFixed(2) + ', waited ' + Math.round((now - fillO.order.t) / 1000) + ' s)' : '';
    if (same) {
      mergeLot(same, pk, qty, now, px);
      lg(sym, sig, px, 'entered', 'on-demand add ' + qty + 'x ' + pk.type + ' ' + pk.strike + ' exp ' + pk.exp + ' @ ask $' + pk.ask.toFixed(2) + lnote + ' (now ' + same.qty + ' at average $' + same.entryAsk.toFixed(2) + ')');
      saveRec();
      return { ok: true, sym, type: pk.type, strike: pk.strike, exp: pk.exp, sameDay: pk.exp === e.day, qty, ask: pk.ask, bid: pk.bid, cost, t0: same.t0, combined: true, total: same.qty, avg: same.entryAsk };
    }
    const p = { book: cfg.book, sym, dir, type: pk.type, strike: pk.strike, exp: pk.exp, inst: pk.inst, t0: now, entryAsk: pk.ask, entryBid: pk.bid, entryU: px, qAge: pk.qAge, qty, peak: pk.bid, iv: pk.iv, delta: pk.delta, flatMin: MAN.flat };
    r[cfg.key].open.push(p);
    lg(sym, sig, px, 'entered', 'on-demand ' + qty + 'x ' + pk.type + ' ' + pk.strike + ' exp ' + pk.exp + ' @ ask $' + pk.ask.toFixed(2) + lnote + ' (cost $' + cost.toFixed(0) + ')');
    saveRec();
    return { ok: true, sym, type: pk.type, strike: pk.strike, exp: pk.exp, sameDay: pk.exp === e.day, qty, ask: pk.ask, bid: pk.bid, cost, t0: now };
  } finally { if (!fillO) P[cfg.busy] = false; }
}
/* PARTIAL CLOSE (James 2026-11-27: "close 1 contract when you have more than 1"): p.sellQty = n sells n contracts at the bid and journals one trade row (reason 'manual partial'); the rest stays open with peak and the trailing-stop arm intact. */
async function manageManB(cfg, lazy) { // lazy (the 5 s manual loop only): save at once only when a trade row was added, otherwise at most every 10 s
  const mk = P.rec && P.rec[cfg.key], ords = mk && cfg.key === 'mank' ? (mk.orders || []).filter(o => o.st === 'w') : []; if (!mk || !(mk.open.length || ords.length)) return; // working limit buys (James's book) are checked even with nothing open
  const n0 = mk.trades.length;
  try {
    const qd = await rh('get_option_quotes', { instrument_ids: mk.open.map(x => x.inst).concat(ords.map(o => o.pk.inst)) }), by = {};
    (qd.results || []).forEach(z => { if (z.quote) by[z.quote.instrument_id] = z.quote; });
    const e = nowET(), now0 = Date.now(), inSession = marketOpen(now0), closeMin = mk.open.some(x => x.hold) ? await autoCloseMin(e.day) : null, g = guardCfg(cfg), row = (p, bid, n, reason) => { const pnl = Math.round((bid - p.entryAsk) * 100 * n * 100) / 100, u = P.info[p.sym] && P.info[p.sym].bar && P.info[p.sym].bar.c; mk.trades.push({ sym: p.sym, type: p.type, strike: p.strike, exp: p.exp, entryT: iso(p.t0), entryAsk: p.entryAsk, entryBid: p.entryBid, exitT: iso(Date.now()), exitBid: bid, exitAsk: p.live.ask, pnl, peakBid: p.peak, reason, trailArmT: p.trailAt ? iso(p.trailAt) : null, inst: p.inst, trig: 'manual', qty: n, entryU: p.entryU, exitU: u || null, entryQAge: p.qAge, exitQAge: p.live.age, lots: p.lots ? p.lots.slice() : undefined }); mk.pnl = Math.round((mk.pnl + pnl) * 100) / 100; };
    for (const p of mk.open.slice()) {
      const q = by[p.inst]; if (!q) continue; const bid = +q.bid_price; if (!(bid >= 0)) continue;
      const pl = HO.plan(p, { e, inSession, closeMin, qMs: q.updated_at ? Date.parse(q.updated_at) : null, nowMs: now0 }); // HOLD OVERNIGHT (James 2026-12-01): a held trade is never touched outside 9:30 to the close, waits for a quote from today, and has no automatic stop before 9:35 ET; a trade that is not held behaves as before
      if (pl.skip) continue;
      const due = pl.due, wait = pl.wait; // a stale quote never blocks a manual close or the 15:59 flat
      if (!p.manual && !p.sellQty && !due && q.updated_at && Date.now() - Date.parse(q.updated_at) > 180000) continue;
      if (!wait) p.peak = Math.max(p.peak || 0, bid); p.live = { bid, ask: +q.ask_price, t: Date.now(), age: q.updated_at ? Date.now() - Date.parse(q.updated_at) : null }; try { OL.note(P.rec && P.rec.day, p, bid, +q.ask_price); } catch (e) {} // open-position price log, logging only (openlog.js)
      if (p.sellQty) { const n = p.sellQty; p.sellQty = 0; if (Number.isInteger(n) && n >= 1 && n < p.qty) { row(p, bid, n, 'manual partial'); p.qty -= n; p.lim = null; continue; } p.manual = true; }
      if (p.lim) { if (p.manual || due || !inSession) p.lim = null; else if (ML.sellHit(p.lim, bid, q.updated_at ? Date.parse(q.updated_at) : NaN, now0)) { const L = p.lim, n = Math.min(L.n, p.qty), lf = { limit: L.px, orderT: iso(L.t), waitS: Math.round((now0 - L.t) / 1000) }; p.lim = null; row(p, bid, n, 'limit sell'); Object.assign(mk.trades[mk.trades.length - 1], lf); if (n < p.qty) p.qty -= n; else mk.open = mk.open.filter(x => x !== p); continue; } } // LIMIT SELL (James 2026-12-10): fills at the bid once a fresh bid reaches his price; the 15:59 flat or a market close cancels it
      if (!p.manual && !due && !wait && g.on && !p.trailAt && g.mode === 'trail' && bid >= p.entryAsk * (1 + g.gain / 100)) { p.trailAt = Date.now(); p.trailArmBid = bid; } // +gain% ARMS the trailing stop, it does not sell (James 2026-11-27)
      const reason = p.manual ? 'manual' : due ? 'time' : (!g.on || wait) ? null : p.trailAt ? (bid <= p.peak * (1 - g.trail / 100) ? 'trail stop' : null) : g.mode === 'close' && bid >= p.entryAsk * (1 + g.gain / 100) ? 'guard target' : bid <= p.entryAsk * (1 - g.loss / 100) ? 'guard stop' : null;
      if (reason) { row(p, bid, p.qty, reason); if (p.lim) mk.trades[mk.trades.length - 1].limCancelled = p.lim.px; mk.open = mk.open.filter(x => x !== p); } // a guard or trail stop replaces a working sell order
    }
    for (const o of ords) { // LIMIT BUYS (James 2026-12-10): fill at the ask once a fresh ask is at or below his price; all of today's checks run again at the fill
      if (o.st !== 'w') continue; const q = by[o.pk.inst]; if (q) { o.la = +q.ask_price; o.lb = +q.bid_price; }
      const v = ML.buyStep(o, q, now0, e.min, inSession); if (v.expire) { o.st = 'x'; o.why = v.expire; o.endT = now0; continue; } if (v.fill == null) continue;
      const res = await manualEnterB(cfg, o.sym, o.side, o.qty, '', { fill: { order: o, ask: v.fill, bid: +q.bid_price } }); o.endT = now0;
      if (res && res.ok) { o.st = 'f'; o.fillPx = v.fill; } else { o.st = 'c'; o.why = (res && res.error) || 'refused at the fill'; }
    }
    if (!cfg.guest) { try { MA.log(mk, e.min, Engine.et, now0); } catch (err) { /* alerts are logging only */ } }
    if (lazy && mk.trades.length === n0) saveRecSoon(); else saveRec();
  } catch (err) { if (/\b429\b/.test(String(err && err.message))) MF.pausedUntil = Date.now() + 60000; /* never disturb another book; after a rate limit the 5 s loop rests, the 20 s tick carries on */ }
}
async function manageMan() { return manageManB(MANCFG); }
function manLimitSell(sym, t0, n, px) { // James's book only: a working sell order on one open trade (p.lim); manageManB fills it
  const mk = P.rec && P.rec.mank, p = mk && mk.open.find(x => x.sym === sym && String(x.t0) === String(t0));
  if (!p) return { ok: false, error: 'that position is not open (it may have just closed)' };
  if (!marketOpen(Date.now())) return { ok: false, error: 'market is closed' };
  if (p.manual || p.sellQty) return { ok: false, error: 'that trade is being sold right now' };
  n = n == null || n === '' ? p.qty : +n; if (!Number.isInteger(n) || n < 1 || n > p.qty) return { ok: false, error: 'contracts must be 1 to ' + p.qty };
  const bad = ML.checkPx(px); if (bad) return { ok: false, error: bad };
  p.lim = { px: +px, n, t: Date.now() }; saveRec(); slog('man_limit_sell', { sym, px: +px, n });
  return { ok: true, px: +px, n, bid: p.live ? p.live.bid : null };
}
function manCancel(id, sym, t0) { // James's book only: cancel a working buy (id) or the sell order on one trade (sym + t0)
  const mk = P.rec && P.rec.mank; if (!mk) return { ok: false, error: 'the journal is not loaded yet' };
  if (id) { const o = (mk.orders || []).find(x => x.id === id); if (!o || o.st !== 'w') return { ok: false, error: 'that order is no longer working (it may have just filled)' }; o.st = 'c'; o.why = 'cancelled by you'; o.endT = Date.now(); saveRec(); return { ok: true }; }
  const p = mk.open.find(x => x.sym === sym && String(x.t0) === String(t0)); if (!p || !p.lim) return { ok: false, error: 'no working sell order on that trade' };
  p.lim = null; saveRec(); return { ok: true };
}
/* HOLD OVERNIGHT switch (James 2026-12-01). One open trade of James's manual book: on = keep it past 15:59 ET (only if it expires after today), off = sold at 15:59 ET as before. Off by default on every new trade. */
function setHold(sym, t0, on) {
  const r = P.rec, mk = r && r.mank; sym = String(sym).toUpperCase();
  if (on !== '1' && on !== '0') return { ok: false, error: 'on must be 1 or 0' };
  const p = mk && mk.open.find(x => x.sym === sym && String(x.t0) === String(t0));
  if (!p) return { ok: false, error: 'that position is not open (it may have just closed)' };
  if (p.manual || p.sellQty) return { ok: false, error: 'that trade is being sold right now' };
  if (on === '1') {
    if (r.day !== nowET().day) return { ok: false, error: 'the trading day is changing; try again in a moment' };
    if (!HO.canHold(p, r.day)) return { ok: false, error: 'this option expires today, so it is sold at 3:59 PM ET; only an option that expires after today can be held overnight' };
  }
  p.hold = on === '1'; p.holdAt = p.hold ? iso(Date.now()) : null; saveRec();
  slog('hold_set', { sym, on: p.hold, exp: p.exp });
  return { ok: true, hold: p.hold, exp: p.exp };
}
/* FAST CHECK OF JAMES'S MANUAL TRADES (James's yes 2026-11-30: "check manual trades every 5 seconds"). Re-prices mank and runs its guardrails between ticks, so its stops can trigger on prices the 20 s tick never saw. Guest, auto and strategy books stay on the tick. Same P.busy lock as the tick and a manual close, so one position cannot be closed twice. It stands down when the next tick is nearly due (a tick that finds P.busy is skipped for every book). MAN_FAST_MS=0 turns it off. */
const MAN_FAST_MS = process.env.MAN_FAST_MS === undefined ? 5000 : +process.env.MAN_FAST_MS || 0, MF = { n: 0, last: null, pausedUntil: 0 };
async function fastMan() {
  const mk = P.rec && P.rec.mank, now = Date.now();
  if (P.busy || !P.ctl.running || !S.connected || !mk || !(mk.open.length || (mk.orders || []).some(o => o.st === 'w')) || !marketOpen(now) || P.rec.day !== nowET().day) return;
  if (!P.lastTick || now - P.lastTick > TICK_MS - 1500 || now < MF.pausedUntil) return;
  P.busy = true; P.busySince = now; P.stage = 'fastMan';
  try { await manageManB(MANCFG, true); MF.n++; MF.last = new Date().toISOString(); } catch (e) { /* the 20 s tick will retry */ } finally { P.busy = false; P.busySince = 0; P.stage = ''; }
}
/* FAST CHECK OF AUTO TRADES (James 2026-12-01, "c. yes": 5 s instead of the 20 s tick, for the price-based exits: option stop, give-back, break-even, +100% sell, stock stop). Trend flip and no-progress are bar based and stay as they are. Same P.busy lock and 429 rest as fastMan; AUTO.manage also refuses to run twice at once. AUTO_FAST_MS=0 turns it off. Costs 2 extra requests per pass while an auto trade is open (option quote and latest stock price). */
const AUTO_FAST_MS = process.env.AUTO_FAST_MS === undefined ? 5000 : +process.env.AUTO_FAST_MS || 0, AF = { n: 0, last: null, pausedUntil: 0 };
async function fastAuto() {
  const ak = P.rec && P.rec.autok, now = Date.now();
  if (P.busy || !P.ctl.running || !S.connected || !ak || !ak.open.length || !(marketOpen(now) || autoOffSession(now)) || P.rec.day !== nowET().day) return;
  if (!P.lastTick || now - P.lastTick > TICK_MS - 1500 || now < AF.pausedUntil) return;
  P.busy = true; P.busySince = now; P.stage = 'fastAuto';
  try { await AUTO.manage(); AF.n++; AF.last = new Date().toISOString(); } catch (err) { if (/\b429\b/.test(String(err && err.message))) AF.pausedUntil = Date.now() + 60000; /* the 20 s tick retries */ } finally { P.busy = false; P.busySince = 0; P.stage = ''; }
}
/* FAST CHECK OF ORB15 TRADES (James 2026-12-05: "yes, build 1 and 4 for ORB15", after he asked whether the 20 s tick costs ORB profit). TIMING ONLY: no ORB rule, entry, exit, size or limit changes. While an ORB15 trade (r.orbk) is open this runs every ORB_FAST_MS (default 4 s, floor 2 s, ORB_FAST_MS=0 turns it off) and does exactly what the tick does for that book: (1) when a new completed 1-minute bar should exist, reloads the underlying's bars through the SAME pBars loader and Engine.latest call the tick uses (pBars drops the still-forming minute, so the stock stop, 1.25R target and break-even still see completed bars only, now seen seconds after the minute closes instead of up to 20 s); (2) re-prices the option and runs manageOrb(true), the same exit code as the tick (premium stop at -50%, stock stop, target, break-even, flat at 15:30). Only ORB15 (orbk), not ORBN or any other book. Same P.busy lock and 'not within 1.5 s of the next tick' rule as fastMan/fastAuto; rests 60 s after a 429. Each closed trade carries via: 'fast' or 'tick'. */
const ORB_FAST_MS = process.env.ORB_FAST_MS === undefined ? 4000 : +process.env.ORB_FAST_MS || 0, ORBF = { n: 0, bars: 0, last: null, pausedUntil: 0, lastErr: '', errAt: 0, barTry: {} };
async function fastOrb() {
  const ob = P.rec && P.rec.orbk, now = Date.now();
  if (P.busy || !P.ctl.running || !S.connected || !ob || !ob.open.length || !marketOpen(now) || P.rec.day !== nowET().day) return;
  if (!P.lastTick || now - P.lastTick > TICK_MS - 1500 || now < ORBF.pausedUntil) return;
  P.busy = true; P.busySince = now; P.stage = 'fastOrb';
  try {
    const want = Math.floor(now / 60000) * 60000 - 60000; // begin time of the newest minute that should be complete by now
    for (const s of Array.from(new Set(ob.open.map(x => x.sym)))) {
      const have = P.bars[s] && P.bars[s].length ? P.bars[s][P.bars[s].length - 1].t : 0;
      if (have >= want || now - (ORBF.barTry[s] || 0) < 4000) continue; // already current, or tried within the last 4 s (a quiet minute may have no bar yet)
      ORBF.barTry[s] = now;
      const bars = await pBars(s, false);
      if (bars.length >= 60) { P.bars[s] = bars; P.info[s] = Engine.latest(bars, Object.assign({ emaFilter: EMA_FILTER }, TRIG_CFG, {})); ORBF.bars++; } // same assignment as the tick, regular hours
    }
    ORBF.lastErr = ''; await manageOrb(true); ORBF.n++; ORBF.last = new Date().toISOString();
    if (/\b429\b/.test(ORBF.lastErr)) ORBF.pausedUntil = Date.now() + 60000;
  } catch (err) { if (/\b429\b/.test(String(err && err.message))) ORBF.pausedUntil = Date.now() + 60000; /* the 20 s tick retries */ } finally { P.busy = false; P.busySince = 0; P.stage = ''; }
}
async function manageSon() { return manageManB(SONCFG); }
async function manageGf() { return manageManB(GFCFG); }
const MANUAL_BOOKS = { auto: ['autok', () => AUTO.manage()], auto1a: ['auto1ak', () => AUTO1A.manage()], auto2: ['auto2k', () => AUTO2.manage()], auto3: ['auto3k', () => BOOK.tick()], gsw: ['gswk', () => GSW.tick()], am9: ['am9k', () => AM9.tick()], exh: ['exhk', () => EXH.tick()], man: ['mank', manageMan], son: ['sonk', manageSon], gf: ['gfk', manageGf], orb: ['orbk', manageOrb], orbn: ['orbnk', manageOrbN], x9: ['x9k', x9Manage], fp: ['fpk', fpManage], csk: ['csk', cskManage], cdr: ['cdrk', cdrManage] };
/* AUTO BOOK (James 2026-11-28: "push this to live only on my page"). James only, paper, simulated fills, no broker order. Switch r.autoOn is a POSITIVE flag in today's record, so every new day (and a record made before this code) starts OFF. Rules in auto_live.js; they are NOT validated (bt39 failed). AUTO_ON=0 disables new entries on the server. */
const AUTO_ON = process.env.AUTO_ON !== '0', AUTO_CLOSE = {};
async function autoCloseMin(day) { // today's closing minute from the Alpaca calendar (early closes); null = unknown, and then there are no entries
  const c = AUTO_CLOSE[day] || (AUTO_CLOSE[day] = { min: null, at: 0 });
  if (!c.min && Date.now() - c.at > 60000) { c.at = Date.now(); try { const rows = await apTradeGet('/v2/calendar', { start: day, end: day }), row = (rows || []).find(x => x.date === day); if (row && /^\d\d:\d\d$/.test(row.close)) c.min = (+row.close.slice(0, 2)) * 60 + (+row.close.slice(3)); } catch (e) { slog('auto_calendar_error', { e: String((e && e.message) || e).slice(0, 80) }); } }
  return c.min;
}
function autoLevels(sym, day) { // fail closed: no entry without today's higher-timeframe levels and yesterday's volume profile; the 9:30-10:00 range joins after 10:00
  const x = P.lvxSt && P.lvxSt[sym], lv = P.lv && P.lv[sym]; if (!x || !x.htf || x.htf.ref !== day || !x.vp) return null;
  return AutoLive.levelList(Object.assign({}, x.htf, { poc: x.vp.poc, vah: x.vp.vah, val: x.vp.val, orh: lv && lv.orh, orl: lv && lv.orl }));
}
async function autoLatest(syms) { // latest stock trade per symbol (IEX, free feed), for the stock stop of open auto trades
  const d = await ap('/v2/stocks/trades/latest', { symbols: syms.join(','), feed: 'iex' }), out = {};
  Object.keys(d.trades || {}).forEach(k => { const z = d.trades[k]; if (z && +z.p > 0) out[k] = { p: +z.p, t: Date.parse(z.t) }; });
  return out;
}
const AUTO = AutoLive.create({ master: AUTO_ON, now: () => Date.now(), rec: () => P.rec, save: () => saveRec(), logSignal: (a, b, c, d, e) => logSignal(a, b, c, d, e), marketOpen: () => marketOpen(Date.now()), earlyOpen: () => autoEarlyNow(Date.now()), minOf: ms => Engine.et(ms).min, dayOf: ms => Engine.et(ms).day, closeMin: autoCloseMin, levels: autoLevels, latest: autoLatest, quotes: ids => cskQuotes(ids), pick: (sym, dir, px, cap) => pickContract(sym, dir, px, cap, 0), corrBlocks: () => null /* open-risk cap removed James 2026-12-10 (paper testing) */ });
async function manageAuto() { return AUTO.manage(); }
/* AUTO v1a. PAPER, SIMULATED FILLS. Since 2026-12-10 (James: "keep v1 as is. for v1a drop my 50 take and -10 cut. keep v1s exits and add the two bar exit", and "Remove it" for the +$150 daily shut-off): AUTO v1's signals, hours and exits plus bt68's "two bars against" exit (src/auto_1a.js); its own journal r.auto1ak and own open-risk limit. Was (2026-12-08 to 2026-12-10): +$50 take, -$10 cut, off for the day at +$150. */
const A1A = require('./src/auto_1a.js');
const AUTO1A = AutoLive.create({ key: 'auto1ak', name: 'auto1a', master: AUTO_ON, now: () => Date.now(), rec: () => P.rec, save: () => saveRec(), logSignal: (a, b, c, d, e) => logSignal(a, b, c, d, e), marketOpen: () => marketOpen(Date.now()), earlyOpen: () => autoEarlyNow(Date.now()), minOf: ms => Engine.et(ms).min, dayOf: ms => Engine.et(ms).day, closeMin: autoCloseMin, levels: autoLevels, latest: autoLatest, quotes: ids => cskQuotes(ids), pick: (sym, dir, px, cap) => pickContract(sym, dir, px, cap, 0),
  corrBlocks: () => null /* open-risk cap removed James 2026-12-10 */, extraExit: p => A1A.exit(p, P.bars[p.sym], Date.now()) });
async function fast1a() { // every 2 s while a v1a trade is open, so the $10 cut is seen quickly; backs off on a quote rate limit like the AUTO fast check
  const now = Date.now(), r = P.rec; if (!P.ctl.running || !S.connected || now < AF.pausedUntil || !r || r.day !== nowET().day || !marketOpen(now) || !(r.auto1ak && r.auto1ak.open.length)) return;
  try { await AUTO1A.manage(); } catch (e) { if (/429/.test(String(e && e.message))) AF.pausedUntil = Date.now() + 60000; }
}
/* AUTO v2 and v3 (James 2026-12-08, "build both"; docs/auto-v2-v3-spec.md). PAPER, SIMULATED FILLS, no broker order. Both follow the AUTO switch; AUTO itself is unchanged. The live book comes from James's PC (POST /api/bookfeed). BOOKAUTO=0 turns both off. */
const SL = require('./src/stack_log.js'); // finished book stacks from James's PC, log only (docs/EXPERIMENT_LOG.md)
const OV = require('./src/opt_vol.js'); // today's option volume by strike from James's PC, display only
const BOOK_ON = AUTO_ON && process.env.BOOKAUTO !== '0', BOOK_FEED_KEY = process.env.BOOK_FEED_KEY || '';
const BOOK = BookAuto.create({ now: () => Date.now(), rec: () => P.rec, save: () => saveRec(), logSignal: (a, b, c, d, e) => logSignal(a, b, c, d, e), minOf: ms => Engine.et(ms).min,
  on: r => !BOOK_ON ? 'switched off on the server' : r.autoOn !== true ? 'off' : r.shut ? 'stopped for the day' : !marketOpen(Date.now()) || r.day !== nowET().day ? 'market closed' : null,
  latest: autoLatest, quotes: ids => cskQuotes(ids), pick: (sym, dir, px, cap) => pickContract(sym, dir, px, cap, 0), onFeed: (syms, news) => GSW.onFeed(syms, news) });
/* GAMMA SWITCH (James 2026-12-08). PAPER, SIMULATED FILLS. Follows the AUTO switch like v2 and v3. Its running total and pause live in kv gswitch; no entry until that has been read. */
let gswState = null;
const GSW = GammaSwitch.create({ now: () => Date.now(), rec: () => P.rec, save: () => saveRec(), logSignal: (a, b, c, d, e) => logSignal(a, b, c, d, e), minOf: ms => Engine.et(ms).min,
  on: r => !BOOK_ON ? 'switched off on the server' : r.autoOn !== true ? 'off' : r.shut ? 'stopped for the day' : !marketOpen(Date.now()) || r.day !== nowET().day ? 'market closed' : null,
  gex: s => { const g = P.lvxSt && P.lvxSt[s] && P.lvxSt[s].gex; return g && Engine.et(g.asOf).day === nowET().day ? g : null; },
  quotes: ids => cskQuotes(ids), pick: (sym, dir, px, cap) => pickContract(sym, dir, px, cap, 0), state: () => gswState, saveState: () => { kset('gswitch', gswState).catch(() => {}); } });
const AUTO2 = AutoLive.create({ key: 'auto2k', name: 'auto2', regularOnly: true, master: BOOK_ON, now: () => Date.now(), rec: () => P.rec, save: () => saveRec(), logSignal: (a, b, c, d, e) => logSignal(a, b, c, d, e), marketOpen: () => marketOpen(Date.now()), earlyOpen: () => false, minOf: ms => Engine.et(ms).min, dayOf: ms => Engine.et(ms).day, closeMin: autoCloseMin, levels: autoLevels, latest: autoLatest, quotes: ids => cskQuotes(ids), pick: (sym, dir, px, cap) => pickContract(sym, dir, px, cap, 0),
  corrBlocks: () => null /* open-risk cap removed James 2026-12-10 */, gate: BOOK.gate, extraExit: BOOK.wallExit });
/* EXHAUSTION BOOK (James 2026-12-11: "build this strategy out. exhaustion"; docs/exhaustion-spec.md). PAPER, SIMULATED FILLS, journal r.exhk. Own try/catch. EXH=0 turns it off. */
const EXH_ON = process.env.EXH !== '0';
const EXH = Exh.create({ now: () => Date.now(), rec: () => P.rec, save: () => saveRec(), logSignal: (a, b, c, d, e) => logSignal(a, b, c, d, e), minOf: ms => Engine.et(ms).min,
  on: r => !EXH_ON ? 'switched off on the server' : r.shut ? 'stopped for the day' : !marketOpen(Date.now()) || r.day !== nowET().day ? 'market closed' : null,
  bars: sym => (P.bars[sym] || []).filter(b => b.day === nowET().day),
  price: sym => { const now = Date.now(), bp = P.bookPx && P.bookPx[sym], a = P.exhPx && P.exhPx[sym]; return bp && now - bp.t <= 15000 ? bp : a && now - a.t <= 15000 ? a : null; }, // Moomoo book price first, else the latest IEX trade
  quotes: ids => cskQuotes(ids), pick: (sym, dir, px, cap) => pickContract(sym, dir, px, cap, 0) });
let exhBusy = false, exhPausedUntil = 0;
async function exhLoop() { // 2 s
  const now = Date.now(); if (exhBusy || !EXH_ON || !P.ctl.running || !S.connected || now < exhPausedUntil || now < AF.pausedUntil || !P.rec || P.rec.day !== nowET().day || !marketOpen(now)) return; exhBusy = true;
  try {
    if (EXH.wants()) { const need = ['SPY', 'QQQ'].filter(s => !(P.bookPx && P.bookPx[s] && now - P.bookPx[s].t <= 15000)); if (need.length) P.exhPx = Object.assign(P.exhPx || {}, await autoLatest(need)); }
    await EXH.tick(); P.exhErr = '';
  } catch (e) { P.exhErr = String(e && e.message || e).slice(0, 120); if (/429/.test(P.exhErr)) exhPausedUntil = Date.now() + 300000; } finally { exhBusy = false; }
}
/* CRYPTO BOOK (James 2026-12-12: "i want to have one cryto running 24/7 ... i want this running today"; src/cry.js, docs/crypto-spec.md). PAPER, SIMULATED FILLS at the live Alpaca crypto bid/ask. State in kv `cry` (positions last days).
   Alpaca crypto data through the timed ap() helper, NO ORDERS of any kind. Account guards (daily loss, 3-loss pause, 5% drawdown emergency stop) live in src/cry.js. CRY=0 turns it off. */
const CRY_ON = process.env.CRY !== '0';
const cryCache = { bars: {}, q: { t: 0, v: {} }, savedAt: 0, sig: '' };
let cryErr = '', cryBusy = false;
async function cryBars(sym) { // closed 4-hour bars only, oldest first. Alpaca answers 42 bars a page, so follow the page token (a week-old last bar was seen in the first deploy)
  const c = cryCache.bars[sym], now = Date.now(); if (c && now - c.t < 60000) return c.v;
  const raw = []; let tok = '';
  for (let pg = 0; pg < 12; pg++) {
    const j = await ap('/v1beta3/crypto/us/bars', Object.assign({ symbols: sym, timeframe: '4Hour', start: new Date(now - 14 * 864e5).toISOString(), limit: 1000, sort: 'asc' }, tok ? { page_token: tok } : {}));
    raw.push(...((j.bars || {})[sym] || [])); tok = j.next_page_token || ''; if (!tok) break;
  }
  const v = raw.map(b => ({ t: Date.parse(b.t), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v })).filter(b => b.t + Cry.K.BAR_MS <= now);
  cryCache.bars[sym] = { t: now, v }; return v;
}
async function cryQuotes() {
  const now = Date.now(); if (now - cryCache.q.t < 8000) return;
  const j = await ap('/v1beta3/crypto/us/latest/quotes', { symbols: Cry.SYMS.join(',') }), v = {};
  for (const s of Cry.SYMS) { const q = (j.quotes || {})[s]; if (q) v[s] = { bid: +q.bp, ask: +q.ap, t: Date.parse(q.t) }; }
  cryCache.q = { t: now, v };
}
/* Real ORDERS for the crypto book go to the Alpaca PAPER account only: apTrade's base URL is hard-coded to paper-api (see above), never read from env. CRY_REAL_ORDERS=0 falls back to simulated fills. (James 2026-12-12: "real alpaca paper orders") */
const CRY_REAL = process.env.CRY_REAL_ORDERS !== '0' && USE_ALPACA;
const cryQtyStr = q => q.toFixed(9).replace(/0+$/, '').replace(/\.$/, '');
async function cryWaitFilled(id) { // market orders fill at once on paper; wait a few seconds, then cancel what is left
  for (let i = 0; i < 8; i++) { const o = await apTrade('GET', '/v2/orders/' + id); if (['filled', 'canceled', 'expired', 'rejected', 'done_for_day'].includes(o.status)) return o; await new Promise(r => setTimeout(r, 1000)); }
  try { await apTrade('DELETE', '/v2/orders/' + id); } catch (e) { /* already done */ }
  return apTrade('GET', '/v2/orders/' + id);
}
async function cryOrder(sym, side, qty, cid) {
  try {
    const o0 = await apTrade('POST', '/v2/orders', { symbol: sym, qty: cryQtyStr(qty), side, type: 'market', time_in_force: 'gtc', client_order_id: cid });
    const o = o0.status === 'filled' ? o0 : await cryWaitFilled(o0.id);
    return { id: o.id, filled: +o.filled_qty || 0, avg: +o.filled_avg_price || 0, status: o.status, why: o.status === 'filled' ? '' : 'order ' + o.status };
  } catch (e) {
    const m = String((e && e.message) || e);
    if (side === 'sell' && /insufficient|does not exist|40410000/i.test(m)) { // sell more than Alpaca holds: sell what it holds, or report that nothing is held
      let p = null; try { p = await apTrade('GET', '/v2/positions/' + sym.replace('/', '')); } catch (e2) { return { filled: 0, noPosition: true, why: 'no position at Alpaca' }; }
      const have = +p.qty_available || +p.qty || 0; if (have > 0 && have < qty) return cryOrder(sym, side, have, cid + 'r');
    }
    return { filled: 0, why: m.slice(0, 140) };
  }
}
const CRY = Cry.create(Object.assign({ now: () => Date.now(), load: () => kget('cry'), bars: sym => cryBars(sym), quote: sym => cryCache.q.v[sym] || null, logSignal: (a, b, c, d, e) => logSignal(a, b, c, d, e),
  save: async st => { const sig = JSON.stringify([st.open.length, st.trades.length, st.halted, st.seen, st.notes.length, st.open.map(p => p.manual || p.exiting || '')]), now = Date.now(); // live marks only every 5 min, anything that changed at once (Supabase egress)
    if (sig !== cryCache.sig || now - cryCache.savedAt >= 300000) { await kset('cry', st); cryCache.sig = sig; cryCache.savedAt = now; } } },
  CRY_REAL ? { buy: async (sym, qty, cid) => { const o = await cryOrder(sym, 'buy', qty, cid); if (o.filled > 0) { try { const p = await apTrade('GET', '/v2/positions/' + sym.replace('/', '')); o.held = Math.min(o.filled, +p.qty); } catch (e) { /* held falls back to filled */ } } return o; }, sell: (sym, qty, cid) => cryOrder(sym, 'sell', qty, cid) } : {}));
async function cryLoop() { // 20 s, 24/7
  if (cryBusy || !CRY_ON) return; cryBusy = true;
  try { await cryQuotes(); await CRY.tick(); cryErr = ''; } catch (e) { cryErr = String(e && e.message || e).slice(0, 120); } finally { cryBusy = false; }
}
/* CRYPTO DIP BOOK (CRD; James 2026-12-12: "why don't you build the dip buying ... show me the $ after fees so there is no deception ... we will start with a negative baseline"; src/crd.js, docs/crypto-spec.md). PAPER. Real orders in the Alpaca PAPER account through the same paper-only cryOrder as the 4-hour book (CRY_REAL_ORDERS=0 simulates). State in kv `crd`. CRD=0 turns it off. */
const CRD_ON = process.env.CRD !== '0';
const crdCache = { bars: {}, savedAt: 0, sig: '' };
let crdErr = '', crdBusy = false;
async function crdBars(sym) { // closed 5-minute (BTC) or 15-minute (ETH) bars of the last 3 hours, oldest first; follows Alpaca's page token
  const c = crdCache.bars[sym], now = Date.now(); if (c && now - c.t < 20000) return c.v;
  const raw = []; let tok = '';
  for (let pg = 0; pg < 6; pg++) {
    const j = await ap('/v1beta3/crypto/us/bars', Object.assign({ symbols: sym, timeframe: Crd.K.BARS[sym] + 'Min', start: new Date(now - 3 * 3600e3).toISOString(), limit: 1000, sort: 'asc' }, tok ? { page_token: tok } : {}));
    raw.push(...((j.bars || {})[sym] || [])); tok = j.next_page_token || ''; if (!tok) break;
  }
  const bm = Crd.barMs(sym), v = raw.map(b => ({ t: Date.parse(b.t), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v })).filter(b => b.t + bm <= now);
  crdCache.bars[sym] = { t: now, v }; return v;
}
const CRD = Crd.create(Object.assign({ now: () => Date.now(), load: () => kget('crd'), bars: sym => crdBars(sym), quote: sym => cryCache.q.v[sym] || null, logSignal: (a, b, c, d, e) => logSignal(a, b, c, d, e),
  blocked: sym => ((CRY.state() || {}).open || []).some(p => p.sym === sym) ? 'the 4-hour crypto book holds ' + sym : null, // one book per coin at a time: Alpaca nets positions per coin
  save: async st => { const sig = JSON.stringify([st.open.length, st.trades.length, st.halted, st.seen, st.notes.length, st.open.map(p => p.manual || p.exiting || '')]), now = Date.now();
    if (sig !== crdCache.sig || now - crdCache.savedAt >= 300000) { await kset('crd', st); crdCache.sig = sig; crdCache.savedAt = now; } } },
  CRY_REAL ? { buy: async (sym, qty, cid) => { const o = await cryOrder(sym, 'buy', qty, cid); if (o.filled > 0) { try { const p = await apTrade('GET', '/v2/positions/' + sym.replace('/', '')); o.held = Math.min(o.filled, +p.qty); } catch (e) { /* held falls back to filled */ } } return o; }, sell: (sym, qty, cid) => cryOrder(sym, 'sell', qty, cid) } : {}));
async function crdLoop() { // 20 s, 24/7
  if (crdBusy || !CRD_ON) return; crdBusy = true;
  try { await cryQuotes(); await CRD.tick(); crdErr = ''; } catch (e) { crdErr = String(e && e.message || e).slice(0, 120); } finally { crdBusy = false; }
}
/* 9AM BOOK (James 2026-12-09: "build this strategy out for us to create a new book called 9am"; docs/9am-spec-DRAFT.md). PAPER, SIMULATED FILLS, journal r.am9k. Not in the correlation cap (James: no). AM9=0 turns it off. */
const AM9_ON = process.env.AM9 !== '0';
const AM9 = Am9.create({ now: () => Date.now(), rec: () => P.rec, save: () => saveRec(), logSignal: (a, b, c, d, e) => logSignal(a, b, c, d, e), minOf: ms => Engine.et(ms).min,
  on: r => !AM9_ON ? 'switched off on the server' : r.shut ? 'stopped for the day' : !marketOpen(Date.now()) || r.day !== nowET().day ? 'market closed' : null,
  bars: sym => (P.bars[sym] || []).filter(b => b.day === nowET().day),
  price: sym => { const now = Date.now(), bp = P.bookPx && P.bookPx[sym], a = P.am9Px && P.am9Px[sym]; return bp && now - bp.t <= 15000 ? bp : a && now - a.t <= 15000 ? a : null; }, // Moomoo book price first, else the latest IEX trade
  quotes: ids => cskQuotes(ids), pick: (sym, dir, px, cap) => pickContract(sym, dir, px, cap, 0) });
let am9Busy = false, am9PausedUntil = 0;
async function am9Loop() { // 2 s
  const now = Date.now(); if (am9Busy || !AM9_ON || !P.ctl.running || !S.connected || now < am9PausedUntil || now < AF.pausedUntil || !P.rec || P.rec.day !== nowET().day || !marketOpen(now)) return; am9Busy = true;
  try {
    if (AM9.wants()) { const need = ['SPY', 'QQQ'].filter(s => !(P.bookPx && P.bookPx[s] && now - P.bookPx[s].t <= 15000)); if (need.length) P.am9Px = Object.assign(P.am9Px || {}, await autoLatest(need)); }
    await AM9.tick(); P.am9Err = '';
  } catch (e) { P.am9Err = String(e && e.message || e).slice(0, 120); if (/429/.test(P.am9Err)) am9PausedUntil = Date.now() + 300000; } finally { am9Busy = false; }
}
let bookTicks = 0, bookBusy = false, bookPausedUntil = 0;
async function bookLoop() { // 2 s: v3 order and exits; v2 exits every third pass (about 6 s)
  const now = Date.now(); // backs off on a quote rate limit, its own or AUTO's, so it cannot slow AUTO down
  if (bookBusy || !P.ctl.running || !S.connected || now < bookPausedUntil || now < AF.pausedUntil || !P.rec || P.rec.day !== nowET().day || !marketOpen(now)) return; bookBusy = true;
  try { await BOOK.tick(); if (++bookTicks % 3 === 0) await AUTO2.manage();
    if (!gswState) gswState = (await kget('gswitch')) || { n: 0, pnl: 0, paused: '' };
    await GSW.tick(); P.bookErr = ''; } catch (e) { P.bookErr = String(e && e.message || e).slice(0, 120); if (/429/.test(P.bookErr)) bookPausedUntil = Date.now() + 300000; } finally { bookBusy = false; }
}
/* BOOKS ROSTER (James 2026-12-10: "build a full card for all 'live' bots. anything we have paused or retired put just in a list at the bottom"). DISPLAY ONLY. Status comes from the switches the server is actually running with, so a book switched off or paused shows in the bottom list and a switched-on book gets its card. s: 'live' | 'paused' | 'retired'. */
function rosterOut() {
  const gp = gswState && gswState.paused, fp = P.gfdSt && P.gfdSt.paused, sc = x => !!x;
  const R = [['auto', 'AUTO v1', AUTO_ON, 'switched off on the server (AUTO_ON=0)'], ['v1a', 'AUTO v1a', BOOK_ON, 'switched off on the server (follows the Auto switch)'], ['v2', 'AUTO v2', BOOK_ON, 'switched off on the server (follows the Auto switch)'], ['v3', 'AUTO v3', BOOK_ON, 'switched off on the server (follows the Auto switch)'],
    ['gsw', 'Gamma switch', BOOK_ON && !gp, gp ? 'paused by its own rule: ' + gp : 'switched off on the server'], ['gfd', 'Gamma Fade', GFD_ON && !fp, fp ? 'paused by its own rule: ' + fp : 'switched off (GFD_ON=0)'], ['am9', '9AM', AM9_ON, 'switched off on the server (AM9=0)'], ['exh', 'Exhaustion', EXH_ON, 'switched off on the server (EXH=0)'],
    ['orb', 'ORB15', ORB_ON, 'paused (ORB_ON=0). It was paused 2026-11-24 and resumed 2026-12-07'], ['orbn', 'ORBN', ORBN_ON, 'paused by James 2026-11-24 (ORB15 on the next-expiry option)'], ['orb2', 'ORB15-2', ORB2_ON, 'switched off (ORB2_ON=0)'], ['ocs', 'ORB credit spread', OCS_ON, 'switched off (OCS_ON=0)'], ['gpf', 'Gamma pin fly', GPF_ON, 'switched off (GPF_ON=0)'],
    ['csk', 'CSK', CSK_ON, 'switched off on the server (CSK_ON=0)'], ['cdr', 'Iron condor (CDR)', CDR_ON, 'switched off on the server (CDR_ON=0)'], ['x9', 'X9', X9_ON, 'paused by James 2026-11-24 (EMA9 x VWAP crossover)'],
    ['ssc', 'SPY scalper', sc(typeof SSCP !== 'undefined' && SSCP), 'switched off (SPYSCALP=0)'], ['ssc2', 'SPY scalper v2', sc(typeof SSCP2 !== 'undefined' && SSCP2), 'switched off (SPYSCALP2=0)'], ['ssc3', 'SPY scalper v3', sc(typeof SSCP3 !== 'undefined' && SSCP3), 'switched off (SPYSCALP3=0)'], ['ssc3q', 'QQQ scalper v3', sc(typeof SSCP3Q !== 'undefined' && SSCP3Q), 'switched off (SPYSCALP3=0)'], ['cry', 'Crypto 4h', CRY_ON, 'switched off (CRY=0)'], ['crd', 'Crypto dip 1h', CRD_ON, 'switched off (CRD=0)']];
  const out = R.map(([k, n, on, why]) => ({ k, n, s: on ? 'live' : 'paused', why: on ? '' : why }));
  const fpi = FP_ON ? null : { k: 'fp', n: 'FP (fair pricing)', s: 'retired', why: 'retired 2026-11-18: the reversion leg kept losing in a sustained downtrend; study bt26 found a structural negative edge' };
  if (fpi) out.push(fpi); else out.push({ k: 'fp', n: 'FP (fair pricing)', s: 'live', why: '' });
  if (!WHEEL2_CSP_ON) out.push({ k: 'wheel2', n: 'Wheel2 CSP (monthly QQQ put spread)', s: 'paused', why: 'dry-run only, not trading' });
  out.push({ k: 'mainTriggers', n: 'Main-book EMA, VWAP and 15-minute-break triggers', s: 'retired', why: 'retired 2026-11-13: three studies found no profitable version (only Sweep stays)' });
  return out;
}
function bookOut(r) { // James's page only (display)
  const one = key => { const k = (r && r[key]) || { open: [], trades: [], pnl: 0 }; const priced = p => !!(p.live && Number.isFinite(p.live.bid)); // openPl (2026-12-10): the open trades' P&L now, (bid - entry ask) x 100 x contracts, so the Books card shows closed + open like the other cards (James: ORB15 showed $0 while its trade was up $195)
    return { pnl: k.pnl || 0, openPl: Math.round(k.open.filter(priced).reduce((a, p) => a + (p.live.bid - p.entryAsk) * 100 * (p.qty || 1), 0) * 100) / 100, unp: k.open.filter(p => !priced(p)).length, n: k.trades.length, wins: k.trades.filter(t => t.pnl > 0).length, open: k.open.length, note: ((k.notes || []).slice(-1)[0] || {}).text || '' }; };
  return { on: BOOK_ON, key: !!BOOK_FEED_KEY, feedAge: BOOK.feedAge(), orb: one('orbk'), orbn: one('orbnk'), orb2: one('orb2k'), ocs: (() => { const o = one('ocsk'), op = ((r && r.ocsk) || { open: [] }).open, pr = op.filter(p => p.live && Number.isFinite(p.live.closeNat)); return Object.assign(o, { openPl: Math.round(pr.reduce((a, p) => a + (p.creditNat - p.live.closeNat) * 100, 0) * 100) / 100, unp: op.length - pr.length }); })(), gpf: (() => { const o = one('gpfk'), op = ((r && r.gpfk) || { open: [] }).open, pr = op.filter(p => p.live && Number.isFinite(p.live.closeNat)); return Object.assign(o, { openPl: Math.round(pr.reduce((a, p) => a + (p.creditNat - p.live.closeNat) * 100, 0) * 100) / 100, unp: op.length - pr.length }); })(), gfd: one('gfdk'), x9: one('x9k'), fp: one('fpk'), v1a: one('auto1ak'), v2: one('auto2k'), v3: one('auto3k'), am9: one('am9k'), exh: one('exhk'), cry: cryBook(), crd: crdBook(), roster: rosterOut(), gsw: Object.assign(one('gswk'), { total: gswState ? gswState.pnl : null, paused: gswState ? gswState.paused : '' }), err: P.bookErr || '' };
}
/* AUTO off-hours (James 2026-12-07, extended-hours options on SPY/QQQ): the early session 7:30-9:25 ET (entries, separate early board from extended-hours bars) and 9:25-9:30 / 16:00-16:15 (exits only). Weekdays only; a holiday has no calendar row, so autoCloseMin() is null and there is no entry. Nothing else in the tick is touched. */
const wkdayET = ms => !['Sat', 'Sun'].includes(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short' }).format(new Date(ms)));
const autoEarlyNow = ms => { const m = Engine.et(ms).min; return wkdayET(ms) && m >= 450 && m <= 565; };
const autoOffSession = ms => { const m = Engine.et(ms).min; return wkdayET(ms) && ((m >= 450 && m < 570) || (m >= 960 && m < 975)); };
async function autoEarlySignals() { // same seven signals, extended-hours bars; kept apart from P.sg (the regular board, which also drives the deck page)
  const E = P.sgE = P.sgE || { rows: {}, at: 0 };
  for (const sym of AutoLive.SYMS) {
    try { E.rows[sym] = SigEng.computeSignals(await pBars(sym, true), { index: MAN.idx.includes(sym) }); }
    catch (err) { E.rows[sym] = Object.assign({}, E.rows[sym] || { sigs: {} }, { stale: true, state: 'none', grp: { dir: 0, n: 0, tb: 0, ts: 0, ext: 'none', status: 'none' } }); }
  }
  E.at = Date.now();
}
async function autoOffHours() {
  const now = Date.now(), r = P.rec, e = nowET(); if (!r || r.day !== e.day || !autoOffSession(now)) return;
  if (r.autok && r.autok.open.length) await AUTO.manage();
  if (r.auto1ak && r.auto1ak.open.length) await AUTO1A.manage();
  if (autoEarlyNow(now) && AUTO_ON && r.autoOn === true) { await autoEarlySignals(); await AUTO.look(P.sgE.rows, P.sgE.at, true); await AUTO1A.look(P.sgE.rows, P.sgE.at, true); }
}
/* AUTO EXIT SHADOW (LOGGING ONLY; James 2026-12-03: "yes, build the shadow"). Records on live bids what 5 alternative premium-exit rule sets would have done on each real auto trade; writes kv autosh:YYYY-MM-DD only; never closes, opens or changes anything. AUTOSHADOW=0 turns it off. See auto_shadow.js. */
const AUTOSH = process.env.AUTOSHADOW !== '0' ? require('./src/auto_shadow.js').create({ rec: () => P.rec, quotes: ids => cskQuotes(ids), kget, kset, now: () => Date.now(), minOf: ms => Engine.et(ms).min, dayOf: ms => Engine.et(ms).day, marketOpen: () => marketOpen(Date.now()) }) : null;
if (AUTOSH) setInterval(() => { AUTOSH.tick(); }, 10000);
/* AUTO STOP-FLOOR SHADOW (LOGGING ONLY; James 2026-12-04: "stop floor", then "yes" to the forward shadow after bt46). Records what the same exits would have done with the stock-stop floor at 0.20% and 0.25% (and a 0.10% control) on each real auto trade; writes kv autosh2:YYYY-MM-DD only; never closes, opens or changes anything. AUTOFLOORSH=0 turns it off. See auto_floor_shadow.js and docs/auto-stop-floor-spec.md. */
const AUTOFSH = process.env.AUTOFLOORSH !== '0' ? require('./src/auto_floor_shadow.js').create({ rec: () => P.rec, quotes: ids => cskQuotes(ids), latest: syms => autoLatest(syms), levels: (sym, day) => autoLevels(sym, day), kget, kset, now: () => Date.now(), minOf: ms => Engine.et(ms).min, dayOf: ms => Engine.et(ms).day, marketOpen: () => marketOpen(Date.now()) }) : null;
if (AUTOFSH) setInterval(() => { AUTOFSH.tick(); }, 10000);
/* AUTO EXIT AND LATE-ENTRY SHADOW (LOGGING ONLY; spec docs/auto-exit-entry-shadow-spec.md FROZEN 2026-12-07, James: "approved as written, build it"). Records the quote path of every real auto trade and what the live exits would have done with the break-even setting changed (E1 none, E2 arm 30%, E3 sell at 90%), plus the G1/G2 entry rules in its summary; writes kv autosh3:YYYY-MM-DD only; never closes, opens or changes anything. Polls in the regular session, the 7:30-9:25 early session and 16:00-16:15. AUTOEXITSH=0 turns it off. See auto_exit_shadow.js. */
const AUTOXSH = process.env.AUTOEXITSH !== '0' ? require('./src/auto_exit_shadow.js').create({ rec: () => P.rec, quotes: ids => cskQuotes(ids), latest: syms => autoLatest(syms), kget, kset, now: () => Date.now(), minOf: ms => Engine.et(ms).min, dayOf: ms => Engine.et(ms).day, live: () => marketOpen(Date.now()) || autoOffSession(Date.now()) }) : null;
if (AUTOXSH) setInterval(() => { AUTOXSH.tick(); }, 10000);
async function manualCloseBook(book, sym, t0, n) { // n (optional, manual books man, son and gf only): sell just n of the contracts; omitted or >= qty closes the whole position
  const b = MANUAL_BOOKS[book]; if (!b) return { ok: false, error: 'unknown book' };
  const k = P.rec && P.rec[b[0]], p = k && k.open.find(x => x.sym === sym && String(x.t0) === String(t0));
  if (!p) return { ok: false, error: 'that position is not open (it may have just closed)' };
  if (!marketOpen(Date.now()) && !(book === 'auto' && autoOffSession(Date.now()))) return { ok: false, error: 'market is closed' };
  n = Math.floor(+n) || 0; const part = (book === 'man' || book === 'son' || book === 'gf') && n >= 1 && n < (p.qty || 1), q0 = p.qty;
  if (part) p.sellQty = n; else p.manual = true; saveRec();
  for (let i = 0; i < 10 && P.busy; i++) await new Promise(r => setTimeout(r, 500));
  if (P.busy) return { ok: true, closed: false, pending: true, note: 'Queued: the server is busy; it closes on the next price.' };
  P.busy = true; // same lock the tick uses, so a manual close and a tick can never both close the same position
  try { await b[1](); } catch (e) { /* the flag stays; the next tick retries */ } finally { P.busy = false; }
  if (k.open.includes(p)) { if (part && p.qty < q0 && !p.sellQty) { const t = k.trades[k.trades.length - 1] || {}; return { ok: true, closed: false, partial: true, sold: n, left: p.qty, pnl: t.pnl, reason: t.reason }; } return { ok: true, closed: false, pending: true, note: 'Queued: no fresh price yet; it closes on the next price.' }; }
  const t = k.trades[k.trades.length - 1] || {};
  return { ok: true, closed: true, pnl: t.pnl, reason: t.reason };
}


/* REAL MONEY PAGE, SCAFFOLD ONLY (James 2026-11-24: "set this up for real trading just like the paper account but we will not connect this to a real money account until we are fully ready and we have worked through all the steps"). This build has the page, the toggle and the readiness gates. It contains NO order code, NO real-account endpoint and NO real-account network call: connected and canOrder are always false. The paper-only rule in CLAUDE.md stays in force. Credentials are only ever checked for presence, never read into a response. The steps still to work through are in docs/REAL_TRADING_PLAN.md. */
const REAL_CHECKLIST = [
  'James writes the go-live decision and the paper-only rule in CLAUDE.md is changed by him, in writing',
  'Choose the broker and account; create separate real-account credentials that live only in Render env vars',
  'Read-only connection first: balances and positions match the broker app for at least 5 trading days',
  'Real-money risk policy: max loss per day, max position size, quantity cap, kill switch, all deterministic code (RISK_POLICY.md)',
  'Real order path built on the same design as the CSK paper order path (idempotent ids, reconciliation, halts) and proven on the Alpaca PAPER account first',
  'Paper forward results meet the acceptance bar for each book that would go live (CSK Phase 1: 20+ trading days, fills, no unresolved mismatches)',
  'Broker-resident stops (or an accepted alternative) so a server restart cannot leave a real position unmanaged',
  'Fees, margin, options approval level and day-trade rules checked against the real account',
  'Kill switch and alerts tested; James watches the first tiny-size day (1 contract, hard daily loss limit)'
];
function realStatus() {
  const on = process.env.REAL_ON === '1', hasKey = !!(process.env.REAL_ALPACA_KEY && process.env.REAL_ALPACA_SECRET), reasons = [];
  if (!on) reasons.push('REAL_ON is not 1'); if (!hasKey) reasons.push('no real-account credentials are set'); reasons.push('real order path is not built in this version (page and gates only)');
  return { mode: 'real', connected: false, canOrder: false, reasons, account: null, positions: [], trades: [], checklist: REAL_CHECKLIST.map(t => ({ text: t, done: false })) };
}

/* ---------- city page (3D view) served from here so it works from anywhere ---------- */
const fs = require('fs'), zlib = require('zlib'), path = require('path');
let CITY = null, CITY_GZ = null;
try { CITY = '<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><style>:root{color-scheme:light;box-sizing:border-box;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}html{scroll-padding-top:env(safe-area-inset-top,0px)}body{margin:0;padding:0;font:14px -apple-system,BlinkMacSystemFont,sans-serif;background:#fff;color:#000}img{max-width:100%}[hidden]:not([hidden=until-found i]){display:none!important}</style></head><body>' + fs.readFileSync(path.join(__dirname, 'public', 'city.html'), 'utf8').replace('<!--WEB-->', '<script>window.__WEB__=1</script>') + '</body></html>'; CITY_GZ = zlib.gzipSync(CITY); } catch (e) { console.log('city.html missing: ' + e.message); }
/* TRADE DECK (2026-11-27, James: "i would like the main original scalp city changed to this new interphase"; a copy for his son as a new page on the same server). One page file, public/deck.html, two uses: / for James (his manual book mank, plus a read-and-close list of every other open book) /son for his son (book sonk) and /gf in Latin American Spanish (book gfk, added 2026-11-28). The old 3D page stays at /city. */
function wrapPage(file, who) { try { const raw = fs.readFileSync(path.join(__dirname, 'public', file), 'utf8').replace('<!--WEB-->', '<script>window.__WHO__="' + who + '"</script>'); const html = '<!doctype html><html lang=' + (who === 'gf' ? 'es-419' : 'en') + '><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name=robots content=noindex></head><body>' + raw + '</body></html>'; return [html, zlib.gzipSync(html)]; } catch (e) { console.log(file + ' missing: ' + e.message); return [null, null]; } }
const [DECK, DECK_GZ] = wrapPage('deck.html', 'james'), [SON, SON_GZ] = wrapPage('deck.html', 'son'), [GF, GF_GZ] = wrapPage('deck.html', 'gf');
/* the manual-trading guide served behind each guest key (James 2026-11-28): English on /son/guide, Spanish on /gf/guide. Plain static pages. */
const readGuide = f => { try { return fs.readFileSync(path.join(__dirname, 'public', f), 'utf8'); } catch (e) { return ''; } };
const GUIDES = { son: readGuide('guide_en.html'), gf: readGuide('guide_es.html') };
function bars5(sym) {
  const st = P.raw[sym]; if (!st) return [];
  const out = {}; Object.keys(st).map(Number).sort((a, b) => a - b).forEach(t => {
    const b = st[t], k = Math.floor(t / 300000) * 300000, o = +b.open_price, c = +b.close_price, h = +b.high_price, l = +b.low_price, v = +b.volume || 0, x = out[k];
    if (!x) out[k] = { begins_at: new Date(k).toISOString(), open_price: o, close_price: c, high_price: h, low_price: l, volume: v };
    else { x.close_price = c; x.high_price = Math.max(x.high_price, h); x.low_price = Math.min(x.low_price, l); x.volume += v; }
  });
  return Object.keys(out).sort().map(k => out[k]);
}
const EXTRA = {}; // display-only symbols the page asked for (never traded)
async function extraBars(list) {
  const out = [];
  for (const s of list) {
    if (CFG.syms.includes(s) || !/^[A-Z.]{1,6}$/.test(s) || out.length >= 8) continue;
    out.push(s); const e = EXTRA[s] = EXTRA[s] || { at: 0 };
    if (Date.now() - e.at > 20000 && S.connected) { e.at = Date.now(); try { await pBars(s); e.err = ''; } catch (x) { e.err = String((x && (x.code || x.message)) || x).slice(0, 80); } }
  }
  return out;
}
function recOut() {
  const r = P.rec;
  return r ? { shut: r.shut || '', day: r.day, pnl: r.pnl, ntr: r.trades.length, tr: r.trades.slice(-30).map(t => ({ sym: t.sym, k: t.strike, ty: t.type, in: t.entryT, pnl: t.pnl, why: t.reason, strat: t.trig + (t.run ? ' run' : '') })), sh: r.sh ? r.sh.pnl : null,
    orb: r.orbk ? { pnl: r.orbk.pnl, open: r.orbk.open.map(o => ({ sym: o.sym, strike: o.strike, type: o.type, exp: o.exp, entryAsk: o.entryAsk, t0: o.t0, man: !!o.manual, stopU: o.stopU, tgtU: o.tgtU, live: o.live })), trades: r.orbk.trades.map(t => ({ sym: t.sym, strike: t.strike, type: t.type, entryT: t.entryT, pnl: t.pnl, reason: t.reason })) } : null,
    orbn: r.orbnk ? { pnl: r.orbnk.pnl, open: r.orbnk.open.map(o => ({ sym: o.sym, strike: o.strike, type: o.type, exp: o.exp, entryAsk: o.entryAsk, t0: o.t0, man: !!o.manual, stopU: o.stopU, tgtU: o.tgtU, live: o.live })), trades: r.orbnk.trades.map(t => ({ sym: t.sym, strike: t.strike, type: t.type, entryT: t.entryT, pnl: t.pnl, reason: t.reason })) } : null,
    mg: { on: manGuardOn(), loss: MAN.gLoss, gain: MAN.gGain, trail: MAN.gTrail },
    cd: { on: !r.cskOff, master: CSK_ON },
    od: r.mank ? { pnl: r.mank.pnl, al: manAlertsSafe(r.mank), open: r.mank.open.map(o => ({ sym: o.sym, strike: o.strike, type: o.type, exp: o.exp, qty: o.qty, entryAsk: o.entryAsk, t0: o.t0, man: !!o.manual, live: o.live })), trades: r.mank.trades.map(t => ({ sym: t.sym, strike: t.strike, type: t.type, qty: t.qty, entryT: t.entryT, pnl: t.pnl, reason: t.reason })) } : null,
    csk: r.csk ? { pnl: r.csk.pnl, on: CSK_ON, open: r.csk.open.map(o => ({ sym: o.sym, ks: o.ks, kl: o.kl, exp: o.exp, t0: o.t0, man: !!o.manual, creditNat: o.creditNat, live: o.live })), trades: r.csk.trades.map(t => ({ sym: t.sym, ks: t.strike, kl: t.kl, entryT: t.entryT, pnl: t.pnl, reason: t.reason })) } : null,
    x9: r.x9k ? { pnl: r.x9k.pnl, on: X9_ON, open: r.x9k.open.map(o => ({ sym: o.sym, strike: o.strike, type: o.type, exp: o.exp, entryAsk: o.entryAsk, t0: o.t0, man: !!o.manual, live: o.live })), trades: r.x9k.trades.map(t => ({ sym: t.sym, strike: t.strike, type: t.type, entryT: t.entryT, pnl: t.pnl, reason: t.reason })) } : null,
    fp: r.fpk ? { pnl: r.fpk.pnl, on: FP_ON, open: r.fpk.open.map(o => ({ sym: o.sym, strike: o.strike, type: o.type, exp: o.exp, kind: o.kind, entryAsk: o.entryAsk, t0: o.t0, man: !!o.manual, live: o.live })), trades: r.fpk.trades.map(t => ({ sym: t.sym, strike: t.strike, type: t.type, kind: t.kind, entryT: t.entryT, pnl: t.pnl, reason: t.reason })) } : null,
    cdr: r.cdrk ? { pnl: r.cdrk.pnl, on: CDR_ON, open: r.cdrk.open.map(o => ({ sym: o.sym, ksp: o.ksp, klp: o.klp, ksc: o.ksc, klc: o.klc, exp: o.exp, t0: o.t0, man: !!o.manual, credit: o.credit, width: o.width, live: o.live })), trades: r.cdrk.trades.map(t => ({ sym: t.sym, ksp: t.ksp, klp: t.klp, ksc: t.ksc, klc: t.klc, entryT: t.entryT, pnl: t.pnl, reason: t.reason })), aiOverlayOn: AI_OVERLAY_ON, aiShadow: (r.cdrk.aiShadow || []).slice(-20).map(a => ({ t: a.t, kind: a.kind, sym: a.sym, action: a.decision.action, reason: a.decision.reason })) } : null,
    upd: new Date(P.lastTick || Date.now()).toISOString(), run: { running: !!P.ctl.running }, pos: r.pos ? { sym: r.pos.sym, strike: r.pos.strike, type: r.pos.type, exp: r.pos.exp, entryAsk: r.pos.entryAsk, entryBid: r.pos.entryBid, qty: r.pos.qty || 1, half: r.pos.half || null, peak: r.pos.peak, t0: r.pos.t0, trig: r.pos.trig, live: r.pos.live } : null } : null;
}
function liveData() { return { now: Date.now(), run: !!P.ctl.running, market: marketOpen(Date.now()), msg: P.msg, rec: recOut() }; }
/* scorecard: every closed paper trade, grouped by ticker x strategy (entry trigger: vwap / ema / orb / sweep) */
function scoreOf(scan) {
  const cells = {}, add = (k, pnl, day) => { const c = cells[k] = cells[k] || { n: 0, w: 0, pnl: 0, gw: 0, gl: 0, since: day }; c.n++; if (pnl > 0) { c.w++; c.gw += pnl; } else if (pnl < 0) c.gl -= pnl; c.pnl += pnl; if (day < c.since) c.since = day; };
  (scan || []).forEach(x => {
    const day = (x.value && x.value.day) || String(x.key).slice(4);
    ((x.value && x.value.trades) || [])
      .concat((x.value && x.value.orbk && x.value.orbk.trades) || [])
      .concat((x.value && x.value.csk && x.value.csk.trades) || [])
      .concat((x.value && x.value.x9k && x.value.x9k.trades) || [])
      .concat((x.value && x.value.fpk && x.value.fpk.trades) || [])
      .concat((x.value && x.value.cdrk && x.value.cdrk.trades) || [])
      .concat((x.value && x.value.mank && x.value.mank.trades) || [])
      .concat((x.value && x.value.autok && x.value.autok.trades) || [])
      .forEach(t => { // includes the ORB, CSK (call spread), X9, FP, CDR (condor) and on-demand (trig 'manual') books
      if (!(t.exitT || t.exitBid != null) || t.unmanaged) return;
      const trig = t.trig || 'ema', pnl = +t.pnl || 0, sym = t.sym || '?';
      add(sym + '|' + trig, pnl, day); add(sym + '|*', pnl, day); add('*|' + trig, pnl, day); add('*|*', pnl, day);
      add('*|@' + (t.ext || 'reg'), pnl, day); if (t.ext) add(sym + '|@ext', pnl, day); // session: pre / post / regular
    });
  });
  const out = {}; Object.keys(cells).forEach(k => { const c = cells[k]; out[k] = { n: c.n, w: c.w, pnl: Math.round(c.pnl * 100) / 100, pf: c.gl ? Math.round(c.gw / c.gl * 100) / 100 : null, since: c.since }; });
  return out;
}
/* outside market hours the 20 s tick doesn't fetch candles, so the towers would say "loading" after every restart: load them on demand */
const ENS = {};
async function ensureBars(list) {
  if (!S.connected || marketOpen(Date.now())) return;
  await Promise.all(list.map(async s => { const e = ENS[s] = ENS[s] || { at: 0 }; if (P.raw[s] && Date.now() - e.at < 60000) return; e.at = Date.now(); try { await pBars(s); } catch (x) { e.err = String((x && (x.code || x.message)) || x).slice(0, 80); } }));
}
/* SIGNAL BOARD (James 2026-11-27): display-only table of the 10 manual tickers, seven signals each (signals.js; MACD and Bollinger added 2026-11-27 on James's "add all 7"), each row shows a grouped read: TREND (VWAP, ORB, EMA, MACD; 3 of 4 sets a direction) qualified by STRETCH (RSI, Bollinger) as BUY/SELL (clean), LATE or WATCH (grouped design agreed with James 2026-11-27 from the bt38 contradiction finding). The journal r.sgk records every grouped-status change. It never places or influences an order, never touches another book, runs in its own try/catch every 60 s while the market is open, and journals every light change in r.sgk (capped at 400 per day) so a later read-only study can measure hit rate net of spread. Not a validated strategy: see docs/DECISIONS.md 2026-11-27. */
/* EXTENDED PRICE LEVELS (James 2026-11-27): previous day/week/month high-low, prior-day Fibonacci, previous-day 4-hour blocks, prior-session volume profile, open-interest walls and an estimated GEX, for the deck's support/resistance block. DISPLAY ONLY: it never touches an order, a signal or a book. Own timer and busy flag (not the 20 s tick, not the signal loop), every symbol and every part in its own try/catch, GET-only Alpaca data. Definitions are fixed in levels_ext.js and docs/DECISIONS.md. */
const LX = require('./src/levels_ext.js');
const LVX_API = {
  async bars(sym, tf, start, end, feed) { const out = []; let tok = ''; for (let i = 0; i < 4; i++) { const d = await ap('/v2/stocks/bars', { symbols: sym, timeframe: tf, start, end, feed, limit: 1000, adjustment: 'raw', sort: 'asc', page_token: tok || undefined }); ((d.bars && d.bars[sym]) || []).forEach(b => out.push(b)); tok = d.next_page_token || ''; if (!tok) break; } return out; },
  calendar: (a, b) => apTradeGet('/v2/calendar', { start: a, end: b }), contracts: q => apTradeGet('/v2/options/contracts', q), snaps: (sym, q) => ap('/v1beta1/options/snapshots/' + sym, q)
};
const etWeekday = ms => !/^S/.test(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short' }).format(ms));
function preOpen(ms) { const m = LX.etOf(ms).min; return etWeekday(ms) && m >= 480 && m < 570; } // 8:00-9:30 ET, gamma reading before the open
const freshPx = (sym, now) => { const x = P.prePx && P.prePx[sym]; return x && now - x.t < 600000 ? x.p : null; };
/* MOOMOO CLOUD ORDER-BOOK FEED, SHADOW ONLY (James 2026-12-11: "yes" to "build the cloud order-book feed and run it alongside your PC's feed"). The server reads the
   SPY/QQQ order book from Moomoo's cloud (read-only quote:read token, src/moomoo_cloud.js) and runs the PC panel's own rules on it (src/book_watch.js, a port of
   tools/book_panel.py). NOTHING trades on it: AUTO v2/v3 still use only the PC feed. Each minute in regular hours it records, beside the PC feed, price, side in
   control and walls for both, plus every call and finished stack, in kv bookcmp:YYYY-MM-DD (saved every 5 minutes). Needs MOOMOO_REFRESH and MOOMOO_CLIENT_ID
   (James sets them on Render; the token is never logged). Connected 9:20-16:05 ET on weekdays. CLOUDBOOK=0 turns it off. Switching AUTO v2/v3 to it needs James's yes. */
const MC = require('./src/moomoo_cloud.js'), BKW = require('./src/book_watch.js');
const CLOUDBOOK_ON = process.env.CLOUDBOOK !== '0' && !!process.env.MOOMOO_REFRESH && !!process.env.MOOMOO_CLIENT_ID;
const CB = { w: { SPY: new BKW.Watcher('SPY'), QQQ: new BKW.Watcher('QQQ') }, calls: [], stacks: [], day: null, rec: null, n: 0, said: '' };
const regHours = ms => etWeekday(ms) && Engine.et(ms).min >= 570 && Engine.et(ms).min < 960;
CB.feed = MC.create({ clientId: process.env.MOOMOO_CLIENT_ID, refresh: process.env.MOOMOO_REFRESH, syms: ['US.SPY', 'US.QQQ'], onBook: (sym, bids, asks, ms) => {
  const w = CB.w[sym]; if (!w) return; const t = ms / 1000, reg = regHours(ms);
  let calls = w.update(t, bids, asks); if (!reg) { calls = []; w.reset(); } // nothing seen on the thin pre-market book carries into 9:30 (as the panel)
  calls.forEach(c => CB.calls.push(Object.assign(c, { t: Math.round(t * 10) / 10, control: w.control() })));
  (reg ? w.track(t, calls) : w.flush()).forEach(r => CB.stacks.push(r));
  if (CB.calls.length > 600) CB.calls.splice(0, CB.calls.length - 600); if (CB.stacks.length > 300) CB.stacks.splice(0, CB.stacks.length - 300);
} });
const cbCap = (a, n) => { if (a.length > n) a.splice(0, a.length - n); return a; };
async function cbTick() {
  const now = Date.now(), e = Engine.et(now), want = CLOUDBOOK_ON && etWeekday(now) && e.min >= 560 && e.min < 965;
  if (want) CB.feed.start(); else CB.feed.stop();
  const s0 = CB.feed.state(), said = JSON.stringify([s0.on, s0.connected, s0.err]); if (said !== CB.said) { CB.said = said; console.log('cloudbook ' + JSON.stringify({ on: s0.on, connected: s0.connected, msgs: s0.msgs, err: s0.err, scope: s0.scope, keys: s0.keys })); }
  if (!want || !regHours(now)) return;
  if (CB.day !== e.day) { const old = await kget('bookcmp:' + e.day); CB.day = e.day; CB.rec = old || { rows: [], callsPc: [], callsCloud: [], stacksCloud: [] }; }
  const pc = P.pcBook && now - P.pcBook.at <= 10000 ? P.pcBook.msg : null, row = { t: new Date(now).toISOString().slice(11, 16), conn: s0.connected, clAgeS: s0.lastAgeS, pcAgeS: P.pcBook ? Math.round((now - P.pcBook.at) / 1000) : null, syms: {} };
  for (const s of ['SPY', 'QQQ']) {
    const w = CB.w[s], cl = w.last !== null && now / 1000 - w.last <= 5 ? w.summary() : null, p = pc && pc.syms && pc.syms[s], ks = x => new Set(((x && x.walls) || []).map(z => z.side + ':' + z.level)), a = ks(p), b = ks(cl);
    row.syms[s] = { pcPx: p ? p.price : null, clPx: cl ? cl.price : null, pcCtl: p ? p.control : null, clCtl: cl ? cl.control : null, pcWalls: a.size, clWalls: b.size, both: [...a].filter(x => b.has(x)).length };
  }
  const r = CB.rec; r.rows.push(row); cbCap(r.rows, 420); r.callsCloud.push(...CB.calls.splice(0)); cbCap(r.callsCloud, 800); r.stacksCloud.push(...CB.stacks.splice(0)); cbCap(r.stacksCloud, 300);
  r.callsPc.push(...(P.pcCalls || []).splice(0)); cbCap(r.callsPc, 800); r.keys = s0.keys; r.msgs = s0.msgs;
  if (++CB.n % 5 === 0 || e.min >= 959) await kset('bookcmp:' + e.day, r);
}
async function lvxTick() {
  if (P.lvxBusy || !USE_ALPACA) return; P.lvxBusy = true; P.lvxSt = P.lvxSt || {};
  try {
    const now = Date.now(), t = LX.etOf(now), weekday = etWeekday(now), pre = preOpen(now);
    if (pre) try { /* the 1-minute bar price does not move before the open; display and the gamma record only */
      const d = await ap('/v2/stocks/trades/latest', { symbols: 'SPY,QQQ', feed: 'iex' }); P.prePx = {}; Object.keys((d && d.trades) || {}).forEach(s => { const x = d.trades[s]; if (+x.p > 0) P.prePx[s] = { p: +x.p, t: Date.parse(x.t) }; });
    } catch (e) { /* the strip falls back to the last close */ }
    const o = { now, open: marketOpen(now), pre, spot: s => (pre && freshPx(s, now)) || (P.lv && P.lv[s] && P.lv[s].px), cal: P.lvxCal || (P.lvxCal = {}) };
    for (const sym of MAN.syms) {
      const st = P.lvxSt[sym] || (P.lvxSt[sym] = {}), before = st.htfAt;
      try { await LX.refreshSym(LVX_API, sym, st, MAN.idx.includes(sym) ? o : Object.assign({}, o, { pre: false })); /* pre-open gamma: SPY and QQQ only */ } catch (e) { st.calcErr = String((e && e.message) || e).slice(0, 100); }
      if (st.htfAt && st.htfAt !== before) console.log('levels_ext ' + JSON.stringify({ sym, feed: st.feed || null, day: st.htf.pdDay, pdh: st.htf.pdh, pwh: st.htf.pwh, pmh: st.htf.pmh, h4: !!st.h4, vp: !!st.vp, err: st.htfErr || null }));
    }
    P.lvxAt = Date.now();
    if (weekday) { /* daily gamma record for SPY and QQQ: kv gex:YYYY-MM-DD, logging only */
      if (!P.gex || P.gex.day !== t.day) { const old = await kget('gex:' + t.day); P.gex = { day: t.day, rec: old || {} }; }
      for (const sym of ['SPY', 'QQQ']) { const st = P.lvxSt[sym], px = pre ? freshPx(sym, now) : o.spot(sym); if (LX.gexDay(P.gex.rec, sym, st, px, now)) { await kset('gex:' + t.day, P.gex.rec); console.log('gex_day ' + JSON.stringify({ sym, day: t.day, rec: P.gex.rec[sym] })); } }
      /* daily open-interest pin and walls (James 2026-12-10), kv oid:YYYY-MM-DD, logging only: nothing reads it for an order */
      if (!P.oid || P.oid.day !== t.day) { const old = await kget('oid:' + t.day); P.oid = { day: t.day, rec: old || {} }; }
      for (const sym of ['SPY', 'QQQ']) { const st = P.lvxSt[sym], px = pre ? freshPx(sym, now) : o.spot(sym); if ((pre || o.open) && LX.oiDay(P.oid.rec, sym, st, px, now)) { await kset('oid:' + t.day, P.oid.rec); console.log('oi_day ' + JSON.stringify({ sym, day: t.day, pin: P.oid.rec[sym].exps.map(e => [e.exp, e.pin]) })); } }
    }
  } catch (err) { P.lvxErr = String((err && err.message) || err).slice(0, 120); } finally { P.lvxBusy = false; }
}
function lvxOut() { const o = {}; Object.keys(P.lvxSt || {}).forEach(k => { const c = LX.compact(P.lvxSt[k]); if (c) o[k] = c; }); return o; }
const SigEng = require('./src/signals.js');
async function sigTick() {
  if (P.sgBusy || !S.connected || !P.rec || !marketOpen(Date.now())) return;
  P.sgBusy = true; P.sg = P.sg || {};
  try {
    let changed = false;
    for (const sym of MAN.syms) {
      try {
        const bars = await pBars(sym), r = SigEng.computeSignals(bars, { index: MAN.idx.includes(sym) }), prev = P.sg[sym] && P.sg[sym].grp && P.sg[sym].grp.status; P.sg[sym] = r; P.lv = P.lv || {}; try { if (SigEng.levels) { const lv = SigEng.levels(bars); if (lv) P.lv[sym] = lv; } } catch (e2) { /* levels are display only */ }
        if (prev !== undefined && prev !== r.grp.status && P.rec) {
          const k = P.rec.sgk = P.rec.sgk || []; k.push({ t: Date.now(), sym, from: prev, to: r.grp.status, nb: r.nBuy, ns: r.nSell, tn: r.grp.n, ext: r.grp.ext, px: r.px, v: ['vwap', 'orb', 'rsi', 'ema', 'ihh', 'macd', 'bb'].map(n => r.sigs[n].v) });
          if (k.length > 400) k.splice(0, k.length - 400); changed = true;
        }
      } catch (err) { P.sg[sym] = Object.assign({}, P.sg[sym] || { state: 'none', sigs: {} }, { stale: true, state: 'none', grp: { dir: 0, n: 0, tb: 0, ts: 0, ext: 'none', status: 'none' }, why: 'data error: ' + String((err && (err.code || err.message)) || err).slice(0, 60) }); }
    }
    P.sgAt = Date.now(); if (changed) saveRec();
  } catch (err) { P.sgErr = String((err && err.message) || err).slice(0, 120); } finally { P.sgBusy = false; }
}
function sigOut() { return { at: P.sgAt || null, need: SigEng.NEED, trendNeed: SigEng.TREND_NEED, syms: MAN.syms, idx: MAN.idx, rows: P.sg || {} }; }
async function cityData(want) {
  await ensureBars(CFG.syms);
  const bars = {}; CFG.syms.forEach(s => { bars[s] = bars5(s); });
  (await extraBars(WATCH || want || [])).forEach(s => { bars[s] = bars5(s); });
  const scan = await kscan('rec:', 200), score = scoreOf(scan);
  const days = scan.map(x => ({ day: x.value.day || x.key.slice(4), trades: (x.value.trades || [])
    .concat((x.value.orbk && x.value.orbk.trades) || [])
    .concat((x.value.csk && x.value.csk.trades) || [])
    .concat((x.value.x9k && x.value.x9k.trades) || [])
    .concat((x.value.fpk && x.value.fpk.trades) || [])
    .concat((x.value.cdrk && x.value.cdrk.trades) || [])
    .concat((x.value.mank && x.value.mank.trades) || [])
    .concat((x.value.autok && x.value.autok.trades) || [])
    .filter(t => t.exitT || t.exitBid != null).map(t => ({ t: Date.parse(t.exitT || t.entryT), sym: t.sym, pnl: +t.pnl || 0, strat: t.trig + (t.run ? ' run' : '') })) }));
  return Object.assign(liveData(), { bars, days, watch: WATCH, score, sg: sigOut(), health: { lastTick: P.lastTick, tickErr: P.tickErr, saveErr: P.saveErr, busyS: P.busySince ? Math.round((Date.now() - P.busySince) / 1000) : 0, books: bookDiag() } });
}

/* ---------- web: dashboard + API ---------- */
function status() {
  const r = P.rec, p = r && r.pos;
  return { now: Date.now(), running: !!P.ctl.running, mode: 'PAPER', msg: P.msg, tickErr: P.tickErr, saveErr: P.saveErr, lastTick: P.lastTick, market: marketOpen(Date.now()),
    robinhood: { connected: S.connected, needsLogin: S.needsLogin, err: S.err, lastOk: S.lastOk }, store: pool ? 'database' : 'MEMORY ONLY',
    day: r && r.day, pnl: r && r.pnl, shut: r && r.shut, trades: (r && r.trades || []).slice(-20), signals: (r && r.signals || []).slice(-12),
    orb: r && r.orbk ? { pnl: r.orbk.pnl, closed: r.orbk.trades.length, open: r.orbk.open.length, on: ORB_ON, mode: ORB_MODE, r: ORB_R, be: ORB_BE } : null,
    fairPrice: r && r.fpk ? { pnl: r.fpk.pnl, closed: r.fpk.trades.length, open: r.fpk.open.length, on: FP_ON, err: P.fpErr } : null,
    x9: r && r.x9k ? { pnl: r.x9k.pnl, closed: r.x9k.trades.length, open: r.x9k.open.length, on: X9_ON, err: P.x9Err } : null,
    callSpreads: r && r.csk ? { pnl: r.csk.pnl, closed: r.csk.trades.length, open: r.csk.open.length, on: CSK_ON, err: P.cskErr, real: cskRealSummary(r), realErr: P.cskRealErr || null } : null,
    condor: r && r.cdrk ? { pnl: r.cdrk.pnl, closed: r.cdrk.trades.length, open: r.cdrk.open.length, on: CDR_ON, err: P.cdrErr, real: cdrRealSummary(r), realErr: P.cdrRealErr || null } : null,
    shadow: r && r.sh ? { pnl: r.sh.pnl, closed: r.sh.trades.length, open: r.sh.open.length } : null,
    pos: p ? { sym: p.sym, type: p.type, strike: p.strike, exp: p.exp, entryAsk: p.entryAsk, qty: p.qty || 1, half: p.half || null, t0: p.t0, bid: p.live && p.live.bid, peak: p.peak, asOf: p.live && p.live.t, stopPx: CFG.usd ? p.entryAsk - CFG.usd.stop / 100 : p.entryAsk * (1 - CFG.premStop), targetPx: CFG.usd ? p.entryAsk + CFG.usd.tp / 100 : p.entryAsk * (1 + CFG.tpUp) } : null,
    limits: { target: CFG.target, loss: CFG.loss, syms: CFG.syms } };
}
const authed = (u, req) => ADMIN_KEY && (u.searchParams.get('key') === ADMIN_KEY || req.headers['x-key'] === ADMIN_KEY);
/* BANDWIDTH LOG (James 2026-12-10, Render Hobby 5 GB limit reached): logging only. Counts calls, uncompressed bytes and bytes actually sent per route for send() responses (JSON API) and logs the heaviest routes every 15 minutes as 'bw_routes', then resets. Cloudflare sits in front of Render and compresses on its own, so this shows what the server itself writes. */
const BW = {};
function bwNote(res, raw, sent) { try { const k = String((res.req && res.req.url) || '?').split('?')[0].slice(0, 60), b = BW[k] || (BW[k] = { n: 0, raw: 0, sent: 0 }); b.n++; b.raw += raw; b.sent += sent; } catch (e) {} }
setInterval(() => { try { const ks = Object.keys(BW); if (!ks.length) return; const top = ks.sort((a, b) => BW[b].sent - BW[a].sent).slice(0, 8).map(k => ({ path: k, n: BW[k].n, rawKB: Math.round(BW[k].raw / 1024), sentKB: Math.round(BW[k].sent / 1024) })); slog('bw_routes', { routes: ks.length, top }); ks.forEach(k => delete BW[k]); } catch (e) {} }, 900000).unref();
function send(res, code, body, type) { // James 2026-12-10 (Render bandwidth warning): bodies over 1 KB are gzipped when the client accepts it (the deck state JSON is tens of KB and polled every 5 s); small bodies and clients without gzip are sent as before
  const text = typeof body === 'string' ? body : JSON.stringify(body), h = { 'content-type': type || 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*', 'access-control-allow-headers': 'x-key,content-type', vary: 'accept-encoding' };
  if (text.length > 1024 && /\bgzip\b/.test((res.req && res.req.headers && res.req.headers['accept-encoding']) || '')) { try { const z = zlib.gzipSync(text); h['content-encoding'] = 'gzip'; res.writeHead(code, h); bwNote(res, text.length, z.length); return res.end(z); } catch (e) { /* fall through: send it uncompressed */ } }
  res.writeHead(code, h); bwNote(res, text.length, text.length); res.end(text);
}
const BT = { run: false, res: null };
/* Read-only study: does price keep going our way after each entry signal? (underlying only, no options). */
async function backtest(days) {
  const simAll = {}, out = { days, syms: {}, all: {}, hold: {} }, now = Date.now(), H = [1, 3, 5, 10];
  const add = (m, key, v) => { const c = m[key] = m[key] || { n: 0, w: {}, sum: {}, atr: {} }; c.n++; H.forEach(h => { if (v[h] === undefined) return; c.w[h] = (c.w[h] || 0) + (v[h] > 0 ? 1 : 0); c.sum[h] = (c.sum[h] || 0) + v[h]; c.atr[h] = (c.atr[h] || 0) + v.a[h]; }); };
  for (const sym of CFG.syms) {
    const st = {};
    for (let a = now - days * 864e5; a < now; a += 4 * 864e5) {
      const d = await rh('get_equity_historicals', { symbols: [sym], start_time: iso(a), end_time: iso(Math.min(a + 4 * 864e5, now)), interval: 'minute', bounds: 'regular' });
      (((d.results || [])[0] || {}).bars || []).forEach(x => { st[Date.parse(x.begins_at)] = x; });
    }
    const bars = Engine.prepare(Object.keys(st).map(k => st[k])); Engine.simulate(bars, {}, true); // fills indicators
    const sigs = Engine.signals(bars, {});
    const sw = Engine.simulate(bars, { vwap: false, orb: false }, true), al = Engine.simulate(bars, {}, true), pick = r => ({ days: r.summary.days, trades: r.summary.trades, winRate: Math.round(1000 * r.summary.winRate) / 10, avgWin: Math.round(r.summary.avgWin * 100) / 100, avgLoss: Math.round(r.summary.avgLoss * 100) / 100, pf: Math.round(r.summary.profitFactor * 100) / 100, total: Math.round(r.summary.total * 100) / 100 });
    simAll[sym] = { sweepOnly: pick(sw), all: pick(al) };
    const m = out.syms[sym] = {};
    sigs.forEach(g => {
      const k = g.k, b = bars[k], dir = g.sig.dir, v = { a: {} }, tags = [g.sig.trig];
      H.forEach(h => { if (bars[k + h] && bars[k + h].day === b.day) { v[h] = dir * (bars[k + h].c - b.c); v.a[h] = v[h] / (b.atr || 1); } });
      // chop: VWAP crossed 3+ times in the last 30 bars
      let x = 0; for (let j = Math.max(1, k - 30); j <= k; j++) if (bars[j].day === b.day && (bars[j].c - bars[j].vwap) * (bars[j - 1].c - bars[j - 1].vwap) < 0) x++;
      tags.push(x >= 3 ? 'chop' : 'trend');
      tags.push('ALL'); if (g.sig.trig === 'sweep') tags.push(x >= 3 ? 'sweep+chop' : 'sweep+trend');
      if (g.sig.trig === 'ema') {
        const pk = bars[k - 5] || bars[k - 1], slope = dir * (b.e50 - pk.e50) > 0, vw = dir * (b.c - b.vwap) > 0, body = Math.abs(b.c - b.o) >= 0.5 * b.atr;
        tags.push('ema:' + (b.min < 630 ? 'open' : b.min < 840 ? 'mid' : 'late'), 'ema:' + (x >= 3 ? 'chop' : 'trend'), 'ema:slope' + (slope ? '+' : '-'), 'ema:vwap' + (vw ? '+' : '-'), 'ema:body' + (body ? 'big' : 'small'), 'ema:' + (slope && vw ? 'slope+vwap' : 'other'), 'ema:' + (slope && vw && x < 3 ? 'all3' : 'not-all3'));
        const n1 = bars[k + 1];
        if (n1 && n1.day === b.day && dir * (n1.c - b.c) > 0) tags.push('ema:confirmed');
      }
      tags.forEach(t => { add(m, t, v); add(out.all, t, v); });
      // confirmation variant: next bar must also close beyond the signal bar's close; measure from that bar
      const n1 = bars[k + 1];
      if (n1 && n1.day === b.day && dir * (n1.c - b.c) > 0) { const w = { a: {} }; H.forEach(h => { if (bars[k + 1 + h] && bars[k + 1 + h].day === b.day) { w[h] = dir * (bars[k + 1 + h].c - n1.c); w.a[h] = w[h] / (b.atr || 1); } }); add(m, 'confirmed', w); add(out.all, 'confirmed', w); }
    });
    // Hold study (sweep only): enter next bar open, exit on stop or after N bars; option P&L approximated as delta 0.45 x underlying move, minus a $3 spread/slippage cost per contract.
    sigs.filter(g => g.sig.trig === 'sweep').forEach(g => {
      const k = g.k, b = bars[k], dir = g.sig.dir, e = bars[k + 1];
      if (!e || e.day !== b.day) return;
      const stops = { wick: g.sig.stopPx, none: null, atr1: e.o - dir * (b.atr || 0) };
      [5, 10, 15, 20, 30].forEach(N => Object.keys(stops).forEach(sn => {
        let ex = null, why = 'time', j = k + 1;
        for (; j <= k + N && bars[j] && bars[j].day === b.day; j++) {
          const x = bars[j], st = stops[sn];
          if (st !== null && st !== undefined && (dir > 0 ? x.l <= st : x.h >= st)) { ex = st; why = 'stop'; break; }
          ex = x.c;
        }
        if (ex === null) return;
        const u = dir * (ex - e.o), net = u * 100 * 0.45 - 3, key = sn + '/' + N + 'min';
        [out.hold[sym] = out.hold[sym] || {}, out.hold.ALL = out.hold.ALL || {}].forEach(m => {
          const c = m[key] = m[key] || { n: 0, w: 0, gw: 0, gl: 0, net: 0, u: 0, stops: 0, risk: 0 };
          c.n++; c.net += net; c.u += u; if (net > 0) { c.w++; c.gw += net; } else c.gl += -net; if (why === 'stop') c.stops++;
          c.risk += Math.abs(e.o - (g.sig.stopPx || e.o)) * 45;
        });
      }));
    });
  }
  Object.keys(out.hold).forEach(m => Object.keys(out.hold[m]).forEach(k => { const c = out.hold[m][k], r = x => Math.round(x * 100) / 100; out.hold[m][k] = { n: c.n, win: Math.round(100 * c.w / c.n), avgNet: r(c.net / c.n), total: r(c.net), pf: c.gl ? r(c.gw / c.gl) : null, avgU: r(c.u / c.n), stopPct: Math.round(100 * c.stops / c.n), wickRiskPerContract: r(c.risk / c.n) }; }));
  const fin = m => { const r = {}; Object.keys(m).forEach(k => { const c = m[k]; r[k] = { n: c.n }; H.forEach(h => { r[k]['up' + h] = c.n ? Math.round(100 * (c.w[h] || 0) / c.n) : null; r[k]['avg' + h + '$'] = c.n ? Math.round(100 * (c.sum[h] || 0) / c.n) / 100 : null; r[k]['avg' + h + 'ATR'] = c.n ? Math.round(100 * (c.atr[h] || 0) / c.n) / 100 : null; }); }); return r; };
  Object.keys(out.syms).forEach(s => { out.syms[s] = fin(out.syms[s]); });
  out.sim = simAll; out.all = fin(out.all); out.done = new Date().toISOString();
  return out;
}
/* ---------- Study 2 (read-only): about a year of 1-minute bars. Tests (A) opening-range breakout with R-multiple targets, (B) first-half-hour -> last-half-hour momentum, (C) sweep/EMA hold variants incl. the EMA filter. Option P&L model: 0.45 delta x underlying move x 100 minus $3 per contract (screen only, not proof). Saved to kv 'bt2'. ---------- */
const BT2 = { run: false, res: null };
async function backtest2(days) {
  const now = Date.now(), out = { days, started: new Date().toISOString(), orb: {}, mom: {}, hold: {}, n: {} }, r2 = x => Math.round(x * 100) / 100;
  const acc = (m, key, net, extra) => { const c = m[key] = m[key] || { n: 0, w: 0, gw: 0, gl: 0, net: 0, x: 0 }; c.n++; c.net += net; c.x += extra || 0; if (net > 0) { c.w++; c.gw += net; } else c.gl += -net; };
  const fin = m => { const r = {}; Object.keys(m).sort().forEach(k => { const c = m[k]; r[k] = { n: c.n, win: Math.round(100 * c.w / c.n), avgNet: r2(c.net / c.n), total: r2(c.net), pf: c.gl ? r2(c.gw / c.gl) : null, avgX: r2(c.x / c.n) }; }); return r; };
  const ORBM = {}, MOMM = {}, HOLDM = {};
  for (const sym of CFG.syms) {
    const st = {};
    for (let a = now - days * 864e5; a < now; a += 4 * 864e5) {
      const d = await rh('get_equity_historicals', { symbols: [sym], start_time: iso(a), end_time: iso(Math.min(a + 4 * 864e5, now)), interval: 'minute', bounds: 'regular' });
      (((d.results || [])[0] || {}).bars || []).forEach(x => { st[Date.parse(x.begins_at)] = x; });
    }
    const bars = Engine.prepare(Object.keys(st).map(k => st[k])); if (bars.length < 1000) { out.n[sym] = 'too few bars: ' + bars.length; continue; }
    Engine.simulate(bars, {}, true);
    const dayList = []; bars.forEach(b => { if (dayList[dayList.length - 1] !== b.day) dayList.push(b.day); });
    const half = d => dayList.indexOf(d) < dayList.length / 2 ? 'H1' : 'H2';
    out.n[sym] = { bars: bars.length, sessions: dayList.length, from: dayList[0], to: dayList[dayList.length - 1] };
    const add = (M, key, d, net, x) => { acc(M, key + '|ALL', net, x); acc(M, key + '|' + half(d), net, x); acc(M, sym + '|' + key + '|ALL', net, x); };
    // per-day slices
    let i = 0, prevClose = null;
    const moms = [];
    while (i < bars.length) {
      let j = i; while (j < bars.length && bars[j].day === bars[i].day) j++;
      const D = bars[i].day;
      // (A) opening-range breakout, first 5 minutes
      const or = []; for (let q = i; q < j; q++) if (bars[q].min >= 570 && bars[q].min <= 574) or.push(bars[q]);
      if (or.length === 5) {
        const orH = Math.max(...or.map(b => b.h)), orL = Math.min(...or.map(b => b.l));
        for (let k = i; k < j - 1; k++) {
          const b = bars[k]; if (b.min < 575 || b.min > 900) continue;
          const dir = b.c > orH ? 1 : b.c < orL ? -1 : 0; if (!dir) continue;
          const e = bars[k + 1].o, stop = dir > 0 ? orL : orH, risk = Math.abs(e - stop);
          if (risk > 0.0001 * e) [['1R', 1], ['1.5R', 1.5], ['2R', 2], ['3R', 3], ['hold', 0]].forEach(([nm, mult]) => {
            let xr = null;
            for (let q = k + 1; q < j && bars[q].min < 930; q++) {
              const x = bars[q], hitS = dir > 0 ? x.l <= stop : x.h >= stop, hitT = mult && (dir > 0 ? x.h >= e + mult * risk : x.l <= e - mult * risk);
              if (hitS) { xr = -1; break; } if (hitT) { xr = mult; break; }
              xr = dir * (x.c - e) / risk;
            }
            if (xr === null) return;
            add(ORBM, 'orb5|' + nm, D, xr * risk * 45 - 3, xr);
          });
          break; // first breakout of the day only
        }
      }
      // (B) momentum: first half-hour -> last half-hour
      const b10 = bars.find((b, ix) => ix >= i && ix < j && b.min === 599), b930 = bars.find((b, ix) => ix >= i && ix < j && b.min === 930);
      if (b10 && b930 && prevClose) {
        const last = bars[j - 1], r1 = b10.c - prevClose, rF = b10.c - bars[i].o;
        moms.push({ D, e: b930.o, x: last.c, r1, rF, rel: Math.abs(r1) / prevClose });
      }
      prevClose = bars[j - 1].c;
      i = j;
    }
    const sorted = moms.map(m => m.rel).sort((a, b) => a - b), top = sorted[Math.floor(sorted.length * 2 / 3)] || 0;
    moms.forEach(m => {
      [['r1', m.r1], ['rFirst30', m.rF]].forEach(([nm, r]) => { const dir = r > 0 ? 1 : r < 0 ? -1 : 0; if (!dir) return; const u = dir * (m.x - m.e); add(MOMM, 'mom|' + nm, m.D, u * 45 - 3, u > 0 ? 1 : 0); if (m.rel >= top) add(MOMM, 'mom|' + nm + '|highvol', m.D, u * 45 - 3, u > 0 ? 1 : 0); });
    });
    // (C) sweep / EMA hold variants on all signals, with the EMA slope+VWAP filter flag
    Engine.signals(bars, { vwap: false, orb: false }).forEach(g => {
      const k = g.k, b = bars[k], dir = g.sig.dir, e = bars[k + 1]; if (!e || e.day !== b.day) return;
      const pk = bars[k - 5] || bars[k - 1], filt = g.sig.trig === 'ema' && dir * (b.e50 - pk.e50) > 0 && dir * (b.c - b.vwap) > 0, tag = g.sig.trig + (g.sig.trig === 'ema' ? (filt ? '-filtered' : '-pass') : '');
      const stops = { wick: g.sig.stopPx, none: null, atr1: e.o - dir * (b.atr || 0) };
      [5, 10, 15, 20, 30].forEach(N => Object.keys(stops).forEach(sn => {
        if (sn === 'wick' && (stops[sn] === undefined || stops[sn] === null)) return;
        let ex = null; const st2 = stops[sn];
        for (let q = k + 1; q <= k + N && bars[q] && bars[q].day === b.day; q++) { const x = bars[q]; if (st2 !== null && (dir > 0 ? x.l <= st2 : x.h >= st2)) { ex = st2; break; } ex = x.c; }
        if (ex === null) return;
        const u = dir * (ex - e.o); add(HOLDM, tag + '|' + sn + '/' + N, b.day, u * 45 - 3, u);
      }));
    });
  }
  out.orb = fin(ORBM); out.mom = fin(MOMM); out.hold = fin(HOLDM); out.done = new Date().toISOString();
  return out;
}
/* ---------- Study 3 (read-only): payoff-shaped exits for sweep and EMA over about a year. Entry next bar open; stop = wick (sweep) or 1/2/3 x ATR; exit = 1R/2R/3R target, a 1R chandelier trail, or a 60-minute time exit; all flat by 15:30 ET. Same-bar stop+target counts as a stop. Option P&L model: 0.45 delta x move x 100 minus $3. Saved to kv 'bt3'. ---------- */
async function backtest3(days) {
  const now = Date.now(), out = { days, started: new Date().toISOString(), n: {} }, r2 = x => Math.round(x * 100) / 100, M = {};
  const acc = (key, net, x) => { const c = M[key] = M[key] || { n: 0, w: 0, gw: 0, gl: 0, net: 0, x: 0 }; c.n++; c.net += net; c.x += x; if (net > 0) { c.w++; c.gw += net; } else c.gl += -net; };
  for (const sym of CFG.syms) {
    const st = {};
    for (let a = now - days * 864e5; a < now; a += 4 * 864e5) {
      const d = await rh('get_equity_historicals', { symbols: [sym], start_time: iso(a), end_time: iso(Math.min(a + 4 * 864e5, now)), interval: 'minute', bounds: 'regular' });
      (((d.results || [])[0] || {}).bars || []).forEach(x => { st[Date.parse(x.begins_at)] = x; });
    }
    const bars = Engine.prepare(Object.keys(st).map(k => st[k])); if (bars.length < 1000) { out.n[sym] = 'too few bars: ' + bars.length; continue; }
    Engine.simulate(bars, {}, true);
    const dayList = []; bars.forEach(b => { if (dayList[dayList.length - 1] !== b.day) dayList.push(b.day); });
    out.n[sym] = { bars: bars.length, sessions: dayList.length };
    const halfOf = {}; dayList.forEach((d, ix) => { halfOf[d] = ix < dayList.length / 2 ? 'H1' : 'H2'; });
    Engine.signals(bars, { vwap: false, orb: false }).forEach(g => {
      const k = g.k, b = bars[k], dir = g.sig.dir, e = bars[k + 1]; if (!e || e.day !== b.day || !(b.atr > 0)) return;
      const pk = bars[k - 5] || bars[k - 1], filt = g.sig.trig === 'ema' && dir * (b.e50 - pk.e50) > 0 && dir * (b.c - b.vwap) > 0;
      const tag = g.sig.trig === 'ema' ? (filt ? 'ema-filtered' : 'ema-pass') : 'sweep', tod = b.min < 630 ? 'open' : b.min < 840 ? 'mid' : 'late';
      const stops = { atr1: b.atr, atr2: 2 * b.atr, atr3: 3 * b.atr }; if (g.sig.stopPx !== undefined && g.sig.stopPx !== null) stops.wick = Math.abs(e.o - g.sig.stopPx);
      Object.keys(stops).forEach(sn => {
        const R = stops[sn]; if (!(R > 0.0001 * e.o)) return;
        [['1R', 1], ['2R', 2], ['3R', 3], ['trail', 0], ['t60', 0]].forEach(([en, mult]) => {
          let stop = e.o - dir * R, best = e.o, xr = null;
          for (let q = k + 1; q < bars.length && bars[q].day === b.day && bars[q].min < 930; q++) {
            const x = bars[q];
            if (dir > 0 ? x.l <= stop : x.h >= stop) { xr = dir * (stop - e.o) / R; break; }
            if (mult && (dir > 0 ? x.h >= e.o + mult * R : x.l <= e.o - mult * R)) { xr = mult; break; }
            if (en === 'trail') { best = dir > 0 ? Math.max(best, x.h) : Math.min(best, x.l); const ns = best - dir * R; if (dir * (ns - stop) > 0) stop = ns; }
            xr = dir * (x.c - e.o) / R;
            if (en === 't60' && q - k >= 60) break;
          }
          if (xr === null) return;
          const net = xr * R * 45 - 3, key = tag + '|' + sn + '|' + en;
          acc(key + '|ALL', net, xr); acc(key + '|' + halfOf[b.day], net, xr); acc(key + '|' + tod, net, xr); acc(sym + '|' + key, net, xr);
        });
      });
    });
  }
  out.res = {}; Object.keys(M).sort().forEach(k => { const c = M[k]; out.res[k] = { n: c.n, win: Math.round(100 * c.w / c.n), avgNet: r2(c.net / c.n), pf: c.gl ? r2(c.gw / c.gl) : null, avgR: r2(c.x / c.n) }; });
  out.done = new Date().toISOString();
  return out;
}
/* ---------- Study 4 (read-only): tighter-trail variants for the sweep run exit, with a train/lock split (first 2/3 of sessions = train, last 1/3 = lock, look at lock once). Wick stop, entry next bar open, flat 15:30 ET. Stop is checked against the level set before each bar; after the trail moves, a close below the new stop exits at that close. 'noise' = same bars with a coin-flip direction (should come out near minus the $3 cost). Saved to kv 'bt4'. ---------- */
async function backtest4(days) {
  const now = Date.now(), out = { days, started: new Date().toISOString(), n: {} }, r2 = x => Math.round(x * 100) / 100, M = {};
  const acc = (key, net, x) => { const c = M[key] = M[key] || { n: 0, w: 0, gw: 0, gl: 0, net: 0, x: 0 }; c.n++; c.net += net; c.x += x; if (net > 0) { c.w++; c.gw += net; } else c.gl += -net; };
  // variant: [name, initial trail in R, arm level in R (null = none), trail after arm in R, breakeven at arm, fixed target in R]
  const V = [['base-1R', 1, null, 1, false, 0], ['arm1-0.5R', 1, 1, 0.5, false, 0], ['arm1-0.33R', 1, 1, 0.33, false, 0], ['arm1-BE', 1, 1, 1, true, 0], ['arm0.5-0.5R', 1, 0.5, 0.5, false, 0], ['flat-0.5R', 0.5, null, 0.5, false, 0], ['arm2-0.5R', 1, 2, 0.5, false, 0], ['tgt-1R', 1, null, 1, false, 1], ['tgt-2R', 1, null, 1, false, 2]];
  let seed = 12345; const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  for (const sym of CFG.syms) {
    const st = {};
    for (let a = now - days * 864e5; a < now; a += 4 * 864e5) {
      const d = await rh('get_equity_historicals', { symbols: [sym], start_time: iso(a), end_time: iso(Math.min(a + 4 * 864e5, now)), interval: 'minute', bounds: 'regular' });
      (((d.results || [])[0] || {}).bars || []).forEach(x => { st[Date.parse(x.begins_at)] = x; });
    }
    const bars = Engine.prepare(Object.keys(st).map(k => st[k])); if (bars.length < 1000) { out.n[sym] = 'too few bars: ' + bars.length; continue; }
    Engine.simulate(bars, {}, true);
    const dayList = []; bars.forEach(b => { if (dayList[dayList.length - 1] !== b.day) dayList.push(b.day); });
    const split = {}; dayList.forEach((d, ix) => { split[d] = ix < dayList.length * 2 / 3 ? 'train' : 'lock'; });
    out.n[sym] = { bars: bars.length, sessions: dayList.length, lockFrom: dayList[Math.ceil(dayList.length * 2 / 3)] };
    const run = (k, dir, R, v) => {
      const e = bars[k + 1], b = bars[k]; let stop = e.o - dir * R, best = e.o, xr = null, armed = false;
      for (let q = k + 1; q < bars.length && bars[q].day === b.day && bars[q].min < 930; q++) {
        const x = bars[q];
        if (dir > 0 ? x.l <= stop : x.h >= stop) { xr = dir * (stop - e.o) / R; break; }
        if (v[5] && (dir > 0 ? x.h >= e.o + v[5] * R : x.l <= e.o - v[5] * R)) { xr = v[5]; break; }
        if (!v[5]) {
          best = dir > 0 ? Math.max(best, x.h) : Math.min(best, x.l);
          if (v[2] !== null && !armed && dir * (best - e.o) >= v[2] * R) armed = true;
          let ns = best - dir * (armed ? v[3] : v[1]) * R; if (armed && v[4] && dir * (e.o - ns) > 0) ns = e.o;
          if (dir * (ns - stop) > 0) stop = ns;
          if (dir * (x.c - stop) < 0) { xr = dir * (x.c - e.o) / R; break; }
        }
        xr = dir * (x.c - e.o) / R;
      }
      return xr;
    };
    Engine.signals(bars, { vwap: false, orb: false, ema: false }).forEach(g => {
      const k = g.k, b = bars[k], e = bars[k + 1]; if (g.sig.trig !== 'sweep' || !e || e.day !== b.day || g.sig.stopPx === undefined || g.sig.stopPx === null) return;
      const R = Math.abs(e.o - g.sig.stopPx); if (!(R > 0.0001 * e.o)) return;
      V.forEach(v => { const xr = run(k, g.sig.dir, R, v); if (xr === null) return; const net = xr * R * 45 - 3; acc(v[0] + '|ALL', net, xr); acc(v[0] + '|' + split[b.day], net, xr); acc(v[0] + '|' + sym, net, xr); acc(v[0] + '|' + sym + '|' + split[b.day], net, xr); });
      const nd = rnd() < 0.5 ? 1 : -1, xn = run(k, nd, R, V[0]); if (xn !== null) acc('noise|ALL', xn * R * 45 - 3, xn);
    });
  }
  out.res = {}; Object.keys(M).sort().forEach(k => { const c = M[k]; out.res[k] = { n: c.n, win: Math.round(100 * c.w / c.n), avgNet: r2(c.net / c.n), pf: c.gl ? r2(c.gw / c.gl) : null, avgR: r2(c.x / c.n) }; });
  out.done = new Date().toISOString();
  return out;
}
/* ---------- Study 5 (read-only): ORB re-check with a train/lock split (first 2/3 of sessions = train, last 1/3 = lock), neighbors (3/5/10/15-minute ranges; 1R/1.5R/2R/3R/hold) and a noise check (same breakout bars, coin-flip direction, symmetric stop at R, 2R target; should come out near minus the $3 cost). Stop is checked before target in the same bar. Saved to kv 'bt5'. ---------- */
async function backtest5(days) {
  const now = Date.now(), out = { days, started: new Date().toISOString(), n: {} }, r2 = x => Math.round(x * 100) / 100, M = {};
  const acc = (key, net, x) => { const c = M[key] = M[key] || { n: 0, w: 0, gw: 0, gl: 0, net: 0, x: 0 }; c.n++; c.net += net; c.x += x; if (net > 0) { c.w++; c.gw += net; } else c.gl += -net; };
  let seed = 777; const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  for (const sym of CFG.syms) {
    const st = {};
    for (let a = now - days * 864e5; a < now; a += 4 * 864e5) {
      const d = await rh('get_equity_historicals', { symbols: [sym], start_time: iso(a), end_time: iso(Math.min(a + 4 * 864e5, now)), interval: 'minute', bounds: 'regular' });
      (((d.results || [])[0] || {}).bars || []).forEach(x => { st[Date.parse(x.begins_at)] = x; });
    }
    const bars = Engine.prepare(Object.keys(st).map(k => st[k])); if (bars.length < 1000) { out.n[sym] = 'too few bars: ' + bars.length; continue; }
    const dayList = []; bars.forEach(b => { if (dayList[dayList.length - 1] !== b.day) dayList.push(b.day); });
    const split = {}; dayList.forEach((d, ix) => { split[d] = ix < dayList.length * 2 / 3 ? 'train' : 'lock'; });
    out.n[sym] = { bars: bars.length, sessions: dayList.length, lockFrom: dayList[Math.ceil(dayList.length * 2 / 3)] };
    const play = (k, j, dir, e, stop, risk, mult) => { let xr = null; for (let q = k + 1; q < j && bars[q].min < 930; q++) { const x = bars[q], hitS = dir > 0 ? x.l <= stop : x.h >= stop, hitT = mult && (dir > 0 ? x.h >= e + mult * risk : x.l <= e - mult * risk); if (hitS) { xr = -1; break; } if (hitT) { xr = mult; break; } xr = dir * (x.c - e) / risk; } return xr; };
    let i = 0;
    while (i < bars.length) {
      let j = i; while (j < bars.length && bars[j].day === bars[i].day) j++;
      const D = bars[i].day;
      [3, 5, 10, 15].forEach(W => {
        const or = []; for (let q = i; q < j; q++) if (bars[q].min >= 570 && bars[q].min < 570 + W) or.push(bars[q]);
        if (or.length !== W) return;
        const orH = Math.max(...or.map(b => b.h)), orL = Math.min(...or.map(b => b.l));
        for (let k = i; k < j - 1; k++) {
          const b = bars[k]; if (b.min < 570 + W || b.min > 900) continue;
          const dir = b.c > orH ? 1 : b.c < orL ? -1 : 0; if (!dir) continue;
          const e = bars[k + 1].o, stop = dir > 0 ? orL : orH, risk = Math.abs(e - stop);
          if (risk > 0.0001 * e && dir * (e - stop) > 0) {
            [['1R', 1], ['1.5R', 1.5], ['2R', 2], ['3R', 3], ['hold', 0]].forEach(([nm, mult]) => {
              const xr = play(k, j, dir, e, stop, risk, mult); if (xr === null) return;
              const net = xr * risk * 45 - 3, key = 'orb' + W + '|' + nm;
              acc(key + '|ALL', net, xr); acc(key + '|' + split[D], net, xr); acc(key + '|' + sym + '|' + split[D], net, xr); acc(key + '|' + (dir > 0 ? 'long' : 'short') + '|ALL', net, xr);
            });
            if (W === 5) for (let rep = 0; rep < 20; rep++) { const nd = rnd() < 0.5 ? 1 : -1, xn = play(k, j, nd, e, e - nd * risk, risk, 2); if (xn !== null) acc('noise5|2R|ALL', xn * risk * 45 - 3, xn); }
          }
          break;
        }
      });
      i = j;
    }
  }
  out.res = {}; Object.keys(M).sort().forEach(k => { const c = M[k]; out.res[k] = { n: c.n, win: Math.round(100 * c.w / c.n), avgNet: r2(c.net / c.n), pf: c.gl ? r2(c.gw / c.gl) : null, avgR: r2(c.x / c.n) }; });
  out.done = new Date().toISOString();
  return out;
}
/* ---------- one-time probe: can we get real historical option prices for expired 0DTE contracts from Alpaca? Saved to kv 'probe'. ---------- */
async function optProbe() {
  const out = { at: new Date().toISOString(), days: {} };
  for (const day of ['2026-11-06', '2026-05-15', '2025-03-14', '2024-03-15']) {
    const o = out.days[day] = {};
    try {
      const sb = await ap('/v2/stocks/SPY/bars', { timeframe: '1Day', start: day + 'T00:00:00Z', end: day + 'T23:59:00Z', feed: 'iex', limit: 1 });
      const px = sb.bars && sb.bars[0] ? sb.bars[0].o : null; o.spyOpen = px; if (!px) continue;
      const k = Math.round(px), ymd = day.slice(2, 4) + day.slice(5, 7) + day.slice(8, 10);
      const syms = [k, k + 2, k - 2].map((x, ix) => 'SPY' + ymd + (ix === 2 ? 'P' : 'C') + String(x * 1000).padStart(8, '0')); o.syms = syms;
      const b = await ap('/v1beta1/options/bars', { symbols: syms.join(','), timeframe: '1Min', start: day + 'T13:30:00Z', end: day + 'T21:00:00Z', limit: 1500 });
      o.bars = {}; Object.keys(b.bars || {}).forEach(x => { const a = b.bars[x]; o.bars[x] = { n: a.length, first: a[0], last: a[a.length - 1] }; }); o.next = b.next_page_token || null;
      try { const t = await ap('/v1beta1/options/trades', { symbols: syms[0], start: day + 'T13:30:00Z', end: day + 'T21:00:00Z', limit: 5 }); o.trades = (t.trades && t.trades[syms[0]] || []).length; o.trade0 = t.trades && t.trades[syms[0]] && t.trades[syms[0]][0]; } catch (e) { o.tradesErr = String(e.message).slice(0, 160); }
    } catch (e) { o.err = String(e && e.message || e).slice(0, 200); }
  }
  return out;
}
setTimeout(async () => { try { const cur = await kget('bt13'); if (cur) return; await kset('bt13', await require('./studies/study_orb15.js')(ap, kset)); } catch (e) { try { await kset('bt13', { error: String(e && e.message || e) }); } catch (e2) {} } }, 50000); // ORB variants from the QuantORB reel on real 0DTE prices, once
setTimeout(async () => { try { const cur = await kget('bt17'); if (cur) return; await kset('bt17', await require('./studies/study_rvb.js')(ap, kset)); } catch (e) { try { await kset('bt17', { error: String(e && e.message || e) }); } catch (e2) {} } }, 70000); // RVB spec (James's attached SPY_QQQ_ORB_Strategy.md) vs the live ORB15 config, read-only, once
setTimeout(async () => { try { const cur = await kget('bt18'); if (cur) return; await kset('bt18', await require('./studies/study_wheel.js')(ap, kset)); } catch (e) { try { await kset('bt18', { error: String(e && e.message || e) }); } catch (e2) {} } }, 85000); // wheel covered-call strategy (James approved 2026-11-13) on real AMZN option prices, read-only, once
setTimeout(async () => { try { const cur = await kget('bt19'); if (cur) return; await kset('bt19', await require('./studies/study_wheel_monthly.js')(ap, kset)); } catch (e) { try { await kset('bt19', { error: String(e && e.message || e) }); } catch (e2) {} } }, 95000); // classic monthly wheel cycle, AMZN/SPY/QQQ, 2%/5% OTM, read-only, once
setTimeout(async () => { try { const cur = await kget('bt20'); if (cur) return; await kset('bt20', await require('./studies/study_wheel_csp.js')(ap, kset)); } catch (e) { try { await kset('bt20', { error: String(e && e.message || e) }); } catch (e2) {} } }, 105000); // classic monthly cash-secured put selling, AMZN/SPY/QQQ, 2%/5% OTM, read-only, once
setTimeout(async () => { try { const cur = await kget('bt21'); if (cur) return; await kset('bt21', await require('./studies/study_wheel_csp_spread.js')(ap, kset)); } catch (e) { try { await kset('bt21', { error: String(e && e.message || e) }); } catch (e2) {} } }, 115000); // classic monthly put CREDIT SPREAD (defined-risk version of bt20, fits a smaller account), AMZN/SPY/QQQ, 2%/5% OTM x 1%/2% width, read-only, once
setTimeout(async () => { try { const cur = await kget('bt22'); if (cur) return; await kset('bt22', await require('./studies/study_x9_exits.js')(ap, rh, Engine, kset)); } catch (e) { try { await kset('bt22', { error: String(e && e.message || e) }); } catch (e2) {} } }, 125000); // X9 profit-taking variants on the live 5-minute frame: baseline (no TP, current live behavior), fixed TP 50-100%, trailing stop, read-only, once
setTimeout(async () => { try { const cur = await kget('bt23'); if (cur) return; await kset('bt23', await require('./studies/study_ema_redesign.js')(ap, rh, kset)); } catch (e) { try { await kset('bt23', { error: String(e && e.message || e) }); } catch (e2) {} } }, 135000); // can the live "ema" trigger (50-EMA price cross, PF0.53 live/PF<=0.92 in every exit tested by bt2/bt3) be fixed by changing the ENTRY instead: EMA period/timeframe/filter combos x level/tp60/trail exits, read-only, once
setTimeout(async () => { try { const cur = await kget('bt24'); if (cur) return; await kset('bt24', await require('./studies/study_ib.js')(ap, kset)); } catch (e) { try { await kset('bt24', { error: String(e && e.message || e) }); } catch (e2) {} } }, 145000); // Stage 0 (James approved 2026-11-14): "IB"/"Levels" strategy from a YouTube video (claude/ib-strategy-spec.md) -- underlying-price signal study ONLY, SPY/QQQ, no options, no trading effect. Failed-Auction and Trend-Continuation setups off the 9:30-10:30 Initial Balance, dev/holdout split + param-sensitivity sweep + drop-best-5 robustness check, read-only, once
setTimeout(async () => { try { const cur = await kget('bt16'); if (cur) return; await kset('bt16', await require('./studies/study_cdr.js')(ap, kset)); } catch (e) { try { await kset('bt16', { error: String(e && e.message || e) }); } catch (e2) {} } }, 155000); // James approved 2026-11-18 (live-trading review, item 3): first real backtest of the CDR ("condor") book -- live-paper since 2026-11-12 with ZERO prior backtest validation and ZERO live trades fired in 8 days as of this review. Replicates the live chop-gate + condor-selection logic on real historical option prices; diagnostic gate-pass/fire-rate stats included to tell "expected rarity" from "likely bug", read-only, once
setTimeout(async () => { try { const cur = await kget('bt26'); if (cur) return; await kset('bt26', await require('./studies/study_fp_trend.js')(ap, kset)); } catch (e) { try { await kset('bt26', { error: String(e && e.message || e) }); } catch (e2) {} } }, 165000); // James approved 2026-11-18 (live-trading review, item 1): tests a multi-day trend filter for the live FP book, built from the live finding that FP's reversion leg loses repeatedly betting against a sustained trend. base/trend3/trend5/contOnly3/contOnly5 variants, plus a whole-history "target hit but pnl negative" stat (review item 2), read-only, once
setTimeout(async () => { try { const cur = await kget('bt28'); if (cur) return; await kset('bt28', await require('./studies/study_rb15.js')(ap, kset, { kget })); } catch (e) { try { await kset('bt28', { error: String(e && e.message || e) }); } catch (e2) {} } }, 175000); // bt28 (James approved 2026-11-19): RB15 options-expression study (ORB15 signal, ATM 0DTE vs $2 debit vertical vs next-expiry single leg), read-only, docs/rb15-expression-study-spec.md; partial progress in bt28p
setTimeout(async () => { try { const cur = await kget('bt29'); if (cur) return; await kset('bt29', await require('./studies/study_orpb.js')(ap, kset)); } catch (e) { try { await kset('bt29', { error: String(e && e.message || e) }); } catch (e2) {} } }, 185000); // bt29 (James approved Stage 0 only, 2026-11-19): ORPB = 30-min opening range + 10-min candle close + 2-min 20-EMA pullback entry (docs/orpb-signal-study-spec.md), SPY/QQQ underlying 1-minute bars only, no options, no trading effect, read-only, once; partial progress in kv bt29p
setTimeout(async () => { try { const cur = await kget('bt30'); if (cur) return; for (let i = 0; i < 144; i++) { const b28 = await kget('bt28'); if (b28) { const b29 = await kget('bt29'); if (b29 || !(await kget('bt29p'))) break; } await new Promise(r => setTimeout(r, 300000)); } await kset('bt30', await require('./studies/study_sweep_variants.js')(ap, Engine, kset, { kget })); } catch (e) { try { await kset('bt30', { error: String(e && e.message || e) }); } catch (e2) {} } }, 195000); // bt30 (James approved 2026-11-19): Sweep variants (fade, wick-size cap, with-trend filters) on real 0DTE option prices, read-only, once; waits for the bt28 result and for any running bt29 so the studies do not overlap; docs/sweep-variants-study-spec.md; partial progress in bt30p
setTimeout(async () => { try { const cur = await kget('bt27'); if (cur) return; for (let i = 0; i < 144; i++) { if ((await kget('bt30')) || !(await kget('bt30p'))) break; await new Promise(r => setTimeout(r, 300000)); } await kset('bt27', await require('./studies/study_orb_exit.js')(ap, kset, { kget })); } catch (e) { try { await kset('bt27', { error: String(e && e.message || e) }); } catch (e2) {} } }, 205000); // bt27 (James approved 2026-11-20, "yes"): ORB15 live-rules baseline (incl. -50% premium stop) and pre-registered exit/filter variants V1-V9 on real 0DTE option prices, read-only, once; docs/orb-exit-study-spec.md section 7; resumable partial rows in bt27p
setTimeout(async () => { try { const cur = await kget('bt31'); if (cur) return; for (let i = 0; i < 144; i++) { if ((await kget('bt27')) || !(await kget('bt27p'))) break; await new Promise(r => setTimeout(r, 300000)); } await kset('bt31', await require('./studies/study_x9_exits2.js')(ap, rh, Engine, kset, { kget })); } catch (e) { try { await kset('bt31', { error: String(e && e.message || e) }); } catch (e2) {} } }, 215000); // bt31 (James approved 2026-11-20, "build the study"): X9 exit study v2 -- trail settings, QQQ trail, target+trail hybrids, breakeven lock vs the current live rules (QQQ +70% flat TP, SPY trail), real 0DTE option prices, read-only, once; docs/x9-exit-study-spec.md; resumable partial rows in bt31p
setTimeout(async () => { try { const cur = await kget('bt32'); if (cur) return; for (let i = 0; i < 144; i++) { if ((await kget('bt31')) || !(await kget('bt31p'))) break; await new Promise(r => setTimeout(r, 300000)); } await kset('bt32', await require('./studies/study_x9_level.js')(ap, rh, Engine, kset, { kget })); } catch (e) { try { await kset('bt32', { error: String(e && e.message || e) }); } catch (e2) {} } }, 225000); // bt32 (James approved 2026-11-20, "1. 5 is good. 2. yes 3. yes"): X9 LEVEL-exit study -- variants E1-E5 of the level exit vs the live rule (E0) plus control E0L, real 0DTE option prices, read-only, once; docs/x9-level-exit-study-spec.md; resumable partial rows in bt32p
setTimeout(async () => { try { const cur = await kget('bt33'); if (cur) return; for (let i = 0; i < 144; i++) { if ((await kget('bt32')) || !(await kget('bt32p'))) break; await new Promise(r => setTimeout(r, 300000)); } await kset('bt33', await require('./studies/study_csk_multiday.js')(ap, rh, Engine, kset, { kget })); } catch (e) { try { await kset('bt33', { error: String(e && e.message || e) }); } catch (e2) {} } }, 245000); // bt33 (James approved 2026-11-20, "test away as proposed (and this would not replace our 0DTE. it would be in addition."): CSK MULTI-DAY call-spread study -- 1-5 trading-day expiries x four strike distances x exits H/S/D/SD, real option prices, read-only, once; docs/csk-multiday-study-spec.md; resumable partial rows in bt33p
setTimeout(async () => { try { const cur = await kget('bt34'); if (cur) return; await require('./studies/study_dir.js')(ap, kset); } catch (e) { try { await kset('bt34', { error: String(e && e.message || e) }); } catch (e2) {} } }, 265000); // bt34 (James asked 2026-11-20 for a daily-direction 0DTE call/put book; Stage 0 study only, underlying 1-minute bars, no options, no trading effect, read-only, once; docs/dir-signal-study-spec.md); progress in bt34p
setTimeout(async () => { try { const cur = await kget('bt35'); if (cur) return; for (let i = 0; i < 144; i++) { if ((await kget('bt33')) || !(await kget('bt33p'))) break; await new Promise(r => setTimeout(r, 300000)); } await kset('bt35', await require('./studies/study_csk_downside.js')(ap, rh, Engine, kset, { kget })); } catch (e) { try { await kset('bt35', { error: String(e && e.message || e) }); } catch (e2) {} } }, 285000); // bt35 (James approved 2026-11-25, "yes, do your read only study"): CSK DOWNSIDE-PROTECTION study -- stop multiples, dollar caps, underlying-price stops and up-morning filters vs the live 3x stop, real option prices, read-only, once; docs/csk-downside-study-spec.md; resumable partial rows in bt35p
/* bt43 (read-only, once; James 2026-12-04: "yes, let's test it"): CSK variable-entry study (strike distance scaled to the day's volatility, and skip filters), spec frozen in docs/csk-variable-entry-study-spec.md. Reads Alpaca stock and option bars (about a thousand calls, left to run over the weekend), writes kv bt43p (partial, resumable after a restart) and bt43 once. Changes no book or rule. A thrown error does not write bt43, so a restart resumes. See study_csk_variable.js. */
setTimeout(async () => { try { if (await kget('bt43')) return; await kset('bt43', await require('./studies/study_csk_variable.js')(ap, rh, Engine, kset, { kget })); } catch (err) { /* study only; bt43p keeps the progress */ } }, 150000);
/* bt44 (read-only, once; James 2026-12-04: "yes, run 1,2,3 and push now"): article-style wheel on SPY/QQQ over real option trade prints, variants W0-W3 against hold-the-shares, spec frozen in docs/wheel-study-spec.md. Reads Alpaca bars only, writes kv bt44p (progress) and bt44 (once). Changes no book, order or rule. Started 15 minutes after boot so it does not collide with bt43's calls. See study_wheel_v1.js. */
setTimeout(async () => { try { if (await kget('bt44')) return; await kset('bt44', await require('./studies/study_wheel_v1.js')(ap, rh, Engine, kset, { kget, gap: 700 })); } catch (err) { /* study only */ } }, 900000);
/* bt45 (read-only, once; James 2026-12-04: "yes, but the point of the scalper is to trade maybe 20 times per session day. 0 is unacceptable."): how often the frozen SPY scalper signal fires, how many signals could become trades, and what the entry price gate and the halt-on-missing-bar rule cost; spec frozen in docs/scalper-signal-count-spec.md. Reads Alpaca SPY and 0DTE option bars, writes kv bt45 once. Changes no book or rule. See study_spy_signal_count.js. */
setTimeout(async () => { try { if (await kget('bt45')) return; await kset('bt45', await require('./studies/study_spy_signal_count.js')(ap, rh, Engine, kset, { kget, gap: 600 })); } catch (err) { /* study only */ } }, 240000);
/* bt50 (read-only, once; James 2026-12-05: "yes, run the study on idea 1"): do SPY scalper signals OUT of balance WITH their direction (outside the prior session's 70% value area) move more in their favour over the frozen 4-minute hold than signals inside it? Spec frozen in docs/spy-value-area-study-spec.md before any data. Reads Alpaca SPY 1-minute bars (iex), writes kv bt50 once. Changes no book, order, rule, limit or sizing. Started 6 minutes after boot. See study_spy_value_area.js. */
setTimeout(async () => { try { if (await kget('bt50')) return; await kset('bt50', await require('./studies/study_spy_value_area.js')(ap, rh, Engine, kset, { kget, gap: 600 })); } catch (err) { try { await kset('bt50e', { error: String(err && err.message || err), at: new Date().toISOString() }); } catch (e2) { /* study only */ } } }, 360000);
/* bt52 (read-only, once; docs/cdr-entry-position-study-spec.md, James 2026-12-07 "approve as written"): bt16 re-run with per-condor entry-position rows. */
setTimeout(async () => { try { if (await kget('bt52')) return; await kset('bt52', await require('./studies/study_cdr.js')(ap, kset, { rows: true, key: 'bt52' })); } catch (err) { try { await kset('bt52e', { error: String(err && err.message || err), at: new Date().toISOString() }); } catch (e2) {} } }, 400000);
/* bt53 (read-only, once; docs/cdr-filter-pricing-study-spec.md FROZEN 2026-12-07, James: "approved as written"): bt16 condors re-priced with a bid/ask haircut (measured from closed csk/cdrk leg quotes, fallback 0.02) and four trend-day filters. Changes no book, rule or order. */
setTimeout(async () => { try { if (await kget('bt53')) return; const SC = require('./studies/study_cdr.js'), recs = await kscan('rec:', 400), trades = []; recs.forEach(r => ['csk', 'cdrk'].forEach(b => (((r.value || {})[b] || {}).trades || []).forEach(t => trades.push(t)))); await kset('bt53', await SC(ap, kset, { bt53: true, key: 'bt53', cal: SC.calibrate(trades) })); } catch (err) { try { await kset('bt53e', { error: String(err && err.message || err), at: new Date().toISOString() }); } catch (e2) {} } }, 460000);
/* bt54 (read-only, once; James 2026-12-07: "draft the spec for those two ideas", then "let's add 2r then freeze it, build and test and then push since it's after market hours now."): ORB15 midpoint stop (S1 S2 S3) and breakout-volume filter (VA VB) against the live rules, spec docs/orb-stop-volume-study-spec.md (FROZEN 2026-12-07). Reads Alpaca stock and option bars and kv bt27p; saves kv bt54 (rows in bt54p). Places no order and changes no rule. Runs once, about 520 s after boot (after bt52 400 s and bt53 460 s). */
setTimeout(async () => { try { if (await kget('bt54')) return; await kset('bt54', await require('./studies/study_orb_stopvol.js')(ap, kset, { kget, gap: 600, key: 'bt54' })); } catch (err) { try { await kset('bt54e', { error: String(err && err.message || err).slice(0, 300), at: new Date().toISOString() }); } catch (e2) {} } }, 520000);
setTimeout(async () => { try { if (await kget('bt59')) return; await kset('bt59', await require('./studies/study_orb_reconcile.js')(ap, kset, { kget, kscan })); } catch (err) { try { await kset('bt59e', { error: String(err && err.message || err).slice(0, 300), at: new Date().toISOString() }); } catch (e2) { /* study only */ } } }, 700000); // bt59 (spec FROZEN 2026-12-09, docs/orb-forward-reconcile-spec.md): ORB15 forward vs historical, read-only, once; delete kv bt59 to rerun as days accumulate
(function bt69() { const go = async () => { try { const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()), last = await kget('bt69last'); if (last && (Date.parse(today) - Date.parse(last)) / 864e5 < 28) return; const K = 'bt69:' + today; if (await kget(K)) return; const L = require('./studies/study_live_path_audit.js'), all = [], skipped = [], days = []; for (let d = new Date('2026-11-30T12:00:00Z'); d.toISOString().slice(0, 10) < today; d.setUTCDate(d.getUTCDate() + 1)) { const day = d.toISOString().slice(0, 10), p = await kget('path:' + day); if (!p) continue; days.push(day); const J = L.joinDay(day, p, await kget('rec:' + day)); all.push(...J.trades); skipped.push(...J.skipped); } await kset(K, { key: K, ranAt: new Date().toISOString(), spec: 'docs/live-path-exit-audit-spec.md', through: days[days.length - 1] || null, days, perDayNote: 'per day = over every path-logged session', skipped, books: L.summarize(all, days.length), trades: all.map(T => Object.assign({ day: T.day, book: T.book, sym: T.sym, entryT: T.entryT, reason: T.reason }, (({ peakPct, worstPct, captured, live }) => ({ peakPct, worstPct, captured, live }))(L.audit(T)))) }); await kset('bt69last', today); } catch (err) { try { await kset('bt69e', { error: String(err && err.message || err).slice(0, 300), at: new Date().toISOString() }); } catch (e2) { /* study only */ } } }; setTimeout(go, 120000); setInterval(go, 6 * 3600000).unref(); })(); // bt69 live bid/ask path audit (spec FROZEN 2026-12-10, docs/live-path-exit-audit-spec.md; James 2026-12-10 "yes" to re-running it): READ-ONLY kv path:*/rec:*, sessions before today; every 28 days a new dated row bt69:YYYY-MM-DD (never overwrites); kv bt69last = last run date
(function bt64d() { setTimeout(async () => { try { if (await kget('bt64d')) return; const A = require('./studies/study_orb_absorption_v2.js'), t = A.etParts(new Date().toISOString()), wd = new Date(t.d + 'T12:00:00Z').getUTCDay(); if (wd >= 1 && wd <= 5 && t.m >= 480 && t.m < 1020) return bt64d(); await kset('bt64d', await A.runDev(ap, 700)); } catch (err) { try { await kset('bt64e', { error: String(err && err.message || err).slice(0, 300), at: new Date().toISOString() }); } catch (e2) { /* study only */ } } }, 900000); })(); // bt64 dev run (spec FROZEN 2026-12-09, docs/orb-absorption-v2-spec.md): fetches 2018-2020 SPY/QQQ IEX 1-minute bars (GET only), once, never in market hours; delete kv bt64d to rerun
/* bt51 (read-only, once; James 2026-12-06: "this is a bollinger band strategy. can you review and build", then "approved, build it"): after a Bollinger squeeze on SPY 5-minute bars, does entering in the direction of a close outside the bands beat the same-window control with the same stop, target and time exit? Spec frozen in docs/bb-squeeze-study-spec.md before any data. Reads Alpaca SPY 1-minute bars (iex), writes kv bt51 once. Changes no book, order, rule, limit or sizing. Started 7 minutes after boot. See study_bb_squeeze.js. */
setTimeout(async () => { try { if (await kget('bt51')) return; await kset('bt51', await require('./studies/study_bb_squeeze.js')(ap, rh, Engine, kset, { kget, gap: 600 })); } catch (err) { try { await kset('bt51e', { error: String(err && err.message || err), at: new Date().toISOString() }); } catch (e2) { /* study only */ } } }, 420000);
/* Liquidation hunter step 1 (James 2026-12-06: "push now. crypto markets are 24/7"; spec docs/liquidation-hunter-forward-spec.md, frozen): a one-hour reachability and rate probe of the PUBLIC Hyperliquid read endpoints. No signals, no orders, no keys, no account. Writes kv liqprobe only; skipped once done. */
setTimeout(async () => { try { await require('./studies/study_liqhunt_probe.js').runProbe({ kget, kset }); } catch (err) { try { await kset('liqprobe', { state: 'error', error: String(err && err.message || err), at: new Date().toISOString() }); } catch (e2) { /* probe only */ } } }, 300000);
// Liquidation hunter SHADOW poller (spec FROZEN 2026-12-06, James 2026-12-06: "build the real shadow poller"). Public Hyperliquid reads only, logs to kv liqhunt:* and liqboard:*, no orders, no keys, nothing read by tick(). Kill switch: env LIQHUNT_OFF=1.
setTimeout(async () => { try { await require('./studies/study_liqhunt_shadow.js').runPoller({ kget, kset }); } catch (err) { try { await kset('liqhunt:state', { state: 'error', error: String(err && err.message || err), at: new Date().toISOString() }); } catch (e2) { /* shadow log only */ } } }, 330000);
/* bt42 (read-only, once; James 2026-12-03: "yes, run the replay"): AUTO exit replay on the recorded auto trades. Reads the journal and Alpaca option bars, writes kv bt42 only. Changes no book or rule. See study_auto_replay.js. */
setTimeout(async () => { try { if (await kget('bt42')) return; await kset('bt42', await require('./studies/study_auto_replay.js')(ap, async () => { const sc = await kscan('rec:', 200), out = []; sc.forEach(x => ((x.value && x.value.autok && x.value.autok.trades) || []).forEach(t => { if (t && t.entryAsk > 0 && t.exp) out.push({ day: (x.value && x.value.day) || String(x.key).slice(4), sym: t.sym, type: t.type, strike: t.strike, exp: t.exp, inst: t.inst || null, entryT: t.entryT, entryAsk: t.entryAsk, entryBid: t.entryBid || null, reason: t.reason, pnl: +t.pnl || 0 }); })); return out.sort((a, b) => a.entryT < b.entryT ? -1 : 1); })); } catch (err) { /* study only */ } }, 120000);
setTimeout(async () => { try { const cur = await kget('bt73'); if (cur) return; for (let i = 0; i < 144; i++) { if ((await kget('bt35')) || !(await kget('bt35p'))) break; await new Promise(r => setTimeout(r, 300000)); } await kset('bt73', await require('./studies/study_csk_slot2.js')(ap, rh, Engine, kset, { kget })); } catch (e) { try { await kset('bt73', { error: String(e && e.message || e) }); } catch (e2) {} } }, 300000); // bt36 (James 2026-12-02: "ok, let's try 1. and 2." / "build the 12:30 data pull and spec" / "wire it and push after tomorrow's close"): CSK SLOT-2 stress-skip study, real option prices, read-only, once; docs/csk-slot2-study-spec.md; resumable partial rows in bt73p (key was bt36 until 2026-12-11, taken by a GLD study)
setTimeout(async () => { try { const cur = await kget('bt14'); if (cur) return; await kset('bt14', await require('./studies/study_fp.js')(ap, kset)); } catch (e) { try { await kset('bt14', { error: String(e && e.message || e) }); } catch (e2) {} } }, 55000); // fair-pricing theory (JJ Simon video) on real 0DTE prices, once
setTimeout(async () => { try { const cur = await kget('bt12'); if (cur) return; await kset('bt12', await require('./studies/study_x9.js')(ap, rh, Engine, kset, { key: 'bt12' })); } catch (e) { try { await kset('bt11', { error: String(e && e.message || e) }); } catch (e2) {} } }, 45000); // EMA9 x VWAP reel strategy on real 0DTE prices, once
setTimeout(async () => { try { const cur = await kget('bt15'); if (cur) return; for (let i = 0; i < 120; i++) { const b = await kget('bt14'); if (b && (b.progress === 'done' || b.error)) break; await new Promise(r => setTimeout(r, 300000)); } await kset('bt15', await require('./studies/study_x9b.js')(ap, Engine, kset)); } catch (e) { try { await kset('bt15', { error: String(e && e.message || e) }); } catch (e2) {} } }, 65000); // X9 with the 3-minute direction filter (2nd austin.daytrades reel), after bt14 finishes, once
setTimeout(async () => { try { const cur = await kget('bt10'); if (cur) return; await kset('bt10', await require('./studies/study_lock.js')(ap, rh, Engine, kset)); } catch (e) { try { await kset('bt10', { error: String(e && e.message || e) }); } catch (e2) {} } }, 45000); // profit-lock study on real 0DTE prices, once
setTimeout(async () => { try { const cur = await kget('bt9'); if (cur) return; await kset('bt9', await require('./studies/study_exits.js')(ap, rh, Engine, kset)); } catch (e) { try { await kset('bt9', { error: String(e && e.message || e) }); } catch (e2) {} } }, 45000); // exit studies (spread profit taking, sweep signal failure), once
setTimeout(async () => { try { const cur = await kget('bt8'); if (cur) return; await kset('bt8', await require('./studies/study_sweep.js')(ap, rh, Engine, kset)); } catch (e) { try { await kset('bt8', { error: String(e && e.message || e) }); } catch (e2) {} } }, 45000); // sweep on real option prices by symbol, once
setTimeout(async () => { try { const cur = await kget('bt7'); if (cur) return; await kset('bt7', await require('./studies/study0dte2.js')(ap, kset)); } catch (e) { try { await kset('bt7', { error: String(e && e.message || e) }); } catch (e2) {} } }, 30000); // call-spread reliability study, once
setTimeout(async () => { try { const cur = await kget('bt6'); if (cur) return; await kset('bt6', await require('./studies/study0dte.js')(ap, kset)); } catch (e) { try { await kset('bt6', { error: String(e && e.message || e) }); } catch (e2) {} } }, 30000); // 0DTE real-option-price study, once
setTimeout(async () => { try { if (await kget('probe')) return; await kset('probe', await optProbe()); } catch (e) { try { await kset('probe', { error: String(e && e.message || e) }); } catch (e2) {} } }, 20000);
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  try {
    if (req.method === 'OPTIONS') return send(res, 204, '');
    if (u.pathname === '/health') return send(res, 200, { ok: true });
    if (u.pathname === '/api/bookfeed') { // live-book summary from James's PC. Its own key; it can reach nothing else.
      if (req.method !== 'POST' || BOOK_FEED_KEY.length < 24 || req.headers['x-feed-key'] !== BOOK_FEED_KEY) return send(res, 401, { ok: false });
      let body = ''; for await (const c of req) { body += c; if (body.length > 20000) return send(res, 413, { ok: false }); }
      let msg; try { msg = JSON.parse(body); } catch (e) { return send(res, 400, { ok: false }); }
      P.optVol = OV.merge(P.optVol, msg && msg.vol, +(msg && msg.now), Date.now());
      P.bookPx = P.bookPx || {}; ['SPY', 'QQQ'].forEach(k => { const pr = +(msg && msg.syms && msg.syms[k] && msg.syms[k].price); if (pr > 0) P.bookPx[k] = { p: pr, t: Date.now() }; }); // live mid from the panel, shown on the SPY/QQQ order-flow chart (James 2026-12-09), display only
      P.stackSeen = P.stackSeen || new Set(); const sr = SL.clean(msg && msg.stacks).filter(r => !P.stackSeen.has(r.id)); // finished stacks, log only
      if (sr.length) { const day = nowET().day; kget('stack:' + day).then(cur => { const m = SL.merge(cur && cur.rows, sr); return m ? kset('stack:' + day, { rows: m }) : null; }).then(() => sr.forEach(r => P.stackSeen.add(r.id))).catch(e => { P.bookErr = String(e && e.message || e).slice(0, 120); }); }
      P.pcBook = { msg, at: Date.now() }; P.pcCallSeen = P.pcCallSeen && P.pcCallSeen.size < 5000 ? P.pcCallSeen : new Set(); P.pcCalls = P.pcCalls || []; (Array.isArray(msg && msg.calls) ? msg.calls : []).forEach(c => { const id = [c.sym, c.kind, c.side, c.level, c.t].join('|'); if (!P.pcCallSeen.has(id)) { P.pcCallSeen.add(id); P.pcCalls.push(c); } }); if (P.pcCalls.length > 800) P.pcCalls.splice(0, P.pcCalls.length - 800); // kept for the cloud-feed comparison (bookcmp:), log only
      BOOK.onFeed(msg).catch(e => { P.bookErr = String(e && e.message || e).slice(0, 120); }); return send(res, 200, { ok: true });
    }
    if (u.pathname === '/oauth/callback') {
      const code = u.searchParams.get('code');
      if (!code) return send(res, 400, 'Missing code', 'text/plain');
      await S.transport.finishAuth(code); await connect();
      return send(res, 200, '<meta name=viewport content="width=device-width"><body style="font:18px system-ui;padding:24px;background:#080626;color:#fff">Robinhood is connected. You can close this tab and open your dashboard.</body>', 'text/html');
    }
    if (sonAuthed(u, req)) { if (u.pathname === '/') { res.writeHead(302, { location: '/son?key=' + encodeURIComponent(u.searchParams.get('key') || '') }); return res.end(); } return sonRoute(u, req, res); } // the son's key reaches ONLY /son and /api/son/*
    if (gfAuthed(u, req)) { if (u.pathname === '/') { res.writeHead(302, { location: '/gf?key=' + encodeURIComponent(u.searchParams.get('key') || '') }); return res.end(); } return gfRoute(u, req, res); } // the gf key reaches ONLY /gf and /api/gf/*
    if (!authed(u, req)) return send(res, 401, 'Add ?key=YOUR_KEY to the address.', 'text/plain');
    if (u.pathname === '/son' || u.pathname === '/son/guide' || u.pathname.startsWith('/api/son/')) return sonRoute(u, req, res); // James's own key can open the son's page too
    if (u.pathname === '/gf' || u.pathname === '/gf/guide' || u.pathname.startsWith('/api/gf/')) return gfRoute(u, req, res); // James's own key can open the gf page too
    if (u.pathname === '/api/deck') return send(res, 200, deckOut(MANCFG));
    if (u.pathname === '/api/deck/history') return send(res, 200, Object.assign({}, await histOut('mank'), { auto: await histOut('autok'), csk: await histOut('csk'), orb: await histOut('orbk'), cdr: await histOut('cdrk'), ssc: await sscHist(), auto1a: await histOut('auto1ak') }));
    if (u.pathname === '/api/flow') return send(res, 200, await flowOut(MANCFG, u));
    if (u.pathname === '/city' && CITY) { const gz = /gzip/.test(req.headers['accept-encoding'] || ''); res.writeHead(200, Object.assign({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }, gz ? { 'content-encoding': 'gzip' } : {})); return res.end(gz ? CITY_GZ : CITY); } // classic Scalp City page (the 3D city), kept reachable
    if (u.pathname === '/' && DECK) { const gz = /gzip/.test(req.headers['accept-encoding'] || ''); res.writeHead(200, Object.assign({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }, gz ? { 'content-encoding': 'gzip' } : {})); return res.end(gz ? DECK_GZ : DECK); }
    if (u.pathname === '/' && CITY) { const gz = /gzip/.test(req.headers['accept-encoding'] || ''); res.writeHead(200, Object.assign({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }, gz ? { 'content-encoding': 'gzip' } : {})); return res.end(gz ? CITY_GZ : CITY); }
    if (u.pathname === '/' || u.pathname === '/ops') return send(res, 200, DASH, 'text/html');
    if (req.method === 'POST' && u.pathname === '/api/watch') {
      const l = (u.searchParams.get('syms') || '').toUpperCase().split(',').map(x => x.trim()).filter((x, i, a) => /^[A-Z.]{1,6}$/.test(x) && a.indexOf(x) === i).slice(0, 8);
      if (!l.length) return send(res, 400, { error: 'need at least one symbol' });
      WATCH = l; await kset('watch', l); return send(res, 200, { watch: l });
    }
    if (req.method === 'POST' && u.pathname === '/api/stopday') {
      if (!P.rec) return send(res, 200, { ok: false, error: 'no journal yet' });
      let closed = null; if (P.rec.pos) { const r = await manualClose(); closed = r.ok ? r.bid : null; }
      P.rec.shut = 'stopped by you'; await saveRec(); return send(res, 200, { ok: true, closedAt: closed });
    }
    if (req.method === 'POST' && u.pathname === '/api/resumeday') {
      if (!P.rec || P.rec.shut !== 'stopped by you') return send(res, 200, { ok: false, error: 'not stopped by you' });
      P.rec.shut = ''; await saveRec(); setImmediate(tick); return send(res, 200, { ok: true });
    }
    if (u.pathname === '/api/bt') {
      const days = Math.min(+u.searchParams.get('days') || 20, 40);
      if (!BT.run && (!BT.res || u.searchParams.get('fresh') === '1')) { BT.run = true; BT.res = null; backtest(days).then(r => { BT.res = r; }).catch(e => { BT.res = { error: String(e && e.message || e) }; }).finally(() => { BT.run = false; }); }
      return send(res, 200, BT.res || { running: true });
    }
    if (u.pathname === '/api/live') { return send(res, 200, liveData()); }
    if (u.pathname === '/api/city') return send(res, 200, await cityData((u.searchParams.get('syms') || '').toUpperCase().split(',').map(x => x.trim()).filter(Boolean)));
    if (u.pathname === '/auth') { if (!S.authUrl) await connect(); if (S.authUrl) { res.writeHead(302, { location: S.authUrl }); return res.end(); } return send(res, 200, { connected: S.connected, err: S.err }); }
    if (u.pathname === '/api/status') return send(res, 200, status());
    if (req.method === 'POST' && u.pathname === '/api/control') { P.ctl.running = u.searchParams.get('run') === '1'; await kset('control', P.ctl); setImmediate(tick); return send(res, 200, status()); }
    if (req.method === 'POST' && u.pathname === '/api/close') return send(res, 200, await manualClose());
    if (u.pathname === '/api/real' && req.method === 'GET') return send(res, 200, realStatus());
    if (u.pathname.startsWith('/api/real')) return send(res, 403, { ok: false, error: 'real trading is not enabled in this build' });
    if (req.method === 'POST' && u.pathname === '/api/closebook') { const sy = (u.searchParams.get('sym') || '').toUpperCase(); if (!/^[A-Z.]{1,6}$/.test(sy)) return send(res, 400, { ok: false, error: 'bad symbol' }); return send(res, 200, await manualCloseBook(u.searchParams.get('book') || '', sy, u.searchParams.get('t0') || '', u.searchParams.get('n'))); }
    if (req.method === 'POST' && u.pathname === '/api/cryclose') { const sy = u.searchParams.get('sym') || ''; return send(res, 200, await CRY.manualClose(Cry.SYMS.includes(sy) ? sy : '')); } // James's key only, like the other deck buttons; closes at market in the Alpaca PAPER account at the next check
    if (req.method === 'POST' && u.pathname === '/api/crdclose') { const sy = u.searchParams.get('sym') || ''; return send(res, 200, await CRD.manualClose(Crd.SYMS.includes(sy) ? sy : '')); }
    if (req.method === 'POST' && u.pathname === '/api/crdstop') return send(res, 200, await CRD.halt('emergency stop (deck button)'));
    if (req.method === 'POST' && u.pathname === '/api/crdstart') return send(res, 200, await CRD.resume());
    if (req.method === 'POST' && u.pathname === '/api/crystop') return send(res, 200, await CRY.halt('emergency stop (deck button)'));
    if (req.method === 'POST' && u.pathname === '/api/crystart') return send(res, 200, await CRY.resume());
    if (req.method === 'POST' && u.pathname === '/api/cskday') { const on = u.searchParams.get('on'); if (on !== '1' && on !== '0') return send(res, 400, { ok: false, error: 'on must be 1 or 0' }); if (!P.rec) return send(res, 503, { ok: false, error: 'no record for today yet' }); P.rec.cskOff = on === '0'; try { saveRec(); } catch (e) { slog('csk_day_save_error', { e: String((e && e.message) || e).slice(0, 80) }); } slog('csk_day', { on: !P.rec.cskOff }); return send(res, 200, { ok: true, on: !P.rec.cskOff, master: CSK_ON }); }
    if (req.method === 'POST' && u.pathname === '/api/autoday') { const on = u.searchParams.get('on'); if (on !== '1' && on !== '0') return send(res, 400, { ok: false, error: 'on must be 1 or 0' }); if (!P.rec) return send(res, 503, { ok: false, error: 'no record for today yet' }); if (on === '1' && !AUTO_ON) return send(res, 200, { ok: false, error: 'auto trading is disabled on the server (AUTO_ON=0)' }); P.rec.autoOn = on === '1'; try { saveRec(); } catch (e) { slog('auto_day_save_error', { e: String((e && e.message) || e).slice(0, 80) }); } slog('auto_day', { on: P.rec.autoOn }); return send(res, 200, { ok: true, on: P.rec.autoOn, master: AUTO_ON }); }
    if (req.method === 'POST' && u.pathname === '/api/manguard') { const on = u.searchParams.get('on'); if (on !== '1' && on !== '0') return send(res, 400, { ok: false, error: 'on must be 1 or 0' }); P.manGuard = on === '1'; const ga = guardApply(u, P.manG); if (ga.error) return send(res, 400, { ok: false, error: ga.error }); P.manG = ga.g; try { await kset('man_guard', Object.assign({ on: P.manGuard, at: new Date().toISOString() }, P.manG)); } catch (e) { slog('man_guard_save_error', { e: String((e && e.message) || e).slice(0, 80) }); } slog('man_guard', { on: P.manGuard }); { const gc = guardCfg(MANCFG); return send(res, 200, { ok: true, on: P.manGuard, loss: gc.loss, gain: gc.gain, trail: gc.trail, mode: gc.mode }); } }
    if (req.method === 'POST' && u.pathname === '/api/hold') return send(res, 200, setHold(u.searchParams.get('sym') || '', u.searchParams.get('t0') || '', u.searchParams.get('on'))); // James's key only (the son and gf keys never get past the checks above)
    if (req.method === 'POST' && u.pathname === '/api/ondemand') { const sy = (u.searchParams.get('sym') || '').toUpperCase(); if (!/^[A-Z.]{1,6}$/.test(sy)) return send(res, 400, { ok: false, error: 'bad symbol' }); return send(res, 200, await manualEnter(sy, (u.searchParams.get('side') || '').toLowerCase(), u.searchParams.get('qty'), u.searchParams.get('add') || '', { limit: u.searchParams.get('limit'), inst: u.searchParams.get('inst') || '', quote: u.searchParams.get('quote') === '1' })); }
    if (req.method === 'POST' && u.pathname === '/api/manlimit') { const sy = (u.searchParams.get('sym') || '').toUpperCase(); if (!/^[A-Z.]{1,6}$/.test(sy)) return send(res, 400, { ok: false, error: 'bad symbol' }); return send(res, 200, manLimitSell(sy, u.searchParams.get('t0') || '', u.searchParams.get('n'), u.searchParams.get('px'))); } // James's key only, like /api/hold
    if (req.method === 'POST' && u.pathname === '/api/mancancel') return send(res, 200, manCancel(u.searchParams.get('id') || '', (u.searchParams.get('sym') || '').toUpperCase(), u.searchParams.get('t0') || ''));
    return send(res, 404, 'Not found', 'text/plain');
  } catch (e) { return send(res, 500, { error: String(e && e.message || e) }); }
});

/* SON ACCESS (2026-11-27): SON_KEY is a Render env var James sets himself; this code only compares it, never logs, stores or returns it. The son's key is accepted ONLY by sonRoute (page /son and /api/son/*); every other route needs ADMIN_KEY. If SON_KEY equals ADMIN_KEY it is ignored, so a copied key can never open the rest of the server. */
const SON_KEY = process.env.SON_KEY || '';
const sonAuthed = (u, req) => !!SON_KEY && SON_KEY !== ADMIN_KEY && (u.searchParams.get('key') === SON_KEY || req.headers['x-key'] === SON_KEY);
/* GF ACCESS (2026-11-28): same rules as SON_KEY. GF_KEY is ignored when it equals ADMIN_KEY or SON_KEY, so a reused value can never open James's pages or the son's book. */
const GF_KEY = process.env.GF_KEY || '';
const gfAuthed = (u, req) => !!GF_KEY && GF_KEY !== ADMIN_KEY && GF_KEY !== (process.env.SON_KEY || '') && (u.searchParams.get('key') === GF_KEY || req.headers['x-key'] === GF_KEY);
function guardQ(u) { const q = {}; ['loss', 'gain', 'trail', 'mode'].forEach(k => { const v = u.searchParams.get(k); if (v !== null) q[k] = v; }); return q; }
function guardApply(u, cur) { const q = guardQ(u), c = cleanGuard(q), bad = Object.keys(q).filter(k => c[k] === undefined); return bad.length ? { error: 'out of range or invalid: ' + bad.join(', ') + ' (loss 5-90, gain 10-1000, trail 5-60, mode trail or close)' } : { g: Object.assign({}, cur, c) }; }
const openOut = o => ({ lim: o.lim || null, sym: o.sym, type: o.type, strike: o.strike, exp: o.exp, qty: o.qty, entryAsk: o.entryAsk, t0: o.t0, peak: o.peak || null, trail: !!o.trailAt, flat: o.flatMin, live: o.live || null, buys: o.lots ? o.lots.length : 1, hold: o.hold === true, from: o.heldFrom || null });
const closedOut = t => ({ sym: t.sym, type: t.type, strike: t.strike, qty: t.qty, entryT: t.entryT, exitT: t.exitT, entryAsk: t.entryAsk, exitBid: t.exitBid, pnl: t.pnl, reason: t.reason });
function autoOut(r) { // James's page only: the auto book, its switch and why it last skipped something
  const k = (r && r.autok) || { open: [], trades: [], pnl: 0 };
  return { on: !!(r && r.autoOn === true), master: AUTO_ON, pnl: k.pnl || 0, entries: k.open.length + k.trades.length, losses: k.trades.filter(t => t.pnl < 0).length, open: k.open.map(o => Object.assign(openOut(o), { qty: 1, auto: true, stopU: o.tr && o.tr.stop, targetU: o.tr && o.tr.target, entryU: o.entryU, u: o.u || null, agree: o.agree })), closed: k.trades.map(closedOut), notes: (k.notes || []).slice(-4), err: P.autoErr || '' };
}
function cskOut(r) { // James's page only (display): the CSK book's own scoreboard. Same numbers as the journal row; nothing here decides anything.
  const k = (r && r.csk) || { open: [], trades: [], pnl: 0 }, op = k.open || [], tr = k.trades || [];
  return { on: !(r && r.cskOff), master: CSK_ON, pnl: k.pnl || 0, entries: op.length + tr.length, open: op.map(p => ({ sym: p.sym, pl: p.live && Number.isFinite(p.live.closeNat) && Number.isFinite(p.creditNat) ? Math.round((p.creditNat - p.live.closeNat) * 10000) / 100 : null })), closed: tr.map(t => ({ sym: t.sym, pnl: +t.pnl || 0 })) };
}
/* DECK SCOREBOARD for the iron condor and the SPY scalper (James 2026-12-03: "so tomorrow i want to see both iron condor and spy scalper running. i need a place to see these two on the scoreboard also."). DISPLAY ONLY, James's page only: read-only copies of numbers the books already hold; nothing here decides, sizes, sells or changes anything. */
function cdrOut(r) {
  const k = (r && r.cdrk) || { open: [], trades: [], pnl: 0 }, e = nowET(), halted = !!k.haltedToday;
  const state = !CDR_ON ? 'off' : halted ? 'halted today' : e.min < CDR.entryFrom ? 'waiting for its window' : e.min <= CDR.entryTo ? 'in entry window' : 'window over';
  return { on: CDR_ON, state, window: [CDR.entryFrom, CDR.entryTo], pnl: k.pnl || 0, entries: (k.open || []).length + (k.trades || []).length, open: (k.open || []).map(p => ({ sym: p.sym, pl: p.live && Number.isFinite(p.live.closeDebit) && Number.isFinite(p.credit) ? Math.round((p.credit - p.live.closeDebit) * 10000) / 100 : null })), closed: (k.trades || []).map(t => ({ sym: t.sym, pnl: +t.pnl || 0 })) };
}
function sscOut(sp) { // pnl is USD per contract after the $0.65 per side fee, as the book records it; the open estimate is before fees
  const SP = sp === undefined ? (typeof SSCP === 'undefined' ? null : SSCP) : sp; // no argument: the first scalper (ssc); the variants ssc2, ssc3, ssc3q pass their own
  if (!SP) return { on: false, state: 'off', pnl: 0, entries: 0, signals: 0, open: [], closed: [] };
  const rec = SP.rec(), e = nowET(), E = rec && rec.day === e.day && rec.eng ? rec.eng : null, last = rec && rec.curPath && rec.curPath[rec.curPath.length - 1];
  const state = !E ? (e.min < 585 ? 'waiting for 09:45 ET' : 'no data yet today') : rec.halt ? 'halted: ' + rec.halt : rec.final ? 'window over' : E.pos ? 'in a trade' : E.pending ? 'signal pending' : (e.min < 585 ? 'waiting for 09:45 ET' : 'scanning');
  return { on: true, state, pnl: E ? Math.round((E.pnl || 0) * 100) / 100 : 0, entries: E ? (E.fills || 0) : 0, signals: E ? (E.signals || 0) : 0, open: E && E.pos ? [{ sym: E.pos.sym, entryC: E.pos.price, pl: last && Number.isFinite(last[1]) ? Math.round(last[1] * 100 - 1 - E.pos.price) : null }] : [], closed: E ? (E.trades || []).map(t => ({ sym: t.contract, pnl: +t.net || 0 })) : [] };
}
async function sscHist() { // closed P&L per trading day that the scalper traded; average is over the days it took a trade (same basis as the other books)
  const h = HIST.ssc; if (h && Date.now() - h.at < 60000) return h.v;
  const scan = await kscan('ssc:', 200), days = [];
  scan.forEach(x => { const t = x.value && x.value.eng && x.value.eng.trades || []; if (t.length) days.push({ day: x.value.day || String(x.key).slice(4), n: t.length, w: t.filter(z => +z.net > 0).length, pnl: Math.round(t.reduce((a, z) => a + (+z.net || 0), 0) * 100) / 100 }); });
  days.sort((a, b) => a.day < b.day ? -1 : 1); const tot = days.reduce((a, d) => a + d.pnl, 0), v = { days, nDays: days.length, total: Math.round(tot * 100) / 100, avgPerDay: days.length ? Math.round(tot / days.length * 100) / 100 : null, note: 'paper, simulated fills at observed indicative quotes, after fees; average is over the days the scalper took a trade' };
  HIST.ssc = { at: Date.now(), v }; return v;
}
/* WHEEL SCOREBOARD (James 2026-12-04: "we need a scoreboard for this one also"). DISPLAY ONLY, James's page only: reads kv `wheelk`, a status snapshot written by hand from the Moomoo PAPER drill (OpenD runs on James's PC, so the server cannot read Moomoo itself). Nothing here places, sizes or changes an order. */
let WHEELK = null;
setTimeout(function wheelRefresh() { kget('wheelk').then(v => { WHEELK = v || null; }).catch(() => {}); setTimeout(wheelRefresh, 60000); }, 25000);
function wheelOut() {
  const w = WHEELK; if (!w || typeof w !== 'object') return { on: false, state: 'no snapshot yet', open: [], closed: [] };
  const num = x => Number.isFinite(+x) ? Math.round(+x * 100) / 100 : null, open = (w.open || []).slice(0, 12).map(o => ({ desc: String(o.desc || '').slice(0, 60), entry: num(o.entry), mark: num(o.mark), pl: num(o.pl), exp: String(o.exp || '').slice(0, 10) })), closed = (w.closed || []).slice(-30).map(c => ({ desc: String(c.desc || '').slice(0, 60), pnl: num(c.pnl), day: String(c.day || '').slice(0, 10) }));
  return { on: true, state: String(w.state || '').slice(0, 60), updated: String(w.updated || '').slice(0, 32), acct: num(w.acct), start: num(w.start), open, closed, cycles: num(w.cycles), premium: num(w.premium), fees: num(w.fees), shares: num(w.shares), note: String(w.note || '').slice(0, 160) };
}
/* ORB15 SCOREBOARD CARD (James 2026-12-05: "since we're re trying the orb15 strategy in full can you make me a scoreboard card for that one so it can be tracked by me in real time?"). DISPLAY ONLY, James's page only:
   it reads today's orbk record and changes nothing; it never enters, sizes, exits or alters a trade. P&L is as the book journals it: (bid - entry ask) x 100 x contracts, before fees. */
function orbOut(r) {
  const k = (r && r.orbk) || { open: [], trades: [], pnl: 0, done: {} }, e = nowET(), op = k.open || [], tr = k.trades || [], leg = p => p.sym + ' ' + p.strike + (p.type === 'call' ? 'C' : 'P'), sigs = ((r && r.signals) || []).filter(x => x.trig === 'orb5');
  const syms = CFG.syms.map(s => {
    const o = op.find(p => p.sym === s), c = tr.filter(z => z.sym === s), last = sigs.filter(x => x.sym === s).slice(-1)[0];
    const st = o ? 'in a trade' : c.length ? 'closed' : (k.done && k.done[s]) ? 'skipped' : e.min < 585 ? 'waiting for 9:45' : e.min > 915 ? 'window over' : 'watching';
    return { sym: s, state: st, why: st === 'skipped' && last ? String(last.why || '').slice(0, 140) : '' };
  });
  const state = !ORB_ON ? 'off' : (r && r.shut) ? 'stopped for today (' + r.shut + ')' : op.length ? 'in a trade' : !marketOpen(Date.now()) ? (e.min < 570 ? 'waits for the open' : 'market closed') : e.min < 585 ? 'range forming, first signal at 9:45' : e.min > 915 ? 'window over' : 'watching for a breakout';
  return { on: ORB_ON, mode: ORB_MODE, qty: ORB_QTY, r: ORB_R, be: ORB_BE, state, pnl: k.pnl || 0, syms,
    open: op.map(p => { const q = p.qty || 1, b = p.live && Number.isFinite(p.live.bid) ? p.live.bid : null; return { sym: p.sym, desc: leg(p) + ' x' + q, qty: q, dir: p.dir, entry: p.entryAsk, bid: b, pl: b === null ? null : Math.round((b - p.entryAsk) * 10000 * q) / 100, stopU: p.stopU, tgtU: p.tgtU, entryU: p.entryU, be: !!p.beT, t0: p.t0, liveT: (p.live && p.live.t) || null }; }),
    closed: tr.map(t => ({ sym: t.sym, desc: t.sym + ' ' + t.strike + (t.type === 'call' ? 'C' : 'P'), pnl: +t.pnl || 0, reason: t.reason || '', exitT: t.exitT || null })) };
}
/* ORB15-2 scoreboard payload (James 2026-12-10: "make sure and add scoreboard cards for any new book"). DISPLAY ONLY: reads r.orb2k, never writes. Totals as for ORB15 (bid - entry ask, times contracts, before fees) plus one line per entry model: trades taken, closed P&L, skipped and the last skip reason. */
function orb2Out(r) {
  const k = (r && r.orb2k) || { open: [], trades: [], pnl: 0, done: {} }, e = nowET(), op = k.open || [], tr = k.trades || [], leg = p => p.sym + ' ' + p.strike + (p.type === 'call' ? 'C' : 'P'), sigs = ((r && r.signals) || []).filter(x => x.trig === 'orb2');
  const names = ['momentum'].concat(Object.keys(Orb15B.models)), done = Object.keys(k.done || {});
  const models = names.map(m => { const taken = op.filter(p => p.model === m).length + tr.filter(z => z.model === m).length, fired = done.filter(d => d.endsWith(':' + m)).length, last = sigs.filter(x => x.action === 'skipped' && String(x.why || '').indexOf('orb15-2 ' + m + ':') === 0).slice(-1)[0];
    return { model: m, taken, skipped: Math.max(0, fired - taken), pnl: Math.round(tr.filter(z => z.model === m).reduce((a, z) => a + (+z.pnl || 0), 0) * 100) / 100, why: last ? String(last.why).slice(0, 120) : '' }; });
  const state = !ORB2_ON ? 'off' : (r && r.shut) ? 'stopped for today (' + r.shut + ')' : op.length ? 'in a trade' : !marketOpen(Date.now()) ? (e.min < 570 ? 'waits for the open' : 'market closed') : e.min < 585 ? 'range forming, first signals from 9:45' : e.min > 915 ? 'window over' : 'watching for slide setups';
  return { on: ORB2_ON, qty: 1, state, pnl: k.pnl || 0, models,
    open: op.map(p => { const b = p.live && Number.isFinite(p.live.bid) ? p.live.bid : null; return { sym: p.sym, model: p.model, desc: leg(p) + ' x1', entry: p.entryAsk, bid: b, pl: b === null ? null : Math.round((b - p.entryAsk) * 10000) / 100, stopU: p.stopU, tgtU: p.tgtU, be: !!p.beT, t0: p.t0 }; }),
    closed: tr.map(t => ({ sym: t.sym, model: t.model, desc: t.sym + ' ' + t.strike + (t.type === 'call' ? 'C' : 'P'), pnl: +t.pnl || 0, reason: t.reason || '', exitT: t.exitT || null })) };
}
/* Gamma Fade scoreboard payload (James 2026-12-10: "make sure and add scoreboard cards for any new book"). DISPLAY ONLY: reads r.gfdk and kv gfdstate (cached in P.gfdSt), never writes. P&L as for the other books: (bid - entry ask) x 100 per contract. */
/* Crypto (CRY) scoreboard payload. DISPLAY ONLY: reads the book's state, never writes. P&L is net of both fees and slip, as if closed now at the bid. */
function cryOpenPl(p) { const b = p.live && Number.isFinite(p.live.bid) ? p.live.bid : null; if (b === null) return null; const px = b * (1 - Cry.K.SLIP); return Math.round((p.qty * (px - p.entry) - p.qty * (p.entry + px) * Cry.K.FEE) * 100) / 100; }
function cryOut() {
  const s = CRY.state(), now = Date.now(), op = (s && s.open) || [], tr = (s && s.trades) || [], d0 = Cry.day(now), sum = a => a.reduce((x, t) => x + (+t.pnl || 0), 0);
  const g = s ? Cry.gate(s, now) : null, state = !CRY_ON ? 'off' : !s ? 'starting' : s.halted ? 'EMERGENCY STOP (' + s.halted + ')' : op.length ? 'in a trade' : g && !/already open/.test(g) ? g : 'watching for a 4-hour breakout';
  const watch = Cry.SYMS.map(y => s && s.st && s.st[y] ? y + ': ' + String(s.st[y].why).slice(0, 70) : null).filter(Boolean).join('  \u00b7  ');
  return { on: CRY_ON, halted: !!(s && s.halted), real: CRY_REAL, state, equity: s ? s.equity : Cry.K.START, openPl: Math.round(op.reduce((a, p) => a + (cryOpenPl(p) || 0), 0) * 100) / 100, pnl: Math.round(sum(tr) * 100) / 100, today: Math.round(sum(tr.filter(t => Cry.day(t.exitT) === d0)) * 100) / 100, watch, taken: op.length + tr.length, rejected: s ? s.rejected.length : 0, err: cryErr,
    open: op.map(p => ({ sym: p.sym, desc: p.sym + ' ' + p.qty, entry: p.entry, bid: p.live ? p.live.bid : null, pl: cryOpenPl(p), stop: p.stop, t0: p.t0 })),
    closed: tr.slice(-30).map(t => ({ sym: t.sym, desc: t.sym + ' ' + t.qty, pnl: +t.pnl || 0, reason: t.reason || '', exitT: t.exitT || null })) };
}
function cryBook() { // the Books-page card numbers, same shape as bookOut's one()
  const s = CRY.state(), op = (s && s.open) || [], tr = (s && s.trades) || [], pl = op.map(cryOpenPl);
  return { pnl: Math.round(tr.reduce((a, t) => a + (+t.pnl || 0), 0) * 100) / 100, openPl: Math.round(pl.reduce((a, x) => a + (x || 0), 0) * 100) / 100, unp: pl.filter(x => x === null).length, n: tr.length, wins: tr.filter(t => t.pnl > 0).length, open: op.length, note: ((s && s.notes || []).slice(-1)[0] || {}).text || '' };
}
/* Crypto dip (CRD) scoreboard payload. DISPLAY ONLY. Every $ is NET of fees unless it is named gross; fees are shown separately so nothing is hidden (James 2026-12-12: "show me the $ after fees so there is no deception"). */
function crdOpenPl(p) { const b = p.live && Number.isFinite(p.live.bid) ? p.live.bid : null; if (b === null) return null; const px = b * (1 - Crd.K.SLIP); return Math.round((p.qty * (px - p.entry) - p.qty * (p.entry + px) * Crd.K.FEE) * 100) / 100; }
function crdOut() {
  const s = CRD.state(), now = Date.now(), op = (s && s.open) || [], tr = (s && s.trades) || [], d0 = Crd.day(now), sum = (a, k) => a.reduce((x, t) => x + (+t[k] || 0), 0), r2 = v => Math.round(v * 100) / 100, td = tr.filter(t => Crd.day(t.exitT) === d0);
  const g = s ? Crd.gate(s, now) : null, state = !CRD_ON ? 'off' : !s ? 'starting' : s.halted ? 'EMERGENCY STOP (' + s.halted + ')' : op.length ? 'in a trade' : g && !/already open/.test(g) ? g : 'watching for a 1% hourly dip';
  const watch = Crd.SYMS.map(y => s && s.st && s.st[y] ? y + ': ' + String(s.st[y].why).slice(0, 60) : null).filter(Boolean).join('  \u00b7  ');
  return { on: CRD_ON, halted: !!(s && s.halted), real: CRY_REAL, state, equity: s ? s.equity : Crd.K.START, openPl: r2(op.reduce((a, p) => a + (crdOpenPl(p) || 0), 0)), pnl: r2(sum(tr, 'pnl')), fees: r2(sum(tr, 'fees')), gross: r2(sum(tr, 'gross')), today: r2(sum(td, 'pnl')), todayFees: r2(sum(td, 'fees')), todayN: td.length, watch, taken: op.length + tr.length, rejected: s ? s.rejected.length : 0, err: crdErr,
    open: op.map(p => ({ sym: p.sym, desc: p.sym + ' ' + p.qty, entry: p.entry, bid: p.live ? p.live.bid : null, pl: crdOpenPl(p), stop: p.stop, t0: p.t0 })),
    closed: tr.slice(-30).map(t => ({ sym: t.sym, desc: t.sym + ' ' + t.qty, pnl: +t.pnl || 0, fees: +t.fees || 0, gross: +t.gross || 0, reason: t.reason || '', exitT: t.exitT || null })) };
}
function crdBook() { // the Books-page card numbers, same shape as bookOut's one(); pnl is net of fees
  const s = CRD.state(), op = (s && s.open) || [], tr = (s && s.trades) || [], pl = op.map(crdOpenPl);
  return { pnl: Math.round(tr.reduce((a, t) => a + (+t.pnl || 0), 0) * 100) / 100, openPl: Math.round(pl.reduce((a, x) => a + (x || 0), 0) * 100) / 100, unp: pl.filter(x => x === null).length, n: tr.length, wins: tr.filter(t => t.pnl > 0).length, open: op.length, note: ((s && s.notes || []).slice(-1)[0] || {}).text || '' };
}
/* Exhaustion (EXH) scoreboard payload. DISPLAY ONLY: reads r.exhk, never writes. P&L is (bid - entry ask) x 100 per contract. */
function exhOut(r) {
  const k = (r && r.exhk) || { open: [], trades: [], pnl: 0, st: {} }, e = nowET(), op = k.open || [], tr = k.trades || [], leg = p => p.sym + ' ' + p.strike + (p.type === 'call' ? 'C' : 'P'), st = k.st || {};
  const watch = Exh.SYMS.map(s => st[s] && st[s].stage ? s + ' ' + st[s].stage + (st[s].why ? ' (' + String(st[s].why).slice(0, 60) + ')' : '') : null).filter(Boolean).join('  ·  ');
  const state = !EXH_ON ? 'off' : (r && r.shut) ? 'stopped for today (' + r.shut + ')' : op.length ? 'in a trade' : !marketOpen(Date.now()) ? (e.min < 570 ? 'waits for the open' : 'market closed') : e.min < Exh.K.FIRST_END ? 'first setups from 10:15' : e.min >= Exh.K.LAST_ENTRY ? 'window over' : 'watching for an exhaustion candle';
  return { on: EXH_ON, qty: 1, state, pnl: k.pnl || 0, watch, taken: op.length + tr.length,
    open: op.map(p => { const b = p.live && Number.isFinite(p.live.bid) ? p.live.bid : null; return { sym: p.sym, desc: leg(p) + ' x1', entry: p.entryAsk, bid: b, pl: b === null ? null : Math.round((b - p.entryAsk) * 10000) / 100, t0: p.t0 }; }),
    closed: tr.map(t => ({ sym: t.sym, desc: leg(t), pnl: +t.pnl || 0, reason: t.reason || '', exitT: t.exitT || null })) };
}
function gfdOut(r) {
  const k = (r && r.gfdk) || { open: [], trades: [], pnl: 0, done: {}, lv: {} }, e = nowET(), op = k.open || [], tr = k.trades || [], leg = p => p.sym + ' ' + p.strike + (p.type === 'call' ? 'C' : 'P'), sigs = ((r && r.signals) || []).filter(x => x.trig === 'gfd'), last = sigs.slice(-1)[0], st = P.gfdSt;
  const levels = GFD.SYMS.map(s => k.lv && k.lv[s] ? s + ' put wall ' + (k.lv[s].putWall || '--') + ', call wall ' + (k.lv[s].callWall || '--') + ' (' + k.lv[s].src + ')' : null).filter(Boolean).join('  ·  ');
  const state = !GFD_ON ? 'off' : (st && st.paused) ? 'paused (' + st.paused + ')' : (r && r.shut) ? 'stopped for today (' + r.shut + ')' : op.length ? 'in a trade' : !marketOpen(Date.now()) ? (e.min < 570 ? 'waits for the open' : 'market closed') : e.min < GFD.FIRST ? 'first signals from 9:45' : e.min > GFD.LAST ? 'window over' : !levels ? 'waiting for today\'s walls' : 'watching the walls';
  return { on: GFD_ON, qty: 1, state, pnl: k.pnl || 0, levels, taken: op.length + tr.length, total: st ? { n: st.n, pnl: st.pnl } : null, last: last ? (last.action + ': ' + String(last.why || '')).slice(0, 150) : '',
    open: op.map(p => { const b = p.live && Number.isFinite(p.live.bid) ? p.live.bid : null; return { sym: p.sym, level: p.level, desc: leg(p) + ' x1', entry: p.entryAsk, bid: b, pl: b === null ? null : Math.round((b - p.entryAsk) * 10000) / 100, wall: p.wall, t0: p.t0 }; }),
    closed: tr.map(t => ({ sym: t.sym, level: t.level, desc: t.sym + ' ' + t.strike + (t.type === 'call' ? 'C' : 'P'), pnl: +t.pnl || 0, reason: t.reason || '', exitT: t.exitT || null })) };
}
/* AUTO v2 scoreboard payload (James 2026-12-10: "i noticed we don't have a scoreboard card for auto v2. build and push"). DISPLAY ONLY: reads r.auto2k, never writes. Same numbers as the journal row: P&L is (bid - entry ask) x 100 per contract. */
function auto2Out(r) {
  const k = (r && r.auto2k) || { open: [], trades: [], pnl: 0 }, e = nowET(), op = k.open || [], tr = k.trades || [], leg = p => p.sym + ' ' + p.strike + (p.type === 'call' ? 'C' : 'P');
  const state = !BOOK_ON ? 'off on the server' : !(r && r.autoOn === true) ? 'off today (follows the Auto switch)' : (r && r.shut) ? 'stopped for today (' + r.shut + ')' : op.length ? 'in a trade' : !marketOpen(Date.now()) ? 'market closed' : 'watching the book';
  return { on: BOOK_ON, state, pnl: k.pnl || 0, note: String(((k.notes || []).slice(-1)[0] || {}).text || '').slice(0, 140),
    open: op.map(p => { const b = p.live && Number.isFinite(p.live.bid) ? p.live.bid : null; return { sym: p.sym, desc: leg(p) + ' x' + (p.qty || 1), qty: p.qty || 1, entry: p.entryAsk, bid: b, pl: b === null ? null : Math.round((b - p.entryAsk) * 10000) / 100 * (p.qty || 1), t0: p.t0 }; }),
    closed: tr.map(t => ({ sym: t.sym, desc: leg(t), pnl: +t.pnl || 0, reason: t.reason || '', exitT: t.exitT || null })) };
}
const OTHER_BOOKS = [['auto1a', 'AUTO v1a', 'auto1ak'], ['auto2', 'AUTO v2', 'auto2k'], ['auto3', 'AUTO v3', 'auto3k'], ['gsw', 'Gamma switch', 'gswk'], ['am9', '9AM', 'am9k'], ['exh', 'Exhaustion', 'exhk'], ['orb', 'ORB15', 'orbk'], ['orbn', 'ORBN', 'orbnk'], ['orb2', 'ORB15-2', 'orb2k'], ['gfd', 'Gamma Fade', 'gfdk'], ['x9', 'X9', 'x9k'], ['fp', 'FP', 'fpk']]; // the option books besides manual, AUTO v1, CSK and CDR: deckOthers (open) and deckClosedOthers (closed today)
function deckOthers(r) { // every open position of the OTHER books, so the deck can show and close them (read and close only)
  const o = []; if (!r) return o; const leg = p => p.sym + ' ' + p.strike + (p.type === 'call' ? 'C' : 'P');
  if (r.pos) o.push({ book: 'main', label: 'Sweep', sym: r.pos.sym, desc: leg(r.pos) + ' x' + (r.pos.qty || 1), qty: r.pos.qty || 1, t0: r.pos.t0, entry: r.pos.entryAsk, bid: r.pos.live && r.pos.live.bid });
  OTHER_BOOKS.forEach(([bk, lb, key]) => ((r[key] && r[key].open) || []).forEach(p => o.push({ book: bk, label: lb, sym: p.sym, desc: leg(p) + ((p.qty || 1) > 1 ? ' x' + p.qty : ''), qty: p.qty || 1, t0: p.t0, entry: p.entryAsk, bid: p.live && p.live.bid }))); // qty added 2026-12-05 (display only): ORB is 5 contracts since 2026-12-04, so the P&L shown must be times qty
  ((r.csk && r.csk.open) || []).forEach(p => o.push({ book: 'csk', label: 'CSK', sym: p.sym, desc: p.sym + ' call spread ' + p.ks + '/' + p.kl, t0: p.t0, pl: p.live && Number.isFinite(p.live.closeNat) && Number.isFinite(p.creditNat) ? Math.round((p.creditNat - p.live.closeNat) * 10000) / 100 : null, plAt: (p.live && p.live.t) || null })); // pl: same sum cskClose journals if bought back now at the natural price
  ((r.cdrk && r.cdrk.open) || []).forEach(p => o.push({ book: 'cdr', label: 'CDR', sym: p.sym, desc: p.sym + ' condor', t0: p.t0 }));
  ((CRD.state() || {}).open || []).forEach(p => o.push({ book: 'crd', label: 'Crypto dip', sym: p.sym, desc: p.sym + ' ' + p.qty + (p.real ? '' : ' (simulated)') + (p.exiting ? ' (selling)' : ''), qty: 1, t0: p.t0, pl: crdOpenPl(p), plAt: (p.live && p.live.t) || null })); // 24/7 book; P&L net of fees as if sold now at the bid
  ((CRY.state() || {}).open || []).forEach(p => o.push({ book: 'cry', label: 'Crypto 4h', sym: p.sym, desc: p.sym + ' ' + p.qty + (p.real ? '' : ' (simulated)') + (p.exiting ? ' (selling)' : ''), qty: 1, t0: p.t0, pl: cryOpenPl(p), plAt: (p.live && p.live.t) || null })); // 24/7 book; P&L net of fees as if sold now at the bid
  return o;
}
function deckClosedOthers(r) { // James 2026-12-10: ORB15-2 was missing from the deck's Closed today list, which only showed manual and AUTO v1. DISPLAY ONLY: every other option book's closed trades of the day, labelled
  const o = []; if (!r) return o;
  OTHER_BOOKS.forEach(([bk, lb, key]) => ((r[key] && r[key].trades) || []).forEach(t => o.push(Object.assign(closedOut(t), { book: bk, lb }))));
  return o;
}
/* ORDER FLOW chart on the open trade cards (James approved the mockup 2026-11-28). Display only, never part of tick(). Guest pages stay OFF unless FLOW_GUESTS=1: Alpaca's terms limit its data to personal use and ask for 30 days' written notice before it is made available to others through your own app. */
const FLOW_GUESTS = process.env.FLOW_GUESTS === '1', FLOW = OrderFlow.create((path, qs) => ap(path, qs));
async function flowOut(cfg, u) { // a symbol that THIS book has open, or (James only, for the preview before a trade, 2026-11-30) one on the fixed MAN.syms list; no key can make the server fetch anything else
  if (cfg.guest && !FLOW_GUESTS) return { ok: true, state: 'off' };
  const sym = (u.searchParams.get('sym') || '').toUpperCase(), open = ((P.rec && P.rec[cfg.key] && P.rec[cfg.key].open) || []).concat((!cfg.guest && P.rec && P.rec.autok && P.rec.autok.open) || []); // James's page also has the auto book's cards
  const listed = !cfg.guest && MAN.syms.includes(sym); // guests never get the preview (Alpaca data terms)
  if (!listed && !open.some(o => o.sym === sym)) return { ok: false, state: 'none', error: 'no open trade in that symbol' };
  if (!USE_ALPACA) return { ok: true, state: 'unavailable' };
  if (!marketOpen(Date.now())) return { ok: true, state: 'closed' };
  const v = await FLOW.view(sym, !cfg.guest); delete v.err; return Object.assign({ ok: true, sym }, v);
}
/* LATEST STOCK PRICE for James's trade cards (James 2026-12-01). The levels price is the last 1-minute bar close, refreshed once a minute, so it could trail the option quote by 1-2 minutes. DISPLAY ONLY: P.lpx is read by deckOut and nothing else. One request for all symbols, at most every 4 s, only while James's page is polling and the market is open. Not sent to guest pages (Alpaca data terms). */
function lpxPoll() {
  const now = Date.now(); if (!USE_ALPACA || P.lpxBusy || !marketOpen(now) || now - (P.lpxAsk || 0) < 4000) return;
  P.lpxBusy = true; P.lpxAsk = now;
  ap('/v2/stocks/trades/latest', { symbols: MAN.syms.join(','), feed: 'iex' }).then(d => { const o = {}; Object.keys((d && d.trades) || {}).forEach(s => { const x = d.trades[s], at = Date.parse(x.t); if (+x.p > 0 && at > 0) o[s] = { p: +x.p, t: at }; }); P.lpx = o; }).catch(() => {}).then(() => { P.lpxBusy = false; });
}
function deckOut(cfg) { // one light payload per page poll (today only); history is a separate, slower call
  const r = P.rec, k = (r && r[cfg.key]) || { open: [], trades: [], pnl: 0 };
  const out = { now: Date.now(), who: cfg.guest ? cfg.who : 'james', market: marketOpen(Date.now()), day: r ? r.day : null, shut: (r && r[cfg.shut]) || '', tickAt: P.lastTick || null, pnl: k.pnl || 0, g: guardCfg(cfg), bounds: { loss: [5, 90], gain: [10, 1000], trail: [5, 60] }, syms: MAN.syms, idx: MAN.idx, maxQty: MAN.maxQty, maxCombined: MAN.maxCombined, maxTotal: MAN.maxTotal, maxOpen: MAN.maxOpen, open: k.open.map(openOut), closed: k.trades.map(closedOut), sg: sigOut(), lv: P.lv || {}, lvx: lvxOut() };
  if (!cfg.guest) { lpxPoll(); out.lpx = P.lpx || {}; }
  if (!cfg.guest) out.ovol = OV.fresh(P.optVol, Date.now()); // James only, same data terms as lpx
  if (!cfg.guest) out.bpx = Object.fromEntries(Object.entries(P.bookPx || {}).filter(([, v]) => Date.now() - v.t < 15000)); // live-book mid, James only
  if (!cfg.guest) out.prePx = P.prePx || {}; // gamma strip before the open; James only, same data terms as lpx
  if (!cfg.guest) out.nextSess = P.nextSess || null; // the next trading day, for the "Hold overnight" label
  if (!cfg.guest) { out.cd = { on: !(r && r.cskOff), master: CSK_ON }; out.others = deckOthers(r); out.closedOthers = deckClosedOthers(r); out.books = bookOut(r); out.exps = nextExps(); out.auto = autoOut(r); out.csk = cskOut(r); out.orb = orbOut(r); out.orb2 = orb2Out(r); out.ocs = ocsOut(r); out.gpf = gpfOut(r); out.gfd = gfdOut(r); out.exh = exhOut(r); out.cry = cryOut(); out.crd = crdOut(); out.auto2 = auto2Out(r); out.cdr = cdrOut(r); out.ssc = sscOut(); out.sscv = { ssc2: sscOut(SSCP2), ssc3: sscOut(SSCP3), ssc3q: sscOut(SSCP3Q) }; out.wheel = wheelOut(); out.dayAll = r ? Math.round(['orbk', 'orbnk', 'orb2k', 'ocsk', 'gpfk', 'gfdk', 'csk', 'x9k', 'fpk', 'cdrk', 'mank', 'autok'].reduce((a, k) => a + ((r[k] && r[k].pnl) || 0), r.pnl || 0) * 100) / 100 : 0; } // dayAll: every book's realized P&L today, shown as one line so the manual-book tiles are not mistaken for the whole day
  if (!cfg.guest) out.ords = ((r && r.mank && r.mank.orders) || []).map(o => ({ id: o.id, sym: o.sym, type: o.pk.type, strike: o.pk.strike, qty: o.qty, limit: o.limit, t: o.t, st: o.st, fillPx: o.fillPx || null, why: o.why || '', bid: o.lb, ask: o.la })); // James's limit buys today, display only
  if (!cfg.guest) { out.al = manAlertsSafe(r && r.mank); } // display only: the manual-trade alerts for the top board
  return out;
}
const HIST = {}; // 60 s cache per book: the day-by-day totals for ONE book (James's mank, the son's sonk or gfk), never mixed
async function histOut(key) {
  const h = HIST[key]; if (h && Date.now() - h.at < 60000) return h.v;
  const scan = await kscan('rec:', 200), days = [];
  scan.forEach(x => { const k = x.value && x.value[key]; if (!k || !(k.trades || []).length) return; const t = k.trades.filter(z => z.exitT || z.exitBid != null); days.push({ day: (x.value && x.value.day) || String(x.key).slice(4), n: t.length, w: t.filter(z => +z.pnl > 0).length, pnl: Math.round(t.reduce((a, z) => a + (+z.pnl || 0), 0) * 100) / 100 }); });
  days.sort((a, b) => a.day < b.day ? -1 : 1); const tot = days.reduce((a, d) => a + d.pnl, 0), v = { days, nDays: days.length, total: Math.round(tot * 100) / 100, avgPerDay: days.length ? Math.round(tot / days.length * 100) / 100 : null, note: 'paper, simulated fills at the ask and bid; average is over the days this book traded' };
  HIST[key] = { at: Date.now(), v }; return v;
}
/* One router for both guest pages. cfg picks the book; page and zipped are that guest's own copy of deck.html. */
async function guestRoute(cfg, page, zipped, u, req, res) {
  const base = '/api/' + cfg.who + '/', post = req.method === 'POST', r = P.rec;
  if (u.pathname === '/' + cfg.who) { if (!page) return send(res, 404, 'Not found', 'text/plain'); const gz = /gzip/.test(req.headers['accept-encoding'] || ''); res.writeHead(200, Object.assign({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }, gz ? { 'content-encoding': 'gzip' } : {})); return res.end(gz ? zipped : page); }
  if (u.pathname === '/' + cfg.who + '/guide') { const g = GUIDES[cfg.who]; return g ? send(res, 200, g, 'text/html; charset=utf-8') : send(res, 404, 'Not found', 'text/plain'); }
  if (!u.pathname.startsWith(base)) return send(res, 404, 'Not found', 'text/plain');
  const p = u.pathname.slice(base.length);
  if (p === 'state') return send(res, 200, deckOut(cfg));
  if (p === 'history') return send(res, 200, await histOut(cfg.key));
  if (p === 'flow') return send(res, 200, await flowOut(cfg, u));
  if (!post) return send(res, 404, 'Not found', 'text/plain');
  if (p === 'enter') { const sy = (u.searchParams.get('sym') || '').toUpperCase(); if (!/^[A-Z.]{1,6}$/.test(sy)) return send(res, 400, { ok: false, error: 'bad symbol' }); return send(res, 200, await manualEnterB(cfg, sy, (u.searchParams.get('side') || '').toLowerCase(), u.searchParams.get('qty'), u.searchParams.get('add') || '')); }
  if (p === 'close') { const sy = (u.searchParams.get('sym') || '').toUpperCase(); if (!/^[A-Z.]{1,6}$/.test(sy)) return send(res, 400, { ok: false, error: 'bad symbol' }); return send(res, 200, await manualCloseBook(cfg.book, sy, u.searchParams.get('t0') || '', u.searchParams.get('n'))); }
  if (p === 'closeall') { const open = ((r && r[cfg.key] && r[cfg.key].open) || []).slice(), out = []; for (const o of open) out.push(await manualCloseBook(cfg.book, o.sym, o.t0)); return send(res, 200, { ok: true, results: out }); }
  if (p === 'guard') { const on = u.searchParams.get('on'); if (on !== null && on !== '1' && on !== '0') return send(res, 400, { ok: false, error: 'on must be 1 or 0' }); const ga = guardApply(u, P[cfg.g]); if (ga.error) return send(res, 400, { ok: false, error: ga.error }); if (on !== null) P[cfg.gon] = on === '1'; P[cfg.g] = ga.g; try { await kset(cfg.kv, Object.assign({ on: guardCfg(cfg).on, at: new Date().toISOString() }, P[cfg.g])); } catch (e) { slog(cfg.kv + '_save_error', { e: String((e && e.message) || e).slice(0, 80) }); } return send(res, 200, Object.assign({ ok: true }, guardCfg(cfg))); }
  if (p === 'stopday') { if (!r) return send(res, 200, { ok: false, error: 'no journal yet' }); const open = ((r[cfg.key] && r[cfg.key].open) || []).slice(); for (const o of open) await manualCloseBook(cfg.book, o.sym, o.t0); r[cfg.shut] = 'stopped by you'; await saveRec(); return send(res, 200, { ok: true }); }
  if (p === 'resume') { if (!r || r[cfg.shut] !== 'stopped by you') return send(res, 200, { ok: false, error: 'not stopped' }); r[cfg.shut] = ''; await saveRec(); return send(res, 200, { ok: true }); }
  return send(res, 404, 'Not found', 'text/plain');
}
function sonRoute(u, req, res) { return guestRoute(SONCFG, SON, SON_GZ, u, req, res); }
function gfRoute(u, req, res) { return guestRoute(GFCFG, GF, GF_GZ, u, req, res); }

const DASH = `<!doctype html><html><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Scalp City Server</title>
<style>:root{--bg:#080626;--ink:#e9e9ff;--dim:#8a90d0;--g:#34ff9a;--r:#ff3d6e;--c:#38f4d8}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.4 ui-monospace,Menlo,monospace;padding:16px}
h1{font-size:18px;letter-spacing:.1em;color:var(--c);margin:0 0 4px}.bar{padding:8px 10px;border:1px dashed var(--c);color:var(--c);font-weight:700;letter-spacing:.06em;margin:8px 0}.bar.off{border-color:var(--dim);color:var(--dim)}.bar.warn{border-color:#ffb000;color:#ffb000}
.card{border:1px solid #3a3f88;padding:10px;margin:10px 0;background:rgba(10,8,52,.8)}.big{font-size:28px;font-weight:700;margin:4px 0}.up{color:var(--g)}.dn{color:var(--r)}.dim{color:var(--dim);font-size:12px}
button{font:700 14px ui-monospace,monospace;padding:12px;border:1px solid var(--c);background:transparent;color:var(--c);width:100%;margin:6px 0}button.stop{border-color:var(--r);color:var(--r)}table{width:100%;border-collapse:collapse;font-size:12px}td,th{text-align:left;padding:3px 4px;border-bottom:1px solid #22265f}</style></head><body>
<h1>SCALP CITY SERVER</h1><div id=bar class="bar off">LOADING</div><div id=msg class=dim></div>
<div id=pos></div><div class=card><div class=dim>TODAY (PAPER)</div><div id=pnl class=big>--</div><div id=shadow class=dim></div></div>
<button id=ctl></button><div id=login></div>
<div class=card><div class=dim>TRADES TODAY</div><table id=tr></table></div><div class=card><div class=dim>RECENT SIGNALS</div><div id=sg class=dim></div></div>
<script>
var KEY=new URLSearchParams(location.search).get('key')||'';function api(p,m){return fetch(p+(p.indexOf('?')<0?'?':'&')+'key='+encodeURIComponent(KEY),{method:m||'GET'}).then(function(r){return r.json()})}
var armed=0,s=null;function $(i){return document.getElementById(i)}function money(n){return(n<0?'-':'+')+'$'+Math.abs(n).toFixed(2)}
function t(ms){return new Date(ms).toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit',timeZone:'America/New_York'})}
function draw(){if(!s)return;var b=$('bar');b.textContent=s.running?'PAPER · PRETEND MONEY · RUNNING ON SERVER':'PAPER · STOPPED';b.className='bar'+(s.running?'':' off');
if(!s.robinhood.connected){b.className='bar warn';b.textContent=s.robinhood.needsLogin?'ROBINHOOD LOGIN NEEDED':'ROBINHOOD NOT CONNECTED'}
if(s.store!=='database'){b.className='bar warn';b.textContent='WARNING: NO DATABASE. LOGIN/JOURNAL LOST ON RESTART'}
$('msg').textContent=s.msg+(s.saveErr?' · '+s.saveErr:'');
var lg=$('login');lg.innerHTML='';if(!s.robinhood.connected){var a=document.createElement('button');a.textContent='CONNECT ROBINHOOD (one-time login)';a.onclick=function(){location.href='/auth?key='+encodeURIComponent(KEY)};lg.appendChild(a)}
$('pnl').textContent=s.pnl==null?'--':money(s.pnl);$('pnl').className='big '+(s.pnl>0?'up':s.pnl<0?'dn':'');
$('shadow').textContent=s.shadow?('tight-exit test (B): '+money(s.shadow.pnl)+' on '+s.shadow.closed+' closed'+(s.shadow.open?', '+s.shadow.open+' open':'')):'';
var p=s.pos,ph=$('pos');ph.innerHTML='';if(p){var has=p.bid!=null,pn=has?(p.half?p.half.pnl:0)+(p.bid-p.entryAsk)*100*((p.qty||1)-(p.half?1:0)):0,pc=has?(p.bid/p.entryAsk-1)*100:0,d=document.createElement('div');d.className='card';
d.innerHTML='<div class=dim>OPEN PAPER POSITION · '+(p.qty||1)+' contract'+((p.qty||1)>1?'s':'')+(p.half?' (1 sold, 1 riding)':'')+'</div><div><b>'+p.sym+' '+p.strike+(p.type==='call'?' CALL':' PUT')+'</b> exp '+p.exp+'</div><div class="big '+(pn>=0?'up':'dn')+'">'+(has?money(pn)+' ('+(pc>=0?'+':'')+pc.toFixed(1)+'%)':'waiting for price…')+'</div><div class=dim>bought $'+p.entryAsk.toFixed(2)+' at '+t(p.t0)+' ET'+(has?' · sell price $'+p.bid.toFixed(2)+' · best $'+p.peak.toFixed(2):'')+' · auto-exits: stop $'+p.stopPx.toFixed(2)+' / target $'+p.targetPx.toFixed(2)+'</div>';
var c=document.createElement('button');c.textContent=Date.now()-armed<5000?'TAP AGAIN TO CLOSE (PAPER)':'CLOSE THIS TRADE NOW';c.onclick=function(){if(Date.now()-armed<5000){armed=0;api('/api/close','POST').then(load)}else{armed=Date.now();draw();setTimeout(draw,5200)}};d.appendChild(c);ph.appendChild(d)}
var c=$('ctl');c.textContent=s.running?'STOP':'START PAPER TRADING';c.className=s.running?'stop':'';c.onclick=function(){api('/api/control?run='+(s.running?0:1),'POST').then(function(x){s=x;draw()})};
var tb=$('tr');tb.innerHTML='<tr><th>Time</th><th>Contract</th><th>Paid</th><th>Sold</th><th>P&L</th><th>Why</th></tr>';s.trades.slice().reverse().forEach(function(x){var r=tb.insertRow();[t(Date.parse(x.entryT))+'-'+t(Date.parse(x.exitT)),x.sym+' '+x.strike+(x.type==='call'?'C':'P'),'$'+(+x.entryAsk).toFixed(2),x.exitBid==null?'--':'$'+(+x.exitBid).toFixed(2),money(x.pnl),x.reason].forEach(function(v,i){var td=r.insertCell();td.textContent=v;if(i===4)td.className=x.pnl>0?'up':x.pnl<0?'dn':''})});
$('sg').textContent='';s.signals.slice().reverse().forEach(function(x){var l=document.createElement('div');l.textContent=t(Date.parse(x.t))+' '+x.sym+' '+(x.dir>0?'▲':'▼')+' '+x.trig+' → '+x.action+(x.why?' ('+x.why+')':'');$('sg').appendChild(l)})}
function load(){api('/api/status').then(function(x){s=x;draw()}).catch(function(){$('msg').textContent='Cannot reach the server.'})}load();setInterval(load,10000);
</script></body></html>`;

/* GFB FORWARD SHADOW LOG (James 2026-12-03: "yes to 1, 2 and 3"; docs/gfb-hold-expiry-proposal.md). LOGGING ONLY: gfb_shadow.js is handed a market-DATA reader, the key-value store, a clock and the logger, and nothing else; it has no order function, touches no book, stop or limit, and nothing reads its output. Writes one key per day, gfb:YYYY-MM-DD. Its own timer, independent of tick() and P.busy. Kill switch: GFB_SHADOW=0. */
const GFBS = (USE_ALPACA && process.env.GFB_SHADOW !== '0') ? require('./src/gfb_shadow.js').create({ ap, kget, kset, now: () => Date.now(), slog, feed: process.env.GFB_FEED === 'opra' ? 'opra' : 'indicative' }) : null;
/* SPY SCALPER forward PAPER book (James 2026-12-03: "can we just push the spy scalper to live now. let's get some data going." -> "Both"). SIMULATED fills at observed quotes, frozen rules of spy_scalper.py. spy_scalp_paper.js is handed a market-DATA reader, the key-value store, a clock and the logger, and nothing else: no order function, no broker trading API, touches no other book. One key per day, ssc:YYYY-MM-DD. Kill switch: SPYSCALP=0. */
const SSCP = (USE_ALPACA && process.env.SPYSCALP !== '0') ? require('./src/spy_scalp_paper.js').create({ ap, kget, kset, now: () => Date.now(), slog, feed: process.env.SPYSCALP_FEED === 'opra' ? 'opra' : 'indicative' }) : null;
/* SPY SCALPER VARIANT ssc2 (James 2026-12-04: "the purpose of the spy scalper was to scalp several quick in and out trades ... if it isn't trading that's a problem." -> option 1 "add a second variant book next to the current one", the current book kept unchanged as the control). ONE rule changed: the entry price cap, 150 -> 300 cents per share (fees included), because at-the-money 0DTE SPY options cost about $1.60 to $2.60 now and the 150 cap rejected every signal (ssc 12-04: 1 signal, 0 fills). Spread limit, size, target, stop, time exit, cooldown, trade limit, feed (indicative) and window are all unchanged. Same module, separate state; own kv key ssc2:YYYY-MM-DD; no order path; not on the deck. Kill switch SPYSCALP2=0. */
const SSCP2 = (USE_ALPACA && process.env.SPYSCALP !== '0' && process.env.SPYSCALP2 !== '0') ? require('./src/spy_scalp_paper.js').create({ ap, kget, kset, now: () => Date.now(), slog, feed: process.env.SPYSCALP_FEED === 'opra' ? 'opra' : 'indicative', key: 'ssc2', cap: 300 }) : null;
/* OVERNIGHT RECORDER (James 2026-12-05: "yes, item 1", Nasdaq 23/5 session from 2026-12-06). RECORD ONLY: GETs on Alpaca's data host, one kv row ovn:YYYY-MM-DD per trade date, no order path, nothing reads it. Kill switch OVERNIGHT_REC=0. Spec: src/overnight_rec.js header, docs/OVERNIGHT_23H.md. */
const OVR = (USE_ALPACA && process.env.OVERNIGHT_REC !== '0') ? require('./src/overnight_rec.js').create({ ap, kget, kset, now: () => Date.now(), slog }) : null;
/* EXTENDED-HOURS RECORDER (James 2026-12-05: "2. yes"): SPY and QQQ quotes and bars in pre-market 04:00-09:25 and after-hours 16:00-20:00 ET, kv ext:YYYY-MM-DD. RECORD ONLY: GETs on Alpaca's data host, no order path, nothing reads it. Kill switch EXT_REC=0. See src/extended_rec.js. */
const EXR = (USE_ALPACA && process.env.EXT_REC !== '0') ? require('./src/extended_rec.js').create({ ap, kget, kset, now: () => Date.now(), slog }) : null;
/* SPY SCALPER VARIANT ssc3 (James 2026-12-05: "yes, build ssc3 with the full session and QQQ", after "what are you doing to fix this? we need volume right"). It is ssc2 (price cap 300) with TWO changes: the signal window runs the full session (bar ends 09:45 to 15:29 ET, last bar 15:35, window closes 15:41 so a late trade can finish its 4-minute hold) and a second engine trades QQQ. Each symbol is its own engine with its own state and the unchanged per-engine limits (6 trades a day, no new signal once that engine is down $40, $20 cash, 3 minute cooldown); the gate, target, stop and time exit are unchanged. Logging only addition: rejected signals keep the last quote the gate saw (`eng.rejected`). SIMULATED fills, no order path, not on the deck. Keys ssc3:YYYY-MM-DD (SPY) and ssc3q:YYYY-MM-DD (QQQ). Kill switch SPYSCALP3=0. */
const SSC3_OPTS = { ap, kget, kset, now: () => Date.now(), slog, feed: process.env.SPYSCALP_FEED === 'opra' ? 'opra' : 'indicative', cap: 300, sigLast: 929, lastBar: 935, windowClose: 941, rejLog: true };
const SSC3_ON = USE_ALPACA && process.env.SPYSCALP !== '0' && process.env.SPYSCALP3 !== '0';
const SSCP3 = SSC3_ON ? require('./src/spy_scalp_paper.js').create(Object.assign({}, SSC3_OPTS, { key: 'ssc3', symbol: 'SPY' })) : null;
const SSCP3Q = SSC3_ON ? require('./src/spy_scalp_paper.js').create(Object.assign({}, SSC3_OPTS, { key: 'ssc3q', symbol: 'QQQ' })) : null;
(async () => {
  await initStore();
  P.ctl = (await kget('control')) || { running: false };
  { const w = await kget('watch'); if (Array.isArray(w) && w.length) WATCH = w; }
  { const g = await kget('man_guard'); if (g && typeof g.on === 'boolean') P.manGuard = g.on; if (g) P.manG = cleanGuard(g); } // on-demand guardrails switch and percentages
  { const g = await kget('son_guard'); if (g && typeof g.on === 'boolean') P.sonGuard = g.on; if (g) P.sonG = cleanGuard(g); } // the son's own guardrail settings
  { const g = await kget('gf_guard'); if (g && typeof g.on === 'boolean') P.gfGuard = g.on; if (g) P.gfG = cleanGuard(g); } // the gf page's own guardrail settings
  await connect();
  setInterval(() => { tick(); }, TICK_MS);
  setInterval(() => { sigTick(); }, 60000); setTimeout(() => { sigTick(); }, 15000); // signal board: display only
  setInterval(() => { lvxTick(); }, 60000); setTimeout(() => { lvxTick(); }, 25000); // extended price levels: display only
  setInterval(() => { cbTick().catch(err => { P.cbErr = MC.noIds(err && err.message || err); }); }, 60000); setTimeout(() => { cbTick().catch(() => {}); }, 30000); // Moomoo cloud order book: shadow log only
  setInterval(() => { expTick(); }, 600000); setTimeout(() => { expTick(); }, 35000); // expiry dates shown beside the buy buttons: display only
  if (GFBS) { setInterval(() => { GFBS.tick(); }, 30000); setTimeout(() => { GFBS.tick(); }, 20000); } // GFB shadow log: logging only
  if (OVR) { setInterval(() => { OVR.tick(); }, 5000); } if (EXR) { setInterval(() => { EXR.tick(); }, 5000); } if (SSCP3) { setInterval(() => { SSCP3.tick(); }, 1000); } if (SSCP3Q) { setInterval(() => { SSCP3Q.tick(); }, 1000); } // variant ssc3: full session, SPY and QQQ engines; simulated only
  if (SSCP2) { setInterval(() => { SSCP2.tick(); }, 1000); } // variant ssc2: price cap 300 instead of 150; everything else the same
  if (SSCP) { setInterval(() => { SSCP.tick(); }, 1000); } // SPY scalper paper book: simulated fills, no orders; it only calls the data API while a bar is due or a signal/position is open
  setInterval(heartbeat, 60000); setTimeout(heartbeat, 5000); setInterval(() => { quoteSample(); }, 60000);
  slog('boot', { gfbShadow: !!GFBS, spyScalpPaper: !!SSCP, spyScalpPaper2: !!SSCP2, spyScalpPaper3: !!SSCP3, spyScalpPaper3q: !!SSCP3Q, overnightRec: !!OVR, extRec: !!EXR, orbFastMs: ORB_FAST_MS, orbFastLog: !!OFL, alpacaData: USE_ALPACA, db: !!pool, tickMs: TICK_MS, running: !!P.ctl.running, node: process.version });
  setInterval(() => { fastPos(); }, FAST_MS);
  if (MAN_FAST_MS > 0) setInterval(() => { fastMan(); }, Math.max(2000, MAN_FAST_MS));
  if (AUTO_FAST_MS > 0) setInterval(() => { fastAuto(); }, Math.max(2000, AUTO_FAST_MS));
  setInterval(() => { fast1a(); }, 2000);
if (BOOK_ON) setInterval(() => { bookLoop(); }, 2000);
if (AM9_ON) setInterval(() => { am9Loop(); }, 2000);
if (EXH_ON) setInterval(() => { exhLoop(); }, 2000);
if (CRY_ON) { setInterval(() => { cryLoop(); }, 20000); setTimeout(() => { cryLoop(); }, 8000); } // crypto book, 24/7
if (CRD_ON) { setInterval(() => { crdLoop(); }, 20000); setTimeout(() => { crdLoop(); }, 14000); } // crypto dip book, 24/7
  if (ORB_FAST_MS > 0) setInterval(() => { fastOrb(); }, Math.max(2000, ORB_FAST_MS));
  setInterval(() => { if (!S.connected && !S.connecting && !S.needsLogin) connect(); }, 60000);
  server.listen(PORT, () => console.log('listening on ' + PORT + ' paper mode, running=' + P.ctl.running));
setTimeout(async () => { try { if (await kget('bt5')) return; await kset('bt5', await backtest5(+process.env.BT2_DAYS || 365)); } catch (e) { try { await kset('bt5', { error: String(e && e.message || e) }); } catch (e2) {} } }, 100000); // ORB re-check once, saved to kv 'bt5'
setTimeout(async () => { try { if (await kget('bt4')) return; await kset('bt4', await backtest4(+process.env.BT2_DAYS || 365)); } catch (e) { try { await kset('bt4', { error: String(e && e.message || e) }); } catch (e2) {} } }, 100000); // trail-variant study once, saved to kv 'bt4'
setTimeout(async () => { try { if (await kget('bt3')) return; await kset('bt3', await backtest3(+process.env.BT2_DAYS || 365)); } catch (e) { try { await kset('bt3', { error: String(e && e.message || e) }); } catch (e2) {} } }, 120000); // payoff study once, saved to kv 'bt3'
setTimeout(async () => { try { if (BT2.run || (await kget('bt2'))) return; BT2.run = true; BT2.res = await backtest2(+process.env.BT2_DAYS || 365); await kset('bt2', BT2.res); } catch (e) { BT2.res = { error: String(e && e.message || e) }; try { await kset('bt2', BT2.res); } catch (e2) {} } finally { BT2.run = false; } }, 150000); // year-long study once, saved to kv 'bt2' (delete the key to re-run on next boot)
setTimeout(() => { if (!BT.run && !BT.res) { BT.run = true; backtest(20).then(r => { BT.res = r; return kset('bt', r); }).catch(e => { BT.res = { error: String(e && e.message || e) }; return kset('bt', BT.res); }).catch(() => {}).finally(() => { BT.run = false; }); } }, 90000); // one study per boot, saved to kv key 'bt'
})();
