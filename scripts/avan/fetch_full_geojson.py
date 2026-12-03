"""
Downloads complete Avan district OSM vector data (bbox: 40.205, 44.555, 40.232, 44.605)
from Overpass API (with mirror fallbacks + local fallback) and writes standard WGS84
GeoJSON FeatureCollection to public/data/avan_full_map.geojson.
"""
import json
import os
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT_GEOJSON = os.path.join(ROOT, "public", "data", "avan_full_map.geojson")
LOCAL_CACHE = os.path.join(ROOT, "scripts", "avan", "osm", "avan_full_ext.json")
LOCAL_OLD = os.path.join(ROOT, "scripts", "avan", "osm", "avan_full.json")

BBOX = "40.205,44.555,40.232,44.605"
QUERY = (
    f"[out:json][timeout:180];("
    f'way["building"]({BBOX});'
    f'way["highway"]({BBOX});'
    f'way["leisure"]({BBOX});'
    f'way["landuse"]({BBOX});'
    f'way["natural"="wood"]({BBOX});'
    f'way["amenity"]({BBOX});'
    f");out geom;"
)

ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://lz4.overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]

KEEP_TAGS = {
    "building", "building:levels", "addr:housenumber", "addr:street",
    "name", "name:hy", "name:en", "name:ru",
    "highway", "lanes", "oneway", "surface",
    "leisure", "sport", "landuse", "natural", "amenity",
}


def fetch_osm():
    data = urllib.parse.urlencode({"data": QUERY}).encode("utf-8")
    for url in ENDPOINTS:
        try:
            print(f"Fetching Avan OSM ({BBOX}) from {url} ...")
            req = urllib.request.Request(
                url,
                data=data,
                headers={"User-Agent": "Avan3DMapBuilder/2.0 (Noyer-Lin)"},
            )
            with urllib.request.urlopen(req, timeout=120) as resp:
                raw = resp.read()
            parsed = json.loads(raw.decode("utf-8"))
            if parsed.get("elements"):
                os.makedirs(os.path.dirname(LOCAL_CACHE), exist_ok=True)
                with open(LOCAL_CACHE, "wb") as f:
                    f.write(raw)
                print(f"Downloaded {len(parsed['elements'])} OSM elements -> {LOCAL_CACHE}")
                return parsed
        except Exception as exc:
            print(f"  Mirror failed ({url}): {exc}")

    for path in (LOCAL_CACHE, LOCAL_OLD):
        if os.path.isfile(path):
            print(f"Falling back to cached OSM extract: {path}")
            with open(path, "r", encoding="utf-8") as f:
                return json.load(f)
    raise RuntimeError("No OSM data source available")


def is_closed_ring(coords):
    return len(coords) >= 4 and coords[0][0] == coords[-1][0] and coords[0][1] == coords[-1][1]


def main():
    osm = fetch_osm()
    elements = osm.get("elements", [])
    seen = set()
    features = []

    counts = {
        "buildings": 0, "highways": 0, "named_highways": 0,
        "playgrounds": 0, "pitches": 0, "greens": 0, "garages": 0,
    }

    for el in elements:
        if el.get("type") != "way":
            continue
        eid = el.get("id")
        if eid in seen:
            continue
        seen.add(eid)
        geom = el.get("geometry")
        tags = el.get("tags") or {}
        if not geom or len(geom) < 2:
            continue

        coords = [[round(pt["lon"], 6), round(pt["lat"], 6)] for pt in geom]
        props = {"osm_id": eid}
        for k in KEEP_TAGS:
            if k in tags:
                props[k] = tags[k]

        is_building = "building" in tags
        is_highway = "highway" in tags
        is_leisure = tags.get("leisure") in ("park", "playground", "pitch", "garden", "sports_centre", "stadium")
        is_green = tags.get("landuse") in ("grass", "meadow", "recreation_ground", "forest", "village_green", "orchard") or tags.get("natural") == "wood"

        if not (is_building or is_highway or is_leisure or is_green):
            continue

        if is_building or ((is_leisure or is_green) and not is_highway):
            if not is_closed_ring(coords):
                if len(coords) >= 3:
                    coords.append(coords[0])
                else:
                    continue
            geometry = {"type": "Polygon", "coordinates": [coords]}
        else:
            geometry = {"type": "LineString", "coordinates": coords}

        if is_building:
            counts["buildings"] += 1
            if tags.get("building") in ("garage", "garages", "roof"):
                counts["garages"] += 1
        if is_highway:
            counts["highways"] += 1
            if tags.get("name") or tags.get("name:hy"):
                counts["named_highways"] += 1
        if tags.get("leisure") == "playground":
            counts["playgrounds"] += 1
        if tags.get("leisure") == "pitch":
            counts["pitches"] += 1
        if is_green or tags.get("leisure") in ("park", "garden"):
            counts["greens"] += 1

        features.append({
            "type": "Feature",
            "id": eid,
            "properties": props,
            "geometry": geometry,
        })

    fc = {
        "type": "FeatureCollection",
        "bbox": [44.555, 40.205, 44.605, 40.232],
        "features": features,
    }

    os.makedirs(os.path.dirname(OUT_GEOJSON), exist_ok=True)
    with open(OUT_GEOJSON, "w", encoding="utf-8") as f:
        json.dump(fc, f, ensure_ascii=False, separators=(",", ":"))

    size_mb = os.path.getsize(OUT_GEOJSON) / (1024 * 1024)
    print(f"Wrote {OUT_GEOJSON} ({size_mb:.2f} MB), features={len(features)}, counts={counts}")


if __name__ == "__main__":
    main()
