"""fetch_dem.py - real elevation for the Avan map from the free AWS Terrarium tiles (no API key).
Samples a 15 m grid over +-3 km around the map origin (LAT0/LON0, same projection as build_avan.py),
smooths SRTM noise, stores heights RELATIVE to the origin -> public/data/avan_dem.json
  { x0, z0, step, nx, nz, base, h: base64(int16 decimetres) }
Run: uv run --with numpy --with pillow python scripts/avan/fetch_dem.py"""
import base64, io, json, math, os, urllib.request
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CACHE = os.path.join(ROOT, 'scripts', 'avan', 'osm', 'terrarium')
os.makedirs(CACHE, exist_ok=True)
LAT0, LON0 = 40.2180, 44.5710
KX, KZ = 111320 * math.cos(math.radians(LAT0)), 111320.0
Z = 15
R, STEP = 3000.0, 15.0


def tile_xy(lat, lon):
    n = 2 ** Z
    x = (lon + 180) / 360 * n
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    return x, y


_tiles = {}
def tile(tx, ty):
    if (tx, ty) not in _tiles:
        p = os.path.join(CACHE, f'{Z}_{tx}_{ty}.png')
        if not os.path.isfile(p):
            url = f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{tx}/{ty}.png'
            req = urllib.request.Request(url, headers={'User-Agent': 'avan-map-builder/1.0'})
            open(p, 'wb').write(urllib.request.urlopen(req, timeout=60).read())
        a = np.asarray(Image.open(p).convert('RGB'), np.float64)
        _tiles[(tx, ty)] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    return _tiles[(tx, ty)]


def elev(lat, lon):
    x, y = tile_xy(lat, lon)
    px, py = x * 256 - 0.5, y * 256 - 0.5
    x0, y0 = math.floor(px), math.floor(py)
    fx, fy = px - x0, py - y0
    def s(ix, iy):
        return tile(ix // 256, iy // 256)[iy % 256, ix % 256]
    return (s(x0, y0) * (1 - fx) * (1 - fy) + s(x0 + 1, y0) * fx * (1 - fy) +
            s(x0, y0 + 1) * (1 - fx) * fy + s(x0 + 1, y0 + 1) * fx * fy)


n = int(2 * R / STEP) + 1
H = np.zeros((n, n))
for j in range(n):                    # rows = z (south +)
    z = -R + j * STEP
    lat = LAT0 - z / KZ
    for i in range(n):
        x = -R + i * STEP
        H[j, i] = elev(lat, LON0 + x / KX)
# light smoothing (SRTM speckle), 2 passes of 3x3 box
for _ in range(2):
    P = np.pad(H, 1, mode='edge')
    H = sum(P[1 + dy:1 + dy + n, 1 + dx:1 + dx + n] for dy in (-1, 0, 1) for dx in (-1, 0, 1)) / 9
base = elev(LAT0, LON0)
rel = np.clip(np.round((H - base) * 10), -32000, 32000).astype('<i2')
json.dump({'x0': -R, 'z0': -R, 'step': STEP, 'nx': n, 'nz': n, 'base': round(base, 1),
           'h': base64.b64encode(rel.tobytes()).decode()}, open(os.path.join(ROOT, 'public', 'data', 'avan_dem.json'), 'w'))
inner = H[int((R - 1113) / STEP):int((R + 1113) / STEP), int((R - 1360) / STEP):int((R + 1445) / STEP)]
print('tiles', len(_tiles), 'base', round(base, 1), 'district min/max', round(inner.min(), 1), round(inner.max(), 1),
      'size', os.path.getsize(os.path.join(ROOT, 'public', 'data', 'avan_dem.json')) // 1024, 'KB')
