// G2G SEO dashboard server: serves the static dashboard and a small JSON store for
// saved filter presets (per browser) and shared findings / actions. No dependencies.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const setup = require('./setup');

const PORT = parseInt(process.env.PORT || '3000', 10);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const STORAGE_DIR = process.env.STORAGE_DIR || path.join(__dirname, 'storage');
const STORE_FILE = path.join(STORAGE_DIR, 'store.json');
const SYNCED_DIR = path.join(STORAGE_DIR, 'data');
const AUTH_USER = process.env.BASIC_AUTH_USER || '';
const AUTH_PASS = process.env.BASIC_AUTH_PASSWORD || '';
const READ_ONLY = /^(1|true|yes)$/i.test(process.env.READ_ONLY || '');

const MIME = { '.woff2': 'font/woff2', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'self'",
};

// ---------- store
fs.mkdirSync(STORAGE_DIR, { recursive: true });
let store = {};
try { store = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8')); } catch (e) { store = {}; }
let writing = Promise.resolve();
function persist() {
  const snapshot = JSON.stringify(store, null, 1);
  writing = writing.then(() => new Promise((res) => {
    const tmp = STORE_FILE + '.' + process.pid + '.tmp';
    fs.writeFile(tmp, snapshot, (err) => {
      if (err) { console.error('store write failed', err); return res(); }
      fs.rename(tmp, STORE_FILE, (err2) => { if (err2) console.error('store rename failed', err2); res(); });
    });
  }));
  return writing;
}
const SEG = /^[A-Za-z0-9_.~:@+-]{1,128}$/;
// Allowed collections: each browser's presets, the shared findings / actions, and backlink edits / manual backlinks.
const COLLECTIONS = [/^data\/users\/[A-Za-z0-9_-]{1,64}\/seo\/presets$/, /^data\/team\/seo_findings$/, /^data\/team\/seo_actions$/, /^data\/team\/backlink_edits$/, /^data\/team\/manual_backlinks$/, /^data\/team\/action_edits$/, /^data\/team\/technical_edits$/];
function splitPath(p, wantDoc) {
  if (typeof p !== 'string') return null;
  const parts = p.split('/');
  if (!parts.every((s) => SEG.test(s))) return null;
  const col = wantDoc ? parts.slice(0, -1).join('/') : parts.join('/');
  if (!COLLECTIONS.some((re) => re.test(col))) return null;
  return { col, doc: wantDoc ? parts[parts.length - 1] : null };
}
function clean(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
  const out = {};
  for (const [k, v] of Object.entries(d)) {
    if (!/^[A-Za-z0-9_]{1,64}$/.test(k)) continue;
    if (v === null || typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string') out[k] = v.slice(0, 5000);
  }
  return out;
}

// ---------- helpers
function send(res, code, body, headers = {}) {
  res.writeHead(code, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}
function json(res, code, obj) { send(res, code, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); }
function authorized(req) {
  if (!AUTH_USER || !AUTH_PASS) return true;
  const h = req.headers.authorization || '';
  if (!h.startsWith('Basic ')) return false;
  const [u, ...rest] = Buffer.from(h.slice(6), 'base64').toString().split(':');
  const p = rest.join(':');
  const eq = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
  return eq(u, AUTH_USER) && eq(p, AUTH_PASS);
}
function readBody(req, limit = 65536) {
  return new Promise((res, rej) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { rej(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => res(Buffer.concat(chunks).toString('utf8')));
    req.on('error', rej);
  });
}

async function handleStore(req, res, url) {
  if (req.method === 'GET') {
    const sp = splitPath(url.searchParams.get('path'), false);
    if (!sp) return json(res, 400, { error: 'bad path' });
    const coll = store[sp.col] || {};
    return json(res, 200, { rows: Object.entries(coll).map(([id, d]) => ({ id, ...d })) });
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });
  if (READ_ONLY) return json(res, 403, { error: 'read only' });
  let body;
  try { body = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { error: 'bad body' }); }
  const { op } = body;
  if (op === 'add') {
    const sp = splitPath(body.path, false); const d = clean(body.data);
    if (!sp || !d) return json(res, 400, { error: 'bad request' });
    const id = crypto.randomBytes(8).toString('hex');
    (store[sp.col] = store[sp.col] || {})[id] = d;
    await persist(); return json(res, 200, { id });
  }
  const sp = splitPath(body.path, true);
  if (!sp) return json(res, 400, { error: 'bad path' });
  const coll = (store[sp.col] = store[sp.col] || {});
  if (op === 'set') { const d = clean(body.data); if (!d) return json(res, 400, { error: 'bad data' }); coll[sp.doc] = d; }
  else if (op === 'update') { const d = clean(body.data); if (!d) return json(res, 400, { error: 'bad data' }); if (!coll[sp.doc]) return json(res, 404, { error: 'not found' }); coll[sp.doc] = { ...coll[sp.doc], ...d }; }
  else if (op === 'delete') { delete coll[sp.doc]; }
  else return json(res, 400, { error: 'bad op' });
  await persist(); return json(res, 200, { ok: true });
}

function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  let file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, 'Forbidden');
  // Data synced from GSC / GA4 (storage/data) is served in place of the sample file of the same name.
  if (rel.startsWith('/data/')) {
    const synced = path.normalize(path.join(SYNCED_DIR, rel.slice('/data/'.length)));
    if (synced.startsWith(SYNCED_DIR + path.sep) && fs.existsSync(synced) && fs.statSync(synced).isFile()) file = synced;
  }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
    const ext = path.extname(file).toLowerCase();
    // Only the bundled library (vendor/) is cached; the dashboard's own files and data are re-checked on every load,
    // so a redeploy shows at once. The ETag makes an unchanged file a cheap 304.
    const cache = rel.startsWith('/vendor/') || rel.startsWith('/fonts/') ? 'public, max-age=86400' : 'no-cache';
    const etag = 'W/"' + st.size.toString(36) + '-' + Math.floor(st.mtimeMs).toString(36) + '"';
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag, 'Cache-Control': cache, Vary: 'Accept-Encoding' }); return res.end(); }
    // Text files are sent gzip-compressed when the browser accepts it (the data files shrink about 5–10×).
    const gzip = /\.(json|csv|js|html|css|txt|svg)$/.test(ext) && st.size > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    const headers = { ...SECURITY_HEADERS, 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': cache, ETag: etag, Vary: 'Accept-Encoding' };
    if (gzip) headers['Content-Encoding'] = 'gzip'; else headers['Content-Length'] = st.size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(file);
    if (gzip) stream.pipe(zlib.createGzip({ level: 6 })).pipe(res); else stream.pipe(res);
  });
}

// ---------- Weekly Snapshot: published report pages + Refresh data
// "Create Report Page" stores a frozen HTML copy of the Weekly Snapshot at /reports/<slug>, open to anyone with the link.
const REPORTS_DIR = path.join(STORAGE_DIR, 'reports');
const REPORTS_INDEX = path.join(REPORTS_DIR, 'index.json');
const SLUG = /^[a-z0-9][a-z0-9-]{0,60}$/;
const readReports = () => { try { return JSON.parse(fs.readFileSync(REPORTS_INDEX, 'utf8')); } catch (e) { return []; } };
const REPORT_CSP = "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
// The page is built by the dashboard; scripts, event handlers and javascript: links are removed anyway before it is published.
const sanitize = (html) => String(html)
  .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '').replace(/<script\b[^>]*>/gi, '')
  .replace(/<(iframe|object|embed|form|base|meta\s+http-equiv)\b[\s\S]*?>/gi, '')
  .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  .replace(/(href|src|xlink:href)\s*=\s*("|')\s*javascript:[^"']*\2/gi, '$1="#"');
function servePublicReport(req, res, slug, print) {
  if (!SLUG.test(slug)) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
  // /reports/<slug>/print = the A4 print layout saved with the report (older reports fall back to the page itself).
  const printFile = path.join(REPORTS_DIR, slug + '.print.html');
  const file = print && fs.existsSync(printFile) ? printFile : path.join(REPORTS_DIR, slug + '.html');
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, 'Report not found', { 'Content-Type': 'text/plain; charset=utf-8' });
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Security-Policy': REPORT_CSP, 'X-Frame-Options': 'SAMEORIGIN', 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Robots-Tag': 'noindex, nofollow' });
    res.end(buf);
  });
}
async function handleReports(req, res, url) {
  if (req.method === 'GET') return json(res, 200, { reports: readReports() });
  if (READ_ONLY) return json(res, 403, { error: 'read only' });
  if (req.method === 'DELETE') {
    const slug = url.searchParams.get('slug') || '';
    if (!SLUG.test(slug)) return json(res, 400, { error: 'bad slug' });
    fs.rmSync(path.join(REPORTS_DIR, slug + '.html'), { force: true }); fs.rmSync(path.join(REPORTS_DIR, slug + '.print.html'), { force: true });
    fs.writeFileSync(REPORTS_INDEX, JSON.stringify(readReports().filter((r) => r.slug !== slug), null, 1));
    return json(res, 200, { ok: true });
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });
  let body;
  try { body = JSON.parse(await readBody(req, 6 * 1024 * 1024)); } catch (e) { return json(res, 400, { error: 'bad body' }); }
  const slug = String(body.slug || '').toLowerCase();
  if (!SLUG.test(slug) || typeof body.html !== 'string' || body.html.length < 100) return json(res, 400, { error: 'bad request' });
  fs.mkdirSync(REPORTS_DIR, { recursive: true });
  const tmp = path.join(REPORTS_DIR, slug + '.html.tmp');
  fs.writeFileSync(tmp, sanitize(body.html)); fs.renameSync(tmp, path.join(REPORTS_DIR, slug + '.html'));
  if (typeof body.print_html === 'string' && body.print_html.length > 100) fs.writeFileSync(path.join(REPORTS_DIR, slug + '.print.html'), sanitize(body.print_html));
  const entry = { slug, title: String(body.title || slug).slice(0, 200), week: String(body.week || '').slice(0, 100), published_at: new Date().toISOString() };
  fs.writeFileSync(REPORTS_INDEX, JSON.stringify([entry].concat(readReports().filter((r) => r.slug !== slug)), null, 1));
  return json(res, 200, { ok: true, url: '/reports/' + slug, report: entry });
}
// "Refresh data" re-runs the Weekly Snapshot part of the sync (one run at a time).
// It runs in the background: POST starts it and answers straight away, and the page asks GET for progress.
// (Waiting for the whole sync inside one request made Coolify's proxy give up with HTTP 504.)
let refreshJob = null;   // { started_at } while running
let refreshLast = null;  // { ok, finished_at, snapshot, log } of the last finished run
function snapshotStatus() { try { return JSON.parse(fs.readFileSync(path.join(SYNCED_DIR, '_sync.json'), 'utf8')).sources.snapshot; } catch (e) { return null; } }
function handleRefresh(req, res) {
  if (req.method === 'GET') return json(res, 200, { running: !!refreshJob, started_at: refreshJob && refreshJob.started_at, last: refreshLast });
  if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });
  if (READ_ONLY) return json(res, 403, { error: 'read only' });
  if (!require('./sync/snapshot').configured()) return json(res, 400, { error: 'The Weekly Snapshot sync is not set up: add GSC_SITE_URL and GA4_PROPERTY_ID in Coolify.' });
  if (!refreshJob) {
    refreshJob = { started_at: new Date().toISOString() };
    const child = require('child_process').spawn(process.execPath, [path.join(__dirname, 'sync', 'run-all.js'), 'snapshot'], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; const keep = (c) => { out = (out + c).slice(-4000); };
    child.stdout.on('data', keep); child.stderr.on('data', keep);
    const timer = setTimeout(() => child.kill('SIGTERM'), 20 * 60 * 1000);
    const finish = (code, err) => {
      clearTimeout(timer); if (!refreshJob) return;
      const ok = code === 0 && !err;
      refreshLast = { ok, started_at: refreshJob.started_at, finished_at: new Date().toISOString(), snapshot: snapshotStatus(), log: ok ? undefined : (err ? String(err.message || err) : out.split('\n').filter(Boolean).slice(-3).join('\n')) };
      refreshJob = null;
    };
    child.on('error', (e) => finish(1, e));
    child.on('close', (code) => finish(code));
  }
  return json(res, 202, { running: true, started_at: refreshJob.started_at });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/healthz') return send(res, 200, 'ok', { 'Content-Type': 'text/plain' });
  // Published Weekly Snapshot pages (and the fonts they use) open without signing in.
  const rep = url.pathname.match(/^\/reports\/([^/]+)(\/print)?\/?$/);
  if (rep && (req.method === 'GET' || req.method === 'HEAD')) return servePublicReport(req, res, decodeURIComponent(rep[1]).toLowerCase(), !!rep[2]);
  if (url.pathname.startsWith('/fonts/') && (req.method === 'GET' || req.method === 'HEAD')) return serveStatic(req, res, url);
  if (!authorized(req)) return send(res, 401, 'Authentication required', { 'WWW-Authenticate': 'Basic realm="G2G SEO Dashboard", charset="UTF-8"', 'Content-Type': 'text/plain' });
  try {
    if (url.pathname === '/setup/google' || url.pathname.startsWith('/setup/google/')) return await setup.handle(req, res, url);
    if (url.pathname === '/api/store') return await handleStore(req, res, url);
    if (url.pathname === '/api/reports') return await handleReports(req, res, url);
    if (url.pathname === '/api/refresh') return handleRefresh(req, res);
    return serveStatic(req, res, url);
  } catch (e) {
    console.error(e); return json(res, 500, { error: 'server error' });
  }
});
server.listen(PORT, HOST, () => console.log(`G2G SEO dashboard on http://${HOST}:${PORT}` + (AUTH_USER ? ' (basic auth on)' : ' (no auth: set BASIC_AUTH_USER and BASIC_AUTH_PASSWORD)')));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { server.close(); writing.then(() => process.exit(0)); });
