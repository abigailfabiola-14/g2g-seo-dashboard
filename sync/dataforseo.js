'use strict';
// DataForSEO SERP API (Google Organic, standard queue) → dataforseo_rank_daily.json
// Each run posts one SERP check per tracked keyword for today, then collects the results:
// the rank_group of every g2g result in the top DATAFORSEO_DEPTH, with the URL that ranks.
// DataForSEO keeps no daily history for a keyword, so the history starts with the first run.
const fs = require('fs');
const path = require('path');
const L = require('./lib');

const API = 'https://api.dataforseo.com/v3';
const CACHE = path.join(L.STORAGE_DIR, 'sync-cache', 'dataforseo_tasks.json');
const OUT = 'dataforseo_rank_daily.json';
const RS = require('./rank-sheet');

function settings() {
  const login = L.env('DATAFORSEO_LOGIN', ''), password = L.env('DATAFORSEO_PASSWORD', '');
  if (!login || !password) throw new Error('Set DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD (from app.dataforseo.com → API Access).');
  return {
    auth: 'Basic ' + Buffer.from(login + ':' + password).toString('base64'),
    location: L.int('DATAFORSEO_LOCATION_CODE', 2840), language: L.env('DATAFORSEO_LANGUAGE_CODE', 'en'),
    device: L.env('DATAFORSEO_DEVICE', 'desktop'), depth: L.int('DATAFORSEO_DEPTH', 100), priority: L.int('DATAFORSEO_PRIORITY', 1),
    waitMin: L.int('DATAFORSEO_WAIT_MINUTES', 20), extraFromGsc: L.int('DATAFORSEO_TOP_GSC_QUERIES_PER_PAGE', 0),
    host: new URL(L.env('SITE_ORIGIN', 'https://www.g2g.com')).hostname.replace(/^www\./, ''),
    history: L.int('SYNC_HISTORY_DAYS', 486),
    dailyTiers: L.env('DATAFORSEO_DAILY_TIERS', 'T1').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean), otherEvery: Math.max(1, L.int('DATAFORSEO_OTHER_EVERY_DAYS', 7)),
  };
}
async function call(S, method, p, body) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(API + p, { method, headers: { Authorization: S.auth, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const j = await res.json().catch(() => ({}));
    if ((res.status === 429 || res.status >= 500) && attempt < 5) { await new Promise((r) => setTimeout(r, 3000 * attempt)); continue; }
    if (res.status === 401 || j.status_code === 40100 || j.status_code === 40101) throw new Error('DataForSEO rejected the login/password (check DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD from API Access, not your website password).');
    if (!res.ok || (j.status_code && j.status_code !== 20000)) throw new Error('DataForSEO ' + p + ': ' + (j.status_message || res.status));
    return j;
  }
}
const readCache = () => { let c; try { c = JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch (e) { c = {}; } c.pending = c.pending || {}; c.posted = c.posted || {}; c.lastPosted = c.lastPosted || {}; return c; };
const writeCache = (c) => { fs.mkdirSync(path.dirname(CACHE), { recursive: true }); fs.writeFileSync(CACHE, JSON.stringify(c, null, 1)); };

// The keywords to check: every Main Keyword (with its tier, category, product and assigned URL from the tier list),
// plus (optionally) each priority page's top GSC queries.
function keywords(S) {
  const set = new Map(); // lower case → {keyword as written, tier, …}
  const add = (k, meta) => { const low = String(k).trim().toLowerCase(); if (low && !set.has(low)) set.set(low, { keyword: String(k).trim(), ...meta }); };
  const text = L.readData('main_keyword_assignments.csv');
  for (const r of text ? L.parseCSV(text) : []) if (r.main_keyword) add(r.main_keyword, { tier: r.tier || '', category: r.category || '', product: r.product || '', page: r.landing_page });
  if (S.extraFromGsc > 0) {
    const t = L.readSynced('gsc_query_page_daily.json');
    if (t) {
      const q = JSON.parse(t); const byPage = new Map();
      for (const s of q.series) { const clicks = s.clicks.slice(-28).reduce((a, b) => a + (b || 0), 0); if (!byPage.has(s.page)) byPage.set(s.page, []); byPage.get(s.page).push([s.query, clicks]); }
      for (const [p, list] of byPage) list.sort((a, b) => b[1] - a[1]).slice(0, S.extraFromGsc).forEach(([k]) => add(k, { tier: '', page: p }));
    }
  }
  return [...set.values()];
}
// Daily for the tiers in DATAFORSEO_DAILY_TIERS (default T1); every DATAFORSEO_OTHER_EVERY_DAYS days (default 7) for the rest.
function due(S, c, k, today) {
  const last = c.lastPosted[k.keyword.toLowerCase()];
  if (S.dailyTiers.includes(String(k.tier).trim().toUpperCase())) return last !== today;
  return !last || last <= L.addDays(today, -S.otherEvery);
}

// Step 1 (start of the sync): post today's checks. Already-posted keywords for today are skipped.
async function post() {
  const S = settings(); const c = readCache(); const today = L.today();
  try { const u = await call(S, 'GET', '/appendix/user_data'); const m = u.tasks && u.tasks[0] && u.tasks[0].result && u.tasks[0].result[0]; if (m && m.money) L.log('DataForSEO balance: $' + Number(m.money.balance).toFixed(2)); } catch (e) { if (/rejected/.test(e.message)) throw e; }
  // Backfill lastPosted from older runs' posting log.
  for (const [d, list] of Object.entries(c.posted)) for (const k of list || []) { const low = String(k).toLowerCase(); if (!c.lastPosted[low] || c.lastPosted[low] < d) c.lastPosted[low] = d; }
  const all = keywords(S);
  const todo = all.filter((k) => due(S, c, k, today));
  const daily = todo.filter((k) => S.dailyTiers.includes(String(k.tier).trim().toUpperCase())).length;
  if (!todo.length) { L.log('DataForSEO: nothing due today (' + all.length + ' keywords tracked)'); return 0; }
  let posted = 0;
  for (let i = 0; i < todo.length; i += 100) { // at most 100 tasks per request
    const part = todo.slice(i, i + 100);
    const j = await call(S, 'POST', '/serp/google/organic/task_post', part.map((k) => ({ keyword: k.keyword, location_code: S.location, language_code: S.language, device: S.device, depth: S.depth, priority: S.priority, tag: k.keyword })));
    for (const t of j.tasks || []) {
      const kw = t.data && t.data.keyword; const meta = part.find((k) => k.keyword === kw) || { keyword: kw };
      if (t.status_code === 20100 && t.id) { c.pending[t.id] = { ...meta, posted: today }; (c.posted[today] = c.posted[today] || []).push(kw); c.lastPosted[String(kw).toLowerCase()] = today; posted++; }
      else L.log('DataForSEO task not created for "' + (t.data && t.data.keyword) + '": ' + t.status_message);
    }
  }
  for (const d of Object.keys(c.posted)) if (d < L.addDays(today, -7)) delete c.posted[d];
  writeCache(c);
  L.log('DataForSEO: posted', posted, 'checks:', daily, 'daily (' + S.dailyTiers.join('/') + ') +', posted - daily, 'weekly-schedule ·', S.device + ', location ' + S.location + ', top ' + S.depth);
  return posted;
}

// Step 2 (end of the sync): collect finished checks, waiting up to DATAFORSEO_WAIT_MINUTES. Unfinished ones are collected next run.
async function collect() {
  const S = settings(); const c = readCache();
  const found = []; // {date, keyword, url, rank}
  const records = []; // one per check (and per ranked g2g URL) for the rank history sheet
  const checked = new Set(); // keyword|date pairs that returned, even with no g2g result
  const deadline = Date.now() + S.waitMin * 60e3;
  let cost = 0;
  while (Object.keys(c.pending).length) {
    for (const id of Object.keys(c.pending)) {
      let j;
      try { j = await call(S, 'GET', '/serp/google/organic/task_get/regular/' + id); }
      catch (e) { L.log('DataForSEO task', id, e.message); continue; }
      const t = (j.tasks || [])[0] || {};
      if (t.status_code === 40601 || t.status_code === 40602) continue; // still in the queue
      const meta = c.pending[id]; delete c.pending[id];
      if (t.status_code !== 20000) { L.log('DataForSEO check failed for "' + meta.keyword + '": ' + t.status_message); continue; }
      cost += t.cost || 0;
      const r = (t.result || [])[0]; if (!r) continue;
      const date = String(r.datetime || meta.posted).slice(0, 10); const kw = meta.keyword || r.keyword || '';
      checked.add(kw + '|' + date);
      const seen = new Set(); const before = found.length;
      for (const it of r.items || []) {
        if (it.type !== 'organic' || !it.url) continue;
        let host = ''; try { host = new URL(it.url).hostname.replace(/^www\./, ''); } catch (e) { continue; }
        if (host !== S.host) continue;
        const url = 'https://' + new URL(it.url).hostname + L.toPath(it.url);
        if (seen.has(url)) continue; seen.add(url); // keep the best rank of each URL
        found.push({ date, keyword: kw, url, rank: it.rank_group });
        records.push({ ...meta, date, keyword: kw, url, rank: it.rank_group, device: S.device, location: S.location, depth: S.depth });
      }
      if (found.length === before) records.push({ ...meta, date, keyword: kw, url: '', rank: null, device: S.device, location: S.location, depth: S.depth });
    }
    if (!Object.keys(c.pending).length || Date.now() > deadline) break;
    L.log('DataForSEO: waiting for', Object.keys(c.pending).length, 'checks…');
    await new Promise((r) => setTimeout(r, 30e3));
  }
  writeCache(c);
  if (Object.keys(c.pending).length) L.log('DataForSEO:', Object.keys(c.pending).length, 'checks still queued; they will be collected on the next run');
  L.log('DataForSEO: collected', checked.size, 'checks, g2g ranked in', new Set(found.map((f) => f.keyword + '|' + f.date)).size, '· cost $' + cost.toFixed(4));
  if (!checked.size) return readRange();

  // Merge into the history file: one series per keyword + ranked URL, one value per day.
  const old = L.readSynced(OUT); let start = L.today();
  try { const o = JSON.parse(old); if (o && o.synced) start = o.start; } catch (e) { /* first run */ }
  const dates = [...checked].map((x) => x.split('|')[1]).concat(found.map((f) => f.date)).sort();
  if (dates[0] < start) start = dates[0];
  let end = dates[dates.length - 1]; try { const o = JSON.parse(old); if (o && o.synced) { const oe = L.addDays(o.start, o.days - 1); if (oe > end) end = oe; } } catch (e) { /* first run */ }
  const minStart = L.addDays(end, -(S.history - 1)); if (start < minStart) start = minStart;
  const fresh = new Map();
  for (const f of found) {
    const k = f.keyword + '\u0001' + f.url;
    if (!fresh.has(k)) fresh.set(k, { keyFields: { keyword: f.keyword, ranked_url: f.url }, window: [], byDate: new Map() });
    fresh.get(k).byDate.set(f.date, { rank_group: f.rank });
  }
  const out = L.mergeColumnar(old, fresh, { keys: ['keyword', 'ranked_url'], metrics: ['rank_group'], start, end, fill: { rank_group: null } });
  Object.assign(out, { search_engine: 'google.com', location: 'location_code ' + S.location, language: S.language, device: S.device,
    meta: [{ label: 'Source', value: 'DataForSEO SERP API, Google Organic (standard queue), rank_group of ' + S.host + ' results in the top ' + S.depth }, { label: 'Synced', value: new Date().toISOString() }] });
  L.writeData(OUT, JSON.stringify(out));
  // The first time, the sheet also gets the history already collected.
  const backfill = RS.state() ? null : historyRows(old, records);
  await RS.record(records, backfill);
  return { start, end };
}
// Checks already in the history file (before this run), as sheet rows.
function historyRows(oldText, skip) {
  try {
    const o = JSON.parse(oldText); if (!o || !o.synced) return [];
    const done = new Set(skip.map((r) => r.keyword + '|' + r.date)); const rows = [];
    const meta = new Map(keywords(settings()).map((k) => [k.keyword.toLowerCase(), k]));
    const loc = String(o.location || '').replace(/^location_code /, '');
    for (const s of o.series) s.rank_group.forEach((v, i) => { if (v == null) return; const date = L.addDays(o.start, i); if (done.has(s.keyword + '|' + date)) return; rows.push({ ...(meta.get(String(s.keyword).toLowerCase()) || {}), date, keyword: s.keyword, url: s.ranked_url, rank: v, device: o.device, location: loc, depth: '' }); });
    return rows.sort((a, b) => (a.date < b.date ? -1 : 1));
  } catch (e) { return []; }
}
function readRange() { try { const o = JSON.parse(L.readSynced(OUT)); return { start: o.start, end: L.addDays(o.start, o.days - 1) }; } catch (e) { return { start: null, end: null }; } }
const configured = () => !!(L.env('DATAFORSEO_LOGIN', '') && L.env('DATAFORSEO_PASSWORD', ''));
module.exports = { post, collect, configured };
