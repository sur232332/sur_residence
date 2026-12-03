#!/bin/sh
# Full Avan district from Overpass (bbox S,W,N,E slightly larger than 40.208,44.555,40.228,44.588) -> scripts/avan/osm/avan_full.json
cd "$(dirname "$0")"
Q='[out:json][timeout:240];(way["building"](40.204,44.550,40.232,44.593);way["highway"](40.204,44.550,40.232,44.593);way["leisure"](40.204,44.550,40.232,44.593);way["landuse"](40.204,44.550,40.232,44.593);way["amenity"](40.204,44.550,40.232,44.593););out geom;'
curl -sS --fail -m 300 -A "avan-map-builder/1.0" --data-urlencode "data=$Q" https://overpass-api.de/api/interpreter -o osm/avan_full.json && ls -la osm/avan_full.json
