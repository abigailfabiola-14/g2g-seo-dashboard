'use strict';
// Google sign-in for the sync, with no dependencies. Two ways, checked in this order:
//  1. A real Google account (OAuth): signed in once at /setup/google; its refresh token is kept in storage/google_oauth.json.
//  2. A service account key (GOOGLE_SERVICE_ACCOUNT_JSON_BASE64 or GOOGLE_SERVICE_ACCOUNT_JSON).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { env, STORAGE_DIR } = require('./lib');

const TOKEN_FILE = path.join(STORAGE_DIR, 'google_oauth.json');
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/webmasters.readonly', 'https://www.googleapis.com/auth/analytics.readonly', 'https://www.googleapis.com/auth/spreadsheets.readonly', 'https://www.googleapis.com/auth/drive.file'];

function savedLogin() {
  try { const j = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8')); return j && j.refresh_token ? j : null; } catch (e) { return null; }
}
function saveLogin(data) {
  fs.mkdirSync(STORAGE_DIR, { recursive: true });
  const tmp = TOKEN_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, TOKEN_FILE);
}
function oauthClient() {
  const id = env('GOOGLE_OAUTH_CLIENT_ID', ''), secret = env('GOOGLE_OAUTH_CLIENT_SECRET', '');
  return id && secret ? { id, secret } : null;
}
function serviceAccount() {
  let raw = env('GOOGLE_SERVICE_ACCOUNT_JSON_BASE64', '');
  if (raw) raw = Buffer.from(raw, 'base64').toString('utf8');
  else raw = env('GOOGLE_SERVICE_ACCOUNT_JSON', '');
  if (!raw) return null;
  let j; try { j = JSON.parse(raw); } catch (e) { throw new Error('The service account key is not valid JSON.'); }
  if (!j.client_email || !j.private_key) throw new Error('The service account key has no client_email or private_key.');
  return j;
}
function authMode() {
  if (oauthClient() && (savedLogin() || env('GOOGLE_OAUTH_REFRESH_TOKEN', ''))) return 'oauth';
  if (env('GOOGLE_SERVICE_ACCOUNT_JSON_BASE64', '') || env('GOOGLE_SERVICE_ACCOUNT_JSON', '')) return 'service_account';
  return null;
}

const b64url = (b) => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const cache = new Map();
async function tokenRequest(params) {
  const res = await fetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
  const j = await res.json().catch(() => ({}));
  return { ok: res.ok, j };
}
async function accessToken(scope) {
  const mode = authMode();
  const key = mode === 'oauth' ? 'oauth' : scope;
  const hit = cache.get(key); if (hit && hit.exp > Date.now() + 60e3) return hit.token;
  let r;
  if (mode === 'oauth') {
    const c = oauthClient(); const login = savedLogin();
    const refresh = (login && login.refresh_token) || env('GOOGLE_OAUTH_REFRESH_TOKEN', '');
    r = await tokenRequest({ grant_type: 'refresh_token', refresh_token: refresh, client_id: c.id, client_secret: c.secret });
    if (!r.ok || !r.j.access_token) {
      if (r.j.error === 'invalid_grant') throw new Error('The Google sign-in has expired or was removed. Open /setup/google on the dashboard and sign in again.');
      throw new Error('Google sign-in failed: ' + (r.j.error_description || r.j.error || 'no access token'));
    }
  } else if (mode === 'service_account') {
    const c = serviceAccount(); const now = Math.floor(Date.now() / 1000);
    const aud = c.token_uri || TOKEN_URL;
    const unsigned = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' + b64url(JSON.stringify({ iss: c.client_email, scope, aud, iat: now, exp: now + 3600 }));
    const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(c.private_key);
    r = await tokenRequest({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + b64url(sig) });
    if (!r.ok || !r.j.access_token) throw new Error('Google sign-in failed: ' + (r.j.error_description || r.j.error || 'no access token'));
  } else {
    throw new Error('Google is not connected. Set GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET, then sign in at /setup/google on the dashboard.');
  }
  cache.set(key, { token: r.j.access_token, exp: Date.now() + (r.j.expires_in || 3600) * 1000 });
  return r.j.access_token;
}
// POST (or GET when body is null) JSON with retries on rate limits and server errors.
async function postJSON(url, body, scope) {
  for (let attempt = 1; ; attempt++) {
    const token = await accessToken(scope);
    const res = await fetch(url, body == null ? { headers: { Authorization: 'Bearer ' + token } } : { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (res.ok) return res.json();
    const text = await res.text();
    if ((res.status === 429 || res.status >= 500) && attempt < 5) { await new Promise((r) => setTimeout(r, 2000 * attempt * attempt)); continue; }
    let msg = text; try { msg = JSON.parse(text).error.message; } catch (e) { /* keep text */ }
    if (res.status === 403 && authMode() === 'oauth') msg += /scope/i.test(msg) ? ' (sign in again on /setup/google to grant the new permission)' : ' (the signed-in Google account needs access to this property or file)';
    throw new Error(res.status + ' ' + msg);
  }
}
const getJSON = (url, scope) => postJSON(url, null, scope);
module.exports = { accessToken, postJSON, getJSON, authMode, savedLogin, saveLogin, oauthClient, SCOPES, TOKEN_FILE, TOKEN_URL };
