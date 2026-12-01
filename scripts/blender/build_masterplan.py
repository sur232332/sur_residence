"""
Noerling masterplan -> Blender -> Cycles light/shadow bake -> Draco .glb for three.js

Run headless (recommended, the open Blender UI stays responsive):
    blender -b -P scripts/blender/build_masterplan.py -- full
    blender -b -P scripts/blender/build_masterplan.py -- quick     # fast pipeline test (low res / few samples)

Outputs
    public/models/noerling/noerling_masterplan.glb   (Draco + WebP, baked)
    blender/noerling_masterplan.blend                 (editable scene, after bake)
    blender/bake_masterplan/*.png + log.txt           (bake cache + progress log)

Node names for code: ShoppingCenter, Daycare, Hospital, Square, Playground, CommunityCenter,
ElementarySchool (empties at each building centre; children <Name>_Mesh / <Name>_Glass),
Tower_01..Tower_15 (under Residential), Pool, Park, Ground_Core, Ground_Outer, Neighborhood,
Trees, StreetLamps, Water.

Baked meshes carry a single material whose Emission Color = baked Cycles image (base colour black),
so any glTF viewer shows the baked light; in three.js render them unlit / toneMapped=false.

Axes: the layout is written in three.js space (x east, y up, z south) and converted to
Blender (X, Y, Z) = (x, -z, y); the glTF exporter (+Y up) converts back.
"""
import bpy
import bmesh
import math
import os
import sys
import time
from mathutils import Matrix, Vector, Euler

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT = os.path.abspath(os.path.join(HERE, '..', '..'))
TEX = os.path.join(PROJECT, 'public', 'textures')
GLB_OUT = os.path.join(PROJECT, 'public', 'models', 'noerling', 'noerling_masterplan.glb')
BLEND_OUT = os.path.join(PROJECT, 'blender', 'noerling_masterplan.blend')
CACHE = os.path.join(PROJECT, 'blender', 'bake_masterplan')
# Real architectural models (Sketchfab, CC BY ziguratarchitecturestudio), prepared in blender/building_library.blend:
# Bldg_A 7 floors 19x14 m, Bldg_B 6 floors 30x12 m, Bldg_C 10 floors 44x22 m (origin bottom-centre, long side on X)
LIB = os.path.join(PROJECT, 'blender', 'building_library.blend')
USE_LIB = os.path.exists(LIB)
# Real trees (Sketchfab CC BY: maple by mozzarellaARC, cypress by ElectroNick), decimated to ~3k tris each
TREE_LIB = os.path.join(PROJECT, 'blender', 'tree_library.blend')
USE_TREE_LIB = os.path.exists(TREE_LIB)
LIB_DIMS = {'A': (19.2, 13.6), 'B': (30.2, 11.7), 'C': (44.3, 21.5)}
TOWER_MODEL = {1: 'A', 2: 'A', 3: 'B', 4: 'A', 5: 'A', 6: 'A', 7: 'A', 8: 'B', 9: 'A', 10: 'A', 11: 'A',
               12: 'C', 13: 'C', 14: 'C', 15: 'A'}
os.makedirs(CACHE, exist_ok=True)
os.makedirs(os.path.dirname(GLB_OUT), exist_ok=True)

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
QUICK = 'quick' in ARGS
SAMPLES = 8 if QUICK else 32
RES_DIV = 4 if QUICK else 1
LOG = os.path.join(CACHE, 'log.txt')
T0 = time.time()


def log(msg):
    line = f'[{time.time() - T0:7.1f}s] {msg}'
    print(line, flush=True)
    with open(LOG, 'a', encoding='utf-8') as fh:
        fh.write(line + '\n')


# ═════════════════════════ layout data (mirrors src/config/masterplanData.ts) ═════════════════════════
P = math.pi
AMENITIES = [
    # node, id, x, z (three.js), label
    ('ShoppingCenter', 'shopping', 117, 104, 'Առևտրի կենտրոն'),
    ('Daycare', 'daycare', -117, -20, 'Մանկապարտեզ'),
    ('Hospital', 'hospital', 117, -104, 'Հիվանդանոց'),
    ('Square', 'square', 0, 38, 'Հրապարակ'),
    ('Playground', 'playground', 0, -90, 'Խաղահրապարակ'),
    ('CommunityCenter', 'commercial', 117, -20, 'Համայնքային կենտրոն'),
    ('ElementarySchool', 'school', -117, -110, 'Տարրական դպրոց'),
]
TOWERS = [
    dict(x=-52, z=-35, w=26, d=14, floors=12, rot=0, tint=0, variant=0),
    dict(x=52, z=-35, w=26, d=14, floors=14, rot=0, tint=1, variant=1),
    dict(x=0, z=-38, w=24, d=14, floors=16, rot=0, tint=2, variant=2),
    dict(x=-55, z=30, w=26, d=14, floors=10, rot=P / 2, tint=1, variant=3),
    dict(x=55, z=30, w=26, d=14, floors=12, rot=-P / 2, tint=0, variant=4),
    dict(x=-45, z=-115, w=26, d=14, floors=15, rot=0, tint=2, variant=5),
    dict(x=45, z=-115, w=26, d=14, floors=13, rot=0, tint=0, variant=6),
    dict(x=0, z=-132, w=24, d=14, floors=17, rot=0, tint=1, variant=7),
    dict(x=-45, z=100, w=26, d=14, floors=13, rot=P, tint=1, variant=8),
    dict(x=45, z=100, w=26, d=14, floors=15, rot=P, tint=2, variant=9),
    dict(x=0, z=128, w=24, d=14, floors=11, rot=P, tint=0, variant=10),
    dict(x=-117, z=88, w=26, d=14, floors=10, rot=0, tint=2, variant=11),
    dict(x=-117, z=128, w=26, d=14, floors=14, rot=0, tint=0, variant=12),
    dict(x=117, z=35, w=26, d=14, floors=11, rot=0, tint=1, variant=13),
    dict(x=-117, z=35, w=26, d=14, floors=9, rot=0, tint=0, variant=14),
]
WORLD_HALF = 330
CORE = 165
ROADS = [
    dict(dir='x', at=-60, frm=-WORLD_HALF, to=WORLD_HALF, w=12, main=True),
    dict(dir='x', at=60, frm=-WORLD_HALF, to=WORLD_HALF, w=10),
    dict(dir='x', at=-155, frm=-WORLD_HALF, to=WORLD_HALF, w=10),
    dict(dir='x', at=155, frm=-WORLD_HALF, to=WORLD_HALF, w=10),
    dict(dir='z', at=-80, frm=-WORLD_HALF, to=WORLD_HALF, w=10),
    dict(dir='z', at=80, frm=-WORLD_HALF, to=WORLD_HALF, w=10),
    dict(dir='z', at=-155, frm=-WORLD_HALF, to=WORLD_HALF, w=10),
    dict(dir='z', at=155, frm=-WORLD_HALF, to=WORLD_HALF, w=10),
]
SUN_THREE = Vector((-0.65, 0.33, 0.38)).normalized()


def rng(seed):
    s = [seed & 0xFFFFFFFF]

    def r():
        s[0] = (s[0] * 1664525 + 1013904223) & 0xFFFFFFFF
        return s[0] / 4294967296
    return r


def to_bl(v):
    """three.js (x, y, z) -> Blender (x, -z, y)"""
    return (v[0], -v[2], v[1])


def hex_lin(h):
    h = h.lstrip('#')
    out = []
    for i in (0, 2, 4):
        c = int(h[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (out[0], out[1], out[2], 1.0)


# ═════════════════════════ geometry accumulation ═════════════════════════
class MeshData:
    def __init__(self, name, kind):
        self.name, self.kind = name, kind        # kind: bake | plain
        self.v, self.f, self.fm, self.fc = [], [], [], []
        self.mats = []
        self.bev = []  # vertex indices of volumes that get chamfered edges

    def mat(self, b):
        if b not in self.mats:
            self.mats.append(b)
        return self.mats.index(b)

    def face(self, idx, b, color):
        self.f.append(idx)
        self.fm.append(self.mat(b))
        self.fc.append(color)


PLAIN_BUCKETS = {'glass', 'railGlass', 'emissive', 'window'}
PANEL_R = rng(4242)
CURTAINS = ['#e9e2d3', '#d8c9ad', '#c7b79a', '#b9c2c9', '#efe9dd', '#d9b99b']


def room(r=PANEL_R):
    """what you see through a window: curtains, dark room, blinds or a warm lit room"""
    x = r()
    if x < 0.13:
        return 'roomLight', '#ffd39a'
    if x < 0.48:
        return 'colored', '#2e3239' if r() < 0.5 else '#3b4047'
    if x < 0.56:
        return 'colored', '#9aa0a6'
    return 'colored', CURTAINS[int(r() * len(CURTAINS))]


def office(r=PANEL_R):
    x = r()
    if x < 0.3:
        return 'roomLight', '#eef3ff'
    if x < 0.7:
        return 'colored', '#2c3138'
    return 'colored', '#c9ced4'


class Builder:
    def __init__(self):
        self.objs = {}
        self.cur = None
        self.F = Matrix.Identity(4)
        self.frot = 0.0
        self.occupied = []
        self.trees = []
        self.lamps = []

    def use(self, name):
        self.cur = self.get(name, 'bake')

    def get(self, name, kind):
        if name not in self.objs:
            self.objs[name] = MeshData(name, kind)
        return self.objs[name]

    def target(self, b):
        if b == 'water':
            return self.get('Water', 'plain')
        if b in PLAIN_BUCKETS:
            return self.get(self.cur.name.replace('_Mesh', '') + '_Glass', 'plain')
        return self.cur

    def frame(self, x=0.0, z=0.0, rot=0.0):
        self.frot = rot
        self.F = Matrix.Translation((x, 0, z)) @ Matrix.Rotation(rot, 4, 'Y')

    def _emit(self, b, local_pts, faces, color, bevel=False):
        m = self.target(b)
        base = len(m.v)
        if bevel:
            m.bev.extend(range(base, base + len(local_pts)))
        for p in local_pts:
            w = self.F @ Vector(p)
            m.v.append(to_bl(w))
        col = color or '#ffffff'
        for f in faces:
            m.face([base + i for i in f], b, col)

    def box(self, b, w, h, d, lx, ly, lz, color=None, rx=0.0, ry=0.0, rz=0.0):
        R = Euler((rx, ry, rz), 'XYZ').to_matrix().to_4x4() if (rx or ry or rz) else None
        pts = []
        for iz in (0, 1):
            for iy in (0, 1):
                for ix in (0, 1):
                    c = Vector(((ix - 0.5) * w, (iy - 0.5) * h, (iz - 0.5) * d))
                    if R:
                        c = (R @ c.to_4d()).to_3d()
                    pts.append((c.x + lx, c.y + ly + h / 2, c.z + lz))

        def I(ix, iy, iz):
            return ix + iy * 2 + iz * 4
        faces = [
            (I(0, 0, 0), I(0, 0, 1), I(0, 1, 1), I(0, 1, 0)),
            (I(1, 0, 0), I(1, 1, 0), I(1, 1, 1), I(1, 0, 1)),
            (I(0, 1, 0), I(0, 1, 1), I(1, 1, 1), I(1, 1, 0)),
            (I(0, 0, 0), I(0, 1, 0), I(1, 1, 0), I(1, 0, 0)),
            (I(0, 0, 1), I(1, 0, 1), I(1, 1, 1), I(0, 1, 1)),
        ]
        if ly > 0.01 or rx or rz:
            faces.append((I(0, 0, 0), I(1, 0, 0), I(1, 0, 1), I(0, 0, 1)))
        bevel = b in ('concrete', 'concreteDark') and min(w, h, d) >= 0.25
        self._emit(b, pts, faces, color, bevel)

    def cyl(self, b, rt, rb, h, seg, lx, ly, lz, color=None):
        pts, faces = [], []
        for i in range(seg):
            a = 2 * math.pi * i / seg
            pts.append((lx + rb * math.sin(a), ly, lz + rb * math.cos(a)))
        for i in range(seg):
            a = 2 * math.pi * i / seg
            pts.append((lx + rt * math.sin(a), ly + h, lz + rt * math.cos(a)))
        for i in range(seg):
            j = (i + 1) % seg
            faces.append((i, j, seg + j, seg + i))
        faces.append(tuple(seg + i for i in range(seg)))
        if ly > 0.01:
            faces.append(tuple(reversed(range(seg))))
        self._emit(b, pts, faces, color)

    def cone(self, b, r, h, seg, lx, ly, lz, color=None):
        pts = [(lx + r * math.sin(2 * math.pi * i / seg), ly, lz + r * math.cos(2 * math.pi * i / seg)) for i in range(seg)]
        pts.append((lx, ly + h, lz))
        faces = [(i, (i + 1) % seg, seg) for i in range(seg)]
        faces.append(tuple(reversed(range(seg))))
        self._emit(b, pts, faces, color)

    def gable(self, b, w, d, h, lx, ly, lz, color=None, ry=0.0):
        raw = [(-w / 2, 0, d / 2), (w / 2, 0, d / 2), (w / 2, h, 0), (-w / 2, h, 0), (-w / 2, 0, -d / 2), (w / 2, 0, -d / 2)]
        R = Matrix.Rotation(ry, 3, 'Y')
        pts = []
        for p in raw:
            q = R @ Vector(p)
            pts.append((q.x + lx, q.y + ly, q.z + lz))
        faces = [(0, 1, 2, 3), (5, 4, 3, 2), (1, 5, 2), (4, 0, 3)]
        self._emit(b, pts, faces, color)

    def quad_top(self, b, x0, x1, z0, z1, y, color=None):
        self._emit(b, [(x0, y, z0), (x0, y, z1), (x1, y, z1), (x1, y, z0)], [(0, 1, 2, 3)], color)

    # ── bookkeeping ──
    def to_world(self, lx, lz):
        w = self.F @ Vector((lx, 0, lz))
        return w.x, w.z

    def occupy(self, x0, x1, z0, z1):
        pts = [self.to_world(x0, z0), self.to_world(x1, z0), self.to_world(x0, z1), self.to_world(x1, z1)]
        xs, zs = [p[0] for p in pts], [p[1] for p in pts]
        self.occupied.append((min(xs), max(xs), min(zs), max(zs)))

    def blocked(self, x, z, m=0.0):
        for (a0, a1, b0, b1) in self.occupied:
            if a0 - m < x < a1 + m and b0 - m < z < b1 + m:
                return True
        return False

    def tree(self, kind, lx, lz, s=1.0):
        x, z = self.to_world(lx, lz)
        self.trees.append((x, z, kind, s))

    def lamp(self, lx, lz, rot):
        x, z = self.to_world(lx, lz)
        self.lamps.append((x, z, rot + self.frot))


# ═════════════════════════ architecture (port of src/components/masterplan/kit.ts) ═════════════════════════
FLOWERS = ['#e0507a', '#f08bb0', '#9b5fc0', '#f6d04d', '#ffffff', '#ef6f4a']


def flowerbed(B, lx, lz, w, d, r):
    B.box('concrete', w + 0.3, 0.45, d + 0.3, lx, 0, lz, '#cfc9bf')
    B.box('colored', w, 0.05, d, lx, 0.45, lz, '#4a3626')
    x = -w / 2 + 0.45
    while x < w / 2 - 0.2:
        z = -d / 2 + 0.45
        while z < d / 2 - 0.2:
            B.box('colored', 0.55, 0.3 + r() * 0.25, 0.55, lx + x, 0.45, lz + z, FLOWERS[int(r() * len(FLOWERS))])
            z += 0.85
        x += 0.85


def bench(B, lx, lz, ry):
    c, s = math.cos(ry), math.sin(ry)
    B.box('wood', 2.2, 0.1, 0.6, lx, 0.45, lz, None, 0, ry)
    B.box('concrete', 0.3, 0.45, 0.6, lx - 0.9 * c, 0, lz + 0.9 * s, '#bdb7ad', 0, ry)
    B.box('concrete', 0.3, 0.45, 0.6, lx + 0.9 * c, 0, lz - 0.9 * s, '#bdb7ad', 0, ry)


def ribbon_block(B, w, d, floors, fh, lx, lz, wall, y0=0.0):
    H = floors * fh
    B.box('window', w - 0.6, H, d - 0.6, lx, y0, lz)
    for i in range(floors):
        y, hh = y0 + i * fh + 1.3, fh - 1.4
        n = max(1, round(w / 3))
        for j in range(n):
            for s in (-1, 1):
                rb, rc = room()
                B.box(rb, w / n - 0.15, hh, 0.05, lx - w / 2 + (j + 0.5) * w / n, y, lz + s * (d / 2 - 0.6), rc)
        n = max(1, round(d / 3))
        for j in range(n):
            for s in (-1, 1):
                rb, rc = room()
                B.box(rb, 0.05, hh, d / n - 0.15, lx + s * (w / 2 - 0.6), y, lz - d / 2 + (j + 0.5) * d / n, rc)
    for i in range(floors):
        B.box('concrete', w, 1.25, d, lx, y0 + i * fh, lz, wall)
    B.box('concrete', w + 0.2, 1.0, d + 0.2, lx, y0 + H - 0.2, lz, wall)
    n = max(2, round(w / 6))
    for k in range(n + 1):
        for s in (-1, 1):
            B.box('metal', 0.14, H, 0.14, lx - w / 2 + k * w / n, y0, lz + s * (d / 2 - 0.25))
    B.box('roof', w - 0.4, 0.06, d - 0.4, lx, y0 + H + 0.75, lz)
    return y0 + H + 0.8


def car(B, lx, lz, color):
    B.box('colored', 1.8, 0.75, 4.3, lx, 0.25, lz, color)
    B.box('glass', 1.6, 0.6, 2.2, lx, 1.0, lz - 0.2)
    B.box('colored', 1.62, 0.08, 2.0, lx, 1.6, lz - 0.2, color)


def rbox(B, r, b, a0, a1, off, width, h, y, color=None):
    ln, mid = a1 - a0, (a0 + a1) / 2
    if r['dir'] == 'x':
        B.box(b, ln, h, width, mid, y, r['at'] + off, color)
    else:
        B.box(b, width, h, ln, r['at'] + off, y, mid, color)


def roads(B):
    B.frame()

    def in_core(v):
        return abs(v) <= CORE
    for r in ROADS:
        w = r['w']
        if r['dir'] == 'x':
            B.occupied.append((r['frm'], r['to'], r['at'] - w / 2 - 3.2, r['at'] + w / 2 + 3.2))
        else:
            B.occupied.append((r['at'] - w / 2 - 3.2, r['at'] + w / 2 + 3.2, r['frm'], r['to']))
        cross = sorted(
            [dict(at=o['at'], w=o['w']) for o in ROADS
             if o['dir'] != r['dir'] and o['frm'] <= r['at'] <= o['to'] and r['frm'] < o['at'] < r['to']],
            key=lambda c: c['at'])
        stops = [dict(at=r['frm'], w=0)] + cross + [dict(at=r['to'], w=0)]
        for i in range(len(stops) - 1):
            a, b = stops[i], stops[i + 1]
            s0, s1 = a['at'] + a['w'] / 2, b['at'] - b['w'] / 2
            core = in_core(r['at']) and in_core((s0 + s1) / 2)
            B.use('Streets_Core' if core else 'Streets_Outer')
            # asphalt: x-roads own the intersection squares, z-roads stop at their edges
            if r['dir'] == 'x':
                rbox(B, r, 'asphalt', a['at'], b['at'], 0, w, 0.06, 0)
            else:
                rbox(B, r, 'asphalt', s0, s1, 0, w, 0.06, 0)
            if s1 - s0 < 2:
                continue
            sw = 3 if core else 2
            for s in (-1, 1):
                rbox(B, r, 'pavers', s0, s1, s * (w / 2 + sw / 2), sw, 0.18, 0)
                rbox(B, r, 'concrete', s0, s1, s * (w / 2 + 0.1), 0.2, 0.2, 0, '#d4cfc6')
            if not core:
                continue
            y = 0.06
            for s in (-1, 1):
                rbox(B, r, 'paint', s0 + 1, s1 - 1, s * (w / 2 - 0.45), 0.14, 0.012, y)
            if r.get('main'):
                for s in (-1, 1):
                    rbox(B, r, 'paint', s0 + 6, s1 - 6, s * 0.18, 0.14, 0.012, y)
                for s in (-1, 1):
                    t = s0 + 7
                    while t < s1 - 9:
                        rbox(B, r, 'paint', t, t + 3.5, s * w / 4, 0.14, 0.012, y)
                        t += 9
            else:
                t = s0 + 6
                while t < s1 - 8:
                    rbox(B, r, 'paint', t, t + 3, 0, 0.14, 0.012, y)
                    t += 7

            def zebra(c):
                o = -w / 2 + 0.9
                while o <= w / 2 - 0.6:
                    rbox(B, r, 'paint', c - 1.8, c + 1.8, o, 0.6, 0.012, y)
                    o += 1.15
            if a['w'] > 0:
                zebra(s0 + 2.6)
                rbox(B, r, 'paint', s0 + 5.2, s0 + 5.6, w / 4, w / 2 - 0.6, 0.012, y)
            if b['w'] > 0:
                zebra(s1 - 2.6)
                rbox(B, r, 'paint', s1 - 5.6, s1 - 5.2, -w / 4, w / 2 - 0.6, 0.012, y)
            side = 1
            t = s0 + 9
            while t < s1 - 6:
                off = side * (w / 2 + 2.5)
                if r['dir'] == 'x':
                    B.lamp(t, r['at'] + off, P if side > 0 else 0)
                else:
                    B.lamp(r['at'] + off, t, -P / 2 if side > 0 else P / 2)
                side = -side
                t += 22
            t = s0 + 5
            while t < s1 - 4:
                for s in (-1, 1):
                    off = s * (w / 2 + 4.8)
                    if r['dir'] == 'x':
                        B.tree('broad', t, r['at'] + off, 0.85)
                    else:
                        B.tree('broad', r['at'] + off, t, 0.85)
                t += 17 if USE_TREE_LIB else 11  # real trees are heavier: fewer, larger street trees
    B.use('Streets_Core')
    for r in [q for q in ROADS if q['dir'] == 'x' and in_core(q['at'])]:
        for o in [q for q in ROADS if q['dir'] == 'z' and in_core(q['at'])]:
            for sx in (-1, 1):
                for sz in (-1, 1):
                    B.box('pavers', 3, 0.18, 3, o['at'] + sx * (o['w'] / 2 + 1.5), 0, r['at'] + sz * (r['w'] / 2 + 1.5))
    # lawns (own objects with planar bake UVs, nothing else on top of them)
    B.use('Ground_Core')
    B.quad_top('grass', -170, 170, -170, 170, -0.02)
    B.use('Ground_Outer')
    for (x0, x1, z0, z1) in [(-340, 340, -340, -170), (-340, 340, 170, 340), (-340, -170, -170, 170), (170, 340, -170, 170)]:
        B.quad_top('grass', x0, x1, z0, z1, -0.02)


TINTS = [('#f1ebe0', '#cdb89a'), ('#e6e6e2', '#a9adb2'), ('#e6d6bf', '#b98f6e')]


def tower_site(B, t, r, name):
    """site works around a library building: plinth, entrance flowerbeds, cypresses"""
    W, D = LIB_DIMS[TOWER_MODEL[int(name[6:8])]]
    B.use('Streets_Core')
    B.frame(t['x'], t['z'], t['rot'])
    B.box('concreteDark', W + 4, 0.3, D + 4, 0, 0, 0)
    flowerbed(B, -W / 4, D / 2 + 3.2, 4, 1.2, r)
    flowerbed(B, W / 4, D / 2 + 3.2, 4, 1.2, r)
    B.occupy(-W / 2 - 2.5, W / 2 + 2.5, -D / 2 - 2.5, D / 2 + 5)
    B.tree('cypress', -W / 2 - 3.5, D / 2 + 2.5, 1)
    B.tree('cypress', W / 2 + 3.5, D / 2 + 2.5, 1)


def tower(B, t, r, name):
    if USE_LIB:
        return tower_site(B, t, r, name)
    B.use(name)
    B.frame(t['x'], t['z'], t['rot'])
    W, D, N = t['w'], t['d'], t['floors']
    FH, LH, BAL = 3.2, 4.6, 1.8
    tint, accent = TINTS[t['tint']]
    UH = N * FH
    bays = max(5, round(W / 3.7))
    bw = W / bays
    B.box('concreteDark', W + 4, 0.35, D + 2 * BAL + 4, 0, 0, 0)
    B.box('glass', W - 2.2, LH, D - 2.2, 0, 0.35, 0)
    for k in range(bays + 1):
        for s in (-1, 1):
            B.box('concrete', 0.55, LH - 0.35, 0.55, -W / 2 + k * bw, 0.35, s * (D / 2 - 0.3), tint)
    B.box('concrete', 10, 0.35, 3.6, 0, LH - 0.9, D / 2 + 1.8, tint)
    B.box('wood', 9.6, 0.06, 3.3, 0, LH - 0.96, D / 2 + 1.8)
    for s in (-1, 1):
        B.box('metal', 0.18, LH - 1.25, 0.18, s * 4.6, 0.35, D / 2 + 3.4)
    B.box('window', W - 0.8, UH, D - 0.8, 0, LH, 0)
    for sx in (-1, 1):  # behind the side slit
        B.box('colored', 0.05, UH, 1.6, sx * (W / 2 - 0.75), LH, 0, '#3a3f47')
    for i in range(N + 1):
        y = LH + i * FH
        if i in (0, N):
            B.box('concrete', W + 0.4, 0.32, D + 2 * BAL, 0, y - 0.32, 0, tint)
        else:  # balcony strips only: the slab inside the glazing is never seen and would waste bake texels
            for s in (-1, 1):
                B.box('concrete', W + 0.4, 0.32, BAL + 0.45, 0, y - 0.32, s * (D / 2 + BAL / 2 - 0.22), tint)
        if i == N:
            break
        for s in (-1, 1):
            B.box('railGlass', W - 0.2, 1.05, 0.05, 0, y, s * (D / 2 + BAL - 0.08))
            B.box('metal', W, 0.07, 0.11, 0, y + 1.05, s * (D / 2 + BAL - 0.08))
        for k in range(bays):
            x = -W / 2 + (k + 0.5) * bw
            for s in (-1, 1):
                rb, rc = room()
                B.box(rb, bw - 0.2, FH - 0.45, 0.05, x, y + 0.05, s * (D / 2 - 0.75), rc)
                B.box('metal', 0.08, FH - 0.32, 0.08, x, y, s * (D / 2 - 0.36))
                B.box('metal', bw - 0.3, 0.08, 0.08, x, y + 2.3, s * (D / 2 - 0.36))
            if (k + i + t['variant']) % 3 == 0:
                B.box('wood', bw - 0.6, FH - 0.55, 0.12, x, y + 0.12, D / 2 - 0.34)
            if (k + 2 * i + t['variant']) % 4 == 0:
                B.box('wood', bw - 0.6, FH - 0.55, 0.12, x, y + 0.12, -(D / 2 - 0.34))
    for k in range(bays + 1):
        for s in (-1, 1):
            B.box('concrete', 0.26, UH, BAL, -W / 2 + k * bw, LH, s * (D / 2 + BAL / 2), accent)
    pw = (D - 0.8 - 1.4) / 2
    for sx in (-1, 1):
        for sz in (-1, 1):
            B.box('concrete', 0.5, UH, pw, sx * (W / 2 - 0.15), LH, sz * (0.7 + pw / 2), tint)
    yT = LH + UH
    for s in (-1, 1):
        B.box('concrete', W + 0.4, 1.1, 0.3, 0, yT, s * (D / 2 + BAL - 0.15), accent)
        B.box('concrete', 0.3, 1.1, D + 2 * BAL, s * (W / 2 + 0.05), yT, 0, accent)
    B.box('roof', W, 0.06, D + 2 * BAL - 0.6, 0, yT, 0)
    B.box('concreteDark', 6, 2.8, 5, -W / 4, yT, -1)
    B.box('metal', 2.2, 1.2, 2.2, -W / 4 + 4.5, yT, -2.5)
    # rooftop clutter: AC units, antenna, solar panels
    for k in range(5):
        B.box('metal', 1.0, 0.8, 0.9, -W / 2 + 2 + k * 1.4, yT, D / 2 + BAL - 2.0)
        B.box('colored', 0.7, 0.05, 0.7, -W / 2 + 2 + k * 1.4, yT + 0.8, D / 2 + BAL - 2.0, '#d9dde2')
    B.cyl('metal', 0.05, 0.08, 4.5, 6, -W / 4 - 2.2, yT + 2.8, -2.0)
    if t['variant'] % 2 == 1:
        for row in range(2):
            for k in range(5):
                B.box('colored', 1.6, 0.06, 1.0, W / 4 - 3.6 + k * 1.8, yT + 0.6, -1.0 + row * 2.2, '#1d2b45', -0.45)
                B.box('metal', 0.08, 0.6, 0.08, W / 4 - 3.6 + k * 1.8, yT, -1.0 + row * 2.2)
    if t['variant'] % 2 == 0:
        for k in range(6):
            B.box('wood', 0.18, 0.25, 6, W / 4 - 3.5 + k * 1.4, yT + 2.6, 1)
        for sx in (-1, 1):
            for sz in (-1, 1):
                B.box('metal', 0.14, 2.6, 0.14, W / 4 + sx * 3.6, yT, 1 + sz * 2.8)
        B.box('colored', 3, 0.5, 1, W / 4, yT, 3.6, '#4f7f45')
    flowerbed(B, -7.5, D / 2 + BAL + 2.2, 4, 1.2, r)
    flowerbed(B, 7.5, D / 2 + BAL + 2.2, 4, 1.2, r)
    B.occupy(-W / 2 - 2, W / 2 + 2, -D / 2 - BAL - 2, D / 2 + BAL + 4)
    B.tree('cypress', -W / 2 - 3, D / 2 + BAL + 2, 1)
    B.tree('cypress', W / 2 + 3, D / 2 + BAL + 2, 1)


def pool_area(B, r):
    B.use('Pool')
    B.frame(0, 0, 0)
    DW, DD, PW, PD, Hd = 52, 30, 32, 12, 0.45
    B.box('pavers', DW, Hd, (DD - PD) / 2, 0, 0, -(PD / 2 + (DD - PD) / 4))
    B.box('pavers', DW, Hd, (DD - PD) / 2, 0, 0, PD / 2 + (DD - PD) / 4)
    for s in (-1, 1):
        B.box('pavers', (DW - PW) / 2, Hd, PD, s * (PW / 2 + (DW - PW) / 4), 0, 0)
    B.box('poolTile', PW, 0.08, PD, 0, 0, 0)
    for s in (-1, 1):
        B.box('poolTile', PW, Hd - 0.05, 0.08, 0, 0.05, s * (PD / 2 - 0.04))
        B.box('poolTile', 0.08, Hd - 0.05, PD, s * (PW / 2 - 0.04), 0.05, 0)
        B.box('concrete', PW + 1.2, 0.1, 0.6, 0, Hd, s * (PD / 2 + 0.3), '#f4f2ec')
        B.box('concrete', 0.6, 0.1, PD, s * (PW / 2 + 0.3), Hd, 0, '#f4f2ec')
    B.box('water', PW - 0.2, 0.02, PD - 0.2, 0, Hd - 0.14, 0)
    for s in (-1, 1):
        B.box('wood', 42, 0.06, 5.5, 0, Hd, s * (PD / 2 + 4))
        for i in range(10):
            x, z = -18 + i * 4, s * (PD / 2 + 4)
            B.box('wood', 0.8, 0.28, 2.0, x, Hd + 0.06, z)
            B.box('colored', 0.74, 0.1, 1.3, x, Hd + 0.34, z + s * 0.3, '#f6f3ec')
            B.box('colored', 0.74, 0.1, 0.75, x, Hd + 0.42, z - s * 0.75, '#f6f3ec', s * 0.6)
            if i % 2 == 0:
                B.cyl('metal', 0.05, 0.05, 2.5, 6, x + 2, Hd + 0.06, z)
                B.cone('colored', 1.7, 0.55, 10, x + 2, Hd + 2.33, z, '#f2ebdc' if i % 4 == 0 else '#e7d3b0')
        B.box('colored', DW + 1, 1.1, 1, 0, 0, s * (DD / 2 + 0.5), '#3e6b3a')
    for s in (-1, 1):
        B.box('colored', 1, 1.1, DD - 8, s * (DW / 2 + 0.5), 0, 0, '#3e6b3a')
    flowerbed(B, -DW / 2 - 3, -DD / 2 - 3, 3, 3, r)
    flowerbed(B, DW / 2 + 3, -DD / 2 - 3, 3, 3, r)
    B.occupy(-DW / 2 - 5, DW / 2 + 5, -DD / 2 - 5, DD / 2 + 5)
    B.use('Streets_Core')
    B.frame()
    B.box('pavers', 6, 0.1, 10, 0, 0, 20)
    for s in (-1, 1):
        B.box('pavers', 46, 0.1, 4, s * 50, 0, 0)
    B.occupied += [(-3, 3, 15, 25), (-74, 74, -2, 2)]


def square(B, r):
    B.use('Square_Mesh')
    B.frame(0, 38, 0)
    B.box('pavers', 42, 0.12, 28, 0, 0, 0)
    B.cyl('concrete', 7, 7.2, 0.6, 40, 0, 0.12, 0, '#e8e4dc')
    B.cyl('water', 6.5, 6.5, 0.05, 40, 0, 0.62, 0)
    B.cyl('concrete', 1.6, 2.2, 1.2, 20, 0, 0.6, 0, '#dcd7cd')
    B.cyl('concrete', 2.6, 0.5, 0.5, 20, 0, 1.8, 0, '#e8e4dc')
    B.cyl('water', 0.25, 0.4, 1.6, 8, 0, 2.3, 0)
    for i in range(8):
        a = i / 8 * 2 * P + P / 8
        bench(B, math.cos(a) * 10.5, math.sin(a) * 10.5, -a + P / 2)
    for sx in (-1, 1):
        for sz in (-1, 1):
            B.box('concrete', 3.4, 0.7, 3.4, sx * 17, 0.12, sz * 10, '#cfc9bf')
            B.tree('round', sx * 17, sz * 10, 1.1)
    flowerbed(B, -8, -11.5, 9, 1.6, r)
    flowerbed(B, 8, -11.5, 9, 1.6, r)
    for sx in (-1, 1):
        B.lamp(sx * 13, 0, 0)
    B.occupy(-22, 22, -14, 14)


def playground(B):
    B.use('Playground_Mesh')
    B.frame(0, -90, 0)
    B.box('colored', 26, 0.1, 18, 0, 0, 0, '#c4593e')
    B.box('colored', 10, 0.12, 8, 6, 0, 3, '#3f78b8')
    for x in (-10, -3):
        B.box('metal', 0.14, 4.2, 0.14, x, 0, -4.4, None, 0.2)
        B.box('metal', 0.14, 4.2, 0.14, x, 0, -3.6, None, -0.2)
    B.box('metal', 7.4, 0.16, 0.16, -6.5, 4.0, -4)
    for x in (-8.6, -6.5, -4.4):
        B.box('metal', 0.03, 2.7, 0.03, x - 0.3, 1.35, -4)
        B.box('metal', 0.03, 2.7, 0.03, x + 0.3, 1.35, -4)
        B.box('colored', 0.75, 0.08, 0.35, x, 1.3, -4, '#f5c451')
    for sx in (-1, 1):
        for sz in (-1, 1):
            B.box('metal', 0.16, 3.6, 0.16, 4 + sx * 1.4, 0, -4 + sz * 1.4)
    B.box('colored', 3.2, 0.15, 3.2, 4, 1.8, -4, '#3f78b8')
    B.gable('colored', 3.4, 3.4, 1.4, 4, 3.6, -4, '#e86d4f')
    B.box('colored', 4.8, 0.2, 1.3, 7.4, 0.8, -4, '#f5c451', 0, 0, -0.42)
    B.cone('colored', 2.6, 3, 4, -6, 0.1, 4.5, '#e86d4f')
    for s in (-1, 1):
        B.box('wood', 6, 0.35, 0.3, 6, 0.1, 3.2 + s * 2)
        B.box('wood', 0.3, 0.35, 4, 6 + s * 3, 0.1, 3.2)
    B.box('colored', 5.6, 0.25, 3.8, 6, 0.1, 3.2, '#e6cf9a')
    bench(B, -2, 7.8, 0)
    bench(B, 2, 7.8, 0)
    for s in (-1, 1):
        B.box('metal', 26, 0.06, 0.06, 0, 1.0, s * 9)
        B.box('metal', 0.06, 0.06, 18, s * 13, 1.0, 0)
        x = -13.0
        while x <= 13:
            B.box('metal', 0.06, 1.05, 0.06, x, 0, s * 9)
            x += 2.6
    B.occupy(-14, 14, -10, 10)
    B.tree('broad', -16, -6, 1.2)
    B.tree('broad', 16, 6, 1.2)


def daycare(B, r):
    B.use('Daycare_Mesh')
    B.frame(-117, -20, 0)
    W, D, fh = 30, 12, 3.7
    B.box('concreteDark', W + 2, 0.3, D + 2, 0, 0, -10)
    B.box('glass', W - 0.6, 2 * fh, D - 0.6, 0, 0.3, -10)
    cols = ['#f3c654', '#ef8a6a', '#8fcfb4', '#89b6e6']
    for i in range(2):
        B.box('concrete', W + 0.3, 0.45, D + 0.3, 0, 0.3 + i * fh, -10, '#f6f4ef')
        for k in range(7):
            x = -W / 2 + (k + 0.5) * (W / 7)
            if (k + i) % 2:
                B.box('colored', W / 7 - 0.4, fh - 0.6, 0.2, x, 0.85 + i * fh, -10 + D / 2 - 0.15, cols[(k + i) % 4])
            if (k + i) % 3 == 0:
                B.box('colored', W / 7 - 0.4, fh - 0.6, 0.2, x, 0.85 + i * fh, -10 - D / 2 + 0.15, cols[(k + 1) % 4])
    B.box('concrete', W + 0.6, 0.8, D + 0.6, 0, 0.3 + 2 * fh, -10, '#f6f4ef')
    B.box('roof', W - 0.4, 0.06, D - 0.4, 0, 1.1 + 2 * fh, -10)
    B.box('wood', 8, 0.25, 3, 0, 3.4, -10 + D / 2 + 1.5)
    B.box('colored', 30, 0.08, 18, 0, 0, 9, '#7dbb6c')
    for s in (-1, 1):
        B.box('wood', 30, 0.12, 0.08, 0, 1.0, 9 + s * 9)
        B.box('wood', 0.08, 0.12, 18, s * 15, 1.0, 9)
    x = -15.0
    while x <= 15:
        for s in (-1, 1):
            B.box('wood', 0.1, 1.1, 0.1, x, 0, 9 + s * 9)
        x += 1.5
    z = 0.0
    while z <= 18:
        for s in (-1, 1):
            B.box('wood', 0.1, 1.1, 0.1, s * 15, 0, z)
        z += 1.5
    for (x, z, c) in [(-9, 12, '#f3c654'), (-4, 14, '#89b6e6'), (8, 13, '#ef8a6a')]:
        B.box('colored', 2.4, 1.8, 2.4, x, 0, z, c)
        B.gable('colored', 2.8, 2.8, 1.2, x, 1.8, z, '#ffffff')
    B.box('colored', 5, 0.12, 4, 6, 0.08, 4, '#e6cf9a')
    flowerbed(B, -10, -2.2, 6, 1.2, r)
    B.occupy(-17, 17, -18, 19)
    B.tree('round', -12, 5, 1)
    B.tree('round', 12, 5, 1)


def school(B, r):
    B.use('ElementarySchool_Mesh')
    B.frame(-117, -110, 0)
    tuff = '#d29b7b'
    ribbon_block(B, 40, 14, 3, 3.8, 0, -11, tuff)
    ribbon_block(B, 14, 24, 3, 3.8, -13, 7, tuff)
    B.box('concrete', 10, 0.4, 4, -13, 3.2, 21, '#efe9df')
    B.box('colored', 30, 0.05, 24, 12, 0, 9, '#b5533c')
    B.box('colored', 24, 0.07, 18, 12, 0, 9, '#4f8f4a')
    for s in (-1, 1):
        B.box('paint', 24, 0.01, 0.12, 12, 0.07, 9 + s * 8.8)
        B.box('paint', 0.12, 0.01, 17.6, 12 + s * 11.8, 0.07, 9)
        B.box('metal', 0.1, 2.2, 0.1, 12 + s * 11.6, 0.07, 6.5)
        B.box('metal', 0.1, 2.2, 0.1, 12 + s * 11.6, 0.07, 11.5)
        B.box('metal', 0.1, 0.1, 5, 12 + s * 11.6, 2.2, 9)
    B.box('paint', 0.12, 0.01, 17.6, 12, 0.07, 9)
    B.cyl('metal', 0.08, 0.1, 11, 8, 3, 0, 20)
    B.box('colored', 3, 0.6, 0.05, 4.55, 9.6, 20, '#d90012')
    B.box('colored', 3, 0.6, 0.05, 4.55, 9.0, 20, '#0033a0')
    B.box('colored', 3, 0.6, 0.05, 4.55, 8.4, 20, '#f2a800')
    flowerbed(B, 6, -2.5, 8, 1.2, r)
    B.occupy(-21, 28, -19, 22)
    for x in range(-20, 21, 5):
        B.tree('cypress', x, -20.5, 1.1)


def hospital(B):
    B.use('Hospital_Mesh')
    B.frame(117, -104, 0)
    white = '#f4f4f1'
    y_top = ribbon_block(B, 44, 16, 3, 4.2, 0, -4, white)
    ribbon_block(B, 16, 20, 3, 4.2, 0, 14, white)
    B.box('concrete', 16, 0.45, 7, 0, 4.2, 27, white)
    for s in (-1, 1):
        B.box('metal', 0.25, 4.2, 0.25, s * 7.2, 0, 30)
    B.box('asphalt', 18, 0.05, 8, 0, 0, 29)
    B.box('colored', 4, 1.2, 0.2, 0, 9.4, 24.1, '#e03131')
    B.box('colored', 1.2, 4, 0.2, 0, 8, 24.1, '#e03131')
    B.cyl('colored', 6, 6, 0.08, 32, 12, y_top - 0.05, -4, '#4a4d54')
    B.box('paint', 0.6, 0.02, 4.4, 10.8, y_top + 0.03, -4)
    B.box('paint', 0.6, 0.02, 4.4, 13.2, y_top + 0.03, -4)
    B.box('paint', 2.4, 0.02, 0.6, 12, y_top + 0.03, -4)
    B.box('concreteDark', 8, 2.6, 6, -12, y_top - 0.05, -5)
    B.occupy(-24, 24, -14, 33)
    for x in range(-21, 22, 6):
        B.tree('cypress', x, -14, 1.1)


def business(B):
    B.use('CommunityCenter_Mesh')
    B.frame(117, -20, 0)
    B.box('glass', 39, 6.5, 27, 0, 0, 0)
    B.box('concrete', 40.6, 0.7, 28.6, 0, 6.5, 0, '#e9e6e0')
    for k in range(9):
        for s in (-1, 1):
            B.box('metal', 0.3, 6.5, 0.3, -19.5 + k * 4.875, 0, s * 13.9)
    B.box('emissive', 12, 1.2, 0.2, -10, 4.6, 14.3)
    tx, tz, y0, W, D, H = 5, -2, 7.2, 22, 20, 42
    B.box('window', W, H, D, tx, y0, tz)
    y = y0 + 0.3
    while y < y0 + H - 1:
        for k in range(8):
            for s in (-1, 1):
                rb, rc = office()
                B.box(rb, W / 8 - 0.2, 2.6, 0.05, tx - W / 2 + (k + 0.5) * W / 8, y, tz + s * (D / 2 - 0.5), rc)
        for k in range(7):
            for s in (-1, 1):
                rb, rc = office()
                B.box(rb, 0.05, 2.6, D / 7 - 0.2, tx + s * (W / 2 - 0.5), y, tz - D / 2 + (k + 0.5) * D / 7, rc)
        y += 3.5
    y = y0
    while y <= y0 + H + 0.01:
        B.box('metal', W + 0.3, 0.22, D + 0.3, tx, y, tz)
        y += 3.5
    for k in range(9):
        for s in (-1, 1):
            B.box('metal', 0.14, H, 0.3, tx - W / 2 + k * W / 8, y0, tz + s * (D / 2 + 0.05))
    for k in range(8):
        for s in (-1, 1):
            B.box('metal', 0.3, H, 0.14, tx + s * (W / 2 + 0.05), y0, tz - D / 2 + k * D / 7)
    for s in (-1, 1):
        B.box('metal', W + 0.6, 2.6, 0.3, tx, y0 + H, tz + s * (D / 2 + 0.15))
        B.box('metal', 0.3, 2.6, D + 0.6, tx + s * (W / 2 + 0.15), y0 + H, tz)
    B.box('roof', W, 0.06, D, tx, y0 + H, tz)
    B.box('pavers', 40, 0.12, 8, 0, 0, 18)
    B.occupy(-21, 21, -15, 22)


def shopping(B, r):
    B.use('ShoppingCenter_Mesh')
    B.frame(117, 104, P)
    W, D = 46, 32
    B.box('glass', W - 1, 5.5, D - 1, 0, 0, 0)
    B.box('concrete', W, 7.5, D, 0, 5.5, 0, '#ebe6dc')
    x = -W / 2 + 1
    while x <= W / 2 - 1:
        B.box('wood', 0.16, 6.2, 0.3, x, 6.1, D / 2 + 0.1)
        x += 0.8
    B.box('concrete', W + 0.4, 0.9, D + 0.4, 0, 13, 0, '#ebe6dc')
    B.box('roof', W - 0.6, 0.06, D - 0.6, 0, 13.5, 0)
    B.box('concrete', W, 0.45, 5, 0, 5.3, D / 2 + 2.5, '#f2efe8')
    x = -W / 2 + 1
    while x <= W / 2:
        B.box('metal', 0.25, 5.3, 0.25, x, 0, D / 2 + 4.6)
        x += 6
    B.box('colored', 20, 1.8, 0.3, 0, 10.2, D / 2 + 0.35, '#25282e')
    B.box('emissive', 16, 1.0, 0.1, 0, 10.6, D / 2 + 0.55)
    B.box('asphalt', W, 0.05, 17, 0, 0, D / 2 + 13)
    colors = ['#c9ccd2', '#1f2329', '#8b1e2b', '#f2f2f2', '#2f4d7a', '#6b6f75']
    for z in (D / 2 + 8, D / 2 + 18):
        x = -W / 2 + 2
        while x <= W / 2 - 2:
            B.box('paint', 0.12, 0.01, 5, x, 0.05, z)
            if r() > 0.35 and x < W / 2 - 3:
                car(B, x + 1.35, z, colors[int(r() * len(colors))])
            x += 2.7
    B.occupy(-W / 2 - 1, W / 2 + 1, -D / 2 - 2, D / 2 + 22)


def park(B, r):
    B.use('Park')
    B.frame(0, 82, 0)
    B.box('pavers', 3, 0.1, 30, 0, 0, 0)
    B.box('pavers', 60, 0.1, 3, 0, 0, 0)
    B.cyl('pavers', 6, 6, 0.12, 32, 0, 0, 0)
    for sx in (-1, 1):
        for sz in (-1, 1):
            flowerbed(B, sx * 12, sz * 5, 8, 2, r)
    for sx in (-1, 1):
        bench(B, sx * 6, -2.5, 0)
        bench(B, sx * 6, 2.5, P)
    B.occupy(-30, 30, -2, 2)
    B.occupy(-2, 2, -15, 15)
    B.occupy(-17, 17, -7, 7)


def neighbourhood(B, r):
    B.use('Neighborhood')
    B.frame()
    walls = ['#efe4d2', '#e8d2b8', '#d9c3a5', '#f2efe8', '#d29b7b', '#e6dccb']
    roofs = ['#9a4b35', '#7d5a4a', '#5e6066', '#a65d3f', '#8a3f2c']
    gx = -WORLD_HALF + 14
    while gx < WORLD_HALF - 8:
        gz = -WORLD_HALF + 14
        while gz < WORLD_HALF - 8:
            if abs(gx) < 172 and abs(gz) < 172:
                gz += 24
                continue
            x, z = gx + (r() - 0.5) * 4, gz + (r() - 0.5) * 4
            w, d = 8 + r() * 5, 7 + r() * 3
            fl = 2 if r() > 0.55 else 1
            h = fl * 3.1
            if B.blocked(x, z, max(w, d) / 2 + 1):
                gz += 24
                continue
            rot = 0 if r() > 0.5 else P / 2
            B.frame(x, z, rot)
            B.box('concrete', w, h, d, 0, 0, 0, walls[int(r() * len(walls))])
            B.gable('colored', w + 0.8, d + 0.8, 2.2 + r(), 0, h, 0, roofs[int(r() * len(roofs))])
            for f in range(fl):
                for s in (-1, 1):
                    for k in (-1, 1):
                        B.box('colored', 1.2, 1.3, 0.1, k * w / 4, 0.9 + f * 3.1, s * (d / 2 + 0.03), '#2b3440')
            B.occupy(-w / 2 - 1, w / 2 + 1, -d / 2 - 1, d / 2 + 1)
            B.frame()
            gz += 24
        gx += 24


def layout():
    B = Builder()
    r = rng(2024)
    roads(B)
    road_count = len(B.occupied)
    for i, t in enumerate(TOWERS):
        tower(B, t, r, f'Tower_{i + 1:02d}')
    pool_area(B, r)
    square(B, r)
    playground(B)
    daycare(B, r)
    school(B, r)
    hospital(B)
    business(B)
    shopping(B, r)
    park(B, r)
    neighbourhood(B, r)
    B.frame()
    occ = B.occupied[road_count:]
    B.trees = [t for t in B.trees if not any(o[0] - 1 < t[0] < o[1] + 1 and o[2] - 1 < t[1] < o[3] + 1 for o in occ)]
    kinds = ['broad', 'broad', 'round', 'cypress']

    def fill(half, outer, count):
        n = 0
        for _ in range(count * 12):
            if n >= count:
                break
            x, z = (r() * 2 - 1) * half, (r() * 2 - 1) * half
            if outer:
                if abs(x) < 170 and abs(z) < 170:
                    continue
            elif abs(x) > 150 or abs(z) > 150:
                continue
            if B.blocked(x, z, 2.5):
                continue
            if any((t[0] - x) ** 2 + (t[1] - z) ** 2 < 25 for t in B.trees):
                continue
            B.trees.append((x, z, kinds[int(r() * len(kinds))], 0.75 + r() * 0.7))
            n += 1
    fill(150, False, 100 if USE_TREE_LIB else 150)
    fill(WORLD_HALF - 6, True, 220)
    return B


# ═════════════════════════ Blender scene ═════════════════════════
def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for c in (bpy.data.meshes, bpy.data.materials, bpy.data.images, bpy.data.objects):
        for x in list(c):
            c.remove(x)


def img(folder):
    path = os.path.join(TEX, folder, 'diff.jpg')
    return bpy.data.images.load(path, check_existing=True) if os.path.exists(path) else None


def principled(m):
    m.use_nodes = True
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    return nt, bsdf


def set_in(bsdf, name, val):
    if name in bsdf.inputs:
        bsdf.inputs[name].default_value = val


def add_grime(nt, src):
    """vertical rain streaks + contact darkening (AO) so concrete looks lived-in in the bake"""
    tc = nt.nodes.new('ShaderNodeTexCoord')
    mp = nt.nodes.new('ShaderNodeMapping')
    mp.inputs['Scale'].default_value = (2.5, 2.5, 0.12)
    nt.links.new(tc.outputs['Object'], mp.inputs['Vector'])
    nz = nt.nodes.new('ShaderNodeTexNoise')
    nz.inputs['Scale'].default_value = 3.0
    nz.inputs['Detail'].default_value = 4.0
    nt.links.new(mp.outputs['Vector'], nz.inputs['Vector'])
    mr = nt.nodes.new('ShaderNodeMapRange')
    mr.inputs['From Min'].default_value = 0.45
    mr.inputs['From Max'].default_value = 0.75
    mr.inputs['To Min'].default_value = 1.0
    mr.inputs['To Max'].default_value = 0.74
    nt.links.new(nz.outputs['Fac'], mr.inputs['Value'])
    ao = nt.nodes.new('ShaderNodeAmbientOcclusion')
    ao.inputs['Distance'].default_value = 0.8
    mr2 = nt.nodes.new('ShaderNodeMapRange')
    mr2.inputs['To Min'].default_value = 0.6
    mr2.inputs['To Max'].default_value = 1.0
    nt.links.new(ao.outputs['AO'], mr2.inputs['Value'])
    m1 = nt.nodes.new('ShaderNodeVectorMath')
    m1.operation = 'MULTIPLY'
    nt.links.new(src, m1.inputs[0])
    nt.links.new(mr.outputs['Result'], m1.inputs[1])
    m2 = nt.nodes.new('ShaderNodeVectorMath')
    m2.operation = 'MULTIPLY'
    nt.links.new(m1.outputs[0], m2.inputs[0])
    nt.links.new(mr2.outputs['Result'], m2.inputs[1])
    return m2.outputs[0]


def make_material(name, color='#ffffff', tex=None, vcol=False, rough=0.85, metal=0.0, alpha=1.0,
                  emit=None, emit_strength=0.0, grime=False):
    m = bpy.data.materials.new(name)
    nt, bsdf = principled(m)
    set_in(bsdf, 'Base Color', hex_lin(color))
    set_in(bsdf, 'Roughness', rough)
    set_in(bsdf, 'Metallic', metal)
    src = None
    if tex:
        im = img(tex)
        if im:
            uv = nt.nodes.new('ShaderNodeUVMap')
            uv.uv_map = 'UVMap'
            tn = nt.nodes.new('ShaderNodeTexImage')
            tn.image = im
            nt.links.new(uv.outputs[0], tn.inputs[0])
            src = tn.outputs['Color']
    if vcol:
        vc = nt.nodes.new('ShaderNodeVertexColor')
        vc.layer_name = 'Col'
        if src is not None:
            mul = nt.nodes.new('ShaderNodeVectorMath')
            mul.operation = 'MULTIPLY'
            nt.links.new(src, mul.inputs[0])
            nt.links.new(vc.outputs['Color'], mul.inputs[1])
            src = mul.outputs[0]
        else:
            src = vc.outputs['Color']
    elif src is not None and color.lower() != '#ffffff':
        mul = nt.nodes.new('ShaderNodeVectorMath')
        mul.operation = 'MULTIPLY'
        nt.links.new(src, mul.inputs[0])
        mul.inputs[1].default_value = hex_lin(color)[:3]
        src = mul.outputs[0]
    if src is not None and grime:
        src = add_grime(nt, src)
    if src is not None:
        nt.links.new(src, bsdf.inputs['Base Color'])
    if alpha < 1:
        set_in(bsdf, 'Alpha', alpha)
        if hasattr(m, 'surface_render_method'):
            m.surface_render_method = 'BLENDED'
        if hasattr(m, 'blend_method'):
            try:
                m.blend_method = 'BLEND'
            except Exception:
                pass
    if emit:
        set_in(bsdf, 'Emission Color', hex_lin(emit))
        set_in(bsdf, 'Emission Strength', emit_strength)
    return m


MATS = {}


def build_materials():
    MATS.update({
        # metal is baked with metallic=0 (glossy is not baked) so it reads as dark anodised aluminium
        'concrete': make_material('M_Concrete', tex='plaster', vcol=True, rough=0.88, grime=True),
        'concreteDark': make_material('M_ConcreteDark', '#a9a49b', tex='plaster', rough=0.9, grime=True),
        'wood': make_material('M_Wood', '#e6bd92', tex='wood_deck', rough=0.7),
        'metal': make_material('M_Metal', '#3a3d44', rough=0.4),
        'roof': make_material('M_Roof', '#8a8782', rough=0.95),
        'asphalt': make_material('M_Asphalt', '#b4b4b4', tex='asphalt', rough=0.95),
        'paint': make_material('M_Paint', '#f2f2ec', rough=0.6),
        'pavers': make_material('M_Pavers', '#efe9de', tex='pavers', rough=0.85),
        'grass': make_material('M_Grass', '#ffffff', tex='grass', rough=1.0),
        'poolTile': make_material('M_PoolTile', tex='pool_tiles', rough=0.3),
        'colored': make_material('M_Painted', vcol=True, rough=0.8),
        # not baked (live PBR in the browser)
        'glass': make_material('Glass', '#6f8aa0', rough=0.08, metal=0.55),
        'railGlass': make_material('GlassRailing', '#d4e8ef', rough=0.05, metal=0.1, alpha=0.35),
        'emissive': make_material('SignGold', '#f5c451', rough=0.5, emit='#f5b84a', emit_strength=3.0),
        'water': make_material('PoolWater', '#33b4dc', rough=0.04, metal=0.1),
        'window': make_material('GlassWindow', '#9fb4c4', rough=0.05, metal=0.2, alpha=0.45),
    })
    lit = bpy.data.materials.new('M_RoomLight')
    nt, bsdf = principled(lit)
    vc = nt.nodes.new('ShaderNodeVertexColor')
    vc.layer_name = 'Col'
    nt.links.new(vc.outputs['Color'], bsdf.inputs['Base Color'])
    nt.links.new(vc.outputs['Color'], bsdf.inputs['Emission Color'])
    set_in(bsdf, 'Emission Strength', 1.4)
    MATS['roomLight'] = lit


def box_uv(me, tile=3.0):
    uvl = me.uv_layers.new(name='UVMap')
    co = [v.co for v in me.vertices]
    data = uvl.data
    for poly in me.polygons:
        n = poly.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for li in poly.loop_indices:
            p = co[me.loops[li].vertex_index]
            if az >= ax and az >= ay:
                u, v = p.x, p.y
            elif ax >= ay:
                u, v = p.y, p.z
            else:
                u, v = p.x, p.z
            data[li].uv = (u / tile, v / tile)


def make_object(md, coll, parent=None, origin=(0.0, 0.0)):
    me = bpy.data.meshes.new(md.name)
    ox, oy = origin
    verts = [(v[0] - ox, v[1] - oy, v[2]) for v in md.v]
    me.from_pydata(verts, [], md.f)
    me.update()
    for b in md.mats:
        me.materials.append(MATS[b])
    me.polygons.foreach_set('material_index', md.fm)
    if any(b in md.mats for b in ('concrete', 'colored', 'roomLight')):
        ca = me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
        cols = []
        cache = {}
        for poly, c in zip(me.polygons, md.fc):
            lin = cache.get(c) or cache.setdefault(c, hex_lin(c))
            cols.extend(lin * poly.loop_total)
        ca.data.foreach_set('color', cols)
    box_uv(me)
    ob = bpy.data.objects.new(md.name, me)
    coll.objects.link(ob)
    if md.bev and md.kind == 'bake' and not md.name.startswith(('Streets_', 'Ground_')):
        vg = ob.vertex_groups.new(name='BEVEL')
        vg.add(sorted(set(md.bev)), 1.0, 'REPLACE')
        mod = ob.modifiers.new('Bevel', 'BEVEL')
        mod.width = 0.05
        mod.segments = 1
        mod.limit_method = 'VGROUP'
        mod.vertex_group = 'BEVEL'
        mod.use_clamp_overlap = True
    ob.location = (ox, oy, 0)
    if parent:
        ob.parent = parent
        ob.matrix_parent_inverse = parent.matrix_world.inverted()
    ob['noerling_bake'] = md.kind == 'bake'
    return ob


def _blob(bm, radius, center, amp, rr, subdiv=1):
    res = bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=radius)
    for v in res['verts']:
        v.co *= 1.0 + (rr() - 0.5) * amp
        v.co.z *= 0.85
    bmesh.ops.translate(bm, verts=res['verts'], vec=center)
    return list({f for v in res['verts'] for f in v.link_faces})


def _cone(bm, r1, r2, depth, center, seg=8, rot=None):
    res = bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r1, radius2=r2, depth=depth)
    if rot is not None:
        bmesh.ops.rotate(bm, verts=res['verts'], cent=(0, 0, 0), matrix=rot)
    bmesh.ops.translate(bm, verts=res['verts'], vec=center)
    return list({f for v in res['verts'] for f in v.link_faces})


def tree_templates(coll):
    """3 species x 3 silhouettes x colour variants; low-poly but organic. Used as linked duplicates."""
    leaf = {
        'broad': ['#4f7a35', '#5c8a3c', '#41692e', '#6b9442', '#b59a3e'],
        'cypress': ['#2f4a2c', '#36553a'],
        'round': ['#6e9a4a', '#7fa955', '#d98aa8'],
    }
    trunk = make_material('TreeTrunk', '#5a4332', rough=1)
    out = {}
    for kind, cols in leaf.items():
        for shape in range(3):
            rr = rng(1000 + shape * 17 + len(kind))
            for ci, c in enumerate(cols):
                bm = bmesh.new()
                crown = []
                wood = []
                if kind == 'broad':
                    crown += _blob(bm, 2.2, (0, 0, 4.9), 0.35, rr)
                    n = 5 + shape
                    for i in range(n):
                        a = i / n * 2 * math.pi + rr() * 0.6
                        d = 1.3 + rr() * 0.6
                        crown += _blob(bm, 1.25 + rr() * 0.55, (math.cos(a) * d, math.sin(a) * d, 4.1 + rr() * 1.6), 0.4, rr)
                    wood += _cone(bm, 0.3, 0.17, 3.4, (0, 0, 1.7), 7)
                    for i in range(3):
                        a = i / 3 * 2 * math.pi + shape
                        rot = Matrix.Rotation(0.75, 3, Vector((math.sin(a), -math.cos(a), 0)))
                        wood += _cone(bm, 0.13, 0.05, 2.0, (math.cos(a) * 0.55, math.sin(a) * 0.55, 3.6), 5, rot)
                elif kind == 'cypress':
                    h = 1.0 + shape * 0.15
                    crown += _cone(bm, 1.2, 0.75, 3.6 * h, (0, 0, 2.6 * h), 9)
                    crown += _cone(bm, 0.95, 0.45, 3.2 * h, (0, 0, 5.2 * h), 9)
                    crown += _cone(bm, 0.6, 0.0, 2.8 * h, (0, 0, 7.4 * h), 9)
                    for f in crown:
                        for v in f.verts:
                            if abs(v.co.x) + abs(v.co.y) > 0.05:
                                v.co.x *= 1 + (rr() - 0.5) * 0.25
                                v.co.y *= 1 + (rr() - 0.5) * 0.25
                    wood += _cone(bm, 0.22, 0.16, 1.4, (0, 0, 0.7), 6)
                else:
                    crown += _blob(bm, 1.7, (0, 0, 3.3), 0.35, rr)
                    for i in range(2 + shape):
                        a = rr() * 2 * math.pi
                        crown += _blob(bm, 1.0 + rr() * 0.4, (math.cos(a) * 0.9, math.sin(a) * 0.9, 3.0 + rr()), 0.4, rr)
                    wood += _cone(bm, 0.2, 0.14, 2.4, (0, 0, 1.2), 6)
                crown_set = set(crown)
                for f in bm.faces:
                    f.material_index = 1 if f in crown_set else 0
                me = bpy.data.meshes.new(f'Tree_{kind}_{shape}_{ci}')
                bm.to_mesh(me)
                bm.free()
                me.materials.append(trunk)
                me.materials.append(MATS.get(f'leaf_{kind}_{ci}') or MATS.setdefault(f'leaf_{kind}_{ci}', make_material(f'Leaf_{kind}_{ci}', c, rough=0.9)))
                out.setdefault(kind, []).append(me)
    return out


def lamp_template():
    bm = bmesh.new()
    res = bmesh.ops.create_cone(bm, cap_ends=True, segments=6, radius1=0.11, radius2=0.08, depth=6)
    bmesh.ops.translate(bm, verts=res['verts'], vec=(0, 0, 3))
    res = bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, verts=res['verts'], vec=(0.1, 1.4, 0.1))
    bmesh.ops.translate(bm, verts=res['verts'], vec=(0, -0.65, 5.95))
    n0 = len(bm.faces)
    res = bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, verts=res['verts'], vec=(0.34, 0.7, 0.14))
    bmesh.ops.translate(bm, verts=res['verts'], vec=(0, -1.3, 5.82))
    bm.faces.ensure_lookup_table()
    for i, f in enumerate(bm.faces):
        f.material_index = 1 if i >= n0 else 0
    me = bpy.data.meshes.new('StreetLamp')
    bm.to_mesh(me)
    bm.free()
    me.materials.append(make_material('LampPole', '#2c2f35', rough=0.4, metal=0.6))
    me.materials.append(make_material('LampHead', '#fff1d0', rough=0.5, emit='#ffcf85', emit_strength=2.0))
    return me


def place_library_buildings(coll, parent):
    """one mesh copy per (model, rotation) so each copy gets its own correct sun bake; same pair = shared mesh"""
    with bpy.data.libraries.load(LIB, link=False) as (src, dst):
        dst.objects = [n for n in src.objects if n.startswith('Bldg_')]
    lib = {o.name[-1]: o for o in dst.objects if o is not None}
    pairs = {}
    for i, t in enumerate(TOWERS, start=1):
        model = TOWER_MODEL[i]
        key = (model, round(t['rot'], 3))
        first = key not in pairs
        if first:
            pairs[key] = lib[model].data.copy()
            pairs[key].name = f'Bldg_{model}_{len(pairs)}'
        ob = bpy.data.objects.new(f'Tower_{i:02d}', pairs[key])
        ob.location = (t['x'], -t['z'], 0.3)
        ob.rotation_euler = (0, 0, t['rot'])
        ob.parent = parent
        coll.objects.link(ob)
        ob['noerling_bake'] = first
        ob['model'] = model
    log(f'library buildings placed: {len(TOWERS)} towers, {len(pairs)} unique bakes')


def build_scene():
    log('layout ...')
    B = layout()
    log(f'layout done: {len(B.objs)} objects, {len(B.trees)} trees, {len(B.lamps)} lamps')
    clear_scene()
    scn = bpy.context.scene
    coll = scn.collection
    build_materials()

    def empty(name, loc=(0, 0, 0), parent=None, props=None):
        e = bpy.data.objects.new(name, None)
        e.empty_display_type = 'PLAIN_AXES'
        e.location = loc
        coll.objects.link(e)
        if parent:
            e.parent = parent
        for k, v in (props or {}).items():
            e[k] = v
        return e

    bpy.context.view_layer.update()
    amen_nodes = {}
    for node, aid, x, z, label in AMENITIES:
        amen_nodes[node] = empty(node, (x, -z, 0), props={'amenity': aid, 'label': label, 'interactive': True})
    residential = empty('Residential')
    bpy.context.view_layer.update()

    for name, md in B.objs.items():
        base = name.replace('_Mesh', '').replace('_Glass', '')
        parent = amen_nodes.get(base)
        if name.startswith('Tower_'):
            parent = residential
        origin = (0.0, 0.0)
        if parent is not None and parent is not residential:
            origin = (parent.location.x, parent.location.y)
        if name.startswith('Tower_') and not name.endswith('_Glass'):
            i = int(name[6:8]) - 1
            origin = (TOWERS[i]['x'], -TOWERS[i]['z'])
        if name.startswith('Tower_') and name.endswith('_Glass'):
            i = int(name[6:8]) - 1
            origin = (TOWERS[i]['x'], -TOWERS[i]['z'])
        ob = make_object(md, coll, parent, origin)
        if name.startswith('Tower_') and name.endswith('_Glass'):
            bpy.context.view_layer.update()
            ob.parent = bpy.data.objects[name.replace('_Glass', '')]
            ob.matrix_parent_inverse = ob.parent.matrix_world.inverted()
    if USE_LIB:
        place_library_buildings(coll, residential)
    # trees & lamps as linked duplicates
    tpl = tree_templates(coll)
    real = None
    if USE_TREE_LIB:
        with bpy.data.libraries.load(TREE_LIB, link=False) as (src, dst):
            dst.meshes = [n for n in src.meshes if n in ('Tree_Maple', 'Tree_MapleGreen', 'Tree_Cypress')]
        mm = {m.name: m for m in dst.meshes if m is not None}
        real = {'broad': [mm['Tree_MapleGreen'], mm['Tree_MapleGreen'], mm['Tree_Maple']],
                'round': [mm['Tree_MapleGreen']], 'cypress': [mm['Tree_Cypress']]}
        log('real tree library loaded')
    trees_root = empty('Trees')
    rr = rng(77)
    for i, (x, z, kind, s) in enumerate(B.trees):
        core = abs(x) < 170 and abs(z) < 170
        lst = real[kind] if (real and core) else tpl[kind]
        if real and core and kind == 'round':
            s *= 0.7
        ob = bpy.data.objects.new(f'Tree_{i:04d}', lst[int(rr() * len(lst))])
        ob.location = (x, -z, 0)
        ob.rotation_euler = (0, 0, rr() * 2 * P)
        ob.scale = (s, s, s)
        ob.parent = trees_root
        coll.objects.link(ob)
    lamp_me = lamp_template()
    lamps_root = empty('StreetLamps')
    for i, (x, z, rot) in enumerate(B.lamps):
        ob = bpy.data.objects.new(f'Lamp_{i:03d}', lamp_me)
        ob.location = (x, -z, 0)
        ob.rotation_euler = (0, 0, rot)
        ob.parent = lamps_root
        coll.objects.link(ob)

    # light: warm low sun + soft sky, tuned so lit white plaster stays just below 1.0 in the bake
    world = bpy.data.worlds.new('Sky')
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    bg.inputs['Color'].default_value = (0.55, 0.68, 0.95, 1)
    bg.inputs['Strength'].default_value = 0.5
    scn.world = world
    sun_data = bpy.data.lights.new('Sun', 'SUN')
    sun_data.energy = 3.6
    sun_data.color = (1.0, 0.86, 0.70)
    sun_data.angle = math.radians(1.2)
    sun = bpy.data.objects.new('Sun', sun_data)
    coll.objects.link(sun)
    d = Vector(to_bl(SUN_THREE))
    sun.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()
    log('scene built')


# ═════════════════════════ bake ═════════════════════════
BAKE_RES = {'Ground_Core': 2048, 'Streets_Core': 2048, 'Neighborhood': 2048, 'CommunityCenter_Mesh': 2048,
            'Tower_01': 2048, 'Tower_02': 2048, 'Tower_03': 2048, 'Tower_04': 2048, 'Tower_05': 2048}
PLANAR = {'Ground_Core': 170.0, 'Ground_Outer': 340.0}


def bake_uv(ob):
    me = ob.data
    uv = me.uv_layers.get('BakeUV') or me.uv_layers.new(name='BakeUV')
    me.uv_layers.active = uv
    if ob.name in PLANAR:
        half = PLANAR[ob.name]
        co = [v.co for v in me.vertices]
        for li, loop in enumerate(me.loops):
            p = co[loop.vertex_index]
            uv.data[li].uv = ((p.x + half) / (2 * half), (p.y + half) / (2 * half))
        return
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    try:
        bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.004, area_weight=0.0,
                                 correct_aspect=True, scale_to_bounds=False)
    except TypeError:
        bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.004)
    bpy.ops.object.mode_set(mode='OBJECT')


def bake_object(ob, res):
    res = max(128, res // RES_DIV)
    im = bpy.data.images.new(f'{ob.name}_bake', res, res, alpha=False)
    for slot in ob.material_slots:
        if slot.material is None or slot.material.node_tree is None:
            continue
        nt = slot.material.node_tree
        tn = nt.nodes.get('BAKE_TARGET') or nt.nodes.new('ShaderNodeTexImage')
        tn.name = 'BAKE_TARGET'
        tn.image = im
        nt.nodes.active = tn
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    t = time.time()
    bpy.ops.object.bake(type='COMBINED', pass_filter={'DIRECT', 'INDIRECT', 'DIFFUSE', 'EMIT'},
                        margin=6, use_clear=True, uv_layer='BakeUV')
    path = os.path.join(CACHE, f'{ob.name}.png')
    im.filepath_raw = path
    im.file_format = 'PNG'
    im.save()
    log(f'baked {ob.name} {res}px in {time.time() - t:.0f}s')
    return im


def bake_all():
    scn = bpy.context.scene
    scn.render.engine = 'CYCLES'
    scn.cycles.device = 'CPU'
    scn.cycles.samples = SAMPLES
    scn.cycles.max_bounces = 4
    scn.cycles.diffuse_bounces = 3
    scn.cycles.glossy_bounces = 1
    scn.cycles.transmission_bounces = 2
    scn.cycles.caustics_reflective = False
    scn.cycles.caustics_refractive = False
    scn.render.bake.margin = 6
    targets = [o for o in scn.objects if o.type == 'MESH' and o.get('noerling_bake')]
    glass_objs = [o for o in scn.objects if o.name.endswith('_Glass')]
    for o in glass_objs:
        o.hide_render = True
    log(f'baking {len(targets)} objects, samples={SAMPLES}')
    baked = {}
    for ob in targets:
        if ob.modifiers:  # bevel must be real geometry before the lightmap unwrap
            bpy.ops.object.select_all(action='DESELECT')
            ob.select_set(True)
            bpy.context.view_layer.objects.active = ob
            for mod in list(ob.modifiers):
                bpy.ops.object.modifier_apply(modifier=mod.name)
            for vg in list(ob.vertex_groups):
                ob.vertex_groups.remove(vg)
    log('bevels applied')
    for ob in targets:
        bake_uv(ob)
        res = 2048 if (USE_LIB and ob.name.startswith('Tower_')) else BAKE_RES.get(ob.name, 1024)
        baked[ob.name] = bake_object(ob, res)
    # swap to baked emission materials and strip bake-only data
    for ob in targets:
        im = baked[ob.name]
        m = bpy.data.materials.new(f'Baked_{ob.name}')
        nt, bsdf = principled(m)
        uvn = nt.nodes.new('ShaderNodeUVMap')
        uvn.uv_map = 'BakeUV'
        tn = nt.nodes.new('ShaderNodeTexImage')
        tn.image = im
        nt.links.new(uvn.outputs[0], tn.inputs[0])
        set_in(bsdf, 'Base Color', (0, 0, 0, 1))
        set_in(bsdf, 'Roughness', 1.0)
        set_in(bsdf, 'Specular IOR Level', 0.0)
        nt.links.new(tn.outputs['Color'], bsdf.inputs['Emission Color'])
        set_in(bsdf, 'Emission Strength', 1.0)
        me = ob.data
        me.materials.clear()
        me.materials.append(m)
        me.polygons.foreach_set('material_index', [0] * len(me.polygons))
        for uvl in [u.name for u in me.uv_layers if u.name != 'BakeUV']:
            me.uv_layers.remove(me.uv_layers[uvl])
        for ca in list(me.color_attributes):
            me.color_attributes.remove(ca)
        ob['baked'] = True
    # unbaked meshes don't need texture UVs / vertex colours
    for ob in scn.objects:
        if ob.type == 'MESH' and not ob.get('baked'):
            me = ob.data
            if me.users == 1:
                for uv in list(me.uv_layers):
                    me.uv_layers.remove(uv)
    for o in glass_objs:
        o.hide_render = False
    log('bake done')


# ═════════════════════════ export ═════════════════════════
def export():
    sun = bpy.data.objects.get('Sun')
    if sun:
        bpy.data.objects.remove(sun)
    kw = dict(filepath=GLB_OUT, export_format='GLB', use_selection=False, export_apply=True, export_extras=True,
              export_yup=True, export_lights=False, export_cameras=False,
              export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
              export_draco_position_quantization=14, export_draco_normal_quantization=10,
              export_draco_texcoord_quantization=12,
              export_image_format='WEBP', export_image_quality=78)
    while True:
        try:
            bpy.ops.export_scene.gltf(**kw)
            break
        except TypeError as e:
            bad = [k for k in list(kw) if k in str(e) and k != 'filepath']
            if not bad:
                raise
            log(f'export option not supported, dropping: {bad[0]}')
            kw.pop(bad[0])
    log(f'exported {GLB_OUT} ({os.path.getsize(GLB_OUT) / 1e6:.1f} MB)')


def main():
    open(LOG, 'w').close()
    log(f'mode={"quick" if QUICK else "full"} project={PROJECT}')
    build_scene()
    bake_all()
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT if not QUICK else BLEND_OUT.replace('.blend', '_quick.blend'))
    export()
    log('DONE')


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        import traceback
        log('ERROR ' + repr(exc))
        log(traceback.format_exc())
        raise
