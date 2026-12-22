'use strict';
// Google Search Console → site_daily (GSC columns), gsc_page_daily.json, gsc_query_page_daily.json
const fs = require('fs');
const path = require('path');
const L = require('./lib');
const { postJSON } = require('./google');
const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const CACHE = path.join(L.STORAGE_DIR, 'sync-cache');

function settings(full) {
  const site = L.env('GSC_SITE_URL', '');
  if (!site) throw new Error('Set GSC_SITE_URL, e.g. sc-domain:g2g.com or https://www.g2g.com/');
  const end = L.addDays(L.today(), -L.int('GSC_LAG_DAYS', 2));
  const start = L.addDays(end, -(L.int('SYNC_HISTORY_DAYS', 486) - 1));
  return { site, end, start, full, refresh: L.int('SYNC_REFRESH_DAYS', 7), topQ: L.int('GSC_TOP_QUERIES_PER_PAGE', 50), type: L.env('GSC_SEARCH_TYPE', 'web') };
}
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function pageRegex(paths) {
  const host = new URL(L.env('SITE_ORIGIN', 'https://www.g2g.com')).hostname.replace(/^www\./, '');
  return '^https?://(www\\.)?' + escRe(host) + '(' + paths.map(escRe).join('|') + ')/?$';
}
async function query(S, body) {
  const url = 'https://www.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(S.site) + '/searchAnalytics/query';
  const rows = []; const limit = 25000;
  for (let startRow = 0; ; startRow += limit) {
    const j = await postJSON(url, { type: S.type, dataState: L.env('GSC_DATA_STATE', 'final'), rowLimit: limit, startRow, ...body }, SCOPE);
    const r = j.rows || []; rows.push(...r);
    if (r.length < limit) return rows;
  }
}
// Fetch window: everything on the first run (or --full), else the last SYNC_REFRESH_DAYS days, since GSC revises recent days.
function fetchStart(S, synced) { if (S.full || !synced) return S.start; const s = L.addDays(S.end, -(S.refresh - 1)); return s > S.start ? s : S.start; }

async function syncSite(S) {
  const f = path.join(CACHE, 'gsc_site.json'); const had = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
  const from = fetchStart(S, had); L.log('GSC site totals', from, '→', S.end);
  const rows = await query(S, { startDate: from, endDate: S.end, dimensions: ['date'] });
  const byDate = new Map(rows.map((r) => [r.keys[0], { clicks: r.clicks, impressions: r.impressions, position: Math.round(r.position * 100) / 100 }]));
  const fresh = new Map([['site', { keyFields: { key: 'site' }, window: L.dateRange(from, S.end), byDate }]]);
  const out = L.mergeColumnar(had, fresh, { keys: ['key'], metrics: ['clicks', 'impressions', 'position'], start: S.start, end: S.end, fill: { clicks: 0, impressions: 0, position: null } });
  fs.mkdirSync(CACHE, { recursive: true }); fs.writeFileSync(f, JSON.stringify(out));
}

// All /categories/ pages of the site except /offer/ pages (the URL filter is GSC_PAGE_INCLUDE / GSC_PAGE_EXCLUDE).
function pageFilters() {
  const host = new URL(L.env('SITE_ORIGIN', 'https://www.g2g.com')).hostname.replace(/^www\./, '');
  const inc = L.env('GSC_PAGE_INCLUDE', '/categories/'), exc = L.env('GSC_PAGE_EXCLUDE', '/offer/');
  const f = [{ dimension: 'page', operator: 'includingRegex', expression: '^https?://(www\\.)?' + escRe(host) + escRe(inc) }];
  if (exc) f.push({ dimension: 'page', operator: 'excludingRegex', expression: escRe(exc) });
  return f;
}
// Run async jobs a few at a time.
async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } })); }

async function syncPages(S, mustPages) {
  const name = 'gsc_page_daily.json'; const had = L.readSynced(name);
  const from = fetchStart(S, had); const win = L.dateRange(from, S.end);
  const maxPages = L.int('KEYPAGES_MAX_PAGES', 1000);
  // Which pages: the top KEYPAGES_MAX_PAGES by clicks over the whole history, plus every tier-list URL.
  const tot = await query(S, { startDate: S.start, endDate: S.end, dimensions: ['page'], dimensionFilterGroups: [{ filters: pageFilters() }] });
  const byPath = new Map();
  for (const r of tot) { const p = L.toPath(r.keys[0]); byPath.set(p, (byPath.get(p) || 0) + r.clicks); }
  const keep = new Set([...byPath].sort((a, b) => b[1] - a[1]).slice(0, maxPages).map(([p]) => p));
  const exc = L.env('GSC_PAGE_EXCLUDE', '/offer/');
  for (const p of mustPages) if (!exc || !p.includes(exc)) keep.add(p);
  L.log('GSC category pages:', byPath.size, 'found, keeping', keep.size, '·', from, '→', S.end);
  const fresh = new Map();
  for (const p of keep) fresh.set(p, { keyFields: { page: p }, window: win, byDate: new Map() });
  const acc = new Map(); // the same path can come back with a trailing slash or a query string: add them up
  for (const [a, b] of L.windows(from, S.end, 31)) {
    const rows = await query(S, { startDate: a, endDate: b, dimensions: ['date', 'page'], dimensionFilterGroups: [{ filters: pageFilters() }] });
    for (const r of rows) {
      const p = L.toPath(r.keys[1]); if (!fresh.has(p)) continue;
      const k = p + '|' + r.keys[0]; const x = acc.get(k) || { p, d: r.keys[0], c: 0, i: 0, pw: 0 };
      x.c += r.clicks; x.i += r.impressions; x.pw += r.position * Math.max(1, r.impressions); acc.set(k, x);
    }
  }
  for (const x of acc.values()) fresh.get(x.p).byDate.set(x.d, { clicks: x.c, impressions: x.i, position: Math.round((x.pw / Math.max(1, x.i)) * 10) / 10 });
  const out = L.mergeColumnar(had, fresh, { keys: ['page'], metrics: ['clicks', 'impressions', 'position'], start: S.start, end: S.end, fill: { clicks: 0, impressions: 0, position: null } });
  // Keep only the pages chosen this run, so the file doesn't grow without limit.
  out.series = out.series.filter((x) => keep.has(x.page));
  out.meta = [{ label: 'Source', value: 'Google Search Console API, ' + S.site + ': ' + L.env('GSC_PAGE_INCLUDE', '/categories/') + ' pages' + (exc ? ' except ' + exc : '') + ', top ' + maxPages + ' by clicks + tier-list URLs' }, { label: 'Synced', value: new Date().toISOString() }];
  L.writeData(name, JSON.stringify(out));
}

async function syncQueryPages(S, mainPairs) {
  const name = 'gsc_query_page_daily.json'; const had = L.readSynced(name);
  const from = fetchStart(S, had); const win = L.dateRange(from, S.end);
  const maxPairs = L.int('KEYWORDS_MAX_PAIRS', 1000);
  // Which pairs: the site's top KEYWORDS_MAX_PAIRS keyword + URL pairs by clicks over the last 90 days, plus every Main Keyword on its URL.
  const top = await query(S, { startDate: L.addDays(S.end, -89), endDate: S.end, dimensions: ['query', 'page'], rowLimit: Math.min(25000, maxPairs * 2) });
  const pairs = new Map(); // page → Set(query)
  const add = (q, p) => { if (!pairs.has(p)) pairs.set(p, new Set()); pairs.get(p).add(q); };
  let n = 0; const seen = new Set();
  for (const r of top) { const p = L.toPath(r.keys[1]); const k = r.keys[0] + '|' + p; if (seen.has(k)) continue; seen.add(k); if (n >= maxPairs) break; add(r.keys[0], p); n++; }
  for (const [p, kws] of mainPairs) for (const k of kws) add(k.toLowerCase(), p);
  const pages = [...pairs.keys()]; const total = pages.reduce((a, p) => a + pairs.get(p).size, 0);
  L.log('GSC keywords:', total, 'keyword + URL pairs on', pages.length, 'URLs ·', from, '→', S.end);
  const fresh = new Map();
  for (const [p, qs] of pairs) for (const q of qs) fresh.set(q + '\u0001' + p, { keyFields: { query: q, page: p }, window: win, byDate: new Map() });
  const acc = new Map(); let done = 0;
  await pool(pages, L.int('GSC_PARALLEL', 4), async (p) => {
    const qs = [...pairs.get(p)];
    for (let i = 0; i < qs.length; i += 40) { // keep each query filter short
      const part = qs.slice(i, i + 40);
      const rows = await query(S, { startDate: from, endDate: S.end, dimensions: ['date', 'query', 'page'], dimensionFilterGroups: [{ filters: [
        { dimension: 'page', operator: 'includingRegex', expression: pageRegex([p]) },
        { dimension: 'query', operator: 'includingRegex', expression: '^(' + part.map(escRe).join('|') + ')$' }] }] });
      for (const r of rows) {
        const k = r.keys[1] + '\u0001' + p; if (!fresh.has(k)) continue;
        const kk = k + '|' + r.keys[0]; const a = acc.get(kk) || { k, d: r.keys[0], c: 0, i: 0, pw: 0 };
        a.c += r.clicks; a.i += r.impressions; a.pw += r.position * Math.max(1, r.impressions); acc.set(kk, a);
      }
    }
    if (++done % 100 === 0) L.log('  …', done, 'of', pages.length, 'URLs');
  });
  for (const a of acc.values()) fresh.get(a.k).byDate.set(a.d, { clicks: a.c, impressions: a.i, position: Math.round((a.pw / Math.max(1, a.i)) * 10) / 10 });
  const out = L.mergeColumnar(had, fresh, { keys: ['query', 'page'], metrics: ['impressions', 'clicks', 'position'], start: S.start, end: S.end, fill: { impressions: 0, clicks: 0, position: null } });
  out.series = out.series.filter((x) => fresh.has(x.query + '\u0001' + x.page));
  out.meta = [{ label: 'Source', value: 'Google Search Console API, ' + S.site + ': top ' + maxPairs + ' keyword + URL pairs by clicks (last 90 days) + every Main Keyword on its URL' }, { label: 'Synced', value: new Date().toISOString() }];
  L.writeData(name, JSON.stringify(out));
}

async function run({ full } = {}) {
  const S = settings(full);
  const pages = L.priorityPages(); // tier-list URLs → Main Keywords
  await syncSite(S);
  await syncPages(S, [...pages.keys()]);
  await syncQueryPages(S, pages);
  return { start: S.start, end: S.end };
}
module.exports = { run, CACHE };
