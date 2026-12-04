import {
  Color3,
  Mesh,
  PBRMaterial,
  Scene,
  VertexData,
} from '@babylonjs/core';
import earcut from 'earcut';
import {
  elev,
  legacyThreeXZToBlosmXZ,
  lonLatToBabylonXZ,
  maxElevPoly,
  minElevPoly,
} from './babylonTerrain';
import {
  makeBabylonAsphaltTexture,
  makeBabylonFacadeTextures,
  makeBabylonPaverTexture,
  makeBabylonPitchTexture,
  makeBabylonRoofTexture,
} from './babylonTextures';

export interface BabRoad {
  cls: number;
  width: number;
  flat: number[]; // [x, z, ...] in Babylon LH (+X East, +Z North)
}

export interface BabBuilding {
  kind: number;
  levels: number;
  flat: number[];
  amIdx: number;
}

export interface BabPlacement {
  x: number;
  z: number;
  ry: number;
  len: number;
  depth: number;
  h: number;
  idx: number;
}

export interface BabLabel {
  x: number;
  z: number;
  y: number;
  text: string;
  category?: string;
}

export interface ParsedBabylonWorld {
  buildings: BabBuilding[];
  roads: BabRoad[];
  drivePaths: number[][];
  parkedCars: { x: number; z: number; ry: number; colorIdx: number }[];
  lamps: { x: number; z: number; ry: number }[];
  treesNear: { x: number; z: number; s: number; kind: number }[];
  treesFar: { x: number; z: number; s: number }[];
  heroIndexMap: Record<string, number>;
  streetLabels: BabLabel[];
  houseNumbers: BabLabel[];
  districtLabels: BabLabel[];
  pois: BabLabel[];
  greenPolys: number[][];
  playgroundPolys: number[][];
  pitchPolys: number[][];
}

const ROAD_CLASS: Record<string, [number, number]> = {
  trunk: [0, 17],
  trunk_link: [1, 13],
  primary: [1, 14],
  primary_link: [2, 11],
  secondary: [2, 12],
  secondary_link: [3, 9.5],
  tertiary: [3, 9.5],
  tertiary_link: [4, 7.5],
  residential: [4, 7.0],
  unclassified: [4, 7.0],
  living_street: [5, 5.0],
  service: [5, 4.6],
  pedestrian: [6, 2.6],
  footway: [6, 2.2],
  path: [6, 2.0],
};

const hash = (i: number, s = 0) => {
  let h = (i * 2654435761 + s * 40503) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519) >>> 0;
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
};
const pick = <T,>(arr: T[], r: number) => arr[Math.min(arr.length - 1, Math.floor(r * arr.length))];

function polyAreaSigned(flat: number[]): number {
  let s = 0;
  const n = flat.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    s += flat[i * 2] * flat[j * 2 + 1] - flat[j * 2] * flat[i * 2 + 1];
  }
  return s / 2;
}

function polyCentroid(flat: number[]): [number, number] {
  let x = 0, z = 0;
  const n = flat.length / 2;
  for (let i = 0; i < n; i++) { x += flat[i * 2]; z += flat[i * 2 + 1]; }
  return [x / Math.max(1, n), z / Math.max(1, n)];
}

function classifyBuilding(p: Record<string, string>): [number, number] {
  const b = (p.building || '').toLowerCase();
  const rawLv = parseFloat(String(p['building:levels'] || '0').split(';')[0]);
  const hasLv = Number.isFinite(rawLv) && rawLv > 0;
  if (b === 'garage' || b === 'garages' || b === 'roof' || b === 'shed') return [0, hasLv ? Math.min(2, rawLv) : 1];
  if (b === 'apartments' || (hasLv && rawLv >= 5)) return [2, hasLv ? rawLv : 9];
  if (b === 'house' || b === 'detached' || b === 'residential' || b === 'semidetached_house') return [1, hasLv ? rawLv : 2];
  if (b === 'school' || b === 'kindergarten' || b === 'hospital' || b === 'civic' || b === 'public') return [3, hasLv ? rawLv : 3];
  if (b === 'commercial' || b === 'retail' || b === 'supermarket') return [4, hasLv ? rawLv : 2];
  return [5, hasLv ? rawLv : 2];
}

/** Oriented bounding box placement for a GeoJSON building polygon in Babylon LH (+X East, +Z North) */
export function computeBabylonPlacement(b: BabBuilding, idx: number): BabPlacement {
  const f = b.flat;
  const n = f.length / 2;
  const A = polyAreaSigned(f);
  // In XZ plane, if A > 0 (CCW looking from +Y? Wait: x*z' - x'*z > 0 means CCW in standard XY, which in XZ is right-hand around -Y)
  // Outward normal for edge (dx, dz):
  // If A > 0, interior is to the LEFT (+90 deg = (-dz, dx)), so outward is (+dz, -dx)
  const sg = A > 0 ? 1 : -1;
  let best = 0, bl = 0;
  for (let k = 0; k < n; k++) {
    const j = (k + 1) % n;
    const l = Math.hypot(f[j * 2] - f[k * 2], f[j * 2 + 1] - f[k * 2 + 1]);
    if (l > bl) { bl = l; best = k; }
  }
  const j = (best + 1) % n;
  const nx = (sg * (f[j * 2 + 1] - f[best * 2 + 1])) / (bl || 1);
  const nz = (-sg * (f[j * 2] - f[best * 2])) / (bl || 1);
  // In Babylon LH, local +Z (front entrance) rotated by ry around +Y points to (sin(ry), cos(ry))
  const ry = Math.atan2(nx, nz);
  const ax = [nz, -nx];
  const [cx, cz] = polyCentroid(f);
  let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
  for (let k = 0; k < n; k++) {
    const x = f[k * 2] - cx, z = f[k * 2 + 1] - cz;
    const u = x * ax[0] + z * ax[1], v = x * nx + z * nz;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  const um = (u0 + u1) / 2, vm = (v0 + v1) / 2;
  return {
    x: cx + ax[0] * um + nx * vm,
    z: cz + ax[1] * um + nz * vm,
    ry,
    len: u1 - u0,
    depth: v1 - v0,
    h: Math.max(1, b.levels) * 3.0,
    idx,
  };
}

/** Auto-Face Nearest Street in Babylon LH (+X East, +Z North) */
export function autoFaceNearestStreetBabylon(p: { x: number; z: number; ry: number }, roads: BabRoad[]): number {
  let bestD2 = Infinity;
  let nearX = p.x, nearZ = p.z;
  const scan = (maxCls: number) => {
    for (const r of roads) {
      if (r.cls > maxCls) continue;
      const flat = r.flat;
      for (let i = 0; i < flat.length - 2; i += 2) {
        const ax = flat[i], az = flat[i + 1], bx = flat[i + 2], bz = flat[i + 3];
        const abx = bx - ax, abz = bz - az;
        const len2 = abx * abx + abz * abz;
        if (len2 < 1e-4) continue;
        const t = Math.max(0, Math.min(1, ((p.x - ax) * abx + (p.z - az) * abz) / len2));
        const px = ax + abx * t, pz = az + abz * t;
        const d2 = (px - p.x) * (px - p.x) + (pz - p.z) * (pz - p.z);
        if (d2 < bestD2) { bestD2 = d2; nearX = px; nearZ = pz; }
      }
    }
  };
  scan(4);
  if (bestD2 > 140 * 140) scan(5);
  if (!Number.isFinite(bestD2)) return p.ry;
  const fx = Math.sin(p.ry), fz = Math.cos(p.ry);
  const dot = fx * (nearX - p.x) + fz * (nearZ - p.z);
  return dot < 0 ? p.ry + Math.PI : p.ry;
}

export async function loadBabylonWorldData(): Promise<ParsedBabylonWorld> {
  const [fc, poiFc] = await Promise.all([
    fetch('/data/avan_full_map.geojson').then((r) => r.json()),
    fetch('/data/avan_poi_master.geojson').then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);

  const buildings: BabBuilding[] = [];
  const roads: BabRoad[] = [];
  const driveCandidates: { len: number; flat: number[] }[] = [];
  const streetSegs = new Map<string, { len: number; mx: number; mz: number }>();
  const houseNumbers: BabLabel[] = [];
  const districtBuckets = new Map<string, [number, number][]>();
  const greenPolys: number[][] = [];
  const playgroundPolys: number[][] = [];
  const pitchPolys: number[][] = [];
  const parkedCars: { x: number; z: number; ry: number; colorIdx: number }[] = [];
  const lamps: { x: number; z: number; ry: number }[] = [];
  const treesNear: { x: number; z: number; s: number; kind: number }[] = [];
  const treesFar: { x: number; z: number; s: number }[] = [];
  const heroIndexMap: Record<string, number> = {};
  let gymsCentroid: [number, number] | null = null;

  const DISTRICT_KEYWORDS: Record<string, string> = {
    'Հովհաննիսյան': 'Հովհաննիսյան թաղամաս',
    'Իսահակյան': 'Իսահակյան թաղամաս',
    'Դուրյան': 'Դուրյան թաղամաս',
    'Չարենց': 'Չարենց թաղամաս',
    'Ավան-Առինջ': 'Ավան-Առինջ',
  };

  const [dcX, dcZ] = legacyThreeXZToBlosmXZ(413.8, 137.0);
  const [ycX] = legacyThreeXZToBlosmXZ(400, 0);

  for (const feat of fc.features || []) {
    const p = feat.properties || {};
    const g = feat.geometry;
    if (!g) continue;

    if (p.building && g.type === 'Polygon' && Array.isArray(g.coordinates?.[0])) {
      const ring: [number, number][] = g.coordinates[0];
      if (ring.length < 4) continue;
      const flat: number[] = [];
      for (let i = 0; i < ring.length - 1; i++) {
        const [wx, wz] = lonLatToBabylonXZ(ring[i][0], ring[i][1]);
        flat.push(Number(wx.toFixed(2)), Number(wz.toFixed(2)));
      }
      if (flat.length < 6) continue;
      const [kind, lv] = classifyBuilding(p);
      const [cx, cz] = polyCentroid(flat);
      const areaM2 = Math.abs(polyAreaSigned(flat));
      const nameAll = `${p.name || ''} ${p['name:hy'] || ''} ${p['name:en'] || ''}`;
      const hnum = p['addr:housenumber'] || '';
      const street = p['addr:street'] || '';
      const bIdx = buildings.length;
      let amIdx = -1;

      if (/gold.?s?\s*gym/i.test(nameAll) || (hnum === '18/13' && areaM2 > 600)) {
        amIdx = 4;
        heroIndexMap.sports = bIdx;
        gymsCentroid = [cx, cz];
      } else if (/երևան սիթի|yerevan city/i.test(nameAll) && heroIndexMap.shopping === undefined && cx > ycX) {
        amIdx = 0;
        heroIndexMap.shopping = bIdx;
      } else if (p.building === 'kindergarten' && heroIndexMap.daycare === undefined && Math.hypot(cx - dcX, cz - dcZ) < 80) {
        amIdx = 1;
        heroIndexMap.daycare = bIdx;
      } else if (/124/.test(nameAll) && p.building === 'school' && heroIndexMap.school === undefined) {
        amIdx = 3;
        heroIndexMap.school = bIdx;
      } else if (p.building === 'hospital' && heroIndexMap.hospital === undefined) {
        amIdx = 2;
        heroIndexMap.hospital = bIdx;
      }

      buildings.push({ kind, levels: lv, flat, amIdx });

      if (hnum && hnum !== '18/13' && Math.abs(cx) < 1800 && Math.abs(cz) < 1500) {
        houseNumbers.push({ x: cx, z: cz, y: lv * 3 + 1.8, text: hnum.slice(0, 10) });
      }
      if (street) {
        for (const [kw, label] of Object.entries(DISTRICT_KEYWORDS)) {
          if (street.includes(kw)) {
            const arr = districtBuckets.get(label) || [];
            arr.push([cx, cz]);
            districtBuckets.set(label, arr);
          }
        }
      }
      continue;
    }

    if (p.highway && g.type === 'LineString' && Array.isArray(g.coordinates)) {
      const spec = ROAD_CLASS[p.highway];
      if (!spec) continue;
      const [cls, width] = spec;
      const flat: number[] = [];
      let totalLen = 0;
      for (let i = 0; i < g.coordinates.length; i++) {
        const [wx, wz] = lonLatToBabylonXZ(g.coordinates[i][0], g.coordinates[i][1]);
        if (i > 0) totalLen += Math.hypot(wx - flat[flat.length - 2], wz - flat[flat.length - 1]);
        flat.push(Number(wx.toFixed(2)), Number(wz.toFixed(2)));
      }
      if (flat.length < 4 || totalLen < 3) continue;
      roads.push({ cls, width, flat });
      if (cls <= 2 && totalLen > 240) driveCandidates.push({ len: totalLen, flat });

      const stName = p.name || p['name:hy'] || '';
      if (stName && cls <= 4 && totalLen > 45) {
        const mid = Math.floor(flat.length / 4) * 2;
        const prev = streetSegs.get(stName);
        if (!prev || totalLen > prev.len) {
          streetSegs.set(stName, { len: totalLen, mx: flat[mid], mz: flat[mid + 1] });
        }
      }

      // Street lamps along major roads & parked cars along residential streets
      if (cls <= 3 && totalLen > 40) {
        for (let i = 0; i < flat.length - 2; i += 4) {
          if (lamps.length >= 240) break;
          const x0 = flat[i], z0 = flat[i + 1], x1 = flat[i + 2], z1 = flat[i + 3];
          const L = Math.hypot(x1 - x0, z1 - z0);
          if (L < 14) continue;
          const nx = -(z1 - z0) / L, nz = (x1 - x0) / L;
          const side = lamps.length % 2 === 0 ? 1 : -1;
          const off = width / 2 + 1.4;
          lamps.push({ x: (x0 + x1) / 2 + nx * off * side, z: (z0 + z1) / 2 + nz * off * side, ry: Math.atan2(nx * -side, nz * -side) });
        }
      }
      if ((cls === 4 || cls === 5) && totalLen > 24 && parkedCars.length < 150) {
        const x0 = flat[0], z0 = flat[1], x1 = flat[2], z1 = flat[3];
        const L = Math.hypot(x1 - x0, z1 - z0);
        if (L > 8) {
          const dx = (x1 - x0) / L, dz = (z1 - z0) / L;
          parkedCars.push({ x: (x0 + x1) / 2 - dz * (width / 2 - 1.2), z: (z0 + z1) / 2 + dx * (width / 2 - 1.2), ry: Math.atan2(dx, dz), colorIdx: parkedCars.length % 8 });
        }
      }
      continue;
    }

    if (g.type === 'Polygon' && Array.isArray(g.coordinates?.[0])) {
      const ring: [number, number][] = g.coordinates[0];
      if (ring.length < 4) continue;
      const flat: number[] = [];
      for (let i = 0; i < ring.length - 1; i++) {
        const [wx, wz] = lonLatToBabylonXZ(ring[i][0], ring[i][1]);
        flat.push(Number(wx.toFixed(2)), Number(wz.toFixed(2)));
      }
      if (flat.length < 6) continue;
      const [cx, cz] = polyCentroid(flat);
      if (p.leisure === 'playground') playgroundPolys.push(flat);
      else if (p.leisure === 'pitch') pitchPolys.push(flat);
      else if (p.leisure === 'park' || p.leisure === 'garden' || p.landuse === 'grass' || p.landuse === 'meadow' || p.landuse === 'recreation_ground' || p.landuse === 'forest' || p.natural === 'wood') {
        greenPolys.push(flat);
        if (treesNear.length < 260) {
          treesNear.push({ x: cx, z: cz, s: 0.95 + hash(treesNear.length, 3) * 0.45, kind: treesNear.length % 3 });
        }
      }
    }
  }

  // Avan View tower (Acharyan 37/22)
  const [avx, avz] = lonLatToBabylonXZ(44.5658, 40.2218);
  let bestAv = -1, bestAvD = 45;
  buildings.forEach((b, i) => {
    const [cx, cz] = polyCentroid(b.flat);
    const d = Math.hypot(cx - avx, cz - avz) - Math.min(b.levels, 6);
    if (d < bestAvD) { bestAvD = d; bestAv = i; }
  });
  if (bestAv >= 0) {
    heroIndexMap.avanview = bestAv;
    buildings[bestAv].levels = 14;
  }

  // Adjacent shop next to 18/13 (OSM 948242891)
  if (gymsCentroid) {
    const [gx, gz] = gymsCentroid;
    let bestShop = -1, bestDist = 50;
    buildings.forEach((b, i) => {
      if (i === heroIndexMap.sports || b.kind === 2 || b.levels > 2) return;
      const a = Math.abs(polyAreaSigned(b.flat));
      if (a < 30 || a > 120) return;
      const [cx, cz] = polyCentroid(b.flat);
      const d = Math.hypot(cx - gx, cz - gz);
      if (d < bestDist) { bestDist = d; bestShop = i; }
    });
    if (bestShop >= 0) heroIndexMap.shop = bestShop;
  }

  // 40-space front parking lot in front of Marshal Babajanyan 18/13 (relative to Blosm TM gymsCentroid)
  if (gymsCentroid) {
    const [gx, gz] = gymsCentroid;
    for (let row = 0; row < 2; row++) {
      const pz = gz + (row === 0 ? 20.5 : 29.0);
      const ry = row === 0 ? 0 : Math.PI;
      for (let slot = 0; slot < 16; slot++) {
        if (hash(slot, row * 19 + 7) < 0.25) continue;
        parkedCars.push({ x: gx - 23.0 + slot * 3.05, z: pz, ry, colorIdx: (slot * 3 + row * 5) % 8 });
      }
    }
  }

  // Extra street & courtyard trees along roads and residential blocks for lush green Avan
  for (let i = 0; i < buildings.length; i += 4) {
    if (treesFar.length >= 460) break;
    const [cx, cz] = polyCentroid(buildings[i].flat);
    if (Math.abs(cx) > 1350 || Math.abs(cz) > 1350) continue;
    const ang = hash(i, 11) * Math.PI * 2;
    const tx = cx + Math.cos(ang) * 21, tz = cz + Math.sin(ang) * 21;
    treesFar.push({ x: tx, z: tz, s: 0.95 + hash(i, 13) * 0.45 });
  }
  // Street-lined avenue trees along main roads
  for (const r of roads) {
    if (r.cls > 3 || treesNear.length >= 420) continue;
    for (let i = 0; i < r.flat.length - 2; i += 6) {
      if (treesNear.length >= 420) break;
      const x0 = r.flat[i], z0 = r.flat[i + 1], x1 = r.flat[i + 2], z1 = r.flat[i + 3];
      const L = Math.hypot(x1 - x0, z1 - z0);
      if (L < 10) continue;
      const nx = -(z1 - z0) / L, nz = (x1 - x0) / L;
      const side = treesNear.length % 2 === 0 ? 1 : -1;
      const off = r.width / 2 + 3.4;
      treesNear.push({ x: (x0 + x1) / 2 + nx * off * side, z: (z0 + z1) / 2 + nz * off * side, s: 0.9 + hash(treesNear.length, 5) * 0.38, kind: treesNear.length % 3 });
    }
  }

  driveCandidates.sort((a, b) => b.len - a.len);
  const drivePaths = driveCandidates.slice(0, 4).map((d) => d.flat);

  const streetLabels: BabLabel[] = [...streetSegs.entries()]
    .sort((a, b) => b[1].len - a[1].len)
    .slice(0, 28)
    .map(([text, info]) => ({ x: info.mx, z: info.mz, y: 7.0, text }));

  const districtLabels: BabLabel[] = [];
  districtBuckets.forEach((pts, text) => {
    const xs = pts.map((v) => v[0]).sort((a, b) => a - b);
    const zs = pts.map((v) => v[1]).sort((a, b) => a - b);
    districtLabels.push({ x: xs[Math.floor(xs.length / 2)], z: zs[Math.floor(zs.length / 2)], y: 52, text });
  });

  const pois: BabLabel[] = [];
  if (poiFc && Array.isArray(poiFc.features)) {
    for (const f of poiFc.features) {
      const coords = f.geometry?.coordinates;
      const props = f.properties || {};
      if (!Array.isArray(coords) || coords.length < 2) continue;
      const [wx, wz] = lonLatToBabylonXZ(coords[0], coords[1]);
      pois.push({ x: wx, z: wz, y: 4.5, text: String(props.name || ''), category: String(props.category || '') });
    }
  }

  return {
    buildings,
    roads,
    drivePaths,
    parkedCars,
    lamps,
    treesNear,
    treesFar,
    heroIndexMap,
    streetLabels,
    houseNumbers,
    districtLabels,
    pois,
    greenPolys,
    playgroundPolys,
    pitchPolys,
  };
}

// ───────────────────────── Babylon Left-Handed Raw Triangle Buffer ─────────────────────────
type V3 = [number, number, number];
class BabBuf {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  hasColor = false;
  dy = 0;
  follow = 0;

  tri(a: V3, b: V3, c: V3, want: V3, ua: [number, number], ub: [number, number], uc: [number, number], rgb?: [number, number, number]) {
    // In Babylon LH, CW from front means standard (b-a)x(c-a) aligns with wantNormal
    let nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    let ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    let nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (nx * want[0] + ny * want[1] + nz * want[2] < 0) {
      [b, c] = [c, b];
      [ub, uc] = [uc, ub];
      nx = -nx; ny = -ny; nz = -nz;
    }
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-8) return;
    nx /= l; ny /= l; nz /= l;
    const base = this.pos.length / 3;
    for (const [v, u] of [[a, ua], [b, ub], [c, uc]] as [V3, [number, number]][]) {
      const y = v[1] + (this.follow ? elev(v[0], v[2]) + this.follow : this.dy);
      this.pos.push(v[0], y, v[2]);
      this.nor.push(nx, ny, nz);
      this.uv.push(u[0], u[1]);
      if (rgb) {
        this.col.push(rgb[0], rgb[1], rgb[2], 1.0);
        this.hasColor = true;
      }
    }
    // Babylon LH front-face winding is opposite to RH (b-a)x(c-a) -> emit (base, base + 2, base + 1)
    this.idx.push(base, base + 2, base + 1);
  }

  toMesh(name: string, scene: Scene, mat: PBRMaterial, castShadow = false): Mesh {
    const mesh = new Mesh(name, scene);
    if (this.pos.length === 0) return mesh;
    const vd = new VertexData();
    vd.positions = new Float32Array(this.pos);
    vd.normals = new Float32Array(this.nor);
    vd.uvs = new Float32Array(this.uv);
    vd.indices = new Uint32Array(this.idx);
    if (this.hasColor) vd.colors = new Float32Array(this.col);
    vd.applyToMesh(mesh);
    mesh.material = mat;
    mesh.receiveShadows = true;
    mesh.isPickable = false;
    if (castShadow) mesh.metadata = { castShadow: true };
    return mesh;
  }
}

const rgbOf = (hex: string, k = 1): [number, number, number] => {
  const c = Color3.FromHexString(hex);
  return [Math.min(1, c.r * k), Math.min(1, c.g * k), Math.min(1, c.b * k)];
};

const TUFF = ['#d98d70', '#cf7f64', '#e09c7e', '#c8775e', '#d69074'];
const BEIGE = ['#e2b48d', '#d8a680', '#e6be98', '#d29e76'];
const WHITE = ['#eee6d8', '#e5dccb', '#f0eadf', '#e7dec9'];
const PANEL = ['#d4977c', '#c98a70', '#dc9f84', '#c5846a'];
const GARAGE = ['#a79f93', '#b8a58a', '#9d9488'];
const ROOF_FLAT = ['#9a978f', '#8c8a85', '#a5a29a', '#7f7d78'];
const ROOF_HIP = ['#9aa3a8', '#7f9fb0', '#a0522d', '#8c5b3e', '#b5573b'];

function densify(flat: number[], step = 2): number[] {
  const out: number[] = [flat[0], flat[1]];
  for (let i = 2; i < flat.length; i += 2) {
    const x0 = flat[i - 2], z0 = flat[i - 1], x1 = flat[i], z1 = flat[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / step));
    for (let k = 1; k <= n; k++) out.push(x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n);
  }
  return out;
}

function addRibbon(buf: BabBuf, flat: number[], width: number, y: number, tile: number) {
  const n = flat.length / 2;
  if (n < 2) return;
  const nor: [number, number][] = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = flat[i * 2 + 2] - flat[i * 2], dz = flat[i * 2 + 3] - flat[i * 2 + 1], L = Math.hypot(dx, dz) || 1;
    nor.push([-dz / L, dx / L]);
  }
  const Lp: V3[] = [], Mp: V3[] = [], Rp: V3[] = [];
  const split = width > 4;
  for (let i = 0; i < n; i++) {
    let mx: number, mz: number, sc = 1;
    if (i === 0) [mx, mz] = nor[0];
    else if (i === n - 1) [mx, mz] = nor[n - 2];
    else {
      mx = nor[i - 1][0] + nor[i][0]; mz = nor[i - 1][1] + nor[i][1];
      const l = Math.hypot(mx, mz) || 1; mx /= l; mz /= l;
      sc = Math.min(2, 1 / Math.max(0.5, mx * nor[i][0] + mz * nor[i][1]));
    }
    const o = (width / 2) * sc, x = flat[i * 2], z = flat[i * 2 + 1];
    Lp.push([x + mx * o, y, z + mz * o]);
    if (split) Mp.push([x, y, z]);
    Rp.push([x - mx * o, y, z - mz * o]);
  }
  const uvp = (v: V3): [number, number] => [v[0] / tile, v[2] / tile];
  for (let i = 0; i < n - 1; i++) {
    if (split) {
      buf.tri(Lp[i], Mp[i], Mp[i + 1], [0, 1, 0], uvp(Lp[i]), uvp(Mp[i]), uvp(Mp[i + 1]));
      buf.tri(Lp[i], Mp[i + 1], Lp[i + 1], [0, 1, 0], uvp(Lp[i]), uvp(Mp[i + 1]), uvp(Lp[i + 1]));
      buf.tri(Mp[i], Rp[i], Rp[i + 1], [0, 1, 0], uvp(Mp[i]), uvp(Rp[i]), uvp(Rp[i + 1]));
      buf.tri(Mp[i], Rp[i + 1], Mp[i + 1], [0, 1, 0], uvp(Mp[i]), uvp(Rp[i + 1]), uvp(Mp[i + 1]));
    } else {
      buf.tri(Lp[i], Rp[i], Rp[i + 1], [0, 1, 0], uvp(Lp[i]), uvp(Rp[i]), uvp(Rp[i + 1]));
      buf.tri(Lp[i], Rp[i + 1], Lp[i + 1], [0, 1, 0], uvp(Lp[i]), uvp(Rp[i + 1]), uvp(Lp[i + 1]));
    }
  }
}

function addHipRoof(buf: BabBuf, pts: number[][], h: number, rgb: [number, number, number]) {
  let cx = 0, cz = 0;
  pts.forEach((p) => { cx += p[0]; cz += p[1]; });
  cx /= pts.length; cz /= pts.length;
  let best = 0, bl = 0;
  for (let i = 0; i < 4; i++) {
    const q = pts[(i + 1) % 4];
    const l = Math.hypot(q[0] - pts[i][0], q[1] - pts[i][1]);
    if (l > bl) { bl = l; best = i; }
  }
  const pA = pts[best], pB = pts[(best + 1) % 4];
  const ang = Math.atan2(pB[1] - pA[1], pB[0] - pA[0]);
  const c = Math.cos(ang), s = Math.sin(ang);
  let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
  pts.forEach((p) => {
    const x = p[0] - cx, z = p[1] - cz;
    const u = x * c + z * s, v = -x * s + z * c;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  });
  const spanU = u1 - u0, spanV = v1 - v0, ov = 0.28;
  const a0 = u0 - ov, a1 = u1 + ov, b0 = v0 - ov, b1 = v1 + ov, bm = (v0 + v1) / 2;
  const inset = Math.min(spanV * 0.45, spanU * 0.32);
  const r0 = u0 + inset, r1 = u1 - inset;
  const rh = Math.min(2.8, Math.max(0.9, spanV * 0.24));
  const W = (a: number, b: number, y: number): V3 => [cx + a * c - b * s, y, cz + a * s + b * c];
  const uv = (v: V3): [number, number] => [v[0] / 8, v[2] / 8];
  const c00 = W(a0, b0, h), c10 = W(a1, b0, h), c11 = W(a1, b1, h), c01 = W(a0, b1, h);
  const rd0 = W(r0, bm, h + rh), rd1 = W(r1, bm, h + rh);
  buf.tri(c00, c10, rd1, [0, 1, 0], uv(c00), uv(c10), uv(rd1), rgb);
  buf.tri(c00, rd1, rd0, [0, 1, 0], uv(c00), uv(rd1), uv(rd0), rgb);
  buf.tri(c11, c01, rd0, [0, 1, 0], uv(c11), uv(c01), uv(rd0), rgb);
  buf.tri(c11, rd0, rd1, [0, 1, 0], uv(c11), uv(rd0), uv(rd1), rgb);
  const gr: [number, number, number] = [Math.min(1, rgb[0] * 1.06), Math.min(1, rgb[1] * 1.06), Math.min(1, rgb[2] * 1.06)];
  buf.tri(c01, c00, rd0, [0, 1, 0], uv(c01), uv(c00), uv(rd0), gr);
  buf.tri(c10, c11, rd1, [0, 1, 0], uv(c10), uv(c11), uv(rd1), gr);
}

function buildSubdividedPolys(polys: number[][], yOff: number, step: number): BabBuf {
  const buf = new BabBuf();
  buf.follow = 0;
  for (const flat of polys) {
    const n = flat.length / 2;
    if (n < 3) continue;
    const pts: [number, number][] = [];
    for (let i = 0; i < n; i++) pts.push([flat[i * 2], flat[i * 2 + 1]]);
    let best = 0, bl = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const l = Math.hypot(pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]);
      if (l > bl) { bl = l; best = i; }
    }
    const pA = pts[best], pB = pts[(best + 1) % n];
    const ang = Math.atan2(pB[1] - pA[1], pB[0] - pA[0]);
    const c = Math.cos(ang), s = Math.sin(ang);
    const [cx, cz] = polyCentroid(flat);
    let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    for (const [x, z] of pts) {
      const lx = x - cx, lz = z - cz;
      const u = lx * c + lz * s, v = -lx * s + lz * c;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const spanU = Math.max(0.5, u1 - u0), spanV = Math.max(0.5, v1 - v0);
    const nu = Math.min(40, Math.max(2, Math.ceil(spanU / step)));
    const nv = Math.min(40, Math.max(2, Math.ceil(spanV / step)));
    const inPoly = (px: number, pz: number) => {
      let inside = false;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const xi = pts[i][0], zi = pts[i][1], xj = pts[j][0], zj = pts[j][1];
        if ((zi > pz) !== (zj > pz) && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi) inside = !inside;
      }
      return inside;
    };
    const W = (u: number, v: number): V3 => {
      const wx = cx + u * c - v * s;
      const wz = cz + u * s + v * c;
      return [wx, elev(wx, wz) + yOff, wz];
    };
    for (let iu = 0; iu < nu; iu++) {
      const ua = u0 + (spanU * iu) / nu, ub = u0 + (spanU * (iu + 1)) / nu;
      const tuA = iu / nu, tuB = (iu + 1) / nu;
      for (let iv = 0; iv < nv; iv++) {
        const va = v0 + (spanV * iv) / nv, vb = v0 + (spanV * (iv + 1)) / nv;
        const tvA = iv / nv, tvB = (iv + 1) / nv;
        const mx = cx + ((ua + ub) / 2) * c - ((va + vb) / 2) * s;
        const mz = cz + ((ua + ub) / 2) * s + ((va + vb) / 2) * c;
        if (!inPoly(mx, mz)) continue;
        const p00 = W(ua, va), p10 = W(ub, va), p11 = W(ub, vb), p01 = W(ua, vb);
        buf.tri(p00, p10, p11, [0, 1, 0], [tvA, tuA], [tvA, tuB], [tvB, tuB]);
        buf.tri(p00, p11, p01, [0, 1, 0], [tvA, tuA], [tvB, tuB], [tvB, tuA]);
      }
    }
  }
  return buf;
}

export interface BuiltBabylonCity {
  meshes: Mesh[];
  shadowCasters: Mesh[];
  emissiveWallMats: PBRMaterial[];
  asphaltMat: PBRMaterial;
  courtAsphaltMat: PBRMaterial;
  greenMesh: Mesh | null;
}

export function buildBabylonProceduralCity(
  scene: Scene,
  world: ParsedBabylonWorld,
  hideIndices: Set<number>
): BuiltBabylonCity {
  const fb = makeBabylonFacadeTextures(scene, true);
  const fp = makeBabylonFacadeTextures(scene, false);
  const asphTex = makeBabylonAsphaltTexture(scene);
  const pavTex = makeBabylonPaverTexture(scene);
  const roofTex = makeBabylonRoofTexture(scene);
  const pitchTex = makeBabylonPitchTexture(scene);

  const mkPBR = (name: string, opts: { color?: string; rough?: number; metal?: number; map?: any; emi?: any; zOff?: number; double?: boolean }) => {
    const m = new PBRMaterial(name, scene);
    m.albedoColor = opts.color ? Color3.FromHexString(opts.color) : Color3.White();
    m.roughness = opts.rough ?? 0.9;
    m.metallic = opts.metal ?? 0.0;
    if (opts.map) m.albedoTexture = opts.map;
    if (opts.emi) {
      m.emissiveTexture = opts.emi;
      m.emissiveColor = new Color3(1.0, 0.84, 0.56);
      m.emissiveIntensity = 0.25;
    }
    if (opts.zOff) m.zOffset = opts.zOff;
    if (opts.double) m.backFaceCulling = false;
    return m;
  };

  const balcMat = mkPBR('OsmBalcMat', { map: fb.map, emi: fb.emissive, rough: 0.88 });
  const plainMat = mkPBR('OsmPlainMat', { map: fp.map, emi: fp.emissive, rough: 0.88 });
  const roofMat = mkPBR('OsmRoofMat', { map: roofTex, rough: 0.92, double: true });
  const plinthMat = mkPBR('OsmPlinthMat', { color: '#585652', rough: 0.94 });
  const apronMat = mkPBR('BuildingApronMat', { map: pavTex, color: '#d8d2c6', rough: 0.88, zOff: -1.5 });
  const asphaltMat = mkPBR('AsphaltMat', { map: asphTex, color: '#464b54', rough: 0.82, metal: 0.04, zOff: -2 });
  const courtAsphaltMat = mkPBR('CourtAsphaltMat', { map: asphTex, color: '#646a75', rough: 0.86, zOff: -2 });
  const curbsMat = mkPBR('CurbsMat', { color: '#e6e1d6', rough: 0.84 });
  const walkMat = mkPBR('WalkMat', { map: pavTex, color: '#e4dfd4', rough: 0.9, zOff: -1.5 });
  const footMat = mkPBR('FootMat', { color: '#c8bc9f', rough: 0.94, zOff: -1.6 });
  const marksMat = mkPBR('MarksMat', { color: '#f8f7f2', rough: 0.8, zOff: -3 });
  const greenMat = mkPBR('GreenPolyMat', { color: '#5fa346', rough: 0.95, zOff: -0.5 });
  const playMat = mkPBR('PlayPolyMat', { color: '#d47c54', rough: 0.9, zOff: -2.2 });
  const pitchMat = mkPBR('PitchPolyMat', { map: pitchTex, rough: 0.88, zOff: -2.2 });

  // Freeze static materials that do not animate with time-of-day (major Iris Xe FPS boost!)
  [roofMat, plinthMat, apronMat, curbsMat, walkMat, footMat, marksMat, greenMat, playMat, pitchMat].forEach((m) => m.freeze());

  const balc = new BabBuf(), plain = new BabBuf(), roofs = new BabBuf(), plinth = new BabBuf(), apron = new BabBuf();
  apron.follow = 0.085;

  const quad = (buf: BabBuf, p: number[], q: number[], y0: number, y1: number, nx: number, nz: number, ua: number, ub: number, rgb: [number, number, number]) => {
    const p0: V3 = [p[0], y0, p[1]], q0: V3 = [q[0], y0, q[1]], q1: V3 = [q[0], y1, q[1]], p1: V3 = [p[0], y1, p[1]];
    const v0 = y0 / 6.0, v1 = y1 / 6.0;
    buf.tri(p0, q0, q1, [nx, 0, nz], [ua, v0], [ub, v0], [ub, v1], rgb);
    buf.tri(p0, q1, p1, [nx, 0, nz], [ua, v0], [ub, v1], [ua, v1], rgb);
  };

  world.buildings.forEach((b, i) => {
    const flat = b.flat;
    const pts: number[][] = [];
    for (let j = 0; j < flat.length; j += 2) pts.push([flat[j], flat[j + 1]]);
    const n = pts.length;
    if (n < 3) return;
    const A = polyAreaSigned(flat);
    const sgn = A > 0 ? 1 : -1;

    // 1.5m paved perimeter apron (отмостка) around EVERY building (including hero GLBs & 9-storey tuff blocks!)
    if (Math.abs(A) > 16) {
      const aw = 1.5;
      for (let j = 0; j < n; j++) {
        const p = pts[j], q = pts[(j + 1) % n];
        const dx = q[0] - p[0], dz = q[1] - p[1], L = Math.hypot(dx, dz);
        if (L < 0.2) continue;
        const nx = (sgn * dz) / L, nz = (-sgn * dx) / L;
        const pIn: V3 = [p[0], 0, p[1]], qIn: V3 = [q[0], 0, q[1]];
        const pOut: V3 = [p[0] + nx * aw, 0, p[1] + nz * aw], qOut: V3 = [q[0] + nx * aw, 0, q[1] + nz * aw];
        apron.tri(pIn, qIn, qOut, [0, 1, 0], [0, 0], [L / 2.2, 0], [L / 2.2, aw / 2.2]);
        apron.tri(pIn, qOut, pOut, [0, 1, 0], [0, 0], [L / 2.2, aw / 2.2], [0, aw / 2.2]);
      }
    }

    if (hideIndices.has(i)) return;

    const maxH = maxElevPoly(flat) + 0.14;
    const minH = minElevPoly(flat);
    balc.dy = maxH;
    plain.dy = maxH;
    roofs.dy = maxH;

    // Basalt plinth from minH - 2.0m up to maxH + 0.05m
    const plBot = minH - 2.0, plTop = maxH + 0.05;
    for (let j = 0; j < n; j++) {
      const p = pts[j], q = pts[(j + 1) % n];
      const dx = q[0] - p[0], dz = q[1] - p[1], L = Math.hypot(dx, dz);
      if (L < 0.05) continue;
      const nx = (sgn * dz) / L, nz = (-sgn * dx) / L;
      const p0: V3 = [p[0], plBot, p[1]], q0: V3 = [q[0], plBot, q[1]], q1: V3 = [q[0], plTop, q[1]], p1: V3 = [p[0], plTop, p[1]];
      plinth.tri(p0, q0, q1, [nx, 0, nz], [0, 0], [L / 4, 0], [L / 4, (plTop - plBot) / 4]);
      plinth.tri(p0, q1, p1, [nx, 0, nz], [0, 0], [L / 4, (plTop - plBot) / 4], [0, (plTop - plBot) / 4]);
    }

    const h = Math.max(1, b.levels) * 3.0 + 0.2;
    const r0 = hash(i, 1);
    const tint = 0.94 + hash(i, 2) * 0.12;
    const hex = b.kind === 0 ? pick(GARAGE, r0) : b.kind === 2 ? (r0 < 0.55 ? pick(PANEL, r0 * 1.8) : pick(TUFF, r0)) : b.kind === 4 ? pick(WHITE, r0) : pick(BEIGE, r0);
    const col = rgbOf(hex, tint);
    const wbuf = b.kind === 2 ? balc : plain;

    let acc = 0;
    for (let j = 0; j < n; j++) {
      const p = pts[j], q = pts[(j + 1) % n];
      const dx = q[0] - p[0], dz = q[1] - p[1], L = Math.hypot(dx, dz);
      if (L < 0.05) continue;
      const nx = (sgn * dz) / L, nz = (-sgn * dx) / L;
      quad(wbuf, p, q, 0, h, nx, nz, acc / 6.8, (acc + L) / 6.8, col);
      acc += L;
    }

    // Strict roof standard: ONLY rectangular 1-2 storey detached houses get symmetric 4-slope hip roof
    const isRectHouse = b.kind === 1 && b.levels <= 2 && n === 4 && Math.abs(A) > 25 && Math.abs(A) < 320;
    if (isRectHouse) {
      addHipRoof(roofs, pts, h, rgbOf(pick(ROOF_HIP, hash(i, 4))));
      return;
    }

    // Architectural flat roof with 0.8m raised concrete parapet
    const tris = earcut(flat);
    const rc = rgbOf(pick(ROOF_FLAT, hash(i, 5)));
    for (let t = 0; t < tris.length; t += 3) {
      const a = pts[tris[t]], b2 = pts[tris[t + 1]], c = pts[tris[t + 2]];
      roofs.tri([a[0], h, a[1]], [b2[0], h, b2[1]], [c[0], h, c[1]], [0, 1, 0], [a[0] / 8, a[1] / 8], [b2[0] / 8, b2[1] / 8], [c[0] / 8, c[1] / 8], rc);
    }
    const pc = rgbOf('#dcd5c7');
    const ph = b.levels >= 3 ? 0.8 : 0.55, pw = 0.3;
    const z2: [number, number] = [0, 0];
    for (let j = 0; j < n; j++) {
      const p = pts[j], q = pts[(j + 1) % n];
      const dx = q[0] - p[0], dz = q[1] - p[1], L = Math.hypot(dx, dz);
      if (L < 0.3) continue;
      const nx = (sgn * dz) / L, nz = (-sgn * dx) / L;
      const p0: V3 = [p[0], h, p[1]], q0: V3 = [q[0], h, q[1]], p1: V3 = [p[0], h + ph, p[1]], q1: V3 = [q[0], h + ph, q[1]];
      const ip: V3 = [p[0] - nx * pw, h + ph, p[1] - nz * pw], iq: V3 = [q[0] - nx * pw, h + ph, q[1] - nz * pw];
      roofs.tri(p0, q0, q1, [nx, 0, nz], z2, z2, z2, pc);
      roofs.tri(p0, q1, p1, [nx, 0, nz], z2, z2, z2, pc);
      roofs.tri(p1, q1, iq, [0, 1, 0], z2, z2, z2, pc);
      roofs.tri(p1, iq, ip, [0, 1, 0], z2, z2, z2, pc);
    }
  });

  // Roads (subdivided to max 2m segments + centerline vertex, elev + 0.14) + raised 3D concrete curbs
  const asphalt = new BabBuf(), courtAsphalt = new BabBuf(), walk = new BabBuf(), foot = new BabBuf(), marks = new BabBuf(), curbs = new BabBuf();
  asphalt.follow = 0.14;
  courtAsphalt.follow = 0.14;
  walk.follow = 0.10;
  foot.follow = 0.12;
  marks.follow = 0.165;
  curbs.follow = 0.14;
  for (const r of world.roads) {
    const flat = densify(r.flat, 2);
    if (r.cls <= 4) {
      addRibbon(walk, flat, r.width + 4.4, 0, 2.2);
      addRibbon(asphalt, flat, r.width, (6 - r.cls) * 0.004, 5);
      // Raised 3D curbs along carriageway edges
      if (r.cls <= 3) {
        const n = flat.length / 2;
        const z2: [number, number] = [0, 0];
        for (let i = 0; i < n - 1; i++) {
          const x0 = flat[i * 2], z0 = flat[i * 2 + 1], x1 = flat[i * 2 + 2], z1 = flat[i * 2 + 3];
          const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz) || 1;
          const nx = -dz / L, nz = dx / L;
          for (const side of [-1, 1]) {
            const o0 = (r.width / 2) * side, o1 = (r.width / 2 + 0.24) * side;
            const a0: V3 = [x0 + nx * o0, 0.15, z0 + nz * o0], b0: V3 = [x0 + nx * o1, 0.15, z0 + nz * o1];
            const b1: V3 = [x1 + nx * o1, 0.15, z1 + nz * o1], a1: V3 = [x1 + nx * o0, 0.15, z1 + nz * o0];
            curbs.tri(a0, b0, b1, [0, 1, 0], z2, z2, z2);
            curbs.tri(a0, b1, a1, [0, 1, 0], z2, z2, z2);
          }
        }
      }
    } else if (r.cls === 5) {
      addRibbon(courtAsphalt, flat, r.width, 0, 4.2);
    } else {
      addRibbon(foot, flat, 2.4, 0, 2.2);
    }
    if (r.cls <= 2) addRibbon(marks, flat, 0.24, 0, 4);
  }

  const playBuf = buildSubdividedPolys(world.playgroundPolys, 0.16, 2);
  const pitchBuf = buildSubdividedPolys(world.pitchPolys, 0.16, 2);

  // Green polygons (flat triangulated via earcut)
  const greenBuf = new BabBuf();
  for (const flat of world.greenPolys) {
    const tris = earcut(flat);
    for (let t = 0; t < tris.length; t += 3) {
      const i0 = tris[t] * 2, i1 = tris[t + 1] * 2, i2 = tris[t + 2] * 2;
      const a: V3 = [flat[i0], elev(flat[i0], flat[i0 + 1]) + 0.05, flat[i0 + 1]];
      const b2: V3 = [flat[i1], elev(flat[i1], flat[i1 + 1]) + 0.05, flat[i1 + 1]];
      const c: V3 = [flat[i2], elev(flat[i2], flat[i2 + 1]) + 0.05, flat[i2 + 1]];
      greenBuf.tri(a, b2, c, [0, 1, 0], [a[0] / 8, a[2] / 8], [b2[0] / 8, b2[2] / 8], [c[0] / 8, c[2] / 8]);
    }
  }

  const mBalc = balc.toMesh('OsmBalc', scene, balcMat, true);
  const mPlain = plain.toMesh('OsmPlain', scene, plainMat, true);
  const mRoofs = roofs.toMesh('OsmRoofs', scene, roofMat, true);
  const mPlinth = plinth.toMesh('OsmPlinth', scene, plinthMat, true);
  const mApron = apron.toMesh('BuildingAprons', scene, apronMat, false);
  const mWalk = walk.toMesh('RoadsWalk', scene, walkMat, false);
  const mFoot = foot.toMesh('RoadsFoot', scene, footMat, false);
  const mCourt = courtAsphalt.toMesh('RoadsCourt', scene, courtAsphaltMat, false);
  const mAsph = asphalt.toMesh('RoadsAsphalt', scene, asphaltMat, false);
  const mCurbs = curbs.toMesh('RoadsCurbs', scene, curbsMat, false);
  const mMarks = marks.toMesh('RoadsMarks', scene, marksMat, false);
  const mPlay = playBuf.toMesh('PlaygroundsMesh', scene, playMat, false);
  const mPitch = pitchBuf.toMesh('PitchesMesh', scene, pitchMat, false);
  const greenMesh = greenBuf.pos.length > 0 ? greenBuf.toMesh('GreenPolysMesh', scene, greenMat, false) : null;

  const meshes = [mBalc, mPlain, mRoofs, mPlinth, mApron, mWalk, mFoot, mCourt, mAsph, mCurbs, mMarks, mPlay, mPitch];
  if (greenMesh) meshes.push(greenMesh);
  // Freeze world matrices on all static procedural city meshes for 60+ FPS
  meshes.forEach((m) => m.freezeWorldMatrix());

  return {
    meshes,
    shadowCasters: [mBalc, mPlain, mRoofs, mPlinth],
    emissiveWallMats: [balcMat, plainMat],
    asphaltMat,
    courtAsphaltMat,
    greenMesh,
  };
}
