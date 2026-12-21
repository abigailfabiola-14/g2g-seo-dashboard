'use strict';
// Shared helpers for the data sync: settings, dates, file I/O, CSV, and the columnar file format the dashboard reads.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const STORAGE_DIR = process.env.STORAGE_DIR || path.join(ROOT, 'storage');
const OUT_DIR = path.join(STORAGE_DIR, 'data');          // synced files (served before the sample files)
const SAMPLE_DIR = path.join(ROOT, 'public', 'data');    // sample files shipped in the repo

const env = (k, d) => (process.env[k] == null || process.env[k] === '' ? d : process.env[k]);
const int = (k, d) => { const v = parseInt(env(k, ''), 10); return Number.isFinite(v) ? v : d; };

const DAY = 864e5;
const iso = (d) => new Date(d).toISOString().slice(0, 10);
const addDays = (s, n) => iso(Date.parse(s + 'T00:00:00Z') + n * DAY);
const diffDays = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY);
const today = () => iso(Date.now());
function dateRange(s, e) { const out = []; for (let d = s; d <= e; d = addDays(d, 1)) out.push(d); return out; }
// Split [s, e] into windows of at most n days.
function windows(s, e, n) { const out = []; for (let a = s; a <= e; a = addDays(a, n)) { const b = addDays(a, n - 1); out.push([a, b < e ? b : e]); } return out; }

function log(...a) { console.log(new Date().toISOString().slice(11, 19), ...a); }

// Read a data file: the synced copy if there is one, else the sample copy.
function readData(name) {
  for (const dir of [OUT_DIR, SAMPLE_DIR]) { const f = path.join(dir, name); if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8'); }
  return null;
}
function readSynced(name) { const f = path.join(OUT_DIR, name); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null; }
function writeData(name, text) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const f = path.join(OUT_DIR, name), tmp = f + '.tmp';
  fs.writeFileSync(tmp, text); fs.renameSync(tmp, f);
  log('wrote', name, Math.round(text.length / 1024) + ' KB');
}

// Minimal CSV (RFC 4180 quoting). parseRows gives arrays of cells; parseCSV gives objects keyed by the first row.
function parseCSV(text) { const rows = parseRows(text); const head = rows.shift() || []; return rows.filter((r) => r.length > 1 || r[0] !== '').map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? '']))); }
function parseRows(text) {
  const rows = []; let row = [], cell = '', q = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
function toCSV(columns, rows) {
  const esc = (v) => { v = v == null ? '' : String(v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  return [columns.join(',')].concat(rows.map((r) => columns.map((c) => esc(r[c])).join(','))).join('\n') + '\n';
}

// Columnar files: {start, days, series:[{<key fields>, <metric>: [one value per day]}]}.
// mergeColumnar keeps history already synced, overwrites the days just fetched, and trims to the history window.
function mergeColumnar(oldText, fresh, opts) {
  const { keys, metrics, start, end, fill } = opts; // fresh: Map(keyString -> {keyFields, byDate: Map(date -> {metric: value})})
  const dates = dateRange(start, end);
  const idx = new Map(dates.map((d, i) => [d, i]));
  const out = new Map();
  const blank = () => Object.fromEntries(metrics.map((m) => [m, dates.map(() => (fill ? fill[m] : null))]));
  if (oldText) {
    try {
      const old = JSON.parse(oldText);
      if (old && old.synced && Array.isArray(old.series)) {
        const oldDates = dateRange(old.start, addDays(old.start, old.days - 1));
        for (const s of old.series) {
          const k = keys.map((f) => s[f]).join('\u0001');
          const rec = { ...Object.fromEntries(keys.map((f) => [f, s[f]])), ...blank() };
          oldDates.forEach((d, i) => { const j = idx.get(d); if (j != null) for (const m of metrics) if (s[m]) rec[m][j] = s[m][i]; });
          out.set(k, rec);
        }
      }
    } catch (e) { log('could not read previous file, rebuilding:', e.message); }
  }
  for (const [k, f] of fresh) {
    let rec = out.get(k);
    if (!rec) { rec = { ...f.keyFields, ...blank() }; out.set(k, rec); }
    // Days in the fetched window with no row are real zeros / blanks, so clear them first.
    for (const d of f.window) { const j = idx.get(d); if (j != null) for (const m of metrics) rec[m][j] = fill ? fill[m] : null; }
    for (const [d, v] of f.byDate) { const j = idx.get(d); if (j != null) for (const m of metrics) if (v[m] !== undefined) rec[m][j] = v[m]; }
  }
  // Keys fetched before but absent now keep their history; blank the refreshed window for them.
  return { start, days: dates.length, synced: true, series: [...out.values()] };
}

function priorityPages() {
  const text = readData('main_keyword_assignments.csv');
  const rows = text ? parseCSV(text) : [];
  const pages = new Map();
  for (const r of rows) { if (!r.landing_page) continue; if (!pages.has(r.landing_page)) pages.set(r.landing_page, []); if (r.main_keyword) pages.get(r.landing_page).push(r.main_keyword.trim()); }
  return pages;
}
// A GSC or GA4 URL as the dashboard writes it: a path without domain, query or trailing slash.
function toPath(u) {
  let p = String(u || '').replace(/^https?:\/\/[^/]+/, '').split('#')[0].split('?')[0];
  if (p.length > 1) p = p.replace(/\/$/, '');
  return p || '/';
}

module.exports = { ROOT, STORAGE_DIR, OUT_DIR, SAMPLE_DIR, env, int, DAY, iso, addDays, diffDays, today, dateRange, windows, log, readData, readSynced, writeData, parseCSV, parseRows, toCSV, mergeColumnar, priorityPages, toPath };
