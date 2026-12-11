// Moomoo cloud order-book feed: get the READ-ONLY refresh token for Render (James 2026-12-11: "yes" to the cloud order-book feed).
// James runs it on his PC and approves in his own browser (market data read only, no trading). The token is checked (no trade: scope),
// tested once with a refresh, then copied to the Windows clipboard. It is never printed or saved to a file.
// Run: node tools/run_moomoo_token_local.js     then on Render set MOOMOO_REFRESH (paste) and MOOMOO_CLIENT_ID (printed below).
// Repeat before the refresh token expires (14 days with the current app registration).
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { call, checkScope, signIn, OUT, REDIRECT } = require('./run_moomoo_phase0_local.js');

async function main() {
  const idFile = path.join(OUT, 'client_id.txt'); // an app id, not a secret
  if (!fs.existsSync(idFile)) throw new Error('no app registration yet: run node tools/run_moomoo_phase0_local.js once first');
  const clientId = fs.readFileSync(idFile, 'utf8').trim();
  const { code, verifier } = await signIn(clientId);
  const tok = await call('POST', '/oauth2/token', { form: { grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: verifier } });
  checkScope(tok.scope); // throws on any trade: scope
  if (!tok.refresh_token) throw new Error('Moomoo returned no refresh token');
  const again = await call('POST', '/oauth2/token', { form: { grant_type: 'refresh_token', refresh_token: tok.refresh_token, client_id: clientId } });
  checkScope(again.scope); // the refresh works and is still market data only
  execFileSync('clip', { input: tok.refresh_token }); // Windows clipboard; nothing is printed
  console.log('\nDone. The refresh token is on your clipboard (market data read only, checked).');
  console.log('On Render > scalp-city-server > Environment:');
  console.log('  MOOMOO_REFRESH   = paste (Ctrl+V)');
  console.log('  MOOMOO_CLIENT_ID = ' + clientId + '   (an app id, not a secret)');
  console.log('Save. The server restarts and connects from 9:20 ET. Clear the clipboard afterwards (copy any other text).');
}
main().then(() => process.exit(0), e => { console.error('STOPPED: ' + String(e.message).replace(/\d{5,}/g, '[number]')); process.exit(1); });
