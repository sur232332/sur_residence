import * as THREE from 'three';
import { elev } from './terrain';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CORE, ROADS, RoadLine, TOWERS, TowerSpec, WORLD_HALF } from '@/config/masterplanData';

export type Bucket =
  | 'concrete' | 'concreteDark' | 'wood' | 'glass' | 'railGlass' | 'metal' | 'roof'
  | 'asphalt' | 'paint' | 'pavers' | 'grass' | 'poolTile' | 'water' | 'colored' | 'emissive';

/** buckets whose material uses per-vertex colour (tints) */
export const VC = new Set<Bucket>(['concrete', 'colored']);
const TILE: Record<Bucket, number> = {
  concrete: 3, concreteDark: 3, wood: 1.6, glass: 4, railGlass: 4, metal: 4, roof: 4,
  asphalt: 5, paint: 4, pavers: 2.2, grass: 4, poolTile: 1.4, water: 6, colored: 4, emissive: 4,
};

export type TreeKind = 'broad' | 'cypress' | 'round';
export interface TreeSpot { x: number; z: number; kind: TreeKind; s: number }
export interface LampSpot { x: number; z: number; rot: number }
interface Rect { x0: number; x1: number; z0: number; z1: number }

const UP = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);
const C = new THREE.Color();

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** metric box-projected UVs so photographic textures tile at real-world size */
function worldUV(g: THREE.BufferGeometry, tile: number) {
  const p = g.attributes.position as THREE.BufferAttribute;
  const n = g.attributes.normal as THREE.BufferAttribute;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u: number, v: number;
    if (ay >= ax && ay >= az) { u = p.getX(i); v = p.getZ(i); }
    else if (ax >= az) { u = p.getZ(i); v = p.getY(i); }
    else { u = p.getX(i); v = p.getY(i); }
    uv[i * 2] = u / tile;
    uv[i * 2 + 1] = v / tile;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

function gableGeometry(w: number, d: number, h: number) {
  const A = [-w / 2, 0, d / 2], B = [w / 2, 0, d / 2], Cc = [w / 2, h, 0], D = [-w / 2, h, 0];
  const E = [-w / 2, 0, -d / 2], F = [w / 2, 0, -d / 2];
  const tris = [A, B, Cc, A, Cc, D, F, E, D, F, D, Cc, B, F, Cc, E, A, D];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(tris.flat()), 3));
  g.computeVertexNormals();
  return g;
}

export class CityBuilder {
  parts = new Map<Bucket, THREE.BufferGeometry[]>();
  occupied: Rect[] = [];
  trees: TreeSpot[] = [];
  lamps: LampSpot[] = [];
  private F = new THREE.Matrix4();
  private frot = 0;

  /** Avan map: every frame (park, pitch, gazebo...) stands on the real terrain at its origin */
  terrain = false;
  frame(x = 0, z = 0, rot = 0) {
    this.frot = rot;
    this.F.compose(new THREE.Vector3(x, this.terrain ? elev(x, z) : 0, z), new THREE.Quaternion().setFromAxisAngle(UP, rot), ONE);
  }

  private toWorld(lx: number, lz: number) {
    const v = new THREE.Vector3(lx, 0, lz).applyMatrix4(this.F);
    return [v.x, v.z] as const;
  }

  add(b: Bucket, g: THREE.BufferGeometry, color?: string) {
    const ng = g.index ? g.toNonIndexed() : g;
    if (ng !== g) g.dispose();
    ng.applyMatrix4(this.F);
    for (const k of Object.keys(ng.attributes)) if (k !== 'position' && k !== 'normal') ng.deleteAttribute(k);
    if (!ng.attributes.normal) ng.computeVertexNormals();
    worldUV(ng, TILE[b]);
    if (VC.has(b)) {
      C.set(color ?? '#ffffff');
      const n = ng.attributes.position.count;
      const arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { arr[i * 3] = C.r; arr[i * 3 + 1] = C.g; arr[i * 3 + 2] = C.b; }
      ng.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    }
    ng.clearGroups();
    let list = this.parts.get(b);
    if (!list) { list = []; this.parts.set(b, list); }
    list.push(ng);
  }

  /** box whose base sits at ly (local frame) */
  box(b: Bucket, w: number, h: number, d: number, lx: number, ly: number, lz: number, color?: string, rx = 0, ry = 0, rz = 0) {
    const g = new THREE.BoxGeometry(w, h, d);
    if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
    g.translate(lx, ly + h / 2, lz);
    this.add(b, g, color);
  }

  cyl(b: Bucket, rTop: number, rBot: number, h: number, seg: number, lx: number, ly: number, lz: number, color?: string) {
    const g = new THREE.CylinderGeometry(rTop, rBot, h, seg);
    g.translate(lx, ly + h / 2, lz);
    this.add(b, g, color);
  }

  gable(b: Bucket, w: number, d: number, h: number, lx: number, ly: number, lz: number, color?: string, ry = 0) {
    const g = gableGeometry(w, d, h);
    if (ry) g.rotateY(ry);
    g.translate(lx, ly, lz);
    this.add(b, g, color);
  }

  occupy(lx0: number, lx1: number, lz0: number, lz1: number) {
    const pts = [this.toWorld(lx0, lz0), this.toWorld(lx1, lz0), this.toWorld(lx0, lz1), this.toWorld(lx1, lz1)];
    const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
    this.occupied.push({ x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) });
  }

  blocked(x: number, z: number, m = 0) {
    for (const r of this.occupied) if (x > r.x0 - m && x < r.x1 + m && z > r.z0 - m && z < r.z1 + m) return true;
    return false;
  }

  tree(kind: TreeKind, lx: number, lz: number, s = 1) {
    const [x, z] = this.toWorld(lx, lz);
    this.trees.push({ x, z, kind, s });
  }

  lamp(lx: number, lz: number, rot: number) {
    const [x, z] = this.toWorld(lx, lz);
    this.lamps.push({ x, z, rot: rot + this.frot });
  }

  build() {
    const out: { bucket: Bucket; geometry: THREE.BufferGeometry }[] = [];
    this.parts.forEach((list, bucket) => {
      const geometry = mergeGeometries(list, false);
      list.forEach((g) => g.dispose());
      if (geometry) { geometry.computeBoundingSphere(); out.push({ bucket, geometry }); }
    });
    return out;
  }
}

// ───────────────────────── helpers ─────────────────────────
const FLOWERS = ['#e0507a', '#f08bb0', '#9b5fc0', '#f6d04d', '#ffffff', '#ef6f4a'];
export function flowerbed(B: CityBuilder, lx: number, lz: number, w: number, d: number, r: () => number) {
  B.box('concrete', w + 0.3, 0.45, d + 0.3, lx, 0, lz, '#cfc9bf');
  B.box('colored', w, 0.05, d, lx, 0.45, lz, '#4a3626');
  for (let x = -w / 2 + 0.45; x < w / 2 - 0.2; x += 0.85) {
    for (let z = -d / 2 + 0.45; z < d / 2 - 0.2; z += 0.85) {
      B.box('colored', 0.55, 0.3 + r() * 0.25, 0.55, lx + x, 0.45, lz + z, FLOWERS[Math.floor(r() * FLOWERS.length)]);
    }
  }
}

export function bench(B: CityBuilder, lx: number, lz: number, ry: number) {
  const c = Math.cos(ry), s = Math.sin(ry);
  B.box('wood', 2.2, 0.1, 0.6, lx, 0.45, lz, undefined, 0, ry);
  B.box('concrete', 0.3, 0.45, 0.6, lx - 0.9 * c, 0, lz + 0.9 * s, '#bdb7ad', 0, ry);
  B.box('concrete', 0.3, 0.45, 0.6, lx + 0.9 * c, 0, lz - 0.9 * s, '#bdb7ad', 0, ry);
}

/** ribbon-window block: glass core + concrete spandrels every floor */
function ribbonBlock(B: CityBuilder, w: number, d: number, floors: number, fh: number, lx: number, lz: number, wall: string, y0 = 0) {
  const H = floors * fh;
  B.box('glass', w - 0.6, H, d - 0.6, lx, y0, lz);
  for (let i = 0; i < floors; i++) B.box('concrete', w, 1.25, d, lx, y0 + i * fh, lz, wall);
  B.box('concrete', w + 0.2, 1.0, d + 0.2, lx, y0 + H - 0.2, lz, wall);
  const n = Math.max(2, Math.round(w / 6));
  for (let k = 0; k <= n; k++) {
    for (const s of [-1, 1]) B.box('metal', 0.14, H, 0.14, lx - w / 2 + (k * w) / n, y0, lz + s * (d / 2 - 0.25));
  }
  B.box('roof', w - 0.4, 0.06, d - 0.4, lx, y0 + H + 0.75, lz);
  return y0 + H + 0.8;
}

function car(B: CityBuilder, lx: number, lz: number, color: string) {
  B.box('colored', 1.8, 0.75, 4.3, lx, 0.25, lz, color);
  B.box('glass', 1.6, 0.6, 2.2, lx, 1.0, lz - 0.2);
  B.box('colored', 1.62, 0.08, 2.0, lx, 1.6, lz - 0.2, color);
}

// ───────────────────────── roads ─────────────────────────
function rbox(B: CityBuilder, r: RoadLine, b: Bucket, a0: number, a1: number, off: number, width: number, h: number, y: number, color?: string) {
  const len = a1 - a0, mid = (a0 + a1) / 2;
  if (r.dir === 'x') B.box(b, len, h, width, mid, y, r.at + off, color);
  else B.box(b, width, h, len, r.at + off, y, mid, color);
}

function roads(B: CityBuilder) {
  B.frame();
  const inCore = (v: number) => Math.abs(v) <= CORE;
  for (const r of ROADS) {
    rbox(B, r, 'asphalt', r.from, r.to, 0, r.w, 0.06, 0);
    if (r.dir === 'x') B.occupied.push({ x0: r.from, x1: r.to, z0: r.at - r.w / 2 - 3.2, z1: r.at + r.w / 2 + 3.2 });
    else B.occupied.push({ x0: r.at - r.w / 2 - 3.2, x1: r.at + r.w / 2 + 3.2, z0: r.from, z1: r.to });

    const cross = ROADS
      .filter((o) => o.dir !== r.dir && r.at >= o.from && r.at <= o.to && o.at > r.from && o.at < r.to)
      .map((o) => ({ at: o.at, w: o.w }))
      .sort((a, b) => a.at - b.at);
    const stops = [{ at: r.from, w: 0 }, ...cross, { at: r.to, w: 0 }];
    const detailed = inCore(r.at);

    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i], b = stops[i + 1];
      const s0 = a.at + a.w / 2, s1 = b.at - b.w / 2;
      if (s1 - s0 < 2) continue;
      const core = detailed && inCore((s0 + s1) / 2);
      const sw = core ? 3 : 2;
      for (const s of [-1, 1]) {
        rbox(B, r, 'pavers', s0, s1, s * (r.w / 2 + sw / 2), sw, 0.18, 0);
        rbox(B, r, 'concrete', s0, s1, s * (r.w / 2 + 0.1), 0.2, 0.2, 0, '#d4cfc6');
      }
      if (!core) continue;
      const y = 0.06;
      for (const s of [-1, 1]) rbox(B, r, 'paint', s0 + 1, s1 - 1, s * (r.w / 2 - 0.45), 0.14, 0.012, y);
      if (r.main) {
        for (const s of [-1, 1]) rbox(B, r, 'paint', s0 + 6, s1 - 6, s * 0.18, 0.14, 0.012, y);
        for (const s of [-1, 1]) for (let t = s0 + 7; t < s1 - 9; t += 9) rbox(B, r, 'paint', t, t + 3.5, (s * r.w) / 4, 0.14, 0.012, y);
      } else {
        for (let t = s0 + 6; t < s1 - 8; t += 7) rbox(B, r, 'paint', t, t + 3, 0, 0.14, 0.012, y);
      }
      const zebra = (c: number) => {
        for (let o = -r.w / 2 + 0.9; o <= r.w / 2 - 0.6; o += 1.15) rbox(B, r, 'paint', c - 1.8, c + 1.8, o, 0.6, 0.012, y);
      };
      if (a.w > 0) { zebra(s0 + 2.6); rbox(B, r, 'paint', s0 + 5.2, s0 + 5.6, r.w / 4, r.w / 2 - 0.6, 0.012, y); }
      if (b.w > 0) { zebra(s1 - 2.6); rbox(B, r, 'paint', s1 - 5.6, s1 - 5.2, -r.w / 4, r.w / 2 - 0.6, 0.012, y); }
      let side = 1;
      for (let t = s0 + 9; t < s1 - 6; t += 22) {
        const off = side * (r.w / 2 + 2.5);
        if (r.dir === 'x') B.lamp(t, r.at + off, side > 0 ? Math.PI : 0);
        else B.lamp(r.at + off, t, side > 0 ? -Math.PI / 2 : Math.PI / 2);
        side = -side;
      }
      for (let t = s0 + 5; t < s1 - 4; t += 11) {
        for (const s of [-1, 1]) {
          const off = s * (r.w / 2 + 4.8);
          if (r.dir === 'x') B.tree('broad', t, r.at + off, 0.85);
          else B.tree('broad', r.at + off, t, 0.85);
        }
      }
    }
  }
  for (const r of ROADS.filter((q) => q.dir === 'x' && inCore(q.at))) {
    for (const o of ROADS.filter((q) => q.dir === 'z' && inCore(q.at))) {
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        B.box('pavers', 3, 0.18, 3, o.at + sx * (o.w / 2 + 1.5), 0, r.at + sz * (r.w / 2 + 1.5));
      }
    }
  }
}

// ───────────────────────── residential tower ─────────────────────────
const TINTS = ['#f1ebe0', '#e6e6e2', '#e6d6bf'];
function tower(B: CityBuilder, t: TowerSpec, r: () => number) {
  B.frame(t.x, t.z, t.rot);
  const { w: W, d: D, floors: N } = t;
  const FH = 3.2, LH = 4.6, UH = N * FH, BAL = 1.8, tint = TINTS[t.tint];
  const bays = Math.max(5, Math.round(W / 3.7));
  const bw = W / bays;

  B.box('concreteDark', W + 4, 0.35, D + 2 * BAL + 4, 0, 0, 0);
  // glass lobby + colonnade + canopy
  B.box('glass', W - 2.2, LH, D - 2.2, 0, 0.35, 0);
  for (let k = 0; k <= bays; k++) for (const s of [-1, 1]) B.box('concrete', 0.55, LH - 0.35, 0.55, -W / 2 + k * bw, 0.35, s * (D / 2 - 0.3), tint);
  B.box('concrete', 10, 0.35, 3.6, 0, LH - 0.9, D / 2 + 1.8, tint);
  B.box('wood', 9.6, 0.06, 3.3, 0, LH - 0.96, D / 2 + 1.8);
  for (const s of [-1, 1]) B.box('metal', 0.18, LH - 1.25, 0.18, s * 4.6, 0.35, D / 2 + 3.4);
  // glazed body with projecting balcony slabs
  B.box('glass', W - 0.8, UH, D - 0.8, 0, LH, 0);
  for (let i = 0; i <= N; i++) {
    const y = LH + i * FH;
    B.box('concrete', W + 0.4, 0.32, D + 2 * BAL, 0, y - 0.32, 0, tint);
    if (i === N) break;
    for (const s of [-1, 1]) {
      B.box('railGlass', W - 0.2, 1.05, 0.05, 0, y, s * (D / 2 + BAL - 0.08));
      B.box('metal', W, 0.07, 0.11, 0, y + 1.05, s * (D / 2 + BAL - 0.08));
    }
    for (let k = 0; k < bays; k++) {
      const x = -W / 2 + (k + 0.5) * bw;
      if ((k + i + t.variant) % 3 === 0) B.box('wood', bw - 0.6, FH - 0.55, 0.12, x, y + 0.12, D / 2 - 0.34);
      if ((k + 2 * i + t.variant) % 4 === 0) B.box('wood', bw - 0.6, FH - 0.55, 0.12, x, y + 0.12, -(D / 2 - 0.34));
    }
  }
  // balcony dividers (fins)
  for (let k = 0; k <= bays; k++) for (const s of [-1, 1]) B.box('concrete', 0.26, UH, BAL, -W / 2 + k * bw, LH, s * (D / 2 + BAL / 2), tint);
  // solid side walls with a vertical glazing slit
  const pw = (D - 0.8 - 1.4) / 2;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.box('concrete', 0.5, UH, pw, sx * (W / 2 - 0.15), LH, sz * (0.7 + pw / 2), tint);
  // roof: parapet, membrane, plant room, pergola
  const yT = LH + UH;
  for (const s of [-1, 1]) {
    B.box('concrete', W + 0.4, 1.1, 0.3, 0, yT, s * (D / 2 + BAL - 0.15), tint);
    B.box('concrete', 0.3, 1.1, D + 2 * BAL, s * (W / 2 + 0.05), yT, 0, tint);
  }
  B.box('roof', W, 0.06, D + 2 * BAL - 0.6, 0, yT, 0);
  B.box('concreteDark', 6, 2.8, 5, -W / 4, yT, -1);
  B.box('metal', 2.2, 1.2, 2.2, -W / 4 + 4.5, yT, -2.5);
  if (t.variant % 2 === 0) {
    for (let k = 0; k < 6; k++) B.box('wood', 0.18, 0.25, 6, W / 4 - 3.5 + k * 1.4, yT + 2.6, 1);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.box('metal', 0.14, 2.6, 0.14, W / 4 + sx * 3.6, yT, 1 + sz * 2.8);
    B.box('colored', 3, 0.5, 1, W / 4, yT, 3.6, '#4f7f45');
  }
  flowerbed(B, -7.5, D / 2 + BAL + 2.2, 4, 1.2, r);
  flowerbed(B, 7.5, D / 2 + BAL + 2.2, 4, 1.2, r);
  B.occupy(-W / 2 - 2, W / 2 + 2, -D / 2 - BAL - 2, D / 2 + BAL + 4);
  B.tree('cypress', -W / 2 - 3, D / 2 + BAL + 2, 1);
  B.tree('cypress', W / 2 + 3, D / 2 + BAL + 2, 1);
}

// ───────────────────────── central outdoor pool ─────────────────────────
function poolArea(B: CityBuilder, r: () => number) {
  B.frame(0, 0, 0);
  const DW = 52, DD = 30, PW = 32, PD = 12, Hd = 0.45;
  B.box('pavers', DW, Hd, (DD - PD) / 2, 0, 0, -(PD / 2 + (DD - PD) / 4));
  B.box('pavers', DW, Hd, (DD - PD) / 2, 0, 0, PD / 2 + (DD - PD) / 4);
  for (const s of [-1, 1]) B.box('pavers', (DW - PW) / 2, Hd, PD, s * (PW / 2 + (DW - PW) / 4), 0, 0);
  B.box('poolTile', PW, 0.08, PD, 0, 0, 0);
  for (const s of [-1, 1]) {
    B.box('poolTile', PW, Hd - 0.05, 0.08, 0, 0.05, s * (PD / 2 - 0.04));
    B.box('poolTile', 0.08, Hd - 0.05, PD, s * (PW / 2 - 0.04), 0.05, 0);
    B.box('concrete', PW + 1.2, 0.1, 0.6, 0, Hd, s * (PD / 2 + 0.3), '#f4f2ec');
    B.box('concrete', 0.6, 0.1, PD, s * (PW / 2 + 0.3), Hd, 0, '#f4f2ec');
  }
  B.box('water', PW - 0.2, 0.02, PD - 0.2, 0, Hd - 0.14, 0);
  for (const s of [-1, 1]) {
    B.box('wood', 42, 0.06, 5.5, 0, Hd, s * (PD / 2 + 4));
    for (let i = 0; i < 10; i++) {
      const x = -18 + i * 4;
      const z = s * (PD / 2 + 4);
      B.box('wood', 0.8, 0.28, 2.0, x, Hd + 0.06, z);
      B.box('colored', 0.74, 0.1, 1.3, x, Hd + 0.34, z + s * 0.3, '#f6f3ec');
      B.box('colored', 0.74, 0.1, 0.75, x, Hd + 0.42, z - s * 0.75, '#f6f3ec', s * 0.6);
      if (i % 2 === 0) {
        B.cyl('metal', 0.05, 0.05, 2.5, 6, x + 2, Hd + 0.06, z);
        const g = new THREE.ConeGeometry(1.7, 0.55, 10);
        g.translate(x + 2, Hd + 2.6, z);
        B.add('colored', g, i % 4 === 0 ? '#f2ebdc' : '#e7d3b0');
      }
    }
    B.box('colored', DW + 1, 1.1, 1, 0, 0, s * (DD / 2 + 0.5), '#3e6b3a');
  }
  for (const s of [-1, 1]) B.box('colored', 1, 1.1, DD - 8, s * (DW / 2 + 0.5), 0, 0, '#3e6b3a');
  flowerbed(B, -DW / 2 - 3, -DD / 2 - 3, 3, 3, r);
  flowerbed(B, DW / 2 + 3, -DD / 2 - 3, 3, 3, r);
  B.occupy(-DW / 2 - 5, DW / 2 + 5, -DD / 2 - 5, DD / 2 + 5);
  B.frame();
  B.box('pavers', 6, 0.1, 10, 0, 0, 20);
  for (const s of [-1, 1]) B.box('pavers', 46, 0.1, 4, s * 50, 0, 0);
  B.occupied.push({ x0: -3, x1: 3, z0: 15, z1: 25 }, { x0: -74, x1: 74, z0: -2, z1: 2 });
}

// ───────────────────────── square / plaza ─────────────────────────
function square(B: CityBuilder, r: () => number) {
  B.frame(0, 38, 0);
  B.box('pavers', 42, 0.12, 28, 0, 0, 0);
  B.cyl('concrete', 7, 7.2, 0.6, 40, 0, 0.12, 0, '#e8e4dc');
  B.cyl('water', 6.5, 6.5, 0.05, 40, 0, 0.62, 0);
  B.cyl('concrete', 1.6, 2.2, 1.2, 20, 0, 0.6, 0, '#dcd7cd');
  B.cyl('concrete', 2.6, 0.5, 0.5, 20, 0, 1.8, 0, '#e8e4dc');
  B.cyl('water', 0.25, 0.4, 1.6, 8, 0, 2.3, 0);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    bench(B, Math.cos(a) * 10.5, Math.sin(a) * 10.5, -a + Math.PI / 2);
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    B.box('concrete', 3.4, 0.7, 3.4, sx * 17, 0.12, sz * 10, '#cfc9bf');
    B.tree('round', sx * 17, sz * 10, 1.1);
  }
  flowerbed(B, -8, -11.5, 9, 1.6, r);
  flowerbed(B, 8, -11.5, 9, 1.6, r);
  for (const sx of [-1, 1]) B.lamp(sx * 13, 0, 0);
  B.occupy(-22, 22, -14, 14);
}

// ───────────────────────── playground ─────────────────────────
function playground(B: CityBuilder) {
  B.frame(0, -90, 0);
  B.box('colored', 26, 0.1, 18, 0, 0, 0, '#c4593e');
  B.box('colored', 10, 0.12, 8, 6, 0, 3, '#3f78b8');
  for (const x of [-10, -3]) {
    B.box('metal', 0.14, 4.2, 0.14, x, 0, -4.4, undefined, 0.2);
    B.box('metal', 0.14, 4.2, 0.14, x, 0, -3.6, undefined, -0.2);
  }
  B.box('metal', 7.4, 0.16, 0.16, -6.5, 4.0, -4);
  for (const x of [-8.6, -6.5, -4.4]) {
    B.box('metal', 0.03, 2.7, 0.03, x - 0.3, 1.35, -4);
    B.box('metal', 0.03, 2.7, 0.03, x + 0.3, 1.35, -4);
    B.box('colored', 0.75, 0.08, 0.35, x, 1.3, -4, '#f5c451');
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.box('metal', 0.16, 3.6, 0.16, 4 + sx * 1.4, 0, -4 + sz * 1.4);
  B.box('colored', 3.2, 0.15, 3.2, 4, 1.8, -4, '#3f78b8');
  B.gable('colored', 3.4, 3.4, 1.4, 4, 3.6, -4, '#e86d4f');
  B.box('colored', 4.8, 0.2, 1.3, 7.4, 0.8, -4, '#f5c451', 0, 0, -0.42);
  const pyr = new THREE.ConeGeometry(2.6, 3, 4);
  pyr.translate(-6, 1.6, 4.5);
  B.add('colored', pyr, '#e86d4f');
  for (const s of [-1, 1]) B.box('wood', 6, 0.35, 0.3, 6, 0.1, 3.2 + s * 2);
  for (const s of [-1, 1]) B.box('wood', 0.3, 0.35, 4, 6 + s * 3, 0.1, 3.2);
  B.box('colored', 5.6, 0.25, 3.8, 6, 0.1, 3.2, '#e6cf9a');
  bench(B, -2, 7.8, 0);
  bench(B, 2, 7.8, 0);
  for (const s of [-1, 1]) {
    B.box('metal', 26, 0.06, 0.06, 0, 1.0, s * 9);
    B.box('metal', 0.06, 0.06, 18, s * 13, 1.0, 0);
    for (let x = -13; x <= 13; x += 2.6) B.box('metal', 0.06, 1.05, 0.06, x, 0, s * 9);
  }
  B.occupy(-14, 14, -10, 10);
  B.tree('broad', -16, -6, 1.2);
  B.tree('broad', 16, 6, 1.2);
}

// ───────────────────────── daycare ─────────────────────────
function daycare(B: CityBuilder, r: () => number) {
  B.frame(-117, -20, 0);
  const W = 30, D = 12, fh = 3.7;
  B.box('concreteDark', W + 2, 0.3, D + 2, 0, 0, -10);
  B.box('glass', W - 0.6, 2 * fh, D - 0.6, 0, 0.3, -10);
  const cols = ['#f3c654', '#ef8a6a', '#8fcfb4', '#89b6e6'];
  for (let i = 0; i < 2; i++) {
    B.box('concrete', W + 0.3, 0.45, D + 0.3, 0, 0.3 + i * fh, -10, '#f6f4ef');
    for (let k = 0; k < 7; k++) {
      const x = -W / 2 + (k + 0.5) * (W / 7);
      if ((k + i) % 2) B.box('colored', W / 7 - 0.4, fh - 0.6, 0.2, x, 0.85 + i * fh, -10 + D / 2 - 0.15, cols[(k + i) % 4]);
      if ((k + i) % 3 === 0) B.box('colored', W / 7 - 0.4, fh - 0.6, 0.2, x, 0.85 + i * fh, -10 - D / 2 + 0.15, cols[(k + 1) % 4]);
    }
  }
  B.box('concrete', W + 0.6, 0.8, D + 0.6, 0, 0.3 + 2 * fh, -10, '#f6f4ef');
  B.box('roof', W - 0.4, 0.06, D - 0.4, 0, 1.1 + 2 * fh, -10);
  B.box('wood', 8, 0.25, 3, 0, 3.4, -10 + D / 2 + 1.5);
  B.box('colored', 30, 0.08, 18, 0, 0, 9, '#7dbb6c');
  for (const s of [-1, 1]) {
    B.box('wood', 30, 0.12, 0.08, 0, 1.0, 9 + s * 9);
    B.box('wood', 0.08, 0.12, 18, s * 15, 1.0, 9);
  }
  for (let x = -15; x <= 15; x += 1.5) for (const s of [-1, 1]) B.box('wood', 0.1, 1.1, 0.1, x, 0, 9 + s * 9);
  for (let z = 0; z <= 18; z += 1.5) for (const s of [-1, 1]) B.box('wood', 0.1, 1.1, 0.1, s * 15, 0, z);
  const houses: [number, number, string][] = [[-9, 12, '#f3c654'], [-4, 14, '#89b6e6'], [8, 13, '#ef8a6a']];
  houses.forEach(([x, z, c]) => {
    B.box('colored', 2.4, 1.8, 2.4, x, 0, z, c);
    B.gable('colored', 2.8, 2.8, 1.2, x, 1.8, z, '#ffffff');
  });
  B.box('colored', 5, 0.12, 4, 6, 0.08, 4, '#e6cf9a');
  flowerbed(B, -10, -2.2, 6, 1.2, r);
  B.occupy(-17, 17, -18, 19);
  B.tree('round', -12, 5, 1);
  B.tree('round', 12, 5, 1);
}

// ───────────────────────── school ─────────────────────────
function school(B: CityBuilder, r: () => number) {
  B.frame(-117, -110, 0);
  const tuff = '#d29b7b';
  ribbonBlock(B, 40, 14, 3, 3.8, 0, -11, tuff);
  ribbonBlock(B, 14, 24, 3, 3.8, -13, 7, tuff);
  B.box('concrete', 10, 0.4, 4, -13, 3.2, 21, '#efe9df');
  B.box('colored', 30, 0.05, 24, 12, 0, 9, '#b5533c');
  B.box('colored', 24, 0.07, 18, 12, 0, 9, '#4f8f4a');
  for (const s of [-1, 1]) {
    B.box('paint', 24, 0.01, 0.12, 12, 0.07, 9 + s * 8.8);
    B.box('paint', 0.12, 0.01, 17.6, 12 + s * 11.8, 0.07, 9);
    B.box('metal', 0.1, 2.2, 0.1, 12 + s * 11.6, 0.07, 6.5);
    B.box('metal', 0.1, 2.2, 0.1, 12 + s * 11.6, 0.07, 11.5);
    B.box('metal', 0.1, 0.1, 5, 12 + s * 11.6, 2.2, 9);
  }
  B.box('paint', 0.12, 0.01, 17.6, 12, 0.07, 9);
  B.cyl('metal', 0.08, 0.1, 11, 8, 3, 0, 20);
  B.box('colored', 3, 0.6, 0.05, 4.55, 9.6, 20, '#d90012');
  B.box('colored', 3, 0.6, 0.05, 4.55, 9.0, 20, '#0033a0');
  B.box('colored', 3, 0.6, 0.05, 4.55, 8.4, 20, '#f2a800');
  flowerbed(B, 6, -2.5, 8, 1.2, r);
  B.occupy(-21, 28, -19, 22);
  for (let x = -20; x <= 20; x += 5) B.tree('cypress', x, -20.5, 1.1);
}

// ───────────────────────── hospital ─────────────────────────
function hospital(B: CityBuilder) {
  B.frame(117, -104, 0);
  const white = '#f4f4f1';
  const yTop = ribbonBlock(B, 44, 16, 3, 4.2, 0, -4, white);
  ribbonBlock(B, 16, 20, 3, 4.2, 0, 14, white);
  B.box('concrete', 16, 0.45, 7, 0, 4.2, 27, white);
  for (const s of [-1, 1]) B.box('metal', 0.25, 4.2, 0.25, s * 7.2, 0, 30);
  B.box('asphalt', 18, 0.05, 8, 0, 0, 29);
  B.box('colored', 4, 1.2, 0.2, 0, 9.4, 24.1, '#e03131');
  B.box('colored', 1.2, 4, 0.2, 0, 8, 24.1, '#e03131');
  B.cyl('colored', 6, 6, 0.08, 32, 12, yTop - 0.05, -4, '#4a4d54');
  B.box('paint', 0.6, 0.02, 4.4, 10.8, yTop + 0.03, -4);
  B.box('paint', 0.6, 0.02, 4.4, 13.2, yTop + 0.03, -4);
  B.box('paint', 2.4, 0.02, 0.6, 12, yTop + 0.03, -4);
  B.box('concreteDark', 8, 2.6, 6, -12, yTop - 0.05, -5);
  B.occupy(-24, 24, -14, 33);
  for (let x = -21; x <= 21; x += 6) B.tree('cypress', x, -14, 1.1);
}

// ───────────────────────── business center ─────────────────────────
function business(B: CityBuilder) {
  B.frame(117, -20, 0);
  B.box('glass', 39, 6.5, 27, 0, 0, 0);
  B.box('concrete', 40.6, 0.7, 28.6, 0, 6.5, 0, '#e9e6e0');
  for (let k = 0; k <= 8; k++) for (const s of [-1, 1]) B.box('metal', 0.3, 6.5, 0.3, -19.5 + k * 4.875, 0, s * 13.9);
  B.box('emissive', 12, 1.2, 0.2, -10, 4.6, 14.3);
  const tx = 5, tz = -2, y0 = 7.2, W = 22, D = 20, H = 42;
  B.box('glass', W, H, D, tx, y0, tz);
  for (let y = y0; y <= y0 + H + 0.01; y += 3.5) B.box('metal', W + 0.3, 0.22, D + 0.3, tx, y, tz);
  for (let k = 0; k <= 8; k++) for (const s of [-1, 1]) B.box('metal', 0.14, H, 0.3, tx - W / 2 + (k * W) / 8, y0, tz + s * (D / 2 + 0.05));
  for (let k = 0; k <= 7; k++) for (const s of [-1, 1]) B.box('metal', 0.3, H, 0.14, tx + s * (W / 2 + 0.05), y0, tz - D / 2 + (k * D) / 7);
  for (const s of [-1, 1]) {
    B.box('metal', W + 0.6, 2.6, 0.3, tx, y0 + H, tz + s * (D / 2 + 0.15));
    B.box('metal', 0.3, 2.6, D + 0.6, tx + s * (W / 2 + 0.15), y0 + H, tz);
  }
  B.box('roof', W, 0.06, D, tx, y0 + H, tz);
  B.box('pavers', 40, 0.12, 8, 0, 0, 18);
  B.occupy(-21, 21, -15, 22);
}

// ───────────────────────── shopping center ─────────────────────────
function shopping(B: CityBuilder, r: () => number) {
  B.frame(117, 104, Math.PI); // front faces north, towards the car park
  const W = 46, D = 32;
  B.box('glass', W - 1, 5.5, D - 1, 0, 0, 0);
  B.box('concrete', W, 7.5, D, 0, 5.5, 0, '#ebe6dc');
  for (let x = -W / 2 + 1; x <= W / 2 - 1; x += 0.8) B.box('wood', 0.16, 6.2, 0.3, x, 6.1, D / 2 + 0.1);
  B.box('concrete', W + 0.4, 0.9, D + 0.4, 0, 13, 0, '#ebe6dc');
  B.box('roof', W - 0.6, 0.06, D - 0.6, 0, 13.5, 0);
  B.box('concrete', W, 0.45, 5, 0, 5.3, D / 2 + 2.5, '#f2efe8');
  for (let x = -W / 2 + 1; x <= W / 2; x += 6) B.box('metal', 0.25, 5.3, 0.25, x, 0, D / 2 + 4.6);
  B.box('colored', 20, 1.8, 0.3, 0, 10.2, D / 2 + 0.35, '#25282e');
  B.box('emissive', 16, 1.0, 0.1, 0, 10.6, D / 2 + 0.55);
  B.box('asphalt', W, 0.05, 17, 0, 0, D / 2 + 13);
  const colors = ['#c9ccd2', '#1f2329', '#8b1e2b', '#f2f2f2', '#2f4d7a', '#6b6f75'];
  for (const z of [D / 2 + 8, D / 2 + 18]) {
    for (let x = -W / 2 + 2; x <= W / 2 - 2; x += 2.7) {
      B.box('paint', 0.12, 0.01, 5, x, 0.05, z);
      if (r() > 0.35 && x < W / 2 - 3) car(B, x + 1.35, z, colors[Math.floor(r() * colors.length)]);
    }
  }
  B.occupy(-W / 2 - 1, W / 2 + 1, -D / 2 - 2, D / 2 + 22);
}

// ───────────────────────── park (south block) ─────────────────────────
function park(B: CityBuilder, r: () => number) {
  B.frame(0, 82, 0);
  B.box('pavers', 3, 0.1, 30, 0, 0, 0);
  B.box('pavers', 60, 0.1, 3, 0, 0, 0);
  B.cyl('pavers', 6, 6, 0.12, 32, 0, 0, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) flowerbed(B, sx * 12, sz * 5, 8, 2, r);
  for (const sx of [-1, 1]) { bench(B, sx * 6, -2.5, 0); bench(B, sx * 6, 2.5, Math.PI); }
  B.occupy(-30, 30, -2, 2);
  B.occupy(-2, 2, -15, 15);
  B.occupy(-17, 17, -7, 7);
}

// ───────────────────────── neighbouring low-rise district ─────────────────────────
function neighbourhood(B: CityBuilder, r: () => number) {
  B.frame();
  const walls = ['#efe4d2', '#e8d2b8', '#d9c3a5', '#f2efe8', '#d29b7b', '#e6dccb'];
  const roofs = ['#9a4b35', '#7d5a4a', '#5e6066', '#a65d3f', '#8a3f2c'];
  for (let gx = -WORLD_HALF + 14; gx < WORLD_HALF - 8; gx += 24) {
    for (let gz = -WORLD_HALF + 14; gz < WORLD_HALF - 8; gz += 24) {
      if (Math.abs(gx) < 172 && Math.abs(gz) < 172) continue;
      const x = gx + (r() - 0.5) * 4, z = gz + (r() - 0.5) * 4;
      const w = 8 + r() * 5, d = 7 + r() * 3, fl = r() > 0.55 ? 2 : 1, h = fl * 3.1;
      if (B.blocked(x, z, Math.max(w, d) / 2 + 1)) continue;
      const rot = r() > 0.5 ? 0 : Math.PI / 2;
      B.frame(x, z, rot);
      B.box('concrete', w, h, d, 0, 0, 0, walls[Math.floor(r() * walls.length)]);
      B.gable('colored', w + 0.8, d + 0.8, 2.2 + r(), 0, h, 0, roofs[Math.floor(r() * roofs.length)]);
      for (let f = 0; f < fl; f++) for (const s of [-1, 1]) for (const k of [-1, 1]) {
        B.box('colored', 1.2, 1.3, 0.1, (k * w) / 4, 0.9 + f * 3.1, s * (d / 2 + 0.03), '#2b3440');
      }
      B.occupy(-w / 2 - 1, w / 2 + 1, -d / 2 - 1, d / 2 + 1);
      B.frame();
    }
  }
}

// ───────────────────────── public API ─────────────────────────
export function buildCity() {
  const B = new CityBuilder();
  const r = rng(2024);
  roads(B);
  const roadCount = B.occupied.length;
  TOWERS.forEach((t) => tower(B, t, r));
  poolArea(B, r);
  square(B, r);
  playground(B);
  daycare(B, r);
  school(B, r);
  hospital(B);
  business(B);
  shopping(B, r);
  park(B, r);
  neighbourhood(B, r);
  B.frame();

  // drop street trees that clash with buildings / plazas
  const occ = B.occupied.slice(roadCount);
  B.trees = B.trees.filter((t) => !occ.some((o) => t.x > o.x0 - 1 && t.x < o.x1 + 1 && t.z > o.z0 - 1 && t.z < o.z1 + 1));

  // fill lawns with a mix of species
  const kinds: TreeKind[] = ['broad', 'broad', 'round', 'cypress'];
  const fill = (half: number, outer: boolean, count: number) => {
    let n = 0;
    for (let i = 0; i < count * 12 && n < count; i++) {
      const x = (r() * 2 - 1) * half, z = (r() * 2 - 1) * half;
      if (outer ? Math.abs(x) < 170 && Math.abs(z) < 170 : Math.abs(x) > 150 || Math.abs(z) > 150) continue;
      if (B.blocked(x, z, 2.5)) continue;
      if (B.trees.some((t) => (t.x - x) ** 2 + (t.z - z) ** 2 < 25)) continue;
      B.trees.push({ x, z, kind: kinds[Math.floor(r() * kinds.length)], s: 0.75 + r() * 0.7 });
      n++;
    }
  };
  fill(150, false, 150);
  fill(WORLD_HALF - 6, true, 220);

  return { meshes: B.build(), trees: B.trees, lamps: B.lamps };
}
