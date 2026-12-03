import * as THREE from 'three';

/**
 * Real Avan terrain (AWS Terrarium DEM, scripts/avan/fetch_dem.py): 15 m grid over +-3 km, heights in metres
 * RELATIVE to the map origin (40.2180, 44.5710 = 1271 m a.s.l.).
 *
 * The triangulated grid IS the ground mesh, and elev() interpolates on exactly the same triangles, so roads,
 * buildings, trees, props and cars sampled with elev() sit precisely on the visible ground (no floating / sinking).
 * Flat zones (hero buildings, park, playground, pitches, the Babajanyan garage yard) are levelled once with a
 * smooth blend before anything is built.
 */
interface Grid { x0: number; z0: number; step: number; nx: number; nz: number; h: Float32Array; raw: Float32Array }
let G: Grid | null = null;

export interface FlatZone { x: number; z: number; hx: number; hz: number; ry?: number; margin?: number; h?: number }

export async function loadTerrain(url = '/data/avan_dem.json') {
  const j = await (await fetch(url)).json() as { x0: number; z0: number; step: number; nx: number; nz: number; h: string };
  const bin = atob(j.h);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const i16 = new Int16Array(bytes.buffer);
  const raw = new Float32Array(i16.length);
  for (let i = 0; i < i16.length; i++) raw[i] = i16[i] / 10;
  G = { x0: j.x0, z0: j.z0, step: j.step, nx: j.nx, nz: j.nz, raw, h: raw.slice() };
}
export const terrainReady = () => !!G;

function rawAt(x: number, z: number) { return sample(x, z, G!.raw); }

function sample(x: number, z: number, H: Float32Array) {
  const g = G!;
  let fx = (x - g.x0) / g.step, fz = (z - g.z0) / g.step;
  fx = Math.min(g.nx - 1.0001, Math.max(0, fx)); fz = Math.min(g.nz - 1.0001, Math.max(0, fz));
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
  const a = H[j * g.nx + i], b = H[j * g.nx + i + 1], c = H[(j + 1) * g.nx + i], d = H[(j + 1) * g.nx + i + 1];
  // same split as the ground mesh: triangles (a, c, b) and (b, c, d)
  return u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
}

/** ground height (m) at world x, z; 0 before the DEM is loaded */
export function elev(x: number, z: number) { return G ? sample(x, z, G.h) : 0; }
export const getElevationAt = elev;
export const getTerrainHeight = elev;

/** lowest ground point under a (rotated) rectangle -> plinth base so nothing floats on a slope */
export function minElev(x: number, z: number, hx = 0, hz = 0, ry = 0) {
  if (!G) return 0;
  const c = Math.cos(ry), s = Math.sin(ry);
  let m = elev(x, z);
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]]) {
    const lx = a * hx, lz = b * hz;
    m = Math.min(m, elev(x + lx * c + lz * s, z - lx * s + lz * c));
  }
  return m;
}
/** highest ground point under a (rotated) rectangle -> building floor level so nothing sinks into a slope */
export function maxElev(x: number, z: number, hx = 0, hz = 0, ry = 0) {
  if (!G) return 0;
  const c = Math.cos(ry), s = Math.sin(ry);
  let m = elev(x, z);
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]]) {
    const lx = a * hx, lz = b * hz;
    m = Math.max(m, elev(x + lx * c + lz * s, z - lx * s + lz * c));
  }
  return m;
}
export function minElevPoly(flat: number[]) {
  if (!G) return 0;
  let m = Infinity, cx = 0, cz = 0;
  const n = flat.length / 2;
  for (let i = 0; i < n; i++) { m = Math.min(m, elev(flat[i * 2], flat[i * 2 + 1])); cx += flat[i * 2]; cz += flat[i * 2 + 1]; }
  return Math.min(m, elev(cx / n, cz / n));
}
export function maxElevPoly(flat: number[]) {
  if (!G) return 0;
  let m = -Infinity, cx = 0, cz = 0;
  const n = flat.length / 2;
  for (let i = 0; i < n; i++) { m = Math.max(m, elev(flat[i * 2], flat[i * 2 + 1])); cx += flat[i * 2]; cz += flat[i * 2 + 1]; }
  return Math.max(m, elev(cx / n, cz / n));
}

/** level the given zones (smooth blend over `margin` metres); call once before building geometry */
export function applyFlatZones(zones: FlatZone[]) {
  if (!G) return;
  const g = G;
  g.h = g.raw.slice();
  for (const zn of zones) {
    const m = zn.margin ?? 14, c = Math.cos(zn.ry ?? 0), s = Math.sin(zn.ry ?? 0);
    let target = zn.h;
    if (target === undefined) { // mean of the raw DEM over the rectangle
      let sum = 0, cnt = 0;
      for (let a = -1; a <= 1; a += 0.25) for (let b = -1; b <= 1; b += 0.25) {
        const lx = a * zn.hx, lz = b * zn.hz;
        sum += rawAt(zn.x + lx * c + lz * s, zn.z - lx * s + lz * c); cnt++;
      }
      target = sum / cnt;
    }
    zn.h = target;
    const R = Math.hypot(zn.hx, zn.hz) + m + g.step;
    const i0 = Math.max(0, Math.floor((zn.x - R - g.x0) / g.step)), i1 = Math.min(g.nx - 1, Math.ceil((zn.x + R - g.x0) / g.step));
    const j0 = Math.max(0, Math.floor((zn.z - R - g.z0) / g.step)), j1 = Math.min(g.nz - 1, Math.ceil((zn.z + R - g.z0) / g.step));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const dx = g.x0 + i * g.step - zn.x, dz = g.z0 + j * g.step - zn.z;
      const lx = dx * c - dz * s, lz = dx * s + dz * c;           // inverse rotation
      const ox = Math.max(0, Math.abs(lx) - zn.hx), oz = Math.max(0, Math.abs(lz) - zn.hz);
      const d = Math.hypot(ox, oz);
      if (d >= m) continue;
      const t = d / m, w = 1 - t * t * (3 - 2 * t);
      const k = j * g.nx + i;
      g.h[k] = g.h[k] * (1 - w) + target * w;
    }
  }
}

/** ground mesh: the DEM grid (+-3 km) plus a flat skirt out to +-8 km at the border heights (no visible edge) */
export function terrainGeometry(tile: number, skirt = 8000) {
  const g = G!;
  const xs: number[] = [-skirt], zs: number[] = [-skirt];
  for (let i = 0; i < g.nx; i++) xs.push(g.x0 + i * g.step);
  for (let j = 0; j < g.nz; j++) zs.push(g.z0 + j * g.step);
  xs.push(skirt); zs.push(skirt);
  const NX = xs.length, NZ = zs.length;
  const pos = new Float32Array(NX * NZ * 3), uv = new Float32Array(NX * NZ * 2);
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
    const gi = Math.min(g.nx - 1, Math.max(0, i - 1)), gj = Math.min(g.nz - 1, Math.max(0, j - 1));
    const y = g.h[gj * g.nx + gi] - (i === 0 || j === 0 || i === NX - 1 || j === NZ - 1 ? 6 : 0);
    const k = j * NX + i;
    pos[k * 3] = xs[i]; pos[k * 3 + 1] = y; pos[k * 3 + 2] = zs[j];
    uv[k * 2] = xs[i] / tile; uv[k * 2 + 1] = -zs[j] / tile;
  }
  const idx = new Uint32Array((NX - 1) * (NZ - 1) * 6);
  let p = 0;
  for (let j = 0; j < NZ - 1; j++) for (let i = 0; i < NX - 1; i++) {
    const a = j * NX + i, b = a + 1, c = a + NX, d = c + 1;
    idx[p++] = a; idx[p++] = c; idx[p++] = b;   // (a, c, b) + (b, c, d): matches sample()
    idx[p++] = b; idx[p++] = c; idx[p++] = d;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Exact DEM-conforming patch geometry for satellite imagery: shares the EXACT 15m DEM grid vertices
 * and (a, c, b) + (b, c, d) triangle split as sample()/elev(), so roads (+0.14m), pitches (+0.16m)
 * and cars (+0.145m) can NEVER clip underneath the satellite ground.
 */
export function terrainPatchGeometry(
  xMin: number,
  xMax: number,
  zMin: number,
  zMax: number,
  uvFn: (wx: number, wz: number) => [number, number]
) {
  if (!G) return null;
  const g = G;
  const i0 = Math.max(0, Math.ceil((xMin - g.x0) / g.step));
  const i1 = Math.min(g.nx - 1, Math.floor((xMax - g.x0) / g.step));
  const j0 = Math.max(0, Math.ceil((zMin - g.z0) / g.step));
  const j1 = Math.min(g.nz - 1, Math.floor((zMax - g.z0) / g.step));
  const NX = i1 - i0 + 1;
  const NZ = j1 - j0 + 1;
  if (NX < 2 || NZ < 2) return null;

  const pos = new Float32Array(NX * NZ * 3);
  const uv = new Float32Array(NX * NZ * 2);
  for (let lj = 0; lj < NZ; lj++) {
    const gj = j0 + lj;
    const wz = g.z0 + gj * g.step;
    for (let li = 0; li < NX; li++) {
      const gi = i0 + li;
      const wx = g.x0 + gi * g.step;
      const wy = g.h[gj * g.nx + gi];
      const k = lj * NX + li;
      pos[k * 3] = wx;
      pos[k * 3 + 1] = wy;
      pos[k * 3 + 2] = wz;
      const [u, v] = uvFn(wx, wz);
      uv[k * 2] = u;
      uv[k * 2 + 1] = v;
    }
  }

  const idx = new Uint32Array((NX - 1) * (NZ - 1) * 6);
  let p = 0;
  for (let lj = 0; lj < NZ - 1; lj++) {
    for (let li = 0; li < NX - 1; li++) {
      const a = lj * NX + li, b = a + 1, c = a + NX, d = c + 1;
      idx[p++] = a; idx[p++] = c; idx[p++] = b;
      idx[p++] = b; idx[p++] = c; idx[p++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** cut one or more rectangular holes (world x0..x1, z0..z1) out of a ground material in the fragment shader */
export function withHole(
  mat: THREE.MeshStandardMaterial,
  rects: { x0: number; x1: number; z0: number; z1: number } | Array<{ x0: number; x1: number; z0: number; z1: number }>
) {
  const list = Array.isArray(rects) ? rects : [rects];
  const cond = list
    .map((r) => `(vWPosHole.x > ${r.x0.toFixed(1)} && vWPosHole.x < ${r.x1.toFixed(1)} && vWPosHole.z > ${r.z0.toFixed(1)} && vWPosHole.z < ${r.z1.toFixed(1)})`)
    .join(' || ');
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPosHole;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPosHole = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPosHole;')
      .replace('void main() {', `void main() {\n  if (${cond}) discard;`);
  };
  mat.customProgramCacheKey = () => 'holes_' + list.map((r) => `${r.x0}_${r.z0}`).join('_');
  return mat;
}
