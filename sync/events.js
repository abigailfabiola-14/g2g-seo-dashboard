'use strict';
// External Factors & Search Industry Insights → external_events.csv
//  1. Google Search Status Dashboard (public JSON, no sign-in): ranking updates and Search incidents.
//  2. G2G "SEO News & Keyword Radar" Google Sheet (signed-in Google account): the radar's week cells
//     (those starting with CONFIRMED / LIKELY / RUMOURED / MONITOR / ONGOING / PREP); team-written cells are skipped.
// Each part keeps its last good copy in sync-cache, so one failing source never wipes the other.
const fs = require('fs');
const path = require('path');
const L = require('./lib');
const { getJSON } = require('./google');
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const STATUS_ORIGIN = 'https://status.search.google.com';
const DEFAULT_RADAR = '16c0VFUcR6eAVM0F2tJbU193prQG9IRTkiDHIlKdiBQg';
const COLS = ['event', 'category', 'announced', 'period_start', 'period_end', 'when', 'affected', 'source', 'note', 'origin'];
const CACHE = path.join(L.STORAGE_DIR, 'sync-cache');

const googleOn = () => L.env('EVENTS_GOOGLE_STATUS', '1') !== '0';
const radarId = () => L.env('RADAR_SHEET_ID', DEFAULT_RADAR).replace(/^.*\/d\/([^/]+).*$/, '$1').trim();
const configured = () => googleOn() || !!radarId();

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const ymd = (y, m, d) => y + '-' + String(m + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0');
// Pacific-time timestamps → the calendar day in UTC is close enough for a day-level table.
const day = (ts) => (ts ? new Date(ts).toISOString().slice(0, 10) : '');

// ---------- 1. Google Search Status Dashboard
function fromStatus(list, since) {
  const out = [];
  for (const x of Array.isArray(list) ? list : []) {
    const begin = day(x.begin || x.created); if (!begin || begin < since) continue;
    const products = (x.affected_products || []).map((p) => p.title).filter(Boolean);
    const name = String(x.external_desc || x.service_name || 'Google Search incident').trim();
    const texts = (x.updates || []).concat(x.most_recent_update ? [x.most_recent_update] : []).map((u) => String(u.text || ''));
    // The incident opens when Google posts it, which can be a preannouncement weeks ahead ("Preannounced the January 2027
    // core update") or a release notice days late ("Released the December 2026 core update on December 2, 2026").
    // The release date in Google's text wins; a preannounced update without one covers the month in its name.
    let start = begin, end = day(x.end), released = '', pre = false;
    for (const t of texts) {
      const m = t.match(/released\b[^.]*?\bon\s+([A-Z][a-z]+)\s+(\d{1,2}),\s+(\d{4})/i);
      if (m && MONTHS[m[1].slice(0, 3).toLowerCase()] != null) { const d = ymd(+m[3], MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2]); if (!released || d < released) released = d; }
      if (/pre-?announc/i.test(t)) pre = true;
    }
    const named = name.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})\b/i);
    if (released) start = released;
    else if (pre && named) {
      const mo = MONTHS[named[1].slice(0, 3).toLowerCase()], y = +named[2];
      start = ymd(y, mo, 1); if (!end) end = ymd(y, mo, new Date(Date.UTC(y, mo + 1, 0)).getUTCDate());
    }
    const ranking = products.includes('Ranking') || /update$/i.test(name);
    const category = /core update/i.test(name) ? 'Google Core Update' : /spam update/i.test(name) ? 'Google Spam Update'
      : ranking ? 'Google ranking update' : 'Google Search issue' + (products.length ? ' (' + products.join(', ') + ')' : '');
    const tag = pre && !released ? ' · preannounced' : '';
    const uri = x.uri ? (/^https?:/.test(x.uri) ? x.uri : STATUS_ORIGIN + '/' + String(x.uri).replace(/^\//, '')) : STATUS_ORIGIN + '/';
    out.push({ event: name, category: category + tag, announced: begin, period_start: start, period_end: end, affected: 'Google Search' + (products.length ? ' · ' + products.join(', ') : '') + (ranking ? ' · all markets' : ''), source: uri, origin: 'google' });
  }
  return out;
}
async function googleStatus() {
  let res;
  try { res = await fetch(STATUS_ORIGIN + '/incidents.json', { headers: { Accept: 'application/json' } }); }
  catch (e) { throw new Error('Search Status Dashboard: ' + e.message); }
  if (!res.ok) throw new Error('Search Status Dashboard: HTTP ' + res.status);
  const since = L.addDays(L.today(), -L.int('EVENTS_GOOGLE_DAYS', 730));
  return fromStatus(await res.json(), since);
}

// ---------- 2. SEO News & Keyword Radar sheet
const STATUS_WORDS = ['CONFIRMED', 'LIKELY', 'RUMOURED', 'RUMORED', 'MONITOR', 'ONGOING', 'PREP'];
// "4 - 10 Jan 2027", "28 Jun - 4 Jul 2027", "29 Dec 2026 - 4 Jan 2027" → [start, end]
function weekRange(s) {
  const t = String(s || '').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
  let m = t.match(/^(\d{1,2})\s*-\s*(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?\s+(\d{4})$/);
  if (m && MONTHS[m[3].toLowerCase()] != null) { const mo = MONTHS[m[3].toLowerCase()]; return [ymd(+m[4], mo, +m[1]), ymd(+m[4], mo, +m[2])]; }
  m = t.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?(?:\s+(\d{4}))?\s*-\s*(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?\s+(\d{4})$/);
  if (m && MONTHS[m[2].toLowerCase()] != null && MONTHS[m[5].toLowerCase()] != null) {
    const m1 = MONTHS[m[2].toLowerCase()], m2 = MONTHS[m[5].toLowerCase()], y2 = +m[6], y1 = m[3] ? +m[3] : (m1 > m2 ? y2 - 1 : y2);
    return [ymd(y1, m1, +m[1]), ymd(y2, m2, +m[4])];
  }
  return null;
}
function noteSource(note) {
  const n = String(note || '');
  const url = (n.match(/https?:\/\/[^\s;,)]+/) || [''])[0];
  let announced = '';
  const d = n.match(/\b(\d{4})-(\d{2})-(\d{2})\b/) || null;
  if (d) announced = d[0];
  else {
    const m = n.match(/\b(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?\s+(\d{4})\b/) || n.match(/\b([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})\b/);
    if (m) { const [dd, mm] = /^\d/.test(m[1]) ? [m[1], m[2]] : [m[2], m[1]]; if (MONTHS[mm.toLowerCase()] != null) announced = ymd(+m[3], MONTHS[mm.toLowerCase()], +dd); }
  }
  return { url, announced };
}
// Fallback event text: the first sentence of the radar note, without the SEO to-dos and keyword lists.
function shortText(t) {
  let x = String(t || '').replace(/\s*\bKeywords?:.*$/i, '').trim();
  const first = x.match(/^(.{20,}?[.!?])(\s|$)/); if (first) x = first[1];
  x = x.replace(/\s*\((?:CONFIRMED|LIKELY|RUMOU?RED)\)/gi, '').replace(/[.;,\s]+$/, '');
  return x.length > 140 ? x.slice(0, 137).replace(/\s+\S*$/, '') + '…' : x;
}

// ---------- Source headlines
// The radar cell's source page is fetched once and its headline (og:title or <title>) becomes the event name.
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…' };
const unent = (s) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m));
const BAD_TITLE = /^(just a moment|attention required|access denied|forbidden|404|not found|page not found|error|403|security check|are you a robot|cloudflare|log ?in|sign ?in|home)\b/i;
function headline(html, url) {
  const meta = (p) => { const m = html.match(new RegExp('<meta[^>]+(?:property|name)=["\']' + p + '["\'][^>]*>', 'i')); const c = m && m[0].match(/content=["']([^"']*)["']/i); return c ? c[1] : ''; };
  let t = meta('og:title') || meta('twitter:title') || ((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
  t = unent(t).replace(/\s+/g, ' ').trim();
  // Drop a trailing site name: "Headline | Wowhead", "Headline - Path of Exile", "Headline – NoisyPixel".
  const host = new URL(url).hostname.replace(/^www\./, '').split('.')[0].toLowerCase();
  const parts = t.split(/\s+[|–—]\s+|\s+-\s+/);
  if (parts.length > 1) { const last = parts[parts.length - 1]; if (last.length <= 30 || last.toLowerCase().replace(/\W/g, '').includes(host)) t = parts.slice(0, -1).join(' - '); }
  if (t.length < 15 || t.length > 200 || BAD_TITLE.test(t)) return '';
  return t;
}
async function fetchTitle(url) {
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 10000);
  try {
    const res = await fetch(url, { signal: ctl.signal, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.8' } });
    if (!res.ok || !/html/i.test(res.headers.get('content-type') || 'text/html')) return '';
    const html = (await res.text()).slice(0, 400000);
    return headline(html, url);
  } catch (e) { return ''; } finally { clearTimeout(timer); }
}
async function addHeadlines(rows) {
  const f = path.join(CACHE, 'events_titles.json'); let seen = {};
  try { seen = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { /* first run */ }
  const retryBefore = L.addDays(L.today(), -7);
  const todo = [...new Set(rows.map((r) => r.source).filter((u) => /^https?:\/\//.test(u) && !/docs\.google\.com/.test(u)))]
    .filter((u) => !seen[u] || (!seen[u].title && seen[u].at < retryBefore));
  for (let i = 0; i < todo.length; i += 4) {
    const batch = todo.slice(i, i + 4);
    const got = await Promise.all(batch.map(fetchTitle));
    batch.forEach((u, k) => { seen[u] = { title: got[k], at: L.today() }; });
  }
  fs.mkdirSync(CACHE, { recursive: true }); fs.writeFileSync(f, JSON.stringify(seen));
  let n = 0;
  for (const r of rows) { const t = seen[r.source] && seen[r.source].title; if (t) { r.event = t; n++; } }
  return { headlines: n, fetched: todo.length };
}

const colName = (i) => { let s = ''; for (i += 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
// grid: rows of cells { v: text, note }
function fromRadar(grid, sheetUrl) {
  const text = (c) => String((c && c.v) || '').trim();
  // The date row is the one among the first 12 with the most week ranges ("4 - 10 Jan 2027").
  let dateRow = -1, best = 0;
  grid.slice(0, 12).forEach((r, i) => { const n = (r || []).filter((c) => weekRange(text(c))).length; if (n > best) { best = n; dateRow = i; } });
  if (dateRow < 0 || best < 3) throw new Error('Radar sheet: no row of week date ranges (like "4 - 10 Jan 2027") in the first 12 rows.');
  const weeks = (grid[dateRow] || []).map((c) => weekRange(text(c)));
  const out = []; let game = '';
  for (let r = dateRow + 1; r < grid.length; r++) {
    const row = grid[r] || [];
    if (text(row[0])) game = text(row[0]);
    for (let c = 1; c < row.length; c++) {
      const w = weeks[c]; const v = text(row[c]); if (!w || !v) continue;
      const first = (v.match(/^[A-Z]+/) || [''])[0];
      const status = STATUS_WORDS.includes(first) ? first : '';
      if (!status) continue; // team-written cells stay in the sheet only
      const src = noteSource(row[c].note);
      // The status word becomes the category. A leading date ("Jan 6-19:", "since Dec 9:", "Jan 2027 (no day yet):") becomes
      // the exact timing; the event text is replaced by the source page's headline at the end of the sync when it can be read.
      const body = v.slice(first.length).replace(/^[\s:–-]+/, '').replace(/\s+/g, ' ').trim() || v;
      const pm = body.match(/^([^:]{2,32}):\s+(.+)$/);
      const when = pm && /\d|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|since|until|tba|tbc|soon|early|mid|late/i.test(pm[1]) ? pm[1].trim() : '';
      const event = shortText(when ? pm[2] : body);
      out.push({
        event, category: 'Game news · ' + status.charAt(0) + status.slice(1).toLowerCase().replace('rumored', 'rumoured'),
        announced: src.announced, period_start: w[0], period_end: w[1], when, affected: game || '—',
        source: src.url || (sheetUrl + '&range=' + colName(c) + (r + 1)), note: body, origin: 'radar',
      });
    }
  }
  return out;
}
async function radar() {
  const id = radarId(); const gid = L.int('RADAR_SHEET_GID', 0);
  const meta = await getJSON('https://sheets.googleapis.com/v4/spreadsheets/' + id + '?fields=sheets.properties(sheetId,title)', SCOPE);
  const sh = (meta.sheets || []).map((s) => s.properties).find((p) => p.sheetId === gid);
  if (!sh) throw new Error('Radar sheet: no tab with sheetId ' + gid + ' (set RADAR_SHEET_GID).');
  const range = encodeURIComponent("'" + sh.title.replace(/'/g, "''") + "'!A1:" + L.env('RADAR_LAST_COLUMN', 'BZ') + L.int('RADAR_LAST_ROW', 200));
  const j = await getJSON('https://sheets.googleapis.com/v4/spreadsheets/' + id + '?ranges=' + range + '&includeGridData=true&fields=sheets.data.rowData.values(formattedValue,note)', SCOPE);
  const rows = (((j.sheets || [])[0] || {}).data || [])[0]?.rowData || [];
  const grid = rows.map((r) => (r.values || []).map((c) => ({ v: c.formattedValue || '', note: c.note || '' })));
  return { title: sh.title, rows: fromRadar(grid, 'https://docs.google.com/spreadsheets/d/' + id + '/edit#gid=' + gid) };
}

// ---------- run
function cache(name, rows) {
  const f = path.join(CACHE, name);
  if (rows) { fs.mkdirSync(CACHE, { recursive: true }); fs.writeFileSync(f, JSON.stringify(rows)); return rows; }
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; }
}
async function run() {
  const errors = []; const info = {};
  let g = null, r = null;
  if (googleOn()) {
    try { g = cache('events_google.json', await googleStatus()); info.google_updates = g.length; L.log('Search Status Dashboard:', g.length, 'incidents'); }
    catch (e) { errors.push(e.message); g = cache('events_google.json'); }
  }
  if (radarId()) {
    try {
      const x = await radar(); const h = await addHeadlines(x.rows);
      r = cache('events_radar.json', x.rows); info.radar_items = r.length; info.radar_tab = x.title; info.headlines = h.headlines;
      L.log('Radar sheet "' + x.title + '":', r.length, 'radar cells,', h.headlines, 'with a source headline (' + h.fetched + ' pages read)');
    }
    catch (e) { errors.push(e.message); r = cache('events_radar.json'); }
  }
  if (!g && !r) throw new Error(errors.join(' · ') || 'no event source configured');
  const all = (g || []).concat(r || []).sort((a, b) => (a.period_start < b.period_start ? 1 : -1));
  L.writeData('external_events.csv', L.toCSV(COLS, all));
  if (errors.length) { info.warning = errors.join(' · '); L.log('Events: kept the last copy for a failed part:', info.warning); }
  return { events: all.length, ...info };
}
module.exports = { run, configured, fromStatus, fromRadar, weekRange, noteSource, headline, shortText };
