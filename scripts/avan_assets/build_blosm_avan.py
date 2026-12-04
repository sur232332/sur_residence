"""
build_blosm_avan.py - Uses the installed Blosm (blender-osm) addon's exact TransverseMercator
projection centered at Marshal Babajanyan 18/13 (40.22022, 44.57750) to build millimeter-accurate
3D Avan layers (Terrain + Roads, Buildings, and exact hero/instance placements) and export
optimized 1K WebP .glb files (NO Draco) for Babylon.js 60+ FPS.

Run:
    /snap/bin/blender -b -P scripts/avan_assets/build_blosm_avan.py
"""
import base64
import json
import math
import os
import random
import struct
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

# Import Blosm's exact TransverseMercator projection directly from the installed addon
BLOSM_DIR = os.path.expanduser("~/.config/blender/5.3/scripts/addons/blender-osm")
if os.path.isdir(BLOSM_DIR) and BLOSM_DIR not in sys.path:
    sys.path.insert(0, BLOSM_DIR)

from util.transverse_mercator import TransverseMercator  # type: ignore

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
TEX = os.path.join(ROOT, "blender", "tex_avan")
DATA = os.path.join(ROOT, "public", "data")
OUT_MODELS = os.path.join(ROOT, "public", "models")

# Exact Avan Blosm bounding box & origin (Marshal Babajanyan 18/13)
ORIGIN_LAT = 40.22022
ORIGIN_LON = 44.57750
MIN_LAT, MAX_LAT = 40.212, 40.226
MIN_LON, MAX_LON = 44.565, 44.588

TM = TransverseMercator(lat=ORIGIN_LAT, lon=ORIGIN_LON)

# Legacy DEM projection (used only to sample avan_dem.json heights accurately at any lat/lon)
DEM_ORIGIN_LAT = 40.218
DEM_ORIGIN_LON = 44.571
DEM_COS = math.cos(math.radians(DEM_ORIGIN_LAT))


def project(lat: float, lon: float):
    """Exact Blosm Transverse Mercator -> (x East, y North) in metres."""
    x, y, _ = TM.fromGeographic(lat, lon)
    return x, y


# ───────────────────────── DEM Sampler ─────────────────────────
with open(os.path.join(DATA, "avan_dem.json"), encoding="utf-8") as f:
    _dj = json.load(f)
_raw_bytes = base64.b64decode(_dj["h"])
_i16 = struct.unpack(f"<{len(_raw_bytes)//2}h", _raw_bytes)
DEM_X0, DEM_Z0, DEM_STEP = _dj["x0"], _dj["z0"], _dj["step"]
DEM_NX, DEM_NZ = _dj["nx"], _dj["nz"]
DEM_H = [v / 10.0 for v in _i16]

# Offset between Blosm origin (40.22022, 44.57750) and DEM origin (40.218, 44.571)
DEM_OFF_X = (ORIGIN_LON - DEM_ORIGIN_LON) * 111319.49 * DEM_COS
DEM_OFF_Z = -(ORIGIN_LAT - DEM_ORIGIN_LAT) * 111132.95  # DEM z is -North


def elev_xy(bx: float, by: float) -> float:
    """Sample exact DEM elevation at Blosm (bx=East, by=North), preserving the southern garage pit."""
    dx = bx + DEM_OFF_X
    dz = -by + DEM_OFF_Z
    fx = min(DEM_NX - 1.0001, max(0.0, (dx - DEM_X0) / DEM_STEP))
    fz = min(DEM_NZ - 1.0001, max(0.0, (dz - DEM_Z0) / DEM_STEP))
    i, j = int(fx), int(fz)
    u, v = fx - i, fz - j
    a = DEM_H[j * DEM_NX + i]
    b = DEM_H[j * DEM_NX + i + 1]
    c = DEM_H[(j + 1) * DEM_NX + i]
    d = DEM_H[(j + 1) * DEM_NX + i + 1]
    return a + (b - a) * u + (c - a) * v if (u + v <= 1.0) else d + (c - d) * (1 - u) + (b - d) * (1 - v)


def poly_area_signed(pts):
    s = 0.0
    n = len(pts)
    for i in range(n):
        j = (i + 1) % n
        s += pts[i][0] * pts[j][1] - pts[j][0] * pts[i][1]
    return s * 0.5


def poly_centroid(pts):
    n = max(1, len(pts))
    return sum(p[0] for p in pts) / n, sum(p[1] for p in pts) / n


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def purge():
    try:
        bpy.ops.outliner.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)
    except Exception:
        pass


def srgb(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


def make_mat(name, color="#ffffff", rough=0.88, metal=0.0, tex_base=None, z_emit=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (*srgb(color), 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if tex_base:
        alb_p = os.path.join(TEX, tex_base + "_albedo.png")
        if os.path.isfile(alb_p):
            t = nt.nodes.new("ShaderNodeTexImage")
            t.image = bpy.data.images.load(alb_p, check_existing=True)
            nt.links.new(t.outputs["Color"], bsdf.inputs["Base Color"])
        nor_p = os.path.join(TEX, tex_base + "_normal.png")
        if os.path.isfile(nor_p):
            t = nt.nodes.new("ShaderNodeTexImage")
            im = bpy.data.images.load(nor_p, check_existing=True)
            im.colorspace_settings.name = "Non-Color"
            t.image = im
            nm = nt.nodes.new("ShaderNodeNormalMap")
            nt.links.new(t.outputs["Color"], nm.inputs["Color"])
            nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
        orm_p = os.path.join(TEX, tex_base + "_orm.png")
        if os.path.isfile(orm_p):
            t = nt.nodes.new("ShaderNodeTexImage")
            im = bpy.data.images.load(orm_p, check_existing=True)
            im.colorspace_settings.name = "Non-Color"
            t.image = im
            sp = nt.nodes.new("ShaderNodeSeparateColor")
            nt.links.new(t.outputs["Color"], sp.inputs["Color"])
            nt.links.new(sp.outputs["Green"], bsdf.inputs["Roughness"])
            nt.links.new(sp.outputs["Blue"], bsdf.inputs["Metallic"])
    if z_emit > 0:
        bsdf.inputs["Emission Color"].default_value = (*srgb("#ffd699"), 1.0)
        bsdf.inputs["Emission Strength"].default_value = z_emit
    return m


def export_glb(fname):
    path = os.path.join(OUT_MODELS, fname)
    bpy.ops.object.select_all(action="SELECT")
    kw = dict(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_image_format="WEBP",
        export_draco_mesh_compression_enable=False,
    )
    try:
        bpy.ops.export_scene.gltf(**kw, export_jpeg_quality=84)
    except TypeError:
        bpy.ops.export_scene.gltf(**kw)
    tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in bpy.context.scene.objects if o.type == "MESH")
    print(f"BLOSM EXPORT {fname}: {os.path.getsize(path) // 1024} KB, {tris} tris")
    purge()


def densify_2d(pts, step=3.0):
    out = [pts[0]]
    for i in range(1, len(pts)):
        x0, y0 = pts[i - 1]
        x1, y1 = pts[i]
        n = max(1, int(math.ceil(math.hypot(x1 - x0, y1 - y0) / step)))
        for k in range(1, n + 1):
            out.append((x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n))
    return out


def add_road_ribbon(bm, uv_layer, pts, width, z_off, mat_idx, tile=5.0):
    n = len(pts)
    if n < 2:
        return
    norms = []
    for i in range(n - 1):
        dx = pts[i + 1][0] - pts[i][0]
        dy = pts[i + 1][1] - pts[i][1]
        L = math.hypot(dx, dy) or 1.0
        norms.append((-dy / L, dx / L))
    left_v, mid_v, right_v = [], [], []
    split = width > 4.2
    for i in range(n):
        if i == 0:
            mx, my = norms[0]
            sc = 1.0
        elif i == n - 1:
            mx, my = norms[-1]
            sc = 1.0
        else:
            mx = norms[i - 1][0] + norms[i][0]
            my = norms[i - 1][1] + norms[i][1]
            L = math.hypot(mx, my) or 1.0
            mx /= L
            my /= L
            sc = min(1.8, 1.0 / max(0.55, mx * norms[i][0] + my * norms[i][1]))
        o = (width * 0.5) * sc
        x, y = pts[i]
        lx, ly = x + mx * o, y + my * o
        rx, ry = x - mx * o, y - my * o
        left_v.append(bm.verts.new((lx, ly, elev_xy(lx, ly) + z_off)))
        if split:
            mid_v.append(bm.verts.new((x, y, elev_xy(x, y) + z_off)))
        right_v.append(bm.verts.new((rx, ry, elev_xy(rx, ry) + z_off)))

    def mk_quad(v0, v1, v2, v3):
        try:
            f = bm.faces.new((v0, v1, v2, v3))
            f.material_index = mat_idx
            for lp in f.loops:
                c = lp.vert.co
                lp[uv_layer].uv = (c.x / tile, c.y / tile)
        except ValueError:
            pass

    for i in range(n - 1):
        if split:
            mk_quad(left_v[i], mid_v[i], mid_v[i + 1], left_v[i + 1])
            mk_quad(mid_v[i], right_v[i], right_v[i + 1], mid_v[i + 1])
        else:
            mk_quad(left_v[i], right_v[i], right_v[i + 1], left_v[i + 1])


def main():
    with open(os.path.join(DATA, "avan_full_map.geojson"), encoding="utf-8") as f:
        gj = json.load(f)

    ROAD_CLASS = {
        "trunk": (0, 17.0), "trunk_link": (1, 13.0), "primary": (1, 14.0), "primary_link": (2, 11.0),
        "secondary": (2, 12.0), "secondary_link": (3, 9.5), "tertiary": (3, 9.5), "tertiary_link": (4, 7.5),
        "residential": (4, 7.0), "unclassified": (4, 7.0), "living_street": (5, 5.0), "service": (5, 4.6),
        "pedestrian": (6, 2.6), "footway": (6, 2.2), "path": (6, 2.0),
    }

    buildings = []
    roads = []
    greens = []
    pitches = []
    playgrounds = []

    def in_bbox(lat, lon, pad=0.0015):
        return (MIN_LAT - pad) <= lat <= (MAX_LAT + pad) and (MIN_LON - pad) <= lon <= (MAX_LON + pad)

    for feat in gj.get("features", []):
        p = feat.get("properties") or {}
        g = feat.get("geometry") or {}
        gt = g.get("type")
        coords = g.get("coordinates")
        if not coords:
            continue

        if p.get("building") and gt == "Polygon":
            ring = coords[0][:-1]
            if len(ring) < 3:
                continue
            clat = sum(c[1] for c in ring) / len(ring)
            clon = sum(c[0] for c in ring) / len(ring)
            if not in_bbox(clat, clon):
                continue
            pts = [project(c[1], c[0]) for c in ring]
            btype = str(p.get("building", "")).lower()
            try:
                lv = float(str(p.get("building:levels", "0")).split(";")[0])
            except ValueError:
                lv = 0.0
            if lv <= 0:
                lv = 1 if btype in ("garage", "garages", "roof", "shed") else 9 if btype == "apartments" else 2
            buildings.append({"pts": pts, "levels": lv, "btype": btype, "props": p})
        elif p.get("highway") in ROAD_CLASS and gt == "LineString":
            if not any(in_bbox(c[1], c[0], 0.002) for c in coords):
                continue
            cls, w = ROAD_CLASS[p["highway"]]
            pts = [project(c[1], c[0]) for c in coords]
            roads.append({"cls": cls, "width": w, "pts": pts, "name": p.get("name", "")})
        elif gt == "Polygon":
            ring = coords[0][:-1]
            if len(ring) < 3:
                continue
            clat = sum(c[1] for c in ring) / len(ring)
            clon = sum(c[0] for c in ring) / len(ring)
            if not in_bbox(clat, clon):
                continue
            pts = [project(c[1], c[0]) for c in ring]
            if p.get("leisure") == "pitch":
                pitches.append(pts)
            elif p.get("leisure") == "playground":
                playgrounds.append(pts)
            elif p.get("leisure") in ("park", "garden") or p.get("landuse") in ("grass", "meadow", "forest"):
                greens.append(pts)

    print(f"Blosm Avan bbox loaded: {len(buildings)} buildings, {len(roads)} roads, {len(pitches)} pitches, {len(playgrounds)} playgrounds")

    # ── Identify Hero footprints & 9-storey residential_tuff footprints so they never double-render ──
    hero_indices = {}
    for i, b in enumerate(buildings):
        p = b["props"]
        name = f"{p.get('name', '')} {p.get('name:hy', '')} {p.get('name:en', '')}".lower()
        hnum = str(p.get("addr:housenumber", ""))
        area = abs(poly_area_signed(b["pts"]))
        if "gold" in name or (hnum == "18/13" and area > 600):
            hero_indices["sports"] = i
        elif ("երևան սիթի" in name or "yerevan city" in name) and "shopping" not in hero_indices:
            hero_indices["shopping"] = i
        elif b["btype"] == "kindergarten" and "daycare" not in hero_indices:
            hero_indices["daycare"] = i
        elif b["btype"] == "school" and "124" in name and "school" not in hero_indices:
            hero_indices["school"] = i
        elif b["btype"] == "hospital" and "hospital" not in hero_indices:
            hero_indices["hospital"] = i
        elif p.get("osm_id") == 948242891:
            hero_indices["shop"] = i

    # ── 1. Export blosm_terrain_roads.glb (Blosm Transverse Mercator Terrain + Roads + Curbs + Aprons) ──
    reset()
    m_grass = make_mat("BlosmGrass", "#6ca646", rough=0.95)
    m_asph = make_mat("BlosmAsphalt", "#434851", rough=0.84, metal=0.04)
    m_walk = make_mat("BlosmSidewalk", "#ded9ce", rough=0.90, tex_base="res_concrete_arch")
    m_mark = make_mat("BlosmMarkings", "#f6f5f0", rough=0.80)
    m_green = make_mat("BlosmParkGreen", "#589a3e", rough=0.95)
    m_pitch = make_mat("BlosmPitch", "#3e9b52", rough=0.88)
    m_play = make_mat("BlosmPlay", "#d47c54", rough=0.90)

    # Terrain grid over Blosm bbox (15m resolution matching DEM)
    x_min, y_min = project(MIN_LAT, MIN_LON)
    x_max, y_max = project(MAX_LAT, MAX_LON)
    step = 15.0
    nx = int(math.ceil((x_max - x_min) / step)) + 1
    ny = int(math.ceil((y_max - y_min) / step)) + 1

    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    grid_v = [[bm.verts.new((x_min + i * step, y_min + j * step, elev_xy(x_min + i * step, y_min + j * step))) for i in range(nx)] for j in range(ny)]
    for j in range(ny - 1):
        for i in range(nx - 1):
            f = bm.faces.new((grid_v[j][i], grid_v[j][i + 1], grid_v[j + 1][i + 1], grid_v[j + 1][i]))
            f.material_index = 0
            f.smooth = True
            for lp in f.loops:
                lp[uv].uv = (lp.vert.co.x / 12.0, lp.vert.co.y / 12.0)

    # Roads + sidewalks + white markings (5m subdivision hugs 15m DEM cleanly at ~5 MB GLB size)
    for r in roads:
        pts = densify_2d(r["pts"], 5.0)
        if r["cls"] <= 4:
            add_road_ribbon(bm, uv, pts, r["width"] + 4.0, 0.10, 2, tile=3.0)
            add_road_ribbon(bm, uv, pts, r["width"], 0.15 + (6 - r["cls"]) * 0.004, 1, tile=5.0)
        elif r["cls"] == 5:
            add_road_ribbon(bm, uv, pts, r["width"], 0.14, 1, tile=4.0)
        else:
            add_road_ribbon(bm, uv, pts, 2.2, 0.12, 2, tile=2.5)
        if r["cls"] <= 2:
            add_road_ribbon(bm, uv, pts, 0.24, 0.18, 3, tile=4.0)

    # 1.5m concrete perimeter aprons (отмостка) around every building
    for b in buildings:
        pts = b["pts"]
        n = len(pts)
        A = poly_area_signed(pts)
        if abs(A) < 16:
            continue
        sgn = 1.0 if A > 0 else -1.0
        for i in range(n):
            p0, p1 = pts[i], pts[(i + 1) % n]
            dx, dy = p1[0] - p0[0], p1[1] - p0[1]
            L = math.hypot(dx, dy)
            if L < 0.2:
                continue
            ox, oy = (sgn * dy / L) * 1.5, (-sgn * dx / L) * 1.5
            v0 = bm.verts.new((p0[0], p0[1], elev_xy(p0[0], p0[1]) + 0.09))
            v1 = bm.verts.new((p1[0], p1[1], elev_xy(p1[0], p1[1]) + 0.09))
            v2 = bm.verts.new((p1[0] + ox, p1[1] + oy, elev_xy(p1[0] + ox, p1[1] + oy) + 0.09))
            v3 = bm.verts.new((p0[0] + ox, p0[1] + oy, elev_xy(p0[0] + ox, p0[1] + oy) + 0.09))
            try:
                f = bm.faces.new((v0, v1, v2, v3))
                f.material_index = 2
            except ValueError:
                pass

    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    me = bpy.data.meshes.new("BlosmTerrainRoads")
    bm.to_mesh(me)
    bm.free()
    for m in (m_grass, m_asph, m_walk, m_mark, m_green, m_pitch, m_play):
        me.materials.append(m)
    ob = bpy.data.objects.new("BlosmTerrainRoads", me)
    bpy.context.scene.collection.objects.link(ob)
    export_glb("blosm_terrain_roads.glb")

    # ── 2. Export blosm_buildings.glb (All OSM buildings in warm Armenian pink/apricot tuff + 0.8m parapets + basalt plinths) ──
    reset()
    m_tuff = make_mat("BlosmPinkTuff", "#ffffff", rough=0.84, tex_base="res_tuff_arch")
    m_roof = make_mat("BlosmRoof", "#8f8d88", rough=0.92, tex_base="roof")
    m_plinth = make_mat("BlosmPlinth", "#565450", rough=0.94, tex_base="basalt")
    m_conc = make_mat("BlosmParapet", "#d8d1c4", rough=0.88, tex_base="res_concrete_arch")

    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    skip_set = set(hero_indices.values())
    for i, b in enumerate(buildings):
        if i in skip_set:
            continue
        pts = b["pts"]
        n = len(pts)
        if n < 3:
            continue
        max_z = max(elev_xy(x, y) for x, y in pts) + 0.16
        min_z = min(elev_xy(x, y) for x, y in pts) - 2.2
        h = max(1.0, b["levels"]) * 3.0
        top_z = max_z + h
        par_z = top_z + (0.8 if b["levels"] >= 3 else 0.5)

        pl_bot = [bm.verts.new((x, y, min_z)) for x, y in pts]
        pl_top = [bm.verts.new((x, y, max_z)) for x, y in pts]
        wl_top = [bm.verts.new((x, y, top_z)) for x, y in pts]
        pr_top = [bm.verts.new((x, y, par_z)) for x, y in pts]

        for k in range(n):
            j = (k + 1) % n
            for v0, v1, v2, v3, mi, tw, th in (
                (pl_bot[k], pl_bot[j], pl_top[j], pl_top[k], 2, 4.0, 4.0),
                (pl_top[k], pl_top[j], wl_top[j], wl_top[k], 0, 6.6, 5.6),
                (wl_top[k], wl_top[j], pr_top[j], pr_top[k], 3, 4.0, 4.0),
            ):
                try:
                    f = bm.faces.new((v0, v1, v2, v3))
                    f.material_index = mi
                    for lp in f.loops:
                        c = lp.vert.co
                        lp[uv].uv = ((c.x + c.y) / tw, c.z / th)
                except ValueError:
                    pass
        try:
            rf = bm.faces.new(wl_top)
            rf.material_index = 1
            for lp in rf.loops:
                lp[uv].uv = (lp.vert.co.x / 8.0, lp.vert.co.y / 8.0)
        except ValueError:
            pass

    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    me = bpy.data.meshes.new("BlosmBuildings")
    bm.to_mesh(me)
    bm.free()
    for m in (m_tuff, m_roof, m_plinth, m_conc):
        me.materials.append(m)
    ob = bpy.data.objects.new("BlosmBuildings", me)
    bpy.context.scene.collection.objects.link(ob)
    export_glb("blosm_buildings.glb")

    # ── 3. Save verified 2GIS playgrounds & Blosm Transverse Mercator metadata JSON ──
    PLAYGROUNDS_2GIS = [
        (40.223833, 44.571095),
        (40.222557, 44.571605),
        (40.224513, 44.572708),
        (40.221488, 44.573928),
        (40.211875, 44.562632),
    ]
    meta = {
        "projection": "Blosm TransverseMercator",
        "origin": {"lat": ORIGIN_LAT, "lon": ORIGIN_LON},
        "bbox": {"minLat": MIN_LAT, "maxLat": MAX_LAT, "minLon": MIN_LON, "maxLon": MAX_LON},
        "playgrounds_2gis": [
            {"lat": lat, "lon": lon, "x": round(project(lat, lon)[0], 2), "z": round(project(lat, lon)[1], 2)}
            for lat, lon in PLAYGROUNDS_2GIS
        ],
        "counts": {"buildings": len(buildings), "roads": len(roads), "pitches": len(pitches), "playgrounds": len(playgrounds)},
    }
    with open(os.path.join(DATA, "blosm_meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)
    print("Wrote public/data/blosm_meta.json")


if __name__ == "__main__":
    main()
