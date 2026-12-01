# CICAN BUS

A mobile-first Progressive Web App for Dublin bus stops and real-time public transport information.

Project owner: CICAN GEORGE ALIN  
Website: https://cicangeorgealin.github.io/cican-bus/  
Repository: https://github.com/CicanGeorgeAlin/cican-bus

## Existing website

The original CICAN BUS interface is preserved: dark mobile-first design, bus-stop search, saved stops, PWA manifest, install prompt, offline app-shell caching and bottom navigation.

The original stop search/favourites are interface groundwork; they are not yet validated stop lookups and do not display live arrivals until the NTA feed and static GTFS join are completed.

## NTA realtime backend — first implementation committed

A secure Cloudflare Worker has now been added under worker/ and configured in wrangler.toml. It is designed to:

- Request the consolidated NTA GTFS-Realtime v2 JSON feed.
- Authenticate with the x-api-key header.
- Read NTA_API_KEY only from a Cloudflare Worker secret.
- Share and serialize feed refreshes using a Durable Object.
- Cache one response for 60 seconds to respect NTA fair-use limits.
- Expose /api/health and /api/feed endpoints to the CICAN website.

The browser does not receive the NTA key. The frontend is not yet displaying realtime arrivals; the authenticated feed response must first be tested and its JSON entity format joined to the current static GTFS stops/routes/trips.

See worker/README.md for deployment and secret setup.

## Required deployment secrets

In GitHub repository Settings → Secrets and variables → Actions, add:

- CLOUDFLARE_API_TOKEN — scoped token with Workers Scripts edit permission.
- CLOUDFLARE_ACCOUNT_ID — Cloudflare account ID.

On the Cloudflare Worker, configure the secret:

- Name: NTA_API_KEY
- Value: one NTA subscription key (primary OR secondary; either is sufficient).

Never commit keys to this repository or paste them into chat. Do not put an API key in the variable-name field.

## Official NTA resources

- Developer portal: https://developer.nationaltransport.ie/
- GTFS static data: https://www.transportforireland.ie/transitData/Data/GTFS_All.zip
- GTFS-Realtime v2 feed: https://api.nationaltransport.ie/gtfsr/v2/gtfsr?format=json
- Usage policy: https://developer.nationaltransport.ie/usagepolicy

NTA realtime access requires a developer subscription. The Worker currently uses a shared 60-second cache as a conservative polling interval. We will verify the exact production subscription quota and any response throttling headers before setting the final refresh cadence. Public-facing apps must attribute NTA, link to the source and state that data is provided as-is and may contain errors.

CICAN BUS is an independent project and is not an official Dublin Bus or National Transport Authority app.
