/* Moomoo cloud ORDER-BOOK feed, market data only (James 2026-12-11: "yes" to running the order-book feed on the server; plan docs/moomoo-cloud-plan-draft-2026-12-06.md,
   read-only token as in Phase 0). It can make exactly two calls: POST /oauth2/token (refresh grant) and the quote WebSocket. No order path exists here. A token
   whose scope contains any trade: permission is refused and the feed stops. The refresh token comes only from the Render env var James sets; nothing here logs or
   stores a token. Docs read 2026-12-11: auth then subscribe; send a "refresh" frame at least every 10 minutes; reconnect = re-auth + re-subscribe. */
'use strict';
const BW = require('./book_watch.js');
const TOKEN_URL = 'https://webapi.moomoo.com/oauth2/token', WS_URL = 'wss://webapi-quote.moomoo.com/ws', FRESH_S = 3;
const noIds = s => String(s).replace(/[A-Za-z0-9_\-.]{24,}/g, '[token]').replace(/\d{5,}/g, '[number]').slice(0, 160);
function checkScope(scope) {
  const parts = String(scope || '').split(/\s+/).filter(Boolean);
  if (!parts.length) throw new Error('token has no scope list');
  if (parts.some(p => p.startsWith('trade:'))) throw new Error('token has TRADING scope: refused (market data only)');
  if (!parts.includes('quote:read')) throw new Error('token lacks quote:read');
  return parts.filter(p => !p.startsWith('accid:'));
}
// Each exchange's book arrives as its own message with no exchange field; the most common mpid on its levels names it (shortcut: unverified until the shadow log shows the keys, see kv bookcmp:).
function exKey(m) { const d = m.data || {}, c = {}; (d.bid_list || []).concat(d.ask_list || []).forEach(x => { if (x && x.mpid) c[x.mpid] = (c[x.mpid] || 0) + 1; }); const k = Object.keys(c).sort((a, b) => c[b] - c[a])[0]; return m.exchange || d.exchange || k || 'x'; }
const lv = l => (l || []).map(x => [+x.price, +x.volume]).filter(x => x[0] > 0 && x[1] > 0);
function create(o) {
  const fetchFn = o.fetch || fetch, WS = o.WebSocket || WebSocket, now = o.now || Date.now, st = { on: false, err: null, msgs: 0, keys: {}, connects: 0, at: null };
  let ws = null, access = null, accessExp = 0, timer = null, retry = 5000; const books = {};
  async function token() {
    const r = await fetchFn(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: o.refresh, client_id: o.clientId }), redirect: 'error', signal: AbortSignal.timeout(20000) });
    const d = await r.json().catch(() => ({})); if (!r.ok || !d.access_token) throw new Error('token refresh failed: HTTP ' + r.status + ' ' + noIds(d.error_description || d.error || d.ret_msg || ''));
    st.scope = checkScope(d.scope); access = d.access_token; accessExp = now() + (+d.expires_in || 7200) * 1000; return access;
  }
  function onMsg(e) {
    let m; try { m = JSON.parse(e.data); } catch (x) { return; }
    if (m.ret_code) { st.err = noIds(m.ret_code + ' ' + (m.ret_msg || '') + ' ' + ((m.error && m.error.code) || '')); return; }
    if (!st.subscribed && (m.session_id || (m.data && m.data.session_id))) { st.subscribed = true; ws.send(JSON.stringify({ id: 'sc', action: 'subscribe', order_book: o.syms })); return; }
    if (m.type !== 'ORDER_BOOK' || !m.symbol || !m.data) return;
    st.msgs++; st.at = now(); const sym = m.symbol.split('.').pop(), k = exKey(m), t = now(); st.keys[sym + ':' + k] = (st.keys[sym + ':' + k] || 0) + 1;
    const b = books[sym] = books[sym] || {}; b[k] = { bids: lv(m.data.bid_list), asks: lv(m.data.ask_list), t };
    const live = Object.keys(b).filter(x => t - b[x].t <= FRESH_S * 1000).map(x => b[x]); Object.keys(b).forEach(x => { if (t - b[x].t > 60000) delete b[x]; });
    const mg = BW.merge(live); o.onBook(sym, mg.bids, mg.asks, t);
  }
  function connect() {
    if (!st.on) return;
    token().then(tok => {
      if (!st.on) return; st.subscribed = false; st.connects++;
      ws = new WS(WS_URL);
      ws.onopen = () => ws.send(JSON.stringify({ action: 'auth', data: { auth_type: 'oauth2', authorization: 'Bearer ' + tok } }));
      ws.onmessage = e => { try { onMsg(e); } catch (x) { st.err = noIds(x && x.message || x); } };
      ws.onerror = () => { st.err = 'socket error'; };
      ws.onclose = ev => { ws = null; st.subscribed = false; if (st.on) { st.err = st.err || 'closed by server, code ' + (ev && ev.code); timer = setTimeout(connect, retry); retry = Math.min(retry * 2, 60000); } };
      retry = 5000;
    }).catch(e => { st.err = noIds(e && e.message || e); if (/TRADING|scope/.test(st.err)) { st.on = false; return; } timer = setTimeout(connect, retry); retry = Math.min(retry * 2, 60000); });
  }
  // Every 5 minutes: a fresh access token when it is within 20 minutes of expiry, and the refresh frame the server needs at least every 10 minutes.
  const keep = setInterval(() => { if (!st.on || !ws || !st.subscribed) return; (accessExp - now() < 20 * 60000 ? token() : Promise.resolve(access)).then(tok => { if (ws) ws.send(JSON.stringify({ id: 'rf', action: 'refresh', data: { auth_type: 'oauth2', authorization: 'Bearer ' + tok } })); }).catch(e => { st.err = noIds(e && e.message || e); }); }, 5 * 60000);
  if (keep.unref) keep.unref();
  return {
    start() { if (st.on || !o.refresh || !o.clientId) return; st.on = true; st.err = null; connect(); },
    stop() { st.on = false; clearTimeout(timer); if (ws) { try { ws.close(); } catch (e) { /* closing */ } ws = null; } },
    state: () => ({ on: st.on, connected: !!(ws && st.subscribed), msgs: st.msgs, lastAgeS: st.at ? Math.round((now() - st.at) / 1000) : null, keys: st.keys, connects: st.connects, err: st.err, scope: st.scope || null })
  };
}
module.exports = { create, checkScope, exKey, noIds, TOKEN_URL, WS_URL };
