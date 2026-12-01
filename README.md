# CICAN BUS

A mobile-first Progressive Web App for Dublin bus stops and public transport information.

Project owner: CICAN GEORGE ALIN  
Website: https://cicangeorgealin.github.io/cican-bus/  
Repository: https://github.com/CicanGeorgeAlin/cican-bus

## Hosting and architecture

**GitHub only. No Cloudflare, no external server and no separate hosting provider.**

The website remains hosted on GitHub Pages. GitHub Actions can periodically fetch the official NTA GTFS-Realtime v2 JSON feed and publish a static JSON snapshot at `data/gtfs-realtime.json`. The workflow runs every five minutes (subject to GitHub Actions scheduling delays) and can also be started manually.

Because GitHub Pages is static hosting, this approach is not a live per-request API. Feed freshness depends on scheduled workflow execution and NTA availability. The interface must show the feed timestamp and must not present stale data as live.

## Existing website

The original interface is preserved: dark mobile-first design, bus-stop search, saved stops, PWA manifest, install prompt, offline app-shell caching and bottom navigation.

The current stop search/favourites are interface groundwork, not yet validated stop lookups. The frontend has not yet been connected to parse the published realtime feed or match it to official stop, route and trip data. Do not claim that arrival predictions are working until that integration and testing are complete.

## One required GitHub secret

In this repository, open Settings → Secrets and variables → Actions and add one repository secret:

- Name: `NTA_API_KEY`
- Value: one of your NTA subscription keys (primary OR secondary).

The key is used only by the GitHub Actions runner. It is not included in website JavaScript or the published JSON file. Never commit the key into the repository.

No Cloudflare account, token, Worker, Wrangler configuration, or Cloudflare secrets are required.

## Feed refresh workflow

Workflow: `.github/workflows/refresh-nta-feed.yml`  
Fetcher: `scripts/fetch_nta_feed.py`  
Published snapshot: `data/gtfs-realtime.json`

The workflow runs every five minutes and supports manual execution from the GitHub Actions tab. It validates that the NTA response is JSON before publishing it. GitHub Pages then serves the resulting static file.

GitHub Actions scheduled runs are best-effort and may be delayed. This design is suitable for a low-cost prototype, but it cannot guarantee second-by-second arrival updates.

## Official NTA resources

- Developer portal: https://developer.nationaltransport.ie/
- GTFS static data: https://www.transportforireland.ie/transitData/Data/GTFS_All.zip
- GTFS-Realtime v2 feed: https://api.nationaltransport.ie/gtfsr/v2/gtfsr?format=json
- Usage policy: https://developer.nationaltransport.ie/usagepolicy

CICAN BUS is an independent project and is not an official Dublin Bus or National Transport Authority app.
