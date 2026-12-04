import {
  Mesh,
  Scene,
  VertexData,
} from '@babylonjs/core';

/**
 * Real Avan DEM terrain (AWS Terrarium 15m grid over +-3 km) adapted for Babylon.js
 * Left-Handed coordinates: +X = East, +Z = North, +Y = Up.
 * Note: avan_dem.json stores z_three = -z_babylon, so every lookup negates z.
 */
interface Grid {
  x0: number;
  z0: number;
  step: number;
  nx: number;
  nz: number;
  h: Float32Array;
  raw: Float32Array;
}

let G: Grid | null = null;

// Exact Blosm (blender-osm) Transverse Mercator projection centered at Marshal Babajanyan 18/13
export const ORIGIN_LAT = 40.22022;
export const ORIGIN_LON = 44.57750;
const EARTH_RADIUS = 6378137.0;
const ORIGIN_LAT_RAD = (ORIGIN_LAT * Math.PI) / 180;

// Legacy DEM origin (avan_dem.json was built around 40.218, 44.571 with z_dem = -North)
const DEM_ORIGIN_LAT = 40.218;
const DEM_ORIGIN_LON = 44.571;
const DEM_COS = Math.cos((DEM_ORIGIN_LAT * Math.PI) / 180);
const DEM_OFF_X = (ORIGIN_LON - DEM_ORIGIN_LON) * 111319.49 * DEM_COS;
const DEM_OFF_Z = -(ORIGIN_LAT - DEM_ORIGIN_LAT) * 111132.95;

/** Exact Blosm Transverse Mercator -> Babylon.js Left-Handed (+X = East, +Z = North) */
export function lonLatToBabylonXZ(lon: number, lat: number): [number, number] {
  const latR = (lat * Math.PI) / 180;
  const dLon = ((lon - ORIGIN_LON) * Math.PI) / 180;
  const B = Math.sin(dLon) * Math.cos(latR);
  const x = 0.5 * EARTH_RADIUS * Math.log((1 + B) / (1 - B));
  const z = EARTH_RADIUS * (Math.atan(Math.tan(latR) / Math.cos(dLon)) - ORIGIN_LAT_RAD);
  return [x, z];
}

export function babylonXZToLonLat(x: number, z: number): [number, number] {
  const latR = ORIGIN_LAT_RAD + z / EARTH_RADIUS;
  const dLon = Math.atan(Math.sinh(x / EARTH_RADIUS) / Math.cos(latR));
  return [
    ORIGIN_LON + (dLon * 180) / Math.PI,
    (Math.asin(Math.sin(latR) / Math.cosh(x / EARTH_RADIUS)) * 180) / Math.PI,
  ];
}

/** Convert legacy Three.js amenity (x, z_three relative to 40.218, 44.571) into exact Blosm Transverse Mercator (x, z_bab) */
export function legacyThreeXZToBlosmXZ(xOld: number, zOld: number): [number, number] {
  const lon = DEM_ORIGIN_LON + xOld / (111319.49 * DEM_COS);
  const lat = DEM_ORIGIN_LAT - zOld / 111132.95;
  return lonLatToBabylonXZ(lon, lat);
}

export interface FlatZone {
  x: number;
  z: number;
  hx: number;
  hz: number;
  ry?: number;
  margin?: number;
  h?: number;
}

export async function loadBabylonTerrain(url = '/data/avan_dem.json'): Promise<void> {
  const j = (await (await fetch(url)).json()) as {
    x0: number;
    z0: number;
    step: number;
    nx: number;
    nz: number;
    h: string;
  };
  const bin = atob(j.h);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const i16 = new Int16Array(bytes.buffer);
  const raw = new Float32Array(i16.length);
  for (let i = 0; i < i16.length; i++) raw[i] = i16[i] / 10;
  G = { x0: j.x0, z0: j.z0, step: j.step, nx: j.nx, nz: j.nz, raw, h: raw.slice() };
}

export const terrainReady = () => !!G;

/** Sample raw DEM grid using Blosm Transverse Mercator (x = East, z = North) -> DEM (dx, dz_dem) */
function sampleGrid(x: number, zBab: number, H: Float32Array): number {
  const g = G!;
  const dx = x + DEM_OFF_X;
  const zDem = -zBab + DEM_OFF_Z;
  let fx = (dx - g.x0) / g.step;
  let fz = (zDem - g.z0) / g.step;
  fx = Math.min(g.nx - 1.0001, Math.max(0, fx));
  fz = Math.min(g.nz - 1.0001, Math.max(0, fz));
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const u = fx - i;
  const v = fz - j;
  const a = H[j * g.nx + i];
  const b = H[j * g.nx + i + 1];
  const c = H[(j + 1) * g.nx + i];
  const d = H[(j + 1) * g.nx + i + 1];
  return u + v <= 1
    ? a + (b - a) * u + (c - a) * v
    : d + (c - d) * (1 - u) + (b - d) * (1 - v);
}

/** Ground height (m) at Babylon world (x = East, z = North) */
export function elev(x: number, z: number): number {
  return G ? sampleGrid(x, z, G.h) : 0;
}

export function minElev(x: number, z: number, hx = 0, hz = 0, ry = 0): number {
  if (!G) return 0;
  const c = Math.cos(ry), s = Math.sin(ry);
  let m = elev(x, z);
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]]) {
    const lx = a * hx, lz = b * hz;
    m = Math.min(m, elev(x + lx * c + lz * s, z - lx * s + lz * c));
  }
  return m;
}

export function maxElev(x: number, z: number, hx = 0, hz = 0, ry = 0): number {
  if (!G) return 0;
  const c = Math.cos(ry), s = Math.sin(ry);
  let m = elev(x, z);
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]]) {
    const lx = a * hx, lz = b * hz;
    m = Math.max(m, elev(x + lx * c + lz * s, z - lx * s + lz * c));
  }
  return m;
}

export function minElevPoly(flat: number[]): number {
  if (!G) return 0;
  let m = Infinity, cx = 0, cz = 0;
  const n = flat.length / 2;
  for (let i = 0; i < n; i++) {
    m = Math.min(m, elev(flat[i * 2], flat[i * 2 + 1]));
    cx += flat[i * 2];
    cz += flat[i * 2 + 1];
  }
  return Math.min(m, elev(cx / n, cz / n));
}

export function maxElevPoly(flat: number[]): number {
  if (!G) return 0;
  let m = -Infinity, cx = 0, cz = 0;
  const n = flat.length / 2;
  for (let i = 0; i < n; i++) {
    m = Math.max(m, elev(flat[i * 2], flat[i * 2 + 1]));
    cx += flat[i * 2];
    cz += flat[i * 2 + 1];
  }
  return Math.max(m, elev(cx / n, cz / n));
}

export function applyFlatZones(zones: FlatZone[]): void {
  if (!G) return;
  const g = G;
  g.h = g.raw.slice();
  for (const zn of zones) {
    const m = zn.margin ?? 14;
    const c = Math.cos(zn.ry ?? 0);
    const s = Math.sin(zn.ry ?? 0);
    let target = zn.h;
    if (target === undefined) {
      let sum = 0, cnt = 0;
      for (let a = -1; a <= 1; a += 0.25) {
        for (let b = -1; b <= 1; b += 0.25) {
          const lx = a * zn.hx, lz = b * zn.hz;
          sum += sampleGrid(zn.x + lx * c + lz * s, zn.z - lx * s + lz * c, g.raw);
          cnt++;
        }
      }
      target = sum / cnt;
    }
    zn.h = target;
    const R = Math.hypot(zn.hx, zn.hz) + m + g.step;
    const xDemCenter = zn.x + DEM_OFF_X;
    const zDemCenter = -zn.z + DEM_OFF_Z;
    const i0 = Math.max(0, Math.floor((xDemCenter - R - g.x0) / g.step));
    const i1 = Math.min(g.nx - 1, Math.ceil((xDemCenter + R - g.x0) / g.step));
    const j0 = Math.max(0, Math.floor((zDemCenter - R - g.z0) / g.step));
    const j1 = Math.min(g.nz - 1, Math.ceil((zDemCenter + R - g.z0) / g.step));
    for (let j = j0; j <= j1; j++) {
      const zBab = -(g.z0 + j * g.step - DEM_OFF_Z);
      for (let i = i0; i <= i1; i++) {
        const dx = (g.x0 + i * g.step - DEM_OFF_X) - zn.x;
        const dz = zBab - zn.z;
        const lx = dx * c - dz * s;
        const lz = dx * s + dz * c;
        const ox = Math.max(0, Math.abs(lx) - zn.hx);
        const oz = Math.max(0, Math.abs(lz) - zn.hz);
        const d = Math.hypot(ox, oz);
        if (d >= m) continue;
        const t = d / m;
        const w = 1 - t * t * (3 - 2 * t);
        const k = j * g.nx + i;
        g.h[k] = g.h[k] * (1 - w) + target * w;
      }
    }
  }
}

/**
 * Build Babylon.js DEM ground mesh (Left-Handed CW front-face winding facing +Y).
 * Matches sampleGrid() triangle split bit-for-bit.
 */
export function buildBabylonTerrainMesh(scene: Scene, tile = 8, skirt = 8000): Mesh {
  const mesh = new Mesh('AvanTerrain', scene);
  if (!G) return mesh;
  const g = G;
  const xs: number[] = [-skirt];
  const zDems: number[] = [-skirt];
  for (let i = 0; i < g.nx; i++) xs.push(g.x0 + i * g.step);
  for (let j = 0; j < g.nz; j++) zDems.push(g.z0 + j * g.step);
  xs.push(skirt);
  zDems.push(skirt);
  const NX = xs.length;
  const NZ = zDems.length;

  const positions = new Float32Array(NX * NZ * 3);
  const uvs = new Float32Array(NX * NZ * 2);
  for (let j = 0; j < NZ; j++) {
    const zBab = -(zDems[j] - DEM_OFF_Z);
    for (let i = 0; i < NX; i++) {
      const xBab = xs[i] - DEM_OFF_X;
      const gi = Math.min(g.nx - 1, Math.max(0, i - 1));
      const gj = Math.min(g.nz - 1, Math.max(0, j - 1));
      const border = i === 0 || j === 0 || i === NX - 1 || j === NZ - 1;
      const y = g.h[gj * g.nx + gi] - (border ? 6 : 0);
      const k = j * NX + i;
      positions[k * 3] = xBab;
      positions[k * 3 + 1] = y;
      positions[k * 3 + 2] = zBab;
      uvs[k * 2] = xBab / tile;
      uvs[k * 2 + 1] = zBab / tile;
    }
  }

  // Note: as j increases, zBab DECREASES (southward). As i increases, x INCREASES (eastward).
  // In Left-Handed Babylon, looking down from +Y, CW order for +Y normal is (a, b, c) where a=(x0,z0), b=(x1,z0), c=(x0,z1<z0):
  // vAB = (+step, 0, 0), vAC = (0, 0, -step). In LH, cross(vAB, vAC) = (0, +step^2, 0) -> +Y!
  const indices = new Uint32Array((NX - 1) * (NZ - 1) * 6);
  let p = 0;
  for (let j = 0; j < NZ - 1; j++) {
    for (let i = 0; i < NX - 1; i++) {
      const a = j * NX + i;
      const b = a + 1;
      const c = a + NX;
      const d = c + 1;
      indices[p++] = a; indices[p++] = c; indices[p++] = b;
      indices[p++] = b; indices[p++] = c; indices[p++] = d;
    }
  }

  const normals = new Float32Array(positions.length);
  VertexData.ComputeNormals(positions, indices, normals);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  vd.uvs = uvs;
  vd.applyToMesh(mesh);
  mesh.receiveShadows = true;
  mesh.isPickable = false;
  return mesh;
}

/**
 * Exact 15m DEM-grid patch mesh for Esri World Imagery satellite tiles.
 * Shares exact vertices and triangle split with elev(x, z) -> zero road or car clipping!
 */
export function buildBabylonSatellitePatchMesh(
  scene: Scene,
  xMin: number,
  xMax: number,
  zBabMin: number,
  zBabMax: number,
  uvFn: (wx: number, wz: number) => [number, number]
): Mesh | null {
  if (!G) return null;
  const g = G;
  const xDemMin = xMin + DEM_OFF_X;
  const xDemMax = xMax + DEM_OFF_X;
  const zDemMin = -zBabMax + DEM_OFF_Z;
  const zDemMax = -zBabMin + DEM_OFF_Z;
  const i0 = Math.max(0, Math.ceil((xDemMin - g.x0) / g.step));
  const i1 = Math.min(g.nx - 1, Math.floor((xDemMax - g.x0) / g.step));
  const j0 = Math.max(0, Math.ceil((zDemMin - g.z0) / g.step));
  const j1 = Math.min(g.nz - 1, Math.floor((zDemMax - g.z0) / g.step));
  const NX = i1 - i0 + 1;
  const NZ = j1 - j0 + 1;
  if (NX < 2 || NZ < 2) return null;

  const positions = new Float32Array(NX * NZ * 3);
  const uvs = new Float32Array(NX * NZ * 2);
  for (let lj = 0; lj < NZ; lj++) {
    const gj = j0 + lj;
    const wz = -(g.z0 + gj * g.step - DEM_OFF_Z);
    for (let li = 0; li < NX; li++) {
      const gi = i0 + li;
      const wx = g.x0 + gi * g.step - DEM_OFF_X;
      const wy = g.h[gj * g.nx + gi];
      const k = lj * NX + li;
      positions[k * 3] = wx;
      positions[k * 3 + 1] = wy;
      positions[k * 3 + 2] = wz;
      const [u, v] = uvFn(wx, wz);
      uvs[k * 2] = u;
      uvs[k * 2 + 1] = v;
    }
  }

  const indices = new Uint32Array((NX - 1) * (NZ - 1) * 6);
  let p = 0;
  for (let lj = 0; lj < NZ - 1; lj++) {
    for (let li = 0; li < NX - 1; li++) {
      const a = lj * NX + li;
      const b = a + 1;
      const c = a + NX;
      const d = c + 1;
      indices[p++] = a; indices[p++] = c; indices[p++] = b;
      indices[p++] = b; indices[p++] = c; indices[p++] = d;
    }
  }

  const normals = new Float32Array(positions.length);
  VertexData.ComputeNormals(positions, indices, normals);
  const mesh = new Mesh('EsriSatelliteMesh', scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  vd.uvs = uvs;
  vd.applyToMesh(mesh);
  mesh.receiveShadows = true;
  mesh.isPickable = false;
  return mesh;
}
