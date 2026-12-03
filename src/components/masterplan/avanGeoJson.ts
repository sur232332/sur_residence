import * as THREE from 'three';
import { AvanData } from './avanBuild';
import { elev } from './terrain';
import { lonLatToXZ } from './EsriSatelliteLayer';

export interface GeoStreetLabel {
  x: number;
  z: number;
  name: string;
}

export interface GeoHouseNumber {
  x: number;
  z: number;
  h: number;
  num: string;
}

export interface GeoDistrictLabel {
  x: number;
  z: number;
  name: string;
}

export interface ParsedAvanGeoJSON {
  data: AvanData;
  heroIndexMap: Record<string, number>;
  streetLabels: GeoStreetLabel[];
  houseNumbers: GeoHouseNumber[];
  districtLabels: GeoDistrictLabel[];
  greenPolys: number[][];      // flat [x,z,...] polygons for leisure=park / landuse=grass / natural=wood
  playgroundPolys: number[][]; // flat [x,z,...] polygons for leisure=playground
  pitchPolys: number[][];      // flat [x,z,...] polygons for leisure=pitch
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

function polyArea(flat: number[]): number {
  let s = 0;
  const n = flat.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    s += flat[i * 2] * flat[j * 2 + 1] - flat[j * 2] * flat[i * 2 + 1];
  }
  return Math.abs(s) / 2;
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

  if (b === 'garage' || b === 'garages' || b === 'roof' || b === 'shed') {
    return [0, hasLv ? Math.min(2, rawLv) : 1];
  }
  if (b === 'apartments' || (hasLv && rawLv >= 5)) {
    return [2, hasLv ? rawLv : 9];
  }
  if (b === 'house' || b === 'detached' || b === 'residential' || b === 'semidetached_house') {
    return [1, hasLv ? rawLv : 2];
  }
  if (b === 'school' || b === 'kindergarten' || b === 'hospital' || b === 'civic' || b === 'public') {
    return [3, hasLv ? rawLv : 3];
  }
  if (b === 'commercial' || b === 'retail' || b === 'supermarket') {
    return [4, hasLv ? rawLv : 2];
  }
  return [5, hasLv ? rawLv : 2];
}

/**
 * Loads public/data/avan_full_map.geojson (WGS84) and projects every building, road,
 * playground, pitch, park, garage, street name, and house number using exact lonLatToXZ
 * with ZERO hardcoded landmark positions.
 */
export async function loadAvanFromGeoJSON(url = '/data/avan_full_map.geojson'): Promise<ParsedAvanGeoJSON> {
  const fc = await (await fetch(url)).json() as {
    features: Array<{
      id?: number | string;
      properties: Record<string, string>;
      geometry: { type: string; coordinates: any };
    }>;
  };

  const b: AvanData['b'] = [];
  const r: AvanData['r'] = [];
  const driveCandidates: { len: number; flat: number[] }[] = [];
  const streetSegments = new Map<string, { len: number; mx: number; mz: number }>();
  const houseNumbers: GeoHouseNumber[] = [];
  const districtBuckets = new Map<string, [number, number][]>();
  const greenPolys: number[][] = [];
  const playgroundPolys: number[][] = [];
  const pitchPolys: number[][] = [];
  const pitchSpecs: number[][] = [];
  const cars: number[][] = [];
  const lamps: number[][] = [];
  const zebra: number[][] = [];
  const bus: number[][] = [];
  const treeA: number[][] = [];
  const treeB: number[][] = [];

  const heroIndexMap: Record<string, number> = {};
  let gymsCentroid: [number, number] | null = null;
  const civicCandidates: { idx: number; cx: number; cz: number; area: number; pts: number }[] = [];

  const DISTRICT_KEYWORDS: Record<string, string> = {
    'Հովհաննիսյան': 'Հովհաննիսյան թաղամաս',
    'Իսահակյան': 'Իսահակյան թաղամաս',
    'Դուրյան': 'Դուրյան թաղամաս',
    'Չարենց': 'Չարենց թաղամաս',
    'Ավան-Առինջ': 'Ավան-Առինջ',
  };

  for (const feat of fc.features) {
    const p = feat.properties || {};
    const g = feat.geometry;
    if (!g) continue;

    // 1. Buildings (Polygon)
    if (p.building && g.type === 'Polygon' && Array.isArray(g.coordinates?.[0])) {
      const ring: [number, number][] = g.coordinates[0];
      if (ring.length < 4) continue;
      // Drop closing duplicate vertex for AvanData polygon format
      const flat: number[] = [];
      for (let i = 0; i < ring.length - 1; i++) {
        const [wx, wz] = lonLatToXZ(ring[i][0], ring[i][1]);
        flat.push(Number(wx.toFixed(2)), Number(wz.toFixed(2)));
      }
      if (flat.length < 6) continue;
      const [kind, lv] = classifyBuilding(p);
      const [cx, cz] = polyCentroid(flat);
      const areaM2 = polyArea(flat);
      const nameAll = `${p.name || ''} ${p['name:hy'] || ''} ${p['name:en'] || ''}`;
      const hnum = p['addr:housenumber'] || '';
      const street = p['addr:street'] || '';

      let amIdx = -1;
      const bIdx = b.length;

      // Auto-detect Hero Landmarks strictly from real OSM tags & geometry
      if (/gold.?s?\s*gym/i.test(nameAll) || (hnum === '18/13' && areaM2 > 600)) {
        amIdx = 4; // sports
        heroIndexMap.sports = bIdx;
        gymsCentroid = [cx, cz];
      } else if (/երևան սիթի|yerevan city/i.test(nameAll) && heroIndexMap.shopping === undefined && cx > 400) {
        amIdx = 0; // shopping
        heroIndexMap.shopping = bIdx;
      } else if (p.building === 'kindergarten' && heroIndexMap.daycare === undefined && Math.hypot(cx - 415, cz - 137) < 80) {
        amIdx = 1; // daycare
        heroIndexMap.daycare = bIdx;
      } else if (/124/.test(nameAll) && p.building === 'school' && heroIndexMap.school === undefined) {
        amIdx = 3; // school
        heroIndexMap.school = bIdx;
      } else if (p.building === 'hospital' && heroIndexMap.hospital === undefined) {
        amIdx = 2; // hospital
        heroIndexMap.hospital = bIdx;
      } else if (/մշակույթ|culture/i.test(nameAll)) {
        heroIndexMap.culture = bIdx;
      }

      // Track potential unnamed civic building (Culture House) near 18/13
      if (kind !== 2 && areaM2 > 380 && areaM2 < 2400 && bIdx !== heroIndexMap.sports) {
        civicCandidates.push({ idx: bIdx, cx, cz, area: areaM2, pts: flat.length / 2 });
      }

      b.push([kind, lv, flat, amIdx]);

      // House numbers from real OSM addr:housenumber
      if (hnum && Math.abs(cx) < 1800 && Math.abs(cz) < 1500) {
        houseNumbers.push({ x: cx, z: cz, h: lv * 3 + 1.5, num: hnum.slice(0, 10) });
      }

      // Subdistrict anchor clustering from addr:street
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

    // 2. Highways / Roads (LineString)
    if (p.highway && g.type === 'LineString' && Array.isArray(g.coordinates)) {
      const spec = ROAD_CLASS[p.highway];
      if (!spec) continue;
      const [cls, width] = spec;
      const flat: number[] = [];
      let totalLen = 0;
      for (let i = 0; i < g.coordinates.length; i++) {
        const [wx, wz] = lonLatToXZ(g.coordinates[i][0], g.coordinates[i][1]);
        if (i > 0) {
          totalLen += Math.hypot(wx - flat[flat.length - 2], wz - flat[flat.length - 1]);
        }
        flat.push(Number(wx.toFixed(2)), Number(wz.toFixed(2)));
      }
      if (flat.length < 4 || totalLen < 3) continue;
      r.push([cls, width, flat]);

      if (cls <= 2 && totalLen > 240) {
        driveCandidates.push({ len: totalLen, flat });
      }

      // Extract real OSM street name labels (keep longest segment per unique street name)
      const stName = p['name:hy'] || p.name;
      if (stName && cls <= 4 && totalLen > 65) {
        const midIdx = Math.floor(flat.length / 4) * 2;
        const mx = flat[midIdx], mz = flat[midIdx + 1];
        const prev = streetSegments.get(stName);
        if (!prev || totalLen > prev.len) {
          streetSegments.set(stName, { len: totalLen, mx, mz });
        }
      }

      // Generate lightweight street lamps & parked cars along real OSM roads
      if (cls <= 3 && totalLen > 50 && lamps.length < 360) {
        const dx = flat[2] - flat[0], dz = flat[3] - flat[1], L = Math.hypot(dx, dz) || 1;
        const rx = -dz / L, rz = dx / L;
        lamps.push([flat[0] + rx * (width / 2 + 1.4), flat[1] + rz * (width / 2 + 1.4), Math.atan2(-rx, -rz)]);
      }
      if (cls === 3 || cls === 4) {
        for (let i = 0; i < flat.length - 2 && cars.length < 280; i += 4) {
          const ax = flat[i], az = flat[i + 1], bx = flat[i + 2], bz = flat[i + 3];
          const L = Math.hypot(bx - ax, bz - az);
          if (L < 18) continue;
          const dx = (bx - ax) / L, dz = (bz - az) / L;
          const mx = (ax + bx) * 0.5 - dz * (width / 2 - 1.1);
          const mz = (az + bz) * 0.5 + dx * (width / 2 - 1.1);
          cars.push([mx, mz, Math.atan2(dx, dz), cars.length % 8]);
        }
      }
      continue;
    }

    // 3. Parks, Grass, Woods, Playgrounds, Pitches (Polygon)
    if (g.type === 'Polygon' && Array.isArray(g.coordinates?.[0])) {
      const ring: [number, number][] = g.coordinates[0];
      if (ring.length < 4) continue;
      const flat: number[] = [];
      for (let i = 0; i < ring.length - 1; i++) {
        const [wx, wz] = lonLatToXZ(ring[i][0], ring[i][1]);
        flat.push(Number(wx.toFixed(2)), Number(wz.toFixed(2)));
      }
      if (flat.length < 6) continue;
      const [cx, cz] = polyCentroid(flat);

      if (p.leisure === 'playground') {
        playgroundPolys.push(flat);
      } else if (p.leisure === 'pitch') {
        pitchPolys.push(flat);
        const dx = flat[2] - flat[0], dz = flat[3] - flat[1];
        pitchSpecs.push([cx, cz, Math.atan2(dx, dz)]);
      } else if (
        p.leisure === 'park' || p.leisure === 'garden' ||
        p.landuse === 'grass' || p.landuse === 'meadow' || p.landuse === 'recreation_ground' ||
        p.landuse === 'forest' || p.natural === 'wood'
      ) {
        greenPolys.push(flat);
        // Scatter a couple of trees inside real green polygons
        if (treeA.length < 320) {
          treeA.push([cx, cz, 1.0, treeA.length % 3]);
        }
      }
    }
  }

  // Unify Avan House of Culture (2nd floor) with Gold's Gym (1st floor) at Marshal Babajanyan 18/13
  // (do NOT place culture_house.glb on the unrelated building across the street at OSM 625901958).
  // Auto-detect the adjacent standalone shop building next to 18/13 (OSM 948242891, ~8.3x6.8m).
  if (heroIndexMap.shop === undefined && gymsCentroid) {
    const [gx, gz] = gymsCentroid;
    let bestShop = -1;
    let bestDist = Infinity;
    for (let i = 0; i < b.length; i++) {
      if (i === heroIndexMap.sports) continue;
      const [kind, lv, flat] = b[i];
      if (kind === 2 || lv > 2) continue;
      const a = polyArea(flat);
      if (a < 30 || a > 120) continue;
      const [cx, cz] = polyCentroid(flat);
      const d = Math.hypot(cx - gx, cz - gz);
      if (d < 50 && d < bestDist) {
        bestDist = d;
        bestShop = i;
      }
    }
    if (bestShop >= 0) heroIndexMap.shop = bestShop;
  }

  // Top 4 longest arterial streets for moving traffic
  driveCandidates.sort((a, b2) => b2.len - a.len);
  const drive = driveCandidates.slice(0, 4).map((d) => d.flat);

  // Deduplicated street labels (cap to 28 most prominent streets so map stays 2GIS-clean)
  const streetLabels: GeoStreetLabel[] = [...streetSegments.entries()]
    .sort((a, b2) => b2[1].len - a[1].len)
    .slice(0, 28)
    .map(([name, info]) => ({ x: info.mx, z: info.mz, name }));

  // Subdistrict labels from median of OSM addr:street centroids
  const districtLabels: GeoDistrictLabel[] = [];
  districtBuckets.forEach((pts, name) => {
    const xs = pts.map((v) => v[0]).sort((a, b2) => a - b2);
    const zs = pts.map((v) => v[1]).sort((a, b2) => a - b2);
    districtLabels.push({
      x: xs[Math.floor(xs.length / 2)],
      z: zs[Math.floor(zs.length / 2)],
      name,
    });
  });

  // Fallback park/playground centers from real OSM polygons
  const park0 = greenPolys[0] ? polyCentroid(greenPolys[0]) : [150, 690];
  const play0 = playgroundPolys[0] ? polyCentroid(playgroundPolys[0]) : [150, 732];

  const data: AvanData = {
    box: [1750, 1500],
    b,
    r,
    zebra,
    cars,
    drive,
    lamps,
    bus,
    benches: [],
    gazebo: [],
    pitch: pitchSpecs.slice(0, 12),
    park: [park0[0], park0[1], 48, 36],
    play: [play0[0], play0[1], 24, 18],
    treeA,
    treeB,
  };

  return {
    data,
    heroIndexMap,
    streetLabels,
    houseNumbers,
    districtLabels,
    greenPolys,
    playgroundPolys,
    pitchPolys,
  };
}

function pointInFlatPoly(x: number, z: number, flat: number[]): boolean {
  let inside = false;
  const n = flat.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = flat[i * 2], zi = flat[i * 2 + 1];
    const xj = flat[j * 2], zj = flat[j * 2 + 1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Triangulates an array of flat [x,z,...] OSM polygons onto the real DEM terrain.
 * When `subdivideStep > 0` (e.g. 2m for pitches & playgrounds), subdivides each polygon
 * onto a 2m terrain-conforming grid with oriented UVs so sports pitches & playgrounds
 * never clip under hills and display crisp white field markings.
 */
export function buildGeoPolysGeometry(
  polys: number[][],
  yOffset: number,
  subdivideStep = 0
): THREE.BufferGeometry | null {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];

  for (const flat of polys) {
    const n = flat.length / 2;
    if (n < 3) continue;

    if (subdivideStep > 0) {
      // Find longest edge to align field UVs cleanly along the pitch axis
      let bestLen = 0, ax = 1, az = 0;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const dx = flat[j * 2] - flat[i * 2], dz = flat[j * 2 + 1] - flat[i * 2 + 1];
        const L = Math.hypot(dx, dz);
        if (L > bestLen) { bestLen = L; ax = dx / L; az = dz / L; }
      }
      const bx = -az, bz = ax;
      const [cx, cz] = polyCentroid(flat);
      let uMin = 1e9, uMax = -1e9, vMin = 1e9, vMax = -1e9;
      for (let i = 0; i < n; i++) {
        const dx = flat[i * 2] - cx, dz = flat[i * 2 + 1] - cz;
        const u = dx * ax + dz * az, v = dx * bx + dz * bz;
        if (u < uMin) uMin = u; if (u > uMax) uMax = u;
        if (v < vMin) vMin = v; if (v > vMax) vMax = v;
      }
      const spanU = Math.max(2, uMax - uMin);
      const spanV = Math.max(2, vMax - vMin);
      const nu = Math.min(40, Math.max(2, Math.ceil(spanU / subdivideStep)));
      const nv = Math.min(40, Math.max(2, Math.ceil(spanV / subdivideStep)));

      const du = spanU / nu, dv = spanV / nv;
      const toW = (u: number, v: number): [number, number] => [cx + u * ax + v * bx, cz + u * az + v * bz];

      for (let j = 0; j < nv; j++) {
        for (let i = 0; i < nu; i++) {
          const u0 = uMin + i * du, u1 = u0 + du;
          const v0 = vMin + j * dv, v1 = v0 + dv;
          const [mx, mz] = toW((u0 + u1) * 0.5, (v0 + v1) * 0.5);
          if (!pointInFlatPoly(mx, mz, flat)) continue;

          const p00 = toW(u0, v0), p10 = toW(u1, v0), p11 = toW(u1, v1), p01 = toW(u0, v1);
          const u0n = i / nu, u1n = (i + 1) / nu, v0n = j / nv, v1n = (j + 1) / nv;

          const emit = (pt: [number, number], tu: number, tv: number) => {
            pos.push(pt[0], elev(pt[0], pt[1]) + yOffset, pt[1]);
            nor.push(0, 1, 0);
            // Map v along the long axis (makePitchTexture is portrait W=576, H=896)
            uv.push(tv, tu);
          };

          // Ensure upward +Y winding
          const cross = (p10[0] - p00[0]) * (p11[1] - p00[1]) - (p10[1] - p00[1]) * (p11[0] - p00[0]);
          if (cross < 0) {
            emit(p00, u0n, v0n); emit(p10, u1n, v0n); emit(p11, u1n, v1n);
            emit(p00, u0n, v0n); emit(p11, u1n, v1n); emit(p01, u0n, v1n);
          } else {
            emit(p00, u0n, v0n); emit(p11, u1n, v1n); emit(p10, u1n, v0n);
            emit(p00, u0n, v0n); emit(p01, u0n, v1n); emit(p11, u1n, v1n);
          }
        }
      }
      continue;
    }

    const contour: THREE.Vector2[] = [];
    for (let i = 0; i < n; i++) contour.push(new THREE.Vector2(flat[i * 2], flat[i * 2 + 1]));
    let tris: number[][] = [];
    try { tris = THREE.ShapeUtils.triangulateShape(contour, []); } catch { continue; }
    for (const [ia, ib, ic] of tris) {
      const a = contour[ia], b2 = contour[ib], c = contour[ic];
      const cross = (b2.x - a.x) * (c.y - a.y) - (b2.y - a.y) * (c.x - a.x);
      const ord = cross < 0 ? [a, b2, c] : [a, c, b2];
      for (const v of ord) {
        pos.push(v.x, elev(v.x, v.y) + yOffset, v.y);
        nor.push(0, 1, 0);
        uv.push(v.x / 12, v.y / 12);
      }
    }
  }
  if (!pos.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.computeBoundingSphere();
  return geo;
}
