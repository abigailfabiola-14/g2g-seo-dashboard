'use strict';
// Google service-account sign-in (JWT bearer flow) with no dependencies.
const crypto = require('crypto');
const { env } = require('./lib');

function credentials() {
  let raw = env('GOOGLE_SERVICE_ACCOUNT_JSON_BASE64', '');
  if (raw) raw = Buffer.from(raw, 'base64').toString('utf8');
  else raw = env('GOOGLE_SERVICE_ACCOUNT_JSON', '');
  if (!raw) throw new Error('Set GOOGLE_SERVICE_ACCOUNT_JSON_BASE64 (or GOOGLE_SERVICE_ACCOUNT_JSON) to the service account key.');
  let j; try { j = JSON.parse(raw); } catch (e) { throw new Error('The service account key is not valid JSON.'); }
  if (!j.client_email || !j.private_key) throw new Error('The service account key has no client_email or private_key.');
  return j;
}
const b64url = (b) => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const cache = new Map();
async function accessToken(scope) {
  const hit = cache.get(scope); if (hit && hit.exp > Date.now() + 60e3) return hit.token;
  const c = credentials(); const now = Math.floor(Date.now() / 1000);
  const aud = c.token_uri || 'https://oauth2.googleapis.com/token';
  const unsigned = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' + b64url(JSON.stringify({ iss: c.client_email, scope, aud, iat: now, exp: now + 3600 }));
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(c.private_key);
  const res = await fetch(aud, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + b64url(sig) }) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error('Google sign-in failed: ' + (j.error_description || j.error || res.status));
  cache.set(scope, { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 });
  return j.access_token;
}
// POST JSON with retries on rate limits and server errors.
async function postJSON(url, body, scope) {
  for (let attempt = 1; ; attempt++) {
    const token = await accessToken(scope);
    const res = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (res.ok) return res.json();
    const text = await res.text();
    if ((res.status === 429 || res.status >= 500) && attempt < 5) { await new Promise((r) => setTimeout(r, 2000 * attempt * attempt)); continue; }
    let msg = text; try { msg = JSON.parse(text).error.message; } catch (e) { /* keep text */ }
    throw new Error(res.status + ' ' + msg);
  }
}
module.exports = { accessToken, postJSON, credentials };
