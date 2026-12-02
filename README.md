# CICAN BUS

Mobile-first Dublin bus arrival companion. Static website hosting uses GitHub Pages; the secure read-only NTA realtime gateway uses a Cloudflare Worker Free deployment. The project is designed to avoid paid infrastructure.

## Data architecture
- Official NTA GTFS-Realtime v2 TripUpdates endpoint: https://api.nationaltransport.ie/gtfsr/v2/TripUpdates?format=json
- Official NTA static GTFS archive: https://www.transportforireland.ie/transitData/Data/GTFS_Realtime.zip
- GitHub Actions fetches and matches realtime trip updates against static GTFS stops, trips and routes.
- The published stop directory and arrival predictions are restricted to trips explicitly assigned to Bus Átha Cliath – Dublin Bus in static GTFS. Other operators and trips without a verifiable static match are excluded.
- The generated `data/arrivals.json` is published with GitHub Pages. The frontend searches this index by the printed stop number.
- Scheduled refresh is every five minutes. This is a snapshot, not second-by-second live data. GitHub scheduled runs may be delayed.

## Required secret
Repository Settings → Secrets and variables → Actions:
- `NTA_API_KEY`: one NTA-issued subscription token.

The fetcher sends the token in the Azure API Management `Ocp-Apim-Subscription-Key` header and also supplies the legacy `x-api-key` header for compatibility. The key is never written to the public data file or browser code.

## NTA usage limits
NTA's published fair usage policy states each issued token is restricted to one GTFS-Realtime API request every 60 seconds. The five-minute workflow cadence stays below that request frequency. Do not manually spam the workflow.

## Important
The app displays only realtime stop updates present in the official feed for verified Dublin Bus trips. No result can mean the stop has no active realtime prediction in the feed, or that the static GTFS identifiers need checking. Regional operators and unknown/unmatched trips are not presented as Dublin Bus. The app does not invent scheduled times or arrival estimates.


## Secure realtime gateway (Cloudflare Workers Free)

The website now has a Leaflet vehicle map and a secure gateway client. The gateway source is in `worker/index.js`; it proxies only the allow-listed NTA v2 `Vehicles` and `TripUpdates` feeds. The NTA subscription key is read from the Cloudflare Worker secret `NTA_API_KEY` and is never sent to the browser. The gateway caches each upstream feed for 60 seconds to respect NTA fair-use limits; the website may poll the gateway more frequently but receives the cached snapshot until it expires.

### One-time Cloudflare setup
1. Create/sign in to a Cloudflare account and stay on the Workers Free plan. Current published Free limits include 100,000 Worker requests/day and 10 ms CPU per request; usage is subject to Cloudflare's terms and can change.
2. In Cloudflare, create an API token with Account / Workers Scripts / Edit permission and the account read permission required by Wrangler. Do not use a Global API Key.
3. In the GitHub repository, add Actions secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` under Settings → Secrets and variables → Actions.
4. Deploy the Worker by running the **Deploy CICAN BUS Cloudflare Worker** workflow (Actions → select workflow → Run workflow), or push a change under `worker/`.
5. The deployment workflow transfers the existing GitHub Actions secret `NTA_API_KEY` into Cloudflare as an encrypted Worker secret. The key is not printed or embedded in the site. If that GitHub secret is absent, add it under Settings → Secrets and variables → Actions first.
6. Copy the Worker `workers.dev` URL shown in Cloudflare. Set that URL as the value of `window.CICAN_BUS_API_BASE` in `api-config.js`, keeping the quotes, then commit the file.
7. Test `<worker-url>/health`. It should return `ok: true` and `configured: true`. Then test `/api/vehicles` and `/api/trip-updates` from the CICAN BUS website.

### Current implementation boundaries
- The Worker currently exposes the official NTA v2 vehicle-position and trip-update feeds. It does not fabricate vehicle locations or arrivals.
- The map plots GPS positions actually present in the NTA VehiclePositions feed. It currently displays the NTA feed's vehicles without claiming every marker is a Dublin Bus vehicle; operator matching against the static GTFS data is the next validation step.
- The existing arrival board still uses the verified, stop-indexed GitHub snapshot. The live TripUpdates feed is connected and retrieved by the website, but live stop-by-stop prediction reconciliation against static GTFS is a follow-on step before replacing the existing arrival source.
- Vehicle data can be absent, delayed or unavailable at source. A map with no markers is not proof that no buses are operating.
- The public Worker is read-only and CORS-restricted to the GitHub Pages origin. CORS is not authentication; the endpoints contain public transport data, not secrets. Keep the NTA key only in Worker Secrets.
- No Cloudflare account, token, NTA secret or Worker deployment can be created from this repository connection. The account-owner setup steps above are required before the live gateway can connect.


## Verification status (2 December 2026)
- Cloudflare `/health` was verified by the project owner with `ok: true` and `configured: true`.
- Both NTA realtime gateway endpoints were opened successfully by the project owner. The observed test responses contained 96 vehicle entities and 326 trip-update entities; these counts are snapshots and are not guaranteed current totals.
- The current committed `data/arrivals.json` snapshot reports `arrivalCount: 0`, `matchedTripCount: 0`, and `unmatchedTripCount: 115`. Therefore, the stop arrival board must not be described as fully operational yet. The Dublin Bus static-GTFS-to-realtime trip matching pipeline needs investigation before passenger arrival estimates can be trusted.
- The map intentionally describes its points as NTA-wide vehicle positions until operator/route matching is verified. It filters out positions older than five minutes and does not invent GPS coordinates.
