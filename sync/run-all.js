'use strict';
// Runs every connected source, then rebuilds site_daily.csv and writes _sync.json (read by the dashboard).
// Usage: node sync/run-all.js            (daily: refreshes the last SYNC_REFRESH_DAYS days)
//        node sync/run-all.js --full     (re-downloads the whole history window)
//        node sync/run-all.js gsc        (one source only)
const fs = require('fs');
const path = require('path');
const L = require('./lib');

const SOURCES = { gsc: require('./gsc'), ga4: require('./ga4') };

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
  const only = args.filter((x) => !x.startsWith('--'));
  const statusFile = path.join(L.OUT_DIR, '_sync.json');
  let status = { sources: {} };
  try { status = JSON.parse(fs.readFileSync(statusFile, 'utf8')); } catch (e) { /* first run */ }
  status.sources = status.sources || {};
  let ok = 0, failed = 0;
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
  try { buildSiteDaily(); } catch (e) { failed++; console.error('[site_daily] FAILED: ' + e.message); }
  const good = Object.values(status.sources).filter((s) => s.status === 'ok' || s.end);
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
