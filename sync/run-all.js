'use strict';
// Runs every connected source, then rebuilds site_daily.csv and writes _sync.json (read by the dashboard).
// Usage: node sync/run-all.js            (daily: refreshes the last SYNC_REFRESH_DAYS days)
//        node sync/run-all.js --full     (re-downloads the whole history window)
//        node sync/run-all.js gsc        (one source only: tierlist, gsc, ga4, peec or dataforseo)
//        node sync/run-all.js snapshot   (Weekly Snapshot: runs only when named, from the tab's Refresh data button)
const fs = require('fs');
const path = require('path');
const L = require('./lib');

const SOURCES = { gsc: require('./gsc'), ga4: require('./ga4') };
const DFS = require('./dataforseo');
const TIER = require('./tierlist');
const PEEC = require('./peec');
const EVENTS = require('./events');
const PAID = require('./paidlinks');
const SNAP = require('./snapshot');
// Sources whose dates set the dashboard's date range. DataForSEO only starts building history with its first run.
const RANGE_SOURCES = ['gsc', 'ga4'];

function buildSiteDaily() {
  const read = (n) => { const f = path.join(L.STORAGE_DIR, 'sync-cache', n); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; };
  const g = read('gsc_site.json'), a = read('ga4_site.json');
  if (!g && !a) return;
  const rows = new Map();
  const add = (c, fn) => { if (!c) return; const s = c.series[0]; for (let i = 0; i < c.days; i++) { const d = L.addDays(c.start, i); const r = rows.get(d) || { date: d }; fn(r, s, i); rows.set(d, r); } };
  add(g, (r, s, i) => { r.gsc_clicks = s.clicks[i]; r.gsc_impressions = s.impressions[i]; r.gsc_avg_position = s.position[i]; });
  add(a, (r, s, i) => { r.ga4_organic_revenue = s.revenue[i]; });
  const out = [...rows.values()].sort((x, y) => (x.date < y.date ? -1 : 1));
  L.writeData('site_daily.csv', L.toCSV(['date', 'gsc_clicks', 'gsc_impressions', 'gsc_avg_position', 'ga4_organic_revenue'], out));
}

(async () => {
  const args = process.argv.slice(2); const full = args.includes('--full');
  // One sync at a time (the built-in daily sync, "Run sync now", "Refresh data" or a Coolify task).
  const lockFile = path.join(L.STORAGE_DIR, 'sync.lock');
  fs.mkdirSync(L.STORAGE_DIR, { recursive: true });
  try { fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, started: new Date().toISOString() }), { flag: 'wx' }); }
  catch (e) {
    let other = null; try { other = JSON.parse(fs.readFileSync(lockFile, 'utf8')); } catch (e2) { /* unreadable */ }
    let alive = false; try { if (other && other.pid) { process.kill(other.pid, 0); alive = true; } } catch (e3) { alive = e3.code === 'EPERM'; }
    if (alive && other.started && Date.now() - Date.parse(other.started) < 3 * 3600 * 1000) {
      console.error('Another sync is already running (started ' + other.started + '). Try again when it has finished.');
      process.exit(75);
    }
    fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, started: new Date().toISOString() }));
  }
  process.on('exit', () => { try { if (JSON.parse(fs.readFileSync(lockFile, 'utf8')).pid === process.pid) fs.unlinkSync(lockFile); } catch (e) { /* gone */ } });
  const only = args.filter((x) => !x.startsWith('--'));
  const statusFile = path.join(L.OUT_DIR, '_sync.json');
  let status = { sources: {} };
  try { status = JSON.parse(fs.readFileSync(statusFile, 'utf8')); } catch (e) { /* first run */ }
  status.sources = status.sources || {};
  let ok = 0, failed = 0;
  // The tier list comes first: GSC and DataForSEO use its URLs and Main Keywords.
  if (TIER.configured() && (!only.length || only.includes('tierlist') || only.includes('gsc') || only.includes('dataforseo'))) {
    try { L.log('— TIER LIST —'); const t = await TIER.run(); status.sources.tierlist = { status: 'ok', synced_at: new Date().toISOString(), ...t }; ok++; }
    catch (e) { failed++; console.error('[tierlist] FAILED (keeping the last copy): ' + e.message); status.sources.tierlist = { ...(status.sources.tierlist || {}), status: 'error', error: e.message, failed_at: new Date().toISOString() }; }
  }
  // DataForSEO checks are queued first, so they are processed while GSC and GA4 download.
  const dfs = DFS.configured() && (!only.length || only.includes('dataforseo'));
  let dfsPosted = false;
  if (dfs) {
    try { L.log('— DATAFORSEO (post) —'); await DFS.post(); dfsPosted = true; }
    catch (e) { failed++; console.error('[dataforseo] FAILED: ' + e.message); status.sources.dataforseo = { ...(status.sources.dataforseo || {}), status: 'error', error: e.message, failed_at: new Date().toISOString() }; }
  }
  for (const [name, mod] of Object.entries(SOURCES)) {
    if (only.length && !only.includes(name)) continue;
    const t0 = Date.now();
    try {
      L.log('— ' + name.toUpperCase() + ' —');
      const r = await mod.run({ full });
      status.sources[name] = { status: 'ok', synced_at: new Date().toISOString(), start: r.start, end: r.end, seconds: Math.round((Date.now() - t0) / 1000) };
      ok++;
    } catch (e) {
      failed++;
      console.error('[' + name + '] FAILED: ' + e.message);
      status.sources[name] = { ...(status.sources[name] || {}), status: 'error', error: e.message, failed_at: new Date().toISOString() };
    }
  }
  if (PEEC.configured() && (!only.length || only.includes('peec'))) {
    const t0 = Date.now();
    try { L.log('— PEEC AI —'); const r = await PEEC.run({ full }); status.sources.peec = { status: 'ok', synced_at: new Date().toISOString(), ...r, seconds: Math.round((Date.now() - t0) / 1000) }; ok++; }
    catch (e) { failed++; console.error('[peec] FAILED (keeping the last copy): ' + e.message); status.sources.peec = { ...(status.sources.peec || {}), status: 'error', error: e.message, failed_at: new Date().toISOString() }; }
  }
  if (dfsPosted) {
    const t0 = Date.now();
    try { L.log('— DATAFORSEO (collect) —'); const r = await DFS.collect(); status.sources.dataforseo = { status: 'ok', synced_at: new Date().toISOString(), start: r.start, end: r.end, seconds: Math.round((Date.now() - t0) / 1000) }; ok++; }
    catch (e) { failed++; console.error('[dataforseo] FAILED: ' + e.message); status.sources.dataforseo = { ...(status.sources.dataforseo || {}), status: 'error', error: e.message, failed_at: new Date().toISOString() }; }
  }
  // Weekly Snapshot: G2G (and OffGamers when set) organic clicks and revenue per market, and AI assistant traffic.
  // Weekly Snapshot: only when asked for by name (the tab's Refresh data button runs `run-all.js snapshot`), never in the daily sync.
  if (SNAP.configured() && only.includes('snapshot')) {
    const t0 = Date.now();
    try { L.log('— WEEKLY SNAPSHOT —'); const r = await SNAP.run(); status.sources.snapshot = { status: r.warning ? 'partial' : 'ok', synced_at: new Date().toISOString(), ...r, seconds: Math.round((Date.now() - t0) / 1000) }; ok++; }
    catch (e) { failed++; console.error('[snapshot] FAILED (keeping the last copy): ' + e.message); status.sources.snapshot = { ...(status.sources.snapshot || {}), status: 'error', error: e.message, failed_at: new Date().toISOString() }; }
  }
  // Off-page: the team's paid placement sheet → Backlink monitoring.
  if (PAID.configured() && (!only.length || only.includes('paidlinks'))) {
    const t0 = Date.now();
    try { L.log('— PAID PLACEMENT SHEET —'); const r = await PAID.run(); status.sources.paidlinks = { status: 'ok', synced_at: new Date().toISOString(), ...r, seconds: Math.round((Date.now() - t0) / 1000) }; ok++; }
    catch (e) { failed++; console.error('[paidlinks] FAILED (keeping the last copy): ' + e.message); status.sources.paidlinks = { ...(status.sources.paidlinks || {}), status: 'error', error: e.message, failed_at: new Date().toISOString() }; }
  }
  // External factors: Google Search Status Dashboard + the SEO News & Keyword Radar sheet.
  if (EVENTS.configured() && (!only.length || only.includes('events'))) {
    const t0 = Date.now();
    try { L.log('— EXTERNAL EVENTS —'); const r = await EVENTS.run(); status.sources.events = { status: r.warning ? 'partial' : 'ok', synced_at: new Date().toISOString(), ...r, seconds: Math.round((Date.now() - t0) / 1000) }; ok++; }
    catch (e) { failed++; console.error('[events] FAILED (keeping the last copy): ' + e.message); status.sources.events = { ...(status.sources.events || {}), status: 'error', error: e.message, failed_at: new Date().toISOString() }; }
  }
  try { buildSiteDaily(); } catch (e) { failed++; console.error('[site_daily] FAILED: ' + e.message); }
  const good = Object.entries(status.sources).filter(([n, s]) => RANGE_SOURCES.includes(n) && (s.status === 'ok' || s.end)).map(([, s]) => s);
  if (good.length) {
    status.mode = 'live';
    status.data_end = good.map((s) => s.end).sort()[0];
    status.data_start = good.map((s) => s.start).sort().slice(-1)[0];
  }
  status.updated_at = new Date().toISOString();
  fs.mkdirSync(L.OUT_DIR, { recursive: true });
  fs.writeFileSync(statusFile, JSON.stringify(status, null, 2));
  L.log('done:', ok, 'ok,', failed, 'failed');
  process.exit(failed && !ok ? 1 : 0);
})();
