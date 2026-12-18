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

The `sync/` scripts pull Google Search Console and GA4 data into `/app/storage/data`. The dashboard reads those files in place of the sample files of the same name. Nothing needs installing: the scripts use Node only.

### 1. Google Cloud (once)
1. In Google Cloud Console, create a project (or use an existing one).
2. **APIs & Services → Library**: enable **Google Search Console API** and **Google Analytics Data API**.
3. **IAM & Admin → Service Accounts → Create service account** (no roles needed). Open it → **Keys → Add key → JSON**. A `.json` file downloads.
4. Copy the service account's email (`…@….iam.gserviceaccount.com`).

### 2. Give the service account access
- **GSC**: Search Console → your property → **Settings → Users and permissions → Add user** → the service account email, permission **Restricted**.
- **GA4**: Admin → **Property access management** → **+ → Add users** → the service account email, role **Viewer**. Note the **Property ID** (Admin → Property details).

### 3. Coolify environment variables
| Variable | Value |
|---|---|
| `GOOGLE_SERVICE_ACCOUNT_JSON_BASE64` | The JSON key, base64-encoded on one line. Mac/Linux: `base64 -i key.json \| tr -d '\n'` · Windows PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("key.json"))` |
| `GSC_SITE_URL` | `sc-domain:g2g.com` for a Domain property, or `https://www.g2g.com/` for a URL-prefix property (exactly as shown in GSC) |
| `SITE_ORIGIN` | `https://www.g2g.com` |
| `GA4_PROPERTY_ID` | The numeric property ID, e.g. `123456789` |

Optional: `SYNC_HISTORY_DAYS` (default 486, about 16 months, GSC's limit), `SYNC_REFRESH_DAYS` (7), `GSC_TOP_QUERIES_PER_PAGE` (50), `GA4_TOP_LANDING_PAGES` (300), `GA4_ORGANIC_CHANNEL` (`Organic Search`), `GA4_REVENUE_METRIC` (`totalRevenue`), `PARTNER_SOURCE` (`partner`), `PARTNER_MEDIUM` (`pb`), `GSC_LAG_DAYS` (2), `GA4_LAG_DAYS` (1).

Mark the key variable as a secret / not shown in build logs. Redeploy after adding variables.

### 4. Priority pages and Main Keywords
The sync fetches GSC data for the URLs in `public/data/main_keyword_assignments.csv` (paths like `/categories/...`), and for each URL its Main Keywords plus its top queries. **Replace the sample rows with your real URLs and keywords before the first sync.**

### 5. First sync, then daily
- Coolify → the application → **Scheduled Tasks → + Add**:
  - Name: `Sync GSC + GA4`
  - Command: `node sync/run-all.js`
  - Frequency: `0 6 * * *` (06:00 server time daily)
  - Timeout: `1800`
- Click **Execute Now** once for the first run (it downloads ~16 months, so allow up to 30 minutes) and read the output.
- Later runs only refresh the last 7 days. To re-download everything: `node sync/run-all.js --full`. One source only: `node sync/run-all.js gsc` or `ga4`.

What it writes: `site_daily.csv` (GSC clicks/impressions/position + GA4 organic revenue), `gsc_page_daily.json`, `gsc_query_page_daily.json`, `ga4_landing_revenue_daily.json` (top landing pages + query string), `ga4_partner_referrals_daily.json` (utm partner / pb sessions), and `_sync.json` (status and date range, shown under the dashboard title).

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
