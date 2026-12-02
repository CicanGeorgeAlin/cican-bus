/**
 * CICAN BUS secure NTA gateway.
 * NTA subscription key is stored only as a Cloudflare Worker secret.
 * Public endpoints are read-only and restricted by CORS to the CICAN BUS site.
 */
const SITE_ORIGIN = "https://cicangeorgealin.github.io";
const NTA_BASE = "https://api.nationaltransport.ie/gtfsr/v2";
const FEEDS = {
  "/api/vehicles": "Vehicles",
  "/api/trip-updates": "TripUpdates"
};
const CACHE_SECONDS = 60;

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": SITE_ORIGIN,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}
function json(body, status, origin, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders(origin),
      ...extra
    }
  });
}
function validOrigin(request) {
  const origin = request.headers.get("Origin");
  return !origin || origin === SITE_ORIGIN;
}
function cacheRequest(url) {
  return new Request(url.toString(), { method: "GET" });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    if (request.method === "OPTIONS") {
      if (!validOrigin(request)) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (request.method !== "GET") return json({ error: "Method not allowed" }, 405, origin);
    if (!validOrigin(request)) return json({ error: "Origin not allowed" }, 403, origin);

    if (url.pathname === "/health") {
      return json({
        ok: true,
        service: "CICAN BUS NTA gateway",
        configured: Boolean(env.NTA_API_KEY),
        feeds: Object.keys(FEEDS),
        cacheSeconds: CACHE_SECONDS,
        checkedAt: new Date().toISOString()
      }, env.NTA_API_KEY ? 200 : 503, origin);
    }

    const feedName = FEEDS[url.pathname];
    if (!feedName) return json({ error: "Not found" }, 404, origin);
    if (!env.NTA_API_KEY) return json({ error: "NTA gateway is not configured" }, 503, origin);

    const upstreamUrl = new URL(NTA_BASE + "/" + feedName);
    upstreamUrl.searchParams.set("format", "json");
    const cacheKey = cacheRequest(upstreamUrl);
    const cache = caches.default;

    try {
      const cached = await cache.match(cacheKey);
      if (cached) {
        const headers = new Headers(cached.headers);
        headers.set("X-CICAN-Cache", "HIT");
        headers.set("Access-Control-Allow-Origin", SITE_ORIGIN);
        headers.set("Vary", "Origin");
        return new Response(cached.body, { status: cached.status, headers });
      }

      const upstream = await fetch(upstreamUrl.toString(), {
        method: "GET",
        headers: {
          "Accept": "application/json",
          "Ocp-Apim-Subscription-Key": env.NTA_API_KEY,
          "x-api-key": env.NTA_API_KEY,
          "User-Agent": "CICAN-BUS/1.0"
        },
        cf: { cacheTtl: CACHE_SECONDS, cacheEverything: true }
      });
      if (!upstream.ok) {
        return json({
          error: "NTA upstream request failed",
          upstreamStatus: upstream.status,
          feed: feedName,
          checkedAt: new Date().toISOString()
        }, 502, origin, { "Retry-After": "60" });
      }

      const payload = await upstream.json();
      if (!payload || !Array.isArray(payload.entity)) {
        return json({ error: "NTA returned an unexpected GTFS-Realtime response", feed: feedName }, 502, origin);
      }

      const fetchedAt = new Date().toISOString();
      const responseBody = JSON.stringify({
        source: "National Transport Authority",
        feed: feedName,
        fetchedAt,
        headerTimestamp: payload.header?.timestamp || null,
        entityCount: payload.entity.length,
        data: payload
      });
      const response = new Response(responseBody, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "public, max-age=10, s-maxage=60",
          "X-CICAN-Cache": "MISS",
          "X-CICAN-Feed": feedName,
          ...corsHeaders(origin)
        }
      });
      ctx.waitUntil(cache.put(cacheKey, response.clone()));
      return response;
    } catch (error) {
      return json({
        error: "Unable to retrieve NTA realtime feed",
        feed: feedName,
        checkedAt: new Date().toISOString()
      }, 502, origin);
    }
  }
};
