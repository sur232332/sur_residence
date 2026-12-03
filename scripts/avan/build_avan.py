#!/usr/bin/env python3
"""Avan (Yerevan) district -> compact JSON for the web 3D map.
Source: real OpenStreetMap extracts already downloaded for the game (tools/yerevan_osm_avan_*.json).
Run:  AVAN_SRC=/path/to/Sur_dino-hunter-3d python3 scripts/avan/build_avan.py
Writes public/data/avan.json, src/config/avanAmenities.ts and scripts/avan/avan_debug.png
World: metres, x east, z south, origin = LAT0/LON0.
"""
import json, math, os, random
import numpy as np
from PIL import Image, ImageDraw

SRC = os.environ.get('AVAN_SRC', '/run/media/sur2004/imortant/HomeSimulatorGame/Sur_dino-hunter-3d')
FILES = ['tools/yerevan_osm_avan_n1.json', 'tools/yerevan_osm_avan_n2.json', 'tools/yerevan_osm_avan_e.json']
# full Avan district (scripts/avan/fetch_osm.sh, bbox 40.208,44.555,40.228,44.588) wins when present
_FULL = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'osm', 'avan_full.json')
if os.path.isfile(_FULL): FILES = [_FULL]
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
LAT0, LON0 = 40.2180, 44.5710
KX, KZ = 111320 * math.cos(math.radians(LAT0)), 111320.0
HX, HZ = 1450.0, 1115.0   # covers the whole district bbox (x -1360..1445, z -1113..1113)
rnd = random.Random(11)

def P(g): return ((g['lon'] - LON0) * KX, -(g['lat'] - LAT0) * KZ)
def inbox(x, z, m=0): return abs(x) < HX + m and abs(z) < HZ + m
def area(p):
    n = len(p); return 0.5 * sum(p[i][0] * p[(i + 1) % n][1] - p[(i + 1) % n][0] * p[i][1] for i in range(n))
def r1(v): return round(v, 1)

els = {}
for f in FILES:
    for e in json.load(open(os.path.join(SRC, f)))['elements']:
        els[e['id']] = e
print('elements', len(els))

# ───────────── buildings ─────────────
LOW = {'garage', 'garages', 'shed', 'kiosk', 'roof', 'carport', 'service', 'guardhouse', 'outbuilding', 'hut', 'container'}
blds = []
for e in els.values():
    t = e.get('tags', {})
    if 'building' not in t or not e.get('geometry'): continue
    pts = [P(g) for g in e['geometry']]
    if len(pts) > 1 and math.dist(pts[0], pts[-1]) < 0.05: pts = pts[:-1]
    if len(pts) < 3: continue
    cx, cz = sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
    if not inbox(cx, cz): continue
    a = abs(area(pts))
    if a < 14: continue
    b = t['building']; lv = None
    try:
        if 'building:levels' in t: lv = float(str(t['building:levels']).split(';')[0])
        elif 'height' in t: lv = float(str(t['height']).replace('m', '').strip()) / 3.0
    except ValueError: lv = None
    if lv is None:
        if b in LOW: lv = 1
        elif b in ('house', 'detached', 'bungalow', 'semidetached_house'): lv = 1 + rnd.randint(0, 1)
        elif b == 'apartments': lv = 9 if a > 750 else 5
        elif b in ('school', 'kindergarten'): lv = 3
        elif b in ('hospital', 'clinic'): lv = 4
        elif b in ('retail', 'commercial', 'supermarket', 'office', 'hotel'): lv = 3
        else: lv = 1 if a < 70 else 2 if a < 220 else 3 if a < 420 else 5 if a < 1300 else 4
    lv = int(max(1, min(25, round(lv))))
    if b in LOW: k = 0
    elif b in ('school', 'kindergarten', 'hospital', 'clinic', 'church', 'university'): k = 3
    elif b in ('retail', 'commercial', 'supermarket', 'office', 'hotel'): k = 4
    elif lv >= 4: k = 2
    elif lv <= 2 and a < 420: k = 1
    else: k = 5
    name = t.get('name', '')
    blds.append({'k': k, 'lv': lv, 'p': pts, 'a': a, 'c': (cx, cz), 'name': name, 'am': -1, 'amen': t.get('amenity', '')})
print('buildings', len(blds))

# ───────────── amenities (nearest real footprint to a known spot) ─────────────
TARGETS = [
    ('shopping', 'Առևտրի կենտրոն', 'Shopping center', 40.21774, 44.58126, 'Երևան Սիթի', 'Երևան Սիթի', 'Սուպերմարկետ և առևտրային տարածքներ Ավանի կենտրոնում՝ ամեն օրվա գնումների համար։'),
    ('daycare', 'Մանկապարտեզ', 'Kindergarten', 40.2168, 44.5759, 'Մանկապարտեզ', 'Ավանի մանկապարտեզ', 'Մանկապարտեզ՝ բակով և խաղահրապարակով, բնակելի շենքերի անմիջական հարևանությամբ։'),
    ('hospital', 'Պոլիկլինիկա / Հիվանդանոց', 'Polyclinic / Hospital', 40.2181, 44.5633, 'Ավանգարդ', 'Ավանգարդ բժշկական կենտրոն', 'Բժշկական կենտրոն՝ ընդունարանով և ախտորոշման սենյակներով։'),
    ('school', 'Դպրոց', 'School', 40.2184, 44.5645, 'դպրոց', 'Ներսես Մեծի անվան թիվ 124 դպրոց', 'Հիմնական դպրոց՝ բակով և մարզական հարթակով։'),
    ('sports', 'Սպորտային համալիր', 'Sports complex', 40.2201, 44.5781, "Gold's Gym", "Gold's Gym · մարզասրահ", 'Ժամանակակից մարզասրահ և ֆիթնես համալիր Ավանում։'),
]
am_list = []
for (aid, label, en, lat, lon, hint, stat, desc) in TARGETS:
    tx, tz = P({'lat': lat, 'lon': lon})
    best, bd = None, 1e9
    for i, b in enumerate(blds):
        d = math.dist(b['c'], (tx, tz)) - (30 if hint.lower() in b['name'].lower() else 0)
        if d < bd: best, bd = i, d
    b = blds[best]; b['am'] = len(am_list); b['k'] = 3 if aid != 'shopping' else 4
    xs = [p[0] for p in b['p']]; zs = [p[1] for p in b['p']]
    print(aid, '->', b['name'], round(b['a']), 'm2', 'dist', round(bd))
    am_list.append({'id': aid, 'label': label, 'en': en, 'stat': stat, 'desc': desc, 'x': b['c'][0], 'z': b['c'][1],
                    'w': (max(xs) - min(xs)) / 2, 'd': (max(zs) - min(zs)) / 2, 'b': b})

# ───────────── roads ─────────────
CLS = {'trunk': 0, 'trunk_link': 1, 'primary': 1, 'primary_link': 2, 'secondary': 2, 'secondary_link': 3, 'tertiary': 3, 'tertiary_link': 4,
       'residential': 4, 'unclassified': 4, 'living_street': 5, 'service': 5, 'pedestrian': 6, 'footway': 6}
WID = [18, 15, 13, 10, 7.5, 4.8, 2.4]
roads = []
for e in els.values():
    t = e.get('tags', {})
    h = t.get('highway')
    if h not in CLS or not e.get('geometry'): continue
    if h == 'service' and t.get('service') in ('driveway', 'parking_aisle') and rnd.random() < 0.0: pass
    pts = [P(g) for g in e['geometry']]
    ids = e.get('nodes', [None] * len(pts))
    idx = [i for i, p in enumerate(pts) if inbox(p[0], p[1], 60)]
    if len(idx) < 2: continue
    a, b = idx[0], idx[-1]
    pts, ids = pts[a:b + 1], ids[a:b + 1]
    c = CLS[h]
    w = WID[c]
    try:
        if 'width' in t: w = float(str(t['width']).replace('m', '')); w = max(w, 2.2)
    except ValueError: pass
    L = sum(math.dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1))
    if c == 6 and L < 18: continue
    roads.append({'c': c, 'w': w, 'p': pts, 'id': ids, 'L': L})
print('roads', len(roads))

# junction arms (zebra crossings)
inc = {}
for ri, r in enumerate(roads):
    for i, nid in enumerate(r['id']):
        if nid is not None: inc.setdefault(nid, []).append((ri, i))
zebra = []
for nid, lst in inc.items():
    arms = []
    for ri, i in lst:
        r = roads[ri]
        for j in (i - 1, i + 1):
            if 0 <= j < len(r['p']): arms.append((ri, i, j))
    if len(arms) < 3: continue
    for ri, i, j in arms:
        r = roads[ri]
        if r['c'] > 4: continue
        p0, p1 = r['p'][i], r['p'][j]
        L = math.dist(p0, p1)
        if L < 20: continue
        dx, dz = (p1[0] - p0[0]) / L, (p1[1] - p0[1]) / L
        d = r['w'] / 2 + 5
        zebra.append([r1(p0[0] + dx * d), r1(p0[1] + dz * d), round(dx, 3), round(dz, 3), r['w']])
print('zebra arms', len(zebra))
junc = [roads[l[0][0]]['p'][l[0][1]] for nid, l in inc.items() if len(l) >= 2]
jx = np.array([[p[0], p[1]] for p in junc]) if junc else np.zeros((0, 2))
def near_junction(x, z, d=15):
    return len(jx) and bool((((jx[:, 0] - x) ** 2 + (jx[:, 1] - z) ** 2) < d * d).any())

# ───────────── occupancy rasters (3 m cells) ─────────────
S = 3.0
W, H = int(2 * (HX + 60) / S), int(2 * (HZ + 60) / S)
def px(x, z): return ((x + HX + 60) / S, (z + HZ + 60) / S)
bm = Image.new('L', (W, H), 0); bd_ = ImageDraw.Draw(bm)
for b in blds: bd_.polygon([px(*p) for p in b['p']], fill=255)
rm = Image.new('L', (W, H), 0); rd_ = ImageDraw.Draw(rm)
for r in roads: rd_.line([px(*p) for p in r['p']], fill=255, width=max(1, int((r['w'] + 1) / S)), joint='curve')
bmask = np.array(bm) > 0
rmask = np.array(rm) > 0
def dil(m, n):
    o = m.copy()
    for dy in range(-n, n + 1):
        for dx in range(-n, n + 1):
            o |= np.roll(np.roll(m, dy, 0), dx, 1)
    return o
occ_core = bmask | rmask
occ_wide = dil(bmask, 2) | dil(rmask, 1)
occ_tree = dil(bmask, 1) | dil(rmask, 1)
outside = np.ones((H, W), bool)
x0, z0 = int(60 / S), int(60 / S)
outside[z0:H - z0, x0:W - x0] = False
occ_wide |= outside; occ_tree |= outside; occ_core |= outside
def cell(x, z):
    u, v = px(x, z); return int(v), int(u)
def free_at(mask, x, z):
    i, j = cell(x, z)
    return 0 <= i < H and 0 <= j < W and not mask[i, j]
def integral(m):
    s = np.zeros((H + 1, W + 1), np.int32); s[1:, 1:] = m.astype(np.int32).cumsum(0).cumsum(1); return s
def rect_free(ii, x, z, w, d):
    ui0, vi0 = px(x - w / 2, z - d / 2); ui1, vi1 = px(x + w / 2, z + d / 2)
    a, b, c, e = int(vi0), int(ui0), int(math.ceil(vi1)), int(math.ceil(ui1))
    if a < 0 or b < 0 or c > H or e > W: return False
    return ii[c, e] - ii[a, e] - ii[c, b] + ii[a, b] == 0
def mark(mask, x, z, w, d):
    ui0, vi0 = px(x - w / 2 - 3, z - d / 2 - 3); ui1, vi1 = px(x + w / 2 + 3, z + d / 2 + 3)
    mask[int(vi0):int(math.ceil(vi1)), int(ui0):int(math.ceil(ui1))] = True

# park + playground: biggest open spots near the middle of the district
occ_p = occ_wide.copy()
cands = [(x, z) for x in range(-900, 901, 6) for z in range(-780, 781, 6)]
cands.sort(key=lambda c: c[0] ** 2 + c[1] ** 2)
def find(size, near=None, maxd=None, ocm=None):
    ii = integral(ocm)
    pool = cands if near is None else sorted(cands, key=lambda c: (c[0] - near[0]) ** 2 + (c[1] - near[1]) ** 2)
    for (x, z) in pool:
        if near is not None and maxd and math.dist((x, z), near) > maxd: break
        if rect_free(ii, x, z, size[0], size[1]): return (x, z)
    return None
park = None
# real Avan courtyard park (user photo reference): 40.2132, 44.5725
PARK_T = P({'lat': 40.2132, 'lon': 44.5725})
best = None
for ocm in (occ_p, occ_core.copy()):
    for size in ((72, 52), (60, 44), (52, 40), (44, 34)):
        f = find(size, near=PARK_T, maxd=260, ocm=ocm)
        if f:
            score = math.dist(f, PARK_T) - size[0] * size[1] / 40  # close, but a real-size park wins
            if best is None or score < best[0]: best = (score, (f[0], f[1], size[0], size[1]))
park = best[1] if best else None
if not park:
    for size in ((72, 52), (60, 44), (48, 36)):
        park = find(size, ocm=occ_p)
        if park: park = (park[0], park[1], size[0], size[1]); break
print('park target', [round(v) for v in PARK_T])
print('park', park)
mark(occ_p, park[0], park[1], park[2], park[3])
pl = find((30, 22), near=(park[0], park[1]), maxd=220, ocm=occ_p)
play = (pl[0], pl[1], 30, 22) if pl else (park[0] + park[2] / 2 + 24, park[1], 30, 22)
mark(occ_p, play[0], play[1], play[2], play[3])
print('playground', play)
am_list.insert(3, {'id': 'square', 'label': 'Ավանի պուրակ', 'en': 'Avan Park', 'stat': 'Շատրվան · զբոսայգի', 'desc': 'Բաց պուրակ՝ շատրվանով, նստարաններով և ստվերոտ ծառուղիներով։',
                   'x': park[0], 'z': park[1], 'w': park[2] / 2, 'd': park[3] / 2, 'h': 4})
am_list.insert(4, {'id': 'playground', 'label': 'Խաղահրապարակ', 'en': 'Playground', 'stat': '3–12 տարեկան', 'desc': 'Ճոճանակներ, սահարան, ավազարկղ և փափուկ ծածկույթ։',
                   'x': play[0], 'z': play[1], 'w': play[2] / 2, 'd': play[3] / 2, 'h': 5})

# courtyard extras near apartment blocks
apts = [b for b in blds if b['k'] == 2]
rnd.shuffle(apts)
benches, gazebo, pitch = [], [], []
ii = integral(occ_wide | False)
occ_x = occ_wide.copy()
mark(occ_x, play[0], play[1], play[2], play[3]); mark(occ_x, park[0], park[1], park[2], park[3])
iix = integral(occ_x)
occ_p = occ_core.copy()
mark(occ_p, play[0], play[1], play[2], play[3]); mark(occ_p, park[0], park[1], park[2], park[3])
iixp = integral(occ_p)
for b in apts:
    if len(pitch) < 8:
        done = False
        for R in (22, 30, 38, 46):
            for d in ((R, 0), (-R, 0), (0, R), (0, -R), (R, R), (-R, R), (R, -R), (-R, -R)):
                x, z = b['c'][0] + d[0], b['c'][1] + d[1]
                if rect_free(iixp, x, z, 16, 28):
                    pitch.append([r1(x), r1(z), 0]); mark(occ_p, x, z, 16, 28); iixp = integral(occ_p); mark(occ_x, x, z, 16, 28); iix = integral(occ_x); done = True; break
            if done: break
    if len(gazebo) < 9:
        for d in ((14, 12), (-14, 12), (12, -14), (-12, -14)):
            x, z = b['c'][0] + d[0], b['c'][1] + d[1]
            if rect_free(iix, x, z, 6, 6): gazebo.append([r1(x), r1(z), rnd.choice([0, 0.78, 1.57])]); mark(occ_x, x, z, 6, 6); iix = integral(occ_x); break
for b in apts[:400]:
    p = b['p']; n = len(p); A = area(p)
    best = max(range(n), key=lambda i: math.dist(p[i], p[(i + 1) % n]))
    q0, q1 = p[best], p[(best + 1) % n]
    L = math.dist(q0, q1)
    if L < 14: continue
    dx, dz = (q1[0] - q0[0]) / L, (q1[1] - q0[1]) / L
    nx, nz = (dz, -dx) if A > 0 else (-dz, dx)
    x, z = (q0[0] + q1[0]) / 2 + nx * 3.4, (q0[1] + q1[1]) / 2 + nz * 3.4
    if free_at(occ_core, x, z) and free_at(occ_core, x + nx * 2, z + nz * 2):
        benches.append([r1(x), r1(z), round(math.atan2(-nx, -nz), 3)])
print('benches', len(benches), 'gazebo', len(gazebo), 'pitch', len(pitch))

# street furniture along the road polylines
def side_walk(r, step, off, fn, offset_t=0.0):
    pts = r['p']; acc = offset_t; side = 1
    for i in range(len(pts) - 1):
        p0, p1 = pts[i], pts[i + 1]
        L = math.dist(p0, p1)
        if L < 1e-3: continue
        dx, dz = (p1[0] - p0[0]) / L, (p1[1] - p0[1]) / L
        s = step - acc if acc < step else 0
        t = s
        while t < L:
            fn(p0[0] + dx * t, p0[1] + dz * t, dx, dz, side)
            side = -side; t += step
        acc = (acc + L) % step if t >= L else 0
cars, lamps, bus, treeA = [], [], [], []
for r in roads:
    if r['c'] <= 3 and r['L'] > 40:
        def lamp_fn(x, z, dx, dz, side, r=r):
            rx, rz = -dz * side, dx * side
            ox, oz = x + rx * (r['w'] / 2 + 1.3), z + rz * (r['w'] / 2 + 1.3)
            if free_at(occ_tree | False, ox, oz) or True:
                if not any(a['x'] and False for a in []): lamps.append([r1(ox), r1(oz), round(math.atan2(-rx, -rz), 3)])
        side_walk(r, 38, r['w'] / 2 + 1.3, lamp_fn)
        def tree_fn(x, z, dx, dz, side, r=r):
            rx, rz = -dz * side, dx * side
            ox, oz = x + rx * (r['w'] / 2 + 3.6), z + rz * (r['w'] / 2 + 3.6)
            if free_at(bmask | dil(bmask, 0), ox, oz) and not free_at(np.zeros((H, W), bool), 9e9, 9e9) and len(treeA) < 600: treeA.append([r1(ox), r1(oz), round(0.85 + rnd.random() * 0.35, 2), rnd.randint(0, 2)])
        side_walk(r, 21, 0, tree_fn, 7)
    if 3 <= r['c'] <= 4 and r['L'] > 25:
        def car_fn(x, z, dx, dz, side, r=r):
            if rnd.random() > 0.3 or near_junction(x, z, 16): return
            rx, rz = -dz * side, dx * side
            ox, oz = x + rx * (r['w'] / 2 - 1.15), z + rz * (r['w'] / 2 - 1.15)
            ry = math.atan2(dx, dz) + (0 if side > 0 else math.pi)
            if len(cars) < 800: cars.append([r1(ox), r1(oz), round(ry, 3), rnd.randint(0, 7)])
        side_walk(r, 8.4, 0, car_fn, rnd.random() * 8)
for r in sorted([r for r in roads if r['c'] in (1, 2, 3)], key=lambda r: -r['L'])[:40]:
    pts = r['p']
    for i in range(len(pts) - 1):
        L = math.dist(pts[i], pts[i + 1])
        if L < 70 or len(bus) >= 14: continue
        t = L / 2
        dx, dz = (pts[i + 1][0] - pts[i][0]) / L, (pts[i + 1][1] - pts[i][1]) / L
        x, z = pts[i][0] + dx * t, pts[i][1] + dz * t
        if near_junction(x, z, 35): continue
        if any(math.dist((x, z), (b[0], b[1])) < 150 for b in bus): continue
        rx, rz = -dz, dx
        ox, oz = x + rx * (r['w'] / 2 + 2.2), z + rz * (r['w'] / 2 + 2.2)
        if free_at(bmask, ox, oz): bus.append([r1(ox), r1(oz), round(math.atan2(-rx, -rz), 3)])
print('cars', len(cars), 'lamps', len(lamps), 'bus', len(bus), 'street trees', len(treeA))

# driving routes: the longest arterial polylines
arter = sorted([r for r in roads if r['c'] <= 2 and r['L'] > 250], key=lambda r: -r['L'])[:3]
drive = [[r1(c) for p in r['p'] for c in p] for r in arter]

# trees: real meshes near the amenities, cheap blobs elsewhere
cx_list = [(a['x'], a['z']) for a in am_list]
treeB = []
cand = [(x + rnd.uniform(-3, 3), z + rnd.uniform(-3, 3)) for x in np.arange(-HX + 10, HX - 10, 8.0) for z in np.arange(-HZ + 10, HZ - 10, 8.0)]
rnd.shuffle(cand)
inpark = lambda x, z, rc: abs(x - rc[0]) < rc[2] / 2 + 2 and abs(z - rc[1]) < rc[3] / 2 + 2
for (x, z) in cand:
    if not free_at(occ_tree, x, z): continue
    if inpark(x, z, park) or inpark(x, z, play): continue
    near_am = min(math.dist((x, z), c) for c in cx_list)
    if near_am < 85 and len(treeA) < 900 and rnd.random() < 0.9:
        treeA.append([r1(x), r1(z), round(0.85 + rnd.random() * 0.4, 2), rnd.randint(0, 2)])
    elif rnd.random() < 0.5 and len(treeB) < 6500:
        treeB.append([r1(x), r1(z), round(2.6 + rnd.random() * 3.2, 1)])
print('trees real', len(treeA), 'blobs', len(treeB))

# ───────────── write ─────────────
for a in am_list:
    b = a.get('b')
    a['h'] = (b['lv'] * 3.0 + 1.0) if b else a['h']
out = {
    'box': [HX, HZ],
    'b': [[b['k'], b['lv'], [r1(c) for p in b['p'] for c in p], b['am']] for b in blds],
    'r': [[r['c'], r['w'], [r1(c) for p in r['p'] for c in p]] for r in roads],
    'zebra': zebra, 'cars': cars, 'drive': drive, 'lamps': lamps, 'bus': bus, 'benches': benches, 'gazebo': gazebo, 'pitch': pitch,
    'park': [r1(v) for v in park], 'play': [r1(v) for v in play], 'treeA': treeA, 'treeB': treeB,
}
json.dump(out, open(os.path.join(ROOT, 'public/data/avan.json'), 'w'), separators=(',', ':'))
print('avan.json', os.path.getsize(os.path.join(ROOT, 'public/data/avan.json')) // 1024, 'KB')
order = ['shopping', 'daycare', 'hospital', 'square', 'playground', 'school', 'sports']
am_list.sort(key=lambda a: order.index(a['id']))
ts = ["// GENERATED by scripts/avan/build_avan.py from OpenStreetMap data. World units = metres, x east, z south.",
      "export type AmenityId = 'shopping' | 'daycare' | 'hospital' | 'square' | 'playground' | 'school' | 'sports';", "",
      "export interface Amenity {", "  id: AmenityId; label: string; en: string; stat: string; desc: string;",
      "  x: number; z: number; /** half extents of the footprint */ w: number; d: number; h: number;",
      "  view?: [number, number, number];", "}", "", "export const AMENITIES: Amenity[] = ["]
for a in am_list:
    ts.append("  { id: %s, label: %s, en: %s, stat: %s, desc: %s, x: %.1f, z: %.1f, w: %.1f, d: %.1f, h: %.1f }," % (
        json.dumps(a['id']), json.dumps(a['label'], ensure_ascii=False), json.dumps(a['en']), json.dumps(a['stat'], ensure_ascii=False),
        json.dumps(a['desc'], ensure_ascii=False), a['x'], a['z'], a['w'], a['d'], a['h']))
ts += ["];", "", "export const MAP_HALF = 1350;",
       "export const OVERVIEW = { position: [-1250, 1150, 1450] as [number, number, number], target: [0, 0, 0] as [number, number, number] };", ""]
open(os.path.join(ROOT, 'src/config/avanAmenities.ts'), 'w').write('\n'.join(ts))

# debug picture (1 px = 2 m)
img = Image.new('RGB', (int(2 * HX / 2), int(2 * HZ / 2)), (150, 160, 110)); dr = ImageDraw.Draw(img)
q = lambda x, z: ((x + HX) / 2, (z + HZ) / 2)
for r in roads: dr.line([q(*p) for p in r['p']], fill=(60, 60, 64) if r['c'] < 6 else (200, 190, 170), width=max(1, int(r['w'] / 2)))
for b in blds: dr.polygon([q(*p) for p in b['p']], fill=(215, 170, 140) if b['k'] != 2 else (235, 230, 220), outline=(90, 70, 60))
for t in treeB: dr.ellipse([q(t[0] - 2, t[1] - 2), q(t[0] + 2, t[1] + 2)], fill=(60, 110, 50))
for a in am_list: dr.rectangle([q(a['x'] - a['w'], a['z'] - a['d']), q(a['x'] + a['w'], a['z'] + a['d'])], outline=(255, 0, 0), width=3)
dr.rectangle([q(park[0] - park[2] / 2, park[1] - park[3] / 2), q(park[0] + park[2] / 2, park[1] + park[3] / 2)], fill=(40, 160, 60))
for c in cars: dr.point(q(c[0], c[1]), fill=(0, 0, 255))
img.save(os.path.join(ROOT, 'scripts/avan/avan_debug.png'))
print('done')
