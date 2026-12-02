# CICAN BUS

Mobile-first Dublin bus arrival companion. Website hosting and automation use GitHub Pages and GitHub Actions only. No Cloudflare or paid backend.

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
