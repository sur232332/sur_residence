"""build_numbers.py - house numbers (addr:housenumber) + subdistrict label anchors from the same OSM extracts
as build_avan.py -> public/data/avan_numbers.json   [[x, z, roof_h, "24"], ...], same projection (x east, z south)."""
import json, math, os, statistics
SRC = os.environ.get('AVAN_SRC', '/run/media/sur2004/imortant/HomeSimulatorGame/Sur_dino-hunter-3d')
FILES = ['tools/yerevan_osm_avan_n1.json', 'tools/yerevan_osm_avan_n2.json', 'tools/yerevan_osm_avan_e.json']
_FULL = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'osm', 'avan_full.json')
if os.path.isfile(_FULL): FILES = [_FULL]
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
LAT0, LON0 = 40.2180, 44.5710
KX = 111320 * math.cos(math.radians(LAT0))
HX, HZ = 1450.0, 1115.0
P = lambda g: ((g['lon'] - LON0) * KX, -(g['lat'] - LAT0) * 111320.0)
els = {}
for f in FILES:
    for e in json.load(open(os.path.join(SRC, f)))['elements']:
        els[e['id']] = e
nums, dist = [], {}
DISTRICTS = {'Հովհաննիսյան': 'Հովհաննիսյան թաղամաս', 'Իսահակյան': 'Իսահակյան թաղամաս', 'Դուրյան': 'Դուրյան թաղամաս',
             'Չարենց': 'Չարենց թաղամաս', 'Ավան-Առինջ': 'Ավան-Առինջ'}
for e in els.values():
    t = e.get('tags', {})
    if 'building' not in t or not e.get('geometry'):
        continue
    pts = [P(g) for g in e['geometry']]
    x = sum(p[0] for p in pts) / len(pts); z = sum(p[1] for p in pts) / len(pts)
    street = t.get('addr:street', '')
    for k, lab in DISTRICTS.items():
        if k in street:
            dist.setdefault(lab, []).append((x, z))
    if abs(x) > HX or abs(z) > HZ or 'addr:housenumber' not in t:
        continue
    try:
        lv = float(t.get('building:levels', '0').split(';')[0])
    except ValueError:
        lv = 0
    lv = lv or (9 if t.get('building') == 'apartments' else 2)
    nums.append([round(x, 1), round(z, 1), round(lv * 3 + 1.5, 1), t['addr:housenumber'][:10]])
labels = []
for lab, v in dist.items():
    inb = [p for p in v if abs(p[0]) < HX - 60 and abs(p[1]) < HZ - 60] or v
    x = statistics.median(p[0] for p in inb); z = statistics.median(p[1] for p in inb)
    labels.append([round(max(-HX + 80, min(HX - 80, x))), round(max(-HZ + 80, min(HZ - 80, z))), lab, len(v)])
json.dump({'n': nums, 'd': labels}, open(os.path.join(ROOT, 'public', 'data', 'avan_numbers.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
print('numbers', len(nums), 'districts', labels)
