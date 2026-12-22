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
const COLS = ['event', 'category', 'announced', 'period_start', 'period_end', 'affected', 'source', 'origin'];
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
    // "Released the December 2026 core update on December 2, 2026" — Google can post a release days after it started.
    let start = begin;
    for (const t of texts) {
      const m = t.match(/released\b[^.]*?\bon\s+([A-Z][a-z]+)\s+(\d{1,2}),\s+(\d{4})/i);
      if (m && MONTHS[m[1].slice(0, 3).toLowerCase()] != null) { const d = ymd(+m[3], MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2]); if (d < start) start = d; break; }
    }
    const ranking = products.includes('Ranking') || /update$/i.test(name);
    const category = /core update/i.test(name) ? 'Google Core Update' : /spam update/i.test(name) ? 'Google Spam Update'
      : ranking ? 'Google ranking update' : 'Google Search issue' + (products.length ? ' (' + products.join(', ') + ')' : '');
    const uri = x.uri ? (/^https?:/.test(x.uri) ? x.uri : STATUS_ORIGIN + '/' + String(x.uri).replace(/^\//, '')) : STATUS_ORIGIN + '/';
    out.push({ event: name, category, announced: begin, period_start: start, period_end: day(x.end), affected: 'Google Search' + (products.length ? ' · ' + products.join(', ') : '') + (ranking ? ' · all markets' : ''), source: uri, origin: 'google' });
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
      // The status word becomes the category; the rest (e.g. "Jan 13: Patch 11.1 goes live. Publish by Jan 6.") is the event.
      const event = v.slice(first.length).replace(/^[\s:–-]+/, '').replace(/\s+/g, ' ').trim() || v;
      out.push({
        event, category: 'Game news · ' + status.charAt(0) + status.slice(1).toLowerCase().replace('rumored', 'rumoured'),
        announced: src.announced, period_start: w[0], period_end: w[1], affected: game || '—',
        source: src.url || (sheetUrl + '&range=' + colName(c) + (r + 1)), origin: 'radar',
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
    try { const x = await radar(); r = cache('events_radar.json', x.rows); info.radar_items = r.length; info.radar_tab = x.title; L.log('Radar sheet "' + x.title + '":', r.length, 'week cells'); }
    catch (e) { errors.push(e.message); r = cache('events_radar.json'); }
  }
  if (!g && !r) throw new Error(errors.join(' · ') || 'no event source configured');
  const all = (g || []).concat(r || []).sort((a, b) => (a.period_start < b.period_start ? 1 : -1));
  L.writeData('external_events.csv', L.toCSV(COLS, all));
  if (errors.length) { info.warning = errors.join(' · '); L.log('Events: kept the last copy for a failed part:', info.warning); }
  return { events: all.length, ...info };
}
module.exports = { run, configured, fromStatus, fromRadar, weekRange, noteSource };
