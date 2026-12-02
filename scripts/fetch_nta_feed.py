#!/usr/bin/env python3
"""Build verified stop arrivals and recent Dublin Bus GPS snapshots from official NTA GTFS-Realtime + static GTFS.

Vehicle positions are published separately so the map can discard stale coordinates
without ever interpolating or inventing a bus location.
"""
import csv, io, json, os, sys, time, zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

API_KEY = os.environ.get("NTA_API_KEY", "").strip()
if not API_KEY:
    sys.exit("Missing NTA_API_KEY repository secret.")

TRIP_UPDATES_URL = "https://api.nationaltransport.ie/gtfsr/v2/TripUpdates?format=json"
STATIC_URL = "https://www.transportforireland.ie/transitData/Data/GTFS_Realtime.zip"
DATA = Path("data")
STATIC_ZIP = DATA / "gtfs-static.zip"
OUTPUT = DATA / "arrivals.json"
LOCAL_TZ = ZoneInfo("Europe/Dublin")
VEHICLE_POSITION_MAX_AGE_SECONDS = 300

def download(url, headers=None, timeout=60, retries=4):
    """Fetch official feeds with bounded backoff for temporary NTA rate limits."""
    req = Request(url, headers=headers or {"User-Agent": "CICAN-BUS/1.0"})
    for attempt in range(retries + 1):
        try:
            with urlopen(req, timeout=timeout) as response:
                if response.status != 200:
                    raise RuntimeError(f"HTTP {response.status} from {url}")
                return response.read()
        except Exception as exc:
            status = getattr(exc, "code", None)
            if status != 429 or attempt >= retries:
                raise
            retry_after = getattr(exc, "headers", {}).get("Retry-After")
            try:
                wait = min(90, max(10, int(retry_after)))
            except (TypeError, ValueError):
                wait = min(90, 15 * (attempt + 1))
            print(f"NTA rate limit (HTTP 429); retry {attempt + 1}/{retries} in {wait}s.", flush=True)
            time.sleep(wait)
    raise RuntimeError(f"Unable to download {url} after retries")

def csv_rows(zf, filename):
    name = next((n for n in zf.namelist() if n.rstrip("/").split("/")[-1] == filename), None)
    if not name:
        return []
    raw = zf.read(name).decode("utf-8-sig")
    return list(csv.DictReader(io.StringIO(raw)))

def main():
    DATA.mkdir(exist_ok=True)
    # Refresh the static timetable once per UTC day. The workflow supplies
    # REFRESH_STATIC_GTFS on a daily cache miss; this avoids stale stop/trip IDs
    # without downloading the archive on every five-minute realtime run.
    refresh_static = os.environ.get("REFRESH_STATIC_GTFS", "").lower() == "true"
    if refresh_static or not STATIC_ZIP.exists() or STATIC_ZIP.stat().st_size == 0:
        print("Downloading the latest official static GTFS timetable...")
        STATIC_ZIP.write_bytes(download(STATIC_URL))
    with zipfile.ZipFile(STATIC_ZIP) as zf:
        stop_rows = csv_rows(zf, "stops.txt")
        trip_rows = csv_rows(zf, "trips.txt")
        route_rows = csv_rows(zf, "routes.txt")
        agency_rows = csv_rows(zf, "agency.txt")
        time_rows = csv_rows(zf, "stop_times.txt")
        calendar_rows = csv_rows(zf, "calendar.txt")
        calendar_date_rows = csv_rows(zf, "calendar_dates.txt")
    stops = {r.get("stop_id", ""): r for r in stop_rows if r.get("stop_id")}
    trips = {r.get("trip_id", ""): r for r in trip_rows if r.get("trip_id")}
    routes = {r.get("route_id", ""): r for r in route_rows if r.get("route_id")}
    agencies = {r.get("agency_id", ""): r for r in agency_rows if r.get("agency_id")}
    if not stops or not trips or not time_rows:
        raise RuntimeError("Static GTFS must contain stops.txt, trips.txt, routes.txt and stop_times.txt.")

    # CICAN BUS is a Dublin Bus companion, not a directory for every TFI operator.
    # Only include stops served by trips whose static GTFS route is explicitly
    # assigned to Bus Atha Cliath / Dublin Bus. Unknown operators are excluded.
    def is_dublin_bus(agency_name):
        name = str(agency_name or "").casefold()
        return "dublin bus" in name or "bus átha cliath" in name

    dublin_bus_trip_ids = set()
    for trip_id, trip_row in trips.items():
        route = routes.get(str(trip_row.get("route_id", "")), {})
        agency_id = str(route.get("agency_id") or "")
        agency_name = agencies.get(agency_id, {}).get("agency_name", "")
        if is_dublin_bus(agency_name):
            dublin_bus_trip_ids.add(trip_id)

    dublin_bus_stop_ids = set()
    for row in time_rows:
        if row.get("trip_id") in dublin_bus_trip_ids and row.get("stop_id") in stops:
            dublin_bus_stop_ids.add(row["stop_id"])
    print(f"STATIC_DIAGNOSTICS agencies={len(agency_rows)} routes={len(route_rows)} trips={len(trips)} stops={len(stops)} stop_times={len(time_rows)}")
    print("STATIC_AGENCIES " + json.dumps([{"agency_id": a.get("agency_id"), "agency_name": a.get("agency_name")} for a in agency_rows[:30]], ensure_ascii=False))
    print("STATIC_ROUTE_AGENCIES " + json.dumps(sorted({(str(r.get("agency_id") or ""), str(agencies.get(str(r.get("agency_id") or ""), {}).get("agency_name") or "")) for r in route_rows})[:30], ensure_ascii=False))
    print("STATIC_TRIP_ID_SAMPLES " + json.dumps(list(trips.keys())[:12]))
    # NTA publishes an operator reference because operators can be split across
    # multiple individual GTFS archives. Inspect the official Dublin Bus entries
    # rather than assuming the combined realtime-operator archive is complete.
    operator_dublin_trip_ids = set()
    try:
        operator_csv = download("https://www.transportforireland.ie/transitData/Data/GTFS%20Operator%20Files.csv")
        operator_rows = list(csv.DictReader(io.StringIO(operator_csv.decode("utf-8-sig"))))
        db_operator_rows = [row for row in operator_rows if "dublin bus" in json.dumps(row, ensure_ascii=False).casefold() or "bus átha cliath" in json.dumps(row, ensure_ascii=False).casefold()]
        print("NTA_DUBLIN_BUS_OPERATOR_FEEDS " + json.dumps(db_operator_rows[:30], ensure_ascii=False))
        # Verify the operator-specific official archive against the live feed.
        operator_url = "https://www.transportforireland.ie/transitData/Data/GTFS_Dublin_Bus.zip"
        operator_zip_bytes = download(operator_url, timeout=90)
        with zipfile.ZipFile(io.BytesIO(operator_zip_bytes)) as operator_zip:
            operator_trips = csv_rows(operator_zip, "trips.txt")
            operator_routes = csv_rows(operator_zip, "routes.txt")
            operator_agencies = csv_rows(operator_zip, "agency.txt")
        operator_trip_ids = {row.get("trip_id", "") for row in operator_trips if row.get("trip_id")}
        operator_route_map = {row.get("route_id", ""): row for row in operator_routes}
        operator_agency_map = {row.get("agency_id", ""): row for row in operator_agencies}
        operator_trip_ids = {
            row.get("trip_id", "") for row in operator_trips
            if is_dublin_bus(operator_agency_map.get(
                str(operator_route_map.get(str(row.get("route_id", "")), {}).get("agency_id") or ""), {}
            ).get("agency_name", ""))
        }
        operator_dublin_trip_ids = operator_trip_ids
        print("DUBLIN_BUS_ARCHIVE_DIAGNOSTICS " + json.dumps({
            "trip_count": len(operator_trip_ids),
            "agency_rows": operator_agencies,
            "sample_trip_ids": list(sorted(operator_trip_ids))[:10],
        }, ensure_ascii=False))
    except Exception as exc:
        print("NTA_OPERATOR_REFERENCE_ERROR " + str(exc))
    if not dublin_bus_trip_ids or not dublin_bus_stop_ids:
        raise RuntimeError("Static GTFS did not identify any verified Dublin Bus trips and stops.")

    # Timetable lookup: realtime updates commonly provide a delay, not an absolute epoch.
    scheduled = {}
    for row in time_rows:
        try:
            scheduled[(row.get("trip_id", ""), int(row.get("stop_sequence", "-1")))] = row.get("arrival_time") or row.get("departure_time") or ""
        except ValueError:
            continue

    headers = {
        "Accept": "application/json",
        "Ocp-Apim-Subscription-Key": API_KEY,
        "x-api-key": API_KEY,
        "User-Agent": "CICAN-BUS-GitHub-Action/1.0",
    }
    raw = download(TRIP_UPDATES_URL, headers=headers, timeout=45)
    payload = json.loads(raw.decode("utf-8-sig"))
    entities = payload.get("entity", []) if isinstance(payload, dict) else []
    if not isinstance(entities, list):
        raise RuntimeError("NTA TripUpdates JSON did not contain an entity list.")
    if not entities:
        raise RuntimeError("NTA TripUpdates returned zero entities; preserving the previous published snapshot.")
    realtime_trip_ids = [str((((e.get("trip_update") or e.get("tripUpdate") or {}).get("trip") or {}).get("trip_id") or "")) for e in entities]
    # Diagnose whether unmatched Dublin Bus trip IDs still carry route IDs
    # that identify a Dublin Bus route in the current static archive.
    dublin_bus_route_ids = {
        route_id for route_id, route_row in routes.items()
        if is_dublin_bus(agencies.get(str(route_row.get("agency_id") or ""), {}).get("agency_name", ""))
    }
    realtime_route_counts = {}
    realtime_dublin_route_samples = []
    realtime_unmatched_samples = []
    for entity in entities:
        update = entity.get("trip_update") or entity.get("tripUpdate") or {}
        trip = update.get("trip") or {}
        route_id = str(trip.get("route_id") or trip.get("routeId") or "")
        trip_id = str(trip.get("trip_id") or trip.get("tripId") or "")
        if route_id:
            realtime_route_counts[route_id] = realtime_route_counts.get(route_id, 0) + 1
        if route_id in dublin_bus_route_ids and trip_id not in trips:
            realtime_dublin_route_samples.append({
                "trip_id": trip_id, "route_id": route_id,
                "start_date": trip.get("start_date") or trip.get("startDate"),
                "start_time": trip.get("start_time") or trip.get("startTime"),
                "schedule_relationship": trip.get("schedule_relationship") or trip.get("scheduleRelationship"),
            })
        if len(realtime_unmatched_samples) < 12 and trip_id not in trips:
            realtime_unmatched_samples.append({
                "trip_id": trip_id, "route_id": route_id,
                "start_date": trip.get("start_date") or trip.get("startDate"),
                "start_time": trip.get("start_time") or trip.get("startTime"),
            })
    print("STATIC_DUBLIN_BUS_ROUTES " + json.dumps([
        {"route_id": rid, "short_name": routes[rid].get("route_short_name"), "long_name": routes[rid].get("route_long_name")}
        for rid in sorted(dublin_bus_route_ids)[:40]
    ], ensure_ascii=False))
    print("REALTIME_ROUTE_ID_SAMPLES " + json.dumps(sorted(realtime_route_counts.items(), key=lambda x: -x[1])[:40]))
    print("REALTIME_DUBLIN_ROUTE_UNMATCHED_SAMPLES " + json.dumps(realtime_dublin_route_samples[:20], ensure_ascii=False))
    print("REALTIME_UNMATCHED_TRIP_SAMPLES " + json.dumps(realtime_unmatched_samples, ensure_ascii=False))
    # Candidate bridge: realtime trip IDs can rotate independently while route IDs
    # remain stable. Compare route + advertised start_time to the first scheduled
    # departure of each static trip; this is diagnostic only until uniqueness is proven.
    first_departure_by_trip = {}
    for row in time_rows:
        tid = str(row.get("trip_id") or "")
        if tid not in dublin_bus_trip_ids:
            continue
        try:
            seq = int(row.get("stop_sequence", "-1"))
        except (TypeError, ValueError):
            seq = -1
        current = first_departure_by_trip.get(tid)
        if current is None or seq < current[0]:
            first_departure_by_trip[tid] = (seq, row.get("departure_time") or row.get("arrival_time") or "")
    static_by_route_start = {}
    for tid, (seq, clock) in first_departure_by_trip.items():
        route_id = str(trips.get(tid, {}).get("route_id") or "")
        if route_id and clock:
            static_by_route_start.setdefault((route_id, clock), []).append(tid)
    candidate_counts = {}
    candidate_examples = []
    for entity in entities:
        update = entity.get("trip_update") or entity.get("tripUpdate") or {}
        trip = update.get("trip") or {}
        route_id = str(trip.get("route_id") or trip.get("routeId") or "")
        start_time = str(trip.get("start_time") or trip.get("startTime") or "")
        trip_id = str(trip.get("trip_id") or trip.get("tripId") or "")
        if route_id not in dublin_bus_route_ids or trip_id in trips:
            continue
        count = len(static_by_route_start.get((route_id, start_time), []))
        candidate_counts[str(count)] = candidate_counts.get(str(count), 0) + 1
        if len(candidate_examples) < 20:
            candidate_examples.append({
                "realtime_trip_id": trip_id, "route_id": route_id,
                "start_date": trip.get("start_date") or trip.get("startDate"),
                "start_time": start_time, "static_candidate_count": count,
                "static_candidates": static_by_route_start.get((route_id, start_time), [])[:5],
            })
    print("REALTIME_ROUTE_START_CANDIDATE_COUNTS " + json.dumps(candidate_counts))
    print("REALTIME_ROUTE_START_CANDIDATE_SAMPLES " + json.dumps(candidate_examples, ensure_ascii=False))
    # Check whether the generated numeric trip key is stable across feed versions.
    static_by_suffix_route = {}
    for tid in dublin_bus_trip_ids:
        route_id = str(trips.get(tid, {}).get("route_id") or "")
        suffix = tid.rsplit("_", 1)[-1]
        if route_id and suffix:
            static_by_suffix_route.setdefault((route_id, suffix), []).append(tid)
    suffix_counts = {}
    suffix_examples = []
    for entity in entities:
        update = entity.get("trip_update") or entity.get("tripUpdate") or {}
        trip = update.get("trip") or {}
        route_id = str(trip.get("route_id") or trip.get("routeId") or "")
        realtime_id = str(trip.get("trip_id") or trip.get("tripId") or "")
        if route_id not in dublin_bus_route_ids or realtime_id in trips:
            continue
        suffix = realtime_id.rsplit("_", 1)[-1]
        candidates = static_by_suffix_route.get((route_id, suffix), [])
        count = len(candidates)
        suffix_counts[str(count)] = suffix_counts.get(str(count), 0) + 1
        if len(suffix_examples) < 30:
            suffix_examples.append({
                "realtime_trip_id": realtime_id, "route_id": route_id,
                "start_date": trip.get("start_date") or trip.get("startDate"),
                "start_time": trip.get("start_time") or trip.get("startTime"),
                "suffix_candidate_count": count, "static_candidates": candidates[:5],
            })
    print("REALTIME_SUFFIX_ROUTE_CANDIDATE_COUNTS " + json.dumps(suffix_counts))
    print("REALTIME_SUFFIX_ROUTE_CANDIDATE_SAMPLES " + json.dumps(suffix_examples, ensure_ascii=False))
    calendar_by_service = {str(row.get("service_id") or ""): row for row in calendar_rows}
    exceptions_by_service_date = {}
    for row in calendar_date_rows:
        exceptions_by_service_date[(str(row.get("service_id") or ""), str(row.get("date") or ""))] = str(row.get("exception_type") or "")
    def service_active(service_id, yyyymmdd):
        exception = exceptions_by_service_date.get((service_id, yyyymmdd))
        if exception == "1":
            return True
        if exception == "2":
            return False
        row = calendar_by_service.get(service_id)
        if not row:
            return False
        try:
            day = datetime.strptime(yyyymmdd, "%Y%m%d").date()
            start = datetime.strptime(row.get("start_date", ""), "%Y%m%d").date()
            end = datetime.strptime(row.get("end_date", ""), "%Y%m%d").date()
            weekday = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")[day.weekday()]
            return start <= day <= end and row.get(weekday) == "1"
        except ValueError:
            return False
    # Publish the full-day timetable as small stop-indexed chunks. A single
    # 100+ MB JSON file is rejected by GitHub; each chunk stays comfortably below
    # GitHub's per-file limit and the manifest maps each stop to its chunk.
    service_day = datetime.now(LOCAL_TZ).date()
    service_day_key = service_day.strftime("%Y%m%d")
    service_day_start = datetime.combine(service_day, datetime.min.time(), tzinfo=LOCAL_TZ)
    timetable_dir = DATA / "timetables"
    timetable_dir.mkdir(exist_ok=True)
    timetable_manifest_path = DATA / "timetables.json"
    existing_manifest = {}
    if timetable_manifest_path.exists():
        try:
            existing_manifest = json.loads(timetable_manifest_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            existing_manifest = {}
    existing_chunks = existing_manifest.get("chunks", [])
    if existing_manifest.get("serviceDate") == service_day.isoformat() and existing_chunks and all((timetable_dir / name).is_file() for name in existing_chunks):
        print(f"Official full-day timetable already built for {service_day.isoformat()}; reusing {len(existing_chunks)} chunks.")
    else:
        timetable_by_stop = {}
        for row in time_rows:
            trip_id = str(row.get("trip_id") or "")
            if trip_id not in dublin_bus_trip_ids:
                continue
            trip_info = trips.get(trip_id, {})
            if not service_active(str(trip_info.get("service_id") or ""), service_day_key):
                continue
            stop_id = str(row.get("stop_id") or "")
            stop = stops.get(stop_id)
            if not stop or stop_id not in dublin_bus_stop_ids:
                continue
            clock = str(row.get("departure_time") or row.get("arrival_time") or "")
            try:
                hours, minutes, seconds = [int(part) for part in clock.split(":")]
                departure_epoch = int((service_day_start + timedelta(hours=hours, minutes=minutes, seconds=seconds)).timestamp())
            except (ValueError, TypeError):
                continue
            route_id = str(trip_info.get("route_id") or "")
            route = routes.get(route_id, {})
            agency_id = str(route.get("agency_id") or "")
            timetable_by_stop.setdefault(stop_id, []).append({
                "stopId": stop_id,
                "route": str(route.get("route_short_name") or route.get("route_long_name") or route_id),
                "routeId": route_id,
                "destination": str(trip_info.get("trip_headsign") or ""),
                "operator": str(agencies.get(agency_id, {}).get("agency_name") or "Bus Átha Cliath – Dublin Bus"),
                "tripId": trip_id,
                "arrivalEpoch": departure_epoch,
                "source": "Official Dublin Bus GTFS scheduled timetable",
            })
        for departures in timetable_by_stop.values():
            departures.sort(key=lambda item: item["arrivalEpoch"])
        # Use fixed-size stop chunks so no individual static asset approaches 100 MB.
        chunk_size = 180
        stop_ids = sorted(timetable_by_stop)
        chunk_names = []
        stop_to_chunk = {}
        for chunk_index in range(0, len(stop_ids), chunk_size):
            name = f"timetable-{chunk_index // chunk_size:03d}.json"
            chunk_names.append(name)
            subset = {stop_id: timetable_by_stop[stop_id] for stop_id in stop_ids[chunk_index:chunk_index + chunk_size]}
            chunk_path = timetable_dir / name
            tmp_chunk = chunk_path.with_suffix(".json.tmp")
            tmp_chunk.write_text(json.dumps({"timetablesByStop": subset}, separators=(",", ":")), encoding="utf-8")
            tmp_chunk.replace(chunk_path)
            for stop_id in subset:
                stop_to_chunk[stop_id] = name
        # Remove obsolete chunks left by a previous timetable build.
        for old_chunk in timetable_dir.glob("timetable-*.json"):
            if old_chunk.name not in chunk_names:
                old_chunk.unlink()
        timetable_document = {
            "source": "National Transport Authority static GTFS timetable",
            "serviceDate": service_day.isoformat(),
            "timezone": "Europe/Dublin",
            "fetchedAt": datetime.now(timezone.utc).isoformat(),
            "operatorScope": "Bus Átha Cliath – Dublin Bus only",
            "stopCount": len(timetable_by_stop),
            "departureCount": sum(len(items) for items in timetable_by_stop.values()),
            "chunks": chunk_names,
            "chunkByStop": stop_to_chunk,
        }
        tmp_manifest = timetable_manifest_path.with_suffix(".json.tmp")
        tmp_manifest.write_text(json.dumps(timetable_document, separators=(",", ":")), encoding="utf-8")
        tmp_manifest.replace(timetable_manifest_path)
        print(f"Published full-day official timetable: {timetable_document['departureCount']} departures across {timetable_document['stopCount']} stops in {len(chunk_names)} chunks for {service_day.isoformat()}.")

    active_suffix_counts = {}
    active_suffix_examples = []
    for entity in entities:
        update = entity.get("trip_update") or entity.get("tripUpdate") or {}
        trip = update.get("trip") or {}
        route_id = str(trip.get("route_id") or trip.get("routeId") or "")
        realtime_id = str(trip.get("trip_id") or trip.get("tripId") or "")
        start_date = str(trip.get("start_date") or trip.get("startDate") or "")
        if route_id not in dublin_bus_route_ids or realtime_id in trips:
            continue
        suffix = realtime_id.rsplit("_", 1)[-1]
        candidates = static_by_suffix_route.get((route_id, suffix), [])
        active = [tid for tid in candidates if service_active(str(trips.get(tid, {}).get("service_id") or ""), start_date)]
        count = len(active)
        active_suffix_counts[str(count)] = active_suffix_counts.get(str(count), 0) + 1
        if len(active_suffix_examples) < 30:
            active_suffix_examples.append({
                "realtime_trip_id": realtime_id, "route_id": route_id,
                "start_date": start_date, "active_candidate_count": count,
                "active_candidates": [{
                    "trip_id": tid, "service_id": trips.get(tid, {}).get("service_id")
                } for tid in active],
            })
    print("REALTIME_ACTIVE_SUFFIX_ROUTE_COUNTS " + json.dumps(active_suffix_counts))
    print("REALTIME_ACTIVE_SUFFIX_ROUTE_SAMPLES " + json.dumps(active_suffix_examples, ensure_ascii=False))
    print("REALTIME_TRIP_ID_SAMPLES " + json.dumps(realtime_trip_ids[:20]))
    exact_matches = [trip_id for trip_id in realtime_trip_ids if trip_id in trips]
    print("REALTIME_TRIP_ID_MATCHES " + str(len(exact_matches)))
    print("REALTIME_DUBLIN_BUS_ARCHIVE_MATCHES " + str(sum(1 for trip_id in realtime_trip_ids if trip_id in operator_dublin_trip_ids)))
    matched_by_agency = {}
    for matched_id in exact_matches:
        matched_trip = trips[matched_id]
        matched_route = routes.get(str(matched_trip.get("route_id", "")), {})
        matched_agency_id = str(matched_route.get("agency_id") or "")
        matched_agency_name = agencies.get(matched_agency_id, {}).get("agency_name", "Unknown")
        matched_by_agency[matched_agency_name] = matched_by_agency.get(matched_agency_name, 0) + 1
    print("REALTIME_MATCHES_BY_AGENCY " + json.dumps(matched_by_agency, ensure_ascii=False))
    db_matches = [trip_id for trip_id in exact_matches if trip_id in dublin_bus_trip_ids]
    print("REALTIME_DUBLIN_BUS_MATCHES " + str(len(db_matches)))
    for entity in entities:
        update = entity.get("trip_update") or entity.get("tripUpdate") or {}
        trip = update.get("trip") or {}
        trip_id = str(trip.get("trip_id") or trip.get("tripId") or "")
        if trip_id in db_matches:
            stop_updates = update.get("stop_time_update") or update.get("stopTimeUpdate") or []
            print("DUBLIN_BUS_SAMPLE " + json.dumps({
                "trip_id": trip_id,
                "route_id": trip.get("route_id") or trip.get("routeId"),
                "start_date": trip.get("start_date") or trip.get("startDate"),
                "stop_update_count": len(stop_updates),
                "first_stop_update": stop_updates[0] if stop_updates else None,
            }, ensure_ascii=False))
            break

    def resolve_dublin_bus_trip(trip_descriptor):
        """Resolve only a uniquely active static Dublin Bus trip."""
        realtime_id = str(trip_descriptor.get("trip_id") or trip_descriptor.get("tripId") or "")
        if realtime_id in dublin_bus_trip_ids:
            return realtime_id
        route_id = str(trip_descriptor.get("route_id") or trip_descriptor.get("routeId") or "")
        start_date = str(trip_descriptor.get("start_date") or trip_descriptor.get("startDate") or "")
        if route_id not in dublin_bus_route_ids or not start_date or "_" not in realtime_id:
            return None
        suffix = realtime_id.rsplit("_", 1)[-1]
        candidates = static_by_suffix_route.get((route_id, suffix), [])
        active = [tid for tid in candidates if service_active(str(trips.get(tid, {}).get("service_id") or ""), start_date)]
        return active[0] if len(active) == 1 else None

    now = int(time.time())
    by_stop = {}
    stops_by_code = {}
    for stop_id in sorted(dublin_bus_stop_ids):
        stop = stops.get(stop_id)
        if not stop:
            continue
        stop_code = str(stop.get("stop_code", "")).strip()
        record = {"stopId": stop_id, "stopCode": stop_code, "name": stop.get("stop_name", ""), "lat": float(stop.get("stop_lat") or 0), "lon": float(stop.get("stop_lon") or 0)}
        stops_by_code[stop_id] = record
        if stop_code:
            stops_by_code[stop_code] = record
    matched_trip_count = 0
    unmatched_trip_count = 0

    for entity in entities:
        update = entity.get("trip_update") or entity.get("tripUpdate")
        if not isinstance(update, dict):
            continue
        trip = update.get("trip") or {}
        trip_id = str(trip.get("trip_id") or trip.get("tripId") or "")
        static_trip_id = resolve_dublin_bus_trip(trip)
        trip_info = trips.get(static_trip_id or "", {})
        if not trip_info:
            unmatched_trip_count += 1
            continue
        matched_trip_count += 1

        route_id = str(trip.get("route_id") or trip.get("routeId") or trip_info.get("route_id") or "")
        route = routes.get(route_id, {})
        route_name = route.get("route_short_name") or route.get("route_long_name") or route_id
        agency_id = str(route.get("agency_id") or "")
        operator_name = agencies.get(agency_id, {}).get("agency_name") or "Transport operator unavailable"
        route_type = route.get("route_type", "")
        headsign = trip_info.get("trip_headsign") or ""
        start_date = str(trip.get("start_date") or "")
        stop_updates = update.get("stop_time_update") or update.get("stopTimeUpdate") or []

        for su in stop_updates:
            stop_id = str(su.get("stop_id") or su.get("stopId") or "")
            stop = stops.get(stop_id)
            if not stop:
                continue

            sequence = su.get("stop_sequence", su.get("stopSequence"))
            try:
                sequence = int(sequence)
            except (TypeError, ValueError):
                sequence = -1

            arrival = su.get("arrival") or {}
            departure = su.get("departure") or {}
            absolute = arrival.get("time") or departure.get("time")
            delay = arrival.get("delay")
            if delay is None:
                delay = departure.get("delay")

            epoch = None
            if absolute is not None:
                try:
                    epoch = int(absolute)
                except (TypeError, ValueError):
                    epoch = None

            # If NTA supplies only delay, reconstruct the arrival from the scheduled GTFS stop time.
            if epoch is None and start_date and trip_id and sequence >= 0:
                clock = scheduled.get((static_trip_id, sequence), "")
                try:
                    hours, minutes, seconds = [int(x) for x in clock.split(":")]
                    service_start = datetime.strptime(start_date, "%Y%m%d").replace(tzinfo=LOCAL_TZ)
                    scheduled_dt = service_start + timedelta(hours=hours, minutes=minutes, seconds=seconds)
                    epoch = int(scheduled_dt.timestamp()) + int(delay or 0)
                except (ValueError, TypeError):
                    epoch = None

            if epoch is None or epoch < now - 180 or epoch > now + 4 * 3600:
                continue

            item = {
                "stopId": stop_id,
                "stopName": stop.get("stop_name", ""),
                "route": str(route_name),
                "routeId": str(route_id),
                "destination": str(headsign),
                "operator": str(operator_name),
                "routeType": str(route_type),
                "tripId": trip_id,
                "staticTripId": static_trip_id,
                "arrivalEpoch": epoch,
                "arrivalTime": datetime.fromtimestamp(epoch, timezone.utc).isoformat(),
                "delaySeconds": int(delay) if delay is not None else None,
                "source": "NTA GTFS-Realtime + GTFS timetable",
            }
            aliases = {stop_id}
            stop_code = str(stop.get("stop_code", "")).strip()
            if stop_code:
                aliases.add(stop_code)
            for alias in aliases:
                by_stop.setdefault(alias, []).append(item)

    for values in by_stop.values():
        values.sort(key=lambda x: x["arrivalEpoch"])

    # Fail safely when the live feed has no exact Dublin Bus trip matches.
    # This prevents a mismatched timetable from replacing the last known snapshot
    # with an apparently valid but empty arrival board.
    if matched_trip_count == 0:
        raise RuntimeError(
            "No exact Dublin Bus trip IDs matched the current static timetable; "
            "preserving the previous published arrival snapshot. "
            "Investigate timetable/feed version alignment before changing matching rules."
        )

    # A matched feed may legitimately have no future predictions overnight.
    # Publish that fresh empty index only when operator/trip matching succeeded.
    document = {
        "source": "National Transport Authority",
        "feedEntityCount": len(entities),
        "feed": "NTA GTFS-Realtime matched to active Dublin Bus GTFS trips",
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
        "stopCount": len(dublin_bus_stop_ids),
        "arrivalCount": sum(len(v) for v in by_stop.values()),
        "stopsByCode": stops_by_code,
        "matchedTripCount": matched_trip_count,
        "unmatchedTripCount": unmatched_trip_count,
        "operatorScope": "Bus Átha Cliath – Dublin Bus only",
        "dublinBusRouteIds": sorted(dublin_bus_route_ids),
        "operators": sorted({item["operator"] for values in by_stop.values() for item in values if item.get("operator")}),
        "arrivalsByStop": by_stop,
    }
    tmp = OUTPUT.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(document, separators=(",", ":")), encoding="utf-8")
    tmp.replace(OUTPUT)
    print(
        f"Published {document['arrivalCount']} indexed arrival records across {len(by_stop)} stop IDs/codes. "
        f"Matched trips: {matched_trip_count}; unmatched trips: {unmatched_trip_count}."
    )

    # Fetch official VehiclePositions after a full 65-second gap from the
    # TripUpdates request. This respects the NTA token's one-request-per-minute
    # fair-use limit while keeping both feeds in the same GitHub Actions run.
    # A vehicle-feed failure must not block a valid arrival snapshot.
    try:
        print("Waiting 65 seconds before the second NTA realtime request...")
        time.sleep(65)
        vehicle_raw = download(
            "https://api.nationaltransport.ie/gtfsr/v2/Vehicles?format=json",
            headers=headers,
            timeout=45,
        )
        vehicle_payload = json.loads(vehicle_raw.decode("utf-8-sig"))
        vehicle_entities = vehicle_payload.get("entity", []) if isinstance(vehicle_payload, dict) else None
        if not isinstance(vehicle_entities, list):
            raise RuntimeError("NTA Vehicles JSON did not contain an entity list.")
        vehicle_now = int(time.time())
        route_names = {
            route_id: str(route.get("route_short_name") or route.get("route_long_name") or route_id)
            for route_id, route in routes.items()
            if route_id in dublin_bus_route_ids
        }
        published_vehicles = []
        rejected_vehicle_count = 0
        for entity in vehicle_entities:
            vehicle = entity.get("vehicle") or entity.get("vehicle_position") or entity.get("vehiclePosition") or {}
            trip_descriptor = vehicle.get("trip") or {}
            position = vehicle.get("position") or {}
            route_id = str(trip_descriptor.get("route_id") or trip_descriptor.get("routeId") or "")
            if route_id not in dublin_bus_route_ids:
                rejected_vehicle_count += 1
                continue
            try:
                latitude = float(position.get("latitude"))
                longitude = float(position.get("longitude"))
                timestamp = int(vehicle.get("timestamp") or 0)
            except (TypeError, ValueError):
                rejected_vehicle_count += 1
                continue
            # Reject default/missing GPS coordinates and positions outside Ireland.
            # Dublin Bus services can extend beyond Dublin, so use an Ireland-wide
            # envelope rather than a narrow city box.
            if not (51.2 <= latitude <= 55.8 and -11.2 <= longitude <= -5.2):
                rejected_vehicle_count += 1
                continue
            if not timestamp or vehicle_now - timestamp > VEHICLE_POSITION_MAX_AGE_SECONDS or timestamp - vehicle_now > 60:
                rejected_vehicle_count += 1
                continue
            descriptor = vehicle.get("vehicle") or {}
            vehicle_id = str(
                descriptor.get("id") or descriptor.get("label") or
                descriptor.get("license_plate") or entity.get("id") or ""
            )
            if not vehicle_id:
                rejected_vehicle_count += 1
                continue
            bearing = position.get("bearing")
            speed = position.get("speed")
            published_vehicles.append({
                "id": vehicle_id,
                "route": route_names.get(route_id, route_id),
                "routeId": route_id,
                "tripId": str(trip_descriptor.get("trip_id") or trip_descriptor.get("tripId") or ""),
                "lat": latitude,
                "lon": longitude,
                "bearing": float(bearing) if bearing is not None else None,
                "speed": float(speed) if speed is not None else None,
                "timestamp": timestamp,
            })
        vehicle_document = {
            "source": "National Transport Authority GTFS-Realtime VehiclePositions",
            "feed": "Vehicles",
            "fetchedAt": datetime.now(timezone.utc).isoformat(),
            "headerTimestamp": (vehicle_payload.get("header") or {}).get("timestamp"),
            "entityCount": len(vehicle_entities),
            "vehicleCount": len(published_vehicles),
            "rejectedCount": rejected_vehicle_count,
            "operatorScope": "Bus Átha Cliath – Dublin Bus only",
            "vehicles": published_vehicles,
        }
        vehicle_tmp = DATA / "vehicles.json.tmp"
        vehicle_tmp.write_text(json.dumps(vehicle_document, separators=(",", ":")), encoding="utf-8")
        vehicle_tmp.replace(DATA / "vehicles.json")
        print(
            f"Published {len(published_vehicles)} verified recent Dublin Bus GPS positions; "
            f"rejected {rejected_vehicle_count} unverified/stale positions."
        )
    except Exception as vehicle_error:
        print(
            "VEHICLE_FEED_WARNING: " + type(vehicle_error).__name__ + ": " + str(vehicle_error) +
            ". Keeping the previous vehicle snapshot; the arrival feed remains publishable."
        )

if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        sys.exit(f"CICAN BUS feed refresh failed: {type(exc).__name__}: {exc}")
