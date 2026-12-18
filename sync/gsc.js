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
    const j = await postJSON(url, { type: S.type, dataState: 'final', rowLimit: limit, startRow, ...body }, SCOPE);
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

async function syncPages(S, pages) {
  const name = 'gsc_page_daily.json'; const had = L.readSynced(name);
  const from = fetchStart(S, had); L.log('GSC priority pages', pages.length, from, '→', S.end);
  const fresh = new Map(); const win = L.dateRange(from, S.end);
  for (const p of pages) fresh.set(p, { keyFields: { page: p }, window: win, byDate: new Map() });
  const rows = await query(S, { startDate: from, endDate: S.end, dimensions: ['date', 'page'], dimensionFilterGroups: [{ filters: [{ dimension: 'page', operator: 'includingRegex', expression: pageRegex(pages) }] }] });
  const acc = new Map(); // a page can come back with and without a trailing slash: add them up
  for (const r of rows) {
    const p = L.toPath(r.keys[1]); if (!fresh.has(p)) continue;
    const k = p + '|' + r.keys[0]; const a = acc.get(k) || { p, d: r.keys[0], c: 0, i: 0, pw: 0 };
    a.c += r.clicks; a.i += r.impressions; a.pw += r.position * Math.max(1, r.impressions); acc.set(k, a);
  }
  for (const a of acc.values()) fresh.get(a.p).byDate.set(a.d, { clicks: a.c, impressions: a.i, position: Math.round((a.pw / Math.max(1, a.i)) * 10) / 10 });
  const out = L.mergeColumnar(had, fresh, { keys: ['page'], metrics: ['clicks', 'impressions', 'position'], start: S.start, end: S.end, fill: { clicks: 0, impressions: 0, position: null } });
  out.meta = [{ label: 'Source', value: 'Google Search Console API, ' + S.site + ', search type ' + S.type }, { label: 'Synced', value: new Date().toISOString() }];
  L.writeData(name, JSON.stringify(out));
}

async function syncQueryPages(S, pages) {
  const name = 'gsc_query_page_daily.json'; const had = L.readSynced(name);
  const from = fetchStart(S, had); const win = L.dateRange(from, S.end);
  const selStart = L.addDays(S.end, -89);
  const fresh = new Map();
  for (const [p, mainKws] of pages) {
    // Pick the queries to track for this URL: its Main Keywords plus its top queries by clicks over the last 90 days.
    const top = await query(S, { startDate: selStart, endDate: S.end, dimensions: ['query'], rowLimit: S.topQ, dimensionFilterGroups: [{ filters: [{ dimension: 'page', operator: 'includingRegex', expression: pageRegex([p]) }] }] });
    const qs = [...new Set(mainKws.map((k) => k.toLowerCase()).concat(top.slice(0, S.topQ).map((r) => r.keys[0])))];
    if (!qs.length) continue;
    L.log('GSC queries for', p, '(' + qs.length + ')', from, '→', S.end);
    for (const q of qs) fresh.set(q + '\u0001' + p, { keyFields: { query: q, page: p }, window: win, byDate: new Map() });
    const acc = new Map();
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
    for (const a of acc.values()) fresh.get(a.k).byDate.set(a.d, { clicks: a.c, impressions: a.i, position: Math.round((a.pw / Math.max(1, a.i)) * 10) / 10 });
  }
  const out = L.mergeColumnar(had, fresh, { keys: ['query', 'page'], metrics: ['impressions', 'clicks', 'position'], start: S.start, end: S.end, fill: { impressions: 0, clicks: 0, position: null } });
  out.meta = [{ label: 'Source', value: 'Google Search Console API, ' + S.site + ': Main Keywords + top ' + S.topQ + ' queries per priority URL (last 90 days)' }, { label: 'Synced', value: new Date().toISOString() }];
  L.writeData(name, JSON.stringify(out));
}

async function run({ full } = {}) {
  const S = settings(full);
  const pages = L.priorityPages();
  if (!pages.size) throw new Error('main_keyword_assignments.csv lists no landing pages.');
  await syncSite(S);
  await syncPages(S, [...pages.keys()]);
  await syncQueryPages(S, pages);
  return { start: S.start, end: S.end };
}
module.exports = { run, CACHE };
