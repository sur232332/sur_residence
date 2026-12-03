#!/usr/bin/env python3
"""
Builds public/data/avan_poi_master.geojson by merging:
  1. All real OSM infrastructure POIs from public/data/avan_full_map.geojson
     (playgrounds, supermarkets, shops, schools, kindergartens, clinics, pharmacies,
      pitches, parks, bus stops)
  2. Verified 2GIS coordinates for Avan playgrounds, Babajanyan 18/13 complex
     (1F Gold's Gym, 2F Avan House of Culture, rear Globbing locker, front 40-car
      parking lot), and the adjacent 18/13 shop.
  3. Optional fresh Overpass API enrichment (gracefully skipped if Overpass is busy).
"""
import json
import math
import os
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC_GEOJSON = os.path.join(ROOT, "public", "data", "avan_full_map.geojson")
OUT_GEOJSON = os.path.join(ROOT, "public", "data", "avan_poi_master.geojson")

ORIGIN_LAT = 40.218
ORIGIN_LON = 44.571
COS_ORIGIN = math.cos(math.radians(ORIGIN_LAT))


def lonlat_to_xz(lon: float, lat: float):
    return (
        round((lon - ORIGIN_LON) * 111319.49 * COS_ORIGIN, 2),
        round(-(lat - ORIGIN_LAT) * 111132.95, 2),
    )


def centroid_of_geom(geom):
    t = geom.get("type")
    c = geom.get("coordinates")
    if t == "Point":
        return float(c[0]), float(c[1])
    if t == "Polygon" and c and c[0]:
        ring = c[0][:-1] if len(c[0]) > 1 else c[0]
        return (
            sum(p[0] for p in ring) / len(ring),
            sum(p[1] for p in ring) / len(ring),
        )
    if t == "LineString" and c:
        mid = c[len(c) // 2]
        return float(mid[0]), float(mid[1])
    return None


def classify_poi(props: dict):
    leisure = props.get("leisure", "")
    shop = props.get("shop", "")
    amenity = props.get("amenity", "")
    highway = props.get("highway", "")
    building = props.get("building", "")
    name = props.get("name") or props.get("name:hy") or props.get("name:en") or ""

    if leisure == "playground":
        return "playground", name or "Խաղահրապարակ"
    if shop == "supermarket" or "երևան սիթի" in name.lower() or "yerevan city" in name.lower():
        return "supermarket", name or "Սուպերմարկետ"
    if shop in ("convenience", "grocery", "bakery", "general", "clothes", "yes") or shop:
        return "shop", name or "Խանութ"
    if amenity == "school" or building == "school":
        return "school", name or "Դպրոց"
    if amenity == "kindergarten" or building == "kindergarten":
        return "kindergarten", name or "Մանկապարտեզ"
    if amenity in ("clinic", "hospital", "doctors") or building == "hospital":
        return "clinic", name or "Պոլիկլինիկա"
    if amenity == "pharmacy":
        return "pharmacy", name or "Դեղատուն"
    if leisure == "pitch":
        return "pitch", name or "Սպորտային դաշտ"
    if leisure == "park":
        return "park", name or "Պուրակ"
    if highway == "bus_stop":
        return "bus_stop", name or "Կանգառ"
    return None, None


def fetch_overpass_pois():
    """Try fetching extra node POIs (shops, pharmacies, bus_stops, playgrounds) from Overpass API."""
    q = """
    [out:json][timeout:15];
    (
      node(40.205,44.555,40.232,44.605)[leisure=playground];
      node(40.205,44.555,40.232,44.605)[shop~"supermarket|convenience"];
      node(40.205,44.555,40.232,44.605)[amenity~"school|kindergarten|clinic|pharmacy"];
      node(40.205,44.555,40.232,44.605)[highway=bus_stop];
    );
    out body;
    """
    try:
        req = urllib.request.Request(
            "https://overpass-api.de/api/interpreter",
            data=urllib.parse.urlencode({"data": q}).encode(),
            headers={"User-Agent": "NoyerLinAvan3D/1.0"},
        )
        with urllib.request.urlopen(req, timeout=12) as resp:
            data = json.loads(resp.read().decode())
        return data.get("elements", [])
    except Exception as ex:
        print(f"[build_poi_master] Overpass skipped ({ex}); using local OSM + 2GIS master data.")
        return []


def main():
    with open(SRC_GEOJSON, encoding="utf-8") as f:
        src = json.load(f)

    features = []
    seen = []  # (category, x, z) for deduplication

    def add_poi(lon, lat, category, name, source, extra=None):
        x, z = lonlat_to_xz(lon, lat)
        # Deduplicate same-category POIs within 18m
        dedup_r = 18.0 if category in ("playground", "bus_stop", "shop", "pharmacy") else 28.0
        for sc, sx, sz in seen:
            if sc == category and math.hypot(x - sx, z - sz) < dedup_r:
                return
        seen.append((category, x, z))
        props = {
            "category": category,
            "name": name,
            "source": source,
            "x": x,
            "z": z,
        }
        if extra:
            props.update(extra)
        features.append({
            "type": "Feature",
            "properties": props,
            "geometry": {
                "type": "Point",
                "coordinates": [round(lon, 6), round(lat, 6)],
            },
        })

    # 1. Verified 2GIS & Babajanyan 18/13 Master POIs (highest priority)
    VERIFIED_2GIS = [
        # 5 verified 2GIS playgrounds in Avan
        (44.571095, 40.223833, "playground", "Խաղահրապարակ (2GIS)", {"verified": True}),
        (44.571605, 40.222557, "playground", "Խաղահրապարակ (2GIS)", {"verified": True}),
        (44.572708, 40.224513, "playground", "Խաղահրապարակ (2GIS)", {"verified": True}),
        (44.573928, 40.221488, "playground", "Խաղահրապարակ (2GIS)", {"verified": True}),
        (44.562632, 40.211875, "playground", "Խաղահրապարակ (2GIS)", {"verified": True}),
        # Marshal Babajanyan 18/13 complex + rear Globbing locker + front 40-car parking + adjacent shop
        (44.577950, 40.220095, "sports", "Gold's Gym (1-ին հարկ)", {"address": "Մարշալ Բաբաջանյան 18/13"}),
        (44.578280, 40.220095, "culture", "Ավանի մշակույթի տուն (2-րդ հարկ)", {"address": "Մարշալ Բաբաջանյան 18/13"}),
        (44.578100, 40.219950, "locker", "Globbing լոքեր (18/13 հետևի մուտք)", {"address": "Մարշալ Բաբաջանյան 18/13"}),
        (44.578100, 40.220360, "parking", "Կայանատեղի (40 տեղ · 18/13)", {"capacity": 40}),
        (44.578190, 40.219784, "shop", "Խանութ · Բաբաջանյան 18/13", {"osm_id": 948242891}),
    ]
    for lon, lat, cat, name, extra in VERIFIED_2GIS:
        add_poi(lon, lat, cat, name, "2gis_verified", extra)

    # 2. All real OSM features from avan_full_map.geojson
    for feat in src.get("features", []):
        props = feat.get("properties") or {}
        cat, name = classify_poi(props)
        if not cat:
            continue
        cent = centroid_of_geom(feat.get("geometry") or {})
        if not cent:
            continue
        add_poi(cent[0], cent[1], cat, name, "osm_local", {"osm_id": props.get("osm_id")})

    # 3. Optional fresh Overpass API POIs (shops, pharmacies, bus_stops, playgrounds)
    for el in fetch_overpass_pois():
        if el.get("type") != "node":
            continue
        tags = el.get("tags") or {}
        cat, name = classify_poi(tags)
        if not cat:
            continue
        add_poi(float(el["lon"]), float(el["lat"]), cat, name, "overpass", {"osm_id": el.get("id")})

    out = {"type": "FeatureCollection", "features": features}
    with open(OUT_GEOJSON, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)

    counts = {}
    for feat in features:
        c = feat["properties"]["category"]
        counts[c] = counts.get(c, 0) + 1
    print(f"Wrote {len(features)} POIs to {OUT_GEOJSON}: {counts}")


if __name__ == "__main__":
    main()
