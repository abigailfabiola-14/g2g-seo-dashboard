'use strict';
// Peec AI → the AI Visibility tab. Reads the Customer API v1 with PEEC_API_KEY, or, on plans without API keys,
// Peec's MCP server (https://api.peec.ai/mcp) with an MCP key in PEEC_MCP_KEY. Both give the same files.
// Downloads daily figures so the dashboard can total them for any selected period:
//   peec_brands.csv, peec_channels.csv, peec_prompts.csv        (lists)
//   peec_brand_daily.csv          brand × AI platform × day      (visibility, mentions, position, sentiment)
//   peec_prompt_brand_daily.csv   prompt × brand × day           (own brand always; competitors when mentioned)
//   peec_own_citations_daily.csv  prompt × platform × own URL × day (citations / retrievals of g2g.com pages)
//   peec_prompt_channel_own_daily.csv    prompt × AI platform × day, your brand only (visibility, mentions)
//   peec_topic_channel_brand_daily.csv   topic × AI platform × brand × day (Performance matrix: topics × AI models)
//   peec_competitor_citations_daily.csv  prompt × AI platform × competitor × day (citations of competitor domains)
const L = require('./lib');

const BASE = 'https://api.peec.ai/customer/v1';
const MCP_URL = 'https://api.peec.ai/mcp';
const configured = () => !!(L.env('PEEC_API_KEY', '') || L.env('PEEC_MCP_KEY', ''));

function settings(full) {
  const end = L.today();
  const history = Math.max(14, L.int('PEEC_HISTORY_DAYS', 120));
  const key = L.env('PEEC_API_KEY', ''), mcpKey = L.env('PEEC_MCP_KEY', '');
  return { key, mcp: key ? null : { key: mcpKey, session: null, id: 0 }, project: L.env('PEEC_PROJECT_ID', ''), end, start: L.addDays(end, -(history - 1)), full,
    refresh: L.int('SYNC_REFRESH_DAYS', 7), brandTag: L.env('PEEC_BRAND_PROMPT_TAG', '').toLowerCase(), extraDomains: L.env('PEEC_OWN_DOMAINS', '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean) };
}

async function call(S, method, path, body, query = {}) {
  const q = new URLSearchParams(query); if (S.project) q.set('project_id', S.project);
  const url = BASE + path + (q.toString() ? '?' + q : '');
  for (let attempt = 1; ; attempt++) {
    let res;
    try { res = await fetch(url, { method, headers: { 'x-api-key': S.key, 'Content-Type': 'application/json', Accept: 'application/json' }, body: body ? JSON.stringify(S.project ? { project_id: S.project, ...body } : body) : undefined }); }
    catch (e) { if (attempt < 4) { await new Promise((r) => setTimeout(r, 2000 * attempt)); continue; } throw new Error('Peec AI could not be reached: ' + e.message); }
    if (res.ok) return res.json();
    const text = await res.text();
    if ((res.status === 429 || res.status >= 500) && attempt < 6) {
      const wait = Math.min(60, +(res.headers && res.headers.get && res.headers.get('retry-after')) || 3 * attempt * attempt);
      L.log('Peec AI busy (' + res.status + '), retrying in', wait, 's'); await new Promise((r) => setTimeout(r, wait * 1000)); continue;
    }
    let msg = text; try { const j = JSON.parse(text); msg = j.message || j.error || (j.errors && JSON.stringify(j.errors)) || text; } catch (e) { /* keep text */ }
    if (res.status === 401) throw new Error('Peec AI rejected the API key (401). Check PEEC_API_KEY; API keys are made under Company → API Keys in app.peec.ai, and the plan must include API access.');
    if (res.status === 403) throw new Error('Peec AI refused access (403): ' + String(msg).slice(0, 200) + '. The key may be scoped to another project, or the plan may not include API access.');
    throw new Error('Peec AI ' + method + ' ' + path + ' → ' + res.status + ' ' + String(msg).slice(0, 300));
  }
}
// ---- MCP transport (Streamable HTTP, JSON-RPC). Tool results are turned into the Customer API's row shapes.
async function mcpPost(S, msg) {
  const M = S.mcp; const headers = { Authorization: 'Bearer ' + M.key, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  if (M.session) headers['Mcp-Session-Id'] = M.session;
  if (M.protocol) headers['MCP-Protocol-Version'] = M.protocol;
  for (let attempt = 1; ; attempt++) {
    let res;
    try { res = await fetch(MCP_URL, { method: 'POST', headers, body: JSON.stringify(msg) }); }
    catch (e) { if (attempt < 4) { await new Promise((r) => setTimeout(r, 2000 * attempt)); continue; } throw new Error('Peec AI MCP could not be reached: ' + e.message); }
    const sid = res.headers && res.headers.get && res.headers.get('mcp-session-id'); if (sid) M.session = sid;
    if (res.status === 202 || msg.id == null) return null;
    const text = await res.text();
    if ((res.status === 429 || res.status >= 500) && attempt < 6) { const wait = 3 * attempt * attempt; L.log('Peec AI MCP busy (' + res.status + '), retrying in', wait, 's'); await new Promise((r) => setTimeout(r, wait * 1000)); continue; }
    if (res.status === 401 || res.status === 403) throw new Error('Peec AI refused the MCP key (' + res.status + '). Check PEEC_MCP_KEY: create one in app.peec.ai under Account → MCP, and paste it without "Bearer".');
    if (!res.ok) throw new Error('Peec AI MCP ' + res.status + ': ' + text.slice(0, 300));
    // The answer is plain JSON or a short event stream whose data lines carry the JSON-RPC message.
    let reply = null;
    const ct = (res.headers && res.headers.get && res.headers.get('content-type')) || '';
    if (/event-stream/.test(ct) || /^\s*(event|data|id):/m.test(text) && !/^\s*\{/.test(text)) {
      for (const block of text.split(/\r?\n\r?\n/)) {
        const data = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n');
        if (!data) continue; try { const j = JSON.parse(data); if (j.id === msg.id) reply = j; } catch (e) { /* skip */ }
      }
    } else { try { reply = JSON.parse(text); } catch (e) { throw new Error('Peec AI MCP sent an unreadable answer: ' + text.slice(0, 200)); } }
    if (!reply) throw new Error('Peec AI MCP sent no answer to ' + msg.method);
    if (reply.error) throw new Error('Peec AI MCP ' + msg.method + ': ' + (reply.error.message || JSON.stringify(reply.error)));
    return reply.result;
  }
}
async function mcpTool(S, name, args) {
  const M = S.mcp;
  if (!M.ready) {
    const r = await mcpPost(S, { jsonrpc: '2.0', id: ++M.id, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'g2g-seo-dashboard', version: '1.0' } } });
    M.protocol = (r && r.protocolVersion) || '2025-06-18';
    await mcpPost(S, { jsonrpc: '2.0', method: 'notifications/initialized' });
    M.ready = true;
  }
  const res = await mcpPost(S, { jsonrpc: '2.0', id: ++M.id, method: 'tools/call', params: { name, arguments: args } });
  const text = ((res && res.content) || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  if (res && res.isError) throw new Error('Peec AI MCP ' + name + ': ' + text.slice(0, 300));
  let j = res && res.structuredContent;
  if (!j) { try { j = JSON.parse(text); } catch (e) { throw new Error('Peec AI MCP ' + name + ' did not return JSON: ' + text.slice(0, 200)); } }
  // Compact columnar answer {columns, rows} → objects; also accept {data:[…]} or a plain array.
  let rows = Array.isArray(j) ? j : Array.isArray(j.rows) && Array.isArray(j.columns) ? j.rows.map((r) => Object.fromEntries(j.columns.map((c, i) => [typeof c === 'string' ? c : c.name, r[i]]))) : Array.isArray(j.data) ? j.data : Array.isArray(j.rows) ? j.rows : [];
  return { rows, total: j.totalCount ?? j.total_count ?? null };
}
const id = (v) => (v == null ? null : typeof v === 'object' ? v.id : v);
const MCP_MAP = {
  '/projects': ['list_projects', (r) => r],
  '/brands': ['list_brands', (r) => ({ id: r.id, name: r.name, domains: r.domains || [], is_own: r.is_own === true || r.is_own === 'true' })],
  '/model-channels': ['list_model_channels', (r) => ({ id: r.id, description: r.description, current_model: { id: r.current_model_id ?? id(r.current_model) ?? '' }, is_active: r.is_active !== false })],
  '/topics': ['list_topics', (r) => r],
  '/tags': ['list_tags', (r) => r],
  '/prompts': ['list_prompts', (r) => ({ id: r.id, messages: r.messages || [{ content: r.text ?? r.prompt ?? '' }], tags: (r.tag_ids || r.tags || []).map((t) => ({ id: id(t) })), topic: (r.topic_id ?? id(r.topic)) ? { id: r.topic_id ?? id(r.topic) } : null, volume: r.volume, user_location: r.user_location || { country: r.country_code || r.country || '' } })],
  '/reports/brands': ['get_brand_report', (r) => {
    const has = (k) => r[k] != null && r[k] !== '';
    return { brand: { id: r.brand_id ?? id(r.brand), name: r.brand_name ?? (r.brand && r.brand.name) }, date: r.date, prompt: { id: r.prompt_id ?? id(r.prompt) }, model_channel: { id: r.model_channel_id ?? id(r.model_channel) },
      topic: { id: r.topic_id ?? id(r.topic), name: r.topic_name ?? (r.topic && r.topic.name) },
      mention_count: r.mention_count,
      // Raw counts when the tool gives them; otherwise each row's ratio counts once (an unweighted average across days).
      visibility_count: has('visibility_count') ? r.visibility_count : has('visibility') ? +r.visibility : 0, visibility_total: has('visibility_total') ? r.visibility_total : has('visibility') ? 1 : 0,
      position_sum: has('position_sum') ? r.position_sum : has('position') ? +r.position : 0, position_count: has('position_count') ? r.position_count : has('position') ? 1 : 0,
      sentiment: has('sentiment') ? +r.sentiment : null, sentiment_count: has('sentiment_count') ? r.sentiment_count : has('sentiment') ? 1 : 0 };
  }],
  '/reports/urls': ['get_url_report', (r) => ({ url: r.url, date: r.date, prompt: { id: r.prompt_id ?? id(r.prompt) }, model_channel: { id: r.model_channel_id ?? id(r.model_channel) }, citation_count: r.citation_count, retrieval_count: r.retrieval_count })],
  '/reports/domains': ['get_domain_report', (r) => ({ domain: r.domain, date: r.date, prompt: { id: r.prompt_id ?? id(r.prompt) }, model_channel: { id: r.model_channel_id ?? id(r.model_channel) }, citation_count: r.citation_count, retrieval_count: r.retrieval_count })],
};
async function mcpAll(S, path, body) {
  const [tool, map] = MCP_MAP[path]; const isList = !path.startsWith('/reports/');
  // MCP tools allow at most 1000 rows a call; list_projects and list_model_channels take no paging at all.
  const unpaged = path === '/projects' || path === '/model-channels';
  const size = Math.min(1000, isList ? L.int('PEEC_MCP_LIST_PAGE', 100) : L.int('PEEC_MCP_PAGE_SIZE', 1000));
  const base = path === '/projects' ? {} : { project_id: S.project };
  const out = [];
  for (let offset = 0; ; offset += size) {
    const args = unpaged ? base : { ...base, ...(body || {}), limit: size, offset };
    const { rows, total } = await mcpTool(S, tool, args);
    out.push(...rows.map(map));
    if (unpaged || rows.length < size || (total != null && offset + rows.length >= total)) return out;
    if (offset > 0 && offset % 20000 === 0) L.log('Peec AI', tool + ':', offset + rows.length, 'rows so far…');
  }
}

// Every page of a list or report.
async function all(S, method, path, body, pageSize = L.int('PEEC_PAGE_SIZE', 10000)) {
  if (S.mcp) return mcpAll(S, path, body);
  const out = [];
  for (let offset = 0; ; offset += pageSize) {
    const j = method === 'GET' ? await call(S, 'GET', path, null, { limit: pageSize, offset }) : await call(S, 'POST', path, { ...body, limit: pageSize, offset });
    const rows = j.data || [];
    out.push(...rows);
    if (rows.length < pageSize) return out;
  }
}

// A report with a domain filter; if the filter is refused, the whole report is read and filtered here instead.
async function filtered(S, path, body, filters) {
  try { return await all(S, 'POST', path, { ...body, filters }); }
  catch (e) { if (!/filter|invalid|validation|400/i.test(e.message)) throw e; L.log('Peec AI: domain filter refused for', path, '(' + e.message.slice(0, 120) + '); reading the full report'); return all(S, 'POST', path, body); }
}
async function chooseProject(S) {
  if (S.project) return;
  let list;
  if (S.mcp) list = await mcpAll(S, '/projects'); // MCP tools always need project_id
  else try { list = (await call(S, 'GET', '/projects')).data || []; } catch (e) { return; } // a project key can't list projects, and doesn't need project_id
  const active = list.filter((p) => !p.status || /active/i.test(p.status));
  const pick = active.length === 1 ? active[0] : list.length === 1 ? list[0] : null;
  if (pick) { S.project = pick.id; L.log('Peec AI project:', pick.name || pick.id, '(' + pick.id + ')'); return; }
  if (!list.length) throw new Error('This Peec AI key can see no projects');
  throw new Error('This Peec AI key can see ' + list.length + ' projects. Set PEEC_PROJECT_ID to one of: ' + list.map((p) => (p.name || '?') + ' = ' + p.id).join('; '));
}

// Keep rows before the re-download window, replace the rest.
function mergeLong(name, columns, fresh, from, start) {
  const old = L.readSynced(name); const kept = old ? L.parseCSV(old).filter((r) => r.date >= start && r.date < from) : [];
  const rows = kept.concat(fresh).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  L.writeData(name, L.toCSV(columns, rows));
  return rows.length;
}
const num = (v) => (v == null || v === '' || !isFinite(v) ? '' : Math.round(v * 1000) / 1000);
const host = (u) => { try { return new URL(/^https?:/.test(u) ? u : 'https://' + u).hostname.toLowerCase().replace(/^www\./, ''); } catch (e) { return String(u || '').toLowerCase().replace(/^www\./, ''); } };

async function run({ full } = {}) {
  const S = settings(full);
  L.log('Peec AI via', S.mcp ? 'MCP server (PEEC_MCP_KEY)' : 'Customer API (PEEC_API_KEY)');
  await chooseProject(S);

  // Lists
  const brands = await all(S, 'GET', '/brands');
  if (!brands.length) throw new Error('The Peec AI project has no brands');
  const own = brands.filter((b) => b.is_own);
  if (!own.length) L.log('Peec AI: no brand is marked as your own; G2G figures will be empty');
  const ownIds = new Set(own.map((b) => b.id));
  const ownDomains = [...new Set(own.flatMap((b) => b.domains || []).map(host).concat(S.extraDomains.map(host)))].filter(Boolean);
  const compDomain = new Map(); for (const b of brands) if (!b.is_own) for (const d of b.domains || []) compDomain.set(host(d), b.id);
  L.writeData('peec_brands.csv', L.toCSV(['brand_id', 'brand', 'is_own', 'domains'], brands.map((b) => ({ brand_id: b.id, brand: b.name, is_own: b.is_own ? 'yes' : 'no', domains: (b.domains || []).join(' ') }))));

  const channels = await all(S, 'GET', '/model-channels');
  L.writeData('peec_channels.csv', L.toCSV(['channel_id', 'platform', 'model', 'is_active'], channels.map((c) => ({ channel_id: c.id, platform: String(c.description || c.id).replace(/ UI$/, ''), model: c.current_model ? c.current_model.id : '', is_active: c.is_active === false ? 'no' : 'yes' }))));

  let topics = [], tags = [];
  try { topics = await all(S, 'GET', '/topics'); } catch (e) { L.log('Peec AI topics not read:', e.message); }
  try { tags = await all(S, 'GET', '/tags'); } catch (e) { L.log('Peec AI tags not read:', e.message); }
  const topicName = new Map(topics.map((t) => [t.id, t.name || t.id])), tagName = new Map(tags.map((t) => [t.id, t.name || t.id]));
  const prompts = await all(S, 'GET', '/prompts');
  const ownWords = [...new Set(own.flatMap((b) => [b.name].concat(b.domains || []).map((x) => host(x).split('.')[0])).filter((w) => w && w.length >= 2).map((w) => w.toLowerCase()))];
  const isBrand = (p, text, tagNames) => (S.brandTag ? tagNames.some((t) => t.toLowerCase() === S.brandTag) : ownWords.some((w) => new RegExp('(^|[^a-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z0-9]|$)', 'i').test(text)));
  L.writeData('peec_prompts.csv', L.toCSV(['prompt_id', 'prompt', 'topic', 'tags', 'volume', 'country', 'is_brand_prompt'], prompts.map((p) => {
    const text = ((p.messages || [])[0] || {}).content || ''; const tn = (p.tags || []).map((t) => tagName.get(t.id) || t.id);
    return { prompt_id: p.id, prompt: text, topic: p.topic ? topicName.get(p.topic.id) || p.topic.id : '', tags: tn.join(' | '), volume: p.volume ?? '', country: p.user_location ? p.user_location.country : '', is_brand_prompt: isBrand(p, text, tn) ? 'yes' : 'no' };
  })));
  L.log('Peec AI:', brands.length, 'brands (' + own.map((b) => b.name).join(', ') + ' = yours),', channels.length, 'AI platforms,', prompts.length, 'prompts');

  // Reports, daily. Re-download the last SYNC_REFRESH_DAYS days (all of them with --full or on the first run).
  // From the earliest "last day" of the four daily files, so a file missed by a failed run is filled in again.
  let from = S.start;
  if (!full) {
    const NEED = { 'peec_brand_daily.csv': 'brand_id', 'peec_prompt_brand_daily.csv': 'brand_id', 'peec_own_citations_daily.csv': 'url', 'peec_competitor_citations_daily.csv': 'channel_id', 'peec_prompt_channel_own_daily.csv': 'channel_id' };
    const lasts = Object.entries(NEED).map(([f, col]) => {
      const t = L.readSynced(f); if (t == null) return ''; const lines = t.trimEnd().split('\n');
      if (!lines[0].split(',').includes(col)) return ''; // written by an older version: download it again
      return lines.length > 1 ? lines[lines.length - 1].slice(0, 10) : 'empty';
    });
    // A file that exists but has no rows (e.g. no competitor citations) doesn't force a full download.
    if (!lasts.includes('')) { const real = lasts.filter((x) => /^\d{4}-/.test(x)).sort(); if (real.length) { from = L.addDays(real[0], -(S.refresh - 1)); if (from < S.start) from = S.start; } }
  }
  const span = { start_date: from, end_date: S.end };
  L.log('Peec AI reports', from, '→', S.end);
  // Sentiment is stored as the 0–100 score × its sample count (Peec's own sentiment_sum uses another scale).
  const M = (r) => { const sc = +r.sentiment_count || 0, sv = r.sentiment == null || r.sentiment === '' ? null : +r.sentiment;
    return { vc: num(r.visibility_count), vt: num(r.visibility_total), mc: num(r.mention_count), ps: num(r.position_sum), pc: num(r.position_count), ss: sv == null || !sc ? '' : num(sv * sc), sc: sv == null ? '' : num(sc) }; };
  const MC = ['vc', 'vt', 'mc', 'ps', 'pc', 'ss', 'sc'];

  const b1 = await all(S, 'POST', '/reports/brands', { ...span, dimensions: ['date', 'model_channel_id'] });
  const n1 = mergeLong('peec_brand_daily.csv', ['date', 'channel_id', 'brand_id'].concat(MC),
    b1.filter((r) => r.brand && r.date).map((r) => ({ date: String(r.date).slice(0, 10), channel_id: (r.model_channel || r.model || {}).id || '', brand_id: r.brand.id, ...M(r) })), from, S.start);

  const b2 = await all(S, 'POST', '/reports/brands', { ...span, dimensions: ['date', 'prompt_id'] });
  const n2 = mergeLong('peec_prompt_brand_daily.csv', ['date', 'prompt_id', 'brand_id'].concat(MC),
    b2.filter((r) => r.brand && r.date && r.prompt && (ownIds.has(r.brand.id) || +r.mention_count > 0 || +r.visibility_count > 0))
      .map((r) => ({ date: String(r.date).slice(0, 10), prompt_id: r.prompt.id, brand_id: r.brand.id, ...M(r) })), from, S.start);

  // Your brand per prompt and AI platform (where G2G is most visible for each prompt).
  let n5 = 0;
  if (ownIds.size) {
    const b3 = await filtered(S, '/reports/brands', { ...span, dimensions: ['date', 'prompt_id', 'model_channel_id'] }, [{ field: 'brand_id', operator: 'in', values: [...ownIds] }]);
    n5 = mergeLong('peec_prompt_channel_own_daily.csv', ['date', 'prompt_id', 'channel_id', 'vc', 'vt', 'mc'],
      b3.filter((r) => r.brand && ownIds.has(r.brand.id) && r.date && r.prompt).map((r) => ({ date: String(r.date).slice(0, 10), prompt_id: r.prompt.id, channel_id: (r.model_channel || r.model || {}).id || '', vc: num(r.visibility_count), vt: num(r.visibility_total), mc: num(r.mention_count) })), from, S.start);
  }
  // Every brand per topic and AI platform (Performance matrix: topics × AI models). Its own start, so adding this
  // file doesn't force the other reports to download again.
  const TCB = 'peec_topic_channel_brand_daily.csv';
  let tFrom = from;
  if (!full) { const t = L.readSynced(TCB); const lines = t ? t.trimEnd().split('\n') : []; if (lines.length < 2) tFrom = S.start; else { const last = lines[lines.length - 1].slice(0, 10); if (/^\d{4}-/.test(last)) tFrom = [from, L.addDays(last, -(S.refresh - 1))].sort()[0]; if (tFrom < S.start) tFrom = S.start; } }
  const b4 = await all(S, 'POST', '/reports/brands', { start_date: tFrom, end_date: S.end, dimensions: ['date', 'topic_id', 'model_channel_id'] });
  const n6 = mergeLong(TCB, ['date', 'topic', 'channel_id', 'brand_id'].concat(MC),
    b4.filter((r) => r.brand && r.date && r.topic && (r.topic.id || r.topic.name) && (ownIds.has(r.brand.id) || +r.mention_count > 0 || +r.visibility_count > 0))
      .map((r) => ({ date: String(r.date).slice(0, 10), topic: topicName.get(r.topic.id) || r.topic.name || r.topic.id, channel_id: (r.model_channel || r.model || {}).id || '', brand_id: r.brand.id, ...M(r) })), tFrom, S.start);
  let n3 = 0, n4 = 0;
  if (ownDomains.length) {
    const doms = [...new Set(ownDomains.flatMap((d) => [d, 'www.' + d]))];
    const u = await filtered(S, '/reports/urls', { ...span, dimensions: ['date', 'prompt_id', 'model_channel_id'] }, [{ field: 'domain', operator: 'in', values: doms }]);
    n3 = mergeLong('peec_own_citations_daily.csv', ['date', 'prompt_id', 'channel_id', 'url', 'citations', 'retrievals'],
      u.filter((r) => r.url && r.date && ownDomains.includes(host(r.url))).map((r) => ({ date: String(r.date).slice(0, 10), prompt_id: (r.prompt || {}).id || '', channel_id: (r.model_channel || r.model || {}).id || '', url: r.url, citations: num(r.citation_count ?? r.usage_count ?? 0), retrievals: num(r.retrieval_count ?? r.retrievals ?? 0) })), from, S.start);
  } else L.log('Peec AI: your brand has no domain in Peec (add one, or set PEEC_OWN_DOMAINS=g2g.com); citations skipped');
  if (compDomain.size) {
    const doms = [...new Set([...compDomain.keys()].flatMap((d) => [d, 'www.' + d]))];
    const dr = await filtered(S, '/reports/domains', { ...span, dimensions: ['date', 'prompt_id', 'model_channel_id'] }, [{ field: 'domain', operator: 'in', values: doms }]);
    const agg = new Map();
    for (const r of dr) {
      const b = compDomain.get(host(r.domain)); if (!b || !r.date || !r.prompt || !(+r.citation_count > 0)) continue;
      const k = String(r.date).slice(0, 10) + '|' + r.prompt.id + '|' + ((r.model_channel || r.model || {}).id || '') + '|' + b; agg.set(k, (agg.get(k) || 0) + +r.citation_count);
    }
    n4 = mergeLong('peec_competitor_citations_daily.csv', ['date', 'prompt_id', 'channel_id', 'brand_id', 'citations'],
      [...agg].map(([k, v]) => { const [date, prompt_id, channel_id, brand_id] = k.split('|'); return { date, prompt_id, channel_id, brand_id, citations: v }; }), from, S.start);
  } else mergeLong('peec_competitor_citations_daily.csv', ['date', 'prompt_id', 'channel_id', 'brand_id', 'citations'], [], from, S.start);
  L.log('Peec AI rows kept: brands', n1, '· prompts', n2, '· G2G by prompt+platform', n5, '· topic+platform', n6, '· own citations', n3, '· competitor citations', n4);
  return { start: S.start, end: S.end, project: S.project || '(from key)', brands: brands.length, prompts: prompts.length };
}

module.exports = { run, configured };
