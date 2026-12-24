// Drawings and interactions for the G2G SEO dashboard.
const S = SEO.state;
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

// ---------- generic value / change drawings
function findRow(node) {
  const d = dash.data(node.dataset.source);
  if (d.status !== 'ok' || !Array.isArray(d.data)) return { d, row: null };
  let row = null;
  if (node.dataset.where) {
    const conds = node.dataset.where.split('&').map((s) => s.split('=').map(decodeURIComponent));
    row = d.data.find((r) => conds.every(([k, v]) => String(r[k]) === v));
  } else if (node.dataset.row != null) row = d.data[+node.dataset.row];
  return { d, row };
}
dash.draw('v', (node) => {
  const { d, row } = findRow(node);
  const big = node.classList.contains('g-kpi-v');
  if (d.status === 'loading') { node.textContent = big ? '' : '—'; if (big) node.classList.add('dash-skeleton'); return; }
  node.classList.remove('dash-skeleton');
  node.textContent = row ? SEO.fmt(row[node.dataset.field], node.dataset.fmt) : '—';
});
dash.draw('chg', (node) => {
  const { row } = findRow(node);
  const v = row ? row[node.dataset.field] : null;
  node.textContent = SEO.fmt(v, node.dataset.fmt);
  node.className = 'g-chg ' + SEO.tone(v, node.dataset.good);
});
// "average position improved from 5.3 to 5.0" (lower is better)
dash.draw('pos-lede', (node) => {
  const d = dash.data('kpi_overview');
  const r = d.status === 'ok' ? d.data.find((x) => x.key === 'position') : null;
  if (!r || r.current == null) { node.textContent = 'average position —'; return; }
  const c = SEO.fmt(r.current, 'pos'), p = r.previous == null ? null : SEO.fmt(r.previous, 'pos');
  node.textContent = p == null ? 'average position ' + c : c === p ? 'average position held at ' + c
    : 'average position ' + (r.current < r.previous ? 'improved' : 'worsened') + ' from ' + p + ' to ' + c;
});
dash.draw('dir', (node) => {
  const d = dash.data('kpi_overview');
  const r = d.status === 'ok' ? d.data.find((x) => x.key === node.dataset.key) : null;
  node.textContent = !r || r.change_pct == null ? '—' : r.change_pct > 0 ? 'up' : r.change_pct < 0 ? 'down' : 'flat';
});
const cmpRange = (P) => SEO.fmt(P.ps, 'dshort') + ' – ' + SEO.fmt(P.pe, 'date');
dash.draw('cmp-label', (node) => {
  const P = SEO.period(dash.params());
  if (P.cmp === 'none') { node.textContent = ''; return; }
  node.textContent = P.cmp === 'yoy' ? 'vs same period last year (' + cmpRange(P) + ')' : P.cmp === 'mom' ? 'vs same dates last month (' + cmpRange(P) + ')' : 'vs ' + cmpRange(P);
});
dash.draw('cmp-short', (node) => { node.textContent = SEO.CMP_NAME[SEO.period(dash.params()).cmp]; });
// Compact comparison headers: "Clicks · Prev." and "Δ" for the previous period; MoM / YoY keep their name ("Δ MoM", "Movement YoY").
dash.draw('cmp-th', (node) => {
  const c = SEO.period(dash.params()).cmp, k = node.dataset.kind, nm = SEO.CMP_NAME[c] || '';
  if (k === 'value') node.textContent = node.dataset.base + ' · ' + (c === 'prev' ? 'Prev.' : nm);
  else if (c === 'prev' || c === 'none') node.textContent = 'Δ';
  else node.textContent = 'Δ ' + nm;
});
dash.draw('cmp-desc', (node) => {
  const P = SEO.period(dash.params());
  node.textContent = P.cmp === 'none' ? 'none' : { prev: 'previous period', mom: 'month over month', yoy: 'year over year' }[P.cmp] + ' (' + cmpRange(P) + ')';
});
// "No comparison": hide comparison columns, KPI changes and comparison legends (marked with data-cmp-hide).
dash.draw('cmp-mode', (node) => {
  node.classList.toggle('g-nocmp', SEO.period(dash.params()).cmp === 'none');
  if (node.dataset.cmpMarked) return; node.dataset.cmpMarked = '1';
  node.querySelectorAll('.g-kpi-s').forEach((s) => { if (s.querySelector('[data-draw="cmp-label"]') || /previous Peec AI period/.test(s.textContent)) s.querySelectorAll('.g-chg, [data-draw="cmp-label"], span').forEach((x) => { if (!/GA4, from/.test(x.textContent)) x.setAttribute('data-cmp-hide', ''); }); });
  node.querySelectorAll('.g-legend > span').forEach((s) => { if (/Comparison period/i.test(s.textContent)) s.setAttribute('data-cmp-hide', ''); });
});
['sw0', 'sw1', 'sw2'].forEach((n, i) => dash.draw(n, (node) => {
  if (node.classList.contains('g-sw-dot')) node.style.background = dash.colors[i]; else node.style.borderColor = dash.colors[i];
}));

// ---------- tables
// 100 rows per page with « ‹ › » buttons under the table (data-pager="<name>"). A new row count (filters) goes back to page 1.
S.page = {}; S.pageN = {}; const PAGE_ROWS = 50;
function paginate(name, rows, redraw, size) {
  const PAGE_ROWS_ = size || PAGE_ROWS;
  if (S.pageN[name] !== rows.length) { S.pageN[name] = rows.length; S.page[name] = 0; }
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_ROWS_)); const p = Math.min(S.page[name] || 0, pages - 1); S.page[name] = p;
  document.querySelectorAll('[data-pager="' + name + '"]').forEach((host) => {
    host.replaceChildren(); if (rows.length <= PAGE_ROWS_) return;
    const go = (to) => { S.page[name] = to; dash.draw(redraw); const t = host.parentElement && host.parentElement.querySelector('.g-tw'); if (t) t.scrollIntoView({ block: 'nearest' }); };
    const b = (txt, to, label) => { const x = el('button', 'g-btn', txt); x.type = 'button'; x.setAttribute('aria-label', label); x.disabled = to < 0 || to >= pages || to === p; x.addEventListener('click', () => go(to)); return x; };
    host.append(b('«', 0, 'First page'), b('‹', p - 1, 'Previous page'),
      el('span', null, 'Rows ' + d3.format(',')(p * PAGE_ROWS_ + 1) + '–' + d3.format(',')(Math.min(rows.length, (p + 1) * PAGE_ROWS_)) + ' of ' + d3.format(',')(rows.length) + ' · Page ' + (p + 1) + ' of ' + pages),
      b('›', p + 1, 'Next page'), b('»', pages - 1, 'Last page'));
  });
  return rows.slice(p * PAGE_ROWS_, (p + 1) * PAGE_ROWS_);
}
// Columns that should be only as wide as their longest value (e.g. the Δ columns).
function fitCols(table, fields) {
  const head = table && table.tHead && table.tHead.rows[0]; if (!head) return;
  const idx = [...head.cells].map((c, i) => (fields.includes(c.dataset.field) ? i : -1)).filter((i) => i >= 0);
  idx.forEach((i) => head.cells[i].classList.add('g-fit'));
  for (const tb of table.tBodies) for (const tr of tb.rows) if (tr.cells.length === head.cells.length) idx.forEach((i) => tr.cells[i].classList.add('g-fit'));
}
const DELTA_COLS = ['change_pct', 'impressions_change_pct', 'clicks_change_pct', 'movement', 'referral_change_pct'];
// Tier order: T1, T2, T3, T4, T5, then rows with no tier.
const tierRank = (t) => { const n = parseInt(String(t || '').replace(/\D/g, ''), 10); return isNaN(n) ? 99 : n; };
const byTier = (a, b) => tierRank(a.tier) - tierRank(b.tier);
function sorted(name, rows) {
  const s = S.sort[name]; if (!s) return rows;
  const k = s.key, dir = s.dir === 'asc' ? 1 : -1;
  if (k === 'tier') return rows.slice().sort((a, b) => { const x = tierRank(a.tier), y = tierRank(b.tier); return x === 99 || y === 99 ? x - y : (x - y) * dir; });
  return rows.slice().sort((a, b) => {
    const x = a[k], y = b[k];
    if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
    return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * dir;
  });
}
function rowKey(table, r) {
  const keys = (table.dataset.rowKey || '').split(',').filter(Boolean);
  return keys.map((k) => SEO.enc(r[k] == null ? '' : r[k])).join(',');
}
function pill(text, tone) { const p = el('span', 'g-pill ' + (tone || 'g-flat'), text); return p; }
const toneOf = { good: 'g-good', bad: 'g-bad', warn: 'g-warnc', flat: 'g-flat' };
function statusMsg(tbody, d, cols) {
  if (d.status === 'ok') return false;
  const tr = el('tr'); const td = el('td', 'g-empty', d.status === 'loading' ? 'Loading…' : d.status === 'error' ? 'This table could not load.' : '—');
  td.colSpan = cols; tr.append(td); tbody.replaceChildren(tr); return true;
}
// cols: [{f, fmt, n, render(row, td)}]
// Columns that only make sense with a comparison period, per table (hidden when "No comparison" is chosen).
const CMP_COLS = {
  'kp-table': ['prev_clicks', 'change_pct', 'prev_impressions', 'impressions_change_pct', 'prev_position', 'movement', 'status'],
  'kp-sub': ['prev_clicks', 'clicks_change_pct', 'prev_impressions', 'impressions_change_pct', 'prev_position', 'movement'],
  'kw-table': ['prev_position', 'movement', 'prev_impressions', 'impressions_change_pct', 'prev_clicks', 'clicks_change_pct', 'status'],
  'rv-table': ['prev_revenue', 'change_pct', 'trend'],
  'cb-table': ['clicks_change_pct', 'revenue_change_pct'],
  'ai-table': ['visibility_change'], 'ai-platforms': ['change_pct'], 'ai-cit': ['change'], 'ai-bp': ['visibility_change'],
  'op-backlinks': ['referral_change_pct'], 'te-register': ['linked_clicks_change_pct'],
};
function markCmpCols(tbody, cols) {
  const want = CMP_COLS[tbody.dataset.draw || tbody.dataset.cmp]; if (!want) return;
  const idx = cols.map((c, i) => (want.includes(c.f) ? i : -1)).filter((i) => i >= 0); if (!idx.length) return;
  const table = tbody.closest('table'); const head = table && table.tHead && table.tHead.rows[0];
  if (head) idx.forEach((i) => head.cells[i] && head.cells[i].setAttribute('data-cmp-hide', ''));
  for (const tr of tbody.rows) if (tr.cells.length === cols.length) idx.forEach((i) => tr.cells[i].setAttribute('data-cmp-hide', ''));
}
function fillTable(tbody, rows, cols, opts = {}) {
  const table = tbody.closest('table');
  const frag = document.createDocumentFragment();
  if (!rows.length) { const tr = el('tr'); const td = el('td', 'g-empty', opts.empty || 'No rows match the current filters.'); td.colSpan = cols.length; tr.append(td); frag.append(tr); }
  for (const r of rows) {
    const tr = el('tr'); tr.setAttribute('data-key', rowKey(table, r));
    if (opts.rowClass) { const c = opts.rowClass(r); if (c) tr.className = c; }
    for (const c of cols) {
      const td = el('td', (c.n ? 'n ' : '') + (c.cls || ''));
      if (c.render) c.render(r, td); else td.textContent = SEO.fmt(r[c.f], c.fmt);
      tr.append(td);
    }
    if (opts.onRow) opts.onRow(tr, r);
    frag.append(tr);
    if (opts.after) { const extra = opts.after(r); if (extra) frag.append(extra); }
  }
  tbody.replaceChildren(frag);
  markCmpCols(tbody, cols);
}
const chgCell = (f, good, fmt = 'pct') => ({ f, n: 1, render: (r, td) => { td.textContent = SEO.fmt(r[f], fmt); td.className = 'n ' + SEO.tone(r[f], good); } });
// A position with a small note when it comes from GSC (DataForSEO has no checks yet) or from both.
const posCell = (f, srcF) => ({ f, n: 1, render: (r, td) => {
  td.textContent = SEO.fmt(r[f], 'pos'); const s = r[srcF];
  if (r[f] != null && s === 'GSC') { const t = el('div', 'g-src', 'GSC'); t.title = 'GSC average position: DataForSEO has no checks for this yet'; td.append(t); }
} });
const urlCell = (f) => ({ f, cls: 'g-url', render: (r, td) => { td.textContent = r[f] == null || r[f] === '' ? '—' : r[f]; } });
const linkCell = (f) => ({ f, cls: 'g-url', render: (r, td) => {
  const u = r[f];
  if (u && /^https?:\/\//.test(u)) { const cellRef = (u.match(/^https:\/\/docs\.google\.com\/spreadsheets\/.*[#&]range=([A-Z]+\d+)/) || [])[1];
  const a = el('a', null, cellRef ? 'Radar sheet · ' + cellRef : u.replace(/^https?:\/\//, '')); a.href = u; a.target = '_blank'; a.rel = 'noopener'; td.append(a); } else td.textContent = u || '—';
} });

// ---------- charts
function tipBox(host) { const t = el('div', 'g-tip'); t.hidden = true; host.append(t); return t; }
function placeTip(tip, host, x, y) {
  const w = tip.offsetWidth, W = host.clientWidth;
  let left = x + 12; if (left + w > W) left = x - w - 12;
  tip.style.left = Math.max(0, left) + 'px';
  tip.style.top = Math.max(0, y - 10) + 'px';
}
function tipLines(tip, lines) { tip.replaceChildren(...lines.map(([b, t]) => { const d = el('div'); if (b) d.append(el('b', null, b + ' ')); d.append(document.createTextNode(t)); return d; })); }
function measureTicks(svg, labels) {
  const g = svg.append('g'); let w = 0;
  for (const l of labels) w = Math.max(w, g.append('text').style('font-size', 'var(--cds-font-size-caption)').text(l).node().getComputedTextLength());
  g.remove(); return Math.ceil(w);
}
function empty(host, msg) { host.replaceChildren(el('p', 'g-empty', msg)); }
function failed(host, d) {
  if (d.status === 'ok') return false;
  if (d.status === 'error') empty(host, 'This chart could not load.');
  else host.replaceChildren();
  return true;
}
function xTicks(svg, rows, x, H, mb, W, label) {
  const n = Math.max(2, Math.floor((W - 60) / 85));
  const step = Math.max(1, Math.ceil(rows.length / n));
  for (let i = 0; i < rows.length; i += step) {
    const t = svg.append('text').attr('x', x(i)).attr('y', H - mb + 16).attr('text-anchor', i === 0 ? 'start' : 'middle').text(label(rows[i]));
    const bb = t.node().getComputedTextLength();
    if (x(i) + bb / 2 > W) t.remove();
  }
}
SEO.lineChart = function (host, rows, o) {
  if (SEO.period(dash.params()).cmp === 'none') o = { ...o, prev: '__none__' };
  host.replaceChildren();
  const vals = rows.flatMap((r) => [r[o.cur], r[o.prev]]).filter((v) => v != null && isFinite(v));
  if (!rows.length || !vals.length) return empty(host, 'No data for this selection.');
  const W = Math.max(260, host.clientWidth), H = o.height || 240, m = { t: 10, r: 12, b: 26, l: 40 };
  const lo = d3.min(vals), hi = d3.max(vals);
  const y = d3.scaleLinear();
  if (o.invert) { const pad = Math.max(0.3, (hi - lo) * 0.1); y.domain([hi + pad, Math.max(1, lo - pad)]); } else y.domain([0, hi * 1.06]);
  y.nice(5);
  const svg = d3.select(host).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', o.label);
  const ticks = y.ticks(5);
  m.l = measureTicks(svg, ticks.map(o.tick)) + 10;
  y.range([H - m.b, m.t]);
  const x = d3.scaleLinear().domain([0, Math.max(1, rows.length - 1)]).range([m.l, W - m.r]);
  for (const t of ticks) {
    svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(t)).attr('y2', y(t)).style('stroke', 'var(--cds-chart-grid)');
    svg.append('text').attr('x', m.l - 6).attr('y', y(t)).attr('dy', '0.32em').attr('text-anchor', 'end').text(o.tick(t));
  }
  xTicks(svg, rows, x, H, m.b, W, (r) => SEO.fmt(r.date, 'dshort'));
  const line = (f) => d3.line().defined((d) => d[f] != null).x((d, i) => x(i)).y((d) => y(d[f]));
  svg.append('path').datum(rows).attr('d', line(o.prev)).style('fill', 'none').style('stroke', 'var(--cds-chart-muted)').style('stroke-width', 1.5).style('stroke-dasharray', '4 3');
  svg.append('path').datum(rows).attr('d', line(o.cur)).style('fill', 'none').style('stroke', dash.colors[0]).style('stroke-width', 2);
  if (o.anomaly) rows.forEach((r, i) => { if (r[o.anomaly] && r[o.cur] != null) svg.append('circle').attr('cx', x(i)).attr('cy', y(r[o.cur])).attr('r', 3.5).style('fill', 'var(--cds-chart-status-critical)'); });
  const guide = svg.append('line').attr('y1', m.t).attr('y2', H - m.b).style('stroke', 'var(--cds-chart-reference)').style('display', 'none');
  const dot = svg.append('circle').attr('r', 4).style('fill', dash.colors[0]).style('display', 'none');
  const tip = tipBox(host);
  svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b).style('fill', 'transparent')
    .on('pointermove', (ev) => {
      const [mx] = d3.pointer(ev); const i = Math.max(0, Math.min(rows.length - 1, Math.round(x.invert(mx)))); const r = rows[i];
      guide.attr('x1', x(i)).attr('x2', x(i)).style('display', null);
      if (r[o.cur] != null) dot.attr('cx', x(i)).attr('cy', y(r[o.cur])).style('display', null); else dot.style('display', 'none');
      const lines = [[SEO.fmt(r.date, 'date'), SEO.fmt(r[o.cur], o.fmt)]].concat(o.prev === '__none__' ? [] : [[SEO.fmt(r.prev_date, 'date'), SEO.fmt(r[o.prev], o.fmt) + ' (comparison)']]);
      if (o.anomaly && r[o.anomaly]) lines.push(['', 'Anomaly: far from the trailing 28-day mean']);
      tipLines(tip, lines); tip.hidden = false; placeTip(tip, host, x(i), y(r[o.cur] ?? r[o.prev]));
    })
    .on('pointerleave', () => { tip.hidden = true; guide.style('display', 'none'); dot.style('display', 'none'); });
};

// Up to three metrics on one chart, each with its comparison line and its own axis (the first visible on the left, the others on the right);
// lines shown or hidden by toggle buttons. series: [{ key, label, fmt, tick, invert, color }]; on: Set of visible line ids (key, 'prev_' + key).
SEO.comboChart = function (host, rows, series, on, o = {}) {
  host.replaceChildren();
  const vis = series.map((s, i) => ({ ...s, i, cur: on.has(s.key), prev: on.has('prev_' + s.key) && rows.some((r) => r['prev_' + s.key] != null) })).filter((s) => s.cur || s.prev);
  if (!vis.length) return empty(host, 'All lines are hidden. Turn one on with the buttons above.');
  const valsOf = (s) => rows.flatMap((r) => [s.cur ? r[s.key] : null, s.prev ? r['prev_' + s.key] : null]).filter((v) => v != null && isFinite(v));
  if (!rows.length || !vis.some((s) => valsOf(s).length)) return empty(host, 'No data for this selection.');
  const W = Math.max(260, host.clientWidth), H = o.height || 240, m = { t: 10, r: 12, b: 26, l: 40 };
  const svg = d3.select(host).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', o.label || vis.map((s) => s.label).join(' and '));
  const axes = vis.map((s, n) => {
    const vals = valsOf(s); const y = d3.scaleLinear();
    const lo = vals.length ? d3.min(vals) : 0, hi = vals.length ? d3.max(vals) : 1;
    if (s.invert) { const pad = Math.max(0.3, (hi - lo) * 0.1); y.domain([hi + pad, Math.max(1, lo - pad)]); } else y.domain([0, (hi || 1) * 1.06]);
    y.nice(5); const ticks = y.ticks(5);
    return { s, y, ticks, side: n === 0 ? 'l' : 'r', w: measureTicks(svg, ticks.map(s.tick)) + 10 };
  });
  m.l = axes[0].w;
  // Right-hand axes sit side by side; each label column starts after the previous one.
  let rw = 0; for (const a of axes.slice(1)) { a.off = rw; rw += a.w; } if (rw) m.r = rw;
  axes.forEach((a) => a.y.range([H - m.b, m.t]));
  const x = d3.scaleLinear().domain([0, Math.max(1, rows.length - 1)]).range([m.l, W - m.r]);
  for (const a of axes) for (const t of a.ticks) {
    if (a.side === 'l') svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', a.y(t)).attr('y2', a.y(t)).style('stroke', 'var(--cds-chart-grid)');
    svg.append('text').attr('x', a.side === 'l' ? m.l - 6 : W - m.r + 6 + a.off).attr('y', a.y(t)).attr('dy', '0.32em').attr('text-anchor', a.side === 'l' ? 'end' : 'start').style('fill', axes.length > 1 ? a.s.color : null).text(a.s.tick(t));
  }
  xTicks(svg, rows, x, H, m.b, W, (r) => SEO.fmt(r.date, 'dshort'));
  for (const a of axes) {
    const line = (f) => d3.line().defined((r) => r[f] != null).x((r, i) => x(i)).y((r) => a.y(r[f]));
    if (a.s.prev) svg.append('path').datum(rows).attr('d', line('prev_' + a.s.key)).style('fill', 'none').style('stroke', a.s.color).style('opacity', 0.55).style('stroke-width', 1.5).style('stroke-dasharray', '4 3');
    if (a.s.cur) svg.append('path').datum(rows).attr('d', line(a.s.key)).style('fill', 'none').style('stroke', a.s.color).style('stroke-width', 2);
    if (a.s.cur && a.s.anomaly) rows.forEach((r, i) => { if (r[a.s.anomaly] && r[a.s.key] != null) svg.append('circle').attr('cx', x(i)).attr('cy', a.y(r[a.s.key])).attr('r', 3.5).style('fill', 'var(--cds-chart-status-critical)').style('stroke', 'var(--color-panel)').style('stroke-width', 1); });
  }
  const guide = svg.append('line').attr('y1', m.t).attr('y2', H - m.b).style('stroke', 'var(--cds-chart-reference)').style('display', 'none');
  const tip = tipBox(host);
  svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b).style('fill', 'transparent')
    .on('pointermove', (ev) => {
      const [mx, my] = d3.pointer(ev); const i = Math.max(0, Math.min(rows.length - 1, Math.round(x.invert(mx)))); const r = rows[i];
      guide.attr('x1', x(i)).attr('x2', x(i)).style('display', null);
      const lines = [];
      if (vis.some((s) => s.cur)) lines.push([SEO.fmt(r.date, 'date'), ''], ...vis.filter((s) => s.cur).map((s) => [s.label, SEO.fmt(r[s.key], s.fmt)]));
      if (vis.some((s) => s.prev)) lines.push([SEO.fmt(r.prev_date, 'date'), '(comparison)'], ...vis.filter((s) => s.prev).map((s) => [s.label, SEO.fmt(r['prev_' + s.key], s.fmt)]));
      tipLines(tip, lines); tip.hidden = false; placeTip(tip, host, x(i), my);
    })
    .on('pointerleave', () => { tip.hidden = true; guide.style('display', 'none'); });
};
// Toggle buttons for a combo chart: <div data-lines="name"> with <button data-line="id">; the swatch takes the series colour.
S.lines = {};
// One button per metric: it shows or hides the metric's line and its comparison line (prev_<metric>) together.
function lineToggles(name, defaults, redraw) {
  S.lines[name] = new Set(defaults.flatMap((k) => [k, 'prev_' + k]));
  document.querySelectorAll('[data-lines="' + name + '"] [data-line]').forEach((b) => {
    const k = b.dataset.line; const set = (on) => { b.classList.toggle('g-on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); };
    set(S.lines[name].has(k));
    b.addEventListener('click', () => {
      const s = S.lines[name]; const on = !s.has(k);
      for (const x of [k, 'prev_' + k]) { if (on) s.add(x); else s.delete(x); }
      set(on); dash.draw(redraw);
    });
  });
}
dash.draw('swl', (node) => { const c = dash.colors[+node.dataset.i || 0]; if (node.classList.contains('g-sw-dash')) node.style.borderColor = c; else node.style.borderColor = c; });

// ---------- Tabs, links, print
const TABS = ['overview', 'keypages', 'keywords', 'revenue', 'ai', 'offpage', 'technical', 'combined', 'actions', 'weekly'];
function openTab(id, keepLink) {
  document.querySelectorAll('.g-sec').forEach((s) => { s.hidden = s.id !== id; });
  document.querySelectorAll('.g-tab').forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === id ? 'true' : 'false'));
  if (!keepLink) dash.setLink(id);
}
document.querySelectorAll('.g-tab').forEach((b) => b.addEventListener('click', () => openTab(b.dataset.tab)));
(function initTab() {
  const h = decodeURIComponent((location.hash || '').slice(1));
  if (!h) return;
  if (TABS.includes(h)) return openTab(h, true);
  const target = document.getElementById(h);
  const sec = target && target.closest('.g-sec');
  if (sec) openTab(sec.id, true);
})();
let printHidden = null;
window.addEventListener('beforeprint', () => {
  if (printHidden) return;
  const weeklyOnly = !!document.querySelector('.g-wrap.g-print-weekly');
  printHidden = [...document.querySelectorAll('.g-sec')].filter((x) => x.hidden && !(weeklyOnly && x.id !== 'weekly'));
  printHidden.forEach((x) => { x.hidden = false; });
});
window.addEventListener('afterprint', () => {
  (printHidden || []).forEach((x) => { x.hidden = true; }); printHidden = null;
  document.querySelectorAll('.g-wrap').forEach((w) => w.classList.remove('g-print-weekly'));
});

// ---------- Period bar
const PDEF = { start: SEO.addDays(SEO.DATA_END, -6), end: SEO.DATA_END, cmp: 'prev' };
// On the standalone site the data's range is known only when the page loads, so the date fields take it then.
if (window.__dataRange) document.querySelectorAll('#p-start, #p-end').forEach((i) => { i.min = SEO.DATA_START; i.max = SEO.DATA_END; });
function syncPeriod() {
  const p = dash.params();
  const s = document.getElementById('p-start'), e = document.getElementById('p-end'), c = document.getElementById('p-cmp');
  if (s && document.activeElement !== s) s.value = p.start || PDEF.start;
  if (e && document.activeElement !== e) e.value = p.end || PDEF.end;
  if (c) c.value = p.cmp || PDEF.cmp;
  const P = SEO.period(p);
  document.querySelectorAll('[data-days]').forEach((b) => b.classList.toggle('g-on', P.e === SEO.DATA_END && P.L === +b.dataset.days));
}
document.querySelectorAll('#period-bar').forEach((f) => f.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const s = document.getElementById('p-start'), e = document.getElementById('p-end'), c = document.getElementById('p-cmp');
  const ok = s.value && e.value && s.validity.valid && e.validity.valid && s.value <= e.value;
  const off = c.value === 'yoy' ? 364 : SEO.diffDays(s.value, e.value) + 1;
  const fits = ok && (c.value === 'none' || SEO.addDays(s.value, -off) >= SEO.DATA_START);
  document.querySelectorAll('#p-msg').forEach((m) => { m.hidden = ok && fits; });
  if (!(ok && fits)) return;
  dash.setParams({ start: s.value, end: e.value, cmp: c.value });
  syncPeriod();
}));
document.querySelectorAll('[data-days]').forEach((b) => b.addEventListener('click', () => {
  const n = +b.dataset.days; const s = SEO.addDays(SEO.DATA_END, -(n - 1));
  document.getElementById('p-start').value = s; document.getElementById('p-end').value = SEO.DATA_END;
  document.querySelectorAll('#p-msg').forEach((m) => { m.hidden = true; });
  dash.setParams({ start: s, end: SEO.DATA_END, cmp: document.getElementById('p-cmp').value });
  syncPeriod();
}));
syncPeriod();

// ---------- Section filters (stored as page filters so the calculations rerun)
const FDEF = { kp: { kp_q: '', kp_mode: 'contains', kp_logic: 'and', kp_q2: '', kp_mode2: 'contains', kp_tier: '', kp_sel: '' },
  kw: { kw_q: '', kw_mode: 'contains', kw_url: '', kw_url_mode: 'contains', kw_page: '', kw_vmin: '', kw_vmax: '', kw_pmin: '', kw_pmax: '', kw_sel: '' },
  rv: { rv_q: '', rv_mode: 'contains', rv_logic: 'and', rv_q2: '', rv_mode2: 'contains', rv_sel: '' },
  cb: { cb_q: '', cb_mode: 'contains', cb_logic: 'and', cb_q2: '', cb_mode2: 'contains', cb_tier: '' },
  te: { te_type: '', te_sev: '', te_src: '', te_status: '', te_url: '' } };
function syncInputs() {
  const p = dash.params();
  document.querySelectorAll('[data-p]').forEach((i) => { if (document.activeElement !== i) i.value = p[i.dataset.p] ?? ''; validate(i); });
}
function validate(i) {
  const n = i.dataset.p; if (!/_q2?$|_url$/.test(n)) return;
  const modeName = n.endsWith('_q2') ? n.replace('_q2', '_mode2') : n.endsWith('_url') ? n + '_mode' : n.replace('_q', '_mode');
  const mode = dash.params()[modeName] || 'contains';
  let bad = false; if (/regex/.test(mode) && i.value) { try { new RegExp(i.value); } catch (e) { bad = true; } }
  i.classList.toggle('g-invalid', bad);
}
let deb = null;
document.querySelectorAll('[data-p]').forEach((i) => {
  const set = () => {
    const ch = { [i.dataset.p]: i.value };
    const sec = i.dataset.p.split('_')[0]; if (sec === 'kp' || sec === 'rv' || sec === 'kw') ch[sec + '_sel'] = '';
    if (sec === 'kp') S.expanded.clear();
    dash.setParams(ch);
    document.querySelectorAll('[data-p]').forEach(validate);
  };
  if (i.tagName === 'SELECT') i.addEventListener('change', set);
  else i.addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(set, 350); });
});
document.querySelectorAll('[data-clear]').forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.clear === 'kp') S.expanded.clear();
  dash.setParams({ ...FDEF[b.dataset.clear] }); syncInputs();
}));
syncInputs();

// ---------- Saved filter presets (each person's own)
async function presetWrite(sec, fn) {
  let ok = true;
  try { const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]); await fn(db, await user.id()); } catch (e) { ok = false; }
  document.querySelectorAll('[data-preset-msg="' + sec + '"]').forEach((m) => { m.hidden = ok; });
}
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'preset';
dash.draw('preset-sel', (sel) => {
  const sec = sel.dataset.section; const d = dash.data('filter_presets');
  const rows = d.status === 'ok' ? d.data.filter((r) => r.section === sec).sort((a, b) => String(a.name).localeCompare(String(b.name))) : [];
  const keep = sel.value;
  sel.replaceChildren(new Option(rows.length ? 'Choose a preset…' : 'No saved presets yet', ''), ...rows.map((r) => new Option(r.name, r.id)));
  if (rows.some((r) => r.id === keep)) sel.value = keep;
  sel.onchange = () => {
    const r = rows.find((x) => x.id === sel.value); if (!r) return;
    let ps = {}; try { ps = JSON.parse(r.params); } catch (e) { ps = {}; }
    const allowed = FDEF[sec]; const ch = { ...allowed };
    for (const k of Object.keys(ps)) if (k in allowed) ch[k] = String(ps[k] ?? '');
    if (sec === 'kp') S.expanded.clear();
    dash.setParams(ch); syncInputs();
    document.querySelectorAll('[data-preset-name="' + sec + '"]').forEach((i) => { i.value = r.name; });
  };
});
document.querySelectorAll('[data-preset-save]').forEach((b) => b.addEventListener('click', () => {
  const sec = b.dataset.presetSave; const inp = document.querySelector('[data-preset-name="' + sec + '"]');
  const name = (inp && inp.value.trim()) || ''; if (!name) { inp && inp.focus(); return; }
  const p = dash.params(); const params = {};
  for (const k of Object.keys(FDEF[sec])) if (!k.endsWith('_sel')) params[k] = p[k] ?? '';
  const id = sec + '-' + slug(name);
  presetWrite(sec, (db, uid) => db.doc('data/users/' + uid + '/seo/presets/' + id).set({ section: sec, name, params: JSON.stringify(params), saved_at: new Date().toISOString() }));
}));
document.querySelectorAll('[data-preset-del]').forEach((b) => b.addEventListener('click', () => {
  const sec = b.dataset.presetDel; const sel = document.querySelector('select[data-section="' + sec + '"]');
  if (!sel || !sel.value) return;
  const id = sel.value;
  presetWrite(sec, (db, uid) => db.doc('data/users/' + uid + '/seo/presets/' + id).delete());
}));

// ---------- Sorting
document.querySelectorAll('table[data-table]').forEach((t) => {
  const name = t.dataset.table;
  t.querySelectorAll('th[data-sort]').forEach((th) => th.addEventListener('click', () => {
    const k = th.dataset.sort; const cur = S.sort[name];
    const numeric = th.classList.contains('n');
    S.sort[name] = { key: k, dir: cur && cur.key === k ? (cur.dir === 'asc' ? 'desc' : 'asc') : numeric ? 'desc' : 'asc' };
    t.querySelectorAll('th[data-sort]').forEach((h) => { h.classList.toggle('g-asc', h === th && S.sort[name].dir === 'asc'); h.classList.toggle('g-desc', h === th && S.sort[name].dir === 'desc'); });
    dash.draw(name);
  }));
});

// ================= 1. Overview
lineToggles('ov', ['clicks', 'position'], 'ov-chart');
dash.draw('ov-chart', (host) => {
  const d = dash.data('overview_daily'); if (failed(host, d)) return;
  SEO.comboChart(host, d.data, [
    { key: 'clicks', label: 'Clicks', fmt: 'num', tick: (v) => SEO.short(v), color: dash.colors[0], anomaly: 'anomaly_clicks' },
    { key: 'impressions', label: 'Impressions', fmt: 'num', tick: (v) => SEO.short(v), color: dash.colors[1], anomaly: 'anomaly_impressions' },
    { key: 'position', label: 'Avg. position', fmt: 'pos', tick: (v) => v.toFixed(1), invert: true, color: dash.colors[2], anomaly: 'anomaly_position' },
    { key: 'revenue', label: 'Revenue', fmt: 'usd', tick: (v) => '$' + SEO.short(v), color: dash.colors[3], anomaly: 'anomaly_revenue' },
  ], S.lines.ov, { label: 'Daily GSC clicks, impressions and average position (all queries) and GA4 organic revenue' });
});
dash.draw('ov-attn', (host) => {
  const d = dash.data('attention'); if (failed(host, d)) return;
  host.replaceChildren(...d.data.map((r) => {
    const row = el('div', 'g-attn-i');
    row.append(el('span', 'g-dot ' + (r.severity === 'high' ? 'g-bad' : r.severity === 'medium' ? 'g-warnc' : 'g-good')));
    const body = el('div'); const t = el('div'); t.append(el('b', null, r.area + ': '), document.createTextNode(r.signal)); body.append(t);
    const sub = el('div', 'g-flat', r.detail + ' '); body.append(sub);
    if (r.section && r.section !== 'overview') { const a = el('button', 'g-link', 'Open section'); a.type = 'button'; a.onclick = () => openTab(r.section); sub.append(a); }
    row.append(body); return row;
  }));
});
// Google Search updates (Search Status Dashboard) are always highlighted, in or outside the selected period.
const isGoogle = (r) => /^google/i.test(r.category || '') || r.origin === 'google';
dash.draw('ov-events', (tb) => {
  const d = dash.data('external_events'); if (statusMsg(tb, d, 6)) return;
  const P = SEO.period(dash.params());
  // Default: events overlapping the selected period (highlighted), then those starting in the 60 days after it.
  const hit = (r) => r.period_start <= P.e && (r.period_end || '9999') >= P.s;
  const soon = (r) => r.period_start > P.e && r.period_start <= SEO.addDays(P.e, 60);
  const byStart = (a, b) => (a.period_start < b.period_start ? 1 : a.period_start > b.period_start ? -1 : 0);
  // Google updates come first and are always highlighted; by default those from the 60 days before the period onwards are listed too.
  const recentG = (r) => isGoogle(r) && (r.period_end || '9999') >= SEO.addDays(P.s, -60) && r.period_start <= SEO.addDays(P.e, 60);
  const rest = S.evAll ? d.data.filter((r) => !isGoogle(r)).sort((a, b) => (hit(b) - hit(a)) || byStart(a, b))
    : d.data.filter((r) => !isGoogle(r) && hit(r)).sort(byStart).concat(d.data.filter((r) => !isGoogle(r) && soon(r)).sort((a, b) => -byStart(a, b)));
  const rows = d.data.filter((r) => (S.evAll ? isGoogle(r) : recentG(r))).sort(byStart).concat(rest);
  document.querySelectorAll('#ev-all').forEach((b) => { b.textContent = S.evAll ? 'Show this period and the next 60 days' : 'Show all ' + d.data.length + ' events'; });
  fillTable(tb, paginate('ov-events', rows, 'ov-events', 20), [{ f: 'event', render: (r, td) => { if (isGoogle(r)) td.append(el('span', 'g-pill g-goog', 'Google')); td.append(document.createTextNode(r.event)); if (r.note && r.note !== r.event) td.title = 'Radar note: ' + r.note; } }, { f: 'category' }, { f: 'announced', render: (r, td) => { td.textContent = r.announced ? SEO.fmt(r.announced, 'date') : '—'; } },
    { f: 'period_start', render: (r, td) => { const range = SEO.fmt(r.period_start, 'dshort') + ' – ' + (r.period_end ? SEO.fmt(r.period_end, 'date') : 'ongoing');
      // Radar items: the exact timing from the radar ("Jan 6-19", "since Dec 9"), with the sheet week on hover.
      if (r.when) { td.textContent = r.when; td.title = 'Radar week: ' + range; } else td.textContent = range; } },
    { f: 'affected' }, linkCell('source')],
  { rowClass: (r) => [hit(r) ? 'g-row-hl' : '', isGoogle(r) ? 'g-row-google' : ''].join(' ').trim(), empty: 'No external events in or right after the selected period.' });
});
document.querySelectorAll('#ev-all').forEach((b) => b.addEventListener('click', () => { S.evAll = !S.evAll; dash.draw('ov-events'); }));

// ================= 2. Keypages
dash.draw('kp-chart-label', (n) => { const p = dash.params(); n.textContent = p.kp_sel ? p.kp_sel : (p.kp_q || p.kp_q2) ? 'filtered priority pages' : 'all priority pages'; });
lineToggles('kp', ['clicks', 'position'], 'kp-chart');
dash.draw('kp-chart', (host) => {
  const d = dash.data('keypages_daily'); if (failed(host, d)) return;
  SEO.comboChart(host, d.data, [
    { key: 'clicks', label: 'Clicks', fmt: 'num', tick: (v) => SEO.short(v), color: dash.colors[0] },
    { key: 'impressions', label: 'Impressions', fmt: 'num', tick: (v) => SEO.short(v), color: dash.colors[1] },
    { key: 'position', label: 'Avg. position', fmt: 'pos', tick: (v) => v.toFixed(1), invert: true, color: dash.colors[2] },
  ], S.lines.kp, { label: 'Daily GSC clicks, impressions and average position for the selected landing pages' });
});
dash.draw('tier-sel', (sel) => {
  const d = dash.data('main_keyword_assignments');
  const tiers = d.status === 'ok' ? [...new Set(d.data.map((r) => r.tier).filter(Boolean))].sort() : [];
  sel.replaceChildren(new Option('All tiers', ''), ...tiers.map((t) => new Option(t, t)), ...(sel.dataset.param === 'cb_tier' ? [] : [new Option('Not in tier list', 'none')]));
  sel.value = dash.params()[sel.dataset.param] || '';
});
dash.draw('kp-tier-sel', (sel) => {
  const d = dash.data('main_keyword_assignments');
  const tiers = d.status === 'ok' ? [...new Set(d.data.map((r) => r.tier).filter(Boolean))].sort() : [];
  sel.replaceChildren(new Option('All tiers', ''), ...tiers.map((t) => new Option(t, t)), ...(sel.dataset.param === 'cb_tier' ? [] : [new Option('Not in tier list', 'none')]));
  sel.value = dash.params().kp_tier || '';
});
function goToKeyword(kw, url) {
  dash.setParams({ ...FDEF.kw, kw_q: kw, kw_mode: 'exact', kw_url: url, kw_url_mode: 'exact', kw_sel: kw + '||' + url });
  syncInputs(); openTab('keywords');
}
dash.draw('kp-table', (tb) => {
  const d = dash.data('keypages_table'); if (statusMsg(tb, d, 12)) return;
  const kd = dash.data('keypages_keywords');
  const sel = dash.params().kp_sel;
  const rows = paginate('kp-table', sorted('kp-table', S.sort['kp-table'] ? d.data : d.data.slice().sort((a, b) => byTier(a, b) || b.clicks - a.clicks || b.main_keywords - a.main_keywords)), 'kp-table');
  fillTable(tb, rows, [
    { f: 'tier', render: (r, td) => { if (r.tier) td.append(pill(r.tier, 'g-tier')); else td.textContent = '—'; } },
    { f: 'landing_page', cls: 'g-url', render: (r, td) => { td.append(el('span', 'g-caret', r.main_keywords ? (S.expanded.has(r.landing_page) ? '▾' : '▸') : ''), document.createTextNode(r.landing_page)); if (r.product) td.append(el('div', 'g-flat', r.product)); } },
    { f: 'clicks', fmt: 'num', n: 1 }, { f: 'prev_clicks', fmt: 'num', n: 1 }, chgCell('change_pct', 'up'),
    { f: 'impressions', fmt: 'num', n: 1 }, { f: 'prev_impressions', fmt: 'num', n: 1 }, chgCell('impressions_change_pct', 'up'),
    posCell('avg_position', 'position_source'), posCell('prev_position', 'prev_position_source'), chgCell('movement', 'up', 'mov'),
    { f: 'status', render: (r, td) => td.append(pill(r.status, r.status === 'Improving' ? 'g-good' : r.status === 'Declining' ? 'g-bad' : 'g-flat')) },
  ], {
    rowClass: (r) => 'g-click' + (r.landing_page === sel ? ' g-sel' : ''),
    onRow: (tr, r) => {
      tr.tabIndex = 0; if (r.main_keywords) tr.setAttribute('aria-expanded', S.expanded.has(r.landing_page) ? 'true' : 'false');
      const toggle = () => {
        const u = r.landing_page;
        if (!r.main_keywords) { dash.setParams({ kp_sel: dash.params().kp_sel === u ? '' : u }); return; } // no tier-list keywords: select for the chart only
        const open = S.expanded.has(u);
        if (open) S.expanded.delete(u); else S.expanded.add(u);
        const p = dash.params();
        if (!open) dash.setParams({ kp_sel: u }); else if (p.kp_sel === u) dash.setParams({ kp_sel: '' }); else dash.draw('kp-table');
      };
      tr.addEventListener('click', toggle);
      tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    },
    after: (r) => {
      if (!r.main_keywords || !S.expanded.has(r.landing_page)) return null;
      // Main Keyword rows go straight into this table (same 12 columns), so they line up with the page row and freeze the same way.
      const frag = document.createDocumentFragment();
      if (kd.status !== 'ok') { const tr = el('tr', 'g-kwrow'); const td = el('td', 'g-empty', kd.status === 'loading' ? 'Loading Main Keywords…' : 'Main Keywords could not load.'); td.colSpan = 12; tr.append(td); frag.append(tr); return frag; }
      const kws = kd.data.filter((k) => k.landing_page === r.landing_page);
      if (!kws.length) { const tr = el('tr', 'g-kwrow'); const td = el('td', 'g-empty', 'No Main Keywords assigned to this URL.'); td.colSpan = 12; tr.append(td); frag.append(tr); return frag; }
      const tmpT = el('table'); tmpT.dataset.rowKey = 'main_keyword'; const tmp = el('tbody'); tmp.dataset.cmp = 'kp-sub'; tmpT.append(tmp);
      fillTable(tmp, kws, [
        { f: '', render: () => {} },
        { f: 'main_keyword', cls: 'g-kwname', render: (k, c) => { const b = el('button', 'g-link', k.main_keyword); b.type = 'button'; b.title = 'Open in Keyword Rankings'; b.onclick = (e) => { e.stopPropagation(); goToKeyword(k.main_keyword, k.landing_page); }; c.append(b); } },
        { f: 'clicks', fmt: 'num', n: 1 }, { f: 'prev_clicks', fmt: 'num', n: 1 }, chgCell('clicks_change_pct', 'up'),
        { f: 'impressions', fmt: 'num', n: 1 }, { f: 'prev_impressions', fmt: 'num', n: 1 }, chgCell('impressions_change_pct', 'up'),
        posCell('avg_position', 'position_source'), posCell('prev_position', 'prev_position_source'), chgCell('movement', 'up', 'mov'),
        { f: '', render: () => {} },
      ]);
      for (const tr of [...tmp.rows]) { tr.classList.add('g-kwrow'); tr.addEventListener('click', (e) => e.stopPropagation()); frag.append(tr); }
      return frag;
    },
  });
  const table = tb.closest('table'); fitCols(table, DELTA_COLS); freezeCols(table, 2);
});

// ================= 3. Keyword rankings
dash.draw('kw-page-sel', (sel) => {
  const d = dash.data('main_keyword_assignments');
  const pages = d.status === 'ok' ? [...new Set(d.data.map((r) => r.landing_page))].sort() : [];
  sel.replaceChildren(new Option('All landing pages', ''), ...pages.map((u) => new Option(u, u)));
  sel.value = dash.params().kw_page || '';
});
dash.draw('kw-chart-label', (n) => {
  const d = dash.data('keyword_daily'); const r = d.status === 'ok' && d.data[0];
  n.textContent = !r ? '—' : r.query ? '“' + r.query + '” on ' + r.landing_page : 'all ' + SEO.fmt(r.pairs, 'num') + ' keyword–URL pairs in the table';
});
lineToggles('kw', ['clicks', 'position'], 'kw-chart');
document.querySelectorAll('#kw-all').forEach((b) => b.addEventListener('click', () => dash.setParams({ kw_sel: '' })));
dash.draw('kw-chart', (host) => {
  const d = dash.data('keyword_daily'); if (failed(host, d)) return;
  SEO.comboChart(host, d.data, [
    { key: 'position', label: 'Avg. position', fmt: 'pos', tick: (v) => v.toFixed(1), invert: true, color: dash.colors[0] },
    { key: 'impressions', label: 'Impressions', fmt: 'num', tick: (v) => SEO.short(v), color: dash.colors[1] },
    { key: 'clicks', label: 'Clicks', fmt: 'num', tick: (v) => SEO.short(v), color: dash.colors[2] },
  ], S.lines.kw, { label: 'Daily average position, GSC impressions and clicks' });
});
dash.draw('kw-table', (tb) => {
  const d = dash.data('keyword_table'); if (statusMsg(tb, d, 12)) return;
  const cur = dash.params().kw_sel || '';
  fillTable(tb, paginate('kw-table', sorted('kw-table', d.data), 'kw-table'), [
    { f: 'query' }, urlCell('landing_page'),
    posCell('avg_position', 'position_source'), posCell('prev_position', 'prev_position_source'), chgCell('movement', 'up', 'mov'),
    { f: 'impressions', fmt: 'num', n: 1 }, { f: 'prev_impressions', fmt: 'num', n: 1 }, chgCell('impressions_change_pct', 'up'),
    { f: 'clicks', fmt: 'num', n: 1 }, { f: 'prev_clicks', fmt: 'num', n: 1 }, chgCell('clicks_change_pct', 'up'),
    { f: 'status', render: (r, td) => { if (r.status === '—') td.textContent = '—'; else td.append(pill(r.status, r.status === 'Improved' ? 'g-good' : r.status === 'Declined' ? 'g-bad' : 'g-flat')); } },
  ], {
    rowClass: (r) => 'g-click' + (r.query + '||' + r.landing_page === cur ? ' g-sel' : ''),
    onRow: (tr, r) => { tr.addEventListener('click', () => { const k = r.query + '||' + r.landing_page; dash.setParams({ kw_sel: dash.params().kw_sel === k ? '' : k }); }); },
  });
  const table = tb.closest('table'); fitCols(table, DELTA_COLS); freezeCols(table, 2);
});
S.kaOff = new Set(); S.kaUrl = ''; S.kaOpen = new Set();
// Ranking analysis: a multi-URL finding shows its best-ranked URL; the rest open as sub-rows (like Main Keywords on Keypages).
function kaParse(r) {
  const urls = String(r.landing_page || '').split(' | ').filter(Boolean);
  if (urls.length < 2) return null;
  const parts = String(r.detail || '').split('; ').map((s) => s.match(/^(.*) at GSC position ([\d.]+)$/));
  const pos = new Map(parts.filter(Boolean).map((m) => [m[1], +m[2]]));
  const list = urls.map((u, i) => ({ u, p: pos.has(u) ? pos.get(u) : null, i })).sort((a, b) => (a.p == null) - (b.p == null) || a.p - b.p || a.i - b.i);
  const ps = list.map((x) => x.p).filter((p) => p != null);
  return { list, lo: ps.length ? Math.min(...ps) : null, hi: ps.length ? Math.max(...ps) : null };
}
function kaUrls(r, td) {
  const k = kaParse(r); if (!k) { td.textContent = r.landing_page || '—'; return; }
  td.append(el('span', 'g-caret', S.kaOpen.has(r.id) ? '▾' : '▸'), document.createTextNode(k.list[0].u));
}
function kaDetail(r, td) {
  const k = kaParse(r); if (!k || k.lo == null) { td.textContent = r.detail || '—'; return; }
  const n = k.list.length;
  td.textContent = n + ' URLs rank · ' + (k.lo === k.hi ? 'all at GSC position ' + SEO.fmt(k.lo, 'pos') : 'GSC position ' + SEO.fmt(k.lo, 'pos') + '–' + SEO.fmt(k.hi, 'pos'));
}
document.querySelectorAll('#ka-url').forEach((i) => i.addEventListener('input', () => { S.kaUrl = i.value; dash.draw('kw-analysis'); }));
dash.draw('kw-analysis', (tb) => {
  const d = dash.data('keyword_analysis'); if (statusMsg(tb, d, 4)) return;
  const th = tb.closest('table').querySelector('th[data-field="type"]');
  if (th) checklist(th, 'Finding', [...new Set(d.data.map((r) => r.type))].sort(), S.kaOff, () => dash.draw('kw-analysis'));
  const q = S.kaUrl.trim().toLowerCase();
  const rows = d.data.filter((r) => !S.kaOff.has(r.type) && (!q || String(r.landing_page || '').toLowerCase().includes(q)));
  fillTable(tb, paginate('kw-analysis', sorted('kw-analysis', rows), 'kw-analysis'), [{ f: 'type', render: (r, td) => td.append(pill(r.type, /Improving/.test(r.type) ? 'g-good' : /cannibal|High volume/.test(r.type) ? 'g-warnc' : 'g-bad')) }, { f: 'query', cls: 'g-kaw' }, { f: 'landing_page', cls: 'g-url g-kaw', render: kaUrls }, { f: 'detail', cls: 'g-kaw', render: kaDetail }], {
    empty: 'Nothing flagged for the filtered keywords.',
    rowClass: (r) => (kaParse(r) ? 'g-click' : ''),
    onRow: (tr, r) => {
      if (!kaParse(r)) return;
      tr.tabIndex = 0; tr.setAttribute('aria-expanded', S.kaOpen.has(r.id) ? 'true' : 'false');
      const toggle = () => { if (S.kaOpen.has(r.id)) S.kaOpen.delete(r.id); else S.kaOpen.add(r.id); dash.draw('kw-analysis'); };
      tr.addEventListener('click', toggle);
      tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    },
    after: (r) => {
      const k = kaParse(r); if (!k || !S.kaOpen.has(r.id)) return null;
      const frag = document.createDocumentFragment();
      for (const x of k.list.slice(1)) {
        const tr = el('tr', 'g-kwrow');
        tr.append(el('td'), el('td'), el('td', 'g-url g-kaw g-kwname', x.u), el('td', 'g-kaw', x.p == null ? '—' : 'GSC position ' + SEO.fmt(x.p, 'pos')));
        frag.append(tr);
      }
      return frag;
    },
  });
  // Finding is exactly as wide as its longest label; Keyword / URL / Detail split the rest evenly (fixed layout).
  const tbl = tb.closest('table'); const fth = tbl.querySelector('th[data-field="type"]');
  if (fth) { const w = Math.max(110, ...[...tb.querySelectorAll('td:first-child .g-pill')].map((p) => p.offsetWidth)); if (w > 0) fth.style.width = (w + 24) + 'px'; }
});

// ================= 4. Organic revenue
dash.draw('rv-chart-label', (n) => { const p = dash.params(); n.textContent = p.rv_sel ? p.rv_sel : (p.rv_q || p.rv_q2) ? 'filtered landing pages' : 'all landing pages'; });
dash.draw('rv-chart', (host) => {
  const d = dash.data('revenue_daily'); if (failed(host, d)) return;
  SEO.lineChart(host, d.data, { cur: 'revenue', prev: 'prev_revenue', fmt: 'usd', tick: (v) => '$' + SEO.short(v), anomaly: 'anomaly_revenue', label: 'Daily GA4 organic revenue for selected landing pages' });
});
dash.draw('rv-table', (tb) => {
  const d = dash.data('revenue_table'); if (statusMsg(tb, d, 6)) return;
  const sel = dash.params().rv_sel;
  fillTable(tb, paginate('rv-table', sorted('rv-table', d.data), 'rv-table'), [{ f: 'landing_page', cls: 'g-url', render: (r, td) => { td.textContent = r.landing_page || '—'; td.title = r.landing_page || ''; } }, { f: 'revenue', fmt: 'usd', n: 1 }, { f: 'prev_revenue', fmt: 'usd', n: 1 }, chgCell('change_pct', 'up'), { f: 'variants', fmt: 'num', n: 1 },
    { f: 'trend', render: (r, td) => td.append(pill(r.trend, r.trend === 'Improving' ? 'g-good' : r.trend === 'Declining' ? 'g-bad' : r.trend === 'Investigate' ? 'g-warnc' : 'g-flat')) }], {
    rowClass: (r) => 'g-click' + (r.landing_page === sel ? ' g-sel' : ''),
    onRow: (tr, r) => tr.addEventListener('click', () => dash.setParams({ rv_sel: sel === r.landing_page ? '' : r.landing_page })),
  });
  fitCols(tb.closest('table'), DELTA_COLS);
});

// ================= 5. Combined
dash.draw('cb-table', (tb) => {
  const d = dash.data('combined_table'); if (statusMsg(tb, d, 10)) return;
  const rows = paginate('cb-table', sorted('cb-table', S.sort['cb-table'] ? d.data : d.data.slice().sort((a, b) => byTier(a, b) || b.clicks - a.clicks)), 'cb-table');
  fillTable(tb, rows, [{ f: 'tier', render: (r, td) => { if (r.tier) td.append(pill(r.tier, 'g-tier')); else td.textContent = '–'; } }, urlCell('landing_page'), { f: 'clicks', fmt: 'num', n: 1 }, chgCell('clicks_change_pct', 'up'), { f: 'avg_position', fmt: 'pos', n: 1 },
    { f: 'revenue', fmt: 'usd', n: 1 }, chgCell('revenue_change_pct', 'up'), { f: 'ai_visibility', fmt: 'p1', n: 1 },
    { f: 'technical_alerts', n: 1, render: (r, td) => { td.textContent = SEO.fmt(r.technical_alerts, 'num'); if (r.technical_alerts >= 2) td.className = 'n g-bad'; } },
    { f: 'signal', render: (r, td) => td.append(pill(r.signal, toneOf[r.signal_level])) }]);
});
dash.draw('cb-analysis', (tb) => {
  const d = dash.data('combined_analysis'); if (statusMsg(tb, d, 3)) return;
  fillTable(tb, d.data, [{ f: 'type' }, urlCell('landing_page'), { f: 'detail' }], { empty: 'Nothing flagged for the filtered pages.' });
});
dash.draw('gsc-health', (tb) => {
  const d = dash.data('gsc_health'); if (statusMsg(tb, d, 6)) return;
  fillTable(tb, d.data, [{ f: 'area' }, { f: 'status', render: (r, td) => td.append(pill(r.status, r.status === 'OK' ? 'g-good' : r.status === 'Error' ? 'g-bad' : 'g-warnc')) }, { f: 'metric' }, { f: 'value', fmt: 'num', n: 1 }, { f: 'prev_value', fmt: 'num', n: 1 }, { f: 'detail' }]);
});

// ================= 6. AI visibility
dash.draw('ai-table', (tb) => {
  const d = dash.data('ai_table'); if (statusMsg(tb, d, 8)) return;
  fillTable(tb, paginate('ai-table', sorted('ai-table', d.data), 'ai-table'), [{ f: 'prompt' }, urlCell('landing_page'), { f: 'gsc_position', fmt: 'pos', n: 1 }, { f: 'ai_visibility', fmt: 'p1', n: 1 }, chgCell('visibility_change', 'up', 'pct'), { f: 'citations', fmt: 'num', n: 1 }, { f: 'top_competitor' },
    { f: 'signal', render: (r, td) => td.append(pill(r.signal, toneOf[r.signal_level])) }]);
});
dash.draw('ai-legend', (host) => {
  const d = dash.data('ai_src_visibility_weekly'); if (d.status !== 'ok') { host.replaceChildren(); return; }
  const brands = [...new Set(d.data.map((r) => r.brand))];
  host.replaceChildren(...brands.map((b, i) => { const s = el('span'); const sw = el('i', 'g-sw'); sw.style.borderColor = dash.colors[i % dash.colors.length]; s.append(sw, document.createTextNode(b)); return s; }));
});
dash.draw('ai-trend', (host) => {
  const d = dash.data('ai_src_visibility_weekly'); if (failed(host, d)) return;
  host.replaceChildren();
  const brands = [...new Set(d.data.map((r) => r.brand))]; const weeks = [...new Set(d.data.map((r) => r.week_start))].sort();
  const ownB = new Set(d.data.filter((r) => r.is_own === 'yes').map((r) => r.brand));
  const W = Math.max(260, host.clientWidth), H = 240, m = { t: 10, r: 12, b: 26, l: 36 };
  const max = d3.max(d.data, (r) => +r.visibility_pct) * 1.1;
  const y = d3.scaleLinear().domain([0, max]).nice(5);
  const svg = d3.select(host).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', 'Weekly AI visibility for G2G and competitors');
  m.l = measureTicks(svg, y.ticks(5).map((t) => t + '%')) + 10; y.range([H - m.b, m.t]);
  const x = d3.scaleLinear().domain([0, weeks.length - 1]).range([m.l, W - m.r]);
  for (const t of y.ticks(5)) { svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(t)).attr('y2', y(t)).style('stroke', 'var(--cds-chart-grid)'); svg.append('text').attr('x', m.l - 6).attr('y', y(t)).attr('dy', '0.32em').attr('text-anchor', 'end').text(t + '%'); }
  xTicks(svg, weeks.map((w) => ({ date: w })), x, H, m.b, W, (r) => SEO.fmt(r.date, 'dshort'));
  const val = new Map(d.data.map((r) => [r.brand + '|' + r.week_start, +r.visibility_pct]));
  brands.forEach((b, bi) => {
    const pts = weeks.map((w, i) => [x(i), val.has(b + '|' + w) ? y(val.get(b + '|' + w)) : null]);
    svg.append('path').attr('d', d3.line().defined((p) => p[1] != null)(pts)).style('fill', 'none').style('stroke', dash.colors[bi % dash.colors.length]).style('stroke-width', ownB.has(b) ? 2.5 : 1.5);
  });
  const tip = tipBox(host); const guide = svg.append('line').attr('y1', m.t).attr('y2', H - m.b).style('stroke', 'var(--cds-chart-reference)').style('display', 'none');
  svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b).style('fill', 'transparent')
    .on('pointermove', (ev) => { const i = Math.max(0, Math.min(weeks.length - 1, Math.round(x.invert(d3.pointer(ev)[0])))); guide.attr('x1', x(i)).attr('x2', x(i)).style('display', null);
      tipLines(tip, [['Week of ' + SEO.fmt(weeks[i], 'date'), '']].concat(brands.map((b) => [b, SEO.fmt(val.get(b + '|' + weeks[i]), 'p1')]))); tip.hidden = false; placeTip(tip, host, x(i), m.t); })
    .on('pointerleave', () => { tip.hidden = true; guide.style('display', 'none'); });
});
dash.draw('ai-platforms', (tb) => {
  const d = dash.data('ai_platforms'); if (statusMsg(tb, d, 6)) return;
  fillTable(tb, d.data, [{ f: 'platform' }, { f: 'visibility_pct', fmt: 'p1', n: 1 }, chgCell('change_pct', 'up', 'pct'), { f: 'citations', fmt: 'num', n: 1 }, { f: 'cited_urls', fmt: 'num', n: 1 }, { f: 'brand_mentions', fmt: 'num', n: 1 }]);
});
// Frozen columns: the first n columns of a table stay in place while the rest scrolls sideways.
const FROZEN = new Map(); // table → n
function freezeCols(table, n) {
  if (!table) return; FROZEN.set(table, n);
  const head = table.tHead && table.tHead.rows[0]; if (!head) return;
  const lefts = []; let x = 0;
  for (let i = 0; i < n && i < head.cells.length; i++) { lefts.push(x); x += head.cells[i].getBoundingClientRect().width; }
  const mark = (row) => { if (row.cells.length <= n || row.classList.contains('g-sub')) return; for (let i = 0; i < n; i++) { const c = row.cells[i]; c.classList.add('g-frz'); c.classList.toggle('g-frz-last', i === n - 1); c.style.left = lefts[i] + 'px'; } };
  mark(head); for (const tb of table.tBodies) for (const row of tb.rows) mark(row);
}
let frzT = null;
window.addEventListener('resize', () => { clearTimeout(frzT); frzT = setTimeout(() => FROZEN.forEach((n, t) => { if (t.isConnected) freezeCols(t, n); }), 150); });

// Google-Sheets-style value filter: a header button that opens a list of checkboxes. off = Set of unticked values.
function checklist(host, label, values, off, onChange) {
  let wrap = host.querySelector(':scope > .g-ck');
  if (!wrap) {
    wrap = el('span', 'g-ck'); const btn = el('button', 'g-ck-btn' + (host.tagName === 'TH' ? '' : ' g-btn')); btn.type = 'button'; btn.setAttribute('aria-haspopup', 'true'); btn.setAttribute('aria-expanded', 'false');
    wrap.append(btn); host.replaceChildren(wrap);
    btn.addEventListener('click', (ev) => { ev.stopPropagation(); if (wrap._pop) close(); else open(); });
    const close = () => { if (wrap._pop) { wrap._pop.remove(); wrap._pop = null; btn.setAttribute('aria-expanded', 'false'); document.removeEventListener('click', wrap._out); document.removeEventListener('keydown', wrap._esc); } };
    const open = () => {
      const pop = el('div', 'g-ck-pop'); pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Filter ' + wrap._label);
      const act = el('div', 'g-ck-act'); const all = el('button', null, 'Select all'), none = el('button', null, 'Clear'); all.type = none.type = 'button';
      all.addEventListener('click', () => { wrap._off.clear(); sync(); wrap._on(); }); none.addEventListener('click', () => { wrap._values.forEach((v) => wrap._off.add(v)); sync(); wrap._on(); });
      act.append(all, none); pop.append(act);
      const boxes = wrap._values.map((v) => { const l = el('label'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = !wrap._off.has(v);
        cb.addEventListener('change', () => { if (cb.checked) wrap._off.delete(v); else wrap._off.add(v); wrap._on(); paint(); }); l.append(cb, document.createTextNode(v || '(blank)')); pop.append(l); return [v, cb]; });
      const sync = () => { boxes.forEach(([v, cb]) => { cb.checked = !wrap._off.has(v); }); paint(); };
      document.body.append(pop); wrap._pop = pop; btn.setAttribute('aria-expanded', 'true');
      const r = btn.getBoundingClientRect(); pop.style.top = (r.bottom + 6) + 'px'; pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - pop.offsetWidth - 8)) + 'px';
      wrap._out = (ev) => { if (!pop.contains(ev.target)) close(); }; wrap._esc = (ev) => { if (ev.key === 'Escape') { close(); btn.focus(); } };
      setTimeout(() => { document.addEventListener('click', wrap._out); document.addEventListener('keydown', wrap._esc); }, 0);
      const first = pop.querySelector('input'); if (first) first.focus();
    };
    const paint = () => { const n = wrap._values.filter((v) => !wrap._off.has(v)).length; btn.textContent = wrap._label + (n < wrap._values.length ? ' (' + n + '/' + wrap._values.length + ')' : ''); btn.classList.toggle('g-ck-on', n < wrap._values.length); btn.setAttribute('aria-label', wrap._label + ' filter: ' + n + ' of ' + wrap._values.length + ' shown'); };
    wrap._paint = paint;
  }
  wrap._label = label; wrap._values = values; wrap._off = off; wrap._on = onChange; wrap._paint();
}
S.citOff = new Set();
dash.draw('ai-cit', (tb) => {
  const d = dash.data('ai_citation_changes'); if (statusMsg(tb, d, 4)) return;
  const th = tb.closest('table') && tb.closest('table').querySelector('th[data-field="platform"]');
  const plats = [...new Set(d.data.map((r) => r.platform))].sort();
  if (th) checklist(th, 'Platform', plats, S.citOff, () => dash.draw('ai-cit'));
  fillTable(tb, paginate('ai-cit', d.data.filter((r) => !S.citOff.has(r.platform)), 'ai-cit', 20), [{ f: 'platform' }, urlCell('citation_url'), { f: 'frequency', fmt: 'num', n: 1 }, chgCell('change', 'up', 'signed')], { empty: 'No citations for the ticked platforms.' });
});
dash.draw('ai-gap', (tb) => {
  const d = dash.data('ai_src_prompts'); if (statusMsg(tb, d, 4)) return;
  const rows = d.data.filter((r) => r.g2g_cited === 'no' && r.competitor_cited === 'yes');
  // The platform column only shows when Peec AI gives the platforms where the competitors were cited.
  const showPlat = rows.some((r) => r.competitor_platform);
  document.querySelectorAll('#ai-gap-plat').forEach((th) => { th.hidden = !showPlat; });
  const cols = [{ f: 'prompt' }, { f: 'cited_competitor', render: (r, td) => { td.textContent = r.cited_competitor || r.top_competitor || '—'; } }];
  if (showPlat) cols.push({ f: 'competitor_platform', render: (r, td) => { td.textContent = r.competitor_platform || '—'; } });
  cols.push({ f: 'ai_visibility_pct', n: 1, render: (r, td) => { td.textContent = SEO.fmt(+r.ai_visibility_pct, 'p1'); } });
  fillTable(tb, paginate('ai-gap', rows, 'ai-gap', 20), cols, { empty: 'G2G is cited wherever a competitor is.' });
});
// ================= 7. Off-page
let blStatus = '';
document.querySelectorAll('#bl-status').forEach((s) => s.addEventListener('change', () => { blStatus = s.value; dash.draw('op-backlinks'); }));
let blOrigin = '', blQ = '';
document.querySelectorAll('#bl-origin').forEach((x) => x.addEventListener('change', () => { blOrigin = x.value; dash.draw('op-backlinks'); }));
document.querySelectorAll('#bl-q').forEach((x) => x.addEventListener('input', () => { blQ = x.value.trim().toLowerCase(); dash.draw('op-backlinks'); }));
document.querySelectorAll('#bl-add-btn').forEach((b) => b.addEventListener('click', () => {
  const det = document.getElementById('bl-add'); if (!det) return;
  det.open = true; det.scrollIntoView({ behavior: 'smooth', block: 'center' }); const first = det.querySelector('input'); if (first) first.focus({ preventScroll: true });
}));
dash.draw('bl-origin-sel', (sel) => {
  const d = dash.data('backlink_table');
  const vals = d.status === 'ok' ? [...new Set(d.data.map((r) => r.source).filter(Boolean))].sort() : [];
  if (blOrigin && !vals.includes(blOrigin)) vals.push(blOrigin);
  sel.replaceChildren(new Option('All sources', ''), ...vals.map((v) => new Option(v, v)));
  sel.value = blOrigin;
});
S.blEdit = null;
const BL_OPTS = { link_type: ['', 'Event', 'Rank Recovery', 'dofollow', 'nofollow', 'sponsored', 'ugc'], status: ['Live', 'Pending', 'Lost', 'Cancelled', 'Nofollow changed'] };
async function blWrite(fn) {
  let ok = true;
  try { const db = await claude.use('db'); await fn(db); } catch (e) { ok = false; }
  document.querySelectorAll('#bl-msg').forEach((m) => { m.hidden = ok; });
  return ok;
}
dash.draw('op-backlinks', (tb) => {
  const d = dash.data('backlink_table'); if (statusMsg(tb, d, 11)) return;
  const rows = d.data.filter((r) => (!blStatus || r.status === blStatus) && (!blQ || String(r.placement_url || '').toLowerCase().includes(blQ)));
  const editing = (r) => S.blEdit === r.link_id;
  const inputs = {};
  const field = (f, kind) => ({ f, cls: f === 'notes' ? 'g-notes' : f === 'placement_url' ? 'g-url g-place' : f.endsWith('url') ? 'g-url' : '', render: (r, td) => {
    if (!editing(r)) {
      if (f === 'status') { td.append(pill(r.status, r.status === 'Live' ? 'g-good' : r.status === 'Lost' ? 'g-bad' : r.status === 'Cancelled' ? 'g-flat' : 'g-warnc')); return; }
      if (f === 'source') { td.append(pill(r.source, r.origin === 'Manual' ? 'g-good' : r.edited ? 'g-warnc' : 'g-flat')); return; }
      if (f === 'placement_url' && /^https?:\/\//i.test(r.placement_url || '')) { const a = el('a', null, r.placement_url); a.href = r.placement_url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.title = r.placement_url; a.addEventListener('click', (e) => e.stopPropagation()); td.append(a); return; }
      td.textContent = f === 'acquired' ? (r.acquired ? SEO.fmt(r.acquired, 'date') : '—') : (r[f] == null || r[f] === '' ? '—' : r[f]);
      return;
    }
    let inp;
    if (BL_OPTS[f]) { inp = el('select', 'dash-select'); BL_OPTS[f].forEach((o) => inp.append(new Option(o || '—', o))); if (r[f] && !BL_OPTS[f].includes(r[f])) inp.append(new Option(r[f], r[f])); }
    else { inp = el('input', 'g-in'); if (kind) inp.type = kind; }
    inp.value = r[f] == null ? '' : r[f]; inp.setAttribute('aria-label', f.replace(/_/g, ' '));
    if (f === 'source' && r.source === r.origin) inp.placeholder = r.origin; // keep the default unless the team types a label
    inp.addEventListener('click', (e) => e.stopPropagation());
    inputs[f] = inp; td.append(inp);
  } });
  fillTable(tb, paginate('op-backlinks', sorted('op-backlinks', S.sort['op-backlinks'] ? rows : rows.slice().sort((a, b) => (String(a.acquired || '') < String(b.acquired || '') ? 1 : -1))), 'op-backlinks'), [
    { f: 'referring_domain' }, field('target_url'), field('anchor_text'), { f: 'referral_sessions', fmt: 'num', n: 1 }, chgCell('referral_change_pct', 'up'),
    field('link_type'), field('status'), field('acquired', 'date'), field('placement_url'),
    field('notes'),
    { f: '', render: (r, td) => {
      const btn = (label, on, fn) => { const b = el('button', 'g-btn' + (on ? ' g-on' : ''), label); b.type = 'button'; b.style.marginRight = '4px'; b.addEventListener('click', (e) => { e.stopPropagation(); fn(); }); td.append(b); };
      td.style.whiteSpace = 'nowrap';
      if (!editing(r)) { btn('Edit', false, () => { S.blEdit = r.link_id; dash.draw('op-backlinks'); }); return; }
      btn('Save', true, async () => {
        const v = {}; for (const [f, inp] of Object.entries(inputs)) v[f] = inp.value.trim();
        const ok = await blWrite((db) => (r.origin === 'Manual' ? db.doc('data/team/manual_backlinks/' + r.doc_id).update(v) : db.doc('data/team/backlink_edits/' + r.link_id).set(v)));
        if (ok) { S.blEdit = null; dash.draw('op-backlinks'); }
      });
      btn('Cancel', false, () => { S.blEdit = null; dash.draw('op-backlinks'); });
      if (r.edited && r.origin !== 'Manual') btn('Reset to ' + r.origin.replace(' (edited)', ''), false, async () => { if (await blWrite((db) => db.doc('data/team/backlink_edits/' + r.link_id).delete())) { S.blEdit = null; dash.draw('op-backlinks'); } });
      if (r.origin === 'Manual') btn('Delete', false, async () => { if (await blWrite((db) => db.doc('data/team/manual_backlinks/' + r.doc_id).delete())) { S.blEdit = null; dash.draw('op-backlinks'); } });
    } },
  ]);
  fitCols(tb.closest('table'), DELTA_COLS);
});
document.querySelectorAll('#form-backlink').forEach((f) => f.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const v = Object.fromEntries(new FormData(f).entries());
  const row = { referring_domain: v.referring_domain.trim(), target_url: v.target_url.trim(), utm_source: (v.utm_source || '').trim(), source: (v.source || '').trim(), link_type: v.link_type, status: v.status, acquired: v.acquired || '', placement_url: (v.placement_url || '').trim(), anchor_text: (v.anchor_text || '').trim(), notes: (v.notes || '').trim(), created: new Date().toISOString().slice(0, 10) };
  if (await blWrite((db) => db.collection('data/team/manual_backlinks').add(row))) f.reset();
}));
// ================= 8. Technical
dash.draw('te-type-sel', (sel) => {
  const d = dash.data('technical_issues');
  const types = d.status === 'ok' ? [...new Set(d.data.map((r) => r.issue_type))].sort() : [];
  sel.replaceChildren(new Option('All types', ''), ...types.map((t) => new Option(t, t)));
  sel.value = dash.params().te_type || '';
});
const TE_STATUS = ['Open', 'In Progress', 'On Hold', 'Raised Issue', 'Monitoring', 'Resolved', 'Won’t Fix'];
const TE_SEV = ['Critical', 'High', 'Medium', 'Low'];
S.teEdit = null;
dash.draw('te-register', (tb) => {
  const d = dash.data('technical_register'); if (statusMsg(tb, d, 12)) return;
  const sevT = { Critical: 'g-bad', High: 'g-bad', Medium: 'g-warnc', Low: 'g-flat' };
  const stT = { Resolved: 'g-good', 'In Progress': 'g-warnc', Monitoring: 'g-warnc', 'On Hold': 'g-warnc', 'Raised Issue': 'g-bad' };
  const editing = (r) => S.teEdit === r.issue_id; const inputs = {};
  const sel = (f, opts, r, td) => { const s = el('select', 'dash-select'); s.setAttribute('aria-label', f); opts.forEach((o) => s.append(new Option(o, o))); if (r[f] && !opts.includes(r[f])) s.append(new Option(r[f], r[f])); s.value = r[f] || opts[0]; inputs[f] = s; td.append(s); };
  const txt = (f, r, td, ph, area) => { const i = el(area ? 'textarea' : 'input', 'g-in'); if (area) i.rows = 2; i.value = r[f] || ''; i.placeholder = ph; i.setAttribute('aria-label', f); inputs[f] = i; td.append(i); };
  fillTable(tb, sorted('te-register', d.data), [{ f: 'issue' }, { f: 'source' }, { f: 'issue_type' }, { f: 'affected_urls', fmt: 'num', n: 1 },
    { f: 'severity', render: (r, td) => (editing(r) ? sel('severity', TE_SEV, r, td) : td.append(pill(r.severity, sevT[r.severity]))) }, { f: 'first_detected', fmt: 'date' },
    { f: 'status', render: (r, td) => {
      if (editing(r)) return sel('status', TE_STATUS, r, td);
      td.append(pill(r.status, stT[r.status] || 'g-flat'));
      if (r.status === 'Resolved' && r.resolved_date) td.append(el('div', 'g-flat', SEO.fmt(r.resolved_date, 'date')));
    } },
    { f: 'owner', render: (r, td) => (editing(r) ? txt('owner', r, td, 'Owner') : (td.textContent = r.owner || '—')) },
    { f: 'notes', render: (r, td) => { if (editing(r)) return txt('notes', r, td, 'Note or comment', true); td.textContent = r.notes || '—'; td.style.whiteSpace = 'pre-line'; } },
    { f: 'landing_pages', cls: 'g-url', render: (r, td) => { td.textContent = r.landing_pages ? r.landing_pages.replace(/ \| /g, '\n') : '—'; td.style.whiteSpace = 'pre-line'; } },
    chgCell('linked_clicks_change_pct', 'up'),
    { f: '', render: (r, td) => editCell(td, editing(r),
      () => { S.teEdit = r.issue_id; dash.draw('te-register'); },
      async () => {
        const v = { status: inputs.status.value, severity: inputs.severity.value, owner: inputs.owner.value.trim(), notes: inputs.notes.value.trim(), updated: todayISO() };
        v.resolved_date = v.status === 'Resolved' ? (r.status === 'Resolved' && r.resolved_date ? r.resolved_date : todayISO()) : '';
        const ok = await teamWrite((db) => db.doc('data/team/technical_edits/' + r.issue_id).set(v), 'te-msg');
        if (ok) { S.teEdit = null; dash.draw('te-register'); }
      },
      () => { S.teEdit = null; dash.draw('te-register'); }) },
  ]);
});

// ================= 9. Findings & actions
const todayISO = () => new Date().toISOString().slice(0, 10);
const shortId = (pre) => pre + '-' + Date.now().toString(36).slice(-5).toUpperCase();
dash.draw('ac-findings', (tb) => {
  const d = dash.data('findings_all'); if (statusMsg(tb, d, 8)) return;
  const prT = { Critical: 'g-bad', High: 'g-bad', Medium: 'g-warnc', Low: 'g-flat' };
  fillTable(tb, sorted('ac-findings', d.data), [{ f: 'finding_date', fmt: 'date' }, { f: 'source_section' }, urlCell('affected'), { f: 'issue' }, { f: 'observation' }, { f: 'potential_cause' }, { f: 'investigation_notes' },
    { f: 'priority', render: (r, td) => td.append(pill(r.priority, prT[r.priority])) }]);
});
dash.draw('finding-sel', (sel) => {
  const d = dash.data('findings_all'); const rows = d.status === 'ok' ? d.data : [];
  const keep = sel.value;
  sel.replaceChildren(new Option('Choose a finding…', ''), ...rows.map((r) => new Option(SEO.fmt(r.finding_date, 'date') + ' · ' + r.issue, r.finding_id)));
  if (rows.some((r) => r.finding_id === keep)) sel.value = keep;
});
let acStatus = '';
document.querySelectorAll('#ac-status-filter').forEach((s) => s.addEventListener('change', () => { acStatus = s.value; dash.draw('ac-actions'); }));
async function teamWrite(fn, msgId) {
  let ok = true;
  try { const db = await claude.use('db'); await fn(db); } catch (e) { ok = false; }
  document.querySelectorAll('#' + msgId).forEach((m) => { m.hidden = ok; });
  return ok;
}
const AC_STATUS = ['Not Started', 'In Progress', 'Completed', 'On Hold', 'Raised Issue', 'Blocked', 'Monitoring', 'Not Doing'];
const acTone = { Completed: 'g-good', 'In Progress': 'g-warnc', Monitoring: 'g-warnc', 'On Hold': 'g-warnc', 'Raised Issue': 'g-bad', Blocked: 'g-bad', 'Not Doing': 'g-flat', 'Not Started': 'g-flat' };
S.acEdit = null;
// One Edit / Save / Cancel cell; fields: { key: input element }.
function editCell(td, editing, onEdit, onSave, onCancel) {
  td.style.whiteSpace = 'nowrap';
  const btn = (label, on, fn) => { const b = el('button', 'g-btn' + (on ? ' g-on' : ''), label); b.type = 'button'; b.style.marginRight = '4px'; b.addEventListener('click', (e) => { e.stopPropagation(); fn(); }); td.append(b); return b; };
  if (!editing) { btn('Edit', false, onEdit); return; }
  btn('Save', true, onSave); btn('Cancel', false, onCancel);
}
dash.draw('ac-actions', (tb) => {
  const d = dash.data('actions_all'); if (statusMsg(tb, d, 9)) return;
  const rows = d.data.filter((r) => !acStatus || r.status === acStatus);
  const editing = (r) => S.acEdit === r.action_id; const inputs = {};
  fillTable(tb, sorted('ac-actions', rows), [
    { f: 'finding_issue', render: (r, td) => { const a = el('div', 'g-flat', (r.finding_issue || 'finding not found') + (r.origin === 'file' ? ' · sample' : '')); td.append(a, el('div', null, r.action)); } },
    { f: 'category' }, urlCell('landing_page'), { f: 'owner' },
    { f: 'implementation_date', render: (r, td) => { td.textContent = r.implementation_date ? SEO.fmt(r.implementation_date, 'date') : '—'; } },
    { f: 'follow_up_date', render: (r, td) => { td.textContent = r.follow_up_date ? SEO.fmt(r.follow_up_date, 'date') : '—'; } },
    { f: 'status', render: (r, td) => {
      if (!editing(r)) { td.append(pill(r.status || 'Not Started', acTone[r.status] || 'g-flat')); return; }
      const s = el('select', 'dash-select'); s.setAttribute('aria-label', 'Status');
      AC_STATUS.forEach((o) => s.append(new Option(o, o))); if (r.status && !AC_STATUS.includes(r.status)) s.append(new Option(r.status, r.status));
      s.value = r.status || 'Not Started'; inputs.status = s; td.append(s);
    } },
    { f: 'outcome', render: (r, td) => {
      if (!editing(r)) { td.textContent = r.outcome || '—'; td.style.whiteSpace = 'pre-line'; return; }
      const i = el('textarea', 'g-in'); i.rows = 2; i.value = r.outcome || ''; i.placeholder = 'Result, note or comment'; i.setAttribute('aria-label', 'Outcome'); i.style.minWidth = '220px';
      inputs.outcome = i; td.append(i);
    } },
    { f: '', render: (r, td) => editCell(td, editing(r),
      () => { S.acEdit = r.action_id; dash.draw('ac-actions'); },
      async () => {
        const v = { status: inputs.status.value, outcome: inputs.outcome.value.trim(), updated: todayISO() };
        // Actions added on the page are updated in place; sample-file actions keep their edits separately.
        const ok = await teamWrite((db) => (r.origin === 'page' ? db.doc('data/team/seo_actions/' + r.doc_id).update(v) : db.doc('data/team/action_edits/' + r.action_id).set(v)), 'action-upd-msg');
        if (ok) { S.acEdit = null; dash.draw('ac-actions'); }
      },
      () => { S.acEdit = null; dash.draw('ac-actions'); }) },
  ]);
});
document.querySelectorAll('#form-finding').forEach((f) => f.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const v = Object.fromEntries(new FormData(f).entries());
  const row = { finding_id: shortId('F'), finding_date: todayISO(), source_section: v.source_section, affected: v.affected, issue: v.issue, observation: v.observation || '', potential_cause: v.potential_cause || '', investigation_notes: v.investigation_notes || '', priority: v.priority };
  if (await teamWrite((db) => db.collection('data/team/seo_findings').add(row), 'finding-msg')) f.reset();
}));
document.querySelectorAll('#form-action').forEach((f) => f.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const v = Object.fromEntries(new FormData(f).entries());
  if (!v.finding_id) return;
  const row = { action_id: shortId('A'), finding_id: v.finding_id, action: v.action, category: v.category, landing_page: v.landing_page || '', owner: v.owner || '', implementation_date: v.implementation_date || '', follow_up_date: v.follow_up_date || '', status: v.status, outcome: v.outcome || '', created: todayISO() };
  if (await teamWrite((db) => db.collection('data/team/seo_actions').add(row), 'action-msg')) f.reset();
}));

// ================= 10. Weekly snapshot
S.wkMarket = 'all'; S.wkOpen = new Set(); S.wkReports = null;
// Market filter = a group of tier-list categories (Main / Secondary market), applied to KPIs, trend charts and focus products.
const wkSeg = (r) => (r.segment || 'all') === S.wkMarket;
const WK_REDRAW = ['wk-market', 'wk-market-note', 'wk-kpis', 'wk-trends', 'wk-focus', 'wk-focus-note'];
const wkSynced = () => { const s = window.__syncStatus && window.__syncStatus.sources && window.__syncStatus.sources.snapshot; return s && (s.synced_at || s.failed_at) ? s : null; };
// ISO week number of the week's Thursday start.
const isoWeek = (iso) => { const d = new Date(iso + 'T00:00:00Z'); const day = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - day + 3); const y = new Date(Date.UTC(d.getUTCFullYear(), 0, 4)); return 1 + Math.round(((d - y) / 864e5 - 3 + ((y.getUTCDay() + 6) % 7)) / 7); };
const wkLabel = (r) => 'Week ' + isoWeek(r.week_start) + ' · ' + SEO.fmt(r.week_start, 'dshort') + '–' + SEO.fmt(r.week_end || SEO.addDays(r.week_start, 6), 'dshort');
const wkHide = (host, on) => { const c = host.closest('.g-card'); if (c) c.classList.toggle('wk-none', !!on); };
dash.draw('wk-head', (node) => {
  const d = dash.data('weekly_kpis'); if (d.status !== 'ok' || !d.data.length) { node.textContent = 'Week —'; return; }
  const s = wkSynced(); let t = wkLabel(d.data[0]) + ' (Thursday–Wednesday) vs the week before';
  t += s && s.synced_at ? ' · synced ' + new Date(s.synced_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ' · sample data until the first sync';
  if (s && s.status === 'error') t += ' · last refresh failed: ' + (s.error || '');
  else if (s && s.warning) t += ' · ' + s.warning;
  node.textContent = t;
});
dash.draw('wk-market', (host) => {
  const opts = [['all', 'All markets'], ['main', 'Main market'], ['secondary', 'Secondary market']];
  host.replaceChildren(...opts.map(([k, label]) => { const b = el('button', 'g-btn' + (S.wkMarket === k ? ' g-on' : ''), label); b.type = 'button'; b.setAttribute('aria-pressed', S.wkMarket === k ? 'true' : 'false');
    b.addEventListener('click', () => { S.wkMarket = k; WK_REDRAW.forEach((n) => dash.draw(n)); }); return b; }));
});
dash.draw('wk-market-note', (node) => {
  if (S.wkMarket === 'all') { node.textContent = ''; return; }
  const d = dash.data('weekly_segments'); const rows = d.status === 'ok' ? d.data.filter((r) => r.segment === S.wkMarket) : [];
  const by = d3.group(rows, (r) => r.brand);
  const parts = [...by].map(([b, list]) => b + ' – ' + list.map((r) => r.category).join(', '));
  node.textContent = 'Showing ' + (S.wkMarket === 'main' ? 'Main' : 'Secondary') + ' market: ' + (parts.join('; ') || 'no categories') + '. KPIs, Historical trend and Focus products count only the Final Tier List product pages of these categories.';
});
dash.draw('wk-kpis', (host) => {
  const d = dash.data('weekly_kpis'); if (failed(host, d)) return;
  const rows = d.data.filter((r) => wkSeg(r) && (r.clicks != null || r.revenue != null));
  host.style.gridTemplateColumns = '';
  if (!rows.length) return empty(host, S.wkMarket === 'all' ? 'No weekly numbers yet.' : 'The Main / Secondary market split appears after the next sync (Refresh data).');
  host.style.gridTemplateColumns = 'repeat(' + Math.min(rows.length, 4) + ', minmax(0, 1fr))';
  host.replaceChildren(...rows.map((r) => {
    const card = el('div', 'g-card wk-kpi'); card.append(el('span', 'g-kpi-l', r.brand + '-' + r.market));
    const chg = (v) => { const s = el('span', 'g-chg ' + SEO.tone(v, 'up'), v == null ? '—' : SEO.fmt(v, 'pct') + ' WoW'); return s; };
    const a = el('div'); a.append(el('span', 'wk-mlab', 'Organic clicks · GSC'), el('div', 'g-kpi-v', r.clicks == null ? '—' : SEO.short(r.clicks)), chg(r.clicks_wow_pct)); a.title = 'Google Search Console organic clicks from ' + r.market;
    const b = el('div', 'wk-revbox'); b.append(el('span', 'wk-mlab', 'Organic revenue · GA4'), el('div', 'wk-rev', r.revenue == null ? '—' : SEO.fmt(r.revenue, 'usdshort')), chg(r.revenue_wow_pct)); b.title = 'GA4 revenue from Organic Search sessions in ' + r.market;
    card.append(a, b); return card;
  }));
});
function wkChart(host, rows, bar, line, label) {
  const W = Math.max(240, host.clientWidth), H = 210, m = { t: 10, r: 40, b: 26, l: 36 };
  const yc = d3.scaleLinear().domain([0, (d3.max(rows, (r) => r.c) || 1) * 1.1]).nice(4);
  const yr = d3.scaleLinear().domain([0, (d3.max(rows, (r) => r.r) || 1) * 1.1]).nice(4);
  const svg = d3.select(host).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', label + ' weekly organic clicks and revenue, last 13 weeks');
  m.l = measureTicks(svg, yc.ticks(4).map((t) => SEO.short(t))) + 8; m.r = measureTicks(svg, yr.ticks(4).map((t) => '$' + SEO.short(t))) + 8;
  yc.range([H - m.b, m.t]); yr.range([H - m.b, m.t]);
  const x = d3.scaleBand().domain(rows.map((r) => r.w)).range([m.l, W - m.r]).padding(0.25);
  for (const t of yc.ticks(4)) { svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', yc(t)).attr('y2', yc(t)).style('stroke', 'var(--cds-chart-grid)'); svg.append('text').attr('x', m.l - 6).attr('y', yc(t)).attr('dy', '0.32em').attr('text-anchor', 'end').text(SEO.short(t)); }
  for (const t of yr.ticks(4)) svg.append('text').attr('x', W - m.r + 6).attr('y', yr(t)).attr('dy', '0.32em').text('$' + SEO.short(t));
  rows.forEach((r) => { if (r.c != null) svg.append('rect').attr('x', x(r.w)).attr('width', x.bandwidth()).attr('y', yc(r.c)).attr('height', yc(0) - yc(r.c)).attr('rx', 2).style('fill', bar); });
  const pts = rows.filter((r) => r.r != null);
  if (pts.length) {
    svg.append('path').attr('d', d3.line()(pts.map((r) => [x(r.w) + x.bandwidth() / 2, yr(r.r)]))).style('fill', 'none').style('stroke', line).style('stroke-width', 2);
    pts.forEach((r) => svg.append('circle').attr('cx', x(r.w) + x.bandwidth() / 2).attr('cy', yr(r.r)).attr('r', 2.5).style('fill', line));
  }
  const step = Math.max(1, Math.ceil(rows.length / Math.max(2, Math.floor((W - m.l - m.r) / 70))));
  rows.forEach((r, i) => { if (i % step === 0) svg.append('text').attr('x', x(r.w) + x.bandwidth() / 2).attr('y', H - m.b + 16).attr('text-anchor', i === 0 ? 'start' : 'middle').text(SEO.fmt(r.w, 'dshort')); });
  const tip = tipBox(host);
  rows.forEach((r) => svg.append('rect').attr('x', x(r.w) - (x.step() - x.bandwidth()) / 2).attr('width', x.step()).attr('y', m.t).attr('height', H - m.t - m.b).style('fill', 'transparent')
    .on('pointermove', () => { tipLines(tip, [[SEO.fmt(r.w, 'dshort') + ' – ' + SEO.fmt(r.we, 'date'), ''], ['Clicks', r.c == null ? '—' : d3.format(',')(r.c)], ['Revenue', r.r == null ? '—' : SEO.fmt(r.r, 'usd')]]); tip.hidden = false; placeTip(tip, host, x(r.w) + x.bandwidth(), m.t); })
    .on('pointerleave', () => { tip.hidden = true; }));
}
const WK_BAR = ['#5FA8E8', '#B89AE6', '#D8935A', '#F2545B', '#4FC1B0', '#D8B45A'];
dash.draw('wk-trends', (host) => {
  const d = dash.data('weekly_brand_market'); if (failed(host, d)) return;
  const k = dash.data('weekly_kpis'); const all = k.status === 'ok' ? k.data.filter((r) => r.clicks != null || r.revenue != null) : [];
  const keys = [...new Set(all.map((r) => r.bm))]; // one colour per brand-country, whatever the market filter
  const combos = all.filter(wkSeg);
  host.replaceChildren(); const todo = [];
  combos.forEach((cb) => {
    const i = keys.indexOf(cb.bm);
    const card = el('div', 'g-card'); card.append(el('span', 'g-kpi-l', cb.brand + '-' + cb.market));
    const lg = el('div', 'g-legend'); lg.style.margin = '4px 0';
    const s1 = el('span'); const i1 = el('i', 'g-sw-dot'); i1.style.background = WK_BAR[i % WK_BAR.length]; s1.append(i1, document.createTextNode('Organic clicks'));
    const s2 = el('span'); const i2 = el('i', 'g-sw'); i2.style.borderColor = '#4CAF78'; s2.append(i2, document.createTextNode('Organic revenue ($)')); lg.append(s1, s2);
    const ch = el('div', 'g-chart-sm'); card.append(lg, ch); host.append(card); todo.push([ch, cb, i]);
  });
  // Charts are drawn once every card is in the grid, so each one measures its own column.
  todo.forEach(([ch, cb, i]) => {
    const rows = d.data.filter((r) => r.brand === cb.brand && r.market === cb.market && (r.segment || 'all') === cb.segment).sort((a, b) => (a.week_start < b.week_start ? -1 : 1)).slice(-13)
      .map((r) => ({ w: r.week_start, we: r.week_end, c: r.organic_clicks === '' || r.organic_clicks == null ? null : +r.organic_clicks, r: r.organic_revenue === '' || r.organic_revenue == null ? null : +r.organic_revenue }));
    wkChart(ch, rows, WK_BAR[i % WK_BAR.length], '#4CAF78', cb.brand + ' ' + cb.market);
  });
  if (!host.children.length) empty(host, S.wkMarket === 'all' ? 'No weeks yet.' : 'The Main / Secondary market split appears after the next sync (Refresh data).');
});
dash.draw('wk-focus-note', (node) => {
  const d = dash.data('weekly_focus'); const rows = d.status === 'ok' ? d.data.filter((r) => r.brand === node.dataset.brand && (S.wkMarket === 'all' || r.segment === S.wkMarket)) : [];
  if (node.dataset.brand === 'G2G') node.textContent = rows.length + ' products from the Final Tier List, grouped by service. Most competitive keyword = the product’s Main Keyword with the best US rank this week (DataForSEO; GSC average position where DataForSEO has no check). WoW: positive = improved.';
  else node.textContent = !rows.length ? '' : rows.some((r) => r.rank_source === 'GSC') ? rows.length + ' products from the OG_Final Tier List tab, grouped by service. Most competitive keyword = the product page’s US query with the most impressions this week; US rank = its GSC average position. WoW: positive = improved.'
    : rows.length + ' products (sample list until OffGamers is connected).';
});
dash.draw('wk-focus', (host) => {
  const d = dash.data('weekly_focus'); if (failed(host, d)) return;
  const brand = host.dataset.brand; const rows = d.data.filter((r) => r.brand === brand && (S.wkMarket === 'all' || r.segment === S.wkMarket));
  wkHide(host, !rows.length); if (!rows.length) { host.replaceChildren(); return; }
  host.replaceChildren();
  const tierN = (t) => { const n = parseInt(String(t || '').replace(/\D/g, ''), 10); return isNaN(n) ? 99 : n; };
  for (const [svc, list] of d3.group(rows, (r) => r.service || 'Other')) {
    const sorted = list.slice().sort((a, b) => (a.us_rank ?? 999) - (b.us_rank ?? 999) || tierN(a.tier) - tierN(b.tier));
    const key = brand + '|' + svc; const open = S.wkOpen.has(key); const shown = open ? sorted : sorted.slice(0, 5);
    const sec = el('div', 'wk-svc'); const h = el('div', 'wk-svc-h'); h.append(el('span', null, svc));
    const right = el('span'); right.append(el('span', 'g-muted', shown.length + ' of ' + sorted.length + ' shown'));
    if (sorted.length > 5) { const b = el('button', 'g-link wk-controls', open ? ' · Show top 5' : ' · Show all'); b.type = 'button'; b.addEventListener('click', () => { if (open) S.wkOpen.delete(key); else S.wkOpen.add(key); dash.draw('wk-focus'); }); right.append(b); }
    h.append(right); sec.append(h);
    // Same column widths in every service table (and in both brands' cards), so the columns line up down the page.
    const tw = el('div', 'g-tw'); const t = el('table', 'g-t wk-ft'); const cg = el('colgroup'); ['wk-c1', 'wk-c2', 'wk-c3', 'wk-c4'].forEach((c) => cg.append(el('col', c))); t.append(cg);
    const th = el('thead'); const tr = el('tr');
    [['Product', ''], ['Most competitive keyword', ''], ['US rank', 'n'], ['WoW', 'n']].forEach(([x, c]) => tr.append(el('th', c, x))); th.append(tr);
    const tb = el('tbody');
    for (const r of shown) {
      const row = el('tr');
      const p = el('td'); p.append(document.createTextNode(r.product)); p.append(el('span', 'wk-sub', r.landing_url || '—'));
      const k = el('td'); k.append(document.createTextNode(r.focus_keyword || '—')); k.append(el('span', 'wk-sub', r.ranked_url || '—'));
      const rk = el('td', 'n'); rk.textContent = r.us_rank == null ? '—' : '#' + SEO.fmt(r.us_rank, 'pos');
      if (r.us_rank != null) rk.classList.add(r.us_rank <= 3 ? 'g-good' : r.us_rank <= 10 ? 'g-warnc' : 'g-bad');
      if (r.rank_source === 'GSC') { const s = el('span', 'wk-src', 'GSC'); s.title = 'GSC average position: DataForSEO has no check for this keyword this week'; rk.append(s); }
      const mv = el('td', 'n ' + SEO.tone(r.movement, 'up')); mv.textContent = r.movement == null ? '—' : r.movement === 0 ? 'flat' : (r.movement > 0 ? '▲' : '▼') + Math.abs(r.movement).toFixed(1);
      row.append(p, k, rk, mv); tb.append(row);
    }
    t.append(th, tb); tw.append(t); sec.append(tw); host.append(sec);
  }
});
dash.draw('wk-ai', (host) => {
  const d = dash.data('weekly_ai'); if (failed(host, d)) return;
  const brands = [...new Set(d.data.map((r) => r.brand))];
  if (!brands.length) return empty(host, 'No AI assistant traffic in the latest two weeks.');
  host.replaceChildren(...brands.map((b) => {
    const rows = d.data.filter((r) => r.brand === b && (r.users || r.revenue || r.prev_users));
    const u = d3.sum(rows, (r) => r.users), pu = d3.sum(rows, (r) => r.prev_users), rv = d3.sum(rows, (r) => r.revenue), prv = d3.sum(rows, (r) => r.prev_revenue);
    const card = el('div', 'wk-ai-card'); const h = el('div', 'wk-svc-h'); h.append(el('span', null, b), el('span', 'g-muted', rows.filter((r) => r.users).length + ' sources')); card.append(h);
    const kp = el('div', 'wk-ai-kpis');
    const box = (label, v, pct, fmt) => { const x = el('div'); x.append(el('span', 'g-kpi-l', label)); const line = el('div'); line.append(el('b', null, SEO.fmt(v, fmt) + ' ')); line.append(el('span', 'g-chg ' + SEO.tone(pct, 'up'), pct == null ? '' : SEO.fmt(pct, 'pct'))); x.append(line); return x; };
    kp.append(box('AI users', u, SEO.pct(u, pu), 'short'), box('AI revenue', rv, SEO.pct(rv, prv), 'usdshort')); card.append(kp);
    const t = el('table', 'g-t'); const th = el('thead'); const tr = el('tr'); [['Source', ''], ['Users', 'n'], ['WoW', 'n'], ['Revenue', 'n']].forEach(([x, c]) => tr.append(el('th', c, x))); th.append(tr);
    const tb = el('tbody'); for (const r of rows) { const row = el('tr'); row.append(el('td', null, r.source), el('td', 'n', SEO.fmt(r.users, 'num')), el('td', 'n ' + SEO.tone(r.users_wow_pct, 'up'), r.users_wow_pct == null ? '—' : SEO.fmt(r.users_wow_pct, 'pct')), el('td', 'n', SEO.fmt(r.revenue, 'usd'))); tb.append(row); }
    t.append(th, tb); card.append(t); return card;
  }));
});

// ================= 6b. AI brand ranking & prompts
S.bmMetric = 'visibility_pct';
const BM = { visibility_pct: { fmt: 'p1', better: 'high' }, sentiment: { fmt: 'num', better: 'high' }, avg_position: { fmt: 'pos', better: 'low' }, share_of_voice_pct: { fmt: 'p1', better: 'high' } };
document.querySelectorAll('#bm-metric [data-bm]').forEach((b) => b.addEventListener('click', () => {
  S.bmMetric = b.dataset.bm; document.querySelectorAll('#bm-metric [data-bm]').forEach((x) => x.classList.toggle('g-on', x === b)); dash.draw('bm-body');
}));
// Same A–Z order as the Performance matrix columns.
const bmModels = (rows) => [...new Set(rows.map((r) => r.model))].sort();
dash.draw('bm-head', (thead) => {
  const d = dash.data('ai_src_brand_matrix'); const models = d.status === 'ok' ? bmModels(d.data) : [];
  const tr = el('tr'); tr.append(el('th', null, 'Brand'));
  models.forEach((m) => { const th = el('th', 'n', m); th.style.textAlign = 'center'; tr.append(th); });
  thead.replaceChildren(tr);
});
dash.draw('bm-body', (tb) => {
  const d = dash.data('ai_src_brand_matrix'); if (statusMsg(tb, d, 8)) return;
  const f = S.bmMetric, cfg = BM[f]; const models = bmModels(d.data); const ownB = new Set(d.data.filter((r) => r.is_own === 'yes').map((r) => r.brand));
  const val = new Map(d.data.map((r) => [r.brand + '|' + r.model, +r[f]]));
  const brands = [...d3.rollup(d.data, (v) => d3.mean(v, (r) => +r.visibility_pct), (r) => r.brand)].sort((a, b) => b[1] - a[1]).map((x) => x[0]);
  const vals = [...val.values()]; const lo = d3.min(vals), hi = d3.max(vals);
  const strength = (v) => { if (hi === lo) return 0.5; const t = (v - lo) / (hi - lo); return cfg.better === 'low' ? 1 - t : t; };
  const frag = document.createDocumentFragment();
  for (const b of brands) {
    const tr = el('tr', ownB.has(b) ? 'g-me' : ''); tr.append(el('td', null, b));
    for (const m of models) {
      const v = val.get(b + '|' + m); const td = el('td', 'g-cell');
      td.setAttribute('data-source', 'ai_src_brand_matrix'); td.setAttribute('data-field', f); td.setAttribute('data-where', 'brand=' + SEO.enc(b) + '&model=' + SEO.enc(m));
      td.textContent = SEO.fmt(v, cfg.fmt);
      if (v != null && isFinite(v)) { const p = Math.round(8 + strength(v) * 62); td.style.background = 'color-mix(in srgb, ' + dash.colors[1] + ' ' + p + '%, transparent)'; } // neutral blue heat scale: red is kept for accents and negatives
      tr.append(td);
    }
    frag.append(tr);
  }
  tb.replaceChildren(frag);
});
// ---- Performance matrix and Top rankings (Peec AI topics and tags)
document.documentElement.style.setProperty('--g-you', dash.colors[0]);
const PM = { share_of_voice_pct: { fmt: 'p1', better: 'high', label: 'SoV' }, visibility_pct: { fmt: 'p1', better: 'high', label: 'Visibility' }, avg_position: { fmt: 'pos', better: 'low', label: 'Position' }, sentiment: { fmt: 'num', better: 'high', label: 'Sentiment' } };
S.pmMetric = 'share_of_voice_pct'; S.pmSwap = false; S.pmOff = new Set(); S.trMetric = 'share_of_voice_pct'; S.trGroup = 'topic';
const btnGroup = (sel, attr, set) => document.querySelectorAll(sel + ' [' + attr + ']').forEach((b) => b.addEventListener('click', () => {
  set(b.getAttribute(attr)); document.querySelectorAll(sel + ' [' + attr + ']').forEach((x) => { x.classList.toggle('g-on', x === b); x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
}));
btnGroup('#pm-metric', 'data-m', (v) => { S.pmMetric = v; dash.draw('pm-body'); });
btnGroup('#tr-metric', 'data-m', (v) => { S.trMetric = v; dash.draw('tr-head'); dash.draw('tr-body'); });
btnGroup('#tr-group', 'data-g', (v) => { S.trGroup = v; dash.draw('tr-head'); dash.draw('tr-body'); });
document.querySelectorAll('#pm-swap').forEach((b) => b.addEventListener('click', () => { S.pmSwap = !S.pmSwap; S.pmOff.clear(); dash.draw('pm-head'); dash.draw('pm-body'); }));
const pmAxes = (rows) => {
  const own = rows.filter((r) => r.group === 'cell' && r.is_own === 'yes');
  const topics = [...new Set(own.map((r) => r.topic))], models = [...new Set(own.map((r) => r.model))].sort();
  return { own, rowsAx: S.pmSwap ? models : topics, colsAx: S.pmSwap ? topics : models, rowKey: S.pmSwap ? 'model' : 'topic', colKey: S.pmSwap ? 'topic' : 'model' };
};
dash.draw('pm-head', (thead) => {
  const d = dash.data('ai_topic_metrics'); const A = d.status === 'ok' ? pmAxes(d.data) : { colsAx: [] };
  document.querySelectorAll('#pm-cols').forEach((h) => { if (A.colsAx.length) checklist(h, S.pmSwap ? 'Topics' : 'AI models', A.colsAx, S.pmOff, () => { dash.draw('pm-head'); dash.draw('pm-body'); }); else h.replaceChildren(); });
  const tr = el('tr'); tr.append(el('th', null, S.pmSwap ? 'AI models' : 'Topics'));
  A.colsAx.filter((c) => !S.pmOff.has(c)).forEach((c) => { const th = el('th', 'n', c); th.style.textAlign = 'center'; tr.append(th); });
  thead.replaceChildren(tr);
});
dash.draw('pm-body', (tb) => {
  const d = dash.data('ai_topic_metrics'); if (statusMsg(tb, d, 6)) return;
  if (!d.data.length) { tb.replaceChildren(); const tr = el('tr'); const td = el('td', 'g-flat', 'Connect Peec AI to see the topic × AI model matrix.'); td.colSpan = 6; tr.append(td); tb.append(tr); return; }
  const f = S.pmMetric, cfg = PM[f]; const A = pmAxes(d.data); const cols = A.colsAx.filter((c) => !S.pmOff.has(c));
  const val = new Map(A.own.map((r) => [r[A.rowKey] + '|' + r[A.colKey], r[f]]));
  const vals = [...val.values()].filter((v) => v != null); const lo = d3.min(vals), hi = d3.max(vals);
  const strength = (v) => { if (hi === lo) return 0.5; const t = (v - lo) / (hi - lo); return cfg.better === 'low' ? 1 - t : t; };
  const score = (r) => d3.mean(cols, (c) => val.get(r + '|' + c)) ?? -Infinity;
  const rowsAx = [...A.rowsAx].sort((a, b) => (cfg.better === 'low' ? score(a) - score(b) : score(b) - score(a)));
  const frag = document.createDocumentFragment();
  for (const r of rowsAx) {
    const tr = el('tr'); tr.append(el('td', null, r));
    for (const c of cols) {
      const v = val.get(r + '|' + c); const td = el('td', 'g-cell');
      td.setAttribute('data-source', 'ai_topic_metrics'); td.setAttribute('data-field', f); td.setAttribute('data-where', 'group=cell&is_own=yes&' + A.rowKey + '=' + SEO.enc(r) + '&' + A.colKey + '=' + SEO.enc(c));
      td.textContent = v == null ? '–' : SEO.fmt(v, cfg.fmt);
      if (v != null && isFinite(v)) { const p = Math.round(8 + strength(v) * 62); td.style.background = 'color-mix(in srgb, ' + dash.colors[1] + ' ' + p + '%, transparent)'; }
      tr.append(td);
    }
    frag.append(tr);
  }
  tb.replaceChildren(frag);
});
const trRows = (data) => {
  const f = S.trMetric, cfg = PM[f]; const rows = data.filter((r) => r.group === S.trGroup && r[f] != null && (f === 'avg_position' || f === 'sentiment' ? r.mentions > 0 : r[f] > 0));
  const by = d3.group(rows, (r) => (S.trGroup === 'topic' ? r.topic : r.model));
  return [...by].map(([k, list]) => [k, list.sort((a, b) => (cfg.better === 'low' ? a[f] - b[f] : b[f] - a[f]))]).sort((a, b) => a[0].localeCompare(b[0]));
};
dash.draw('tr-head', (thead) => {
  const d = dash.data('ai_topic_metrics'); const n = d.status === 'ok' ? d3.max(trRows(d.data), (x) => x[1].length) || 0 : 0;
  const tr = el('tr'); tr.append(el('th', null, S.trGroup === 'topic' ? 'Topics' : 'AI models'));
  for (let i = 1; i <= n; i++) { const th = el('th', 'n', '#' + i); th.style.textAlign = 'center'; tr.append(th); }
  thead.replaceChildren(tr);
});
dash.draw('tr-body', (tb) => {
  const d = dash.data('ai_topic_metrics'); if (statusMsg(tb, d, 6)) return;
  if (!d.data.length) { tb.replaceChildren(); const tr = el('tr'); const td = el('td', 'g-flat', 'Connect Peec AI to see the top rankings.'); td.colSpan = 6; tr.append(td); tb.append(tr); return; }
  const f = S.trMetric, cfg = PM[f]; const groups = trRows(d.data); const n = d3.max(groups, (x) => x[1].length) || 0;
  const frag = document.createDocumentFragment();
  for (const [k, list] of groups) {
    const tr = el('tr'); tr.append(el('td', null, k));
    for (let i = 0; i < n; i++) {
      const td = el('td'); const r = list[i];
      if (r) {
        const chip = el('span', 'g-chip' + (r.is_own === 'yes' ? ' g-you' : ''), r.brand); chip.title = r.brand + ' · ' + cfg.label + ' ' + SEO.fmt(r[f], cfg.fmt);
        if (r.is_own === 'yes') chip.append(el('span', 'g-you-tag', 'You'));
        td.setAttribute('data-source', 'ai_topic_metrics'); td.setAttribute('data-field', f); td.setAttribute('data-where', 'group=' + S.trGroup + '&brand=' + SEO.enc(r.brand) + '&' + S.trGroup + '=' + SEO.enc(k));
        td.append(chip);
      }
      tr.append(td);
    }
    frag.append(tr);
  }
  tb.replaceChildren(frag);
});
S.bpView = 'gaps';
document.querySelectorAll('#bp-view [data-bp]').forEach((b) => b.addEventListener('click', () => {
  S.bpView = b.dataset.bp; document.querySelectorAll('#bp-view [data-bp]').forEach((x) => x.classList.toggle('g-on', x === b)); dash.draw('ai-bp');
}));
dash.draw('bp-note', (p) => {
  const d = dash.data('ai_src_brand_prompts'); const all = d.status === 'ok' && d.data.length && d.data[0].all_prompts === 'yes';
  p.textContent = all ? 'None of the ' + d.data.length + ' tracked Peec AI prompts mentions G2G (they are all non-branded), so every tracked prompt is shown. Add branded prompts in Peec AI, or name a tag in PEEC_BRAND_PROMPT_TAG, to see brand prompts only.' : '';
});
S.bpOff = new Set();
dash.draw('ai-bp', (tb) => {
  const d = dash.data('ai_brand_prompts'); if (statusMsg(tb, d, 10)) return;
  const th = tb.closest('table') && tb.closest('table').querySelector('th[data-field="prompt_type"]');
  const topics = [...new Set(d.data.map((r) => r.prompt_type || ''))].sort();
  if (th) checklist(th, 'Topic', topics, S.bpOff, () => dash.draw('ai-bp'));
  const rows = (S.bpView === 'gaps' ? d.data.filter((r) => r.opportunity_rank < 5) : d.data).filter((r) => !S.bpOff.has(r.prompt_type || ''));
  fillTable(tb, paginate('ai-bp', sorted('ai-bp', rows), 'ai-bp'), [{ f: 'prompt' }, { f: 'prompt_type' }, { f: 'top_platform' },
    { f: 'g2g_mentioned', render: (r, td) => td.append(pill(r.g2g_mentioned === 'yes' ? 'Yes' : 'No', r.g2g_mentioned === 'yes' ? 'g-good' : 'g-bad')) },
    { f: 'g2g_position', fmt: 'pos', n: 1 }, { f: 'visibility_pct', fmt: 'p1', n: 1 }, chgCell('visibility_change', 'up', 'pct'),
    { f: 'g2g_cited', render: (r, td) => td.append(pill(r.g2g_cited === 'yes' ? 'Yes' : 'No', r.g2g_cited === 'yes' ? 'g-good' : 'g-flat')) },
    { f: 'top_brand' }, { f: 'opportunity', render: (r, td) => td.append(pill(r.opportunity, toneOf[r.opportunity_level])) }], { empty: S.bpOff.size ? 'No brand prompts for the ticked topics.' : 'No content gaps in the tracked brand prompts.' });
});

// ================= 7b. Referral traffic & product position trend
dash.draw('ref-chart', (host) => {
  const d = dash.data('partner_referral_daily'); if (failed(host, d)) return;
  SEO.lineChart(host, d.data, { cur: 'sessions', prev: 'prev_sessions', fmt: 'num', tick: (v) => SEO.short(v), anomaly: 'anomaly_sessions', label: 'Daily partner referral sessions from backlinks' });
});
S.ppCat = '';
dash.draw('pp-cats', (host) => {
  const d0 = dash.data('tier_list');
  const cats = d0.status === 'ok' ? [...new Set(d0.data.map((t) => t.category).filter(Boolean))] : [];
  if (!cats.includes(S.ppCat)) S.ppCat = cats[0] || '';
  host.replaceChildren(...cats.map((c) => { const b = el('button', 'g-btn' + (c === S.ppCat ? ' g-on' : ''), c); b.type = 'button'; b.addEventListener('click', () => { S.ppCat = c; dash.draw('pp-cats'); dash.draw('pp-head'); dash.draw('pp-table'); }); return b; }));
});
dash.draw('pp-head', (thead) => {
  const d0 = dash.data('product_position_trend');
  const weeks = d0.status === 'ok' && d0.data[0] ? d0.data[0].week_starts.split(',') : [];
  const tr = el('tr');
  const th = (f, label, n) => { const h = el('th', n ? 'n' : '', label); h.setAttribute('data-field', f); tr.append(h); };
  th('rank', '#', 1); th('product', 'Product'); th('tier', 'Tier'); th('landing_url', 'Landing URL');
  weeks.forEach((w, i) => th('wk_' + (i + 1), SEO.fmt(w, 'dshort'), 1));
  th('change', 'Change', 1); th('trend', 'Trend');
  thead.replaceChildren(tr);
});
dash.draw('pp-table', (tb) => {
  const d = dash.data('product_position_trend'); if (statusMsg(tb, d, 14)) return;
  const rows = d.data.filter((r) => r.category === S.ppCat);
  const nW = Object.keys(rows[0] || {}).filter((k) => /^wk_\d+$/.test(k)).length;
  const cols = [{ f: 'rank', fmt: 'num', n: 1 }, { f: 'product' }, { f: 'tier' }, urlCell('landing_url')];
  for (let i = 1; i <= nW; i++) cols.push(posCell('wk_' + i, 'src_' + i));
  cols.push(chgCell('change', 'up', 'mov'));
  cols.push({ f: 'trend', render: (r, td) => {
    const vals = []; for (let i = 1; i <= nW; i++) vals.push(r['wk_' + i]);
    const ok = vals.filter((v) => v != null); if (ok.length < 2) { td.textContent = '—'; return; }
    const W = 80, H = 22; const x = d3.scaleLinear().domain([0, nW - 1]).range([2, W - 2]);
    const y = d3.scaleLinear().domain([d3.max(ok) + 0.2, Math.max(1, d3.min(ok) - 0.2)]).range([H - 2, 2]);
    const svg = d3.select(td).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', r.product + ' position trend, higher is better');
    svg.append('path').attr('d', d3.line().defined((v) => v != null).x((v, i) => x(i)).y((v) => y(v))(vals)).style('fill', 'none').style('stroke', dash.colors[0]).style('stroke-width', 1.5);
  } });
  fillTable(tb, rows, cols, { empty: 'No products in this category.' });
});

// ================= 8b. Screaming Frog audit
let sfType = '', sfPrio = '';
document.querySelectorAll('#sf-type').forEach((x) => x.addEventListener('change', () => { sfType = x.value; dash.draw('te-audit'); }));
document.querySelectorAll('#sf-prio').forEach((x) => x.addEventListener('change', () => { sfPrio = x.value; dash.draw('te-audit'); }));
document.querySelectorAll('#sf-run').forEach((b) => b.addEventListener('click', () => {
  dash.refresh('screaming_frog_audit');
  document.querySelectorAll('#sf-note').forEach((n) => { n.hidden = false; });
}));
dash.draw('te-audit', (tb) => {
  const d = dash.data('screaming_frog_audit_changes'); if (statusMsg(tb, d, 7)) return;
  const rows = d.data.filter((r) => (!sfType || r.issue_type === sfType) && (!sfPrio || r.issue_priority === sfPrio));
  const prT = { High: 'g-bad', Medium: 'g-warnc', Low: 'g-flat' };
  fillTable(tb, sorted('te-audit', rows), [{ f: 'category' }, { f: 'issue_name' }, { f: 'issue_type' },
    { f: 'issue_priority', render: (r, td) => td.append(pill(r.issue_priority, prT[r.issue_priority])) },
    { f: 'urls', fmt: 'num', n: 1 }, { f: 'pct_of_total', n: 1, render: (r, td) => { td.textContent = r.pct_of_total.toFixed(2) + '%'; } }, chgCell('change', 'down', 'signed')]);
});

// ================= 10b. Weekly Snapshot: Download PDF, Create Report Page, Refresh data (standalone site only)
function wkMsg(text, ok) { document.querySelectorAll('#wk-msg').forEach((m) => { m.hidden = !text; m.replaceChildren(); if (!text) return; if (typeof text === 'string') m.textContent = text; else m.append(text); m.classList.toggle('g-msg-ok', !!ok); }); }
async function wkLoadReports() {
  try { const r = await fetch('api/reports', { cache: 'no-store' }); S.wkReports = r.ok ? (await r.json()).reports : []; } catch (e) { S.wkReports = []; }
  document.querySelectorAll('#wk-published').forEach((x) => { x.hidden = false; });
  dash.draw('wk-published'); dash.draw('wk-pub-count');
}
dash.draw('wk-pub-count', (n) => { const k = (S.wkReports || []).length; n.textContent = '· ' + k + (k === 1 ? ' snapshot' : ' snapshots'); });
// Download PDF of a published report: print it from a hidden same-origin frame ("Save as PDF" in the print dialog).
function wkPrintReport(slug, btn) { wkPrintDoc({ url: 'reports/' + slug + '/print' }, btn); }
dash.draw('wk-published', (host) => {
  const list = S.wkReports || []; host.replaceChildren();
  if (!list.length) { host.append(el('p', 'g-purpose', 'No reports published yet. Use Create Report Page to publish this week.')); return; }
  for (const r of list) {
    const row = el('div', 'wk-pub'); const l = el('div');
    const t = el('div', 'wk-pub-t'); t.append(el('span', 'g-pill wk-badge', 'Snapshot'), el('b', null, r.title)); l.append(t);
    l.append(el('small', null, '/reports/' + r.slug + ' · published ' + new Date(r.published_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })));
    const act = el('div', 'g-btn-row'); const a = el('a', 'g-btn', 'Open'); a.href = 'reports/' + r.slug; a.target = '_blank'; a.rel = 'noopener';
    const dl = el('button', 'g-btn', 'Download PDF'); dl.type = 'button'; dl.addEventListener('click', () => wkPrintReport(r.slug, dl)); act.append(dl);
    const del = el('button', 'g-btn', 'Delete'); del.type = 'button'; let armed = false;
    del.addEventListener('click', async () => {
      if (!armed) { armed = true; del.textContent = 'Click again to delete'; setTimeout(() => { armed = false; del.textContent = 'Delete'; }, 4000); return; }
      const res = await fetch('api/reports?slug=' + encodeURIComponent(r.slug), { method: 'DELETE' }).catch(() => null);
      if (!res || !res.ok) wkMsg('That report wasn’t deleted. Only editors of this dashboard can delete reports.'); else wkLoadReports();
    });
    act.append(a, del); row.append(l, act); host.append(row);
  }
});
// ---------- Weekly Snapshot PDF: a light A4 print document laid out like the G2G SEO Tools "Overview SEO Weekly Snapshot"
// export (running header with a red rule, KPI table, red-bar / green-line trend charts, focus product tables, AI source tables,
// methodology, "Page n of N" footer). Built from the same data as the tab, for the market selected in the filter.
const PR = { blue: '#3B63E0', red: '#DC2626', green: '#10B981', up: '#15803D', down: '#C81E1E', warn: '#C2410C', ink: '#111827', muted: '#6B7280', line: '#E5E7EB', head: '#F7F8FA' };
const prEsc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const prTraffic = (v) => (v == null ? '—' : v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1000 ? (v / 1000).toFixed(1) + 'K' : String(Math.round(v)));
const prUsd = (v) => (v == null ? '—' : v >= 1e6 ? '$' + (v / 1e6).toFixed(1) + 'M' : v >= 1000 ? '$' + Math.round(v / 1000) + 'K' : '$' + Math.round(v));
const prPct = (v) => (v == null ? '<span style="color:' + PR.muted + '">—</span>' : Math.abs(v) < 0.5 ? '<span style="color:' + PR.muted + '">flat</span>' : '<span style="color:' + (v > 0 ? PR.up : PR.down) + '">' + (v > 0 ? '+' : '') + Math.round(v) + '%</span>');
const prBM = (brand, market) => brand + ' · ' + market;
function prChart(rows, title, bar) {
  bar = bar || PR.red; // G2G red bars, OffGamers blue bars (as in the G2G SEO Tools export); revenue line green for both
  const W = 330, H = 190, m = { t: 26, r: 38, b: 20, l: 34 };
  const yc = d3.scaleLinear().domain([0, (d3.max(rows, (r) => r.c) || 1) * 1.12]).nice(6).range([H - m.b, m.t]);
  const yr = d3.scaleLinear().domain([0, (d3.max(rows, (r) => r.r) || 1) * 1.12]).nice(6).range([H - m.b, m.t]);
  const x = d3.scaleBand().domain(rows.map((r) => r.w)).range([m.l, W - m.r]).padding(0.18);
  const f1 = (v) => (v >= 1000 ? (v / 1000).toFixed(1) + 'K' : String(v));
  let s = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="' + prEsc(title) + ' weekly clicks and revenue" style="font-family:Arial,Helvetica,sans-serif">';
  s += '<rect x="' + (W - m.r - 92) + '" y="6" width="9" height="7" fill="' + PR.green + '"/><text x="' + (W - m.r - 80) + '" y="12.5" font-size="6.5" fill="' + PR.muted + '">Revenue</text>';
  s += '<rect x="' + (W - m.r - 46) + '" y="6" width="9" height="7" fill="' + bar + '"/><text x="' + (W - m.r - 34) + '" y="12.5" font-size="6.5" fill="' + PR.muted + '">Clicks</text>';
  for (const t of yc.ticks(6)) s += '<line x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + yc(t) + '" y2="' + yc(t) + '" stroke="' + PR.line + '" stroke-width="0.5"/><text x="' + (m.l - 4) + '" y="' + (yc(t) + 2) + '" font-size="5.5" text-anchor="end" fill="' + PR.muted + '">' + (t >= 1000 ? (t / 1000).toFixed(1) + 'K' : t) + '</text>';
  for (const t of yr.ticks(6)) s += '<text x="' + (W - m.r + 4) + '" y="' + (yr(t) + 2) + '" font-size="5.5" fill="' + PR.muted + '">$' + (t >= 10000 ? Math.round(t / 1000) + 'K' : t >= 1000 ? (t / 1000).toFixed(1) + 'K' : t) + '</text>';
  rows.forEach((r, i) => {
    if (r.c == null) return;
    s += '<rect x="' + x(r.w) + '" y="' + yc(r.c) + '" width="' + x.bandwidth() + '" height="' + (yc(0) - yc(r.c)) + '" fill="' + bar + '"/>';
    if (i % 4 === 0 || i === rows.length - 1) s += '<text x="' + (x(r.w) + x.bandwidth() / 2) + '" y="' + (yc(r.c) - 3) + '" font-size="5.5" font-weight="700" text-anchor="middle" fill="' + PR.ink + '">' + f1(r.c) + '</text>';
  });
  const pts = rows.filter((r) => r.r != null).map((r) => [x(r.w) + x.bandwidth() / 2, yr(r.r)]);
  if (pts.length) { s += '<path d="' + d3.line().curve(d3.curveMonotoneX)(pts) + '" fill="none" stroke="' + PR.green + '" stroke-width="1.3"/>'; pts.forEach((p) => { s += '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="1.6" fill="' + PR.green + '"/>'; }); }
  const step = Math.max(1, Math.ceil(rows.length / 4));
  rows.forEach((r, i) => { if (i % step === 0 || i === rows.length - 1) s += '<text x="' + (x(r.w) + x.bandwidth() / 2) + '" y="' + (H - m.b + 10) + '" font-size="5.5" text-anchor="middle" fill="' + PR.muted + '">' + prEsc(SEO.fmt(r.w, 'dshort')) + '</text>'; });
  return s + '</svg>';
}
function wkPrintHTML() {
  const k = dash.data('weekly_kpis'), bm = dash.data('weekly_brand_market'), fo = dash.data('weekly_focus'), ai = dash.data('weekly_ai'), sg = dash.data('weekly_segments');
  if (k.status !== 'ok' || !k.data.length) return null;
  const kpis = k.data.filter(wkSeg); const r0 = k.data[0]; const label = wkLabel(r0);
  const brands = [...new Set(kpis.map((r) => r.brand))];
  const mkt = S.wkMarket === 'all' ? '' : (S.wkMarket === 'main' ? 'Main market' : 'Secondary market');
  const title = 'Overview SEO Weekly Snapshot';
  // Focus line: the brand · market with the biggest change in clicks this week.
  const moved = kpis.filter((r) => r.clicks != null && r.clicks_wow_pct != null).map((r) => ({ r, abs: Math.abs(r.clicks - r.clicks / (1 + r.clicks_wow_pct / 100)) })).sort((a, b) => b.abs - a.abs)[0];
  const pctR = moved ? Math.round(moved.r.clicks_wow_pct) : 0;
  const focus = !moved ? '' : pctR === 0 ? 'Traffic was flat week over week in every brand and market.' : prBM(moved.r.brand, moved.r.market) + ' traffic ' + (pctR > 0 ? 'up ' : 'down ') + Math.abs(pctR) + '% WoW — the largest move this week.';
  let b = '';
  b += '<div class="kicker">G2G SEO &amp; AI SEARCH INTELLIGENCE · WEEKLY SNAPSHOT</div><h1>' + title + '</h1>';
  b += '<div class="sub">' + prEsc(label) + ' · ' + prEsc(brands.join(' × ')) + (mkt ? ' · ' + mkt : '') + '</div>';
  if (focus) b += '<div class="callout"><span class="tag">FOCUS</span><span>' + prEsc(focus) + '</span></div>';
  if (mkt && sg.status === 'ok') { const parts = [...d3.group(sg.data.filter((x) => x.segment === S.wkMarket), (x) => x.brand)].map(([br, l]) => br + ' – ' + l.map((x) => x.category).join(', ')); b += '<p class="desc">' + prEsc(mkt) + ': ' + prEsc(parts.join('; ')) + '. Traffic and revenue count only the Final Tier List product pages of these categories.</p>'; }
  b += '<hr><h2>Key Performance Indicators</h2><p class="desc">Traffic and revenue per brand × market for the current Thu–Wed window with week-over-week deltas.</p>';
  b += '<table class="kpi"><thead><tr><th>Brand · Market</th><th class="n">Traffic</th><th class="n">WoW</th><th class="n">Revenue</th><th class="n">WoW</th></tr></thead><tbody>';
  for (const r of kpis) b += '<tr><td><b>' + prEsc(prBM(r.brand, r.market)) + '</b></td><td class="n"><b>' + prTraffic(r.clicks) + '</b></td><td class="n"><b>' + prPct(r.clicks_wow_pct) + '</b></td><td class="n"><b>' + prUsd(r.revenue) + '</b></td><td class="n"><b>' + prPct(r.revenue_wow_pct) + '</b></td></tr>';
  b += '</tbody></table>';
  b += '<h2>Historical Trend — Last 13 Weeks</h2><p class="desc">Weekly organic clicks (bars) with organic revenue overlay (green line). Thu-to-Wed windows; value labels printed above every fourth bar.</p><div class="charts">';
  for (const r of kpis) {
    const rows = (bm.status === 'ok' ? bm.data : []).filter((x) => x.brand === r.brand && x.market === r.market && (x.segment || 'all') === r.segment).sort((a, c) => (a.week_start < c.week_start ? -1 : 1)).slice(-13)
      .map((x) => ({ w: x.week_start, c: x.organic_clicks === '' || x.organic_clicks == null ? null : +x.organic_clicks, r: x.organic_revenue === '' || x.organic_revenue == null ? null : +x.organic_revenue }));
    b += '<div class="chart"><div class="ct">' + prEsc(prBM(r.brand, r.market)).toUpperCase() + '</div>' + prChart(rows, prBM(r.brand, r.market), /offgamers/i.test(r.brand) ? PR.blue : PR.red) + '</div>';
  }
  b += '</div>';
  const rankCol = (v) => (v == null ? PR.muted : v < 4 ? PR.up : v < 11 ? PR.warn : PR.down);
  for (const brand of ['G2G', 'OffGamers']) {
    const rows = fo.status === 'ok' ? fo.data.filter((r) => r.brand === brand && (S.wkMarket === 'all' || r.segment === S.wkMarket)) : [];
    if (!rows.length) continue;
    b += '<section class="pb"><h2>' + brand + ' — Top Focus Products per Service</h2><p class="desc">' + rows.length + (brand === 'G2G'
      ? ' products from the Final Tier List, grouped by service. Most competitive keyword = the product’s Main Keyword with the best US rank this week (DataForSEO; GSC average position where DataForSEO has no check).'
      : ' products from the OG_Final Tier List tab, grouped by service. Most competitive keyword = the product page’s US query with the most impressions this week; US rank = its GSC average position.') + '</p>';
    for (const [svc, list] of d3.group(rows, (r) => r.service || 'Other')) {
      const sorted = list.slice().sort((a, c) => (a.us_rank ?? 999) - (c.us_rank ?? 999)); const shown = sorted.slice(0, 5);
      b += '<div class="svc"><span>' + prEsc(svc).toUpperCase() + '</span><span class="cnt">' + shown.length + ' of ' + sorted.length + ' shown</span></div>';
      b += '<table class="fp"><colgroup><col style="width:42%"><col style="width:40%"><col style="width:10%"><col style="width:8%"></colgroup><thead><tr><th>Product</th><th>Most competitive keyword</th><th class="n">US rank</th><th class="n">WoW</th></tr></thead><tbody>';
      for (const r of shown) {
        const mv = r.movement == null ? '<span style="color:' + PR.muted + '">—</span>' : r.movement === 0 ? '<span style="color:' + PR.muted + '">flat</span>' : '<span style="color:' + (r.movement > 0 ? PR.up : PR.down) + '">' + (r.movement > 0 ? '▲' : '▼') + Math.abs(r.movement).toFixed(1) + '</span>';
        const rk = r.us_rank == null ? '<span style="color:' + PR.muted + '">—</span>' : '<b style="color:' + rankCol(r.us_rank) + '">#' + SEO.fmt(r.us_rank, 'pos') + '</b>' + (r.rank_source === 'GSC' ? ' <span class="src">(GSC)</span>' : '');
        b += '<tr><td><b>' + prEsc(r.product) + '</b><div class="path">' + prEsc(r.landing_url || '—') + '</div></td><td><b>' + prEsc(r.focus_keyword || '—') + '</b><div class="path">' + prEsc(r.ranked_url || '—') + '</div></td><td class="n">' + rk + '</td><td class="n">' + mv + '</td></tr>';
      }
      b += '</tbody></table>';
    }
    b += '</section>';
  }
  if (ai.status === 'ok' && ai.data.length) {
    b += '<section class="keep"><h2>AI Source — ChatGPT · Perplexity · Gemini · Claude · Copilot</h2><p class="desc">GA4 users and revenue from sessions whose source is an AI assistant, latest Thu–Wed week against the week before.</p><div class="ai">';
    for (const brand of [...new Set(ai.data.map((r) => r.brand))]) {
      const rows = ai.data.filter((r) => r.brand === brand && (r.users || r.revenue || r.prev_users));
      const u = d3.sum(rows, (r) => r.users), pu = d3.sum(rows, (r) => r.prev_users), rv = d3.sum(rows, (r) => r.revenue), prv = d3.sum(rows, (r) => r.prev_revenue);
      b += '<div><div class="svc"><span>' + prEsc(brand).toUpperCase() + '</span></div><table class="ait"><thead><tr><th>Source</th><th class="n">Users</th><th class="n">WoW</th><th class="n">Revenue</th><th class="n">WoW</th></tr></thead><tbody>';
      for (const r of rows) b += '<tr><td>' + prEsc(r.source) + '</td><td class="n">' + prTraffic(r.users) + '</td><td class="n">' + prPct(r.users_wow_pct) + '</td><td class="n">' + prUsd(r.revenue) + '</td><td class="n">' + prPct(r.revenue_wow_pct) + '</td></tr>';
      b += '<tr class="tot"><td>Total</td><td class="n">' + prTraffic(u) + '</td><td class="n">' + prPct(SEO.pct(u, pu)) + '</td><td class="n">' + prUsd(rv) + '</td><td class="n">' + prPct(SEO.pct(rv, prv)) + '</td></tr></tbody></table></div>';
    }
    b += '</div></section>';
  }
  b += '<div class="method"><b>METHODOLOGY</b><br>Traffic = Google Search Console organic clicks from that country (USA / IDN). Revenue = GA4 totalRevenue of Organic Search sessions from that country. Main / Secondary market views count only the Final Tier List product pages of the market’s categories. US rank = DataForSEO rank (Google US) for G2G Main Keywords, else GSC average position. AI Source traffic = GA4 sessions whose source is an AI assistant domain. Weekly windows run Thursday → Wednesday.</div>';
  const hdr = 'G2G SEO & AI Search Intelligence · ' + title;
  const cssStr = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  const css = '@font-face{font-family:"Open Sans";font-weight:400;src:url(/fonts/open-sans-latin-400-normal.woff2) format("woff2")}@font-face{font-family:"Open Sans";font-weight:600;src:url(/fonts/open-sans-latin-600-normal.woff2) format("woff2")}@font-face{font-family:"Open Sans";font-weight:700;src:url(/fonts/open-sans-latin-700-normal.woff2) format("woff2")}'
    + '@page{size:A4;margin:20mm 15mm 16mm;'
    + '@top-left{content:' + cssStr(hdr) + ';width:100%;white-space:nowrap;font:700 8pt Arial,Helvetica,sans-serif;color:#111827;vertical-align:bottom;padding-bottom:5px;border-bottom:1.5pt solid ' + PR.red + '}'
    + '@bottom-left{content:' + cssStr(label) + ';font:7.5pt Arial,Helvetica,sans-serif;color:#6B7280}'
    + '@bottom-right{content:"Page " counter(page) " of " counter(pages);font:7.5pt Arial,Helvetica,sans-serif;color:#6B7280}}'
    + '*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}html,body{margin:0;background:#fff;color:' + PR.ink + ';font:400 9pt/1.45 "Open Sans",Arial,sans-serif}'
    + '.kicker{color:' + PR.red + ';font:700 7.5pt Arial,sans-serif;letter-spacing:.22em;margin:4px 0 6px}h1{font-size:21pt;font-weight:700;margin:0 0 2px;letter-spacing:-.01em}.sub{color:#4B5563;font-size:9.5pt;margin-bottom:12px}'
    + '.callout{display:flex;gap:12px;align-items:center;background:#FEFCE8;border-left:3px solid #F59E0B;padding:9px 14px;margin:6px 0 14px;font-size:9.5pt}.callout .tag{color:#B45309;font:700 7.5pt Arial,sans-serif;letter-spacing:.2em;padding-right:12px;border-right:1px solid #D1D5DB}'
    + 'hr{border:0;border-top:1px solid ' + PR.line + ';margin:12px 0}h2{font-size:13pt;font-weight:700;margin:16px 0 4px}.desc{color:' + PR.muted + ';font-size:8.5pt;margin:0 0 10px}'
    + 'table{width:100%;border-collapse:collapse}th{background:' + PR.head + ';color:#4B5563;font:700 7pt Arial,sans-serif;letter-spacing:.12em;text-transform:uppercase;text-align:left;padding:7px 8px;border-bottom:1px solid ' + PR.line + '}td{padding:7px 8px;border-bottom:1px solid ' + PR.line + ';vertical-align:top}.n{text-align:right;white-space:nowrap}tr{break-inside:avoid}'
    + 'table.kpi td{font-size:10pt;padding:10px 10px}table.kpi tbody tr:nth-child(even){background:#FAFAFB}'
    + '.charts{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}.chart{border:1px solid #D1D5DB;border-radius:3px;padding:10px 10px 6px;break-inside:avoid}.ct{font:700 8pt Arial,sans-serif;letter-spacing:.16em;color:#374151;margin-bottom:2px}'
    + '.pb{break-before:page}.svc{display:flex;justify-content:space-between;align-items:baseline;font:700 7.5pt Arial,sans-serif;letter-spacing:.14em;color:#4B5563;margin:14px 0 5px;break-after:avoid}.svc .cnt{font:400 7pt Arial,sans-serif;letter-spacing:0;color:' + PR.muted + '}'
    + 'table.fp{table-layout:fixed;font-size:8pt}table.fp td{padding:5px 8px;overflow-wrap:anywhere}.path{color:' + PR.muted + ';font-size:6.8pt;margin-top:1px}.src{color:' + PR.warn + ';font-size:6.5pt}'
    + '.keep{break-inside:avoid;margin-top:18px}.ai{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px}table.ait{font-size:8pt}table.ait td{padding:5px 8px}tr.tot td{font-weight:700;border-top:1.5px solid #9CA3AF}'
    + '.method{margin-top:22px;padding-top:8px;border-top:1px solid ' + PR.line + ';color:' + PR.muted + ';font-size:7.2pt;line-height:1.5;break-inside:avoid}.method b{letter-spacing:.14em;color:#4B5563}';
  return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>' + prEsc('G2G Weekly SEO Snapshot - ' + label) + '</title><style>' + css + '</style></head><body>' + b + '</body></html>';
}
// Print an HTML document (or a same-origin URL) from a hidden frame: the browser's print dialog → "Save as PDF".
function wkPrintDoc(src, btn, label) {
  document.querySelectorAll('iframe.wk-print-frame').forEach((f) => f.remove());
  const f = document.createElement('iframe'); f.className = 'wk-print-frame'; f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1;
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:900px;height:1200px;border:0;opacity:0;pointer-events:none';
  const done = () => { if (btn) { btn.disabled = false; btn.textContent = label || 'Download PDF'; } };
  if (btn) { btn.disabled = true; btn.textContent = 'Preparing…'; }
  const go = () => { setTimeout(() => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { /* blocked */ } done(); }, 700); };
  document.body.append(f);
  if (src.html) { const doc = f.contentDocument; doc.open(); doc.write(src.html); doc.close(); (doc.fonts && doc.fonts.ready ? doc.fonts.ready : Promise.resolve()).then(go); }
  else { f.onload = go; f.src = src.url; }
}

// A frozen, self-contained copy of the snapshot: the page's styles, the cards as they are drawn (charts are SVG), no scripts.
function wkReportHTML(title) {
  const sec = document.getElementById('weekly').cloneNode(true);
  sec.hidden = false; sec.removeAttribute('role');
  sec.querySelectorAll('.wk-controls, .wk-none, .g-tip, [hidden]').forEach((x) => x.remove());
  sec.querySelectorAll('rect').forEach((r) => { if (r.style.fill === 'transparent') r.remove(); });
  // Charts scale with the reader's screen instead of keeping the publisher's pixel width.
  sec.querySelectorAll('svg[width][height]').forEach((s) => { s.setAttribute('viewBox', '0 0 ' + s.getAttribute('width') + ' ' + s.getAttribute('height')); s.setAttribute('width', '100%'); s.removeAttribute('height'); s.style.height = 'auto'; });
  const h2 = sec.querySelector('.g-h2'); if (h2) h2.textContent = 'G2G Weekly SEO Snapshot';
  const k = dash.data('weekly_kpis'); const head = sec.querySelector('[data-draw="wk-head"]');
  if (head && k.status === 'ok' && k.data.length) head.textContent = wkLabel(k.data[0]) + ' (Thursday–Wednesday) vs the week before';
  sec.querySelectorAll('[data-draw],[data-source],[data-brand],[data-embeddable]').forEach((x) => { ['data-draw', 'data-source', 'data-brand', 'data-embeddable', 'data-where', 'data-field'].forEach((a) => x.removeAttribute(a)); });
  const css = [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n').replace(/url\((['"]?)fonts\//g, 'url($1/fonts/');
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const stamp = '<p class="g-purpose" style="margin-top:24px">Published ' + esc(new Date().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })) + ' from the G2G SEO dashboard. Numbers are frozen at publish time.</p>';
  return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>' + esc(title) + '</title><style>' + css + '</style></head>'
    + '<body class="' + esc(document.body.className) + '"><div id="dash-root" class="' + esc((document.getElementById('dash-root') || {}).className || '') + '"><div class="g-wrap g-report">' + sec.outerHTML + stamp + '</div></div></body></html>';
}
(function () {
  if (!window.__standalone) return;
  document.querySelectorAll('#wk-pdf, #wk-create, #wk-refresh').forEach((b) => { b.hidden = false; });
  wkLoadReports();
  document.querySelectorAll('#wk-pdf').forEach((b) => b.addEventListener('click', () => {
    const html = wkPrintHTML(); if (!html) return wkMsg('There is no week to export yet.');
    wkPrintDoc({ html }, b);
  }));
  document.querySelectorAll('#wk-create').forEach((b) => b.addEventListener('click', async () => {
    const k = dash.data('weekly_kpis'); if (k.status !== 'ok' || !k.data.length) return wkMsg('There is no week to publish yet.');
    const r0 = k.data[0]; const label = wkLabel(r0);
    const month = new Date(r0.week_start + 'T00:00:00Z').toLocaleString('en', { month: 'long', timeZone: 'UTC' }).toLowerCase();
    const slug = isoWeek(r0.week_start) + '-' + month + '-' + r0.week_start.slice(0, 4);
    // Publish what everyone should see: all markets and the top 5 per service.
    const keep = { m: S.wkMarket, open: new Set(S.wkOpen) }; S.wkMarket = 'all'; S.wkOpen.clear();
    WK_REDRAW.forEach((n) => dash.draw(n));
    await new Promise((r) => setTimeout(r, 300));
    const html = wkReportHTML('G2G Weekly SEO Snapshot · ' + label);
    const printHtml = wkPrintHTML() || '';
    S.wkMarket = keep.m; S.wkOpen = keep.open; WK_REDRAW.forEach((n) => dash.draw(n));
    b.disabled = true; b.textContent = 'Publishing…';
    try {
      const res = await fetch('api/reports', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug, title: label, week: r0.week_start, html, print_html: printHtml }) });
      if (!res.ok) throw new Error(res.status === 403 ? 'read only' : 'HTTP ' + res.status);
      const j = await res.json(); const a = el('a', null, location.origin + '/reports/' + slug); a.href = j.url; a.target = '_blank'; a.rel = 'noopener';
      const p = el('span'); p.append(document.createTextNode('Report page published (anyone with the link can open it): '), a); wkMsg(p, true); wkLoadReports();
    } catch (e) { wkMsg(e.message === 'read only' ? 'This dashboard is read-only, so reports can’t be published.' : 'The report page wasn’t published (' + e.message + ').'); }
    b.disabled = false; b.textContent = 'Create Report Page';
  }));
  // Refresh runs in the background on the server; the page checks on it every 5 seconds and reloads when it is done.
  const wkPoll = async (b, started) => {
    b.disabled = true; b.textContent = 'Refreshing…';
    const t0 = Date.now(); const say = () => { const m = Math.floor((Date.now() - t0) / 60000); wkMsg('Downloading this week’s GSC and GA4 numbers again' + (m ? ' (' + m + ' min so far)' : '') + '. This can take a few minutes; you can keep using the dashboard.', true); };
    say();
    try {
      for (;;) {
        await new Promise((r) => setTimeout(r, 5000));
        if (Date.now() - t0 > 25 * 60 * 1000) throw new Error('still running after 25 minutes. Check back later.');
        let st; try { const r = await fetch('api/refresh', { cache: 'no-store' }); if (!r.ok) continue; st = await r.json(); } catch (e) { continue; }
        if (st.running) { say(); continue; }
        const last = st.last;
        if (!last || (started && last.started_at !== started)) continue;
        if (!last.ok) throw new Error((last.snapshot && last.snapshot.error) || last.log || 'the sync stopped with an error');
        location.hash = 'weekly'; location.reload(); return;
      }
    } catch (e) { wkMsg('Refresh failed: ' + e.message); b.disabled = false; b.textContent = 'Refresh data'; }
  };
  document.querySelectorAll('#wk-refresh').forEach((b) => {
    b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        const res = await fetch('api/refresh', { method: 'POST' }); const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(j.error || 'HTTP ' + res.status);
        wkPoll(b, j.started_at);
      } catch (e) { wkMsg('Refresh failed: ' + e.message); b.disabled = false; b.textContent = 'Refresh data'; }
    });
    // A refresh started before this page was (re)loaded keeps showing its progress.
    fetch('api/refresh', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((st) => { if (st && st.running) wkPoll(b, st.started_at); }).catch(() => {});
  });
})();
