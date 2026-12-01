#!/usr/bin/env python3
"""Fetch the official NTA GTFS-Realtime JSON feed for the static GitHub Pages site."""
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import Request, urlopen

FEED_URL = "https://api.nationaltransport.ie/gtfsr/v2/gtfsr?format=json"
API_KEY = os.environ.get("NTA_API_KEY", "").strip()
OUTPUT = Path("data/gtfs-realtime.json")

if not API_KEY:
    sys.exit("Missing NTA_API_KEY GitHub Actions secret.")

request = Request(
    FEED_URL,
    headers={
        "Accept": "application/json",
        "x-api-key": API_KEY,
        "User-Agent": "CICAN-BUS-GitHub-Action/1.0",
    },
)

try:
    with urlopen(request, timeout=25) as response:
        if response.status != 200:
            sys.exit(f"NTA feed returned HTTP {response.status}.")
        raw = response.read()
    payload = json.loads(raw.decode("utf-8"))
except Exception as exc:
    sys.exit(f"Could not retrieve a valid NTA feed: {type(exc).__name__}: {exc}")

if not isinstance(payload, (dict, list)):
    sys.exit("NTA feed response had an unexpected JSON shape.")

OUTPUT.parent.mkdir(parents=True, exist_ok=True)
document = {
    "source": "National Transport Authority",
    "feed": "GTFS-Realtime v2",
    "fetchedAt": datetime.now(timezone.utc).isoformat(),
    "data": payload,
}
temporary = OUTPUT.with_suffix(".json.tmp")
temporary.write_text(json.dumps(document, separators=(",", ":")), encoding="utf-8")
temporary.replace(OUTPUT)
print(f"Validated NTA JSON feed and updated {OUTPUT} ({len(raw)} bytes).")
