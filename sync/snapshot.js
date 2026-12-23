'use strict';
// Weekly Snapshot → weekly_brand_market.csv, weekly_ai_sources.csv
//   weekly_brand_market.csv  week_start, week_end, brand, market, organic_clicks (GSC, that country), organic_revenue (GA4 organic, that country)
//   weekly_ai_sources.csv    week_start, brand, source, users, revenue (GA4 sessions from AI assistants, latest two weeks)
//   weekly_segments.csv      brand, segment, category (which tier-list categories make the Main / Secondary market)
//   weekly_focus_products.csv OffGamers focus products (OG_Final Tier List tab) with their top US query and GSC position
// weekly_brand_market rows have a segment: all (whole site), main or secondary (only the tier-list product pages of
// that market's categories, matched by URL path with the locale prefix and sub-pages removed).
// Weeks run Thursday–Wednesday; the last 13 complete weeks are kept. Brands: G2G (GSC_SITE_URL, GA4_PROPERTY_ID) and,
// when set, OffGamers (OFFGAMERS_GSC_SITE_URL, OFFGAMERS_GA4_PROPERTY_ID). Markets: SNAPSHOT_MARKETS (default "US,ID").
const fs = require('fs');
const path = require('path');
const L = require('./lib');
const { postJSON, getJSON } = require('./google');
const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const GA_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const CACHE = path.join(L.STORAGE_DIR, 'sync-cache');
const ISO3 = { US: 'usa', ID: 'idn', GB: 'gbr', CA: 'can', AU: 'aus', DE: 'deu', FR: 'fra', PH: 'phl', MY: 'mys', SG: 'sgp', TH: 'tha', VN: 'vnm', BR: 'bra', IN: 'ind', JP: 'jpn', KR: 'kor', TW: 'twn', HK: 'hkg', MX: 'mex', ES: 'esp', IT: 'ita', NL: 'nld', PL: 'pol', TR: 'tur', SA: 'sau', AE: 'are', RU: 'rus', UA: 'ukr' };

function brands() {
  const b = [{ name: 'G2G', gsc: L.env('GSC_SITE_URL', ''), ga4: L.env('GA4_PROPERTY_ID', '') }];
  if (L.env('OFFGAMERS_GSC_SITE_URL', '') || L.env('OFFGAMERS_GA4_PROPERTY_ID', '')) b.push({ name: 'OffGamers', gsc: L.env('OFFGAMERS_GSC_SITE_URL', ''), ga4: L.env('OFFGAMERS_GA4_PROPERTY_ID', '') });
  return b.map((x) => ({ ...x, ga4: x.ga4.replace(/^properties\//, '') })).filter((x) => x.gsc || x.ga4);
}
const markets = () => L.env('SNAPSHOT_MARKETS', 'US,ID').split(/[\s,]+/).map((s) => s.trim().toUpperCase()).filter((s) => ISO3[s]);
const configured = () => brands().length > 0;

// Last 13 complete Thursday–Wednesday weeks, ending on or before the latest day both GSC and GA4 have.
function weeks() {
  const last = L.addDays(L.today(), -Math.max(L.int('GSC_LAG_DAYS', 2), L.int('GA4_LAG_DAYS', 1)));
  const dow = new Date(last + 'T00:00:00Z').getUTCDay(); // 3 = Wednesday
  const end = L.addDays(last, -((dow - 3 + 7) % 7));
  const out = []; for (let i = 12; i >= 0; i--) { const e = L.addDays(end, -7 * i); out.push({ start: L.addDays(e, -6), end: e }); }
  return out;
}
const weekOf = (W, d) => W.find((w) => d >= w.start && d <= w.end);

async function gscClicks(site, iso3, from, to) {
  const url = 'https://www.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(site) + '/searchAnalytics/query';
  const j = await postJSON(url, { startDate: from, endDate: to, dimensions: ['date'], type: L.env('GSC_SEARCH_TYPE', 'web'), dataState: L.env('GSC_DATA_STATE', 'final'), rowLimit: 1000,
    dimensionFilterGroups: [{ filters: [{ dimension: 'country', operator: 'equals', expression: iso3 }] }] }, GSC_SCOPE);
  return (j.rows || []).map((r) => ({ date: r.keys[0], clicks: r.clicks || 0 }));
}
async function ga4(prop, body) {
  const j = await postJSON('https://analyticsdata.googleapis.com/v1beta/properties/' + prop + ':runReport', { limit: 100000, keepEmptyRows: false, ...body }, GA_SCOPE);
  return (j.rows || []).map((r) => ({ d: r.dimensionValues.map((v) => v.value), m: r.metricValues.map((v) => +v.value) }));
}
const exact = (fieldName, value) => ({ filter: { fieldName, stringFilter: { matchType: 'EXACT', value } } });
const gaDate = (s) => s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8);
const AI_RX = 'chatgpt|openai|perplexity|gemini\\.google|bard\\.google|copilot|claude\\.ai|meta\\.ai|grok|deepseek|mistral|you\\.com|phind';
function aiLabel(src) {
  const s = String(src || '').toLowerCase();
  if (/chatgpt|openai/.test(s)) return 'ChatGPT'; if (/perplexity/.test(s)) return 'Perplexity'; if (/gemini|bard/.test(s)) return 'Gemini';
  if (/claude/.test(s)) return 'Claude'; if (/copilot/.test(s)) return 'Copilot'; if (/meta\.ai/.test(s)) return 'Meta AI'; if (/grok/.test(s)) return 'Grok';
  if (/deepseek/.test(s)) return 'DeepSeek'; if (/mistral/.test(s)) return 'Mistral';
  return s.replace(/^www\./, '').split('.')[0].replace(/^./, (c) => c.toUpperCase());
}

// ---------- Markets = groups of tier-list categories
const SEG_DEFAULT = {
  G2G: { main: 'Gift Cards, Top Up, Software & Apps (Account), Platform Engagement', secondary: 'Accounts, Item, Skin, Game Coins, Boosting' },
  OffGamers: { main: 'Payment Card, Games, Gift Cards, Software Category, Software, Telco', secondary: '' },
};
function segments(brand) {
  const key = brand.toUpperCase().replace(/\W/g, ''); const d = SEG_DEFAULT[brand] || { main: '', secondary: '' };
  const list = (v) => String(v).split(',').map((x) => x.trim()).filter(Boolean);
  return { main: list(L.env('SNAPSHOT_MAIN_' + key, d.main)), secondary: list(L.env('SNAPSHOT_SECONDARY_' + key, d.secondary)) };
}
const segOf = (brand, category) => { const S = segments(brand); const c = String(category || '').trim().toLowerCase(); return S.main.some((x) => x.toLowerCase() === c) ? 'main' : S.secondary.some((x) => x.toLowerCase() === c) ? 'secondary' : ''; };
// "/id/categories/wow-gold/offer/x?y" → "/categories/wow-gold"; "https://www.offgamers.com/my/product/x-gift-cards" → "/product/x-gift-cards"
function normPath(u) {
  let p = String(u || '').trim(); if (!p) return '';
  p = p.replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/)[0].toLowerCase();
  if (!p.startsWith('/')) p = '/' + p;
  p = p.replace(/^\/[a-z]{2}(?:-[a-z]{2,4})?(?=\/)/, '');
  const m = p.match(/^\/(categories|product)\/[^/]+/); if (m) return m[0];
  return p.replace(/\/+$/, '') || '/';
}
// Focus products per brand: G2G from the synced Final Tier List, OffGamers from the "OG_Final Tier List" tab.
function g2gProducts() {
  const t = L.readSynced('tier_list.csv'); if (!t) return [];
  return L.parseCSV(t).map((r) => ({ tier: r.tier, category: r.category, product: r.product, path: normPath(r.landing_page || r.url) })).filter((r) => r.path && r.path !== '/');
}
async function ogProducts() {
  const id = L.env('TIER_LIST_SHEET_ID', '').replace(/^.*\/d\/([^/]+).*$/, '$1'); if (!id) return [];
  const tab = L.env('OG_TIER_LIST_TAB', 'OG_Final Tier List');
  const j = await getJSON('https://sheets.googleapis.com/v4/spreadsheets/' + id + '/values/' + encodeURIComponent("'" + tab.replace(/'/g, "''") + "'") + '?valueRenderOption=FORMATTED_VALUE', SHEETS_SCOPE);
  const rows = j.values || []; const norm = (x) => String(x || '').trim().toLowerCase();
  const hr = rows.findIndex((r) => (r || []).map(norm).includes('category') && (r || []).map(norm).some((x) => x === 'url' || x === 'link'));
  if (hr < 0) throw new Error('"' + tab + '" tab: no header row with Category and URL.');
  const H = rows[hr].map(norm); const col = (...n) => { for (const x of n) { const i = H.indexOf(x); if (i >= 0) return i; } return -1; };
  const C = { tier: col('tier'), category: col('category'), product: col('product name', 'product'), url: col('url', 'link') };
  const out = []; const seen = new Set();
  for (const r of rows.slice(hr + 1)) {
    const g = (k) => (C[k] >= 0 ? String(r[C[k]] == null ? '' : r[C[k]]).trim() : '');
    if (!/^https?:\/\//i.test(g('url')) || !g('category')) continue; // "Temporarily Unavailable" etc.
    const path = normPath(g('url')); const key = g('category') + '|' + path; if (seen.has(key)) continue; seen.add(key);
    out.push({ tier: g('tier'), category: g('category'), product: g('product') || path, path });
  }
  return out;
}
async function gscRows(site, body) {
  const url = 'https://www.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(site) + '/searchAnalytics/query'; let all = [];
  for (let start = 0; start < 100000; start += 25000) {
    const j = await postJSON(url, { type: L.env('GSC_SEARCH_TYPE', 'web'), dataState: L.env('GSC_DATA_STATE', 'final'), rowLimit: 25000, startRow: start, ...body }, GSC_SCOPE);
    const rows = j.rows || []; all = all.concat(rows); if (rows.length < 25000) break;
  }
  return all;
}
const countryFilter = (iso3) => [{ filters: [{ dimension: 'country', operator: 'equals', expression: iso3 }] }];
// Market rows: clicks (GSC, by page) and organic revenue (GA4, by landing page) summed over that market's product pages.
async function segmentRows(B, W, M, products) {
  const seg = new Map(products.map((p) => [p.path, segOf(B.name, p.category)])); const segs = ['main', 'secondary'].filter((s) => products.some((p) => segOf(B.name, p.category) === s));
  if (!segs.length) return [];
  const cell = new Map(); const at = (w, m, s) => { const k = w.start + '|' + m + '|' + s; if (!cell.has(k)) cell.set(k, { clicks: B.gsc ? 0 : null, revenue: B.ga4 ? 0 : null }); return cell.get(k); };
  W.forEach((w) => M.forEach((m) => segs.forEach((s) => at(w, m, s))));
  if (B.gsc) for (const w of W) for (const m of M) for (const r of await gscRows(B.gsc, { startDate: w.start, endDate: w.end, dimensions: ['page'], dimensionFilterGroups: countryFilter(ISO3[m]) })) {
    const s = seg.get(normPath(r.keys[0])); if (s) at(w, m, s).clicks += r.clicks || 0;
  }
  if (B.ga4) {
    const channelDim = L.env('GA4_CHANNEL_DIMENSION', 'sessionDefaultChannelGroup'), channel = L.env('GA4_ORGANIC_CHANNEL', 'Organic Search'), metric = L.env('GA4_REVENUE_METRIC', 'totalRevenue');
    for (let i = 0; i < W.length; i += 4) {
      const chunk = W.slice(i, i + 4);
      const res = await ga4(B.ga4, { dateRanges: chunk.map((w, k) => ({ startDate: w.start, endDate: w.end, name: 'w' + k })), dimensions: [{ name: 'landingPage' }, { name: 'countryId' }], metrics: [{ name: metric }],
        dimensionFilter: { andGroup: { expressions: [exact(channelDim, channel), { filter: { fieldName: 'countryId', inListFilter: { values: M } } }] } } });
      for (const r of res) {
        const wi = r.d.length > 2 ? +String(r.d[2]).replace(/\D/g, '') : 0; const w = chunk[wi]; const s = seg.get(normPath(r.d[0]));
        if (w && s && M.includes(r.d[1])) at(w, r.d[1], s).revenue += r.m[0];
      }
    }
  }
  const rows = [];
  for (const w of W) for (const m of M) for (const s of segs) { const c = at(w, m, s); rows.push({ week_start: w.start, week_end: w.end, brand: B.name, market: m, segment: s, organic_clicks: c.clicks, organic_revenue: c.revenue == null ? null : Math.round(c.revenue * 100) / 100 }); }
  return rows;
}
// OffGamers focus products: per product page, the US query with the most impressions this week, its GSC position now and a week earlier.
async function ogFocus(B, W, products) {
  if (!B.gsc || !products.length) return [];
  const want = new Set(products.map((p) => p.path)); const wk = W.slice(-2); const stats = [new Map(), new Map()];
  for (const [i, w] of wk.entries()) for (const r of await gscRows(B.gsc, { startDate: w.start, endDate: w.end, dimensions: ['query', 'page'], dimensionFilterGroups: countryFilter('usa') })) {
    const p = normPath(r.keys[1]); if (!want.has(p)) continue;
    const k = p + '\u0001' + r.keys[0]; const o = stats[i].get(k) || { imp: 0, clk: 0, pos: 0, top: '', topImp: -1 };
    o.imp += r.impressions || 0; o.clk += r.clicks || 0; o.pos += (r.position || 0) * (r.impressions || 0);
    if ((r.impressions || 0) > o.topImp) { o.topImp = r.impressions || 0; o.top = r.keys[1].replace(/^https?:\/\/[^/]+/i, ''); }
    stats[i].set(k, o);
  }
  // Brand searches ("offgamers itunes", "off gamers") are left out unless the product itself is the OffGamers card.
  const BRAND = new RegExp(L.env('OFFGAMERS_BRAND_REGEX', 'off\\s*-?\\s*gamers?|offgamer|\\bog\\b'), 'i');
  return products.map((p) => {
    let best = null; const ownBrand = BRAND.test(p.product);
    for (const [k, o] of stats[1]) {
      if (!k.startsWith(p.path + '\u0001')) continue; const q = k.split('\u0001')[1];
      if (!ownBrand && BRAND.test(q)) continue;
      if (!best || o.imp > best.o.imp || (o.imp === best.o.imp && o.clk > best.o.clk)) best = { q, o };
    }
    const prev = best ? stats[0].get(p.path + '\u0001' + best.q) : null;
    const r1 = (v) => Math.round(v * 10) / 10;
    return { brand: B.name, service: p.category, product: p.product, tier: p.tier, landing_url: p.path, focus_keyword: best ? best.q : '', us_rank: best && best.o.imp ? r1(best.o.pos / best.o.imp) : null,
      prev_us_rank: prev && prev.imp ? r1(prev.pos / prev.imp) : null, ranked_url: best ? best.o.top : '', segment: segOf(B.name, p.category) };
  });
}

async function brandRows(B, W, M) {
  const rows = []; const from = W[0].start, to = W[W.length - 1].end;
  const cell = new Map(); // week|market → { clicks, revenue }
  const at = (w, m) => { const k = w.start + '|' + m; if (!cell.has(k)) cell.set(k, { clicks: B.gsc ? 0 : null, revenue: B.ga4 ? 0 : null }); return cell.get(k); };
  W.forEach((w) => M.forEach((m) => at(w, m)));
  if (B.gsc) for (const m of M) for (const r of await gscClicks(B.gsc, ISO3[m], from, to)) { const w = weekOf(W, r.date); if (w) at(w, m).clicks += r.clicks; }
  let ai = [];
  if (B.ga4) {
    const channelDim = L.env('GA4_CHANNEL_DIMENSION', 'sessionDefaultChannelGroup'), channel = L.env('GA4_ORGANIC_CHANNEL', 'Organic Search'), metric = L.env('GA4_REVENUE_METRIC', 'totalRevenue');
    const rev = await ga4(B.ga4, { dateRanges: [{ startDate: from, endDate: to }], dimensions: [{ name: 'date' }, { name: 'countryId' }], metrics: [{ name: metric }],
      dimensionFilter: { andGroup: { expressions: [exact(channelDim, channel), { filter: { fieldName: 'countryId', inListFilter: { values: M } } }] } } });
    for (const r of rev) { const w = weekOf(W, gaDate(r.d[0])); if (w && M.includes(r.d[1])) at(w, r.d[1]).revenue += r.m[0]; }
    // AI assistants: users and revenue per source for the latest two weeks (one range each, so users are counted once per week).
    const last2 = W.slice(-2);
    const res = await ga4(B.ga4, { dateRanges: last2.map((w, i) => ({ startDate: w.start, endDate: w.end, name: 'w' + i })), dimensions: [{ name: 'sessionSource' }], metrics: [{ name: 'totalUsers' }, { name: metric }],
      dimensionFilter: { filter: { fieldName: 'sessionSource', stringFilter: { matchType: 'PARTIAL_REGEXP', value: L.env('GA4_AI_SOURCE_REGEX', AI_RX), caseSensitive: false } } } });
    const agg = new Map();
    for (const r of res) {
      // With several date ranges GA4 adds a dateRange dimension at the end ("w0" / "w1").
      const wi = r.d.length > 1 ? +String(r.d[r.d.length - 1]).replace(/\D/g, '') : 1; const w = last2[wi] || last2[last2.length - 1];
      const k = w.start + '|' + aiLabel(r.d[0]); const o = agg.get(k) || { week_start: w.start, brand: B.name, source: aiLabel(r.d[0]), users: 0, revenue: 0 };
      o.users += r.m[0]; o.revenue += r.m[1]; agg.set(k, o);
    }
    ai = [...agg.values()].map((o) => ({ ...o, revenue: Math.round(o.revenue * 100) / 100 }));
  }
  for (const w of W) for (const m of M) { const c = at(w, m); rows.push({ week_start: w.start, week_end: w.end, brand: B.name, market: m, segment: 'all', organic_clicks: c.clicks, organic_revenue: c.revenue == null ? null : Math.round(c.revenue * 100) / 100 }); }
  return { rows, ai };
}

function cache(name, data) {
  const f = path.join(CACHE, name);
  if (data) { fs.mkdirSync(CACHE, { recursive: true }); fs.writeFileSync(f, JSON.stringify(data)); return data; }
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; }
}
async function run() {
  const W = weeks(), M = markets(); const errors = []; let bm = [], ai = [], focus = [], segRows = []; const done = [];
  for (const B of brands()) {
    try {
      const r = await brandRows(B, W, M);
      // Market split and OffGamers focus products: optional extras, so a failure there keeps the brand's totals.
      let extra = [], fx = [];
      try {
        const products = B.name === 'G2G' ? g2gProducts() : await ogProducts();
        extra = await segmentRows(B, W, M, products);
        if (B.name !== 'G2G') fx = await ogFocus(B, W, products);
      } catch (e) { errors.push(B.name + ' markets: ' + e.message); const old = cache('snapshot_' + B.name + '.json'); if (old) { extra = (old.rows || []).filter((x) => x.segment && x.segment !== 'all'); fx = old.focus || []; } }
      const all = cache('snapshot_' + B.name + '.json', { rows: r.rows.concat(extra), ai: r.ai, focus: fx });
      bm = bm.concat(all.rows); ai = ai.concat(all.ai); focus = focus.concat(all.focus); done.push(B.name);
      L.log('Weekly snapshot', B.name + ':', r.rows.length, 'brand-market weeks,', extra.length, 'main/secondary market weeks,', r.ai.length, 'AI source rows', fx.length ? ', ' + fx.length + ' focus products' : '');
    } catch (e) { errors.push(B.name + ': ' + e.message); const old = cache('snapshot_' + B.name + '.json'); if (old) { bm = bm.concat(old.rows); ai = ai.concat(old.ai); focus = focus.concat(old.focus || []); } }
  }
  if (!bm.length) throw new Error(errors.join(' · ') || 'nothing synced');
  for (const b of brands()) { const S = segments(b.name); for (const s of ['main', 'secondary']) for (const c of S[s]) segRows.push({ brand: b.name, segment: s, category: c }); }
  L.writeData('weekly_brand_market.csv', L.toCSV(['week_start', 'week_end', 'brand', 'market', 'segment', 'organic_clicks', 'organic_revenue'], bm));
  L.writeData('weekly_ai_sources.csv', L.toCSV(['week_start', 'brand', 'source', 'users', 'revenue'], ai));
  L.writeData('weekly_segments.csv', L.toCSV(['brand', 'segment', 'category'], segRows));
  L.writeData('weekly_focus_products.csv', L.toCSV(['brand', 'service', 'product', 'tier', 'landing_url', 'focus_keyword', 'us_rank', 'prev_us_rank', 'ranked_url', 'segment'], focus));
  return { week: W[W.length - 1].start + '–' + W[W.length - 1].end, brands: done.join(', '), markets: M.join(', '), ...(errors.length ? { warning: errors.join(' · ') } : {}) };
}
module.exports = { run, configured, weeks, aiLabel, normPath, segments, segOf };
