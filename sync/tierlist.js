'use strict';
// Google Sheets "Final Tier List" → tier_list.csv and main_keyword_assignments.csv
// Reads the tab with the signed-in Google account, finds the header row (the row with "URL" and "Keywords"),
// and writes one row per product plus one Main Keyword row per keyword. If the sheet can't be read, the last copy stays.
const L = require('./lib');
const { getJSON } = require('./google');
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';

const configured = () => !!L.env('TIER_LIST_SHEET_ID', '');
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

// rows: array of arrays of cell text (as the Sheets API or a CSV gives them)
function parse(rows) {
  const lastUpdate = (rows.find((r) => norm(r[0]) === 'last update') || [])[1] || '';
  const hi = rows.findIndex((r) => r.some((c) => norm(c) === 'url') && r.some((c) => norm(c) === 'keywords'));
  if (hi < 0) throw new Error('No header row with "URL" and "Keywords" columns was found in the tier list tab.');
  const head = rows[hi].map(norm);
  const col = (...names) => head.findIndex((h) => names.includes(h));
  const C = { tier: col('tier'), category: col('category'), product: col('product'), acronym: col('accronym', 'acronym'), source: col('source'), url: col('url'), keywords: col('keywords') };
  const host = new URL(L.env('SITE_ORIGIN', 'https://www.g2g.com')).hostname.replace(/^www\./, '');
  const products = [], assignments = [], seen = new Set(), problems = [];
  rows.slice(hi + 1).forEach((r, i) => {
    const url = String(r[C.url] || '').trim(); if (!url) return;
    let u; try { u = new URL(url); } catch (e) { problems.push('row ' + (hi + i + 2) + ': not a URL'); return; }
    if (u.hostname.replace(/^www\./, '') !== host) { problems.push('row ' + (hi + i + 2) + ': other site ' + u.hostname); return; }
    const page = L.toPath(url);
    const kws = String(r[C.keywords] || '').split(/[,\n;]/).map(norm).filter(Boolean);
    const cell = (k) => (C[k] >= 0 ? String(r[C[k]] || '').trim() : '');
    products.push({ tier: cell('tier'), category: cell('category'), product: cell('product'), acronym: cell('acronym'), source: cell('source'), landing_page: page, url, keywords: kws.join(', '), main_keyword_count: kws.length });
    for (const k of kws) { const key = page + '|' + k; if (!seen.has(key)) { seen.add(key); assignments.push({ landing_page: page, main_keyword: k, tier: cell('tier'), category: cell('category'), product: cell('product') }); } }
  });
  if (!products.length) throw new Error('The tier list tab has no product rows with a URL.');
  return { products, assignments, lastUpdate, problems };
}
function write(t) {
  L.writeData('tier_list.csv', L.toCSV(['tier', 'category', 'product', 'acronym', 'source', 'landing_page', 'url', 'keywords', 'main_keyword_count'], t.products));
  L.writeData('main_keyword_assignments.csv', L.toCSV(['landing_page', 'main_keyword', 'tier', 'category', 'product'], t.assignments));
}
async function run() {
  const id = L.env('TIER_LIST_SHEET_ID', '').replace(/^.*\/d\/([^/]+).*$/, '$1');
  const tab = L.env('TIER_LIST_TAB', 'Final Tier List');
  const range = encodeURIComponent("'" + tab.replace(/'/g, "''") + "'!A1:Z5000");
  const j = await getJSON('https://sheets.googleapis.com/v4/spreadsheets/' + id + '/values/' + range + '?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE', SCOPE);
  const t = parse(j.values || []);
  write(t);
  L.log('Tier list "' + tab + '"' + (t.lastUpdate ? ' (last update ' + t.lastUpdate + ')' : '') + ':', t.products.length, 'products,', t.assignments.length, 'main keywords');
  if (t.problems.length) L.log('Tier list rows skipped:', t.problems.slice(0, 10).join('; '));
  return { products: t.products.length, keywords: t.assignments.length, last_update: t.lastUpdate };
}
module.exports = { run, parse, write, configured };
