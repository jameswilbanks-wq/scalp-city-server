/* Liquidation hunter, build step 1: Render reachability + rate probe. NO signal logic, NO orders, NO keys, NO wallet.
   Spec: docs/liquidation-hunter-forward-spec.md (FROZEN 2026-12-06). James 2026-12-06: "push now. crypto markets are 24/7".
   Reads only public Hyperliquid endpoints, one cycle a minute for `minutes` minutes, and writes ONE kv row `liqprobe`.
   Fence: only the two hosts below and the read-only info request types below; anything else is refused before any request. */
const HOSTS = { info: 'https://api.hyperliquid.xyz/info', board: 'https://stats-data.hyperliquid.xyz/Mainnet/leaderboard' };
const ALLOWED_TYPES = new Set(['l2Book', 'metaAndAssetCtxs', 'clearinghouseState']);
const ZERO = '0x0000000000000000000000000000000000000000'; // no identity: an empty account, tests latency and rate only
const pct = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

async function call(fetchFn, body, st) {
  if (!body || !ALLOWED_TYPES.has(body.type)) throw new Error('liqhunt fence: request type not allowed');
  const t = Date.now(); let status = 0, ok = false;
  try {
    const r = await fetchFn(HOSTS.info, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    status = r.status; if (r.ok) { await r.json(); ok = true; }
  } catch (e) { st.errors[e && e.name || 'error'] = (st.errors[e && e.name || 'error'] || 0) + 1; }
  const ms = Date.now() - t; st.calls++; st.lat.push(ms);
  if (!ok) { st.fails++; if (status === 429) st.r429++; st.codes[status] = (st.codes[status] || 0) + 1; }
  return ok;
}
function summary(st, state) {
  return { state, startedAt: st.startedAt, updatedAt: new Date().toISOString(), cycles: st.cycles, calls: st.calls, fails: st.fails, r429: st.r429, codes: st.codes, errors: st.errors,
    latencyMs: { p50: pct(st.lat, 0.5), p95: pct(st.lat, 0.95), max: st.lat.length ? Math.max(...st.lat) : null }, burst: st.burst, leaderboardHead: st.board,
    rssMB: Math.round(process.memoryUsage().rss / 1048576), note: 'probe only: no signals, no orders, no account' };
}
async function runProbe({ fetchFn = fetch, kget, kset, minutes = 60, intervalMs = 60000, burst = 60 } = {}) {
  const prev = await kget('liqprobe'); if (prev && prev.state === 'done') return prev;
  const st = { startedAt: new Date().toISOString(), cycles: 0, calls: 0, fails: 0, r429: 0, codes: {}, errors: {}, lat: [], burst: null, board: null };
  try { // leaderboard: headers only, the 39 MB body is never downloaded (memory on a small instance)
    const r = await fetchFn(HOSTS.board, { method: 'HEAD', signal: AbortSignal.timeout(15000) });
    st.board = { status: r.status, bytes: Number(r.headers.get('content-length')) || null };
  } catch (e) { st.board = { error: String(e && e.name || e) }; }
  const b0 = Date.now(), c0 = st.calls, f0 = st.fails, r0 = st.r429; // short burst: weight 2 each, well inside 1,200 a minute
  for (let i = 0; i < burst; i++) await call(fetchFn, { type: 'clearinghouseState', user: ZERO }, st);
  st.burst = { calls: st.calls - c0, fails: st.fails - f0, r429: st.r429 - r0, ms: Date.now() - b0 };
  for (let i = 0; i < minutes; i++) {
    const t = Date.now();
    await call(fetchFn, { type: 'l2Book', coin: 'BTC' }, st);
    await call(fetchFn, { type: 'metaAndAssetCtxs' }, st);
    st.cycles++;
    if (i % 10 === 9 || i === minutes - 1) await kset('liqprobe', summary(st, i === minutes - 1 ? 'done' : 'running'));
    if (i < minutes - 1) await new Promise(r => setTimeout(r, Math.max(0, intervalMs - (Date.now() - t))));
  }
  return summary(st, 'done');
}
module.exports = { runProbe, ALLOWED_TYPES, HOSTS };
