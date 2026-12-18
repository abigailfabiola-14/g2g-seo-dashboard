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
