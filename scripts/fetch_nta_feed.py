#!/usr/bin/env python3
"""Build a small, stop-indexed CICAN BUS snapshot from official NTA GTFS data."""
import csv, io, json, os, sys, time, zipfile
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import Request, urlopen

API_KEY = os.environ.get("NTA_API_KEY", "").strip()
if not API_KEY:
    sys.exit("Missing NTA_API_KEY repository secret.")

TRIP_UPDATES_URL = "https://api.nationaltransport.ie/gtfsr/v2/TripUpdates?format=json"
STATIC_URL = "https://www.transportforireland.ie/transitData/Data/GTFS_Realtime.zip"
DATA = Path("data")
STATIC_ZIP = DATA / "gtfs-static.zip"
OUTPUT = DATA / "arrivals.json"

def download(url, headers=None, timeout=60):
    req = Request(url, headers=headers or {"User-Agent": "CICAN-BUS/1.0"})
    with urlopen(req, timeout=timeout) as response:
        if response.status != 200:
            raise RuntimeError(f"HTTP {response.status} from {url}")
        return response.read()

def csv_rows(zf, filename):
    # GTFS archives can contain a folder prefix; find the matching basename.
    name = next((n for n in zf.namelist() if n.rstrip("/").split("/")[-1] == filename), None)
    if not name:
        return []
    raw = zf.read(name).decode("utf-8-sig")
    return list(csv.DictReader(io.StringIO(raw)))

def pick(obj, *names):
    if not isinstance(obj, dict): return None
    for name in names:
        if name in obj: return obj[name]
    return None

def main():
    DATA.mkdir(exist_ok=True)
    # Static GTFS is cached by the workflow and refreshed weekly.
    if not STATIC_ZIP.exists() or STATIC_ZIP.stat().st_size == 0:
        STATIC_ZIP.write_bytes(download(STATIC_URL))
    with zipfile.ZipFile(STATIC_ZIP) as zf:
        stops = {r.get("stop_id",""): r for r in csv_rows(zf, "stops.txt")}
        trips = {r.get("trip_id",""): r for r in csv_rows(zf, "trips.txt")}
        routes = {r.get("route_id",""): r for r in csv_rows(zf, "routes.txt")}
    if not stops or not trips:
        raise RuntimeError("Static GTFS archive is missing stops.txt or trips.txt.")

    # NTA's Azure API Management subscription key is sent in its standard header.
    headers = {
        "Accept": "application/json",
        "Ocp-Apim-Subscription-Key": API_KEY,
        # Keep compatibility with subscriptions provisioned with the legacy/custom header.
        "x-api-key": API_KEY,
        "User-Agent": "CICAN-BUS-GitHub-Action/1.0",
    }
    raw = download(TRIP_UPDATES_URL, headers=headers, timeout=45)
    payload = json.loads(raw.decode("utf-8-sig"))
    entities = pick(payload, "entity", "entities") or []
    if not isinstance(entities, list):
        raise RuntimeError("NTA TripUpdates JSON did not contain an entity list.")

    by_stop = {}
    now = int(time.time())
    for entity in entities:
        update = pick(entity, "tripUpdate", "trip_update")
        if not isinstance(update, dict): continue
        trip = pick(update, "trip") or {}
        trip_id = pick(trip, "tripId", "trip_id")
        trip_info = trips.get(str(trip_id), {})
        route = routes.get(trip_info.get("route_id", ""), {})
        route_name = route.get("route_short_name") or route.get("route_long_name") or ""
        headsign = trip_info.get("trip_headsign") or ""
        stop_updates = pick(update, "stopTimeUpdate", "stop_time_update") or []
        for su in stop_updates:
            stop_id = str(pick(su, "stopId", "stop_id") or "")
            if not stop_id: continue
            stop = stops.get(stop_id)
            if not stop: continue
            arrival = pick(su, "arrival") or {}
            departure = pick(su, "departure") or {}
            epoch = pick(arrival, "time") or pick(departure, "time")
            if epoch is None: continue
            try: epoch = int(epoch)
            except (TypeError, ValueError): continue
            if epoch < now - 120 or epoch > now + 3 * 3600: continue
            item = {
                "stopId": stop_id,
                "stopName": stop.get("stop_name", ""),
                "route": str(route_name),
                "destination": str(headsign),
                "tripId": str(trip_id or ""),
                "arrivalEpoch": epoch,
                "arrivalTime": datetime.fromtimestamp(epoch, timezone.utc).isoformat(),
                "delaySeconds": pick(su, "arrival", "departure") and pick(pick(su, "arrival") or {}, "delay") or None,
                "source": "NTA GTFS-Realtime",
            }
            # NTA stop signs use GTFS stop_code; realtime entities join on stop_id.
            # Publish both identifiers so passengers can search the printed stop number.
            aliases = {stop_id}
            stop_code = str(stop.get("stop_code", "")).strip()
            if stop_code:
                aliases.add(stop_code)
            for alias in aliases:
                by_stop.setdefault(alias, []).append(item)

    for values in by_stop.values():
        values.sort(key=lambda x: x["arrivalEpoch"])
    document = {
        "source": "National Transport Authority",
        "feed": "GTFS-Realtime v2 TripUpdates + GTFS static",
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
        "stopCount": len(by_stop),
        "arrivalsByStop": by_stop,
    }
    tmp = OUTPUT.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(document, separators=(",", ":")), encoding="utf-8")
    tmp.replace(OUTPUT)
    print(f"Published {sum(map(len, by_stop.values()))} arrival updates across {len(by_stop)} stops.")

if __name__ == "__main__":
    try: main()
    except Exception as exc:
        sys.exit(f"CICAN BUS feed refresh failed: {type(exc).__name__}: {exc}")
