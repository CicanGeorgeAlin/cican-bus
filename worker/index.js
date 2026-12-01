const NTA_FEED_URL = "https://api.nationaltransport.ie/gtfsr/v2/gtfsr?format=json";
const ALLOWED_ORIGINS = new Set([
  "https://cicangeorgealin.github.io",
  "http://localhost:8000",
  "http://127.0.0.1:8000"
]);

function cors(origin) {
  const allowed = ALLOWED_ORIGINS.has(origin);
  return {
    "Access-Control-Allow-Origin": allowed ? origin : "https://cicangeorgealin.github.io",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Accept, Content-Type",
    "Vary": "Origin",
    "X-Content-Type-Options": "nosniff"
  };
}

function json(data, status, origin, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...cors(origin),
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extra
    }
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors(origin) });
    }
    if (request.method !== "GET") {
      return json({ error: "Method not allowed" }, 405, origin, { Allow: "GET, OPTIONS" });
    }
    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      return json({ error: "Origin not allowed" }, 403, origin);
    }

    if (url.pathname === "/api/health") {
      return json({
        service: "CICAN BUS API",
        status: "online",
        ntaKeyConfigured: Boolean(env.NTA_API_KEY),
        feed: "NTA GTFS-Realtime v2",
        cacheWindowSeconds: 60
      }, 200, origin);
    }

    if (url.pathname !== "/api/feed") {
      return json({ error: "Not found" }, 404, origin);
    }

    if (!env.NTA_API_KEY) {
      return json({ error: "NTA API secret is not configured on this Worker" }, 503, origin);
    }

    const id = env.FEED_CACHE.idFromName("global-nta-gtfs-realtime-feed");
    const stub = env.FEED_CACHE.get(id);
    return stub.fetch("https://feed-cache.internal/feed", {
      method: "GET",
      headers: {
        "X-Internal-NTA-Key": env.NTA_API_KEY,
        "Origin": origin
      }
    });
  }
};

export class FeedCache {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.cache = null;
    this.refreshing = null;
    this.ready = state.blockConcurrencyWhile(async () => {
      this.cache = await state.storage.get("feed-cache") || null;
    });
  }

  async fetch(request) {
    await this.ready;
    const origin = request.headers.get("Origin") || "";
    const now = Date.now();

    if (this.cache && now - this.cache.fetchedAt < 60000) {
      return this.response(this.cache, origin, true);
    }

    if (!this.refreshing) {
      this.refreshing = this.refresh(request).finally(() => {
        this.refreshing = null;
      });
    }

    try {
      const result = await this.refreshing;
      return this.response(result, origin, false);
    } catch (error) {
      if (this.cache) {
        return this.response(this.cache, origin, true, true);
      }
      return new Response(JSON.stringify({
        error: "NTA feed request failed",
        detail: error instanceof Error ? error.message : "Unknown upstream error"
      }), {
        status: 502,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          ...cors(origin)
        }
      });
    }
  }

  async refresh(request) {
    const key = request.headers.get("X-Internal-NTA-Key");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);

    try {
      const upstream = await fetch(NTA_FEED_URL, {
        method: "GET",
        headers: {
          "Accept": "application/json",
          "x-api-key": key
        },
        signal: controller.signal
      });

      if (!upstream.ok) {
        const status = upstream.status;
        throw new Error(status === 401 || status === 403
          ? "NTA rejected the API key (HTTP " + status + ")"
          : "NTA returned HTTP " + status);
      }

      const text = await upstream.text();
      let payload;
      try {
        payload = JSON.parse(text);
      } catch {
        throw new Error("NTA returned data that was not valid JSON");
      }

      const record = {
        fetchedAt: Date.now(),
        payload
      };
      this.cache = record;
      await this.state.storage.put("feed-cache", record);
      return record;
    } finally {
      clearTimeout(timeout);
    }
  }

  response(record, origin, fromCache, stale = false) {
    return new Response(JSON.stringify({
      source: "National Transport Authority",
      feed: "GTFS-Realtime v2",
      fetchedAt: new Date(record.fetchedAt).toISOString(),
      cacheAgeSeconds: Math.max(0, Math.floor((Date.now() - record.fetchedAt) / 1000)),
      cached: fromCache,
      stale,
      data: record.payload
    }), {
      status: 200,
      headers: {
        ...cors(origin),
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=15"
      }
    });
  }
}
