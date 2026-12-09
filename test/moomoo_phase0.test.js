const assert = require('assert');
const { call, checkScope, ALLOWED } = require('../tools/run_moomoo_phase0_local.js');

(async () => {
  // No order or account path can be called, and nothing reaches the network when refused.
  global.fetch = () => { throw new Error('network must not be touched'); };
  for (const [m, r] of [['POST', '/api/v1.0/sim-trade/1/orders'], ['POST', '/api/v1.0/trade/1/orders'], ['GET', '/api/v1.0/trade/accounts']]) {
    await assert.rejects(call(m, r), /refused/);
  }
  assert(![...ALLOWED].some(a => /trade/.test(a)), 'no trading endpoint, paper or real');

  for (const bad of ['quote:read trade:read accid:111111', 'quote:read trade:write']) {
    assert.throws(() => checkScope(bad), /TRADING access/);
  }
  assert.throws(() => checkScope(''), /no scope/);
  const ok = checkScope('quote:read accid:111111');
  assert.deepStrictEqual(ok, { scopes: ['quote:read'], accounts: 1 });
  assert.strictEqual(checkScope('quote:read accid:*').accounts, 'all');
  assert(!/111111/.test(JSON.stringify(ok)), 'account ids must not appear in the report');
  console.log('moomoo_phase0 ok');
})().catch(e => { console.error(e); process.exit(1); });
