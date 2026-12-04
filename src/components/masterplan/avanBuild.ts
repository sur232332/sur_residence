import * as THREE from 'three';
import { elev, maxElevPoly, minElevPoly } from './terrain';
import { CityBuilder, flowerbed } from './kit';
import { carousel, climbPyramid, curvedBench as bench, goal, pitchSurround, rrShape, flat, roundGazebo, seesaw, springRider, swingSet, waveSlide } from './curved';

/** Compact Avan (Yerevan) district data produced by scripts/avan/build_avan.py from OpenStreetMap */
export interface AvanData {
  box: [number, number];
  b: [number, number, number[], number][]; // kind, levels, flat xz polygon, amenity index
  r: [number, number, number[]][]; // class, width, flat xz polyline
  zebra: number[][]; cars: number[][]; drive: number[][]; lamps: number[][]; bus: number[][];
  benches: number[][]; gazebo: number[][]; pitch: number[][];
  park: number[]; play: number[]; treeA: number[][]; treeB: number[][];
}

/** index in `AvanData.b[..][3]` -> amenity id (same order as TARGETS in the python script) */
export const BUILDING_AMENITY = ['shopping', 'daycare', 'hospital', 'school', 'sports'];

// ───────────────────────── raw triangle buffer ─────────────────────────
type V3 = [number, number, number];
class Buf {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; col: number[] = [];
  hasColor = false;
  /** terrain: constant base offset (buildings) or per-vertex ground following (roads) */
  dy = 0; follow = 0; sink = false;
  /** per-building centre (aBld attribute) for the near/far window LOD switch in the vertex shader */
  bld: number[] = []; curBld: V3 | null = null;
  tri(a: V3, b: V3, c: V3, want: V3, ua: [number, number], ub: [number, number], uc: [number, number], rgb?: [number, number, number], rgbB?: [number, number, number], rgbC?: [number, number, number]) {
    let nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    let ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    let nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (nx * want[0] + ny * want[1] + nz * want[2] < 0) {
      [b, c] = [c, b]; [ub, uc] = [uc, ub]; [rgbB, rgbC] = [rgbC, rgbB]; nx = -nx; ny = -ny; nz = -nz;
    }
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) return;
    nx /= l; ny /= l; nz /= l;
    const cols = [rgb, rgbB ?? rgb, rgbC ?? rgb];
    let k = 0;
    for (const [v, u] of [[a, ua], [b, ub], [c, uc]] as [V3, [number, number]][]) {
      // sink: ground-level vertices of walls go 2 m into the slope, so a building never shows a gap downhill
      const y = (this.sink && v[1] < 0.01 ? -2 : v[1]) + (this.follow ? elev(v[0], v[2]) + this.follow : this.dy);
      this.pos.push(v[0], y, v[2]); this.nor.push(nx, ny, nz); this.uv.push(u[0], u[1]);
      const cc = cols[k++];
      if (cc) { this.col.push(cc[0], cc[1], cc[2]); this.hasColor = true; }
      if (this.curBld) this.bld.push(this.curBld[0], this.curBld[1], this.curBld[2]);
    }
  }
  /** quad a-b-c-d (counter-clockwise seen from `want`) with per-corner uv + colour */
  q4(a: V3, b: V3, c: V3, d: V3, want: V3, ua: [number, number], ub: [number, number], uc: [number, number], ud: [number, number], ca: [number, number, number], cb = ca, cc = cb, cd = ca) {
    this.tri(a, b, c, want, ua, ub, uc, ca, cb, cc);
    this.tri(a, c, d, want, ua, uc, ud, ca, cc, cd);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.hasColor) g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (this.bld.length && this.bld.length === this.pos.length) g.setAttribute('aBld', new THREE.Float32BufferAttribute(this.bld, 3));
    g.computeBoundingSphere();
    return g;
  }
}

const rgbOf = (hex: string, k = 1): [number, number, number] => {
  const c = new THREE.Color(hex);
  return [Math.min(1.4, c.r * k), Math.min(1.4, c.g * k), Math.min(1.4, c.b * k)];
};
const hash = (i: number, s = 0) => {
  let h = (i * 2654435761 + s * 40503) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
};
const pick = <T,>(arr: T[], r: number) => arr[Math.min(arr.length - 1, Math.floor(r * arr.length))];

// Yerevan palette: pink / apricot tuff, cream & white panel blocks, warm beige
const TUFF = ['#d9a58a', '#cf9a7e', '#e0b08f', '#c98f74', '#d6a07d'];
const BEIGE = ['#e3c4a0', '#dcc7a6', '#e8d6b8', '#d9bf98'];
const WHITE = ['#eee8dc', '#e6e0d2', '#f2efe6', '#e9e1cf'];
const BROWN_TUFF = ['#8a5444', '#94604c', '#7f4c3e', '#9a6652'];
const PANEL = ['#d3c9b8', '#cbc1ae', '#dcd3c2', '#c6bba7'];
const GARAGE = ['#a79f93', '#b8a58a', '#9d9488'];
const ROOF_FLAT = ['#9a978f', '#8c8a85', '#a5a29a', '#7f7d78'];
const ROOF_GABLE = ['#9aa3a8', '#7f9fb0', '#a0522d', '#b8b8b0', '#8c5b3e', '#6f8f9a', '#b5573b'];

function wallColor(k: number, r: number, am: string | undefined): string {
  if (am === 'daycare') return '#f0c978';
  if (am === 'school') return '#e7c58c';
  if (am === 'hospital') return '#f1ede4';
  if (am === 'shopping' || am === 'sports') return '#d8dde2';
  if (k === 0) return pick(GARAGE, r);
  if (k === 2) return r < 0.62 ? pick(PANEL, r * 1.6) : r < 0.82 ? pick(TUFF, (r - 0.62) * 5) : pick(BROWN_TUFF, (r - 0.82) * 5.5);
  if (k === 3) return pick(BEIGE, r);
  if (k === 4) return r < 0.5 ? pick(WHITE, r * 2) : pick(BEIGE, (r - 0.5) * 2);
  return r < 0.5 ? pick(TUFF, r * 2) : r < 0.86 ? pick(BEIGE, (r - 0.5) * 2.8) : pick(WHITE, (r - 0.86) * 7);
}

const ll = (lat: number, lon: number) => [(lon - 44.571) * 111320 * Math.cos((40.218 * Math.PI) / 180), -(lat - 40.218) * 111320];

function area(p: number[][]) {
  let s = 0;
  for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; s += p[i][0] * q[1] - q[0] * p[i][1]; }
  return s / 2;
}

/**
 * True symmetric 4-slope hip roof built strictly on a rectangular (4-corner) footprint.
 * Zero overhanging corners or lopsided cuts.
 */
function hipRoof(buf: Buf, pts: number[][], h: number, rgb: [number, number, number]) {
  let cx = 0, cz = 0;
  pts.forEach((p) => { cx += p[0]; cz += p[1]; });
  cx /= pts.length; cz /= pts.length;
  // Find long edge orientation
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
  const spanU = u1 - u0, spanV = v1 - v0;
  const ov = 0.28;
  const a0 = u0 - ov, a1 = u1 + ov, b0 = v0 - ov, b1 = v1 + ov, bm = (v0 + v1) / 2;
  // Ridge inset symmetrically from both short ends so all 4 slopes meet cleanly
  const inset = Math.min(spanV * 0.45, spanU * 0.32);
  const r0 = u0 + inset, r1 = u1 - inset;
  const rh = Math.min(2.8, Math.max(0.9, spanV * 0.24));
  const W = (a: number, b: number, y: number): V3 => [cx + a * c - b * s, y, cz + a * s + b * c];
  const uv = (v: V3): [number, number] => [v[0] / 8, v[2] / 8];
  const bdir: [number, number] = [-s, c];
  const adir: [number, number] = [c, s];
  const upB = (o: number): V3 => [bdir[0] * o * 0.55, 1, bdir[1] * o * 0.55];
  const upA = (o: number): V3 => [adir[0] * o * 0.55, 1, adir[1] * o * 0.55];
  const c00 = W(a0, b0, h), c10 = W(a1, b0, h), c11 = W(a1, b1, h), c01 = W(a0, b1, h);
  const rd0 = W(r0, bm, h + rh), rd1 = W(r1, bm, h + rh);
  // Two long trapezoidal slopes
  buf.tri(c00, c10, rd1, upB(-1), uv(c00), uv(c10), uv(rd1), rgb);
  buf.tri(c00, rd1, rd0, upB(-1), uv(c00), uv(rd1), uv(rd0), rgb);
  buf.tri(c11, c01, rd0, upB(1), uv(c11), uv(c01), uv(rd0), rgb);
  buf.tri(c11, rd0, rd1, upB(1), uv(c11), uv(rd0), uv(rd1), rgb);
  // Two short triangular hip slopes
  const gr: [number, number, number] = [rgb[0] * 1.06, rgb[1] * 1.06, rgb[2] * 1.06];
  buf.tri(c01, c00, rd0, upA(-1), uv(c01), uv(c00), uv(rd0), gr);
  buf.tri(c10, c11, rd1, upA(1), uv(c10), uv(c11), uv(rd1), gr);
}


function inPoly(x: number, z: number, p: number[][]) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    if ((p[i][1] > z) !== (p[j][1] > z) && x < ((p[j][0] - p[i][0]) * (z - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
  }
  return c;
}
/** small roof box (AC unit, lift shaft) written straight into a triangle buffer */
function roofBox(buf: Buf, cx: number, cz: number, w: number, d: number, y0: number, h: number, ry: number, rgb: [number, number, number]) {
  const c = Math.cos(ry), s = Math.sin(ry), z2: [number, number] = [0, 0];
  const P = (lx: number, y: number, lz: number): V3 => [cx + lx * c + lz * s, y, cz - lx * s + lz * c];
  const x = w / 2, z = d / 2, y1 = y0 + h;
  const faces: [V3, V3, V3, V3, V3][] = [
    [P(-x, y0, -z), P(x, y0, -z), P(x, y1, -z), P(-x, y1, -z), [-s, 0, -c]],
    [P(x, y0, z), P(-x, y0, z), P(-x, y1, z), P(x, y1, z), [s, 0, c]],
    [P(-x, y0, z), P(-x, y0, -z), P(-x, y1, -z), P(-x, y1, z), [-c, 0, s]],
    [P(x, y0, -z), P(x, y0, z), P(x, y1, z), P(x, y1, -z), [c, 0, -s]],
    [P(-x, y1, -z), P(x, y1, -z), P(x, y1, z), P(-x, y1, z), [0, 1, 0]],
  ];
  for (const [a, b, d2, e, n] of faces) { buf.tri(a, b, d2, n, z2, z2, z2, rgb); buf.tri(a, d2, e, n, z2, z2, z2, rgb); }
}

const centroidOf = (f: number[]) => { let x = 0, z = 0; const n = f.length / 2; for (let j = 0; j < n; j++) { x += f[j * 2]; z += f[j * 2 + 1]; } return [x / n, z / n]; };
/** OSM has no level count for this new-build; the photo shows 14 storeys */
export const AVAN_VIEW_FLOORS = 14;
/** Avan View new-build (Acharyan 37/22, photo ref) -> building index */
export function findAvanView(data: AvanData) {
  const T = ll(40.2218, 44.5658);
  let best = -1, bd = 1e9;
  data.b.forEach(([, lv, f], i) => {
    const c = centroidOf(f);
    const d = Math.hypot(c[0] - T[0], c[1] - T[1]) - Math.min(lv, 6);
    if (d < bd && d < 45) { bd = d; best = i; }
  });
  return best;
}
/** Avan House of Culture: the 40 x 22 m, 3-storey footprint ~80 m SW of Gold's Gym (Babajanyan 18/13), unnamed in OSM */
export function findCultureHouse(data: AvanData) {
  let best = -1, bd = 1e9;
  data.b.forEach(([, , f], i) => {
    const c = centroidOf(f);
    const d = Math.hypot(c[0] - 551, c[1] + 295);
    if (d < bd && d < 25) { bd = d; best = i; }
  });
  return best;
}
/** hero building -> footprint index ('avanview' + the amenity buildings) */
export function heroIndices(data: AvanData): Record<string, number> {
  const out: Record<string, number> = {};
  BUILDING_AMENITY.forEach((id, k) => { const i = data.b.findIndex((b) => b[3] === k); if (i >= 0) out[id] = i; });
  const v = findAvanView(data);
  if (v >= 0) out.avanview = v;
  return out;
}
/** where a Blender model must stand: oriented-box centre, rotation, and the real size of the footprint */
export function heroPlacement(data: AvanData, i: number) {
  const [, lv, f] = data.b[i];
  const n = f.length / 2;
  let A = 0;
  for (let k = 0; k < n; k++) { const j = (k + 1) % n; A += f[k * 2] * f[j * 2 + 1] - f[j * 2] * f[k * 2 + 1]; }
  const sg = A > 0 ? 1 : -1;
  let best = 0, bl = 0;
  for (let k = 0; k < n; k++) { const j = (k + 1) % n; const l = Math.hypot(f[j * 2] - f[k * 2], f[j * 2 + 1] - f[k * 2 + 1]); if (l > bl) { bl = l; best = k; } }
  const j = (best + 1) % n;
  const nx = (sg * (f[j * 2 + 1] - f[best * 2 + 1])) / bl, nz = (-sg * (f[j * 2] - f[best * 2])) / bl; // outward normal of the long facade
  const ry = Math.atan2(nx, nz); // model +Z (Blender -Y, the front) faces this facade, model +X runs along it
  const ax = [nz, -nx];
  const [cx, cz] = centroidOf(f);
  let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
  for (let k = 0; k < n; k++) {
    const x = f[k * 2] - cx, z = f[k * 2 + 1] - cz;
    const u = x * ax[0] + z * ax[1], v = x * nx + z * nz;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  const um = (u0 + u1) / 2, vm = (v0 + v1) / 2;
  const floors = i === findAvanView(data) ? AVAN_VIEW_FLOORS : Math.max(1, lv);
  return { x: cx + ax[0] * um + nx * vm, z: cz + ax[1] * um + nz * vm, ry, len: u1 - u0, depth: v1 - v0, h: floors * 3 };
}

/**
 * Auto-Face Nearest Street: guarantees a building's main entrance/storefront (+Z in Three.js,
 * rotated by `ry` -> world outward normal (sin(ry), cos(ry))) faces the nearest street (`highway=*`),
 * never a field or backyard. Flips by 180 deg if the current normal points away from the nearest road.
 */
export function autoFaceNearestStreet(p: { x: number; z: number; ry: number }, roads: AvanData['r']): number {
  let bestD2 = Infinity;
  let nearX = p.x;
  let nearZ = p.z;
  const scan = (maxCls: number) => {
    for (const [cls, , flat] of roads) {
      if (cls > maxCls) continue;
      for (let i = 0; i < flat.length - 2; i += 2) {
        const ax = flat[i], az = flat[i + 1];
        const bx = flat[i + 2], bz = flat[i + 3];
        const abx = bx - ax, abz = bz - az;
        const len2 = abx * abx + abz * abz;
        if (len2 < 1e-4) continue;
        const t = Math.max(0, Math.min(1, ((p.x - ax) * abx + (p.z - az) * abz) / len2));
        const px = ax + abx * t, pz = az + abz * t;
        const d2 = (px - p.x) * (px - p.x) + (pz - p.z) * (pz - p.z);
        if (d2 < bestD2) {
          bestD2 = d2;
          nearX = px;
          nearZ = pz;
        }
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

// ───────────────────────── close-up ArchViz detail (apron + recessed windows) ─────────────────────────
export const APRON_W = 1.5, CURB_W = 0.12, CURB_H = 0.03, APRON_Y = 0.065;
export const DETAIL_CHUNK = 120;
const AO_IN: [number, number, number] = [0.5, 0.5, 0.52];
export interface WallSpec { p: [number, number]; q: [number, number]; nx: number; nz: number; y0: number; y1: number; dy: number; col: [number, number, number]; s0: number; bld: V3; balc: boolean; seed: number }
export interface DetailChunk { cx: number; cz: number; walls: WallSpec[]; foots: FootSpec[] }

const TILE = 2.4; // tuff ashlar tile (m)
const FRAME_RGB: [number, number, number] = [0.93, 0.925, 0.91];
const SILL_RGB: [number, number, number] = [0.86, 0.83, 0.78];
const mulC = (c: [number, number, number], k: number): [number, number, number] => [c[0] * k, c[1] * k, c[2] * k];

/**
 * Real recessed windows for one facade segment: wall pieces around each opening, 18 cm reveals (AO-darkened
 * towards the glass), a 3D frame with mullion + transom, a protruding stone sill (+8 cm), storey string courses,
 * and 1.2 m deep loggias on alternating bays of balcony blocks. Glass goes into its own buffer (interior atlas uv).
 */
function detailWall(wall: Buf, glass: Buf, w: WallSpec) {
  const dx = w.q[0] - w.p[0], dz = w.q[1] - w.p[1], L = Math.hypot(dx, dz);
  if (L < 0.05) return;
  const tx = dx / L, tz = dz / L, nx = w.nx, nz = w.nz;
  const P = (s: number, y: number, d: number): V3 => [w.p[0] + tx * s - nx * d, y, w.p[1] + tz * s - nz * d];
  const UV = (s: number, y: number): [number, number] => [(w.s0 + s) / TILE, y / TILE];
  const out: V3 = [nx, 0, nz], inn: V3 = [-nx, 0, -nz], alongP: V3 = [tx, 0, tz], alongN: V3 = [-tx, 0, -tz];
  const col = w.col;
  const rect = (sA: number, sB: number, yA: number, yB: number, d = 0, c = col) => {
    if (sB - sA < 1e-3 || yB - yA < 1e-3) return;
    wall.q4(P(sA, yA, d), P(sB, yA, d), P(sB, yB, d), P(sA, yB, d), out, UV(sA, yA), UV(sB, yA), UV(sB, yB), UV(sA, yB), c);
  };
  const flatUV: [number, number] = [0.125, 0.0625];
  const box = (sA: number, sB: number, yA: number, yB: number, dA: number, dB: number, c: [number, number, number], faces: { front?: boolean; top?: boolean; bottom?: boolean; ends?: boolean; inner?: boolean }) => {
    // dA = outer (smaller depth), dB = inner
    if (faces.front) wall.q4(P(sA, yA, dA), P(sB, yA, dA), P(sB, yB, dA), P(sA, yB, dA), out, UV(sA, yA), UV(sB, yA), UV(sB, yB), UV(sA, yB), c);
    if (faces.top) wall.q4(P(sA, yB, dA), P(sB, yB, dA), P(sB, yB, dB), P(sA, yB, dB), [0, 1, 0], UV(sA, dA), UV(sB, dA), UV(sB, dB), UV(sA, dB), c);
    if (faces.bottom) wall.q4(P(sA, yA, dA), P(sB, yA, dA), P(sB, yA, dB), P(sA, yA, dB), [0, -1, 0], UV(sA, dA), UV(sB, dA), UV(sB, dB), UV(sA, dB), mulC(c, 0.8));
    if (faces.ends) {
      wall.q4(P(sA, yA, dA), P(sA, yB, dA), P(sA, yB, dB), P(sA, yA, dB), alongN, flatUV, flatUV, flatUV, flatUV, mulC(c, 0.9));
      wall.q4(P(sB, yA, dA), P(sB, yB, dA), P(sB, yB, dB), P(sB, yA, dB), alongP, flatUV, flatUV, flatUV, flatUV, mulC(c, 0.9));
    }
  };
  const H = w.y1 - w.y0;
  if (L < 2.2 || H < 2.6) { rect(0, L, w.y0, w.y1); return; }
  const nS = Math.max(1, Math.floor((H + 0.25) / 3));
  const sh = Math.min(3, H / nS);
  const nb = Math.max(1, Math.floor(L / 3.2)), bw = L / nb;
  rect(0, L, w.y0 + nS * sh, w.y1);
  for (let k = 0; k < nS; k++) {
    const yb = w.y0 + k * sh, yt = yb + sh, f = sh / 3;
    // storey string course (protrudes 4 cm)
    if (k > 0) box(0, L, yb - 0.07, yb + 0.07, -0.04, 0, mulC(col, 1.04), { front: true, top: true, bottom: true });
    for (let b = 0; b < nb; b++) {
      const sA = b * bw, sB = sA + bw;
      const loggia = w.balc && k > 0 && b % 2 === 1 && bw > 2.6;
      const ww = loggia ? Math.min(1.9, bw - 0.9) : Math.min(1.45, bw - 0.8);
      const a = sA + (bw - ww) / 2, e = a + ww;
      const oy0 = yb + (loggia ? 1.0 : 0.9) * f, oy1 = yb + (loggia ? 2.6 : 2.45) * f;
      const d = loggia ? 1.2 : 0.18;
      const ry0 = loggia ? yb + 0.12 : oy0; // loggia floor sits behind a solid parapet
      rect(sA, a, yb, yt); rect(e, sB, yb, yt); rect(a, e, yb, oy0); rect(a, e, oy1, yt);
      if (loggia) {
        // parapet back face + top coping, loggia floor
        wall.q4(P(a, ry0, 0.12), P(e, ry0, 0.12), P(e, oy0, 0.12), P(a, oy0, 0.12), inn, UV(a, ry0), UV(e, ry0), UV(e, oy0), UV(a, oy0), mulC(col, 0.7));
        box(a - 0.03, e + 0.03, oy0, oy0 + 0.05, -0.03, 0.12, SILL_RGB, { front: true, top: true });
        wall.q4(P(a, ry0, 0.12), P(e, ry0, 0.12), P(e, ry0, d), P(a, ry0, d), [0, 1, 0], UV(a, 0.12), UV(e, 0.12), UV(e, d), UV(a, d), mulC(col, 0.55));
      } else {
        // reveal bottom (inner sill) + protruding stone sill
        wall.q4(P(a, oy0, 0), P(e, oy0, 0), P(e, oy0, d), P(a, oy0, d), [0, 1, 0], UV(a, 0), UV(e, 0), UV(e, d), UV(a, d), SILL_RGB, SILL_RGB, mulC(SILL_RGB, 0.7), mulC(SILL_RGB, 0.7));
        box(a - 0.07, e + 0.07, oy0 - 0.06, oy0, -0.08, 0, SILL_RGB, { front: true, top: true, bottom: true, ends: true });
      }
      const jy0 = loggia ? oy0 : ry0, jd0 = 0;
      // jambs: from the facade plane to the glass, darkening towards the glass (baked contact AO)
      const cO = mulC(col, 0.92), cI = mulC(col, loggia ? 0.45 : 0.6);
      wall.q4(P(a, jy0, jd0), P(a, jy0, d), P(a, oy1, d), P(a, oy1, jd0), alongP, UV(jd0, jy0), UV(d, jy0), UV(d, oy1), UV(jd0, oy1), cO, cI, cI, cO);
      if (loggia) wall.q4(P(a, ry0, 0.12), P(a, ry0, d), P(a, oy0, d), P(a, oy0, 0.12), alongP, UV(0.12, ry0), UV(d, ry0), UV(d, oy0), UV(0.12, oy0), cO, cI, cI, cO);
      wall.q4(P(e, jy0, jd0), P(e, jy0, d), P(e, oy1, d), P(e, oy1, jd0), alongN, UV(jd0, jy0), UV(d, jy0), UV(d, oy1), UV(jd0, oy1), cO, cI, cI, cO);
      if (loggia) wall.q4(P(e, ry0, 0.12), P(e, ry0, d), P(e, oy0, d), P(e, oy0, 0.12), alongN, UV(0.12, ry0), UV(d, ry0), UV(d, oy0), UV(0.12, oy0), cO, cI, cI, cO);
      // head / soffit (darkest: it never sees the sky)
      const sO = mulC(col, 0.75), sI = mulC(col, 0.4);
      wall.q4(P(a, oy1, 0), P(e, oy1, 0), P(e, oy1, d), P(a, oy1, d), [0, -1, 0], UV(a, 0), UV(e, 0), UV(e, d), UV(a, d), sO, sO, sI, sI);
      // glass with an interior-depth atlas cell (curtain / blinds / room / half curtain)
      const cell = Math.floor(hash(w.seed * 31 + k * 7 + b, 77) * 4);
      const cu = (cell % 2) * 0.5, cv = cell < 2 ? 0.5 : 0;
      const gy0 = ry0, gd = d - 0.01;
      const g = (s: number, y: number): [number, number] => [cu + 0.02 + ((s - a) / ww) * 0.46, cv + 0.02 + ((y - gy0) / (oy1 - gy0)) * 0.46];
      glass.q4(P(a, gy0, gd), P(e, gy0, gd), P(e, oy1, gd), P(a, oy1, gd), out, g(a, gy0), g(e, gy0), g(e, oy1), g(a, oy1), [1, 1, 1]);
      // frame ring (6.5 cm) standing 5 cm proud of the glass + mullion & transom
      const fw = 0.065, fd = d - 0.06;
      const fr = (sA2: number, sB2: number, yA: number, yB: number, dd: number) =>
        wall.q4(P(sA2, yA, dd), P(sB2, yA, dd), P(sB2, yB, dd), P(sA2, yB, dd), out, flatUV, flatUV, flatUV, flatUV, FRAME_RGB);
      fr(a, a + fw, gy0, oy1, fd); fr(e - fw, e, gy0, oy1, fd);
      fr(a + fw, e - fw, oy1 - fw, oy1, fd); fr(a + fw, e - fw, gy0, gy0 + fw, fd);
      const fi = mulC(FRAME_RGB, 0.75);
      wall.q4(P(a + fw, gy0, fd), P(a + fw, oy1, fd), P(a + fw, oy1, gd), P(a + fw, gy0, gd), alongP, flatUV, flatUV, flatUV, flatUV, fi);
      wall.q4(P(e - fw, gy0, fd), P(e - fw, oy1, fd), P(e - fw, oy1, gd), P(e - fw, gy0, gd), alongN, flatUV, flatUV, flatUV, flatUV, fi);
      wall.q4(P(a, oy1 - fw, fd), P(e, oy1 - fw, fd), P(e, oy1 - fw, gd), P(a, oy1 - fw, gd), [0, -1, 0], flatUV, flatUV, flatUV, flatUV, mulC(FRAME_RGB, 0.6));
      wall.q4(P(a, gy0 + fw, fd), P(e, gy0 + fw, fd), P(e, gy0 + fw, gd), P(a, gy0 + fw, gd), [0, 1, 0], flatUV, flatUV, flatUV, flatUV, FRAME_RGB);
      const ty = oy1 - Math.min(0.55, (oy1 - gy0) * 0.3), mid = (a + e) / 2;
      fr(a + fw, e - fw, ty - 0.025, ty + 0.025, fd + 0.01);
      wall.q4(P(a + fw, ty - 0.025, fd + 0.01), P(e - fw, ty - 0.025, fd + 0.01), P(e - fw, ty - 0.025, gd), P(a + fw, ty - 0.025, gd), [0, -1, 0], flatUV, flatUV, flatUV, flatUV, fi);
      fr(mid - 0.025, mid + 0.025, gy0 + fw, ty - 0.025, fd + 0.01);
      wall.q4(P(mid + 0.025, gy0 + fw, fd + 0.01), P(mid + 0.025, ty, fd + 0.01), P(mid + 0.025, ty, gd), P(mid + 0.025, gy0 + fw, gd), alongP, flatUV, flatUV, flatUV, flatUV, fi);
      if (loggia) {
        // slim metal handrail on the parapet
        box(a, e, oy0 + 0.9 * f - 0.02, oy0 + 0.9 * f + 0.02, 0.0, 0.04, [0.32, 0.34, 0.36], { front: true, top: true, bottom: true });
        for (const s of [a + 0.04, e - 0.08]) box(s, s + 0.04, oy0 + 0.05, oy0 + 0.9 * f, 0.0, 0.04, [0.32, 0.34, 0.36], { front: true, ends: true });
      }
    }
  }
}

/** build one 120 m chunk of recessed-window facades (called lazily by the near-camera LOD manager) */
export function buildDetailChunk(c: DetailChunk) {
  const wall = new Buf(), glass = new Buf();
  for (const w of c.walls) {
    wall.dy = glass.dy = w.dy;
    wall.curBld = glass.curBld = w.bld;
    detailWall(wall, glass, w);
  }
  return { wall: wall.geometry(), glass: glass.geometry() };
}

/** build one chunk of 1.5 m aprons + curbs + plinth AO bands (lazy, wider radius than the windows) */
export function buildApronChunk(c: DetailChunk) {
  // 1.5 m concrete apron (otmostka) + small curb around every footprint, AO gradients at the plinth / apron joint
  const apron = new Buf(), curb = new Buf(), plinthAO = new Buf();
  apron.follow = curb.follow = plinthAO.follow = 1e-4; // y offsets are written into the vertices
  c.foots.forEach((f) => footRing(f, { apron, curb, plinthAO }));
  return { apron: apron.geometry(), curb: curb.geometry(), plinthAO: plinthAO.geometry() };
}

export interface FootSpec { pts: number[][]; sgn: number; lv: number; seed: number; plinthAO: boolean; y: number }
/** 1.5 m concrete apron + small curb (+ AO band on the plinth, + lawn AO skirt) around one footprint */
function footRing(f: FootSpec, out: { apron?: Buf; curb?: Buf; plinthAO?: Buf; groundAO?: Buf }) {
  const { pts, sgn, lv, seed } = f, n = pts.length;
  const { apron, curb, plinthAO, groundAO } = out;
    // mitred outward offset directions per corner
    const en: [number, number][] = [];
    for (let j = 0; j < n; j++) {
      const p = pts[j], q = pts[(j + 1) % n];
      const dx = q[0] - p[0], dz = q[1] - p[1], L = Math.hypot(dx, dz) || 1;
      en.push([(sgn * dz) / L, (-sgn * dx) / L]);
    }
    const miter = pts.map((_, j) => {
      const a = en[(j + n - 1) % n], b = en[j];
      let mx = a[0] + b[0], mz = a[1] + b[1];
      const l = Math.hypot(mx, mz);
      if (l < 1e-6) return b;
      mx /= l; mz /= l;
      const sc = Math.min(2.5, 1 / Math.max(0.4, mx * b[0] + mz * b[1]));
      return [mx * sc, mz * sc] as [number, number];
    });
    const off = (j: number, w: number): [number, number] => [pts[j][0] + miter[j][0] * w, pts[j][1] + miter[j][1] * w];
    const ay = APRON_Y + hash(seed, 9) * 0.004, cy = APRON_Y + CURB_H, aoW = lv >= 5 ? 2.6 : 1.7;
    const rIn = APRON_W, rOut = APRON_W + CURB_W;
    const ac: [number, number, number] = [1, 1, 1];
    let acc = 0;
    for (let j = 0; j < n; j++) {
      const j2 = (j + 1) % n;
      const L = Math.hypot(pts[j2][0] - pts[j][0], pts[j2][1] - pts[j][1]);
      if (L < 0.05) continue;
      const steps = Math.max(1, Math.ceil(L / 4)); // hug the DEM (4 m is enough for the smooth Avan slope)
      for (let k = 0; apron && k < steps; k++) {
        const t0 = k / steps, t1 = (k + 1) / steps;
        const lerp = (w: number, t: number): [number, number] => { const a = off(j, w), b = off(j2, w); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; };
        const P3 = (w: number, t: number, y: number): V3 => { const v = lerp(w, t); return [v[0], y, v[1]]; };
        const u0 = (acc + L * t0) / 2.4, u1 = (acc + L * t1) / 2.4;
        const nrm: V3 = [en[j][0], 0, en[j][1]], inw: V3 = [-en[j][0], 0, -en[j][1]];
        // apron slab (u along the wall -> expansion joints every 1.2 m); contact AO at the plinth joint is baked
        // into the vertex colours of an inner 0.7 m strip (no extra transparent layer)
        apron!.q4(P3(0, t0, ay), P3(0, t1, ay), P3(0.7, t1, ay), P3(0.7, t0, ay), [0, 1, 0], [u0, 0], [u1, 0], [u1, 0.7 / 2.4], [u0, 0.7 / 2.4], AO_IN, AO_IN, ac, ac);
        apron!.q4(P3(0.7, t0, ay), P3(0.7, t1, ay), P3(rIn, t1, ay), P3(rIn, t0, ay), [0, 1, 0], [u0, 0.7 / 2.4], [u1, 0.7 / 2.4], [u1, rIn / 2.4], [u0, rIn / 2.4], ac);
        // curb: inner face, top, outer face (outer face sinks 6 cm into the lawn)
        curb?.q4(P3(rIn, t0, ay), P3(rIn, t1, ay), P3(rIn, t1, cy), P3(rIn, t0, cy), inw, [u0, 0], [u1, 0], [u1, 0.05], [u0, 0.05], ac);
        curb?.q4(P3(rIn, t0, cy), P3(rIn, t1, cy), P3(rOut, t1, cy), P3(rOut, t0, cy), [0, 1, 0], [u0, 0.6], [u1, 0.6], [u1, 0.65], [u0, 0.65], ac);
        curb?.q4(P3(rOut, t0, cy), P3(rOut, t1, cy), P3(rOut, t1, -0.06), P3(rOut, t0, -0.06), nrm, [u0, 0.3], [u1, 0.3], [u1, 0.36], [u0, 0.36], ac);
        // vertical AO band on the basalt plinth face just above the apron (procedural buildings only; GLB heroes carry their own box plinth)
        if (plinthAO && f.plinthAO) plinthAO.q4(P3(-0.012, t0, ay), P3(-0.012, t1, ay), P3(-0.012, t1, ay + 0.55), P3(-0.012, t0, ay + 0.55), nrm, [0, 0], [0, 1], [1, 1], [1, 0], ac);
      }
      // soft lawn AO just outside the curb (one quad per edge, like before)
      const g0 = off(j, rOut), g1 = off(j2, rOut), h0 = off(j, rOut + aoW), h1 = off(j2, rOut + aoW);
      groundAO?.q4([g0[0], 0, g0[1]], [g1[0], 0, g1[1]], [h1[0], 0, h1[1]], [h0[0], 0, h0[1]], [0, 1, 0], [0.25, 0], [0.25, 1], [1, 1], [1, 0], ac);
      acc += L;
    }
  }

export function buildBuildings(data: AvanData, hide: Set<number> = new Set()) {
  const balc = new Buf(), plain = new Buf(), roofs = new Buf(), glass = new Buf(), mosaic = new Buf(), modern = new Buf(), ribbon = new Buf();
  const plinth = new Buf();
  const groundAO = new Buf();
  groundAO.follow = 0.055;
  const detail = new Map<string, DetailChunk>();
  const cent = data.b.map(([, , f]) => { let x = 0, z = 0; const n = f.length / 2; for (let j = 0; j < n; j++) { x += f[j * 2]; z += f[j * 2 + 1]; } return [x / n, z / n]; });
  // photo references (lat/lon -> local metres, same projection as the python script)
  const ACHARYAN_32 = ll(40.21816, 44.562196);
  const avanView = findAvanView(data);
  const achRow = new Set<number>();
  data.b.forEach(([k, lv], i) => {
    if (i !== avanView && k !== 1 && lv >= 3 && lv <= 5 && Math.hypot(cent[i][0] - ACHARYAN_32[0], cent[i][1] - ACHARYAN_32[1]) < 160) achRow.add(i);
  });
  // modern glass: the shopping centre and the sports complex + two other new high-rises
  const glassSet = new Set<number>();
  let gcount = 0;
  data.b.forEach(([k, lv, , am], i) => {
    if (am === 0) glassSet.add(i);
    else if (k === 2 && lv >= 10 && gcount < 2 && i !== avanView && !achRow.has(i) && hash(i, 3) < 0.5) { glassSet.add(i); gcount++; }
  });
  let curChunk: DetailChunk | null = null, curBldC: V3 = [0, 0, 0], curSeed = 0;
  const quad = (buf: Buf, p: number[], q: number[], y0: number, y1: number, nx: number, nz: number, ua: number, ub: number, rgb: [number, number, number]) => {
    // windowed facades also get a real recessed-window version (built lazily near the camera)
    if (curChunk && (buf === plain || buf === balc)) {
      curChunk.walls.push({ p: [p[0], p[1]], q: [q[0], q[1]], nx, nz, y0, y1, dy: buf.dy, col: rgb, s0: ua * 6.8, bld: curBldC, balc: buf === balc, seed: curSeed++ });
    }
    const p0: V3 = [p[0], y0, p[1]], q0: V3 = [q[0], y0, q[1]], q1: V3 = [q[0], y1, q[1]], p1: V3 = [p[0], y1, p[1]];
    const v0 = y0 / 6.0, v1 = y1 / 6.0;
    buf.tri(p0, q0, q1, [nx, 0, nz], [ua, v0], [ub, v0], [ub, v1], rgb);
    buf.tri(p0, q1, p1, [nx, 0, nz], [ua, v0], [ub, v1], [ua, v1], rgb);
  };
  const allBufs = [balc, plain, roofs, glass, mosaic, modern, ribbon];
  allBufs.forEach((b) => { b.sink = false; });
  data.b.forEach(([k, lv, flat, am], i) => {
    const pts: number[][] = [];
    for (let j = 0; j < flat.length; j += 2) pts.push([flat[j], flat[j + 1]]);
    const n = pts.length;
    const A = area(pts);
    const sgn = A > 0 ? 1 : -1;
    const ck = `${Math.floor(cent[i][0] / DETAIL_CHUNK)},${Math.floor(cent[i][1] / DETAIL_CHUNK)}`;
    let chunk = detail.get(ck);
    if (!chunk) { chunk = { cx: (Math.floor(cent[i][0] / DETAIL_CHUNK) + 0.5) * DETAIL_CHUNK, cz: (Math.floor(cent[i][1] / DETAIL_CHUNK) + 0.5) * DETAIL_CHUNK, walls: [], foots: [] }; detail.set(ck, chunk); }
    if (n >= 3 && Math.abs(A) > 12) {
      const foot: FootSpec = { pts, sgn, lv, seed: i, plinthAO: !hide.has(i), y: elev(cent[i][0], cent[i][1]) };
      footRing(foot, { groundAO }); // cheap per-edge lawn AO stays global
      chunk.foots.push(foot); // apron + curb + plinth AO are built lazily near the camera
    }
    if (hide.has(i)) return; // replaced by a Blender hero model
    // Sit building base cleanly above the highest terrain/asphalt point (+0.14m), with a solid basalt plinth down to minElev - 2m
    const maxH = maxElevPoly(flat) + 0.14;
    const minH = minElevPoly(flat);
    allBufs.forEach((b) => { b.dy = maxH; });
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
    curChunk = null;
    const amId = am >= 0 ? BUILDING_AMENITY[am] : undefined;
    const isGlass = glassSet.has(i);
    const isView = i === avanView, isAch = achRow.has(i);
    const h = (isView ? AVAN_VIEW_FLOORS : Math.max(1, lv)) * 3.0 + (isGlass ? 2 : 0.2);
    const r0 = hash(i, 1);
    const tint = 0.94 + hash(i, 2) * 0.12;
    const bldC: V3 = [cent[i][0], maxH + h / 2, cent[i][1]];
    balc.curBld = plain.curBld = bldC;
    const col = rgbOf(am === 4 ? '#ecebe6' : isGlass ? '#6f8aa0' : isAch ? pick(BROWN_TUFF, r0) : wallColor(k, r0, amId), tint);
    const isGym = am === 4;
    curChunk = chunk; curBldC = bldC; curSeed = i * 97;
    const wbuf = isGym ? ribbon : isGlass ? glass : isView ? modern : k === 2 ? balc : plain;
    let acc = 0;
    for (let j = 0; j < n; j++) {
      const p = pts[j], q = pts[(j + 1) % n];
      const dx = q[0] - p[0], dz = q[1] - p[1], L = Math.hypot(dx, dz);
      if (L < 0.05) continue;
      const nx = (sgn * dz) / L, nz = (-sgn * dx) / L;
      const u0 = acc / 6.8, u1 = (acc + L) / 6.8;
      acc += L;
      if (isView) {
        // Avan View: warm orange tuff in the middle third, white travertine wings with dark glazed balcony strips
        const m0 = [p[0] + dx / 3, p[1] + dz / 3], m1 = [p[0] + (2 * dx) / 3, p[1] + (2 * dz) / 3];
        const du = (u1 - u0) / 3, white = rgbOf('#f1eee6'), orange = rgbOf('#dc8a4c');
        quad(modern, p, m0, 0, h, nx, nz, u0, u0 + du, white);
        quad(L > 12 ? plain : modern, m0, m1, 0, h, nx, nz, u0 + du, u0 + 2 * du, L > 12 ? orange : white);
        quad(modern, m1, q, 0, h, nx, nz, u0 + 2 * du, u1, white);
      } else if (isAch) {
        // Acharyan 32 row: dark red-brown tuff, turquoise glazed shop fronts along the ground floor
        quad(glass, p, q, 0, 3.4, nx, nz, u0, u1, rgbOf('#2f8f9a'));
        quad(plain, p, q, 3.4, h, nx, nz, u0, u1, col);
      } else if (k === 2 && !isGlass && L < 16 && lv >= 6) {
        // panel blocks: gable end walls carry the red-brown tuff mosaic inserts
        quad(mosaic, p, q, 0, h, nx, nz, u0, u1, col);
      } else {
        quad(wbuf, p, q, 0, h, nx, nz, u0, u1, col);
      }
    }
    // Only strictly rectangular (4-corner) 1-2 storey detached houses get a symmetric 4-slope hip roof.
    // All apartment buildings, schools/public buildings & irregular footprints get a clean flat roof with 0.8m parapet.
    const isRectHouse = !isGlass && k === 1 && lv <= 2 && n === 4 && Math.abs(A) > 25 && Math.abs(A) < 320;
    if (isRectHouse) {
      hipRoof(roofs, pts, h, rgbOf(pick(ROOF_GABLE, hash(i, 4))));
      return;
    }
    const contour = pts.map((p) => new THREE.Vector2(p[0], p[1]));
    let faces: number[][] = [];
    try { faces = THREE.ShapeUtils.triangulateShape(contour, []); } catch { faces = []; }
    const rc = rgbOf(isGlass ? '#5d6b78' : pick(ROOF_FLAT, hash(i, 5)));
    const z2: [number, number] = [0, 0];
    for (const f of faces) {
      const a = pts[f[0]], b = pts[f[1]], c = pts[f[2]];
      roofs.tri([a[0], h, a[1]], [b[0], h, b[1]], [c[0], h, c[1]], [0, 1, 0], [a[0] / 8, a[1] / 8], [b[0] / 8, b[1] / 8], [c[0] / 8, c[1] / 8], rc);
    }
    // Architectural raised concrete parapet (0.8 m) around every flat roof perimeter
    const pc = rgbOf(isGlass ? '#8d97a0' : '#dcd5c7');
    const ph = lv >= 3 ? 0.8 : 0.55, pw = 0.30;
    for (let j = 0; j < n; j++) {
      const p = pts[j], q = pts[(j + 1) % n];
      const dx = q[0] - p[0], dz = q[1] - p[1], L = Math.hypot(dx, dz);
      if (L < 0.3) continue;
      const nx = (sgn * dz) / L, nz = (-sgn * dx) / L;
      const p0: V3 = [p[0], h, p[1]], q0: V3 = [q[0], h, q[1]], p1: V3 = [p[0], h + ph, p[1]], q1: V3 = [q[0], h + ph, q[1]];
      const ip: V3 = [p[0] - nx * pw, h + ph, p[1] - nz * pw], iq: V3 = [q[0] - nx * pw, h + ph, q[1] - nz * pw];
      const ib: V3 = [p[0] - nx * pw, h, p[1] - nz * pw], iqb: V3 = [q[0] - nx * pw, h, q[1] - nz * pw];
      roofs.tri(p0, q0, q1, [nx, 0, nz], z2, z2, z2, pc); roofs.tri(p0, q1, p1, [nx, 0, nz], z2, z2, z2, pc);
      roofs.tri(p1, q1, iq, [0, 1, 0], z2, z2, z2, pc); roofs.tri(p1, iq, ip, [0, 1, 0], z2, z2, z2, pc);
      roofs.tri(ib, iqb, iq, [-nx, 0, -nz], z2, z2, z2, pc); roofs.tri(ib, iq, ip, [-nx, 0, -nz], z2, z2, z2, pc);
    }
    // roof equipment: lift shaft + AC units (only where the point really lies inside the footprint)
    if (Math.abs(A) > 120 && !isGlass) {
      let cx = 0, cz = 0;
      pts.forEach((p) => { cx += p[0]; cz += p[1]; });
      cx /= n; cz /= n;
      if (inPoly(cx, cz, pts)) {
        if (lv >= 5) roofBox(roofs, cx, cz, 3.2, 3.0, h, 2.6, hash(i, 6) * 3, rgbOf('#c9c3b6'));
        for (let a = 0; a < 3; a++) {
          const ax = cx + (a - 1) * 4.2 + 0.5, az = cz + 4.2 + hash(i, 20 + a) * 1.5;
          if (inPoly(ax, az, pts)) roofBox(roofs, ax, az, 1.3, 0.9, h, 0.8, 0, rgbOf('#d8d8d4'));
        }
      }
    }
  });
  return { balc: balc.geometry(), plain: plain.geometry(), roofs: roofs.geometry(), glass: glass.geometry(), mosaic: mosaic.geometry(), modern: modern.geometry(), ribbon: ribbon.geometry(), plinth: plinth.geometry(), groundAO: groundAO.geometry(),
    detail: [...detail.values()].filter((c) => c.walls.length > 0 || c.foots.length > 0),
  };
}

// ───────────────────────── roads ─────────────────────────
function ribbon(buf: Buf, flat: number[], width: number, y: number, tile: number) {
  const n = flat.length / 2;
  if (n < 2) return;
  const nor: [number, number][] = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = flat[i * 2 + 2] - flat[i * 2], dz = flat[i * 2 + 3] - flat[i * 2 + 1], L = Math.hypot(dx, dz) || 1;
    nor.push([-dz / L, dx / L]);
  }
  const Lp: V3[] = [], Mp: V3[] = [], Rp: V3[] = [];
  const splitCenter = width > 4;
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
    if (splitCenter) Mp.push([x, y, z]);
    Rp.push([x - mx * o, y, z - mz * o]);
  }
  const uvp = (v: V3): [number, number] => [v[0] / tile, v[2] / tile];
  for (let i = 0; i < n - 1; i++) {
    if (splitCenter) {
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

/** split long segments (<= 2 m) so a road ribbon hugs the terrain without any grass clipping */
function densify(flat: number[], step = 2) {
  const out: number[] = [flat[0], flat[1]];
  for (let i = 2; i < flat.length; i += 2) {
    const x0 = flat[i - 2], z0 = flat[i - 1], x1 = flat[i], z1 = flat[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / step));
    for (let k = 1; k <= n; k++) out.push(x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n);
  }
  return out;
}
/** raised 3D concrete curbs along both sides of a road at distance `offset` from centreline */
function curbRibbon(buf: Buf, flat: number[], offset: number, cw = 0.26, ch = 0.18) {
  const n = flat.length / 2;
  if (n < 2) return;
  const nor: [number, number][] = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = flat[i * 2 + 2] - flat[i * 2], dz = flat[i * 2 + 3] - flat[i * 2 + 1], L = Math.hypot(dx, dz) || 1;
    nor.push([-dz / L, dx / L]);
  }
  const z2: [number, number] = [0, 0];
  for (const side of [-1, 1]) {
    const inBot: V3[] = [], outBot: V3[] = [], inTop: V3[] = [], outTop: V3[] = [];
    for (let i = 0; i < n; i++) {
      let mx: number, mz: number, sc = 1;
      if (i === 0) [mx, mz] = nor[0];
      else if (i === n - 1) [mx, mz] = nor[n - 2];
      else {
        mx = nor[i - 1][0] + nor[i][0]; mz = nor[i - 1][1] + nor[i][1];
        const l = Math.hypot(mx, mz) || 1; mx /= l; mz /= l;
        sc = Math.min(1.6, 1 / Math.max(0.55, mx * nor[i][0] + mz * nor[i][1]));
      }
      const x = flat[i * 2], z = flat[i * 2 + 1];
      const o0 = offset * sc * side, o1 = (offset + cw) * sc * side;
      inBot.push([x + mx * o0, 0, z + mz * o0]);
      outBot.push([x + mx * o1, 0, z + mz * o1]);
      inTop.push([x + mx * o0, ch, z + mz * o0]);
      outTop.push([x + mx * o1, ch, z + mz * o1]);
    }
    for (let i = 0; i < n - 1; i++) {
      // Top cap + inner vertical face (gives crisp 2GIS curb highlight & edge shadow)
      buf.tri(inTop[i], outTop[i], outTop[i + 1], [0, 1, 0], z2, z2, z2);
      buf.tri(inTop[i], outTop[i + 1], inTop[i + 1], [0, 1, 0], z2, z2, z2);
      buf.tri(inBot[i], inTop[i], inTop[i + 1], [-nor[i][0] * side, 0, -nor[i][1] * side], z2, z2, z2);
      buf.tri(inBot[i], inTop[i + 1], inBot[i + 1], [-nor[i][0] * side, 0, -nor[i][1] * side], z2, z2, z2);
    }
  }
}

export function buildRoads(data: AvanData) {
  const asphalt = new Buf(), courtAsphalt = new Buf(), walk = new Buf(), marks = new Buf(), foot = new Buf(), curbs = new Buf();
  asphalt.follow = 0.14;
  courtAsphalt.follow = 0.14;
  walk.follow = 0.10;
  foot.follow = 0.12;
  marks.follow = 0.165;
  curbs.follow = 0.14;
  for (const [c, w, flat0] of data.r) {
    const flat = densify(flat0, 2);
    if (c <= 4) {
      ribbon(walk, flat, w + 4.4, 0, 2.2);
      ribbon(asphalt, flat, w, (6 - c) * 0.004, 5);
      // Raised 2GIS concrete curbs separating lawn/sidewalk from carriageway
      curbRibbon(curbs, flat, w / 2 + 2.1, 0.24, 0.16);
      if (c <= 3) curbRibbon(curbs, flat, w / 2, 0.22, 0.14);
    } else if (c === 5) {
      // Courtyard access lanes: clean lighter 3D asphalt
      ribbon(courtAsphalt, flat, w, 0, 4.2);
    } else {
      ribbon(foot, flat, 2.4, 0, 2.2);
    }
    if (c <= 2) ribbon(marks, flat, 0.22, 0, 4);
  }
  return {
    asphalt: asphalt.geometry(),
    courtAsphalt: courtAsphalt.geometry(),
    walk: walk.geometry(),
    marks: marks.geometry(),
    foot: foot.geometry(),
    curbs: curbs.geometry(),
  };
}

/** big ground quad with world-planar UVs */
export function buildGround(size: number, tile: number) {
  const g = new THREE.BufferGeometry();
  const h = size / 2;
  g.setAttribute('position', new THREE.Float32BufferAttribute([-h, 0, -h, h, 0, h, h, 0, -h, -h, 0, -h, -h, 0, h, h, 0, h], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([-h / tile, -h / tile, h / tile, h / tile, h / tile, -h / tile, -h / tile, -h / tile, -h / tile, h / tile, h / tile, h / tile], 2));
  return g;
}

// ───────────────────────── facade textures (window + optional open balcony) ─────────────────────────
export function makeFacadeTexture(balcony: boolean): { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture } {
  const N = 256, C = 128;
  const cv = document.createElement('canvas'), ev = document.createElement('canvas');
  cv.width = cv.height = ev.width = ev.height = N;
  const g = cv.getContext('2d')!, e = ev.getContext('2d')!;
  // tuff / panel wall: pale base (vertex colours tint it) + masonry courses + grain
  g.fillStyle = '#f4f0e7'; g.fillRect(0, 0, N, N);
  for (let y = 0; y < N; y += 16) { g.fillStyle = 'rgba(110,90,70,0.10)'; g.fillRect(0, y, N, 1.5); }
  for (let y = 0; y < N; y += 16) for (let x = (y / 16) % 2 ? 0 : 32; x < N; x += 64) { g.fillStyle = 'rgba(110,90,70,0.07)'; g.fillRect(x, y, 1.2, 16); }
  for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '120,95,70' : '255,250,240'},${Math.random() * 0.07})`; g.fillRect(Math.random() * N, Math.random() * N, 2, 2); }
  e.fillStyle = '#000'; e.fillRect(0, 0, N, N);
  const states = [1, 0, 2, 0]; // 1 = warm lit, 0 = dark reflective, 2 = curtained
  states.forEach((st, k) => {
    const ox = (k % 2) * C, oy = Math.floor(k / 2) * C;
    g.fillStyle = '#d6cfc2'; g.fillRect(ox, oy + C - 7, C, 7); // storey slab / cornice
    g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(ox, oy + C - 8, C, 1.5);
    const wx = ox + (balcony ? 14 : 30), wy = oy + 22, ww = balcony ? 52 : 68, wh = 66;
    g.fillStyle = '#eee9de'; g.fillRect(wx - 4, wy - 4, ww + 8, wh + 8); // frame
    const gr = g.createLinearGradient(wx, wy, wx + ww, wy + wh);
    // daylight albedo never shows painted yellow: lit rooms only glow through the emissive map at twilight
    if (st === 1) { gr.addColorStop(0, '#8ea7bb'); gr.addColorStop(0.5, '#43586c'); gr.addColorStop(1, '#2a3646'); }
    else if (st === 2) { gr.addColorStop(0, '#9ea3a6'); gr.addColorStop(1, '#5d6266'); }
    else { gr.addColorStop(0, '#9dbbd2'); gr.addColorStop(0.45, '#4b657e'); gr.addColorStop(1, '#25354a'); }
    g.fillStyle = gr; g.fillRect(wx, wy, ww, wh);
    if (st === 0) { g.fillStyle = 'rgba(255,255,255,0.22)'; g.beginPath(); g.moveTo(wx, wy + wh); g.lineTo(wx + ww * 0.5, wy); g.lineTo(wx + ww * 0.75, wy); g.lineTo(wx + ww * 0.25, wy + wh); g.fill(); }
    if (st === 2) { g.fillStyle = 'rgba(225,225,220,0.35)'; g.fillRect(wx, wy, ww, wh * 0.45); }
    g.fillStyle = '#eee9de'; g.fillRect(wx + ww / 2 - 1.5, wy, 3, wh); g.fillRect(wx, wy + wh * 0.35, ww, 2.5); // mullions
    g.fillStyle = '#c7bfb0'; g.fillRect(wx - 6, wy + wh + 4, ww + 12, 5); // sill
    if (st === 1 || st === 2) { e.fillStyle = st === 1 ? '#ffb45a' : '#b9833d'; e.fillRect(wx, wy, ww, wh); }
    if (balcony) { // open balcony with deep shadow, slab and railing
      const bx = ox + 78, bw = 44;
      g.fillStyle = '#2d3640'; g.fillRect(bx, oy + 20, bw, 66);
      g.fillStyle = '#3b4650'; g.fillRect(bx + 6, oy + 28, bw - 12, 52);
      g.fillStyle = '#ece6da'; g.fillRect(bx - 3, oy + 86, bw + 6, 7); // slab
      g.fillStyle = 'rgba(40,40,40,0.35)'; g.fillRect(bx - 3, oy + 93, bw + 6, 3);
      g.fillStyle = '#8a9298';
      for (let x = bx; x <= bx + bw - 2; x += 5) g.fillRect(x, oy + 58, 1.8, 28);
      g.fillRect(bx - 2, oy + 56, bw + 4, 3);
      g.fillRect(bx - 2, oy + 72, bw + 4, 1.5);
      if (st === 1) { e.fillStyle = '#5a3a14'; e.fillRect(bx + 6, oy + 28, bw - 12, 30); }
    }
  });
  const mk = (c: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };
  return { map: mk(cv, true), emissive: mk(ev, true) };
}


const canvasTex = (cv: HTMLCanvasElement, repeat = true) => {
  const t = new THREE.CanvasTexture(cv);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
};
/** panel-block gable wall: red-brown tuff square mosaic on light concrete (photo ref: Avan-Arinj 9-storey blocks) */
export function makeMosaicTexture(): THREE.CanvasTexture {
  const N = 256, cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#efe8dc'; g.fillRect(0, 0, N, N);
  const cols = ['#b07a64', '#a86e58', '#c08a70', '#9c6450', '#b98670', '#d0a088'];
  for (let y = 2; y < N; y += 16) for (let x = 2; x < N; x += 16) {
    g.fillStyle = cols[Math.floor(Math.random() * cols.length)]; g.fillRect(x, y, 13, 13);
    g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(x, y, 13, 3);
  }
  for (const oy of [0, 128]) { g.fillStyle = '#d9d2c4'; g.fillRect(0, oy + 121, N, 7); }
  // one small stair-well window per storey
  for (const oy of [0, 128]) { g.fillStyle = '#e9e3d6'; g.fillRect(110, oy + 34, 36, 46); g.fillStyle = '#41566b'; g.fillRect(114, oy + 38, 28, 38); }
  return canvasTex(cv);
}
/** new-build facade: white travertine panels, window grid and dark vertical glazed balcony strips (photo ref: Avan View) */
export function makeModernTexture(): THREE.CanvasTexture {
  const N = 256, cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#f7f5ef'; g.fillRect(0, 0, N, N);
  for (let y = 0; y < N; y += 32) { g.fillStyle = 'rgba(120,110,95,0.10)'; g.fillRect(0, y, N, 1.2); }
  for (let x = 0; x < N; x += 64) { g.fillStyle = 'rgba(120,110,95,0.08)'; g.fillRect(x, 0, 1.2, N); }
  for (let i = 0; i < 1500; i++) { g.fillStyle = `rgba(160,140,110,${Math.random() * 0.06})`; g.fillRect(Math.random() * N, Math.random() * N, 3, 1); }
  // continuous dark glass balcony strip on the right bay
  const sg = g.createLinearGradient(150, 0, 230, 0);
  sg.addColorStop(0, '#2a3440'); sg.addColorStop(0.5, '#4f6476'); sg.addColorStop(1, '#232c36');
  g.fillStyle = sg; g.fillRect(152, 0, 76, N);
  for (const oy of [0, 128]) {
    g.fillStyle = '#c9ccd0'; g.fillRect(152, oy + 84, 76, 3); // glass rail top
    g.fillStyle = 'rgba(200,220,235,0.25)'; g.fillRect(152, oy + 87, 76, 36);
    g.fillStyle = '#e4e0d8'; g.fillRect(148, oy + 122, 84, 6); // slab edge
    const gr = g.createLinearGradient(30, oy + 24, 100, oy + 96);
    gr.addColorStop(0, '#a9c3d6'); gr.addColorStop(0.5, '#4c6278'); gr.addColorStop(1, '#2a394a');
    g.fillStyle = '#d9d6cf'; g.fillRect(28, oy + 22, 76, 78);
    g.fillStyle = gr; g.fillRect(32, oy + 26, 68, 70);
    g.fillStyle = '#d9d6cf'; g.fillRect(64, oy + 26, 3, 70);
  }
  return canvasTex(cv);
}
/** Gold's Gym (photo ref): light panel bands with long dark window ribbons on both floors */
export function makeRoofTexture(): THREE.CanvasTexture {
  const N = 256, cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#cfcdc8'; g.fillRect(0, 0, N, N);
  for (let x = 0; x < N; x += 32) {
    g.fillStyle = 'rgba(70,72,76,0.16)'; g.fillRect(x, 0, 2, N);
  }
  for (let i = 0; i < 4200; i++) {
    const v = 135 + Math.floor(Math.random() * 65);
    g.fillStyle = `rgba(${v},${v},${v},0.22)`;
    g.fillRect(Math.random() * N, Math.random() * N, 2, 2);
  }
  return canvasTex(cv);
}
export function makeRibbonTexture(): THREE.CanvasTexture {
  const N = 256, cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#efeeea'; g.fillRect(0, 0, N, N);
  for (let x = 0; x < N; x += 64) { g.fillStyle = 'rgba(90,90,90,0.12)'; g.fillRect(x, 0, 1.5, N); }
  for (const oy of [0, 128]) {
    const gr = g.createLinearGradient(0, oy + 30, 0, oy + 100);
    gr.addColorStop(0, '#6f8597'); gr.addColorStop(0.5, '#33414f'); gr.addColorStop(1, '#222b35');
    g.fillStyle = gr; g.fillRect(0, oy + 34, N, 64);
    g.fillStyle = '#d8d8d4';
    for (let x = 0; x < N; x += 32) g.fillRect(x, oy + 34, 3, 64);
    g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(0, oy + 36, N, 6);
  }
  return canvasTex(cv);
}
export function makeBasketballTexture(): THREE.CanvasTexture {
  const W = 448, H = 240, cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#c9772e'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#e8a23a'; g.fillRect(14, 14, W - 28, H - 28);
  g.strokeStyle = '#ffffff'; g.lineWidth = 3;
  g.strokeRect(14, 14, W - 28, H - 28);
  g.beginPath(); g.moveTo(W / 2, 14); g.lineTo(W / 2, H - 14); g.stroke();
  g.beginPath(); g.arc(W / 2, H / 2, 28, 0, Math.PI * 2); g.stroke();
  for (const sx of [0, 1]) {
    const x0 = sx ? W - 14 : 14, d = sx ? -1 : 1;
    g.fillStyle = '#c7642c'; g.fillRect(sx ? x0 - 90 : x0, H / 2 - 38, 90, 76);
    g.strokeRect(sx ? x0 - 90 : x0, H / 2 - 38, 90, 76);
    g.beginPath(); g.arc(x0 + d * 24, H / 2, 100, -Math.PI / 2, Math.PI / 2, sx === 1); g.stroke();
  }
  return canvasTex(cv, false);
}
export function makeTennisTexture(): THREE.CanvasTexture {
  const W = 448, H = 240, cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#a4553e'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#3f8f5a'; g.fillRect(40, 30, W - 80, H - 60);
  g.strokeStyle = '#ffffff'; g.lineWidth = 3;
  g.strokeRect(40, 30, W - 80, H - 60);
  g.strokeRect(40, 52, W - 80, H - 104);
  g.beginPath(); g.moveTo(W / 2 - 90, 52); g.lineTo(W / 2 - 90, H - 52); g.moveTo(W / 2 + 90, 52); g.lineTo(W / 2 + 90, H - 52);
  g.moveTo(W / 2 - 90, H / 2); g.lineTo(W / 2 + 90, H / 2); g.stroke();
  return canvasTex(cv, false);
}

/** football pitch texture: mown stripes, white markings, running track border */
export function makePitchTexture(): THREE.CanvasTexture {
  const W = 576, H = 896, cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#b5523a'; g.fillRect(0, 0, W, H); // running track
  for (let i = 0; i < 6000; i++) { g.fillStyle = `rgba(80,20,10,${Math.random() * 0.15})`; g.fillRect(Math.random() * W, Math.random() * H, 2, 2); }
  g.strokeStyle = 'rgba(255,255,255,0.75)'; g.lineWidth = 3;
  for (let i = 1; i < 4; i++) g.strokeRect(i * 16, i * 16, W - i * 32, H - i * 32);
  const m = 72, fx = m, fy = m, fw = W - 2 * m, fh = H - 2 * m;
  for (let i = 0; i < 12; i++) {
    const gr = g.createLinearGradient(fx, 0, fx + fw, 0);
    gr.addColorStop(0, i % 2 ? '#3d8b47' : '#49a056'); gr.addColorStop(0.5, i % 2 ? '#43944d' : '#52aa5e'); gr.addColorStop(1, i % 2 ? '#3d8b47' : '#49a056');
    g.fillStyle = gr; g.fillRect(fx, fy + (fh / 12) * i, fw, fh / 12 + 1);
  }
  for (let i = 0; i < 9000; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '20,60,20' : '200,240,180'},${Math.random() * 0.1})`; g.fillRect(fx + Math.random() * fw, fy + Math.random() * fh, 2, 2); }
  g.strokeStyle = '#f6f6f0'; g.lineWidth = 5;
  g.strokeRect(fx, fy, fw, fh);
  g.beginPath(); g.moveTo(fx, fy + fh / 2); g.lineTo(fx + fw, fy + fh / 2); g.stroke();
  g.beginPath(); g.arc(W / 2, H / 2, 60, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#f6f6f0';
  g.beginPath(); g.arc(W / 2, H / 2, 5, 0, Math.PI * 2); g.fill();
  for (const top of [true, false]) {
    const y0 = top ? fy : fy + fh, d = top ? 1 : -1;
    g.strokeRect(W / 2 - 110, top ? y0 : y0 - 120, 220, 120);            // penalty area
    g.strokeRect(W / 2 - 50, top ? y0 : y0 - 44, 100, 44);               // goal area
    g.beginPath(); g.arc(W / 2, y0 + d * 84, 5, 0, Math.PI * 2); g.fill(); // penalty spot
    g.beginPath(); g.arc(W / 2, y0 + d * 84, 60, top ? 0.3 * Math.PI : 1.3 * Math.PI, top ? 0.7 * Math.PI : 1.7 * Math.PI); g.stroke();
    for (const x of [fx, fx + fw]) { g.beginPath(); g.arc(x, y0, 12, 0, Math.PI * 2); g.stroke(); } // corner arcs
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

// ───────────────────────── park, playground, courtyard pitches, gazebos ─────────────────────────
/** glbProps = courtyard_props.glb is available -> fountain, swings, slide, goals and park benches come from it */
export function buildExtras(data: AvanData, glbProps = false) {
  const B = new CityBuilder();
  B.terrain = true;
  let seed = 4242;
  const r = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const trees: number[][] = [];
  const lamps: number[][] = [];

  // ── courtyard park (photo ref): round fountain plaza, paved promenades, basketball + tennis courts, dense trees
  const [px, pz, pw, pd] = data.park;
  const courts: { x: number; z: number; ry: number; kind: 'basket' | 'tennis' }[] = [];
  B.frame(px, pz, 0);
  B.box('grass', pw, 0.1, pd, 0, 0, 0);
  B.box('pavers', pw, 0.13, 3.2, 0, 0, 0);
  B.box('pavers', 3.2, 0.13, pd, 0, 0, 0);
  B.box('pavers', pw - 4, 0.12, 2.4, 0, 0, pd / 2 - 2);
  B.box('pavers', pw - 4, 0.12, 2.4, 0, 0, -pd / 2 + 2);
  B.cyl('pavers', 9.5, 9.5, 0.14, 40, 0, 0, 0);
  if (!glbProps) {
    B.cyl('concrete', 5.6, 5.8, 0.55, 40, 0, 0.14, 0, '#e8e4dc');
    B.cyl('water', 5.1, 5.1, 0.05, 40, 0, 0.66, 0);
    B.cyl('concrete', 1.3, 1.8, 1.0, 20, 0, 0.66, 0, '#dcd7cd');
    B.cyl('concrete', 2.1, 0.45, 0.45, 20, 0, 1.66, 0, '#e8e4dc');
    B.cyl('water', 0.22, 0.35, 1.4, 8, 0, 2.1, 0);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * 2 * Math.PI + Math.PI / 8;
      bench(B, Math.cos(a) * 7.9, Math.sin(a) * 7.9, -a + Math.PI / 2);
    }
  }
  const big = pw >= 60 && pd >= 44;
  const cx = pw / 2 - 16, cz = pd / 2 - 9.5;
  if (big) {
    courts.push({ x: px - cx, z: pz - cz, ry: 0, kind: 'basket' }, { x: px + cx, z: pz + cz, ry: 0, kind: 'tennis' });
    for (const s of [-1, 1]) { // basketball hoops
      const hx = -cx + s * 13.2, hz = -cz;
      B.cyl('metal', 0.08, 0.08, 3.05, 8, hx + s * 0.9, 0, hz, '#3a3d42');
      B.box('colored', 0.06, 1.05, 1.8, hx, 2.75, hz, '#f4f4f4');
      B.add('colored', new THREE.TorusGeometry(0.23, 0.02, 6, 16).rotateX(Math.PI / 2).translate(hx - s * 0.3, 3.05, hz), '#e8541e');
    }
    for (const s of [-1, 1]) B.cyl('metal', 0.05, 0.05, 1.07, 8, cx, 0, cz + s * 6.4, '#2c2f35'); // tennis net
    B.box('colored', 0.04, 0.9, 12.8, cx, 0.12, cz, '#f2f2f2');
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) if (!big || sx === -sz) flowerbed(B, sx * (pw / 2 - 7), sz * (pd / 2 - 6), 8, 2.2, r);
  for (const sx of [-1, 1]) { lamps.push([px + sx * 14, pz + 2.6, Math.PI]); lamps.push([px + sx * 14, pz - 2.6, 0]); }
  for (const sz of [-1, 1]) { lamps.push([px + 2.6, pz + sz * 12, -Math.PI / 2]); lamps.push([px - 2.6, pz + sz * 12, Math.PI / 2]); }
  const inCourt = (x: number, z: number) => courts.some((c) => Math.abs(px + x - c.x) < 16 && Math.abs(pz + z - c.z) < 9.5);
  for (let i = 0; i < 170; i++) {
    const x = (r() - 0.5) * (pw - 4), z = (r() - 0.5) * (pd - 4);
    if (Math.abs(x) < 3.6 || Math.abs(z) < 3.6 || Math.hypot(x, z) < 11.5 || Math.abs(Math.abs(z) - (pd / 2 - 2)) < 2.2 || inCourt(x, z)) continue;
    if (trees.length < 98) trees.push([px + x, pz + z, 0.95 + r() * 0.45, Math.floor(r() * 3)]); // ~100 park trees keep 60 FPS
  }

  // ── playground: rounded rubber surface, swings, wavy slide, carousel, sandbox, fence
  const [gx, gz] = data.play;
  B.frame(gx, gz, 0);
  B.add('colored', flat(rrShape(27, 19, 4), 0.1, 0.03), '#c4593e');
  if (!glbProps) { swingSet(B, -6, -5); waveSlide(B, 2, -4); }
  carousel(B, 8, 3);
  // colourful rubber patches under the equipment + extra play pieces
  for (const [x, z, r, c] of [[-6, -5, 4.2, '#3f8fd0'], [2, -4, 3.0, '#6cbf5a'], [8, 3, 2.4, '#f5c451'], [-10, 4, 2.0, '#9b6fd0'], [3, 4.5, 2.2, '#3fb8a8']] as [number, number, number, string][])
    B.add('colored', new THREE.CylinderGeometry(r, r, 0.02, 28).translate(x, 0.14, z), c);
  springRider(B, -11, 2.8, '#f2a93b'); springRider(B, -9, 5.2, '#e8541e');
  seesaw(B, 3, 4.5);
  climbPyramid(B, 10.5, -4.5);
  B.add('colored', flat(rrShape(6, 4, 1.4), 0.25, 0.05).translate(-6, 0.1, 3.5), '#e6cf9a');
  bench(B, -2, 7.8, 0); bench(B, 2, 7.8, 0);
  for (const s of [-1, 1]) for (let x = -13; x <= 13; x += 2.6) {
    B.cyl('metal', 0.03, 0.03, 1.05, 6, x, 0, s * 9.4);
    B.cyl('metal', 0.03, 0.03, 1.05, 6, s * 13.6, 0, x * 0.69);
  }
  B.add('metal', new THREE.CylinderGeometry(0.025, 0.025, 27.2, 6).rotateZ(Math.PI / 2).translate(0, 1.0, -9.4));
  B.add('metal', new THREE.CylinderGeometry(0.025, 0.025, 27.2, 6).rotateZ(Math.PI / 2).translate(0, 1.0, 9.4));
  trees.push([gx - 16, gz - 6, 1.1, 0], [gx + 16, gz + 6, 1.1, 1]);

  // ── courtyard football pitches
  data.pitch.forEach(([x, z, ry]) => {
    B.frame(x, z, ry);
    if (!glbProps) for (const sg of [-1, 1]) goal(B, 0, sg * 12.2, sg);
    pitchSurround(B);
  });
  // ── gazebos
  data.gazebo.forEach(([x, z, ry]) => { B.frame(x, z, ry); roundGazebo(B, 0, 0); });
  return { meshes: B.build(), trees, lamps, courts };
}
