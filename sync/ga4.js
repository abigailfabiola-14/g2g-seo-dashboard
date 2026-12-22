'use strict';
// GA4 → site_daily (revenue column), ga4_landing_revenue_daily.json, ga4_partner_referrals_daily.json, ga4_ai_referrals_daily.json
const fs = require('fs');
const path = require('path');
const L = require('./lib');
const { postJSON } = require('./google');
const SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
const CACHE = path.join(L.STORAGE_DIR, 'sync-cache');

function settings(full) {
  const prop = L.env('GA4_PROPERTY_ID', '').replace(/^properties\//, '');
  if (!/^\d+$/.test(prop)) throw new Error('Set GA4_PROPERTY_ID to the numeric GA4 property ID, e.g. 123456789');
  const end = L.addDays(L.today(), -L.int('GA4_LAG_DAYS', 1));
  const start = L.addDays(end, -(L.int('SYNC_HISTORY_DAYS', 486) - 1));
  return { prop, end, start, full, refresh: L.int('SYNC_REFRESH_DAYS', 7), channel: L.env('GA4_ORGANIC_CHANNEL', 'Organic Search'), channelDim: L.env('GA4_CHANNEL_DIMENSION', 'sessionDefaultChannelGroup'), metric: L.env('GA4_REVENUE_METRIC', 'totalRevenue'), topN: L.int('GA4_TOP_LANDING_PAGES', 300), src: L.env('PARTNER_SOURCE', ''), med: L.env('PARTNER_MEDIUM', 'pb') };
}
const exact = (fieldName, value) => ({ filter: { fieldName, stringFilter: { matchType: 'EXACT', value } } });
const gaDate = (s) => s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8);
async function report(S, body) {
  const url = 'https://analyticsdata.googleapis.com/v1beta/properties/' + S.prop + ':runReport';
  const out = []; const limit = 100000;
  for (let offset = 0; ; offset += limit) {
    const j = await postJSON(url, { limit, offset, keepEmptyRows: false, ...body }, SCOPE);
    const rows = (j.rows || []).map((r) => ({ d: r.dimensionValues.map((v) => v.value), m: r.metricValues.map((v) => +v.value) }));
    out.push(...rows);
    if (!j.rowCount || offset + limit >= j.rowCount || !rows.length) return out;
  }
}
function fetchStart(S, synced) { if (S.full || !synced) return S.start; const s = L.addDays(S.end, -(S.refresh - 1)); return s > S.start ? s : S.start; }
const r2 = (v) => Math.round(v * 100) / 100;

async function syncSiteRevenue(S) {
  const f = path.join(CACHE, 'ga4_site.json'); const had = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
  const from = fetchStart(S, had); L.log('GA4 organic revenue by day', from, '→', S.end);
  const rows = await report(S, { dateRanges: [{ startDate: from, endDate: S.end }], dimensions: [{ name: 'date' }], metrics: [{ name: S.metric }], dimensionFilter: exact(S.channelDim, S.channel) });
  const byDate = new Map(rows.map((r) => [gaDate(r.d[0]), { revenue: r2(r.m[0]) }]));
  const out = L.mergeColumnar(had, new Map([['site', { keyFields: { key: 'site' }, window: L.dateRange(from, S.end), byDate }]]), { keys: ['key'], metrics: ['revenue'], start: S.start, end: S.end, fill: { revenue: 0 } });
  fs.mkdirSync(CACHE, { recursive: true }); fs.writeFileSync(f, JSON.stringify(out));
}

async function syncLanding(S) {
  const name = 'ga4_landing_revenue_daily.json'; const had = L.readSynced(name);
  const from = fetchStart(S, had);
  // The landing pages to keep: the top N by organic revenue over the whole history window.
  const top = await report(S, { dateRanges: [{ startDate: S.start, endDate: S.end }], dimensions: [{ name: 'landingPagePlusQueryString' }], metrics: [{ name: S.metric }], dimensionFilter: exact(S.channelDim, S.channel), orderBys: [{ metric: { metricName: S.metric }, desc: true }], limit: S.topN });
  const pages = top.slice(0, S.topN).filter((r) => r.m[0] > 0 && r.d[0] && r.d[0] !== '(not set)').map((r) => r.d[0]);
  L.log('GA4 landing pages', pages.length, from, '→', S.end);
  const fresh = new Map(); const win = L.dateRange(from, S.end);
  for (const p of pages) fresh.set(p, { keyFields: { landing_page_query: p }, window: win, byDate: new Map() });
  for (let i = 0; i < pages.length; i += 100) {
    const part = pages.slice(i, i + 100);
    const rows = await report(S, { dateRanges: [{ startDate: from, endDate: S.end }], dimensions: [{ name: 'date' }, { name: 'landingPagePlusQueryString' }], metrics: [{ name: S.metric }],
      dimensionFilter: { andGroup: { expressions: [exact(S.channelDim, S.channel), { filter: { fieldName: 'landingPagePlusQueryString', inListFilter: { values: part } } }] } } });
    for (const r of rows) { const f = fresh.get(r.d[1]); if (f) f.byDate.set(gaDate(r.d[0]), { revenue: r2(r.m[0]) }); }
  }
  const out = L.mergeColumnar(had, fresh, { keys: ['landing_page_query'], metrics: ['revenue'], start: S.start, end: S.end, fill: { revenue: 0 } });
  out.meta = [{ label: 'Source', value: 'GA4 Data API, property ' + S.prop + ': ' + S.metric + ', ' + S.channelDim + ' = ' + S.channel + ', top ' + S.topN + ' landing pages + query string' }, { label: 'Synced', value: new Date().toISOString() }];
  L.writeData(name, JSON.stringify(out));
}

async function syncPartner(S) {
  // Sessions with utm_medium=pb by landing page and utm_source (each placement uses its own utm_source, e.g. reddit).
  const name = 'ga4_partner_referrals_daily.json'; let had = L.readSynced(name);
  const filter = 'sessionMedium=' + S.med + (S.src ? ' AND sessionSource=' + S.src : '');
  try { const o = had && JSON.parse(had); if (o && (o.filter !== filter || (o.series[0] && !('source' in o.series[0])))) { had = null; L.log('GA4 referrals: filter or layout changed, downloading the full history again'); } } catch (e) { had = null; }
  const from = had ? fetchStart(S, had) : S.start; L.log('GA4 referrals (' + filter + ')', from, '→', S.end);
  const rows = await report(S, { dateRanges: [{ startDate: from, endDate: S.end }], dimensions: [{ name: 'date' }, { name: 'landingPage' }, { name: 'sessionSource' }], metrics: [{ name: 'sessions' }],
    dimensionFilter: S.src ? { andGroup: { expressions: [exact('sessionSource', S.src), exact('sessionMedium', S.med)] } } : exact('sessionMedium', S.med) });
  const fresh = new Map(); const win = L.dateRange(from, S.end);
  for (const r of rows) {
    if (!r.d[1] || r.d[1] === '(not set)') continue;
    const p = L.toPath(r.d[1]); const src = String(r.d[2] || '(not set)').toLowerCase(); const k = p + '\u0001' + src; let f = fresh.get(k);
    if (!f) { f = { keyFields: { landing_page: p, source: src }, window: win, byDate: new Map() }; fresh.set(k, f); }
    const d = gaDate(r.d[0]); const cur = f.byDate.get(d) || { sessions: 0 }; cur.sessions += r.m[0]; f.byDate.set(d, cur);
  }
  const out = L.mergeColumnar(had, fresh, { keys: ['landing_page', 'source'], metrics: ['sessions'], start: S.start, end: S.end, fill: { sessions: 0 } });
  out.filter = filter;
  out.meta = [{ label: 'Source', value: 'GA4 Data API, property ' + S.prop + ': sessions by landing page and session source (utm_source)' }, { label: 'Synced', value: new Date().toISOString() }];
  L.writeData(name, JSON.stringify(out));
}

// Sessions from AI assistants (ChatGPT, Perplexity, Gemini, Copilot, Claude…) per day and session source.
const AI_SOURCES_DEFAULT = 'chatgpt|openai|perplexity|gemini\\.google|bard\\.google|copilot|claude\\.ai|meta\\.ai|grok|deepseek|mistral|you\\.com|phind';
async function syncAiReferrals(S) {
  const name = 'ga4_ai_referrals_daily.json'; let had = L.readSynced(name);
  const rx = L.env('GA4_AI_SOURCE_REGEX', AI_SOURCES_DEFAULT);
  const filter = 'sessionSource matches /' + rx + '/i';
  try { const o = had && JSON.parse(had); if (o && o.filter !== filter) { had = null; L.log('GA4 AI referrals: source list changed, downloading the full history again'); } } catch (e) { had = null; }
  const from = had ? fetchStart(S, had) : S.start; L.log('GA4 AI referrals', from, '→', S.end);
  const rows = await report(S, { dateRanges: [{ startDate: from, endDate: S.end }], dimensions: [{ name: 'date' }, { name: 'sessionSource' }], metrics: [{ name: 'sessions' }, { name: 'totalUsers' }],
    dimensionFilter: { filter: { fieldName: 'sessionSource', stringFilter: { matchType: 'PARTIAL_REGEXP', value: rx, caseSensitive: false } } } });
  const fresh = new Map(); const win = L.dateRange(from, S.end);
  for (const r of rows) {
    const src = String(r.d[1] || '(not set)').toLowerCase(); let f = fresh.get(src);
    if (!f) { f = { keyFields: { source: src }, window: win, byDate: new Map() }; fresh.set(src, f); }
    const d = gaDate(r.d[0]); const cur = f.byDate.get(d) || { sessions: 0, users: 0 }; cur.sessions += r.m[0]; cur.users += r.m[1]; f.byDate.set(d, cur);
  }
  const out = L.mergeColumnar(had, fresh, { keys: ['source'], metrics: ['sessions', 'users'], start: S.start, end: S.end, fill: { sessions: 0, users: 0 } });
  out.filter = filter;
  out.meta = [{ label: 'Source', value: 'GA4 Data API, property ' + S.prop + ': sessions and users by session source from AI assistants' }, { label: 'Synced', value: new Date().toISOString() }];
  L.writeData(name, JSON.stringify(out));
}

async function run({ full } = {}) {
  const S = settings(full);
  await syncSiteRevenue(S);
  await syncLanding(S);
  await syncPartner(S);
  await syncAiReferrals(S);
  return { start: S.start, end: S.end };
}
module.exports = { run, CACHE };
