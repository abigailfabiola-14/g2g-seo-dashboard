'use strict';
// Records every DataForSEO check into a Google Sheet ("G2G DataForSEO Rank History"), created on the first run
// in the Drive of the Google account signed in at /setup/google. Uses the narrow drive.file permission:
// the dashboard can only touch spreadsheets it created itself.
const fs = require('fs');
const path = require('path');
const L = require('./lib');
const G = require('./google');

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const STATE = path.join(L.STORAGE_DIR, 'sync-cache', 'rank_history_sheet.json');
const UNSENT = path.join(L.STORAGE_DIR, 'sync-cache', 'rank_history_unsent.json'); // rows kept for the next run when writing fails
const TAB = 'Rank History';
const HEADER = ['Checked date', 'Keyword', 'Tier', 'Category', 'Product', 'Assigned URL', 'Ranked URL', 'Rank (rank_group)', 'Ranked in top N', 'Device', 'Location code', 'Depth (N)', 'Recorded at (UTC)'];

const enabled = () => G.authMode() === 'oauth' && !/^(0|false|no|off)$/i.test(L.env('RANK_HISTORY_SHEET', 'on'));
function state() { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch (e) { return null; } }

async function ensureSheet(firstRows) {
  const st = state(); if (st && st.id) return st;
  const j = await G.postJSON('https://sheets.googleapis.com/v4/spreadsheets', { properties: { title: L.env('RANK_HISTORY_TITLE', 'G2G DataForSEO Rank History') }, sheets: [{ properties: { title: TAB, gridProperties: { frozenRowCount: 1 } } }] }, SCOPE);
  const s = { id: j.spreadsheetId, url: j.spreadsheetUrl, created_at: new Date().toISOString() };
  fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(s, null, 1));
  await append(s, [HEADER].concat(firstRows || []));
  L.log('Rank history sheet created:', s.url);
  return s;
}
async function append(s, rows) {
  for (let i = 0; i < rows.length; i += 5000) {
    await G.postJSON('https://sheets.googleapis.com/v4/spreadsheets/' + s.id + '/values/' + encodeURIComponent("'" + TAB + "'!A1") + ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS', { values: rows.slice(i, i + 5000) }, SCOPE);
  }
}
// records: [{date, keyword, tier, category, product, page, url, rank, device, location, depth}]
async function record(records, backfill) {
  if (!enabled() || !records.length) return;
  const login = G.savedLogin();
  const at = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const row = (r) => [r.date, r.keyword, r.tier || '', r.category || '', r.product || '', r.page ? (L.env('SITE_ORIGIN', 'https://www.g2g.com') + r.page) : '', r.url || '', r.rank == null ? '' : r.rank, r.rank == null ? 'no' : 'yes', r.device, r.location, r.depth, at];
  let unsent = []; try { unsent = JSON.parse(fs.readFileSync(UNSENT, 'utf8')); } catch (e) { /* none */ }
  const rows = unsent.concat(records.map(row));
  if (login && login.scope && !/drive\.file/.test(login.scope)) {
    if (state()) { fs.mkdirSync(path.dirname(UNSENT), { recursive: true }); fs.writeFileSync(UNSENT, JSON.stringify(rows)); }
    L.log('Rank history sheet: skipped. Sign in again on /setup/google to allow it (the checks are kept and added when it starts).'); return;
  }
  try {
    const had = state();
    const s = await ensureSheet(had ? [] : (backfill || []).map(row));
    await append(s, rows);
    if (unsent.length) fs.rmSync(UNSENT, { force: true });
    L.log('Rank history sheet: added', rows.length, 'rows');
  } catch (e) {
    if (state()) { fs.mkdirSync(path.dirname(UNSENT), { recursive: true }); fs.writeFileSync(UNSENT, JSON.stringify(rows)); }
    L.log('Rank history sheet NOT updated (the dashboard data is fine' + (state() ? '; ' + rows.length + ' rows will be retried next run' : '') + '):', e.message);
  }
}
module.exports = { record, state, enabled, SCOPE };
