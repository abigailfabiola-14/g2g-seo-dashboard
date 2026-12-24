// Standalone runtime for the G2G SEO dashboard.
// Provides the small `dash` and `claude` APIs the page code (core.js, calcs.js, draw.js) was written against,
// so the same code runs outside Claude: datasets load from /data (see datasets.json), saved rows go to /api/store.
(function () {
  window.__standalone = true;
  const CFG = { datasets: {}, params: {} };
  const loaders = {}, calcs = {}, draws = {};
  const cache = {};       // dataset id -> {status, data, columns, message}
  let calcCache = {};     // calc id -> result, cleared whenever data or params change
  const PKEY = 'g2g-seo-params';
  let params = {};
  let ready = false, scheduled = false;

  // A stable per-browser id stands in for the signed-in user (used for each person's saved presets).
  function userId() {
    let id = null;
    try { id = localStorage.getItem('g2g-seo-user'); } catch (e) { /* storage blocked */ }
    if (!id) { id = 'u_' + Math.random().toString(36).slice(2, 12); try { localStorage.setItem('g2g-seo-user', id); } catch (e) { /* ignore */ } }
    return id;
  }

  // csvParseRows (not csvParse) so no code is generated at runtime: the page's Content-Security-Policy forbids eval.
  function parseCSV(text) {
    const rows = d3.csvParseRows(text.replace(/^\uFEFF/, ''));
    const columns = rows.shift() || [];
    const data = rows.filter((r) => r.length > 1 || (r[0] || '') !== '').map((r) => {
      const o = {}; columns.forEach((k, i) => { const v = r[i]; o[k] = v === '' || v == null ? null : v; }); return o;
    });
    return { data, columns };
  }

  async function fetchDataset(id) {
    const ds = CFG.datasets[id];
    if (!ds) return { status: 'missing', data: [] };
    if (ds.kind === 'store') {
      const path = ds.path.replace('/users/me/', '/users/' + userId() + '/');
      const r = await fetch('api/store?path=' + encodeURIComponent(path), { cache: 'no-store' });
      if (!r.ok) throw new Error('Store read failed (' + r.status + ')');
      const j = await r.json();
      return { status: 'ok', data: j.rows || [], columns: j.rows && j.rows[0] ? Object.keys(j.rows[0]) : [] };
    }
    const r = await fetch('data/' + ds.file, { cache: 'no-cache' });
    if (!r.ok) throw new Error('Could not load ' + ds.file + ' (' + r.status + ')');
    if (ds.format === 'json') {
      const answer = await r.json();
      if (loaders[id]) { const out = await loaders[id].fn({ answer, items: [answer], args: {} }); return { status: 'ok', data: out.data || out.rows || out, columns: out.columns || [] }; }
      return { status: 'ok', data: Array.isArray(answer) ? answer : answer.rows || answer.data || [], columns: [] };
    }
    return { status: 'ok', ...parseCSV(await r.text()) };
  }

  function load(id) {
    if (cache[id]) return cache[id];
    cache[id] = { status: 'loading', data: [] };
    fetchDataset(id)
      .then((res) => { cache[id] = res; })
      .catch((e) => { console.error('[dashboard] dataset ' + id, e); cache[id] = { status: 'error', data: [], message: e.message }; })
      .finally(() => { calcCache = {}; schedule(); });
    return cache[id];
  }

  function data(id) {
    const c = calcs[id];
    if (!c) return CFG.datasets[id] ? load(id) : { status: 'missing', data: [] };
    if (calcCache[id]) return calcCache[id];
    const ins = c.inputs.map((i) => data(i));
    const bad = ins.find((r) => r.status !== 'ok');
    if (bad) return { status: bad.status === 'missing' ? 'error' : bad.status, data: null, message: bad.message };
    let out;
    try { out = { status: 'ok', data: c.fn(...ins.map((r) => r.data)) }; }
    catch (e) { console.error('[dashboard] calc ' + id, e); out = { status: 'error', data: null, message: e.message }; }
    calcCache[id] = out;
    return out;
  }

  function visible(el) { return el.isConnected && !el.closest('[hidden]'); }
  function runDraw(name) {
    const fn = draws[name]; if (!fn) return;
    document.querySelectorAll('[data-draw="' + name + '"]').forEach((el) => {
      if (!visible(el)) return;
      try { fn(el); } catch (e) { console.error('[dashboard] draw ' + name, e); }
    });
  }
  function drawAll() { scheduled = false; if (!ready) return; for (const n of Object.keys(draws)) runDraw(n); }
  function schedule() { if (scheduled) return; scheduled = true; requestAnimationFrame(drawAll); }

  window.dash = {
    colors: ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)'],
    loader(id, o) { loaders[id] = o; },
    calc(id, o) { calcs[id] = o; },
    data,
    draw(name, fn) {
      if (typeof fn === 'function') { draws[name] = fn; if (ready) schedule(); }
      else if (fn && typeof fn === 'object') { draws[name] = (el) => { if (!el.__made && fn.mount) el.__made = fn.mount(el) || true; if (fn.update) fn.update(el, el.__made); }; }
      else runDraw(name);
    },
    params() { return { ...params }; },
    setParams(o) { params = { ...params, ...o }; try { localStorage.setItem(PKEY, JSON.stringify(params)); } catch (e) { /* ignore */ } calcCache = {}; schedule(); },
    resetParams() { params = { ...CFG.params }; try { localStorage.removeItem(PKEY); } catch (e) { /* ignore */ } calcCache = {}; schedule(); },
    refresh(id) { delete cache[id]; calcCache = {}; load(id); schedule(); },
    setLink(name) { try { history.replaceState(null, '', '#' + name); } catch (e) { /* ignore */ } },
    onData(fn) { fn(); },
  };

  // Saved rows: each person's presets and the shared findings / actions.
  function refreshStores() { for (const [id, ds] of Object.entries(CFG.datasets)) if (ds.kind === 'store') delete cache[id]; calcCache = {}; schedule(); }
  async function send(body) {
    const r = await fetch('api/store', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error('Save failed (' + r.status + ')');
    const j = await r.json(); refreshStores(); return j;
  }
  const db = {
    doc: (path) => ({
      set: (d) => send({ op: 'set', path, data: d }),
      update: (d) => send({ op: 'update', path, data: d }),
      delete: () => send({ op: 'delete', path }),
    }),
    collection: (path) => ({ add: (d) => send({ op: 'add', path, data: d }) }),
  };
  window.claude = { use: async (name) => (name === 'db' ? db : name === 'user' ? { id: async () => userId() } : {}) };

  // Boot: read config, then let the page scripts (already registered) draw.
  const addDays = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const SOURCE_NAMES = { gsc: 'GSC', ga4: 'GA4', dataforseo: 'DataForSEO', peec: 'Peec AI', tierlist: 'Final Tier List', events: 'External events', paidlinks: 'Paid placement sheet', snapshot: 'Weekly Snapshot' };
  // _sync.json says which sources are live and what dates the data covers (sample copy until the first sync).
  function showSync(st) {
    const live = Object.entries((st && st.sources) || {}).filter(([, v]) => v.status === 'ok' || v.status === 'partial' || v.end);
    const failed = Object.entries((st && st.sources) || {}).filter(([, v]) => v.status === 'error');
    const el = document.getElementById('sync-note'); // the header note was removed; kept for a page that adds one back
    if (!el || !live.length) return;
    const when = st.updated_at ? new Date(st.updated_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
    const liveKeys = live.map(([k]) => k);
    let t = 'Live data: ' + liveKeys.map((k) => SOURCE_NAMES[k] || k).join(', ') + ' (data to ' + st.data_end + (when ? ', synced ' + when : '') + '). ';
    if (liveKeys.includes('dataforseo') && st.sources.dataforseo.start) t += 'DataForSEO ranks since ' + st.sources.dataforseo.start + '. ';
    const sample = (liveKeys.includes('dataforseo') ? [] : ['DataForSEO']).concat(['SEMrush'], liveKeys.includes('peec') ? [] : ['Peec AI'], ['Screaming Frog', 'the action tracker seeds'].concat(liveKeys.includes('snapshot') ? [] : ['the weekly snapshot']));
    t += sample.join(', ').replace(/, ([^,]*)$/, ' and $1') + ' are still sample data.';
    if (failed.length) t += ' Last sync failed for ' + failed.map(([k]) => SOURCE_NAMES[k] || k).join(', ') + '.';
    el.textContent = t;
  }
  window.__dashBoot = Promise.all([
    fetch('data/datasets.json', { cache: 'no-cache' }).then((r) => r.json()),
    fetch('data/_sync.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]).then(([cfg, st]) => {
    CFG.datasets = cfg.datasets; CFG.params = cfg.params || {};
    if (st && st.data_end) window.__dataRange = { start: st.data_start, end: st.data_end };
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(PKEY) || '{}'); } catch (e) { saved = {}; }
    delete saved.start; delete saved.end; // the period always opens on the latest 28 days of data
    params = { ...CFG.params, ...saved };
    if (window.__dataRange) { params.end = window.__dataRange.end; params.start = addDays(window.__dataRange.end, -6); } // default: last 7 days up to the latest data day
    window.__syncStatus = st;
  });
  // Page scripts load only after the config is in, so their first read of the filters sees the defaults.
  function addScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.body.appendChild(s); }); }
  window.__dashStart = function (scripts) {
    window.__dashBoot.then(async () => {
      if (window.__syncStatus) showSync(window.__syncStatus);
      for (const src of scripts) await addScript(src);
      ready = true;
      drawAll();
      new MutationObserver(schedule).observe(document.getElementById('dash-root'), { attributes: true, attributeFilter: ['hidden'], subtree: true });
      let t = null, lastW = 0;
      new ResizeObserver((es) => { const w = Math.round(es[0].contentRect.width); if (w === lastW) return; lastW = w; clearTimeout(t); t = setTimeout(schedule, 120); }).observe(document.getElementById('dash-root'));
    });
  };
})();
