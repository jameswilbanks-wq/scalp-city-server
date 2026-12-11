// Moomoo cloud Phase 0 (docs/moomoo-cloud-plan-draft-2026-12-06.md): read-only questions, no orders.
// James runs it and approves in his own browser. Tokens stay in memory and are never printed or saved.
// Run: node tools/run_moomoo_phase0_local.js   (Node 22+, no packages)
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { execFile } = require('child_process');

const BASE = 'https://webapi.moomoo.com';
const WS_URL = 'wss://webapi-quote.moomoo.com/ws';
const REDIRECT = 'http://localhost:60355/callback';
const SYMS = ['US.SPY', 'US.QQQ'];
const LISTEN_MS = 60000;
const OUT = path.join(__dirname, '..', 'harness_local', 'moomoo_phase0');

// The only calls this program can make. No real-account path and no order path is here.
const ALLOWED = new Set([
  'POST /oauth2/register',
  'POST /oauth2/token',
  'GET /api/v1.0/quote/permissions',
  'POST /api/v1.0/quote/order-book',
]);

const noIds = s => String(s).replace(/\d{5,}/g, '[number]');

async function call(method, route, { token, json, form } = {}) {
  if (!ALLOWED.has(`${method} ${route}`)) throw new Error(`refused: ${method} ${route} is not on the Phase 0 list`);
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (json) headers['Content-Type'] = 'application/json';
  const body = json ? JSON.stringify(json) : form ? new URLSearchParams(form) : undefined;
  const res = await fetch(BASE + route, { method, headers, body, redirect: 'error', signal: AbortSignal.timeout(20000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ret_code) {
    throw new Error(noIds(`${method} ${route}: HTTP ${res.status} ${data.ret_code ?? ''} ${data.ret_msg || data.error_description || data.error?.message || data.error || ''}`));
  }
  return data;
}

// Market data only: any trade scope could reach a real account (the approval page lists no paper ones).
function checkScope(scope) {
  const parts = String(scope || '').split(/\s+/).filter(Boolean);
  if (!parts.length) throw new Error('the token came back with no scope list, so nothing can be verified. Stopping.');
  if (parts.some(p => p.startsWith('trade:'))) throw new Error('this token has TRADING access, which can reach a real account. Thrown away. Tick market data read only, and no account.');
  return {
    scopes: parts.filter(p => !p.startsWith('accid:')),
    // how many accounts the token names, never which: shows whether the page's choice was honoured
    accounts: parts.includes('accid:*') ? 'all' : parts.filter(p => p.startsWith('accid:')).flatMap(p => p.slice(6).split(',')).length,
  };
}

function signIn(clientId) {
  const verifier = crypto.randomBytes(48).toString('base64url');
  const state = crypto.randomBytes(16).toString('base64url');
  const url = `${BASE}/oauth2/authorize/confirm?` + new URLSearchParams({
    client_id: clientId,
    code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    redirect_uri: REDIRECT,
    response_type: 'code',
    scope: 'quote:read',
    state,
  });
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, REDIRECT);
      if (u.pathname !== '/callback' || u.searchParams.get('state') !== state) { res.writeHead(404); return res.end(); }
      const code = u.searchParams.get('code');
      res.writeHead(200, { 'Content-Type': 'text/plain', Connection: 'close' });
      res.end(code ? 'Done. Close this tab and look at PowerShell.' : 'Not approved. Look at PowerShell.');
      clearTimeout(timer);
      server.close();
      code ? resolve({ code, verifier }) : reject(new Error('not approved: ' + noIds(u.searchParams.get('error') || 'no code')));
    });
    const timer = setTimeout(() => { server.close(); reject(new Error('no approval within 10 minutes')); }, 600000);
    server.on('error', reject);
    server.listen(60355, 'localhost', () => {
      console.log('\nYour browser is opening Moomoo. Sign in there.');
      console.log('On the approval page tick ONLY market data read. Tick NO account and NO trading permission.');
      console.log('If it will not continue without an account, click Cancel.\n');
      console.log('If no browser opens, paste this address into one:\n' + url + '\n');
      execFile('rundll32', ['url.dll,FileProtocolHandler', url], () => {});
    });
  });
}

// One minute of the cloud order-book stream: how many levels, how often.
function listen(token) {
  const seen = {};
  const notes = [];
  return new Promise(resolve => {
    const ws = new WebSocket(WS_URL);
    let done = false;
    let subscribed = false;
    let timer = setTimeout(() => finish('no sign-in answer within 15 s'), 15000);
    function finish(why) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (why) notes.push(why);
      ws.close();
      for (const s of Object.values(seen)) s.per_second = +(s.messages / (LISTEN_MS / 1000)).toFixed(2);
      resolve({ seconds: LISTEN_MS / 1000, books: seen, notes });
    }
    ws.onopen = () => ws.send(JSON.stringify({ action: 'auth', data: { auth_type: 'oauth2', authorization: `Bearer ${token}` } }));
    ws.onerror = () => finish('socket error');
    ws.onclose = e => finish(`closed early by server, code ${e.code}`);
    ws.onmessage = e => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.ret_code) return notes.push(noIds(`${m.ret_code} ${m.ret_msg} ${m.error?.code || ''}`));
      if (m.skipped?.length) notes.push('skipped: ' + JSON.stringify(m.skipped));
      if (!subscribed && (m.session_id || m.data?.session_id)) {
        subscribed = true;
        ws.send(JSON.stringify({ id: 'p0', action: 'subscribe', order_book: SYMS }));
        clearTimeout(timer);
        console.log('Listening to the live order book for 60 seconds...');
        timer = setTimeout(() => finish(), LISTEN_MS);
      }
      if (m.type !== 'ORDER_BOOK') return;
      const bids = m.data?.bid_list || [];
      const asks = m.data?.ask_list || [];
      const kind = bids[0]?.mpid || asks[0]?.mpid ? 'with market-maker ids' : 'plain';
      const s = seen[`${m.symbol} (${kind})`] ||= { messages: 0, max_bid_levels: 0, max_ask_levels: 0 };
      s.messages++;
      s.max_bid_levels = Math.max(s.max_bid_levels, bids.length);
      s.max_ask_levels = Math.max(s.max_ask_levels, asks.length);
    };
  });
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const idFile = path.join(OUT, 'client_id.txt'); // an app id, not a secret
  let clientId = fs.existsSync(idFile) ? fs.readFileSync(idFile, 'utf8').trim() : '';
  if (!clientId) {
    const reg = await call('POST', '/oauth2/register', { json: {
      client_name: 'Scalp City read-only', redirect_uris: [REDIRECT], response_types: ['code'],
      grant_types: ['authorization_code', 'refresh_token'], token_endpoint_auth_method: 'none',
    } });
    clientId = reg.client_id;
    fs.writeFileSync(idFile, clientId);
  }
  const { code, verifier } = await signIn(clientId);
  const tok = await call('POST', '/oauth2/token', { form: {
    grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: verifier,
  } });
  const { scopes, accounts } = checkScope(tok.scope);
  const token = tok.access_token;
  const report = { at: new Date().toISOString(), granted_scopes: scopes, token_accounts: accounts };

  const step = async (name, fn) => {
    try { report[name] = await fn(); } catch (e) { report[name] = { error: noIds(e.message) }; }
  };
  await step('quote_permissions', async () => {
    const d = (await call('GET', '/api/v1.0/quote/permissions', { token })).data;
    return {
      open_api_granted: d.open_api_granted, quotas: d.quotas, us_depth_feeds: d.us_lv2_books,
      us: (d.markets || []).find(m => m.market === 'US')?.items.map(i => `${i.key}: ${i.level}`),
    };
  });
  for (const sym of SYMS) {
    await step(`snapshot_${sym}`, async () => {
      const d = (await call('POST', '/api/v1.0/quote/order-book', { token, json: { code: sym, num: 60 } })).data;
      return d[0].books.map(b => ({ exchange: b.exchange, bid_levels: b.bid_list.length, ask_levels: b.ask_list.length }));
    });
  }
  await step('live_stream', () => listen(token));

  const text = JSON.stringify(report, null, 2);
  fs.writeFileSync(path.join(OUT, 'report.json'), text);
  console.log('\n' + text + '\n\nSaved to harness_local/moomoo_phase0/report.json. No orders were sent. The token was not saved.');
}

if (require.main === module) {
  main().then(() => process.exit(0), e => { console.error('STOPPED: ' + noIds(e.message)); process.exit(1); });
}
module.exports = { call, checkScope, signIn, ALLOWED, OUT, REDIRECT };
