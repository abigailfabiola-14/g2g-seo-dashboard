// Calculated values. Each reruns when its inputs or the page filters change.
const num = (v) => (v === '' || v == null ? null : +v);

// ---------- 1. Overview
dash.calc('kpi_overview', {
  title: 'Overview KPIs for the selected period',
  description: 'Site GSC clicks, impressions and GA4 revenue summed over the selected and comparison periods; average position = mean position of the tier-list Main Keywords (DataForSEO rank, or GSC position for keywords DataForSEO has not checked yet); position change = comparison − current (positive = improved).',
  inputs: ['site_daily', 'gsc_page_daily', 'gsc_query_page_daily', 'main_keyword_assignments', 'dataforseo_rank_daily'],
  fn: (site_daily, gsc_page_daily, gsc_query_page_daily, main_keyword_assignments, dataforseo_rank_daily) => {
    const P = SEO.period(dash.params());
    let c = 0, pc = 0, r = 0, pr = 0, im = 0, pim = 0, pos = 0, ppos = 0, n = 0, pn = 0;
    for (const x of site_daily) {
      if (x.date >= P.s && x.date <= P.e) { c += +x.gsc_clicks; r += +x.ga4_organic_revenue; im += +x.gsc_impressions || 0; }
      else if (x.date >= P.ps && x.date <= P.pe) { pc += +x.gsc_clicks; pr += +x.ga4_organic_revenue; pim += +x.gsc_impressions || 0; }
    }
    // Average position of the Main Keywords: DataForSEO, or GSC for keywords DataForSEO has no checks for yet.
    const ranks = SEO.aggRanks(dataforseo_rank_daily, P), gp = SEO.aggPairs(gsc_query_page_daily, P); const srcs = [];
    for (const m of main_keyword_assignments) {
      const key = m.main_keyword + '\u0001' + m.landing_page; const b = SEO.blendPos(ranks.get(key), gp.get(key));
      if (b.pos != null) { pos += b.pos; n++; srcs.push(b.pos_src); }
      if (b.ppos != null) { ppos += b.ppos; pn++; }
    }
    const posSrc = SEO.srcLabel(srcs);
    const cp = SEO.pct(c, pc), rp = SEO.pct(r, pr);
    const ap = n ? SEO.r2(pos / n) : null, app = pn ? SEO.r2(ppos / pn) : null;
    return [
      { key: 'clicks', metric: 'GSC Organic Clicks', current: c, previous: pc, change_pct: cp, change_abs_pct: cp == null ? null : Math.abs(cp) },
      { key: 'revenue', metric: 'GA4 Organic Revenue', current: r, previous: pr, change_pct: rp, change_abs_pct: rp == null ? null : Math.abs(rp) },
      { key: 'impressions', metric: 'GSC Impressions', current: im, previous: pim, change_pct: SEO.pct(im, pim), change_abs_pct: null },
      { key: 'position', metric: 'Average Position (Main Keywords)', source: posSrc === 'Mixed' ? 'DataForSEO + GSC' : posSrc || '', current: ap, previous: app, change_pct: ap != null && app != null ? SEO.r2(app - ap) : null, change_abs_pct: null },
    ];
  },
});

dash.calc('overview_daily', {
  title: 'Daily site clicks, position and revenue vs comparison',
  description: 'One row per day of the selected period with the matching comparison day and an anomaly flag. Clicks and revenue from GSC / GA4; position = mean DataForSEO rank of all tracked keywords that day, or, on days with no DataForSEO check, the impression-weighted GSC position of the Main Keyword + URL pairs.',
  inputs: ['site_daily', 'dataforseo_rank_daily', 'gsc_query_page_daily', 'main_keyword_assignments'],
  fn: (site_daily, dataforseo_rank_daily, gsc_query_page_daily, main_keyword_assignments) => {
    const P = SEO.period(dash.params());
    const rank = new Map();
    for (const x of dataforseo_rank_daily) { if (x.rank == null) continue; const o = rank.get(x.date) || { s: 0, n: 0 }; o.s += x.rank; o.n++; rank.set(x.date, o); }
    const mk = new Set(main_keyword_assignments.map((m) => m.main_keyword + '\u0001' + m.landing_page)); const gsc = new Map();
    for (const x of gsc_query_page_daily) { if (x.position == null || !(x.impressions > 0) || !mk.has(x.query + '\u0001' + x.landing_page)) continue; const o = gsc.get(x.date) || { s: 0, n: 0 }; o.s += x.position * x.impressions; o.n += x.impressions; gsc.set(x.date, o); }
    const by = new Map(site_daily.map((x) => { const k = rank.get(x.date) || gsc.get(x.date); return [x.date, { clicks: +x.gsc_clicks, impressions: x.gsc_impressions == null || x.gsc_impressions === '' ? null : +x.gsc_impressions, position: k ? Math.round((k.s / k.n) * 100) / 100 : null, revenue: +x.ga4_organic_revenue }]; }));
    return SEO.dailySeries(by, P, ['clicks', 'impressions', 'position', 'revenue']);
  },
});

dash.calc('attention', {
  title: 'What needs attention',
  description: 'Rule-based signals: site clicks/revenue drop over 5%, priority pages down 10%+, main keywords losing 1.5+ DataForSEO positions, competitor-only AI prompts, lost > new referring domains, open critical technical issues.',
  inputs: ['kpi_overview', 'gsc_page_daily', 'dataforseo_rank_daily', 'main_keyword_assignments', 'ai_src_prompts', 'semrush_refdomains_weekly', 'technical_issues_live'],
  fn: (kpi_overview, gsc_page_daily, dataforseo_rank_daily, main_keyword_assignments, ai_src_prompts, semrush_refdomains_weekly, technical_issues) => {
    const P = SEO.period(dash.params()); const out = [];
    const k = Object.fromEntries((kpi_overview || []).map((x) => [x.key, x]));
    if (k.clicks && k.clicks.change_pct <= -5) out.push({ id: 'a-clicks', area: 'Organic search', severity: 'high', section: 'overview', signal: 'Organic clicks down ' + Math.abs(k.clicks.change_pct).toFixed(1) + '%', detail: 'Site-wide GSC clicks against the comparison period.' });
    if (k.revenue && k.revenue.change_pct <= -5) out.push({ id: 'a-rev', area: 'Revenue', severity: 'high', section: 'revenue', signal: 'Organic revenue down ' + Math.abs(k.revenue.change_pct).toFixed(1) + '%', detail: 'GA4 organic revenue against the comparison period.' });
    const pg = SEO.aggPages(gsc_page_daily, P);
    const tierPages = new Set(main_keyword_assignments.map((m) => m.landing_page));
    const dec = [...pg].filter(([u]) => tierPages.has(u)).map(([u, a]) => ({ u, ch: SEO.pct(a.c, a.p) })).filter((x) => x.ch != null && x.ch <= -10).sort((a, b) => a.ch - b.ch);
    if (dec.length) out.push({ id: 'a-pages', area: 'Landing pages', severity: 'high', section: 'keypages', signal: dec.length + ' priority page' + (dec.length > 1 ? 's' : '') + ' down 10%+ in clicks', detail: dec.slice(0, 3).map((x) => x.u + ' (' + x.ch.toFixed(1) + '%)').join(', ') });
    const mk = new Set(main_keyword_assignments.map((m) => m.main_keyword + '\u0001' + m.landing_page));
    const ranks = SEO.aggRanks(dataforseo_rank_daily, P);
    const lost = [...ranks.entries()].filter(([key, a]) => mk.has(key) && a.mov != null && a.mov <= -1.5).map(([, a]) => a).sort((a, b) => a.mov - b.mov);
    if (lost.length) out.push({ id: 'a-kw', area: 'Rankings', severity: 'high', section: 'keywords', signal: lost.length + ' Main Keyword' + (lost.length > 1 ? 's' : '') + ' lost 1.5+ positions (DataForSEO)', detail: lost.slice(0, 3).map((a) => '“' + a.keyword + '” ' + a.ppos + ' → ' + a.pos).join(', ') });
    const gap = ai_src_prompts.filter((x) => x.g2g_cited === 'no' && x.competitor_cited === 'yes');
    if (gap.length) out.push({ id: 'a-ai', area: 'AI visibility', severity: 'medium', section: 'ai', signal: gap.length + ' prompts cite competitors but not G2G', detail: gap.slice(0, 2).map((x) => '“' + x.prompt + '”').join(', ') });
    const w = semrush_refdomains_weekly.slice().sort((a, b) => (a.week_start < b.week_start ? -1 : 1)).slice(-4);
    const nw = d3.sum(w, (x) => +x.new_referring_domains), ls = d3.sum(w, (x) => +x.lost_referring_domains);
    if (ls > nw) out.push({ id: 'a-bl', area: 'Backlinks', severity: 'medium', section: 'offpage', signal: 'Lost more referring domains than gained (last 4 weeks)', detail: ls + ' lost vs ' + nw + ' new.' });
    const crit = technical_issues.filter((x) => x.severity === 'Critical' && x.status !== 'Resolved');
    if (crit.length) out.push({ id: 'a-tech', area: 'Technical SEO', severity: 'high', section: 'technical', signal: crit.length + ' critical technical issue' + (crit.length > 1 ? 's' : '') + ' open', detail: crit.map((x) => x.issue).join('; ') });
    if (!out.length) out.push({ id: 'a-none', area: 'All areas', severity: 'ok', section: 'overview', signal: 'No signals crossed their thresholds', detail: 'Nothing needs attention for this period.' });
    return out;
  },
});


// ---------- 6a. Peec AI: live figures for the selected period, or the sample files until Peec AI is connected.
// Each ai_src_* calc returns rows shaped like the matching sample file (peec_ai_*.csv), so the AI Visibility tab reads either.
const PEEC = {
  live: (rows) => Array.isArray(rows) && rows.length > 0,
  // Current window runs to today when the period ends on the latest GSC day (Peec AI has data up to today).
  win: (P) => { const toToday = P.e === SEO.DATA_END; return { cur: (d) => d >= P.s && (d <= P.e || toToday), prev: (d) => d >= P.ps && d <= P.pe }; },
  add: (o, r) => { for (const k of ['vc', 'vt', 'mc', 'ps', 'pc', 'ss', 'sc']) o[k] = (o[k] || 0) + (+r[k] || 0); return o; },
  vis: (o) => (o && o.vt ? (o.vc / o.vt) * 100 : null),
  pos: (o) => (o && o.pc ? o.ps / o.pc : null),
  sent: (o) => (o && o.sc ? o.ss / o.sc : null),
  r1: (v) => (v == null ? null : SEO.r1(v)),
  path: (u) => String(u || '').replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/)[0] || '/',
  short: (u) => String(u || '').replace(/^https?:\/\/(www\.)?/i, '').split(/[?#]/)[0],
};
dash.calc('ai_src_brand_matrix', {
  title: 'AI ranking matrix: brand × AI platform (Peec AI)',
  description: 'Per brand and AI platform over the selected period: visibility = chats mentioning the brand ÷ all chats; average position in answers (1 = named first); sentiment 0–100; share of voice = the brand’s mentions ÷ all tracked brands’ mentions on that platform. Sample file until Peec AI is connected.',
  inputs: ['peec_brand_daily', 'peec_brands', 'peec_channels', 'peec_ai_brand_matrix'],
  fn: (daily, brands, channels, sample) => {
    if (!PEEC.live(daily)) return sample.map((r) => ({ ...r, is_own: r.brand === 'G2G' ? 'yes' : 'no' }));
    const W = PEEC.win(SEO.period(dash.params()));
    const bn = new Map(brands.map((b) => [b.brand_id, b])), cn = new Map(channels.map((c) => [c.channel_id, c.platform]));
    const m = new Map(), tot = new Map();
    for (const r of daily) { if (!W.cur(r.date)) continue; const k = r.brand_id + '|' + r.channel_id; m.set(k, PEEC.add(m.get(k) || {}, r)); tot.set(r.channel_id, (tot.get(r.channel_id) || 0) + (+r.mc || 0)); }
    return [...m].map(([k, o]) => { const [b, ch] = k.split('|'); const B = bn.get(b) || {};
      return { brand: B.brand || b, is_own: B.is_own || 'no', model: cn.get(ch) || ch, visibility_pct: PEEC.r1(PEEC.vis(o)), avg_position: PEEC.r1(PEEC.pos(o)), sentiment: o.sc ? Math.round(PEEC.sent(o)) : null, share_of_voice_pct: tot.get(ch) ? PEEC.r1((o.mc / tot.get(ch)) * 100) : null }; })
      .filter((r) => r.visibility_pct != null);
  },
});
dash.calc('ai_src_platforms', {
  title: 'Own-brand AI visibility per platform (Peec AI)',
  description: 'Per AI platform: your brand’s visibility in the selected and comparison periods, citations of your own pages, distinct own URLs cited, and brand mentions. Sample file until Peec AI is connected.',
  inputs: ['peec_brand_daily', 'peec_own_citations_daily', 'peec_brands', 'peec_channels', 'peec_ai_platforms'],
  fn: (daily, cites, brands, channels, sample) => {
    if (!PEEC.live(daily)) return sample;
    const W = PEEC.win(SEO.period(dash.params()));
    const own = new Set(brands.filter((b) => b.is_own === 'yes').map((b) => b.brand_id)); const cn = new Map(channels.map((c) => [c.channel_id, c.platform]));
    const m = new Map(); const get = (ch) => { if (!m.has(ch)) m.set(ch, { c: {}, p: {}, cit: 0, pcit: 0, urls: new Set() }); return m.get(ch); };
    for (const r of daily) { if (!own.has(r.brand_id)) continue; if (W.cur(r.date)) PEEC.add(get(r.channel_id).c, r); else if (W.prev(r.date)) PEEC.add(get(r.channel_id).p, r); }
    for (const r of cites) { const n = +r.citations || 0; if (W.cur(r.date)) { const o = get(r.channel_id); o.cit += n; if (n > 0) o.urls.add(PEEC.short(r.url)); } else if (W.prev(r.date)) get(r.channel_id).pcit += n; }
    return [...m].filter(([, o]) => o.c.vt || o.p.vt).map(([ch, o]) => ({ platform: cn.get(ch) || ch, visibility_pct: PEEC.r1(PEEC.vis(o.c)), prev_visibility_pct: PEEC.r1(PEEC.vis(o.p)), citations: o.cit, prev_citations: o.pcit, cited_urls: o.urls.size, brand_mentions: o.c.mc || 0 }))
      .sort((a, b) => (b.visibility_pct ?? -1) - (a.visibility_pct ?? -1));
  },
});
dash.calc('ai_src_citations', {
  title: 'Citations of your own pages per AI platform (Peec AI)',
  description: 'How often each of your URLs was cited as a source, per AI platform, in the selected vs comparison period. Sample file until Peec AI is connected.',
  inputs: ['peec_own_citations_daily', 'peec_channels', 'peec_ai_citations'],
  fn: (cites, channels, sample) => {
    if (!PEEC.live(cites)) return sample;
    const W = PEEC.win(SEO.period(dash.params())); const cn = new Map(channels.map((c) => [c.channel_id, c.platform]));
    const m = new Map();
    for (const r of cites) { const w = W.cur(r.date) ? 'f' : W.prev(r.date) ? 'p' : null; if (!w) continue; const k = r.channel_id + '|' + PEEC.short(r.url); const o = m.get(k) || { f: 0, p: 0 }; o[w] += +r.citations || 0; m.set(k, o); }
    return [...m].filter(([, o]) => o.f || o.p).map(([k, o]) => { const i = k.indexOf('|'); return { platform: cn.get(k.slice(0, i)) || k.slice(0, i), citation_url: k.slice(i + 1), frequency: o.f, prev_frequency: o.p }; });
  },
});
dash.calc('ai_src_visibility_weekly', {
  title: 'Weekly AI visibility: your brand and the leading competitors (Peec AI)',
  description: 'Visibility across all AI platforms per Thursday–Wednesday week, for the last 13 weeks of Peec AI data: your brand plus the 4 competitors with the highest visibility. Sample file until Peec AI is connected.',
  inputs: ['peec_brand_daily', 'peec_brands', 'peec_ai_visibility_weekly'],
  fn: (daily, brands, sample) => {
    if (!PEEC.live(daily)) return sample.map((r) => ({ ...r, is_own: r.brand === 'G2G' ? 'yes' : 'no' }));
    const bn = new Map(brands.map((b) => [b.brand_id, b]));
    const wk = (d) => { const dow = new Date(d + 'T00:00:00Z').getUTCDay(); return SEO.addDays(d, -((dow - 4 + 7) % 7)); };
    let last = ''; for (const r of daily) if (r.date > last) last = r.date;
    const first = SEO.addDays(wk(last), -7 * 12);
    const m = new Map(), tot = new Map();
    for (const r of daily) { if (r.date < first) continue; const k = r.brand_id + '|' + wk(r.date); m.set(k, PEEC.add(m.get(k) || {}, r)); tot.set(r.brand_id, PEEC.add(tot.get(r.brand_id) || {}, r)); }
    const comps = [...tot].filter(([b]) => (bn.get(b) || {}).is_own !== 'yes').sort((a, b) => (PEEC.vis(b[1]) || 0) - (PEEC.vis(a[1]) || 0)).slice(0, 4).map(([b]) => b);
    const keep = new Set(brands.filter((b) => b.is_own === 'yes').map((b) => b.brand_id).concat(comps));
    return [...m].filter(([k]) => keep.has(k.split('|')[0])).map(([k, o]) => { const [b, w] = k.split('|'); const B = bn.get(b) || {}; return { week_start: w, brand: B.brand || b, is_own: B.is_own || 'no', visibility_pct: PEEC.r1(PEEC.vis(o)) }; });
  },
});
// Per prompt: own visibility (current, comparison), position, sentiment, mentions; top competitor and top brand; own citations, the most-cited own URL and platform; competitor citations.
dash.calc('ai_src_prompt_stats', {
  title: 'Per-prompt AI figures (Peec AI)',
  description: 'For each Peec AI prompt in the selected period: your visibility, position, sentiment and citations, the comparison-period visibility and position, the competitor and brand with the highest visibility, the own URL and AI platform with the most citations, and competitor citations. Empty until Peec AI is connected.',
  inputs: ['peec_prompt_brand_daily', 'peec_own_citations_daily', 'peec_competitor_citations_daily', 'peec_brands', 'peec_channels', 'peec_prompts', 'peec_prompt_channel_own_daily'],
  fn: (pb, cites, ccites, brands, channels, prompts, pco) => {
    if (!PEEC.live(pb)) return [];
    const W = PEEC.win(SEO.period(dash.params()));
    const bn = new Map(brands.map((b) => [b.brand_id, b])), cn = new Map(channels.map((c) => [c.channel_id, c.platform]));
    const S = new Map(); const get = (p) => { if (!S.has(p)) S.set(p, { own: {}, pown: {}, brands: new Map(), cit: 0, urls: new Map(), plats: new Map(), ccit: 0, cbrands: new Map(), cplats: new Map(), ovis: new Map() }); return S.get(p); };
    for (const r of pb) {
      const cur = W.cur(r.date); if (!cur && !W.prev(r.date)) continue;
      const o = get(r.prompt_id); const isOwn = (bn.get(r.brand_id) || {}).is_own === 'yes';
      if (isOwn) PEEC.add(cur ? o.own : o.pown, r);
      if (cur) o.brands.set(r.brand_id, PEEC.add(o.brands.get(r.brand_id) || {}, r));
    }
    for (const r of cites) { if (!W.cur(r.date)) continue; const n = +r.citations || 0; if (!n) continue; const o = get(r.prompt_id); o.cit += n; const u = PEEC.path(r.url); o.urls.set(u, (o.urls.get(u) || 0) + n); o.plats.set(r.channel_id, (o.plats.get(r.channel_id) || 0) + n); }
    for (const r of ccites) { if (!W.cur(r.date)) continue; const n = +r.citations || 0; const o = get(r.prompt_id); o.ccit += n; o.cbrands.set(r.brand_id, (o.cbrands.get(r.brand_id) || 0) + n); if (r.channel_id) o.cplats.set(r.channel_id, (o.cplats.get(r.channel_id) || 0) + n); }
    // G2G visibility per AI platform for each prompt (where G2G shows up most).
    for (const r of pco || []) { if (!W.cur(r.date)) continue; const o = get(r.prompt_id); const v = o.ovis.get(r.channel_id) || { vc: 0, vt: 0 }; v.vc += +r.vc || 0; v.vt += +r.vt || 0; o.ovis.set(r.channel_id, v); }
    const top = (m) => { let k = null, v = -1; for (const [a, b] of m) if (b > v) { k = a; v = b; } return k; };
    return prompts.map((p) => {
      const o = S.get(p.prompt_id); if (!o) return null;
      // Brand with most visibility on the prompt (own counted for top_brand, not for top_competitor); vt is the same for every brand of a prompt and day.
      const vis = new Map([...o.brands].map(([b, x]) => [b, x.vc || 0]));
      const comp = new Map([...vis].filter(([b, v]) => v > 0 && (bn.get(b) || {}).is_own !== 'yes'));
      const tb = top(new Map([...vis].filter(([, v]) => v > 0))), tc = top(comp);
      return { prompt_id: p.prompt_id, prompt: p.prompt, topic: p.topic || (p.tags || '').split(' | ')[0] || '', is_brand_prompt: p.is_brand_prompt,
        visibility_pct: PEEC.r1(PEEC.vis(o.own)), prev_visibility_pct: PEEC.r1(PEEC.vis(o.pown)), position: PEEC.r1(PEEC.pos(o.own)), prev_position: PEEC.r1(PEEC.pos(o.pown)),
        sentiment: o.own.sc ? Math.round(PEEC.sent(o.own)) : null, mentions: o.own.mc || 0, citations: o.cit, competitor_citations: o.ccit,
        top_url: top(o.urls) || '', cited_platform: o.plats.size ? cn.get(top(o.plats)) || top(o.plats) : '',
        // Platform where G2G is most visible; without any mention, the platform citing G2G most.
        top_platform: (() => { const m = new Map([...o.ovis].filter(([, v]) => v.vc > 0).map(([ch, v]) => [ch, v.vc / v.vt])); const t = top(m); return t ? cn.get(t) || t : o.plats.size ? cn.get(top(o.plats)) || top(o.plats) : ''; })(),
        cited_competitor: o.cbrands.size ? (bn.get(top(o.cbrands)) || {}).brand || top(o.cbrands) : '', competitor_platform: o.cplats.size ? cn.get(top(o.cplats)) || top(o.cplats) : '',
        tags: p.tags || '',
        top_competitor: tc ? (bn.get(tc) || {}).brand || tc : '', top_brand: tb ? (bn.get(tb) || {}).brand || tb : '' };
    }).filter(Boolean);
  },
});
// Peec AI's Performance matrix / Top rankings: per topic, per AI model (platform) and per topic × AI model,
// every brand's visibility, share of voice, position and sentiment.
dash.calc('ai_topic_metrics', {
  title: 'Brand metrics by topic and AI model (Peec AI)',
  description: 'For the selected period, every tracked brand\u2019s visibility (answers mentioning it \u00f7 all answers), share of voice (its mentions \u00f7 all tracked brands\u2019 mentions), average position and sentiment, grouped per topic (from the per-prompt data), per AI model (ChatGPT, Google AI Overviews, AI Mode…) and per topic \u00d7 AI model (from Peec AI\u2019s topic \u00d7 platform report).',
  inputs: ['peec_prompt_brand_daily', 'peec_prompts', 'peec_brands', 'peec_brand_daily', 'peec_channels', 'peec_topic_channel_brand_daily'],
  fn: (pb, prompts, brands, bd, channels, tcb) => {
    if (!PEEC.live(pb)) return [];
    const W = PEEC.win(SEO.period(dash.params()));
    const bn = new Map(brands.map((b) => [b.brand_id, b])), pm = new Map(prompts.map((p) => [p.prompt_id, p]));
    const cn = new Map(channels.map((c) => [c.channel_id, c.platform || c.channel_id]));
    const G = new Map(); // key → { group, topic, model, vt, b: Map }
    const bucket = (group, topic, model) => { const k = group + '|' + topic + '|' + model; if (!G.has(k)) G.set(k, { group, topic, model, vt: 0, vtMax: 0, b: new Map() }); return G.get(k); };
    const put = (g, r) => { if ((bn.get(r.brand_id) || {}).is_own === 'yes') g.vt += +r.vt || 0; g.b.set(r.brand_id, PEEC.add(g.b.get(r.brand_id) || {}, r)); };
    for (const r of pb) { if (!W.cur(r.date)) continue; const p = pm.get(r.prompt_id); if (p && p.topic) put(bucket('topic', p.topic, ''), r); }
    for (const r of bd || []) { if (W.cur(r.date) && r.channel_id) put(bucket('model', '', cn.get(r.channel_id) || r.channel_id), r); }
    for (const r of tcb || []) { if (W.cur(r.date) && r.topic && r.channel_id) put(bucket('cell', r.topic, cn.get(r.channel_id) || r.channel_id), r); }
    const out = [];
    for (const g of G.values()) {
      const totMc = d3.sum([...g.b.values()], (o) => o.mc || 0);
      // Answers in the group: your brand's sample size (every brand of a group shares it); the largest one if your brand has no row.
      const vt = g.vt || d3.max([...g.b.values()], (o) => o.vt || 0) || 0;
      for (const [b, o] of g.b) {
        const B = bn.get(b) || {};
        out.push({ group: g.group, topic: g.topic, model: g.model, brand: B.brand || b, is_own: B.is_own || 'no',
          visibility_pct: vt ? SEO.r1(((o.vc || 0) / vt) * 100) : null, share_of_voice_pct: totMc ? SEO.r1(((o.mc || 0) / totMc) * 100) : null,
          avg_position: PEEC.r1(PEEC.pos(o)), sentiment: o.sc ? Math.round(PEEC.sent(o)) : null, mentions: o.mc || 0 });
      }
    }
    return out;
  },
});
dash.calc('ai_src_prompts', {
  title: 'Tracked AI prompts with landing page and keyword',
  description: 'Each Peec AI prompt with data in the period: landing page = your URL cited most for it; keyword = the Final Tier List Main Keyword of that URL that shares most words with the prompt; your visibility now and in the comparison period, citations, whether you and competitors were cited, the top competitor and platform. Sample file until Peec AI is connected.',
  inputs: ['ai_src_prompt_stats', 'main_keyword_assignments', 'peec_ai_prompts'],
  fn: (stats, mka, sample) => {
    if (!stats || !stats.length) return sample;
    const kws = d3.group(mka, (m) => m.landing_page);
    const words = (s) => new Set(String(s).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1));
    return stats.filter((s) => s.visibility_pct != null || s.prev_visibility_pct != null || s.citations).map((s) => {
      const list = kws.get(s.top_url) || []; const pw = words(s.prompt); let kw = '', best = -1;
      for (const m of list) { const n = [...words(m.main_keyword)].filter((w) => pw.has(w)).length; if (n > best) { best = n; kw = m.main_keyword; } }
      return { prompt: s.prompt, keyword: kw, landing_page: s.top_url, ai_visibility_pct: s.visibility_pct ?? 0, prev_ai_visibility_pct: s.prev_visibility_pct ?? s.visibility_pct ?? 0, citations: s.citations, g2g_cited: s.citations > 0 ? 'yes' : 'no', competitor_cited: s.competitor_citations > 0 ? 'yes' : 'no', top_competitor: s.top_competitor, top_platform: s.top_platform, cited_competitor: s.cited_competitor, competitor_platform: s.competitor_platform };
    });
  },
});
dash.calc('ai_src_brand_prompts', {
  title: 'Brand prompts (Peec AI)',
  description: 'Prompts about your brand: the Peec AI tag named in PEEC_BRAND_PROMPT_TAG, or else prompts that contain your brand name; when no tracked prompt is about the brand, every tracked prompt. prompt_type = the prompt’s Peec AI topic (— when it has none); tags = its Peec tags. Your mention, position, visibility now and in the comparison period, citation, the platform where you are most visible, the brand with the highest visibility, and sentiment. Sample file until Peec AI is connected.',
  inputs: ['ai_src_prompt_stats', 'peec_ai_brand_prompts'],
  fn: (stats, sample) => {
    if (!stats || !stats.length) return sample;
    const has = (s) => s.visibility_pct != null || s.prev_visibility_pct != null;
    const brand = stats.filter((s) => s.is_brand_prompt === 'yes' && has(s));
    const type = (s) => { const t = String(s.tags || '').split(' | ').filter((x) => x && !/^non-?branded$/i.test(x)).map((x) => x.charAt(0).toUpperCase() + x.slice(1)); return t.length ? t.join(', ') : s.topic || '—'; };
    return (brand.length ? brand : stats.filter(has)).map((s) => ({
      prompt: s.prompt, prompt_type: s.topic || '—', tags: type(s), all_prompts: brand.length ? 'no' : 'yes', top_platform: s.top_platform, g2g_mentioned: s.mentions > 0 ? 'yes' : 'no', g2g_position: s.position, prev_g2g_position: s.prev_position,
      visibility_pct: s.visibility_pct ?? 0, prev_visibility_pct: s.prev_visibility_pct ?? s.visibility_pct ?? 0, g2g_cited: s.citations > 0 ? 'yes' : 'no', top_brand: s.top_brand, sentiment: s.sentiment }));
  },
});

// ---------- 2. Keypages
dash.calc('keypages_table', {
  title: 'Category landing pages vs comparison',
  description: 'Every /categories/ URL in GSC except /offer/ pages (plus every tier-list URL): tier from the tier list, GSC clicks and impressions, and average position = mean of its tier-list Main Keywords (each keyword: DataForSEO rank, or GSC position while DataForSEO has no checks for it), for the selected and comparison periods; position_source says which; filtered by the Keypages URL and Tier filters; movement = comparison − current position; status Improving at +5% clicks or more, Declining at -5% or less.',
  inputs: ['gsc_page_daily', 'main_keyword_assignments', 'dataforseo_rank_daily', 'gsc_query_page_daily'],
  fn: (gsc_page_daily, main_keyword_assignments, dataforseo_rank_daily, gsc_query_page_daily) => {
    const p = dash.params(); const P = SEO.period(p);
    const kws = d3.group(main_keyword_assignments, (m) => m.landing_page);
    const pg = SEO.aggPages(gsc_page_daily, P);
    const ranks = SEO.aggRanks(dataforseo_rank_daily, P), gp = SEO.aggPairs(gsc_query_page_daily, P);
    const urls = new Set([...pg.keys()].filter((u) => u.startsWith('/categories/') && !u.includes('/offer/')).concat([...kws.keys()]));
    const out = [];
    for (const u of urls) {
      if (!SEO.filt(u, p, 'kp')) continue;
      const list = kws.get(u) || [];
      if (p.kp_tier && (p.kp_tier === 'none' ? list.length : !list.length || list[0].tier !== p.kp_tier)) continue;
      const a = pg.get(u) || { c: 0, p: 0, ci: 0, pi: 0 }; const ch = SEO.pct(a.c, a.p);
      const rk = list.map((m) => { const k = m.main_keyword + '\u0001' + u; return SEO.blendPos(ranks.get(k), gp.get(k)); });
      const cur = rk.filter((r) => r.pos != null), prv = rk.filter((r) => r.ppos != null);
      const pos = cur.length ? SEO.r1(d3.mean(cur, (r) => r.pos)) : null, ppos = prv.length ? SEO.r1(d3.mean(prv, (r) => r.ppos)) : null;
      out.push({ landing_page: u, position_source: SEO.srcLabel(cur.map((r) => r.pos_src)), prev_position_source: SEO.srcLabel(prv.map((r) => r.ppos_src)), tier: list.length ? list[0].tier || null : null, product: list.length ? list[0].product || '' : '', clicks: a.c, prev_clicks: a.p, change_pct: ch, impressions: a.ci, prev_impressions: a.pi, impressions_change_pct: SEO.pct(a.ci, a.pi), avg_position: pos, prev_position: ppos, movement: pos != null && ppos != null ? SEO.r1(ppos - pos) : null, main_keywords: list.length, status: ch == null ? (a.c ? 'New' : '—') : ch >= 5 ? 'Improving' : ch <= -5 ? 'Declining' : 'Stable' });
    }
    return out;
  },
});
dash.calc('keypages_keywords', {
  title: 'Main Keywords per landing page',
  description: 'Each manually assigned Main Keyword: GSC clicks and impressions for the exact keyword + URL pair, average position = DataForSEO rank for the keyword on that URL (GSC position while DataForSEO has no checks), current vs comparison, plus SEMrush search volume.',
  inputs: ['gsc_query_page_daily', 'main_keyword_assignments', 'semrush_keyword_volume', 'dataforseo_rank_daily'],
  fn: (gsc_query_page_daily, main_keyword_assignments, semrush_keyword_volume, dataforseo_rank_daily) => {
    const P = SEO.period(dash.params());
    const pairs = SEO.aggPairs(gsc_query_page_daily, P);
    const ranks = SEO.aggRanks(dataforseo_rank_daily, P);
    const vol = new Map(semrush_keyword_volume.map((x) => [x.keyword, +x.search_volume]));
    return main_keyword_assignments.map((m) => {
      const key = m.main_keyword + '\u0001' + m.landing_page;
      const a = pairs.get(key) || {}; const r = SEO.blendPos(ranks.get(key), a);
      return { landing_page: m.landing_page, main_keyword: m.main_keyword, tier: m.tier || '', position_source: r.pos_src, prev_position_source: r.ppos_src, clicks: a.cc ?? 0, prev_clicks: a.pc ?? 0, clicks_change_pct: SEO.pct(a.cc ?? 0, a.pc ?? 0), impressions: a.ci ?? 0, prev_impressions: a.pi ?? 0, impressions_change_pct: SEO.pct(a.ci ?? 0, a.pi ?? 0), avg_position: r.pos ?? null, prev_position: r.ppos ?? null, movement: r.mov ?? null, search_volume: vol.has(m.main_keyword) ? vol.get(m.main_keyword) : null };
    });
  },
});
dash.calc('keypages_daily', {
  title: 'Daily clicks, impressions and average position for the selected landing page or filtered group',
  description: 'Sum of daily GSC clicks and impressions over the selected landing page, or over every /categories/ page (except /offer/) that passes the Keypages URL and Tier filters, with the comparison period. Average position per day = mean over those pages’ tier-list Main Keywords of the DataForSEO rank that day, or the keyword’s GSC position that day when DataForSEO did not check it; for pages without Main Keywords, the impression-weighted GSC page position.',
  inputs: ['gsc_page_daily', 'main_keyword_assignments', 'dataforseo_rank_daily', 'gsc_query_page_daily'],
  fn: (gsc_page_daily, main_keyword_assignments, dataforseo_rank_daily, gsc_query_page_daily) => {
    const p = dash.params(); const P = SEO.period(p);
    const tier = new Map(main_keyword_assignments.map((m) => [m.landing_page, m.tier]));
    const okTier = (u) => !p.kp_tier || (p.kp_tier === 'none' ? !tier.has(u) : tier.get(u) === p.kp_tier);
    const ok = new Map(); const by = new Map();
    for (const x of gsc_page_daily) {
      let pass = ok.get(x.landing_page);
      if (pass == null) { const u = x.landing_page; pass = p.kp_sel ? u === p.kp_sel : (u.startsWith('/categories/') && !u.includes('/offer/') || tier.has(u)) && SEO.filt(u, p, 'kp') && okTier(u); ok.set(u, pass); }
      if (!pass) continue;
      const o = by.get(x.date) || { clicks: 0, impressions: 0, ps: 0, pw: 0 }; o.clicks += x.clicks; o.impressions += x.impressions || 0;
      if (x.position != null && x.impressions > 0) { o.ps += x.position * x.impressions; o.pw += x.impressions; }
      by.set(x.date, o);
    }
    // Position: Main Keywords of the pages shown (DataForSEO rank, else GSC position that day).
    const inRange = (dt) => (dt >= P.s && dt <= P.e) || (dt >= P.ps && dt <= P.pe);
    const K = (q, u) => q + '\u0001' + u;
    const mk = new Set(main_keyword_assignments.filter((m) => ok.get(m.landing_page)).map((m) => K(m.main_keyword, m.landing_page)));
    const kd = new Map(); // date → Map(pair → position)
    const put = (dt, k, v, override) => { let m = kd.get(dt); if (!m) { m = new Map(); kd.set(dt, m); } if (override || !m.has(k)) m.set(k, v); };
    if (mk.size) {
      for (const x of gsc_query_page_daily) if (inRange(x.date) && x.position != null && x.impressions > 0) { const k = K(x.query, x.landing_page); if (mk.has(k)) put(x.date, k, x.position, false); }
      for (const x of dataforseo_rank_daily) if (x.rank != null && inRange(x.date)) { const k = K(x.keyword, x.landing_page); if (mk.has(k)) put(x.date, k, x.rank, true); }
    }
    for (const [dt, o] of by) {
      const m = kd.get(dt);
      o.position = mk.size ? (m && m.size ? Math.round(d3.mean([...m.values()]) * 100) / 100 : null) : o.pw ? Math.round((o.ps / o.pw) * 100) / 100 : null;
    }
    return SEO.dailySeries(by, P, ['clicks', 'impressions', 'position']);
  },
});

// ---------- 3. Keyword rankings
dash.calc('keyword_table', {
  title: 'Keyword–URL ranking table',
  description: 'Every GSC query + page pair with impressions in the period: GSC impressions and clicks vs comparison, and average position = DataForSEO rank when DataForSEO has checks for that keyword on that URL, otherwise the GSC average position (position_source says which); movement = comparison − current; filtered by the Keyword Rankings filters (position filters use the shown position).',
  inputs: ['gsc_query_page_daily', 'semrush_keyword_volume', 'dataforseo_rank_daily'],
  fn: (gsc_query_page_daily, semrush_keyword_volume, dataforseo_rank_daily) => {
    const p = dash.params(); const P = SEO.period(p);
    const vol = new Map(semrush_keyword_volume.map((x) => [x.keyword, +x.search_volume]));
    const ranks = SEO.aggRanks(dataforseo_rank_daily, P);
    const n = (v) => (v === '' || v == null || isNaN(+v) ? null : +v);
    const vmin = n(p.kw_vmin), vmax = n(p.kw_vmax), pmin = n(p.kw_pmin), pmax = n(p.kw_pmax);
    const out = [];
    for (const [key, a] of SEO.aggPairs(gsc_query_page_daily, P)) {
      if (!(a.ci > 0)) continue;
      if (!SEO.test(a.query, p.kw_q, p.kw_mode || 'contains')) continue;
      if (!SEO.test(a.landing_page, p.kw_url, p.kw_url_mode || 'contains')) continue;
      if (p.kw_page && a.landing_page !== p.kw_page) continue;
      const sv = vol.has(a.query) ? vol.get(a.query) : null;
      if (vmin != null && (sv == null || sv < vmin)) continue;
      if (vmax != null && (sv == null || sv > vmax)) continue;
      const r = SEO.blendPos(ranks.get(key), a); const pos = r.pos;
      if (pmin != null && (pos == null || pos < pmin)) continue;
      if (pmax != null && (pos == null || pos > pmax)) continue;
      const mov = r.mov; const tracked = ranks.has(key);
      out.push({ query: a.query, landing_page: a.landing_page, position_source: r.pos_src, prev_position_source: r.ppos_src, tracked: tracked ? 'yes' : 'no', search_volume: sv, impressions: a.ci, prev_impressions: a.pi, impressions_change_pct: SEO.pct(a.ci, a.pi), clicks: a.cc, prev_clicks: a.pc, clicks_change_pct: SEO.pct(a.cc, a.pc), avg_position: pos, prev_position: r.ppos ?? null, movement: mov, gsc_position: a.pos, status: mov == null ? (pos != null && r.ppos == null ? 'New' : '—') : mov >= 0.5 ? 'Improved' : mov <= -0.5 ? 'Declined' : 'No change' });
    }
    return out.sort((a, b) => b.clicks - a.clicks);
  },
});
dash.calc('keyword_daily', {
  title: 'Daily position, impressions and clicks: selected keyword–URL pair, or all pairs in the keyword table',
  description: 'With a row selected: that pair’s daily DataForSEO rank (GSC position on days DataForSEO did not check it) and GSC impressions. Otherwise every pair in the filtered keyword table: daily average position (each pair’s DataForSEO rank that day, else its GSC position, weighted by the pair’s impressions that day) and total impressions. Current and comparison period.',
  inputs: ['dataforseo_rank_daily', 'keyword_table', 'gsc_query_page_daily'],
  fn: (dataforseo_rank_daily, keyword_table, gsc_query_page_daily) => {
    const p = dash.params(); const P = SEO.period(p);
    const sel = p.kw_sel ? p.kw_sel.split('||') : null;
    const K = (q, u) => q + '\u0001' + u;
    const want = sel ? new Set([K(sel[0], sel[1])]) : new Set((keyword_table || []).map((r) => K(r.query, r.landing_page)));
    if (!want.size) return [];
    const inRange = (d) => (d >= P.s && d <= P.e) || (d >= P.ps && d <= P.pe);
    const dfs = new Map(); // pair|date → rank
    for (const x of dataforseo_rank_daily) if (x.rank != null && inRange(x.date)) { const k = K(x.keyword, x.landing_page); if (want.has(k)) dfs.set(k + '|' + x.date, x.rank); }
    const by = new Map(); const seen = new Set();
    for (const x of gsc_query_page_daily) {
      if (!inRange(x.date)) continue;
      const k = K(x.query, x.landing_page); if (!want.has(k)) continue;
      const o = by.get(x.date) || { impressions: 0, clicks: 0, s: 0, w: 0 }; by.set(x.date, o);
      o.impressions += x.impressions || 0; o.clicks += x.clicks || 0;
      const r = dfs.get(k + '|' + x.date); seen.add(k + '|' + x.date);
      const pos = r != null ? r : x.position != null && x.impressions > 0 ? x.position : null;
      if (pos != null) { const wt = sel ? 1 : Math.max(1, x.impressions || 0); o.s += pos * wt; o.w += wt; }
    }
    for (const [kd, r] of dfs) if (!seen.has(kd)) { const date = kd.slice(kd.lastIndexOf('|') + 1); const o = by.get(date) || { impressions: 0, clicks: 0, s: 0, w: 0 }; by.set(date, o); o.s += r; o.w += 1; }
    const out = new Map(); for (const [d, o] of by) out.set(d, { impressions: o.impressions, clicks: o.clicks, position: o.w ? Math.round((o.s / o.w) * 100) / 100 : null });
    return SEO.dailySeries(out, P, ['position', 'impressions', 'clicks']).map((r) => ({ query: sel ? sel[0] : '', landing_page: sel ? sel[1] : '', pairs: want.size, ...r }));
  },
});
dash.calc('keyword_analysis', {
  title: 'Ranking analysis',
  description: 'From the filtered keyword table: biggest DataForSEO rank declines and gains (1+ position), URLs with 2+ declining Main Keywords, one keyword showing on 2+ URLs within GSC position 30, and 10K+ volume keywords ranked worse than 8 in DataForSEO.',
  inputs: ['keyword_table', 'main_keyword_assignments'],
  fn: (keyword_table, main_keyword_assignments) => {
    const rows = keyword_table || []; const out = []; let i = 0;
    const add = (type, query, landing_page, detail) => out.push({ id: 'k' + i++, type, query, landing_page, detail });
    rows.filter((r) => r.movement != null && r.movement <= -1).sort((a, b) => a.movement - b.movement).slice(0, 5).forEach((r) => add('Declining ranking', r.query, r.landing_page, r.prev_position + ' → ' + r.avg_position + ' (' + r.movement.toFixed(1) + ')'));
    rows.filter((r) => r.movement != null && r.movement >= 1).sort((a, b) => b.movement - a.movement).slice(0, 5).forEach((r) => add('Improving ranking', r.query, r.landing_page, r.prev_position + ' → ' + r.avg_position + ' (+' + r.movement.toFixed(1) + ')'));
    const mk = new Set(main_keyword_assignments.map((m) => m.main_keyword + '\u0001' + m.landing_page));
    const byUrl = d3.group(rows.filter((r) => mk.has(r.query + '\u0001' + r.landing_page) && r.movement != null && r.movement <= -0.5), (r) => r.landing_page);
    for (const [u, v] of byUrl) if (v.length >= 2) add('Multiple declining Main Keywords', v.map((r) => r.query).join(', '), u, v.length + ' Main Keywords declined on this URL');
    const byQ = d3.group(rows.filter((r) => r.gsc_position != null && r.gsc_position <= 30), (r) => r.query);
    for (const [q, v] of byQ) if (v.length >= 2) add('Potential cannibalisation', q, v.map((r) => r.landing_page).join(' | '), v.map((r) => r.landing_page + ' at GSC position ' + r.gsc_position).join('; '));
    rows.filter((r) => r.search_volume >= 10000 && r.avg_position != null && r.avg_position > 8).sort((a, b) => b.search_volume - a.search_volume).slice(0, 5).forEach((r) => add('High volume, weak ranking', r.query, r.landing_page, d3.format(',')(r.search_volume) + ' searches/mo at position ' + r.avg_position));
    return out;
  },
});

// ---------- 4. Organic revenue
dash.calc('revenue_table', {
  title: 'Organic revenue by parent landing page',
  description: 'GA4 organic revenue summed over URL variants after normalisation (no query string, no locale folder, /offer/<slug> and every /categories/<slug>/… page such as /categories/<slug>/offer/… mapped to /categories/<slug>); trend Improving at +3%, Declining at -10%, Investigate in between below -3%.',
  inputs: ['ga4_landing_revenue_daily'],
  fn: (ga4_landing_revenue_daily) => {
    const p = dash.params(); const P = SEO.period(p); const out = [];
    for (const [u, a] of SEO.aggRevenue(ga4_landing_revenue_daily, P)) {
      if (!SEO.filt(u, p, 'rv')) continue;
      const ch = SEO.pct(a.c, a.p);
      out.push({ landing_page: u, revenue: a.c, prev_revenue: a.p, change_pct: ch, variants: a.v.size, trend: ch == null ? 'New' : ch >= 3 ? 'Improving' : ch <= -10 ? 'Declining' : ch < -3 ? 'Investigate' : 'Stable' });
    }
    return out.sort((a, b) => b.revenue - a.revenue);
  },
});
dash.calc('revenue_daily', {
  title: 'Daily organic revenue for the selected page or filtered group',
  description: 'Daily GA4 organic revenue summed over the selected parent page, or all parents passing the revenue filter.',
  inputs: ['ga4_landing_revenue_daily'],
  fn: (ga4_landing_revenue_daily) => {
    const p = dash.params(); const P = SEO.period(p); const by = new Map(); const ok = new Map();
    for (const x of ga4_landing_revenue_daily) {
      let pass = ok.get(x.landing_page_query);
      if (pass == null) { const u = SEO.normalize(x.landing_page_query); pass = p.rv_sel ? u === p.rv_sel : SEO.filt(u, p, 'rv'); ok.set(x.landing_page_query, pass); }
      if (!pass) continue;
      const o = by.get(x.date) || { revenue: 0 }; o.revenue += x.revenue; by.set(x.date, o);
    }
    return SEO.dailySeries(by, P, ['revenue']);
  },
});

// ---------- 5. Combined
dash.calc('combined_table', {
  title: 'Cross-source landing page table',
  description: 'Per parent landing page (filtered by the URL and Tier filters; tier from the Final Tier List): GSC clicks and impression-weighted position, GA4 revenue (normalised), mean Peec AI visibility of prompts mapped to the page, SEMrush referring domains, and open technical issues linked to the page.',
  inputs: ['gsc_page_daily', 'gsc_query_page_daily', 'ga4_landing_revenue_daily', 'ai_src_prompts', 'semrush_page_backlinks', 'technical_issues_live', 'technical_issue_urls', 'main_keyword_assignments'],
  fn: (gsc_page_daily, gsc_query_page_daily, ga4_landing_revenue_daily, ai_src_prompts, semrush_page_backlinks, technical_issues, technical_issue_urls, main_keyword_assignments) => {
    const p = dash.params(); const P = SEO.period(p);
    const tierOf = new Map(main_keyword_assignments.map((m) => [m.landing_page, m.tier]));
    const pg = SEO.aggPages(gsc_page_daily, P);
    const rev = SEO.aggRevenue(ga4_landing_revenue_daily, P);
    const pos = new Map();
    for (const a of SEO.aggPairs(gsc_query_page_daily, P).values()) {
      const o = pos.get(a.landing_page) || { w: 0, s: 0, pw: 0, ps: 0 };
      if (a.ci > 0 && a.pos != null) { o.w += a.ci; o.s += a.pos * a.ci; }
      if (a.pi > 0 && a.ppos != null) { o.pw += a.pi; o.ps += a.ppos * a.pi; }
      pos.set(a.landing_page, o);
    }
    const ai = d3.rollup(ai_src_prompts, (v) => ({ vis: d3.mean(v, (x) => +x.ai_visibility_pct), cit: d3.sum(v, (x) => +x.citations) }), (x) => x.landing_page);
    const bl = new Map(semrush_page_backlinks.map((x) => [x.landing_page, x]));
    const openIds = new Set(technical_issues.filter((x) => x.status !== 'Resolved').map((x) => x.issue_id));
    const alerts = d3.rollup(technical_issue_urls.filter((x) => openIds.has(x.issue_id)), (v) => v.length, (x) => x.landing_page);
    const out = [];
    for (const [u, a] of pg) {
      if (!SEO.filt(u, p, 'cb')) continue;
      const tier = tierOf.get(u) || null;
      if (p.cb_tier && (p.cb_tier === 'none' ? tier : tier !== p.cb_tier)) continue;
      const r = rev.get(u) || { c: 0, p: 0 }; const ps = pos.get(u) || {};
      const cur = ps.w ? SEO.r1(ps.s / ps.w) : null, prv = ps.pw ? SEO.r1(ps.ps / ps.pw) : null;
      const b = bl.get(u); const aiv = ai.get(u);
      const row = { tier, landing_page: u, clicks: a.c, clicks_change_pct: SEO.pct(a.c, a.p), avg_position: cur, position_movement: cur != null && prv != null ? SEO.r1(prv - cur) : null, revenue: r.c, revenue_change_pct: SEO.pct(r.c, r.p), ai_visibility: aiv ? SEO.r1(aiv.vis) : null, ai_citations: aiv ? aiv.cit : null, referring_domains: b ? +b.referring_domains : null, rd_change: b ? +b.referring_domains - +b.prev_referring_domains : null, technical_alerts: alerts.get(u) || 0 };
      let s = 'Stable', lvl = 'flat';
      if (row.clicks_change_pct <= -5 && row.position_movement <= -0.3 && row.revenue_change_pct <= -5) { s = 'Declining across clicks, rank & revenue'; lvl = 'bad'; }
      else if (row.technical_alerts >= 2) { s = 'Multiple technical alerts'; lvl = 'bad'; }
      else if (row.avg_position != null && row.avg_position <= 5 && row.ai_visibility != null && row.ai_visibility < 15) { s = 'Strong rank, low AI visibility'; lvl = 'warn'; }
      else if (row.rd_change < 0) { s = 'Losing referring domains'; lvl = 'warn'; }
      else if (row.clicks_change_pct >= 5) { s = 'Growing'; lvl = 'good'; }
      else if (row.clicks_change_pct <= -5) { s = 'Clicks declining'; lvl = 'warn'; }
      row.signal = s; row.signal_level = lvl; out.push(row);
    }
    return out.sort((a, b) => b.clicks - a.clicks);
  },
});
dash.calc('combined_analysis', {
  title: 'Cross-channel analysis',
  description: 'Rules over the combined table: high clicks with low revenue per click, top-5 rankings with below-median clicks, rank ≤5 with AI visibility <15%, falling referring domains, 2+ technical alerts, and simultaneous declines.',
  inputs: ['combined_table'],
  fn: (combined_table) => {
    const rows = combined_table || []; const out = []; let i = 0;
    const add = (type, landing_page, detail) => out.push({ id: 'c' + i++, type, landing_page, detail });
    const medC = d3.median(rows, (r) => r.clicks) || 0;
    const rpc = rows.filter((r) => r.clicks > 0).map((r) => r.revenue / r.clicks); const medR = d3.median(rpc) || 0;
    for (const r of rows) {
      const fm = (v) => '$' + v.toFixed(2);
      if (r.clicks > medC && r.clicks > 0 && r.revenue / r.clicks < medR * 0.5) add('High clicks, low organic revenue', r.landing_page, d3.format(',')(r.clicks) + ' clicks at ' + fm(r.revenue / r.clicks) + ' revenue per click (median ' + fm(medR) + ')');
      if (r.avg_position != null && r.avg_position <= 5 && r.clicks < medC * 0.7) add('Good ranking, low clicks', r.landing_page, 'Avg position ' + r.avg_position + ' but ' + d3.format(',')(r.clicks) + ' clicks');
      if (r.avg_position != null && r.avg_position <= 5 && r.ai_visibility != null && r.ai_visibility < 15) add('Strong ranking, low AI visibility', r.landing_page, 'Position ' + r.avg_position + ', AI visibility ' + r.ai_visibility + '%');
      if (r.rd_change != null && r.rd_change < 0) add('Losing referring domains', r.landing_page, r.rd_change + ' referring domains vs 30 days ago');
      if (r.technical_alerts >= 2) add('Priority page with multiple technical issues', r.landing_page, r.technical_alerts + ' open technical issues linked');
      if (r.clicks_change_pct <= -5 && r.position_movement <= -0.3 && r.revenue_change_pct <= -5) add('Simultaneous decline: clicks, ranking, revenue', r.landing_page, 'Clicks ' + r.clicks_change_pct + '%, position ' + r.position_movement + ', revenue ' + r.revenue_change_pct + '%');
    }
    return out;
  },
});

// ---------- 6. AI visibility
dash.calc('ai_kpis', {
  title: 'AI visibility KPIs',
  description: 'Mean Peec AI visibility over platforms (change = relative % vs the comparison period); total citations; prompts with a G2G citation out of all tracked prompts; distinct cited URLs; GA4 sessions from AI assistants (ChatGPT, Perplexity, Gemini, Copilot, Claude…) in the selected vs comparison period.',
  inputs: ['ai_src_platforms', 'ai_src_prompts', 'ai_src_citations', 'ga4_ai_referrals_daily'],
  fn: (ai_src_platforms, ai_src_prompts, ai_src_citations, ga4_ai_referrals_daily) => {
    const vis = d3.mean(ai_src_platforms, (x) => +x.visibility_pct), pvis = d3.mean(ai_src_platforms, (x) => +x.prev_visibility_pct);
    const cit = d3.sum(ai_src_platforms, (x) => +x.citations), pcit = d3.sum(ai_src_platforms, (x) => +x.prev_citations);
    const P = SEO.period(dash.params()); let s1 = 0, s0 = 0;
    for (const x of ga4_ai_referrals_daily) { if (x.date >= P.s && x.date <= P.e) s1 += x.sessions; else if (x.date >= P.ps && x.date <= P.pe) s0 += x.sessions; }
    return [
      { key: 'visibility', value: SEO.r1(vis), prev: SEO.r1(pvis), change: SEO.pct(vis, pvis) },
      { key: 'citations', value: cit, prev: pcit, change: SEO.pct(cit, pcit) },
      { key: 'prompts_cited', value: ai_src_prompts.filter((x) => x.g2g_cited === 'yes').length, prev: ai_src_prompts.length, change: null },
      { key: 'cited_pages', value: new Set(ai_src_citations.map((x) => x.citation_url)).size, prev: null, change: null },
      // No rows at all means the GA4 sync hasn't downloaded AI referrals yet: show — rather than 0.
      { key: 'referral_traffic', value: ga4_ai_referrals_daily.length ? s1 : null, prev: ga4_ai_referrals_daily.length ? s0 : null, change: SEO.pct(s1, s0) },
    ];
  },
});
dash.calc('ai_table', {
  title: 'SEO ranking vs AI visibility',
  description: 'Each tracked prompt with the GSC position of its keyword on its landing page in the selected period, visibility change as relative % vs the comparison period, and a signal: rank ≤5 with visibility <15%, visibility ≥25% with rank >8, competitor-only citation, or visibility down 5+ points.',
  inputs: ['ai_src_prompts', 'gsc_query_page_daily'],
  fn: (ai_src_prompts, gsc_query_page_daily) => {
    const P = SEO.period(dash.params()); const pairs = SEO.aggPairs(gsc_query_page_daily, P);
    return ai_src_prompts.map((x) => {
      const a = pairs.get(x.keyword + '\u0001' + x.landing_page) || {};
      const v = +x.ai_visibility_pct, pv = +x.prev_ai_visibility_pct, pos = a.pos ?? null;
      let s = 'Aligned', lvl = 'flat';
      if (x.g2g_cited === 'no' && x.competitor_cited === 'yes') { s = 'Competitor cited, G2G not'; lvl = 'bad'; }
      else if (pos != null && pos <= 5 && v < 15) { s = 'Strong rank, low AI visibility'; lvl = 'warn'; }
      else if (v - pv <= -5) { s = 'AI visibility falling'; lvl = 'warn'; }
      else if (pos != null && pos > 8 && v >= 25) { s = 'AI visibility above organic'; lvl = 'good'; }
      else if (v - pv >= 5) { s = 'AI visibility rising'; lvl = 'good'; }
      return { prompt: x.prompt, keyword: x.keyword, landing_page: x.landing_page, gsc_position: pos, ai_visibility: v, visibility_change: SEO.pct(v, pv), citations: +x.citations, top_competitor: x.top_competitor, signal: s, signal_level: lvl };
    });
  },
});
dash.calc('ai_platforms', {
  title: 'AI visibility by platform',
  description: 'Peec AI visibility, citations and mentions per platform, with the relative % change in visibility vs the comparison period.',
  inputs: ['ai_src_platforms'],
  fn: (ai_src_platforms) => ai_src_platforms.map((x) => ({ platform: x.platform, visibility_pct: +x.visibility_pct, change_pct: SEO.pct(+x.visibility_pct, +x.prev_visibility_pct), citations: +x.citations, cited_urls: +x.cited_urls, brand_mentions: +x.brand_mentions })),
});
dash.calc('ai_citation_changes', {
  title: 'Citation URL frequency changes',
  description: 'Peec AI citation frequency per platform and URL, with the change vs the previous period.',
  inputs: ['ai_src_citations'],
  fn: (ai_src_citations) => ai_src_citations.map((x) => ({ platform: x.platform, citation_url: x.citation_url, frequency: +x.frequency, change: +x.frequency - +x.prev_frequency })).sort((a, b) => b.frequency - a.frequency),
});

// ---------- 7. Off-page
dash.calc('offpage_kpis', {
  title: 'Off-page KPIs',
  description: 'Latest SEMrush week: referring domains (change vs week before), new and lost domains, new backlinks; outreach: campaigns with unfinished activities, verified live vs pending/planned placements, and manual outreach success rate (live ÷ all manual activities).',
  inputs: ['semrush_refdomains_weekly', 'outreach_tracker'],
  fn: (semrush_refdomains_weekly, outreach_tracker) => {
    const w = semrush_refdomains_weekly.slice().sort((a, b) => (a.week_start < b.week_start ? -1 : 1));
    const l = w[w.length - 1] || {}, pr = w[w.length - 2] || {};
    const manual = outreach_tracker.filter((x) => x.activity_type === 'Manual outreach');
    const live = outreach_tracker.filter((x) => x.status === 'Live').length;
    const pending = outreach_tracker.filter((x) => !['Live', 'Declined'].includes(x.status)).length;
    const camps = new Set(outreach_tracker.filter((x) => !['Live', 'Declined'].includes(x.status)).map((x) => x.campaign)).size;
    return [
      { key: 'rd', value: +l.referring_domains, change: +l.referring_domains - +pr.referring_domains },
      { key: 'new_rd', value: +l.new_referring_domains, change: null },
      { key: 'lost_rd', value: +l.lost_referring_domains, change: null },
      { key: 'new_bl', value: +l.new_backlinks, change: null },
      { key: 'campaigns', value: camps, change: null },
      { key: 'live', value: live, change: null },
      { key: 'pending', value: pending, change: null },
      { key: 'success_rate', value: manual.length ? SEO.r1((manual.filter((x) => x.status === 'Live').length / manual.length) * 100) : null, change: null },
    ];
  },
});

// ---------- 8. Technical
dash.calc('technical_kpis', {
  title: 'Crawl KPIs: latest vs previous crawl',
  description: 'Screaming Frog figures from the latest crawl and the change from the crawl before it.',
  inputs: ['screaming_frog_crawls'],
  fn: (screaming_frog_crawls) => {
    const c = screaming_frog_crawls.slice().sort((a, b) => (a.crawl_date < b.crawl_date ? -1 : 1));
    const l = c[c.length - 1] || {}, p = c[c.length - 2] || {};
    const f = [['urls_crawled', 'urls_crawled'], ['errors', 'errors'], ['warnings', 'warnings'], ['indexable', 'indexable_urls'], ['non_indexable_categories', 'non_indexable_category_urls'], ['critical', 'critical_issues']];
    return f.map(([key, col]) => ({ key, value: +l[col], prev: +p[col], change: +l[col] - +p[col], crawl_date: l.crawl_date }));
  },
});
dash.calc('technical_issues_live', {
  title: 'Technical issues with the team’s edits',
  description: 'The technical issue list with any status, severity or owner the team changed on this dashboard applied on top (the source file is unchanged); setting Resolved records the date it was saved.',
  inputs: ['technical_issues', 'technical_edits'],
  fn: (technical_issues, technical_edits) => {
    const e = new Map((technical_edits || []).map((x) => [x.id, x]));
    return technical_issues.map((x) => { const v = e.get(x.issue_id); if (!v) return { ...x, edited: 'no' };
      const o = { ...x, edited: 'yes' }; for (const k of ['status', 'severity', 'owner', 'resolved_date', 'notes']) if (v[k] != null && v[k] !== '') o[k] = v[k]; return o; });
  },
});
dash.calc('technical_register', {
  title: 'Technical issue register with linked pages',
  description: 'Issues filtered by type, severity, source, status and affected URL; linked priority pages and their mean GSC clicks change; new = first detected after the previous crawl; resolved = resolved after the previous crawl.',
  inputs: ['technical_issues_live', 'technical_issue_urls', 'gsc_page_daily', 'screaming_frog_crawls'],
  fn: (technical_issues, technical_issue_urls, gsc_page_daily, screaming_frog_crawls) => {
    const p = dash.params(); const P = SEO.period(p);
    const crawls = screaming_frog_crawls.map((x) => x.crawl_date).sort(); const prevCrawl = crawls[crawls.length - 2] || '';
    const urls = d3.group(technical_issue_urls, (x) => x.issue_id);
    const pg = SEO.aggPages(gsc_page_daily, P);
    const out = [];
    for (const x of technical_issues) {
      const lp = (urls.get(x.issue_id) || []).map((u) => u.landing_page);
      if (p.te_type && x.issue_type !== p.te_type) continue;
      if (p.te_sev && x.severity !== p.te_sev) continue;
      if (p.te_src && x.source !== p.te_src) continue;
      if (p.te_status && x.status !== p.te_status) continue;
      if (p.te_url && !lp.some((u) => u.toLowerCase().includes(String(p.te_url).toLowerCase()))) continue;
      const ch = lp.map((u) => { const a = pg.get(u); return a ? SEO.pct(a.c, a.p) : null; }).filter((v) => v != null);
      out.push({ edited: x.edited, notes: x.notes || '', issue_id: x.issue_id, issue: x.issue, source: x.source, issue_type: x.issue_type, affected_urls: +x.affected_urls, severity: x.severity, severity_rank: SEO.sevRank[x.severity] ?? 9, first_detected: x.first_detected, status: x.status, owner: x.owner, resolved_date: x.resolved_date || null, landing_pages: lp.join(' | '), linked_clicks_change_pct: ch.length ? SEO.r1(d3.mean(ch)) : null, is_new: x.first_detected > prevCrawl, resolved_since: !!x.resolved_date && x.resolved_date > prevCrawl });
    }
    return out.sort((a, b) => a.severity_rank - b.severity_rank || (a.first_detected < b.first_detected ? 1 : -1));
  },
});

// ---------- 9. Findings & actions
dash.calc('findings_all', {
  title: 'Findings (sample list + added on the page)',
  description: 'The sample findings file plus findings people saved on this dashboard.',
  inputs: ['seo_findings', 'team_findings'],
  fn: (seo_findings, team_findings) => {
    const pr = { Critical: 0, High: 1, Medium: 2, Low: 3 };
    const a = seo_findings.map((x) => ({ ...x, origin: 'file', priority_rank: pr[x.priority] ?? 9 }));
    const b = (team_findings || []).map((x) => ({ finding_id: x.finding_id || x.id, finding_date: x.finding_date, source_section: x.source_section, affected: x.affected, issue: x.issue, observation: x.observation, potential_cause: x.potential_cause, investigation_notes: x.investigation_notes, priority: x.priority, origin: 'page', doc_id: x.id, priority_rank: pr[x.priority] ?? 9 }));
    return a.concat(b).sort((x, y) => (x.finding_date < y.finding_date ? 1 : -1));
  },
});
dash.calc('actions_all', {
  title: 'Actions (sample list + added on the page)',
  description: 'The sample action file (with any status or outcome the team edited) plus actions saved on this dashboard, each joined to its finding.',
  inputs: ['seo_actions', 'team_actions', 'findings_all', 'action_edits'],
  fn: (seo_actions, team_actions, findings_all, action_edits) => {
    const f = new Map((findings_all || []).map((x) => [x.finding_id, x]));
    // Status / outcome the team changed on a sample-file action (saved separately; the file is unchanged).
    const ed = new Map((action_edits || []).map((x) => [x.id, x]));
    const a = seo_actions.map((x) => { const e = ed.get(x.action_id); return { ...x, ...(e ? { status: e.status || x.status, outcome: e.outcome ?? x.outcome } : {}), origin: 'file' }; });
    const b = (team_actions || []).map((x) => ({ action_id: x.action_id || x.id, finding_id: x.finding_id, action: x.action, category: x.category, landing_page: x.landing_page, owner: x.owner, implementation_date: x.implementation_date, follow_up_date: x.follow_up_date, status: x.status, outcome: x.outcome, origin: 'page', doc_id: x.id }));
    return a.concat(b).map((x) => ({ ...x, finding_issue: (f.get(x.finding_id) || {}).issue || '' }));
  },
});

// ---------- 10. Weekly snapshot
// Brands in the order the snapshot shows them; markets in the order the sync lists them (main market first).
const WK_BRANDS = ['G2G', 'OffGamers'];
const wkLive = () => { const s = typeof window !== 'undefined' && window.__syncStatus && window.__syncStatus.sources && window.__syncStatus.sources.snapshot; return !!(s && (s.status === 'ok' || s.status === 'partial' || s.week)); };
dash.calc('weekly_kpis', {
  title: 'Weekly KPIs by brand and market',
  description: 'Latest complete Thursday–Wednesday week vs the week before: GSC organic clicks (that country) and GA4 organic revenue (that country) per brand and country, for the whole site (segment all) and for the Main / Secondary market (only the tier-list product pages of that market’s categories).',
  inputs: ['weekly_brand_market'],
  fn: (weekly_brand_market) => {
    const weeks = [...new Set(weekly_brand_market.map((x) => x.week_start))].sort();
    const w1 = weeks[weeks.length - 1], w0 = weeks[weeks.length - 2];
    const markets = [...new Set(weekly_brand_market.map((x) => x.market))];
    const brands = WK_BRANDS.filter((b) => weekly_brand_market.some((x) => x.brand === b)).concat([...new Set(weekly_brand_market.map((x) => x.brand))].filter((b) => !WK_BRANDS.includes(b)));
    const segOf = (x) => x.segment || 'all';
    const get = (w, b, m, s) => weekly_brand_market.find((x) => x.week_start === w && x.brand === b && x.market === m && segOf(x) === s) || {};
    const v = (x) => (x === '' || x == null ? null : +x);
    const segs = ['all'].concat(['main', 'secondary'].filter((s) => weekly_brand_market.some((x) => x.segment === s)));
    const out = [];
    for (const s of segs) for (const b of brands) for (const [mi, m] of markets.entries()) {
      const c = get(w1, b, m, s), p = get(w0, b, m, s); if (!c.week_start) continue;
      out.push({ segment: s, bm: b + ' ' + m, brand: b, market: m, market_rank: mi, week_start: w1, week_end: c.week_end, clicks: v(c.organic_clicks), clicks_wow_pct: SEO.pct(v(c.organic_clicks), v(p.organic_clicks)), revenue: v(c.organic_revenue), revenue_wow_pct: SEO.pct(v(c.organic_revenue), v(p.organic_revenue)) });
    }
    return out;
  },
});
dash.calc('weekly_focus', {
  title: 'Top focus products per service, US rank week over week',
  description: 'G2G: every Final Tier List product, grouped by category (service). Its most competitive keyword = the Main Keyword with the best (lowest) US rank in the latest Thursday–Wednesday week: mean DataForSEO rank that week, or GSC average position (impression-weighted) for keyword + product page when DataForSEO has no check. WoW = last week’s rank − this week’s for that keyword (positive = improved). OffGamers: sample list until its focus products are connected.',
  inputs: ['tier_list', 'main_keyword_assignments', 'dataforseo_rank_daily', 'gsc_query_page_daily', 'weekly_brand_market', 'weekly_focus_products', 'weekly_segments'],
  fn: (tier_list, mka, dfs, gqp, weekly_brand_market, weekly_focus_products, weekly_segments) => {
    const segOf = (brand, cat) => { const c = String(cat || '').trim().toLowerCase(); const r = weekly_segments.find((x) => x.brand === brand && String(x.category).trim().toLowerCase() === c); return r ? r.segment : ''; };
    const weeks = [...new Set(weekly_brand_market.map((x) => x.week_start))].sort();
    const ws = weeks[weeks.length - 1]; if (!ws) return [];
    const W1 = [ws, SEO.addDays(ws, 6)], W0 = [SEO.addDays(ws, -7), SEO.addDays(ws, -1)];
    const inW = (d, w) => d >= w[0] && d <= w[1];
    const kw = new Map(); // landing page → main keywords
    for (const m of mka) { if (!kw.has(m.landing_page)) kw.set(m.landing_page, new Set()); kw.get(m.landing_page).add(String(m.main_keyword).toLowerCase()); }
    for (const t of tier_list) if (!kw.has(t.landing_page) && t.keywords) kw.set(t.landing_page, new Set(String(t.keywords).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)));
    const want = new Set([...kw.values()].flatMap((s) => [...s]));
    const D = new Map(); // keyword → { s1, n1, s0, n0, url }
    for (const x of dfs) {
      const k = String(x.keyword).toLowerCase(); if (x.rank == null || !want.has(k)) continue;
      const w = inW(x.date, W1) ? 1 : inW(x.date, W0) ? 0 : -1; if (w < 0) continue;
      const o = D.get(k) || { s1: 0, n1: 0, s0: 0, n0: 0, url: '', d: '' }; o['s' + w] += +x.rank; o['n' + w]++;
      if (w === 1 && x.date >= o.d) { o.d = x.date; o.url = x.landing_page; } D.set(k, o);
    }
    const G = new Map(); // keyword|page → { w1, s1, w0, s0 }
    for (const x of gqp) {
      const k = String(x.query).toLowerCase(); if (!want.has(k) || !(x.impressions > 0) || x.position == null) continue;
      const w = inW(x.date, W1) ? 1 : inW(x.date, W0) ? 0 : -1; if (w < 0) continue;
      const key = k + '\u0001' + x.landing_page; const o = G.get(key) || { w1: 0, s1: 0, w0: 0, s0: 0 };
      o['w' + w] += x.impressions; o['s' + w] += x.position * x.impressions; G.set(key, o);
    }
    const out = [];
    for (const t of tier_list) {
      let best = null;
      for (const k of kw.get(t.landing_page) || []) {
        const d = D.get(k); let cur = null, prev = null, src = '', url = '';
        if (d && d.n1) { cur = d.s1 / d.n1; prev = d.n0 ? d.s0 / d.n0 : null; src = 'DataForSEO'; url = d.url; }
        else { const g = G.get(k + '\u0001' + t.landing_page); if (g && g.w1) { cur = g.s1 / g.w1; prev = g.w0 ? g.s0 / g.w0 : null; src = 'GSC'; url = t.landing_page; } }
        if (cur != null && (!best || cur < best.cur)) best = { k, cur, prev, src, url };
        if (!best) best = { k, cur: null, prev: null, src: '', url: '' };
      }
      const cur = best && best.cur != null ? SEO.r1(best.cur) : null, prev = best && best.prev != null ? SEO.r1(best.prev) : null;
      const mov = cur != null && prev != null ? SEO.r1(prev - cur) : null;
      out.push({ brand: 'G2G', segment: segOf('G2G', t.category), service: t.category, product: t.product, tier: t.tier, landing_url: t.landing_page, focus_keyword: best ? best.k : '', ranked_url: best ? best.url : '', rank_source: best ? best.src : '',
        us_rank: cur, prev_us_rank: prev, movement: mov, group: cur == null ? 'Not Ranked' : prev == null ? 'New Rankings' : mov >= 0.5 ? 'Improving' : mov <= -0.5 ? 'Declining' : 'Stable' });
    }
    // OffGamers: synced from its "OG_Final Tier List" tab (top US query per product page, GSC position); sample rows until OffGamers syncs.
    const st = typeof window !== 'undefined' && window.__syncStatus && window.__syncStatus.sources && window.__syncStatus.sources.snapshot;
    const ogSynced = !!(st && /OffGamers/.test(st.brands || ''));
    if (!wkLive() || ogSynced) for (const x of weekly_focus_products.filter((r) => r.brand !== 'G2G')) {
      const cur = num(x.us_rank), prev = num(x.prev_us_rank); const mov = cur != null && prev != null ? SEO.r1(prev - cur) : null;
      out.push({ brand: x.brand, segment: x.segment || segOf(x.brand, x.service), service: x.service, product: x.product, tier: x.tier || '', landing_url: String(x.landing_url || '').replace(/^(https?:\/\/)?[^/]+(?=\/)/, ''), focus_keyword: x.focus_keyword, ranked_url: x.ranked_url || '', rank_source: ogSynced ? 'GSC' : '', us_rank: cur, prev_us_rank: prev, movement: mov,
        group: cur == null ? 'Not Ranked' : prev == null ? 'New Rankings' : mov >= 0.5 ? 'Improving' : mov <= -0.5 ? 'Declining' : 'Stable' });
    }
    return out;
  },
});
dash.calc('weekly_ai', {
  title: 'AI source traffic, week over week',
  description: 'GA4 users and revenue from sessions whose source is an AI assistant (ChatGPT, Perplexity, Gemini, Claude, Copilot…) per brand, latest week vs the week before.',
  inputs: ['weekly_ai_sources'],
  fn: (weekly_ai_sources) => {
    const weeks = [...new Set(weekly_ai_sources.map((x) => x.week_start))].sort();
    const w1 = weeks[weeks.length - 1], w0 = weeks[weeks.length - 2]; const out = [];
    const brands = WK_BRANDS.filter((b) => weekly_ai_sources.some((x) => x.brand === b));
    for (const brand of brands) {
      const sources = [...new Set(weekly_ai_sources.filter((x) => x.brand === brand && (x.week_start === w1 || x.week_start === w0)).map((x) => x.source))];
      for (const source of sources) {
        const c = weekly_ai_sources.find((x) => x.week_start === w1 && x.brand === brand && x.source === source) || {};
        const p = weekly_ai_sources.find((x) => x.week_start === w0 && x.brand === brand && x.source === source) || {};
        out.push({ brand, source, users: +c.users || 0, prev_users: +p.users || 0, users_wow_pct: SEO.pct(+c.users || 0, +p.users || 0), revenue: +c.revenue || 0, prev_revenue: +p.revenue || 0, revenue_wow_pct: SEO.pct(+c.revenue || 0, +p.revenue || 0) });
      }
    }
    return out.sort((a, b) => WK_BRANDS.indexOf(a.brand) - WK_BRANDS.indexOf(b.brand) || b.users - a.users);
  },
});

// ---------- 6. AI brand ranking
dash.calc('ai_brand_prompts', {
  title: 'Brand prompts with content opportunity',
  description: 'Peec AI brand prompts (all tracked prompts when none is about the brand); visibility change as relative % vs the comparison period. Opportunity: not mentioned → create content to earn a mention; mentioned but not cited → publish a citable page; G2G placed 3rd or lower → strengthen comparison content; visibility down 5+ points → refresh; else holding.',
  inputs: ['ai_src_brand_prompts'],
  fn: (ai_src_brand_prompts) => ai_src_brand_prompts.map((x) => {
    const pos = x.g2g_position === '' || x.g2g_position == null ? null : +x.g2g_position;
    const v = +x.visibility_pct, pv = +x.prev_visibility_pct;
    let o = 'Holding', r = 5, lvl = 'good';
    if (x.g2g_mentioned !== 'yes') { o = 'Not mentioned: create content to earn a mention'; r = 0; lvl = 'bad'; }
    else if (x.g2g_cited !== 'yes') { o = 'Mentioned, not cited: publish a citable page'; r = 1; lvl = 'warn'; }
    else if (pos != null && pos >= 3) { o = 'Named low in answers: strengthen comparison content'; r = 2; lvl = 'warn'; }
    else if (v - pv <= -5) { o = 'Visibility falling: refresh content'; r = 3; lvl = 'warn'; }
    if (x.g2g_mentioned === 'yes' && x.g2g_cited !== 'yes' && pos != null && pos >= 3) { o = 'Mentioned low and not cited: publish a citable comparison page'; }
    return { prompt: x.prompt, prompt_type: x.prompt_type, top_platform: x.top_platform, g2g_mentioned: x.g2g_mentioned, g2g_position: pos, visibility_pct: v, visibility_change: SEO.pct(v, pv), g2g_cited: x.g2g_cited, top_brand: x.top_brand, opportunity: o, opportunity_rank: r, opportunity_level: lvl };
  }).sort((a, b) => a.opportunity_rank - b.opportunity_rank || b.visibility_pct - a.visibility_pct),
});

// ---------- 7. Off-page additions
dash.calc('partner_referral_daily', {
  title: 'Daily partner referral sessions',
  description: 'GA4 sessions with utm_medium=pb (any utm_source), summed over all target URLs per day, current vs comparison period.',
  inputs: ['ga4_partner_referrals_daily'],
  fn: (ga4_partner_referrals_daily) => {
    const P = SEO.period(dash.params()); const by = new Map();
    for (const x of ga4_partner_referrals_daily) { const o = by.get(x.date) || { sessions: 0 }; o.sessions += x.sessions; by.set(x.date, o); }
    return SEO.dailySeries(by, P, ['sessions']);
  },
});
dash.calc('partner_referral_summary', {
  title: 'Referral sessions (utm_medium=pb): total, by target URL, and by target URL + utm_source',
  description: 'GA4 sessions with utm_medium=pb in the selected and comparison periods: in total (key = total), per landing page (key = path) and per landing page + utm_source (key = path, a \\u0001 character, then the source in lower case).',
  inputs: ['ga4_partner_referrals_daily'],
  fn: (ga4_partner_referrals_daily) => {
    const P = SEO.period(dash.params()); const m = new Map([['total', { c: 0, p: 0 }]]);
    const add = (k, w, v) => { const a = m.get(k) || { c: 0, p: 0 }; a[w] += v; m.set(k, a); };
    for (const x of ga4_partner_referrals_daily) {
      let w; if (x.date >= P.s && x.date <= P.e) w = 'c'; else if (x.date >= P.ps && x.date <= P.pe) w = 'p'; else continue;
      if (!x.sessions) continue;
      add('total', w, x.sessions); add(x.landing_page, w, x.sessions); add(x.landing_page + '\u0001' + String(x.source || '').toLowerCase(), w, x.sessions);
    }
    return [...m].map(([key, a]) => ({ key, sessions: a.c, prev_sessions: a.p, change_pct: SEO.pct(a.c, a.p) }));
  },
});
dash.calc('backlink_table', {
  title: 'Backlinks: paid placement sheet (and SEMrush) with team edits and manual additions, plus partner referral sessions',
  description: 'SEMrush backlinks with any fields the team edited applied on top (the SEMrush file itself is unchanged), plus backlinks added by hand; each joined to GA4 utm_medium=pb sessions landing on its target URL with its utm_source (all pb sources when the link has no utm_source) in the selected period. Source = the team’s label, else where the row came from (SEMrush, SEMrush (edited), Manual).',
  inputs: ['semrush_backlinks', 'paid_backlinks', 'backlink_edits', 'manual_backlinks', 'partner_referral_summary'],
  fn: (semrush_backlinks, paid_backlinks, backlink_edits, manual_backlinks, partner_referral_summary) => {
    const ref = new Map((partner_referral_summary || []).map((r) => [r.key, r]));
    const edits = new Map((backlink_edits || []).map((e) => [e.id, e]));
    const F = ['target_url', 'utm_source', 'link_type', 'status', 'acquired', 'placement_url', 'anchor_text', 'notes', 'source'];
    // utm_source: as entered, else read from the target URL's query string.
    const utm = (u) => { const m = /[?&]utm_source=([^&#]+)/i.exec(u || ''); return m ? decodeURIComponent(m[1]) : ''; };
    const path = (u) => String(u || '').replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/)[0] || '/';
    const withRef = (x) => {
      x.utm_source = x.utm_source || utm(x.target_url);
      const r = ref.get(path(x.target_url) + (x.utm_source ? '\u0001' + x.utm_source.toLowerCase() : ''));
      return { ...x, source: x.source || x.origin, referral_sessions: r ? r.sessions : 0, referral_change_pct: r ? r.change_pct : null };
    };
    // Team edits (Edit button) sit on top of the synced row and survive later syncs; Reset removes them.
    const edited = (row, base) => { const e = edits.get(row.link_id); if (e) { for (const f of F) if (e[f] != null && e[f] !== '') row[f] = e[f]; row.edited = true; row.origin = base + ' (edited)'; } return withRef(row); };
    // Paid placement sheet rows. Until SEMrush itself syncs, its bundled sample rows are left out once the sheet is in.
    const paid = (paid_backlinks || []).map((x) => edited({ ...x, sheet_row: +x.sheet_row || null, source: '', origin: 'Paid placement sheet', edited: false }, 'Paid placement sheet'));
    const st = (typeof window !== 'undefined' && window.__syncStatus && window.__syncStatus.sources) || {};
    const semrushLive = !!(st.semrush && (st.semrush.status === 'ok' || st.semrush.end));
    const a = paid.length && !semrushLive ? paid : paid.concat(semrush_backlinks.map((x) => edited({ ...x, utm_source: x.utm_source || '', notes: '', source: '', origin: 'SEMrush', edited: false }, 'SEMrush')));
    const b = (manual_backlinks || []).map((x) => withRef({ link_id: 'M-' + x.id, doc_id: x.id, referring_domain: x.referring_domain, target_url: x.target_url, utm_source: x.utm_source || '', source: x.source || '', link_type: x.link_type, status: x.status, acquired: x.acquired, placement_url: x.placement_url, anchor_text: x.anchor_text, notes: x.notes || '', origin: 'Manual', edited: false }));
    return a.concat(b);
  },
});
dash.calc('product_position_trend', {
  title: 'Weekly average position, top 10 tier-list products per category',
  description: 'Products and URLs from the Final Tier List; per category the top 10 by tier (T1 first), then by last week’s clicks. Position per Thursday–Wednesday week for the last 8 complete weeks = mean DataForSEO rank of the product URL’s Main Keywords that week (src_N = DataForSEO); in weeks without DataForSEO checks, the GSC average position of the URL, impression-weighted (src_N = GSC). Change = first week − latest week (positive = improved).',
  inputs: ['tier_list', 'gsc_page_daily', 'dataforseo_rank_daily', 'main_keyword_assignments'],
  fn: (tier_list, gsc_page_daily, dataforseo_rank_daily, main_keyword_assignments) => {
    let max = ''; for (const x of gsc_page_daily) if (x.clicks || x.impressions) { if (x.date > max) max = x.date; }
    if (!max) return [];
    const dow = new Date(max + 'T00:00:00Z').getUTCDay(); // last complete Thursday–Wednesday week
    const lastWed = SEO.addDays(max, -((dow - 3 + 7) % 7));
    const weeks = []; for (let i = 7; i >= 0; i--) weeks.push(SEO.addDays(lastWed, -6 - 7 * i));
    const first = weeks[0];
    const want = new Set(tier_list.map((t) => t.landing_page));
    const agg = new Map(); // page → week → {w, s, c}
    for (const x of gsc_page_daily) {
      if (!want.has(x.landing_page) || x.date < first || x.date > lastWed) continue;
      const wk = Math.floor(SEO.diffDays(first, x.date) / 7);
      let m = agg.get(x.landing_page); if (!m) { m = Array.from({ length: 8 }, () => ({ w: 0, s: 0, c: 0 })); agg.set(x.landing_page, m); }
      const b = m[wk]; b.c += x.clicks || 0;
      if (x.position != null && x.impressions > 0) { b.w += x.impressions; b.s += x.position * x.impressions; }
    }
    // DataForSEO ranks of each URL's Main Keywords, per week.
    const mk = new Set(main_keyword_assignments.filter((m) => want.has(m.landing_page)).map((m) => m.main_keyword + '\u0001' + m.landing_page));
    const dfs = new Map(); // page → week → {s, n}
    for (const x of dataforseo_rank_daily) {
      if (x.rank == null || x.date < first || x.date > lastWed || !mk.has(x.keyword + '\u0001' + x.landing_page)) continue;
      const wk = Math.floor(SEO.diffDays(first, x.date) / 7);
      let m = dfs.get(x.landing_page); if (!m) { m = Array.from({ length: 8 }, () => ({ s: 0, n: 0 })); dfs.set(x.landing_page, m); }
      m[wk].s += x.rank; m[wk].n++;
    }
    const tierRank = (t) => { const n = parseInt(String(t).replace(/\D/g, ''), 10); return isNaN(n) ? 99 : n; };
    const out = [];
    for (const [cat, rows] of d3.group(tier_list, (t) => t.category)) {
      const list = rows.map((t) => {
        const m = agg.get(t.landing_page); const r = { category: cat, tier: t.tier, product: t.product, landing_url: t.landing_page, weekly_clicks: m ? m[7].c : 0 };
        const dm = dfs.get(t.landing_page);
        for (let i = 0; i < 8; i++) {
          if (dm && dm[i].n) { r['wk_' + (i + 1)] = SEO.r1(dm[i].s / dm[i].n); r['src_' + (i + 1)] = 'DataForSEO'; }
          else { r['wk_' + (i + 1)] = m && m[i].w ? SEO.r1(m[i].s / m[i].w) : null; r['src_' + (i + 1)] = r['wk_' + (i + 1)] == null ? '' : 'GSC'; }
        }
        r.change = r.wk_1 != null && r.wk_8 != null ? SEO.r1(r.wk_1 - r.wk_8) : null;
        return r;
      }).sort((a, b) => tierRank(a.tier) - tierRank(b.tier) || b.weekly_clicks - a.weekly_clicks).slice(0, 10);
      list.forEach((r, i) => out.push({ rank: i + 1, ...r, week_starts: weeks.join(',') }));
    }
    return out;
  },
});

// ---------- 8. Screaming Frog audit
dash.calc('screaming_frog_audit_changes', {
  title: 'Screaming Frog audit with change vs previous crawl',
  description: 'Each audit issue with URLs affected, % of crawled URLs, and change in URLs vs the previous crawl.',
  inputs: ['screaming_frog_audit'],
  fn: (screaming_frog_audit) => {
    const pr = { High: 0, Medium: 1, Low: 2 };
    return screaming_frog_audit.map((x) => ({ category: x.category, issue_name: x.issue_name, issue_type: x.issue_type, issue_priority: x.issue_priority, priority_rank: pr[x.issue_priority] ?? 9, urls: +x.urls, pct_of_total: +x.pct_of_total, change: +x.urls - +x.prev_urls }))
      .sort((a, b) => a.priority_rank - b.priority_rank || b.urls - a.urls);
  },
});
