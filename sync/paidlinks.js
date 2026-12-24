'use strict';
// Paid placement sheet → paid_backlinks.csv (Off-page SEO › Backlink monitoring)
// Reads the team's "Paid Backlink – Complete Sheet" with the signed-in Google account (Sheets read-only).
// Expected headers (any order, matched by name): Title, Keyword, Site, Provider Email, Traffic, Price, Writer,
// Dom Region, Sub Date, Post Date, Link, Product Page, Purpose (column M, shown as Link Type: e.g. Organic Recovery; "Link Type" also works). Month rows ("March 2026") and subtotal rows are skipped;
// Keyword and Product Page carry down to the rows below them until the next one is filled.
const crypto = require('crypto');
const L = require('./lib');
const { getJSON } = require('./google');
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const COLS = ['link_id', 'referring_domain', 'target_url', 'utm_source', 'anchor_text', 'link_type', 'status', 'acquired', 'placement_url', 'notes', 'title', 'sheet_row'];

const raw = () => L.env('PAID_BACKLINK_SHEET_ID', '').trim();
const sheetId = () => { const s = raw(); const m = s.match(/\/d\/([A-Za-z0-9_-]{20,})/); return m ? m[1] : s; };
const gidFromUrl = () => { const m = raw().match(/[#&?]gid=(\d+)/); return m ? +m[1] : null; };
const configured = () => !!sheetId();

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, mei: 4, jun: 5, jul: 6, aug: 7, agu: 7, sep: 8, oct: 9, okt: 9, nov: 10, dec: 11, des: 11 };
const ymd = (y, m, d) => (m == null || !(d >= 1 && d <= 31) ? '' : y + '-' + String(m + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0'));
const mon = (s) => MONTHS[String(s || '').slice(0, 3).toLowerCase()];
// "14-Jan-2026", "14 Jan 2026", "Jan 14, 2026", "2026-01-14" → YYYY-MM-DD; anything else → ''
function parseDate(v) {
  const t = String(v || '').trim(); let m;
  if ((m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return ymd(+m[1], +m[2] - 1, +m[3]);
  if ((m = t.match(/^(\d{1,2})[-\s/]([A-Za-z]{3,9})[-\s/,]+(\d{4})$/))) return ymd(+m[3], mon(m[2]), +m[1]);
  if ((m = t.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/))) return ymd(+m[3], mon(m[1]), +m[2]);
  return '';
}
const isUrl = (v) => /^https?:\/\/[^\s]+\.[^\s]+/i.test(String(v || '').trim());
const host = (v) => { try { return new URL(/^https?:/i.test(v) ? v : 'https://' + v).hostname.toLowerCase().replace(/^www\./, ''); } catch (e) { return ''; } };
// Site may be "https://x.com/", "IMEI.info" or just "gametyrant": take a real domain, else the placement link's.
function domainOf(site, link) {
  const s = String(site || '').trim();
  if (s && /\.[a-z]{2,}/i.test(s)) return host(s.replace(/\s.*$/, ''));
  if (isUrl(link)) return host(link.trim());
  return s.toLowerCase();
}
const MONTH_ROW = /^(jan|feb|mar|apr|may|mei|jun|jul|aug|agu|sep|oct|okt|nov|dec|des)[a-z]*\b.*\d{4}\s*$/i;

function parse(values) {
  const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const hr = values.findIndex((r) => (r || []).map(norm).includes('title') && (r || []).map(norm).includes('site'));
  if (hr < 0) throw new Error('Paid placement sheet: no header row with "Title" and "Site".');
  const H = values[hr].map(norm);
  const col = (...names) => { for (const n of names) { const i = H.indexOf(n); if (i >= 0) return i; } return -1; };
  const C = { title: col('title'), keyword: col('keyword'), site: col('site'), provider: col('provider email', 'provider'), sub: col('sub date'), post: col('post date'), link: col('link'), product: col('product page', 'target url'), type: col('purpose', 'link type', 'type') };
  const get = (r, k) => (C[k] >= 0 ? String(r[C[k]] == null ? '' : r[C[k]]).trim() : '');
  const out = []; const seen = new Map(); let keyword = '', product = '', type = '';
  for (let i = hr + 1; i < values.length; i++) {
    const r = values[i] || []; const title = get(r, 'title');
    const others = ['keyword', 'site', 'provider', 'post', 'link', 'product', 'type'].some((k) => get(r, k));
    if (!title) continue; // subtotal and blank rows
    if (!others && MONTH_ROW.test(title)) { keyword = ''; product = ''; type = ''; continue; } // "March 2026", "July & Aug 2026"
    // A new Keyword starts a new campaign: its Product Page is the one on the same row (none if that cell is empty).
    // Link Type works the same way: filled on the campaign's first row it applies to the rows below; a row's own value wins.
    if (get(r, 'keyword')) { keyword = get(r, 'keyword'); product = get(r, 'product'); type = get(r, 'type'); }
    else if (get(r, 'product')) product = get(r, 'product');
    const post = get(r, 'post'), link = get(r, 'link'), provider = get(r, 'provider');
    const acquired = parseDate(post);
    const placement = isUrl(link) ? link.trim() : '';
    // Notes: only the free text typed where a date or link belongs ("ga dibales2", "Indo", "still waiting from Tok").
    const notes = [post && !acquired ? post : '', link && !placement ? link : ''].filter(Boolean).join(' · ');
    const status = /delet|cancel/i.test(provider) ? 'Cancelled' : placement ? 'Live' : 'Pending';
    const utm = (product.match(/[?&]utm_source=([^&#]+)/i) || [])[1] || '';
    const site = get(r, 'site');
    const base = 'S-' + crypto.createHash('sha1').update(norm(title) + '|' + norm(site)).digest('hex').slice(0, 12);
    const n = (seen.get(base) || 0) + 1; seen.set(base, n);
    out.push({
      link_id: n > 1 ? base + '-' + n : base, referring_domain: domainOf(site, link), target_url: product.split(/[?#]/)[0],
      utm_source: utm ? decodeURIComponent(utm) : '', anchor_text: keyword, link_type: get(r, 'type') || type, status, acquired, placement_url: placement,
      notes, title, sheet_row: i + 1,
    });
  }
  return out;
}

async function run() {
  if (/\/d\/e\//.test(raw())) throw new Error('PAID_BACKLINK_SHEET_ID is a "Publish to web" link (…/d/e/2PACX…). Use the link from the address bar while the sheet is open (…/spreadsheets/d/<ID>/edit).');
  const id = sheetId();
  if (/^\d{1,12}$/.test(id)) throw new Error('PAID_BACKLINK_SHEET_ID is "' + id + '", which is a tab number (gid), not the sheet ID. Set it to the sheet link, e.g. https://docs.google.com/spreadsheets/d/<long ID>/edit?gid=' + id + ' — or just the long ID between /d/ and /edit.');
  let who = 'the signed-in Google account'; try { const l = require('./google').savedLogin(); if (l && l.email) who = l.email; } catch (e) { /* service account */ }
  let meta;
  try { meta = await getJSON('https://sheets.googleapis.com/v4/spreadsheets/' + id + '?fields=sheets.properties(sheetId,title)', SCOPE); }
  catch (e) {
    const m = String(e.message || e); const shown = id.length > 16 ? id.slice(0, 8) + '…' + id.slice(-6) : id;
    if (/404|not found/i.test(m)) throw new Error('Sheet ' + shown + ' not found for ' + who + '. Check PAID_BACKLINK_SHEET_ID is the address-bar link of a Google Sheet (docs.google.com/spreadsheets/d/<ID>/edit), and that ' + who + ' can open it.');
    if (/not supported for this document|FAILED_PRECONDITION|400/i.test(m)) throw new Error('Sheet ' + shown + ' is an Excel (.xlsx) file in Drive, which the Sheets API cannot read. Open it, use File › Save as Google Sheets, and set PAID_BACKLINK_SHEET_ID to the new link.');
    if (/403|permission/i.test(m)) throw new Error(who + ' has no access to sheet ' + shown + '. Share the sheet with ' + who + ' (Viewer is enough).');
    throw e;
  }
  const tabs = (meta.sheets || []).map((s) => s.properties);
  const want = L.env('PAID_BACKLINK_TAB', '').trim(); const gid = gidFromUrl();
  const tab = (want && tabs.find((t) => t.title.toLowerCase() === want.toLowerCase())) || (gid != null && tabs.find((t) => t.sheetId === gid)) || tabs[0];
  if (!tab) throw new Error('Paid placement sheet: no tabs found.');
  if (want && tab.title.toLowerCase() !== want.toLowerCase()) throw new Error('Paid placement sheet: no tab named "' + want + '" (tabs: ' + tabs.map((t) => t.title).join(', ') + ').');
  const j = await getJSON('https://sheets.googleapis.com/v4/spreadsheets/' + id + '/values/' + encodeURIComponent("'" + tab.title.replace(/'/g, "''") + "'") + '?valueRenderOption=FORMATTED_VALUE', SCOPE);
  const rows = parse(j.values || []);
  L.writeData('paid_backlinks.csv', L.toCSV(COLS, rows));
  const by = rows.reduce((a, r) => { a[r.status] = (a[r.status] || 0) + 1; return a; }, {});
  L.log('Paid placement sheet "' + tab.title + '":', rows.length, 'placements', JSON.stringify(by));
  return { tab: tab.title, placements: rows.length, live: by.Live || 0, pending: by.Pending || 0 };
}
module.exports = { run, configured, parse, parseDate, domainOf };
