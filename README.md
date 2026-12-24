# G2G SEO & AI Search Intelligence Dashboard

A standalone version of the dashboard, ready to deploy on Coolify. Every number in it is **sample data** until you replace the files in `public/data/` with real exports.

## What's inside

```
server.js              Node server (no dependencies): serves the dashboard, a small JSON store, /healthz, optional basic auth
Dockerfile             Image for Coolify's Dockerfile build pack
docker-compose.yml     Alternative for Coolify's Docker Compose build pack
public/index.html      The dashboard page (10 tabs)
public/app/            runtime.js (data loading + drawing), core.js, calcs.js, draw.js (the dashboard logic)
public/data/           Sample data files + datasets.json (which file feeds which part of the page)
public/vendor/d3.min.js  d3 v7, served locally
```

Saved filter presets (per browser) and the findings/actions added on the Analysis & Actions tab are stored in `storage/store.json`. Mount a persistent volume on `/app/storage` so they survive redeploys.

## Deploy on Coolify (Dockerfile build pack)

1. Push this folder to a Git repository (GitHub, GitLab, Gitea, …) that your Coolify server can reach.
2. In Coolify: **+ New → Application**, pick the repository and branch.
3. **Build pack: Dockerfile**. Base directory `/` (or the folder this README is in).
4. **Ports Exposes: `3000`**. The server listens on `0.0.0.0:3000`.
5. **Domains**: set the domain you want, e.g. `https://seo.yourdomain.com`.
6. **Environment variables** (recommended, so the dashboard isn't public):
   - `BASIC_AUTH_USER` = a username
   - `BASIC_AUTH_PASSWORD` = a strong password
   - optional `READ_ONLY=true` to stop anyone saving presets, findings or actions
7. **Persistent storage**: add a volume mounted at **`/app/storage`**.
8. **Health check** (optional): path `/healthz`, port `3000`. The image also has its own Docker HEALTHCHECK.
9. Deploy.

### Alternative: Docker Compose build pack

Choose **Docker Compose** as the build pack instead. `docker-compose.yml` already defines the service, port 3000, the `/app/storage` volume and the health check. Set `BASIC_AUTH_USER` / `BASIC_AUTH_PASSWORD` in Coolify's environment variables, and assign the domain to the `dashboard` service.

## Run locally

```bash
node server.js                      # http://localhost:3000
# or
docker compose up --build
```

## Connecting live data: GSC and GA4

The `sync/` scripts pull Google Search Console and GA4 data into `/app/storage/data`, signed in as a real Google account (set up once at `/setup/google`). The dashboard reads those files in place of the sample files of the same name. Nothing needs installing: the scripts use Node only.

### 1. Google Cloud: create an OAuth client (once)
1. In Google Cloud Console, open your project (e.g. `hydron-g2g-seo-dashboard-gsc`).
2. **APIs & Services → Library**: enable **Google Search Console API** and **Google Analytics Data API**.
3. **APIs & Services → OAuth consent screen** (Google Auth Platform → Branding / Audience): app name e.g. "G2G SEO Dashboard", your email as support and developer contact.
   - **User type / Audience: Internal** if the project belongs to your company's Google Workspace organisation (best: no expiry, no warnings).
   - If only **External** is possible: after setup, set **Publishing status → In production**. Left in "Testing", Google ends the sign-in after 7 days and the sync stops. Users then see an "unverified app" notice once; click **Advanced → Go to … (unsafe)** to continue.
4. **APIs & Services → Credentials → + Create credentials → OAuth client ID** → type **Web application**.
   - **Authorized redirect URIs**: `https://<your-dashboard-domain>/setup/google/callback`
   - Create, then copy the **Client ID** and **Client secret**.

### 2. Coolify environment variables
| Variable | Value |
|---|---|
| `GOOGLE_OAUTH_CLIENT_ID` | From step 1.4 |
| `GOOGLE_OAUTH_CLIENT_SECRET` | From step 1.4 (mark as secret) |
| `GOOGLE_SETUP_KEY` | Any long random password you choose; it protects the setup page |
| `PUBLIC_URL` | `https://<your-dashboard-domain>` (no trailing slash) |
| `GSC_SITE_URL` | `sc-domain:g2g.com` for a Domain property, or the exact URL-prefix property, e.g. `https://www.g2g.com/` |
| `SITE_ORIGIN` | `https://www.g2g.com` |
| `GA4_PROPERTY_ID` | The numeric property ID (GA4 → Admin → Property details) |

Redeploy after adding them.

Optional: `SYNC_HISTORY_DAYS` (default 486, about 16 months, GSC's limit), `SYNC_REFRESH_DAYS` (7), `GSC_TOP_QUERIES_PER_PAGE` (50), `GA4_TOP_LANDING_PAGES` (300), `GA4_REVENUE_METRIC` (`totalRevenue`; or `purchaseRevenue`), `GA4_ORGANIC_CHANNEL` (`Organic Search`), `GA4_CHANNEL_DIMENSION` (`sessionDefaultChannelGroup`; set `sessionPrimaryChannelGroup` to match GA4's Traffic acquisition report when the property has its own primary channel group), `PARTNER_MEDIUM` (`pb`; referral sessions are downloaded per landing page and utm_source), `PARTNER_SOURCE` (empty = every utm_source), `GSC_LAG_DAYS` (2), `GSC_DATA_STATE` (`final`; set `all` with `GSC_LAG_DAYS=1` to include GSC's fresh, not-yet-final days, which the next syncs correct), `GA4_LAG_DAYS` (1). The dashboard's date picker ends at the latest day both GSC and GA4 have (`final` GSC data is about 2–3 days behind). After changing a GA4 or GSC setting, run **Full re-download** once.

### 3. Sign in with the team Google account
Open `https://<your-dashboard-domain>/setup/google?key=<GOOGLE_SETUP_KEY>` and click **Sign in with Google**. Use an account that can already see the GSC property and the GA4 property (any user role is enough; it only reads). Allow both permissions. The page then shows the signed-in account; click **Run sync now** for the first download.

The sign-in is stored only on the server (`/app/storage/google_oauth.json`, never served). **Disconnect** on the same page deletes it. If that person loses access to GSC/GA4 or leaves, sign in again with another account.

(A Google service account also works instead of steps 1–3: set `GOOGLE_SERVICE_ACCOUNT_JSON_BASE64` and add its email to GSC and GA4.)

### 4. Priority pages and Main Keywords
The sync fetches GSC data for the URLs in `public/data/main_keyword_assignments.csv` (paths like `/categories/...`), and for each URL its Main Keywords plus its top queries. **Replace the sample rows with your real URLs and keywords before the first sync.**

### 5. Daily sync
- Built in: the dashboard syncs itself every day at **06:00 Asia/Jakarta**, and once after a redeploy if the last sync is more than a day old. No Coolify Scheduled Task is needed.
  - The Weekly Snapshot is not part of it: it updates only when you click **Refresh data** on its tab.
  - Other times: `SYNC_DAILY_AT=06:00,18:00` (comma-separated). Other time zone: `SYNC_TIMEZONE=Europe/London`. Off: `SYNC_DAILY_AT=off`.
  - Only one sync runs at a time; a second one (from **Run sync now**, **Refresh data** or a Coolify task) stops with "Another sync is already running".
- The first full download can also be started from the setup page (**Run sync now**); it takes several minutes. Its log is shown there.
- Later runs only refresh the last 7 days. To re-download everything: `node sync/run-all.js --full`. One source only: `node sync/run-all.js gsc` or `ga4`.

What it writes: `site_daily.csv` (GSC clicks/impressions/position + GA4 organic revenue), `gsc_page_daily.json`, `gsc_query_page_daily.json`, `ga4_landing_revenue_daily.json` (top landing pages + query string), `ga4_partner_referrals_daily.json` (utm partner / pb sessions), and `_sync.json` (status and date range, shown under the dashboard title).

## Final Tier List (Google Sheets)

The sync reads the **Final Tier List** tab of the SEO workbook on every run, with the Google account signed in at `/setup/google`. It writes `tier_list.csv` (Tier, Category, Product, URL, Keywords) and `main_keyword_assignments.csv` (one row per Main Keyword; the Keywords cell is split at commas and lower-cased). When the tab is updated each month, the next sync picks it up. If the sheet can't be read, the last copy stays in use.

The tab is found by its header row: the row that has a **URL** and a **Keywords** column (column order doesn't matter; Tier, Category, Product, Accronym/Acronym and Source are read when present). Rows without a URL, or with a URL on another site, are skipped and listed in the sync log.

Setup:
1. Google Cloud → APIs & Services → Library → enable **Google Sheets API**.
2. Coolify environment variables: `TIER_LIST_SHEET_ID` = the ID from the sheet's address (the part between `/d/` and `/edit`); optional `TIER_LIST_TAB` (default `Final Tier List`). Redeploy.
3. On `/setup/google`: **Disconnect**, then **Sign in with Google** again and allow Google Sheets (read-only) as well. The signed-in account must be able to open the sheet.

What uses it: Keypages (▸ dropdown and Main Keywords only for tier-list URLs), Keyword Rankings (Main Keywords are always included), DataForSEO (checks every Main Keyword), and the Off-page position trend (categories, products and URLs).

Size limits: Keypages keeps the top `KEYPAGES_MAX_PAGES` (default 1000) `/categories/` URLs by clicks (`/offer/` excluded; change with `GSC_PAGE_INCLUDE` / `GSC_PAGE_EXCLUDE`) plus every tier-list URL. Keyword Rankings keeps the top `KEYWORDS_MAX_PAIRS` (default 1000) keyword + URL pairs by clicks over the last 90 days plus every Main Keyword. `GSC_PARALLEL` (4) sets how many URLs are fetched at once.

## Connecting DataForSEO (average position)

`sync/dataforseo.js` checks Google's ranking for each Main Keyword with the DataForSEO SERP API: Tier 1 keywords every day, the others once every 7 days (`DATAFORSEO_DAILY_TIERS`, default `T1`; `DATAFORSEO_OTHER_EVERY_DAYS`, default 7). It uses the DataForSEO SERP API (Google Organic, standard queue) and records the rank of every g2g result in the top 100, with the URL that ranks. It runs as part of `node sync/run-all.js`: the checks are queued first, GSC and GA4 download while DataForSEO works, then the results are collected (usually within 5–20 minutes; any still queued are collected on the next run).

DataForSEO has no stored daily history for your keywords, so the rank history starts on the first run. Until a keyword has DataForSEO checks in a period, the dashboard shows its GSC average position instead, marked “GSC”. When the selected period ends on the latest day, checks made after it (up to today) are included, so the latest ranks show straight away.

### Rank history in Google Sheets
Every check is also added as a row to a Google Sheet, **G2G DataForSEO Rank History** (tab *Rank History*): date, keyword, tier, category, product, assigned URL, ranked URL, rank (blank when g2g isn't in the top N), device, location, depth. The sync creates the sheet in the signed-in account's Google Drive on its first run (with the history collected so far) and shows its link on `/setup/google`; share it from Drive. It uses the Google Sheets API you already enabled; it needs a fresh sign-in on `/setup/google` (Disconnect, then Sign in, and allow "See, edit, create and delete only the specific Google Drive files you use with this app"). If writing fails, the dashboard data is still saved and the rows are retried on the next run. Turn it off with `RANK_HISTORY_SHEET=off`; rename with `RANK_HISTORY_TITLE`.

Coolify environment variables:

| Variable | Value |
|---|---|
| `DATAFORSEO_LOGIN` | API login from app.dataforseo.com → **API Access** (usually your account email) |
| `DATAFORSEO_PASSWORD` | The **API password** shown on that page (not your website password) |

Optional: `DATAFORSEO_LOCATION_CODE` (2840 = United States), `DATAFORSEO_LANGUAGE_CODE` (`en`), `DATAFORSEO_DEVICE` (`desktop` or `mobile`), `DATAFORSEO_DEPTH` (100 results), `DATAFORSEO_PRIORITY` (1 = standard; 2 = faster, costs double), `DATAFORSEO_WAIT_MINUTES` (20), `DATAFORSEO_TOP_GSC_QUERIES_PER_PAGE` (0; set e.g. 10 to also track each priority page's top GSC queries).

Cost: each check with depth 100 is 10 SERP pages, about $0.006 in the standard queue. With the current Final Tier List (105 Tier 1 keywords daily, 204 others weekly, about 4,080 checks a month) that is about $24.50 a month at depth 100, $12.25 at depth 50. The sync log shows your balance and each run's cost. Run only DataForSEO: `node sync/run-all.js dataforseo`.

## Connecting Peec AI (AI Visibility)

`sync/peec.js` reads the Peec AI Customer API (`https://api.peec.ai/customer/v1`) once a day as part of `node sync/run-all.js`. It reads the Customer API with an API key (plans with API access; app.peec.ai → **Company → API Keys**, company admins only, read-only is enough) or, without one, Peec's MCP server with an MCP key.

Coolify environment variables:

| Variable | Value |
|---|---|
| `PEEC_API_KEY` | The API key (keep it only in Coolify) |
| `PEEC_MCP_KEY` | Instead of an API key, on plans that can't create one: an MCP key from app.peec.ai → **Account → MCP**. The sync then reads the same data through Peec's MCP server (`https://api.peec.ai/mcp`). Paste the key only, without "Bearer". The key acts as your Peec user, so it sees the projects you can see |
| `PEEC_PROJECT_ID` | Only needed when the key sees more than one project: the project ID (`or_…`). The sync log lists them if it's missing |

Optional: `PEEC_HISTORY_DAYS` (120), `PEEC_BRAND_PROMPT_TAG` (name of the Peec tag that marks brand prompts; without it, prompts containing your brand name count as brand prompts), `PEEC_OWN_DOMAINS` (extra own domains, e.g. `g2g.com`, if your brand in Peec has none).

What it downloads (daily, so every figure follows the selected period): brands (yours is the one marked as your own brand in Peec), AI platforms (model channels), prompts with topics and tags, and the Brands, URLs and Domains reports. What the AI Visibility tab shows from it:
- Visibility = chats that mention the brand ÷ all chats; position = average place in the answer (1 = named first); sentiment 0–100; share of voice = the brand's mentions ÷ all tracked brands' mentions.
- Citations = times your g2g.com pages were cited as a source. Competitor citations come from their domains in Peec.
- SEO Ranking vs AI Visibility: each prompt's landing page is your URL cited most for it, and its keyword is that URL's Main Keyword sharing most words with the prompt.
- When the selected period ends on the latest day, Peec AI data up to today is included.
The AI referral traffic KPI is GA4 sessions whose session source matches `GA4_AI_SOURCE_REGEX` (default: chatgpt, openai, perplexity, gemini.google, copilot, claude.ai, meta.ai, grok, deepseek, mistral, you.com, phind), downloaded by the GA4 sync into `ga4_ai_referrals_daily.json`. The Performance matrix and Top rankings use Peec AI's topics and prompt tags. The Weekly Snapshot AI table still uses sample data. Run only Peec AI: `node sync/run-all.js peec`.

## Weekly Snapshot (tab 10)

Thursday–Wednesday weeks, the latest complete one against the week before, synced daily (and on **Refresh data**) by `sync/snapshot.js`:

- **KPI cards and 13-week charts:** GSC organic clicks with a country filter and GA4 organic revenue (`GA4_ORGANIC_CHANNEL`) by `countryId`, per brand and market. Countries come from `SNAPSHOT_MARKETS` (default `US,ID`).
- **Brands:** G2G (`GSC_SITE_URL`, `GA4_PROPERTY_ID`) and OffGamers when `OFFGAMERS_GSC_SITE_URL` and/or `OFFGAMERS_GA4_PROPERTY_ID` are set. The signed-in Google account needs access to both OffGamers properties.
- **Top focus products per service:** G2G = every Final Tier List product by category; most competitive keyword = its Main Keyword with the best US rank that week (DataForSEO, else GSC average position). OffGamers = the `OG_Final Tier List` tab of the same sheet (`OG_TIER_LIST_TAB`; columns Tier, Category, Product Name, URL); most competitive keyword = the product page's US query with the most impressions that week, rank = its GSC average position.
- **Market filter** (All / Main / Secondary market) = groups of tier-list categories. Main and Secondary KPIs and charts count only the tier-list product pages of those categories (URL path, locale prefix and sub-pages such as /offer/… folded in). Defaults: G2G main = Gift Cards, Top Up, Software & Apps (Account), Platform Engagement; G2G secondary = Accounts, Item, Skin, Game Coins, Boosting; OffGamers main = Payment Card, Games, Gift Cards, Software Category, Software, Telco. Override with comma lists in `SNAPSHOT_MAIN_G2G`, `SNAPSHOT_SECONDARY_G2G`, `SNAPSHOT_MAIN_OFFGAMERS`, `SNAPSHOT_SECONDARY_OFFGAMERS`.
- **AI Source:** GA4 users and revenue from AI assistant sources (`GA4_AI_SOURCE_REGEX`), last two weeks.

Buttons (standalone site only):
- **Create Report Page** stores a frozen copy of the snapshot at `/reports/<week>-<month>-<year>`. Report pages open **without signing in** (anyone with the link), carry no scripts and are not indexed. They are listed under *Published reports*, where they can be opened or deleted. Files live in `storage/reports/`.
- **Refresh data** re-runs only the Weekly Snapshot sync (about a minute), then reloads the page.
- **Download PDF** prints the snapshot (choose "Save as PDF").

## Paid placement sheet (Off-page › Backlink monitoring)

Set `PAID_BACKLINK_SHEET_ID` in Coolify to the sheet's ID, or paste its whole link (the tab in the link's `#gid=` is used). Optional `PAID_BACKLINK_TAB` picks a tab by name; otherwise the linked tab, else the first tab. It is read with the signed-in Google account (no new permission), daily with the other sources; run only this part with `node sync/run-all.js paidlinks`.

Columns are matched by header name: Title, Keyword, Site, Provider Email, Sub Date, Post Date, Link, Product Page (others are ignored). Month rows ("March 2026") and subtotal rows are skipped; a Keyword row starts a new campaign and its Keyword and Product Page carry down to the rows below.

| Dashboard | From the sheet |
|---|---|
| Referring domain | Site (or the Link's domain when Site has no domain) |
| Target URL / utm_source | Product Page, without / from its `?utm_source=` |
| Anchor text | Keyword |
| Status | Live = Link is a URL; Cancelled = Provider says deleted; otherwise Pending |
| Acquired | Post Date |
| Placement URL | Link |
| Notes | only free text typed in the Post Date or Link cell |
| Link type | **Purpose** column (M), e.g. Organic Recovery; a "Link Type" column also works. Like Keyword, a value on a campaign's first row carries down, a row's own value wins |

Edit on the dashboard saves on top of the sheet row and survives later syncs; "Reset to Paid placement sheet" removes the edit. The sheet itself is never changed. Until SEMrush is synced, its sample rows are hidden once the sheet is in.

## External factors (Google updates + SEO News & Keyword Radar)

The Overview's **External Factors & Search Industry Insights** table is filled by the daily sync from two sources:

1. **Google Search Status Dashboard** (`https://status.search.google.com/incidents.json`, public, no key): core, spam and other ranking updates plus Search incidents (crawling, indexing, serving) from the last 2 years. When Google posts a release days after it started ("Released … on December 2"), the start date is taken from that text.
2. **SEO News & Keyword Radar sheet** (read with the signed-in Google account, no new permission needed): the radar's week cells in the tab with sheetId 0, i.e. cells starting with CONFIRMED / LIKELY / RUMOURED / MONITOR / ONGOING / PREP. They become "Game news · <status>", with the announced date and link taken from the cell's "Source:" note. Team-written cells are not shown. The game is column A (blank cells take the game above); the week comes from the row of date ranges ("4 - 10 Jan 2027").

Optional Coolify variables:
- `RADAR_SHEET_ID`: the radar spreadsheet (default `16c0VFUcR6eAVM0F2tJbU193prQG9IRTkiDHIlKdiBQg`); `RADAR_SHEET_GID` (default `0`).
- `EVENTS_GOOGLE_STATUS=0` turns the Google feed off; `EVENTS_GOOGLE_DAYS` (default `730`).

If one source fails, its last good copy is kept. Run only this part with `node sync/run-all.js events`.

## Replacing the sample data

`public/data/datasets.json` maps each dataset id the page reads to a file. To go live with real numbers, replace a file **keeping the same column names** (and, for the three large `.json` files, the same layout: `start`, `days`, and one array per series). Redeploy, or mount `public/data` as a volume and overwrite the files in place.

| File | Should come from |
|---|---|
| site_daily.csv | GSC (clicks, impressions by date) + GA4 organic revenue |
| dataforseo_rank_daily.json | DataForSEO SERP API (Google Organic): daily rank_group of the g2g.com result for each tracked keyword, with the ranked URL. Feeds Avg. Position on Overview, Keypages and Keyword Rankings |
| gsc_page_daily.json, gsc_query_page_daily.json | GSC Search Analytics API (page; query + page) |
| ga4_landing_revenue_daily.json | GA4: Landing page + query string, totalRevenue, Organic Search |
| ga4_partner_referrals_daily.json | GA4: sessions where source = partner and medium = pb, by landing page |
| main_keyword_assignments.csv | Your manually maintained Main Keyword sheet |
| semrush_*.csv | SEMrush (keyword volume, backlinks, referring domains) |
| peec_ai_*.csv | Peec AI (platforms, prompts, citations, weekly visibility, brand matrix, brand prompts) |
| screaming_frog_*.csv, technical_*.csv | Screaming Frog exports and your issue register |
| gsc_health.csv | GSC reports (indexing, CWV, sitemaps, …) |
| weekly_*.csv, product_position_weekly.csv | Your existing weekly snapshot pipeline (Thu–Wed weeks) |
| external_events.csv, seo_findings.csv, seo_actions.csv | Maintained by the team |

A scheduled job (cron on the server, or a Coolify Scheduled Task) can write fresh exports into `public/data/` daily.

## Notes

- The **Run audit / refresh** button reloads `screaming_frog_audit.csv`. It does not start a crawl. To crawl on demand you'd run the Screaming Frog CLI on a machine with a licence and write its export to that file.
- Anyone who can open the dashboard (past basic auth) can add findings and actions; there are no per-user roles.
- **Download PDF** on the Weekly Snapshot tab opens the browser's print dialog with only that tab; choose "Save as PDF".
- Backlink edits and manually added backlinks are stored in `storage/store.json`, separate from the SEMrush file.
- Filter presets are tied to the browser (a random id in local storage), not to a login.

### Technical SEO notes
- The KPI "Non-indexable /categories/ URLs" counts crawled URLs matching `https://www.g2g.com/categories/<slug>` (optionally with a trailing slash): no `/offer/` or other sub-paths and no `?` parameters, whose Indexability is Non-Indexable. It reads the `non_indexable_category_urls` column of `screaming_frog_crawls.csv` (sample data until Screaming Frog is connected).
- Edits made with the Edit buttons on the Technical issue register and the SEO Action Tracker are saved in `storage/` (`data/team/technical_edits`, `data/team/action_edits`) and applied on top of the source files, which stay unchanged.
