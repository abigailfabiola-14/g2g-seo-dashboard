// Shared helpers for the G2G SEO dashboard: dates, filters, URL normalisation, aggregation, formatting.
window.SEO = (function () {
  const DAY = 864e5;
  const t = (s) => Date.parse(s + 'T00:00:00Z');
  const addDays = (s, n) => new Date(t(s) + n * DAY).toISOString().slice(0, 10);
  const diffDays = (a, b) => Math.round((t(b) - t(a)) / DAY);
  // The data's date range. The standalone site sets window.__dataRange from its synced data; otherwise the sample range.
  const RANGE = (typeof window !== 'undefined' && window.__dataRange) || {};
  const DATA_START = RANGE.start || '2025-09-01', DATA_END = RANGE.end || '2026-12-15';

  // Same day one calendar month earlier (clamped to the month's last day).
  function addMonths(s, n) {
    const d = new Date(t(s)); const y = d.getUTCFullYear(), m = d.getUTCMonth() + n, day = d.getUTCDate();
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, m, Math.min(day, last))).toISOString().slice(0, 10);
  }
  // Comparison: prev = the same number of days just before; mom = same dates one month earlier; yoy = 364 days earlier (weekdays align).
  function period(p) {
    p = p || {};
    const e = p.end || DATA_END, s = p.start || addDays(e, -27);
    const L = diffDays(s, e) + 1;
    const cmp = p.cmp === 'yoy' ? 'yoy' : p.cmp === 'mom' ? 'mom' : p.cmp === 'none' ? 'none' : 'prev';
    // No comparison: the comparison window is a span with no data, so every comparison value comes out empty.
    if (cmp === 'none') { const ps = '1900-01-01'; return { s, e, ps, pe: addDays(ps, L - 1), L, off: diffDays(ps, s), cmp }; }
    if (cmp === 'mom') { const ps = addMonths(s, -1), pe = addMonths(e, -1); return { s, e, ps, pe, L, off: diffDays(ps, s), cmp }; }
    const off = cmp === 'yoy' ? 364 : L;
    return { s, e, ps: addDays(s, -off), pe: addDays(e, -off), L, off, cmp };
  }
  const CMP_NAME = { prev: 'Prev. period', mom: 'MoM', yoy: 'YoY', none: '' };

  function test(v, q, mode) {
    if (q == null || q === '') return true;
    v = String(v == null ? '' : v);
    const lv = v.toLowerCase(), lq = String(q).toLowerCase().trim();
    const strip = (x) => x.replace(/^https?:\/\/(www\.)?(g2g|offgamers)\.com/, '').replace(/\/$/, '');
    if (mode === 'exact') return strip(lv) === strip(lq);
    if (mode === 'notcontains') return !lv.includes(lq);
    if (mode === 'regex' || mode === 'notregex') {
      let re; try { re = new RegExp(q, 'i'); } catch (err) { return true; }
      return mode === 'regex' ? re.test(v) : !re.test(v);
    }
    return lv.includes(lq);
  }
  // Two conditions joined by AND / OR, read from params with a section prefix.
  function filt(v, p, pre) {
    const a = test(v, p[pre + '_q'], p[pre + '_mode'] || 'contains');
    if (!p[pre + '_q2']) return a;
    const b = test(v, p[pre + '_q2'], p[pre + '_mode2'] || 'contains');
    return p[pre + '_logic'] === 'or' ? (a || b) : (a && b);
  }

  // URL normalisation for GA4 landing page + query string.
  function normalize(u) {
    let x = String(u || '').replace(/^https?:\/\/[^/]+/, '');
    x = x.split('#')[0].split('?')[0];
    x = x.replace(/^\/[a-z]{2}(-[a-z]{2})?(?=\/)/i, '');
    const m = x.match(/^\/offer\/([^/]+)/);
    if (m) x = '/categories/' + m[1];
    // Any deeper page of a category (e.g. /categories/<slug>/offer/group, /categories/<slug>/offer/<id>) belongs to its category page.
    const cat = x.match(/^\/categories\/([^/]+)\/.+/);
    if (cat) x = '/categories/' + cat[1];
    if (x.length > 1) x = x.replace(/\/$/, '');
    return x || '/';
  }

  const pct = (a, b) => (b ? Math.round((a / b - 1) * 1000) / 10 : null);
  const r1 = (v) => (v == null || !isFinite(v) ? null : Math.round(v * 10) / 10);
  const r2 = (v) => (v == null || !isFinite(v) ? null : Math.round(v * 100) / 100);

  // Aggregate keyword–URL rows for current and comparison periods. Exact pairs are never merged.
  function aggPairs(rows, P) {
    const m = new Map();
    for (const x of rows) {
      const d = x.date; let w;
      if (d >= P.s && d <= P.e) w = 'c'; else if (d >= P.ps && d <= P.pe) w = 'p'; else continue;
      const k = x.query + '\u0001' + x.landing_page;
      let a = m.get(k);
      if (!a) { a = { query: x.query, landing_page: x.landing_page, ci: 0, cc: 0, cpw: 0, pi: 0, pc: 0, ppw: 0 }; m.set(k, a); }
      const hasPos = x.position != null && x.impressions > 0; // a day with no impressions has no position
      if (w === 'c') { a.ci += x.impressions; a.cc += x.clicks; if (hasPos) { a.cpw += x.position * x.impressions; a.cw = (a.cw || 0) + x.impressions; } }
      else { a.pi += x.impressions; a.pc += x.clicks; if (hasPos) { a.ppw += x.position * x.impressions; a.pw = (a.pw || 0) + x.impressions; } }
    }
    for (const a of m.values()) {
      a.pos = a.cw ? r1(a.cpw / a.cw) : null;
      a.ppos = a.pw ? r1(a.ppw / a.pw) : null;
      a.mov = a.pos != null && a.ppos != null ? r1(a.ppos - a.pos) : null;
    }
    return m;
  }
  function aggPages(rows, P) {
    const m = new Map();
    for (const x of rows) {
      const d = x.date; let w;
      if (d >= P.s && d <= P.e) w = 'c'; else if (d >= P.ps && d <= P.pe) w = 'p'; else continue;
      let a = m.get(x.landing_page); if (!a) { a = { c: 0, p: 0, ci: 0, pi: 0, cpw: 0, ppw: 0, cw: 0, pw: 0 }; m.set(x.landing_page, a); }
      a[w] += x.clicks;
      if (x.impressions != null) { a[w + 'i'] += x.impressions; if (x.position != null && x.impressions > 0) { a[w + 'pw'] += x.position * x.impressions; a[w + 'w'] += x.impressions; } }
    }
    for (const a of m.values()) { a.pos = a.cw ? r1(a.cpw / a.cw) : null; a.ppos = a.pw ? r1(a.ppw / a.pw) : null; a.mov = a.pos != null && a.ppos != null ? r1(a.ppos - a.pos) : null; }
    return m;
  }
  // DataForSEO daily ranks averaged per keyword + ranked URL over the current and comparison periods.
  // When the period ends on the latest GSC day, checks made after it (up to today) count too, so the latest ranks show.
  function aggRanks(rows, P) {
    const m = new Map(); const toToday = P.e === DATA_END;
    for (const x of rows) {
      if (x.rank == null) continue;
      const d = x.date; let w;
      if (d >= P.s && (d <= P.e || toToday)) w = 'c'; else if (d >= P.ps && d <= P.pe) w = 'p'; else continue;
      const k = x.keyword + '\u0001' + x.landing_page;
      let a = m.get(k); if (!a) { a = { keyword: x.keyword, landing_page: x.landing_page, cs: 0, cn: 0, ps: 0, pn: 0 }; m.set(k, a); }
      a[w + 's'] += x.rank; a[w + 'n']++;
    }
    for (const a of m.values()) { a.pos = a.cn ? r1(a.cs / a.cn) : null; a.ppos = a.pn ? r1(a.ps / a.pn) : null; a.mov = a.pos != null && a.ppos != null ? r1(a.ppos - a.pos) : null; }
    return m;
  }
  // A keyword's position: DataForSEO where it has checks, GSC average position where it doesn't yet.
  // Movement = the shown comparison position − the shown current position.
  function blendPos(dfs, gsc) {
    dfs = dfs || {}; gsc = gsc || {};
    const pos = dfs.pos ?? gsc.pos ?? null, ppos = dfs.ppos ?? gsc.ppos ?? null;
    return { pos, ppos, pos_src: dfs.pos != null ? 'DataForSEO' : gsc.pos != null ? 'GSC' : null, ppos_src: dfs.ppos != null ? 'DataForSEO' : gsc.ppos != null ? 'GSC' : null,
      mov: pos != null && ppos != null ? r1(ppos - pos) : null };
  }
  // Several sources → one label.
  const srcLabel = (list) => { const s = [...new Set(list.filter(Boolean))]; return s.length === 0 ? null : s.length === 1 ? s[0] : 'Mixed'; };
  function aggRevenue(rows, P) {
    const m = new Map();
    for (const x of rows) {
      const d = x.date; let w;
      if (d >= P.s && d <= P.e) w = 'c'; else if (d >= P.ps && d <= P.pe) w = 'p'; else continue;
      const k = normalize(x.landing_page_query);
      let a = m.get(k); if (!a) { a = { c: 0, p: 0, v: new Set() }; m.set(k, a); }
      a[w] += x.revenue; a.v.add(x.landing_page_query);
    }
    return m;
  }
  // Daily series of current vs comparison period, with an anomaly flag (>2.5 sd from trailing 28 days).
  function dailySeries(byDate, P, fields) {
    const out = [];
    for (let i = 0; i < P.L; i++) {
      const d = addDays(P.s, i), pd = addDays(P.ps, i);
      const row = { date: d, prev_date: pd };
      for (const f of fields) {
        const v = byDate.get(d), pv = byDate.get(pd);
        row[f] = v && v[f] != null ? v[f] : null;
        row['prev_' + f] = pv && pv[f] != null ? pv[f] : null;
        const hist = [];
        for (let k = 1; k <= 28; k++) { const h = byDate.get(addDays(d, -k)); if (h && h[f] != null) hist.push(h[f]); }
        let an = false;
        if (row[f] != null && hist.length >= 14) {
          const mu = hist.reduce((s, x) => s + x, 0) / hist.length;
          const sd = Math.sqrt(hist.reduce((s, x) => s + (x - mu) ** 2, 0) / hist.length);
          an = sd > 0 && Math.abs(row[f] - mu) > 2.5 * sd;
        }
        row['anomaly_' + f] = an;
      }
      out.push(row);
    }
    return out;
  }

  const fmtN = (v) => d3.format(',.0f')(v);
  function short(v) {
    const a = Math.abs(v);
    if (a >= 1e9) return d3.format('.3~')(v / 1e9) + 'B';
    if (a >= 1e6) return d3.format('.3~')(v / 1e6) + 'M';
    if (a >= 1e4) return d3.format('.3~')(v / 1e3) + 'K';
    return fmtN(v);
  }
  const dateFmt = d3.utcFormat('%b %-d, %Y');
  const dateShort = d3.utcFormat('%b %-d');
  function fmt(v, kind) {
    if (v == null || v === '' || (typeof v === 'number' && !isFinite(v))) return '—';
    switch (kind) {
      case 'num': return fmtN(+v);
      case 'short': return short(+v);
      case 'usd': return '$' + fmtN(+v);
      case 'usdshort': return '$' + short(+v);
      case 'pct': return (v > 0 ? '+' : '') + (+v).toFixed(1) + '%';
      case 'pctabs': return Math.abs(+v).toFixed(1) + '%';
      case 'p1': return (+v).toFixed(1) + '%';
      case 'pp': return (v > 0 ? '+' : '') + (+v).toFixed(1) + ' pp';
      case 'pos': return (+v).toFixed(1);
      case 'mov': return (v > 0 ? '+' : '') + (+v).toFixed(1);
      case 'signed': return (v > 0 ? '+' : '') + fmtN(+v);
      case 'date': return dateFmt(new Date(t(v)));
      case 'dshort': return dateShort(new Date(t(v)));
      default: return String(v);
    }
  }
  // "good" | "bad" | "flat" class for a change, given which direction is good.
  function tone(v, good) {
    if (v == null || !isFinite(v) || v === 0 || good === 'none') return 'g-flat';
    const up = v > 0;
    return (good === 'down' ? !up : up) ? 'g-good' : 'g-bad';
  }
  const sevRank = { Critical: 0, High: 1, Medium: 2, Low: 3 };
  const enc = (s) => String(s).replace(/%/g, '%25').replace(/&/g, '%26').replace(/=/g, '%3D').replace(/,/g, '%2C');

  return { DAY, DATA_START, DATA_END, addDays, addMonths, diffDays, period, CMP_NAME, aggRanks, blendPos, srcLabel, test, filt, normalize, pct, r1, r2, aggPairs, aggPages, aggRevenue, dailySeries, fmt, short, tone, sevRank, enc, state: { sort: {}, expanded: new Set(), ovMetric: 'clicks', planGroup: 'Not Ranked' } };
})();

// ---- Loaders: the three large GSC / GA4 files are stored one array per series; these expand them to one row per day.
dash.loader('gsc_page_daily', {
  description: 'Expands the file (click, impression and position arrays per landing page, starting at "start") into one row per day and landing page.',
  fn: ({ answer }) => {
    const d0 = Date.parse(answer.start + 'T00:00:00Z'); const data = [];
    for (const s of answer.series) for (let i = 0; i < answer.days; i++) data.push({ date: new Date(d0 + i * 864e5).toISOString().slice(0, 10), landing_page: s.page, clicks: s.clicks[i], impressions: s.impressions ? s.impressions[i] : null, position: s.position ? s.position[i] : null });
    return { data, columns: ['date', 'landing_page', 'clicks', 'impressions', 'position'], meta: answer.meta };
  }
});
dash.loader('gsc_query_page_daily', {
  description: 'Expands the file (arrays per exact query + page pair) into one row per day, query and page.',
  fn: ({ answer }) => {
    const d0 = Date.parse(answer.start + 'T00:00:00Z'); const data = [];
    const dates = []; for (let i = 0; i < answer.days; i++) dates.push(new Date(d0 + i * 864e5).toISOString().slice(0, 10));
    for (const s of answer.series) for (let i = 0; i < answer.days; i++) data.push({ date: dates[i], query: s.query, landing_page: s.page, impressions: s.impressions[i], clicks: s.clicks[i], position: s.position[i] });
    return { data, columns: ['date', 'query', 'landing_page', 'impressions', 'clicks', 'position'], meta: answer.meta };
  }
});
dash.loader('ga4_landing_revenue_daily', {
  description: 'Expands the file (one revenue array per GA4 landing page + query string) into one row per day and URL variant.',
  fn: ({ answer }) => {
    const d0 = Date.parse(answer.start + 'T00:00:00Z'); const data = [];
    const dates = []; for (let i = 0; i < answer.days; i++) dates.push(new Date(d0 + i * 864e5).toISOString().slice(0, 10));
    for (const s of answer.series) for (let i = 0; i < answer.days; i++) data.push({ date: dates[i], landing_page_query: s.landing_page_query, revenue: s.revenue[i] });
    return { data, columns: ['date', 'landing_page_query', 'revenue'], meta: answer.meta };
  }
});
dash.loader('ga4_partner_referrals_daily', {
  description: 'Expands the file (one sessions array per landing page + utm_source, starting at "start") into one row per day, landing page and source.',
  fn: ({ answer }) => {
    const d0 = Date.parse(answer.start + 'T00:00:00Z'); const data = [];
    const dates = []; for (let i = 0; i < answer.days; i++) dates.push(new Date(d0 + i * 864e5).toISOString().slice(0, 10));
    for (const s of answer.series) for (let i = 0; i < answer.days; i++) if (s.sessions[i]) data.push({ date: dates[i], landing_page: s.landing_page, source: s.source || '', sessions: s.sessions[i] });
    return { data, columns: ['date', 'landing_page', 'source', 'sessions'], meta: (answer.meta || []).concat(answer.filter ? [{ label: 'GA4 filter', value: answer.filter }] : []) };
  }
});
dash.loader('ga4_ai_referrals_daily', {
  description: 'Expands the file (one sessions and users array per AI session source, starting at "start") into one row per day and source.',
  fn: ({ answer }) => {
    const d0 = Date.parse(answer.start + 'T00:00:00Z'); const data = [];
    const dates = []; for (let i = 0; i < answer.days; i++) dates.push(new Date(d0 + i * 864e5).toISOString().slice(0, 10));
    for (const s of answer.series) for (let i = 0; i < answer.days; i++) if (s.sessions[i]) data.push({ date: dates[i], source: s.source, sessions: s.sessions[i], users: (s.users || [])[i] || 0 });
    return { data, columns: ['date', 'source', 'sessions', 'users'], meta: (answer.meta || []).concat(answer.filter ? [{ label: 'GA4 filter', value: answer.filter }] : []) };
  }
});
dash.loader('dataforseo_rank_daily', {
  description: 'Expands the file (one daily rank_group array per keyword + ranked URL, starting at "start") into one row per day; landing_page is the ranked URL without its domain.',
  fn: ({ answer }) => {
    const d0 = Date.parse(answer.start + 'T00:00:00Z'); const data = [];
    const dates = []; for (let i = 0; i < answer.days; i++) dates.push(new Date(d0 + i * 864e5).toISOString().slice(0, 10));
    for (const s of answer.series) {
      const path = String(s.ranked_url).replace(/^https?:\/\/[^/]+/, '') || '/';
      for (let i = 0; i < answer.days; i++) data.push({ date: dates[i], keyword: s.keyword, landing_page: path, ranked_url: s.ranked_url, rank: s.rank_group[i] });
    }
    const meta = (answer.meta || []).concat([{ label: 'Search engine', value: [answer.search_engine, answer.location, answer.language, answer.device].filter(Boolean).join(' · ') }]);
    return { data, columns: ['date', 'keyword', 'landing_page', 'ranked_url', 'rank'], meta };
  }
});
