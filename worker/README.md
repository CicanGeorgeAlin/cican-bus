# CICAN BUS — NTA realtime gateway

This Cloudflare Worker is deployed from this repository by GitHub Actions.

## Runtime design

- One consolidated NTA GTFS-Realtime v2 JSON request.
- Upstream URL: https://api.nationaltransport.ie/gtfsr/v2/gtfsr?format=json
- Authentication header: x-api-key.
- The NTA key is read only from the Cloudflare Worker secret NTA_API_KEY.
- A single named Durable Object stores the shared feed and serializes refreshes.
- A fresh feed is reused for 60 seconds as a conservative starting point. Confirm the production subscription's current quota and throttling headers before changing this cadence.
- Browser access is restricted to the CICAN GitHub Pages origin (plus localhost development origins).

## Endpoints

- GET /api/health — safe status information; never returns the API key.
- GET /api/feed — cached NTA GTFS-Realtime JSON envelope, including fetch timestamp and cache age.

## Required Cloudflare secret

Create a Worker secret named NTA_API_KEY. Its value is one of the two NTA subscription keys. Primary and secondary are alternate credentials; only one active key is required. Do not put either key in GitHub files, browser JavaScript, or chat messages.

## GitHub Actions secrets

In the cican-bus repository, add:

- CLOUDFLARE_API_TOKEN — a scoped Cloudflare token with permission to edit Workers Scripts for this account.
- CLOUDFLARE_ACCOUNT_ID — the Cloudflare account ID.

The workflow deploys the Worker named cican-bus-radar-api from wrangler.toml whenever Worker source/configuration changes on main.

## Notes

The frontend is not yet consuming the live JSON payload. Before presenting arrival times, the GTFS-Realtime JSON entity structure must be checked against a real authenticated response and joined to the current static GTFS schedule/stops data. Never invent locations, routes, or predicted arrival times.
