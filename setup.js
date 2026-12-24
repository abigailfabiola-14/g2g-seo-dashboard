'use strict';
// /setup/google: one-time "Sign in with Google" for the data sync, plus a status page and a "Run sync now" button.
// Turned on only when GOOGLE_SETUP_KEY is set; every request must carry that key.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const G = require('./sync/google');
const L = require('./sync/lib');

const KEY = process.env.GOOGLE_SETUP_KEY || '';
const LOG_FILE = path.join(L.STORAGE_DIR, 'sync.log');
const states = new Map();
let running = null;

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
function baseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  const proto = (req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  return proto + '://' + host;
}
const redirectUri = (req) => baseUrl(req) + '/setup/google/callback';
function readBody(req) { return new Promise((res) => { let b = ''; req.on('data', (c) => { b += c; if (b.length > 8192) req.destroy(); }); req.on('end', () => res(new URLSearchParams(b))); }); }
function page(res, title, body, code = 200) {
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://accounts.google.com; base-uri 'none'" });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;color:#1f1e1d}h1{font-size:22px}.card{border:1px solid #e5e3dc;border-radius:8px;padding:16px 18px;margin:14px 0;background:#faf9f5}
.ok{color:#2f7d4f}.bad{color:#c2412d}.muted{color:#6b6a66}button,.btn{font:inherit;background:#1f1e1d;color:#fff;border:0;border-radius:6px;padding:8px 14px;cursor:pointer;text-decoration:none;display:inline-block}
.sec{background:#fff;color:#1f1e1d;border:1px solid #ccc}pre{background:#1f1e1d;color:#ecebe6;padding:12px;border-radius:6px;overflow:auto;max-height:360px;font-size:12px}td{padding:3px 12px 3px 0;vertical-align:top}form{display:inline}</style></head><body>${body}</body></html>`);
}
function checks() {
  const c = G.oauthClient(); const login = G.savedLogin();
  return [
    ['GOOGLE_OAUTH_CLIENT_ID / _SECRET', !!c, c ? 'set' : 'missing: add both in Coolify'],
    ['GSC_SITE_URL', !!process.env.GSC_SITE_URL, process.env.GSC_SITE_URL || 'missing (GSC will be skipped)'],
    ['GA4_PROPERTY_ID', !!process.env.GA4_PROPERTY_ID, process.env.GA4_PROPERTY_ID || 'missing (GA4 will be skipped)'],
    ['Tier list sheet (TIER_LIST_SHEET_ID)', !!process.env.TIER_LIST_SHEET_ID, process.env.TIER_LIST_SHEET_ID ? 'tab "' + (process.env.TIER_LIST_TAB || 'Final Tier List') + '"' : 'missing (the tier list in the repo is used)'],
    ['OffGamers (OFFGAMERS_GSC_SITE_URL / OFFGAMERS_GA4_PROPERTY_ID)', !!(process.env.OFFGAMERS_GSC_SITE_URL || process.env.OFFGAMERS_GA4_PROPERTY_ID), [process.env.OFFGAMERS_GSC_SITE_URL || 'GSC not set', process.env.OFFGAMERS_GA4_PROPERTY_ID ? 'GA4 ' + process.env.OFFGAMERS_GA4_PROPERTY_ID : 'GA4 not set'].join(' · ') + ' (Weekly Snapshot, optional)'],
    ['Paid placement sheet (PAID_BACKLINK_SHEET_ID)', !!process.env.PAID_BACKLINK_SHEET_ID, process.env.PAID_BACKLINK_SHEET_ID ? 'set' + (process.env.PAID_BACKLINK_TAB ? ' · tab ' + process.env.PAID_BACKLINK_TAB : '') : 'optional, not set'],
    ['External events', process.env.EVENTS_GOOGLE_STATUS !== '0' || !!process.env.RADAR_SHEET_ID, [process.env.EVENTS_GOOGLE_STATUS === '0' ? 'Google Search Status off' : 'Google Search Status Dashboard', 'radar sheet ' + (process.env.RADAR_SHEET_ID ? process.env.RADAR_SHEET_ID : '16c0VFUc… (default)')].join(' · ')],
    ['Peec AI key (PEEC_API_KEY or PEEC_MCP_KEY)', !!(process.env.PEEC_API_KEY || process.env.PEEC_MCP_KEY), process.env.PEEC_API_KEY ? 'API key set' + (process.env.PEEC_PROJECT_ID ? ' · project ' + process.env.PEEC_PROJECT_ID : ' · project taken from the key') : process.env.PEEC_MCP_KEY ? 'MCP key set (read through the Peec MCP server)' + (process.env.PEEC_PROJECT_ID ? ' · project ' + process.env.PEEC_PROJECT_ID : ' · only project picked automatically') : 'missing (AI Visibility stays on sample data)'],
    ['DataForSEO login (DATAFORSEO_LOGIN / _PASSWORD)', !!(process.env.DATAFORSEO_LOGIN && process.env.DATAFORSEO_PASSWORD), process.env.DATAFORSEO_LOGIN ? 'set · ' + (process.env.DATAFORSEO_DEVICE || 'desktop') + ', location ' + (process.env.DATAFORSEO_LOCATION_CODE || '2840') : 'missing (DataForSEO will be skipped)'],
    ['Signed-in Google account', !!login && /spreadsheets/.test(login.scope || '') && /drive\.file/.test(login.scope || ''), login ? (login.email || 'signed in') + ' · since ' + (login.saved_at || '').slice(0, 10) + (/spreadsheets/.test(login.scope || '') && /drive\.file/.test(login.scope || '') ? '' : ' · Disconnect and sign in again to allow Google Sheets and the rank history sheet') : 'not signed in yet'],
  ];
}
function statusPage(req, res, msg) {
  const k = encodeURIComponent(KEY); let st = null;
  try { st = JSON.parse(fs.readFileSync(path.join(L.OUT_DIR, '_sync.json'), 'utf8')); } catch (e) { /* none yet */ }
  let log = ''; try { log = fs.readFileSync(LOG_FILE, 'utf8').split('\n').slice(-60).join('\n'); } catch (e) { /* none yet */ }
  const rows = checks().map(([n, good, v]) => `<tr><td>${esc(n)}</td><td class="${good ? 'ok' : 'bad'}">${good ? '✓' : '✗'} ${esc(v)}</td></tr>`).join('');
  const src = st && st.sources ? Object.entries(st.sources).map(([n, s]) => `<tr><td>${esc(n.toUpperCase())}</td><td class="${s.status === 'ok' ? 'ok' : 'bad'}">${esc(s.status)}${s.end ? ' · data to ' + esc(s.end) : ''}${s.events != null ? ' · ' + esc(s.events) + ' events' : ''}${s.week ? ' · week ' + esc(s.week) + ' · ' + esc(s.brands) : ''}${s.placements != null ? ' · ' + esc(s.placements) + ' placements (' + esc(s.live) + ' live)' : ''}${s.warning ? ' · ' + esc(s.warning) : ''}${s.error ? ' · ' + esc(s.error) : ''}</td></tr>`).join('') : '<tr><td class="muted">No sync has run yet.</td></tr>';
  const ready = G.oauthClient();
  page(res, 'Google connection', `<h1>Google connection for the SEO dashboard</h1>
${msg ? `<div class="card ${msg.bad ? 'bad' : 'ok'}">${esc(msg.text)}</div>` : ''}
<div class="card"><table>${rows}</table>
<p class="muted">Redirect URI to register on the OAuth client: <code>${esc(redirectUri(req))}</code></p>
${ready ? `<a class="btn" href="/setup/google/start?key=${k}">Sign in with Google</a>` : '<p class="bad">Add GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET in Coolify and redeploy first.</p>'}
${G.savedLogin() ? ` <form method="post" action="/setup/google/disconnect"><input type="hidden" name="key" value="${esc(KEY)}"><button class="sec" type="submit">Disconnect</button></form>` : ''}</div>
${(() => { const rs = require('./sync/rank-sheet').state(); return rs && /^https:\/\//.test(rs.url || '') ? `<div class="card"><b>DataForSEO rank history sheet</b><p><a href="${esc(rs.url)}" target="_blank" rel="noopener">${esc(rs.url)}</a></p><p class="muted">Created in the signed-in account's Google Drive; share it from there.</p></div>` : ''; })()}
<div class="card"><b>Last sync</b><table>${src}</table>
<p><form method="post" action="/setup/google/sync"><input type="hidden" name="key" value="${esc(KEY)}"><button type="submit" ${running ? 'disabled' : ''}>${running ? 'Sync running…' : 'Run sync now'}</button></form>
<form method="post" action="/setup/google/sync"><input type="hidden" name="key" value="${esc(KEY)}"><input type="hidden" name="full" value="1"><button class="sec" type="submit" ${running ? 'disabled' : ''}>Full re-download</button></form>
<a class="btn sec" href="/setup/google?key=${k}">Refresh</a></p>
${log ? `<pre>${esc(log)}</pre>` : ''}</div>
<p class="muted">${AUTO.length ? 'The dashboard syncs itself every day at ' + esc(AUTO.join(', ')) + ' (' + esc(AUTO_TZ) + '), and once after a redeploy if the last sync is more than a day old. The Weekly Snapshot is left out: it updates only with Refresh data on its tab. Change the time with SYNC_DAILY_AT, or turn it off with SYNC_DAILY_AT=off.' : 'Automatic daily sync is off (SYNC_DAILY_AT=off).'} <a href="/">Open the dashboard</a></p>`);
}
function runSync(full) {
  if (running) return false;
  fs.mkdirSync(L.STORAGE_DIR, { recursive: true });
  const out = fs.openSync(LOG_FILE, 'w');
  running = spawn(process.execPath, [path.join(__dirname, 'sync', 'run-all.js')].concat(full ? ['--full'] : []), { cwd: __dirname, env: process.env, stdio: ['ignore', out, out] });
  running.on('exit', () => { running = null; try { fs.closeSync(out); } catch (e) { /* closed */ } });
  return true;
}

// Automatic daily sync, built in: no Coolify Scheduled Task needed.
// SYNC_DAILY_AT = comma-separated HH:MM times (default 06:00), SYNC_TIMEZONE (default Asia/Jakarta); SYNC_DAILY_AT=off turns it off.
const AUTO_RAW = String(process.env.SYNC_DAILY_AT || '06:00').trim();
const AUTO = /^(off|no|false|0)$/i.test(AUTO_RAW) ? [] : AUTO_RAW.split(',').map((t) => t.trim().match(/^(\d{1,2}):(\d{2})$/)).filter(Boolean).map((m) => String(+m[1]).padStart(2, '0') + ':' + m[2]);
const AUTO_TZ = process.env.SYNC_TIMEZONE || 'Asia/Jakarta';
let autoLast = '';
function localNow() {
  try {
    const f = new Intl.DateTimeFormat('en-CA', { timeZone: AUTO_TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const p = Object.fromEntries(f.formatToParts(new Date()).map((x) => [x.type, x.value]));
    return { day: p.year + '-' + p.month + '-' + p.day, hm: p.hour + ':' + p.minute };
  } catch (e) { const d = new Date().toISOString(); return { day: d.slice(0, 10), hm: d.slice(11, 16) }; }
}
function lastSyncAt() { try { return Date.parse(JSON.parse(fs.readFileSync(path.join(L.OUT_DIR, '_sync.json'), 'utf8')).updated_at) || 0; } catch (e) { return 0; } }
function autoRun(why) {
  if (!G.authMode()) return; // nothing to sync until Google is connected
  if (runSync(false)) console.log('[auto-sync] started (' + why + ')');
}
if (AUTO.length && process.env.NODE_ENV !== 'test') {
  setInterval(() => {
    const n = localNow(); const key = n.day + ' ' + n.hm;
    if (AUTO.includes(n.hm) && autoLast !== key) { autoLast = key; autoRun('daily ' + n.hm + ' ' + AUTO_TZ); }
  }, 20000).unref();
  // After a redeploy: catch up if the last sync is more than a day old.
  setTimeout(() => { if (Date.now() - lastSyncAt() > 24 * 3600 * 1000) autoRun('catch-up after start'); }, 90000).unref();
}

async function handle(req, res, url) {
  if (!KEY) return page(res, 'Setup off', '<h1>Setup is turned off</h1><p>Set GOOGLE_SETUP_KEY in Coolify to a long random value and redeploy, then open /setup/google?key=&lt;that value&gt;.</p>', 404);
  const p = url.pathname;
  if (p === '/setup/google/callback') {
    const state = url.searchParams.get('state'); const s = states.get(state); states.delete(state);
    if (!s || s.exp < Date.now()) return page(res, 'Sign-in expired', '<h1>That sign-in link expired</h1><p>Go back to the setup page and click Sign in with Google again.</p>', 400);
    if (url.searchParams.get('error')) return statusPage(req, res, { bad: true, text: 'Google sign-in was cancelled: ' + url.searchParams.get('error') });
    const c = G.oauthClient();
    const r = await fetch(G.TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: url.searchParams.get('code') || '', client_id: c.id, client_secret: c.secret, redirect_uri: redirectUri(req) }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.refresh_token) return statusPage(req, res, { bad: true, text: 'Google did not return a long-term sign-in (' + (j.error_description || j.error || 'no refresh token') + '). Click Disconnect if shown, then sign in again.' });
    let email = ''; try { email = JSON.parse(Buffer.from(String(j.id_token).split('.')[1], 'base64url').toString()).email || ''; } catch (e) { /* no id token */ }
    const scopes = String(j.scope || '');
    if (!scopes.includes('webmasters.readonly') || !scopes.includes('analytics.readonly') || !scopes.includes('spreadsheets.readonly') || !scopes.includes('drive.file')) return statusPage(req, res, { bad: true, text: 'Sign-in saved nothing: please tick every permission on Google\'s screen (Search Console, Analytics and Google Sheets read-only, and access to the files this app creates).' });
    G.saveLogin({ refresh_token: j.refresh_token, email, scope: scopes, saved_at: new Date().toISOString() });
    res.writeHead(303, { Location: '/setup/google?key=' + encodeURIComponent(KEY) + '&done=1', 'Cache-Control': 'no-store' }); return res.end();
  }
  // Everything else needs the setup key (query for GET, form field for POST).
  const body = req.method === 'POST' ? await readBody(req) : null;
  const given = (body && body.get('key')) || url.searchParams.get('key') || '';
  if (!same(given, KEY)) return page(res, 'Not allowed', '<h1>Not allowed</h1><p>The setup key is missing or wrong.</p>', 403);
  if (p === '/setup/google' && req.method === 'GET') return statusPage(req, res, url.searchParams.get('done') ? { text: 'Signed in. Now click "Run sync now" (the first run downloads about 16 months and can take several minutes).' } : null);
  if (p === '/setup/google/start') {
    const c = G.oauthClient(); if (!c) return statusPage(req, res, { bad: true, text: 'GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET are not set.' });
    const state = crypto.randomBytes(24).toString('hex'); states.set(state, { exp: Date.now() + 10 * 60e3 });
    const q = new URLSearchParams({ client_id: c.id, redirect_uri: redirectUri(req), response_type: 'code', scope: G.SCOPES.join(' '), access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state });
    res.writeHead(302, { Location: 'https://accounts.google.com/o/oauth2/v2/auth?' + q, 'Cache-Control': 'no-store' }); return res.end();
  }
  if (p === '/setup/google/sync' && req.method === 'POST') {
    const started = runSync(body.get('full') === '1');
    return statusPage(req, res, started ? { text: 'Sync started. Click Refresh to follow the log. With DataForSEO on, the run waits for its rank checks (usually 5–20 minutes).' } : { bad: true, text: 'A sync is already running.' });
  }
  if (p === '/setup/google/disconnect' && req.method === 'POST') {
    try { fs.unlinkSync(G.TOKEN_FILE); } catch (e) { /* already gone */ }
    return statusPage(req, res, { text: 'Disconnected. The saved Google sign-in was deleted from the server.' });
  }
  return page(res, 'Not found', '<h1>Not found</h1>', 404);
}
module.exports = { handle };
