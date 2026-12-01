import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CityBuilder } from './kit';

/** Soft, curved small-object geometry (ExtrudeGeometry + bevel, TubeGeometry, LatheGeometry, Cylinder) used instead of plain boxes. */

const prep = (g: THREE.BufferGeometry) => {
  const n = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') n.deleteAttribute(k);
  if (!n.attributes.uv) n.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n.attributes.position.count * 2), 2));
  return n;
};
/** merge indexed + non-indexed parts (Extrude is non-indexed, Cylinder/Tube are indexed) */
export const mergeAny = (...g: THREE.BufferGeometry[]) => mergeGeometries(g.map(prep), false)!;

export function rrShape(w: number, d: number, r: number) {
  const x = w / 2, y = d / 2, k = Math.min(r, x, y);
  const s = new THREE.Shape();
  s.moveTo(-x + k, -y);
  s.lineTo(x - k, -y); s.absarc(x - k, -y + k, k, -Math.PI / 2, 0, false);
  s.lineTo(x, y - k); s.absarc(x - k, y - k, k, 0, Math.PI / 2, false);
  s.lineTo(-x + k, y); s.absarc(-x + k, y - k, k, Math.PI / 2, Math.PI, false);
  s.lineTo(-x, -y + k); s.absarc(-x + k, -y + k, k, Math.PI, Math.PI * 1.5, false);
  return s;
}

/** shape lies on the ground (shape y = -world z), extruded up by h with rounded bevel; base at y=0 */
export function flat(shape: THREE.Shape, h: number, b = 0.02) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.001, h - 2 * b), bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 1, curveSegments: 4 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, b, 0);
  return g;
}

/** side profile (shape x -> world z, shape y -> up), extruded across x (width), bevelled */
export function side(shape: THREE.Shape, width: number, b = 0.04) {
  const depth = Math.max(0.001, width - 2 * b);
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelSegments: 1, curveSegments: 4 });
  g.translate(0, 0, -depth / 2);
  g.rotateY(-Math.PI / 2);
  return g;
}

export const cylBetween = (a: THREE.Vector3, b: THREE.Vector3, r: number, seg = 8) => {
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  g.applyQuaternion(q);
  const m = a.clone().add(b).multiplyScalar(0.5);
  g.translate(m.x, m.y, m.z);
  return g;
};
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const tube = (pts: THREE.Vector3[], r: number, seg = 24, rad = 6) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), seg, r, rad, false);
const blob = (r: number, sx: number, sy: number, sz: number, x: number, y: number, z: number) =>
  new THREE.SphereGeometry(r, 8, 6).scale(sx, sy, sz).translate(x, y, z);

// ───────────── car (local +z = front, y = 0 on the asphalt) ─────────────
export function carGeometries() {
  const lower = new THREE.Shape();
  lower.moveTo(-2.05, 0.34); lower.lineTo(1.95, 0.34);
  lower.quadraticCurveTo(2.15, 0.38, 2.14, 0.58);
  lower.quadraticCurveTo(2.12, 0.74, 1.9, 0.8);
  lower.lineTo(0.95, 0.93); lower.lineTo(-1.3, 0.96); lower.lineTo(-1.95, 0.93);
  lower.quadraticCurveTo(-2.16, 0.86, -2.16, 0.62);
  lower.quadraticCurveTo(-2.16, 0.38, -2.05, 0.34);
  const roof = new THREE.Shape();
  roof.moveTo(0.52, 1.32); roof.quadraticCurveTo(0.24, 1.47, -0.3, 1.47);
  roof.quadraticCurveTo(-0.9, 1.47, -1.05, 1.34); roof.lineTo(0.52, 1.32);
  const glassS = new THREE.Shape();
  glassS.moveTo(1.0, 0.92); glassS.quadraticCurveTo(0.7, 1.15, 0.42, 1.36);
  glassS.lineTo(-0.85, 1.38); glassS.quadraticCurveTo(-1.3, 1.1, -1.6, 0.94); glassS.lineTo(1.0, 0.92);
  const body = mergeAny(side(lower, 1.62, 0.07), side(roof, 1.5, 0.04),
    new THREE.CylinderGeometry(0.05, 0.05, 1.7, 6).rotateZ(Math.PI / 2).translate(0, 0.36, 2.1)); // bumper bar
  const glass = mergeAny(side(glassS, 1.5, 0.02), blob(0.1, 0.55, 0.8, 1.1, 0.93, 1.0, 0.8), blob(0.1, 0.55, 0.8, 1.1, -0.93, 1.0, 0.8));
  const wheel = mergeAny(new THREE.CylinderGeometry(0.34, 0.34, 0.24, 10).rotateZ(Math.PI / 2), new THREE.CylinderGeometry(0.2, 0.2, 0.26, 6).rotateZ(Math.PI / 2));
  const light = new THREE.SphereGeometry(0.13, 6, 4).scale(1.5, 0.7, 0.5);
  return { body, glass, wheel, light };
}

// ───────────── street lamp (arched tube pole + LED head) ─────────────
export function lampGeometries() {
  const pole = mergeAny(
    tube([V(0, 0.4, 0), V(0, 3, 0), V(0, 5.6, 0.04), V(0, 6.25, 0.45), V(0, 6.38, 1.0), V(0, 6.3, 1.55)], 0.06, 30, 7),
    new THREE.CylinderGeometry(0.1, 0.17, 0.5, 10).translate(0, 0.25, 0),
    new THREE.SphereGeometry(0.1, 8, 6).translate(0, 6.0, 0),
    blob(0.5, 1, 0.26, 0.5, 0, 6.34, 1.5),
  );
  const head = blob(0.4, 1, 0.14, 0.42, 0, 6.2, 1.5);
  return { pole, head };
}

// ───────────── bench with curved backrest ─────────────
export function benchGeometries() {
  const R = 3.2, slat = (y0: number, h: number) => {
    const o: THREE.Vector2[] = [], inn: THREE.Vector2[] = [];
    for (let i = 0; i <= 6; i++) {
      const x = -1 + (i / 6) * 2;
      const z = -0.26 + R - Math.sqrt(R * R - x * x);
      o.push(new THREE.Vector2(x, -z)); inn.push(new THREE.Vector2(x, -(z + 0.05)));
    }
    const s = new THREE.Shape([...o, ...inn.reverse()]);
    return flat(s, h, 0.012).translate(0, y0, 0);
  };
  const wood = mergeAny(flat(rrShape(2.0, 0.5, 0.1), 0.07, 0.02).translate(0, 0.42, 0.02), slat(0.62, 0.12), slat(0.8, 0.12));
  const legs = mergeAny(...[-0.85, 0.85].flatMap((x) => [
    tube([V(x, 0, 0.3), V(x, 0.36, 0.22), V(x, 0.44, 0), V(x, 0.55, -0.24), V(x, 0.9, -0.3)], 0.032, 14, 6),
    new THREE.BoxGeometry(0.05, 0.03, 0.62).translate(x, 0.015, 0.0),
  ]));
  return { wood, legs };
}

// ───────────── bin, planter ─────────────
export function binGeometries() {
  const p = (pts: [number, number][]) => new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), 14);
  const bin = p([[0.001, 0], [0.2, 0], [0.24, 0.1], [0.27, 0.45], [0.27, 0.78], [0.001, 0.78]]);
  const lid = p([[0.3, 0.78], [0.31, 0.82], [0.24, 0.9], [0.12, 0.95], [0.001, 0.96]]);
  return { bin, lid };
}
export const planterGeometries = () => ({
  box: flat(rrShape(1.7, 0.62, 0.26), 0.55, 0.05),
  soil: flat(rrShape(1.5, 0.44, 0.2), 0.04, 0.01).translate(0, 0.55, 0),
});

// ───────────── arched glass bus shelter ─────────────
export function busGeometries() {
  const arch = new THREE.Shape();
  arch.moveTo(-1.75, 2.3); arch.quadraticCurveTo(0, 3.05, 1.75, 2.3); arch.lineTo(1.75, 2.2);
  arch.quadraticCurveTo(0, 2.95, -1.75, 2.2); arch.lineTo(-1.75, 2.3);
  const roof = new THREE.ExtrudeGeometry(arch, { depth: 1.7, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.04, bevelSegments: 1, curveSegments: 8 }).translate(0, 0, -0.85);
  const posts = [[-1.55, -0.75], [1.55, -0.75], [-1.55, 0.75], [1.55, 0.75]].map(([x, z]) => new THREE.CylinderGeometry(0.045, 0.045, 2.3, 8).translate(x, 1.15, z));
  const metal = mergeAny(roof, ...posts,
    new THREE.CylinderGeometry(0.04, 0.04, 3, 6).translate(2.1, 1.5, 0.7),
    new THREE.CylinderGeometry(0.28, 0.28, 0.04, 18).rotateX(Math.PI / 2).translate(2.1, 2.9, 0.7));
  const back = new THREE.Shape();
  back.moveTo(-1.5, 0.15); back.lineTo(1.5, 0.15); back.lineTo(1.5, 2.2); back.quadraticCurveTo(0, 2.72, -1.5, 2.2); back.lineTo(-1.5, 0.15);
  const glass = mergeAny(new THREE.ExtrudeGeometry(back, { depth: 0.03, bevelEnabled: false, curveSegments: 8 }).translate(0, 0, -0.78),
    new THREE.ExtrudeGeometry(rrShape(1.4, 1.9, 0.12), { depth: 0.03, bevelEnabled: false, curveSegments: 6 }).rotateY(Math.PI / 2).translate(-1.58, 1.1, 0));
  const seat = flat(rrShape(2.3, 0.4, 0.15), 0.07, 0.02).translate(0, 0.5, -0.45);
  return { metal, glass, seat };
}

// ───────────── builder-based pieces (grouped in the baked city buckets) ─────────────
export function curvedBench(B: CityBuilder, lx: number, lz: number, ry: number) {
  const { wood, legs } = benchGeometries();
  wood.rotateY(ry).translate(lx, 0, lz); legs.rotateY(ry).translate(lx, 0, lz);
  B.add('wood', wood); B.add('metal', legs);
}
const post = (B: CityBuilder, a: THREE.Vector3, b: THREE.Vector3, r: number, bucket: 'metal' | 'colored' | 'wood' = 'metal', c?: string) => B.add(bucket, cylBetween(a, b, r), c);

/** swing set: round A-frame tubes, hanging chains, rounded seats */
export function swingSet(B: CityBuilder, x: number, z: number, w = 6.4, h = 2.6) {
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) post(B, V(x + sx * w / 2, 0, z + sz * 1.1), V(x + sx * w / 2, h, z), 0.07, 'colored', '#d9503a');
  post(B, V(x - w / 2, h, z), V(x + w / 2, h, z), 0.07, 'colored', '#d9503a');
  for (const k of [-1.5, 1.5]) {
    post(B, V(x + k - 0.22, h, z), V(x + k - 0.22, 0.55, z), 0.012);
    post(B, V(x + k + 0.22, h, z), V(x + k + 0.22, 0.55, z), 0.012);
    const seat = flat(rrShape(0.56, 0.22, 0.08), 0.05, 0.015).translate(x + k, 0.5, z);
    B.add('colored', seat, '#2f6fb8');
  }
}
/** wavy slide on a tower */
export function waveSlide(B: CityBuilder, x: number, z: number) {
  const H = 2.2;
  for (const [dx, dz] of [[-.6, -.6], [.6, -.6], [-.6, .6], [.6, .6]]) post(B, V(x + dx, 0, z + dz), V(x + dx, H, z + dz), 0.05, 'colored', '#3f78b8');
  B.add('colored', flat(rrShape(1.5, 1.5, 0.15), 0.08, 0.02).translate(x, H, z), '#f5c451');
  B.add('colored', new THREE.ConeGeometry(1.25, 0.9, 4, 1).rotateY(Math.PI / 4).translate(x, H + 1.9, z), '#e86d4f');
  for (const [dx, dz] of [[-.6, -.6], [.6, -.6], [-.6, .6], [.6, .6]]) post(B, V(x + dx, H, z + dz), V(x + dx * 0.9, H + 1.45, z + dz * 0.9), 0.03, 'colored', '#3f78b8');
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    pts.push(V(x + 0.7 + t * 5.0, H + 0.12 - t * (H - 0.15), z + Math.sin(t * Math.PI * 2.4) * 0.7 * t));
  }
  const path = new THREE.CatmullRomCurve3(pts);
  const prof = new THREE.Shape();
  prof.moveTo(-0.42, 0); prof.lineTo(0.42, 0); prof.lineTo(0.42, 0.2); prof.lineTo(0.37, 0.2); prof.lineTo(0.37, 0.06);
  prof.lineTo(-0.37, 0.06); prof.lineTo(-0.37, 0.2); prof.lineTo(-0.42, 0.2); prof.lineTo(-0.42, 0);
  B.add('colored', new THREE.ExtrudeGeometry(prof, { steps: 60, extrudePath: path, bevelEnabled: false }), '#e8e4dc');
}
export function carousel(B: CityBuilder, x: number, z: number) {
  B.add('colored', new THREE.CylinderGeometry(1.45, 1.5, 0.14, 24).translate(x, 0.28, z), '#3f78b8');
  B.add('metal', new THREE.CylinderGeometry(0.07, 0.09, 1.3, 10).translate(x, 0.95, z));
  B.add('colored', new THREE.TorusGeometry(1.15, 0.035, 6, 28).rotateX(Math.PI / 2).translate(x, 1.0, z), '#e86d4f');
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    post(B, V(x, 1.5, z), V(x + Math.cos(a) * 1.15, 1.0, z + Math.sin(a) * 1.15), 0.025, 'colored', '#e86d4f');
    post(B, V(x + Math.cos(a) * 1.15, 0.35, z + Math.sin(a) * 1.15), V(x + Math.cos(a) * 1.15, 1.0, z + Math.sin(a) * 1.15), 0.025, 'colored', '#f5c451');
  }
}
/** football goal: round posts + crossbar + back stays */
export function goal(B: CityBuilder, x: number, z: number, dir: number, w = 3.2, h = 2.1) {
  for (const sx of [-1, 1]) {
    post(B, V(x + sx * w / 2, 0, z), V(x + sx * w / 2, h, z), 0.05, 'metal', '#f2f2f2');
    post(B, V(x + sx * w / 2, h, z), V(x + sx * w / 2, 0.1, z + dir * 1.0), 0.02, 'metal', '#dcdcdc');
  }
  post(B, V(x - w / 2, h, z), V(x + w / 2, h, z), 0.05, 'metal', '#f2f2f2');
  post(B, V(x - w / 2, 0.1, z + dir), V(x + w / 2, 0.1, z + dir), 0.02, 'metal', '#dcdcdc');
}
/** round gazebo with a curved (lathe) pagoda roof */
export function roundGazebo(B: CityBuilder, x: number, z: number) {
  B.add('wood', new THREE.CylinderGeometry(2.4, 2.5, 0.22, 20).translate(x, 0.11, z));
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    post(B, V(x + Math.cos(a) * 2.0, 0.2, z + Math.sin(a) * 2.0), V(x + Math.cos(a) * 2.0, 2.7, z + Math.sin(a) * 2.0), 0.08, 'wood');
  }
  const roof = new THREE.LatheGeometry([[3.0, 0], [2.7, 0.18], [1.8, 0.6], [0.9, 1.15], [0.001, 1.75]].map(([r, y]) => new THREE.Vector2(r, y)), 18);
  B.add('colored', roof.translate(x, 2.7, z), '#8a4f3b');
  B.add('metal', new THREE.SphereGeometry(0.14, 8, 6).translate(x, 4.5, z));
  curvedBench(B, x, z + 1.0, 0);
}
export const lampTubeBase = V;

/** spring rider: coil spring + rounded body + handles */
export function springRider(B: CityBuilder, x: number, z: number, c = '#f2a93b') {
  B.add('metal', new THREE.CylinderGeometry(0.12, 0.12, 0.45, 8).translate(x, 0.32, z));
  B.add('colored', flat(rrShape(0.9, 0.34, 0.15), 0.42, 0.06).rotateX(Math.PI / 2).translate(x, 0.95, z + 0.21), c);
  post(B, V(x - 0.18, 1.0, z + 0.25), V(x + 0.18, 1.0, z + 0.25), 0.025, 'colored', '#2b2b2b');
}
/** seesaw: pivot + rounded plank with two seats */
export function seesaw(B: CityBuilder, x: number, z: number) {
  B.add('colored', new THREE.CylinderGeometry(0.18, 0.22, 0.45, 12).translate(x, 0.22, z), '#3f78b8');
  B.add('colored', flat(rrShape(3.4, 0.28, 0.12), 0.08, 0.03).rotateZ(0.12).translate(x, 0.48, z), '#e8541e');
  for (const s of [-1, 1]) post(B, V(x + s * 1.35, 0.5 + s * 0.16, z - 0.15), V(x + s * 1.35, 0.5 + s * 0.16, z + 0.15), 0.02, 'colored', '#2b2b2b');
}
/** rope climbing pyramid: 4 tubes to an apex + horizontal rings */
export function climbPyramid(B: CityBuilder, x: number, z: number, r = 2.0, h = 2.8) {
  const top = V(x, h, z);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    post(B, V(x + Math.cos(a) * r, 0, z + Math.sin(a) * r), top, 0.05, 'colored', '#2f6fb8');
  }
  for (const k of [0.3, 0.55, 0.8]) {
    B.add('colored', new THREE.TorusGeometry(r * (1 - k), 0.02, 4, 4).rotateX(Math.PI / 2).rotateY(Math.PI / 4).translate(x, h * k, z), '#f5c451');
  }
}
/** pitch surroundings: low fence with rails, 4 floodlight masts, two team benches with a curved roof */
export function pitchSurround(B: CityBuilder, w = 18, l = 28) {
  const hw = w / 2 + 0.6, hl = l / 2 + 0.6;
  for (let x = -hw; x <= hw + 0.01; x += 3) for (const s of [-1, 1]) post(B, V(x, 0, s * hl), V(x, 1.9, s * hl), 0.035, 'metal', '#2e5c3a');
  for (let z = -hl + 3; z <= hl - 2.99; z += 3) for (const s of [-1, 1]) post(B, V(s * hw, 0, z), V(s * hw, 1.9, z), 0.035, 'metal', '#2e5c3a');
  for (const y of [0.9, 1.9]) {
    for (const s of [-1, 1]) {
      post(B, V(-hw, y, s * hl), V(hw, y, s * hl), 0.025, 'metal', '#2e5c3a');
      post(B, V(s * hw, y, -hl), V(s * hw, y, hl), 0.025, 'metal', '#2e5c3a');
    }
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const px = sx * (hw + 0.5), pz = sz * (hl - 2);
    post(B, V(px, 0, pz), V(px, 9, pz), 0.09, 'metal', '#6d7178');
    B.add('colored', flat(rrShape(1.3, 0.5, 0.12), 0.3, 0.05).rotateX(Math.PI / 2 - 0.5).translate(px - sx * 0.3, 9.1, pz), '#eef2f6');
  }
  for (const s of [-1, 1]) {
    const bx = s * (hw + 1.4);
    B.add('colored', flat(rrShape(0.7, 3.2, 0.2), 0.4, 0.06).translate(bx, 0, 0), '#2f6fb8');
    B.add('colored', new THREE.CylinderGeometry(0.8, 0.8, 3.4, 12, 1, true, 0, Math.PI).rotateX(Math.PI / 2).rotateY(s > 0 ? Math.PI / 2 : -Math.PI / 2).translate(bx, 1.2, 0), '#c8d6e0');
  }
}
