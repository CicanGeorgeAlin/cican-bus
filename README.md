# CICAN BUS

**Created by CICAN GEORGE ALIN · Dublin, Ireland**

A map-first Dublin Bus tracker built around the interactive map architecture used by CICAN Dublin. The application is focused exclusively on Dublin Bus vehicles, official bus stops, routes and NTA timetable/arrival information.

**Live website:** https://cicangeorgealin.github.io/cican-bus/

## Map application

The map uses MapLibre GL JS and the same OpenFreeMap Liberty style used by the CICAN Dublin interactive map. The map is the main application surface, with a compact search overlay and a small saved-stops panel.

- The full Dublin map opens first; the interface is designed around the map rather than a long page.
- All valid official Dublin Bus stop coordinates from the published stop index are loaded into a clustered GeoJSON source. Clusters expand as the user zooms in.
- Individual stop markers are highlighted in yellow. Selecting a stop opens its stop number, name and available arrival predictions.
- Recent verified Dublin Bus vehicle positions are loaded into a separate GeoJSON source. Vehicle direction is shown using the reported bearing.
- Selecting a bus shows its vehicle identifier, route and GPS report time.
- The city movement counter is calculated from verified vehicle records whose reported speed is greater than 0.5 m/s. The accompanying GPS count shows how many recent verified positions are available in the feed.
- The map keeps a bounded number of bus features in the visible area to protect mobile performance.
- Device location is optional and is displayed locally on the device only.

The visual direction intentionally follows CICAN Dublin: dark, restrained map styling, minimal overlays, a floating search interface and an information panel that appears when needed. CICAN BUS replaces heritage/archive content with bus stops, bus routes, vehicles and timetables.

## Data architecture — retained

The map redesign does not replace the existing timetable or NTA data pipeline.

- Official NTA GTFS-Realtime v2 TripUpdates endpoint: https://api.nationaltransport.ie/gtfsr/v2/TripUpdates?format=json
- Official NTA Vehicles feed: https://api.nationaltransport.ie/gtfsr/v2/Vehicles?format=json
- Official NTA static GTFS archive: https://www.transportforireland.ie/transitData/Data/GTFS_Realtime.zip
- GitHub Actions fetches and matches realtime trip updates against static GTFS stops, trips and routes.
- Published stop and arrival data is restricted to trips explicitly assigned to Bus Átha Cliath – Dublin Bus in static GTFS. Other operators and trips without a verifiable static match are excluded.
- `data/arrivals.json` contains the official stop directory and stop-indexed arrival predictions.
- `data/vehicles.json` contains recent vehicle positions whose route IDs match the verified Dublin Bus route allowlist.
- The frontend reads both snapshots from the same GitHub Pages origin. The NTA subscription key is never sent to the browser.

The scheduled refresh is every five minutes. The browser checks the published snapshots periodically, but this is not guaranteed second-by-second tracking. GitHub scheduled runs may be delayed. Bus GPS availability and movement detail depend on what the official NTA Vehicles feed supplies.

## Selecting a stop and viewing its timetable

A user can select a stop directly on the map or search by the printed stop number. The same arrival data and prediction logic remain in place. The selected stop opens its timetable information without navigating away from the map.

Route search remains available. It shows upcoming predicted stop arrivals from the same verified arrival index.

## Vehicle positions and future Dublin Bus GPS access

The current vehicle layer uses the official NTA Vehicles feed and filters positions against the Dublin Bus route-ID allowlist. It does not invent or interpolate bus positions.

If Dublin Bus supplies an additional authorised real-time GPS feed or API access in response to the project enquiry, it can be integrated as a separate verified source. The map's vehicle source is deliberately separated from the stop and timetable sources so that an approved feed can be added without rebuilding the application.

A successful feed refresh does not prove that every bus is represented. A missing marker can mean the vehicle is not included in the feed, the position is stale, or its route cannot be verified.

## Required GitHub Actions secret

Repository Settings → Secrets and variables → Actions:

- `NTA_API_KEY`: one NTA-issued subscription token.

The fetcher sends the token in the Azure API Management `Ocp-Apim-Subscription-Key` header and also supplies the legacy `x-api-key` header for compatibility. The key is never written to a public data file or browser code.

## NTA usage limits

NTA's published fair usage policy states each issued token is restricted to one GTFS-Realtime API request every 60 seconds. The workflow waits at least 65 seconds between TripUpdates and Vehicles requests. The five-minute workflow cadence stays below that request frequency. Do not manually spam the workflow.

## Hosting and cost

- Static website hosting: GitHub Pages.
- Data refresh and publishing: GitHub Actions.
- Map renderer: MapLibre GL JS.
- Map style/tiles: OpenFreeMap Liberty style.
- No paid server is required by the website runtime.
- Cloudflare Worker files remain in the repository as legacy optional infrastructure and are not required by the current website.

## Verification notes — 2 December 2026

The latest verified vehicle snapshot previously published 826 recent Dublin Bus GPS positions and rejected 715 stale or unverified records. The corresponding arrival snapshot contained 4,339 official stops and 19,192 arrival predictions. These figures are historical snapshot counts, not guaranteed live counts.

The previous Leaflet map has been replaced by the MapLibre map architecture used in CICAN Dublin. The current deployment must be checked on a real mobile device after publication; repository and Pages build checks do not replace a real Pixel 6 interaction/performance test.
