import { carGeometries, lampGeometries, benchGeometries, binGeometries, planterGeometries, busGeometries } from './curved';
import React, { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { elev } from './terrain';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CORE, ROADS, WORLD_HALF } from '@/config/masterplanData';

/**
 * Street props & micro-details. EVERYTHING is THREE.InstancedMesh (~30 draw calls in total,
 * no shadows, Lambert/Basic materials) so it stays light on integrated GPUs.
 * The baked map already has street lamps, pool loungers/umbrellas, playground gear and square benches,
 * so this layer adds what is missing: cars (parked + driving), sidewalk benches / bins / planters,
 * bollards, road signs, bus stops, pool-end loungers, playground extras and modern lamps on the outer roads.
 */
export const propAvoid: { lamps: [number, number][]; trees: [number, number][] } = { lamps: [], trees: [] };

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

// ───────────── geometry helpers ─────────────
const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const cyl = (rt: number, rb: number, h: number, seg: number, x = 0, y = 0, z = 0) => new THREE.CylinderGeometry(rt, rb, h, seg).translate(x, y, z);
const cone = (r: number, h: number, seg: number, x = 0, y = 0, z = 0) => new THREE.ConeGeometry(r, h, seg).translate(x, y, z);
const sph = (r: number, x = 0, y = 0, z = 0, detail = 1) => new THREE.IcosahedronGeometry(r, detail).translate(x, y, z);
const merge = (...g: THREE.BufferGeometry[]) => mergeGeometries(g, false)!;

export const G = (() => {
  // car: local +z = front, y = 0 at the asphalt
  const car = carGeometries(), lampG = lampGeometries(), benchG = benchGeometries(), binG = binGeometries(), plG = planterGeometries(), busG = busGeometries();
  return {
    carBody: car.body, carGlass: car.glass, wheel: car.wheel, carLight: car.light,
    benchWood: benchG.wood,
    benchLegs: benchG.legs,
    binBody: binG.bin,
    binLid: binG.lid,
    planterBox: plG.box,
    soil: plG.soil,
    shrub: sph(0.36, 0, 0, 0, 1),
    flower: sph(0.09, 0, 0, 0, 0),
    bollard: cyl(0.09, 0.09, 0.8, 8, 0, 0.4, 0),
    bollardTop: cyl(0.095, 0.095, 0.09, 8, 0, 0.72, 0),
    signPole: cyl(0.04, 0.04, 2.6, 6, 0, 1.3, 0),
    signPlate: new THREE.CylinderGeometry(0.32, 0.32, 0.04, 18).rotateX(Math.PI / 2).translate(0, 2.45, 0.05),
    busMetal: busG.metal,
    busGlass: busG.glass,
    busBench: busG.seat,
    lounger: merge(box(0.74, 0.1, 1.2, 0, 0.3, 0.45), box(0.7, 0.07, 0.85, 0, 0.55, -0.62).rotateX(0)),
    umbPole: cyl(0.04, 0.04, 2.5, 6, 0, 1.25, 0),
    umbTop: cone(1.55, 0.55, 10, 0, 2.7, 0),
    rider: merge(cyl(0.03, 0.03, 0.5, 6, 0, 0.25, 0), new THREE.SphereGeometry(0.26, 8, 6).scale(1, 0.8, 1.45).translate(0, 0.62, 0)),
    seesaw: merge(box(0.3, 0.1, 2.6, 0, 0.5, 0).rotateX(0.2), box(0.1, 0.35, 0.34, 0, 0.18, 0)),
    lampPole: lampG.pole,
    lampHead: lampG.head,
  };
})();

export const M = {
  paint: new THREE.MeshLambertMaterial(),
  wood: new THREE.MeshLambertMaterial({ color: '#ffffff' }),
  concrete: new THREE.MeshLambertMaterial({ color: '#cfc9bf' }),
  dark: new THREE.MeshLambertMaterial({ color: '#2c2f35' }),
  tyre: new THREE.MeshLambertMaterial({ color: '#141414' }),
  carGlass: new THREE.MeshStandardMaterial({ color: '#10161d', roughness: 0.1, metalness: 0.8, envMapIntensity: 1.4 }),
  paneGlass: new THREE.MeshStandardMaterial({ color: '#9fc4d6', roughness: 0.08, metalness: 0.3, transparent: true, opacity: 0.32, depthWrite: false }),
  soil: new THREE.MeshLambertMaterial({ color: '#4a3626' }),
  glow: new THREE.MeshBasicMaterial({ toneMapped: false }), // instance colours > 1 -> picked up by the bloom
  flat: new THREE.MeshBasicMaterial(),
};

// ───────────── generic instanced list ─────────────
export type Place = { x: number; y: number; z: number; ry: number; sx?: number; sy?: number; sz?: number; color?: THREE.ColorRepresentation };
export const Inst: React.FC<{ geo: THREE.BufferGeometry; mat: THREE.Material; items: Place[] }> = ({ geo, mat, items }) => {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const o = new THREE.Object3D();
    const c = new THREE.Color();
    items.forEach((p, i) => {
      o.position.set(p.x, p.y + elev(p.x, p.z), p.z); // real terrain (0 when no DEM is loaded)
      o.rotation.set(0, p.ry, 0);
      o.scale.set(p.sx ?? 1, p.sy ?? 1, p.sz ?? 1);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      if (p.color !== undefined) m.setColorAt(i, c.set(p.color));
    });
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.frustumCulled = false;
  }, [items]);
  if (!items.length) return null;
  return <instancedMesh ref={ref} args={[geo, mat, items.length]} />;
};

// ───────────── layout helpers ─────────────
const XR = ROADS.filter((r) => r.dir === 'x');
const ZR = ROADS.filter((r) => r.dir === 'z');
const near = (a: number, b: number, d: number) => Math.abs(a - b) < d;
/** is coordinate t (along road r) close to a crossing road? (crossings, zebras and stop lines live there) */
function nearCrossing(r: (typeof ROADS)[number], t: number, extra: number) {
  const perp = r.dir === 'x' ? ZR : XR;
  return perp.some((p) => near(t, p.at, p.w / 2 + extra));
}
const loc = (p: { x: number; z: number; ry: number }, lx: number, lz: number) => ({
  x: p.x + lx * Math.cos(p.ry) + lz * Math.sin(p.ry),
  z: p.z - lx * Math.sin(p.ry) + lz * Math.cos(p.ry),
});
const clear = (x: number, z: number, rl = 3.2, rt = 2.4) =>
  !propAvoid.lamps.some(([a, b]) => (a - x) ** 2 + (b - z) ** 2 < rl * rl) && !propAvoid.trees.some(([a, b]) => (a - x) ** 2 + (b - z) ** 2 < rt * rt);

const WOODS = ['#8a5a3a', '#a2703f', '#6f4a30'];
const BIN_COL = ['#2f4a3a', '#3a3f45', '#5a5f66'];
const SHRUB = ['#4f7a35', '#5f8a3c', '#3f6a30', '#6f9440'];
const FLOWERS = ['#e0507a', '#f08bb0', '#9b5fc0', '#f6d04d', '#ffffff', '#ef6f4a'];
export const CAR_COL = ['#f2f2f2', '#1d2024', '#b7bcc4', '#1f3350', '#5d6168', '#f2f2f2', '#1d2024', '#b7bcc4'];
const SIGN_COL = ['#1f5fb4', '#c0272d', '#e8b923', '#1f5fb4'];
const POOL_Y = 0.45;

// ───────────── cars ─────────────
export interface PathData { pts: number[]; cum: number[]; total: number }
export interface CarSpec { x: number; z: number; ry: number; color: string; move?: { axis: 'x' | 'z' | 'path'; dir: 1 | -1; v: number; t: number; path?: PathData; lane?: number } }
export function makePath(flat: number[]): PathData {
  const cum = [0];
  for (let i = 1; i < flat.length / 2; i++) cum.push(cum[i - 1] + Math.hypot(flat[i * 2] - flat[i * 2 - 2], flat[i * 2 + 1] - flat[i * 2 - 1]));
  return { pts: flat, cum, total: cum[cum.length - 1] };
}
export function samplePath(P: PathData, t: number, out: { x: number; z: number; dx: number; dz: number }) {
  let lo = 0, hi = P.cum.length - 2;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (P.cum[m] <= t) lo = m; else hi = m - 1; }
  const x0 = P.pts[lo * 2], z0 = P.pts[lo * 2 + 1], x1 = P.pts[lo * 2 + 2], z1 = P.pts[lo * 2 + 3];
  const L = P.cum[lo + 1] - P.cum[lo] || 1, f = Math.min(1, Math.max(0, (t - P.cum[lo]) / L));
  out.x = x0 + (x1 - x0) * f; out.z = z0 + (z1 - z0) * f; out.dx = (x1 - x0) / L; out.dz = (z1 - z0) / L;
}
const SP = { x: 0, z: 0, dx: 0, dz: 1 };
const UP = new THREE.Vector3(0, 1, 0);
const WHEELS = [[-0.92, 1.35], [0.92, 1.35], [-0.92, -1.35], [0.92, -1.35]].map(([x, z]) => new THREE.Matrix4().makeTranslation(x, 0.33, z));
const LIGHTS = [[-0.62, 0.66, 2.1], [0.62, 0.66, 2.1], [-0.62, 0.7, -2.12], [0.62, 0.7, -2.12]].map(([x, y, z]) => new THREE.Matrix4().makeTranslation(x, y, z));
export const HEAD = new THREE.Color(2.8, 2.5, 1.9);
export const TAIL = new THREE.Color(2.4, 0.15, 0.1);

export const CarFleet: React.FC<{ cars: CarSpec[]; nMove: number }> = ({ cars, nMove }) => {
  const body = useRef<THREE.InstancedMesh>(null);
  const glass = useRef<THREE.InstancedMesh>(null);
  const wheels = useRef<THREE.InstancedMesh>(null);
  const lights = useRef<THREE.InstancedMesh>(null);
  const live = useRef<CarSpec[]>([]);
  const tmp = useMemo(() => ({ base: new THREE.Matrix4(), m: new THREE.Matrix4(), p: new THREE.Vector3(), q: new THREE.Quaternion(), one: new THREE.Vector3(1, 1, 1) }), []);

  const write = (i: number, x: number, z: number, ry: number) => {
    const { base, m, p, q, one } = tmp;
    base.compose(p.set(x, elev(x, z) + 0.145, z), q.setFromAxisAngle(UP, ry), one);
    body.current!.setMatrixAt(i, base);
    glass.current!.setMatrixAt(i, base);
    for (let k = 0; k < 4; k++) {
      wheels.current!.setMatrixAt(i * 4 + k, m.multiplyMatrices(base, WHEELS[k]));
      lights.current!.setMatrixAt(i * 4 + k, m.multiplyMatrices(base, LIGHTS[k]));
    }
  };
  const flag = () => {
    [body, glass, wheels, lights].forEach((r) => { r.current!.instanceMatrix.needsUpdate = true; });
  };

  useLayoutEffect(() => {
    live.current = cars.map((c) => ({ ...c, move: c.move && { ...c.move } }));
    const c = new THREE.Color();
    cars.forEach((car, i) => {
      write(i, car.x, car.z, car.ry);
      body.current!.setColorAt(i, c.set(car.color));
      for (let k = 0; k < 4; k++) lights.current!.setColorAt(i * 4 + k, k < 2 ? HEAD : TAIL);
    });
    [body, glass, wheels, lights].forEach((r) => { r.current!.frustumCulled = false; });
    body.current!.instanceColor!.needsUpdate = true;
    lights.current!.instanceColor!.needsUpdate = true;
    flag();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cars]);

  useFrame((_, dt) => {
    if (!nMove || !live.current.length) return;
    const d = Math.min(dt, 0.1);
    const lim = WORLD_HALF + 60;
    for (let i = 0; i < nMove; i++) {
      const c = live.current[i];
      const mv = c.move!;
      mv.t += mv.v * mv.dir * d;
      if (mv.axis === 'path') {
        const P = mv.path!;
        if (mv.t > P.total) mv.t = 0;
        if (mv.t < 0) mv.t = P.total;
        samplePath(P, mv.t, SP);
        const lane = mv.lane ?? 3, dx = SP.dx * mv.dir, dz = SP.dz * mv.dir;
        c.x = SP.x - dz * lane; c.z = SP.z + dx * lane; c.ry = Math.atan2(dx, dz);
        write(i, c.x, c.z, c.ry);
        continue;
      }
      if (mv.t > lim) mv.t = -lim;
      if (mv.t < -lim) mv.t = lim;
      if (mv.axis === 'x') c.x = mv.t; else c.z = mv.t;
      write(i, c.x, c.z, c.ry);
    }
    flag();
  });

  const n = cars.length;
  if (!n) return null;
  return (
    <>
      <instancedMesh ref={body} args={[G.carBody, M.paint, n]} />
      <instancedMesh ref={glass} args={[G.carGlass, M.carGlass, n]} />
      <instancedMesh ref={wheels} args={[G.wheel, M.tyre, n * 4]} />
      <instancedMesh ref={lights} args={[G.carLight, M.glow, n * 4]} />
    </>
  );
};

// ───────────── main component ─────────────
const StreetPropsImpl: React.FC<{ ready: boolean }> = ({ ready }) => {
  const L = useMemo(() => {
    if (!ready) return null;
    const r = rng(77);
    const out = {
      cars: [] as CarSpec[], nMove: 0,
      benchW: [] as Place[], benchL: [] as Place[],
      binB: [] as Place[], binL: [] as Place[],
      planter: [] as Place[], soil: [] as Place[], shrub: [] as Place[], flower: [] as Place[],
      bollard: [] as Place[], bollardTop: [] as Place[],
      signPole: [] as Place[], signPlate: [] as Place[],
      bus: [] as Place[],
      lounger: [] as Place[], umbPole: [] as Place[], umbTop: [] as Place[],
      rider: [] as Place[], seesaw: [] as Place[],
      lampPole: [] as Place[], lampHead: [] as Place[],
    };
    const bus: { x: number; z: number; ry: number }[] = [];

    // ── bus stops (main road + 2nd road, between the crossings, facing the carriageway)
    for (const roadAt of [-60, 60]) {
      const rd = XR.find((q) => q.at === roadAt)!;
      for (const bx of [-117.5, 117.5]) {
        const s = roadAt < 0 ? -1 : 1;
        for (const dx of [0, 5, -5, 9, -9]) {
          const x = bx + dx, z = rd.at + s * (rd.w / 2 + 1.9);
          if (clear(x, z, 2.8, 2.2)) { bus.push({ x, z, ry: s < 0 ? 0 : Math.PI }); break; }
        }
      }
    }
    bus.forEach((b) => out.bus.push({ x: b.x, y: 0.18, z: b.z, ry: b.ry, color: '#2f3338' }));

    // ── parked cars on the carriageway edge, none near crossings / bus stops
    for (const rd of ROADS) {
      for (const s of [-1, 1]) {
        const off = rd.w / 2 - 1.15;
        for (let t = -WORLD_HALF + 18; t < WORLD_HALF - 18; t += 7.6) {
          if (r() > 0.26) continue;
          const tt = t + (r() - 0.5) * 1.6;
          if (nearCrossing(rd, tt, 15)) continue;
          const x = rd.dir === 'x' ? tt : rd.at + s * off;
          const z = rd.dir === 'x' ? rd.at + s * off : tt;
          if (bus.some((b) => (b.x - x) ** 2 + (b.z - z) ** 2 < 36)) continue;
          const flip = r() < 0.1 ? Math.PI : 0;
          const ry = (rd.dir === 'x' ? (s > 0 ? Math.PI / 2 : -Math.PI / 2) : s > 0 ? Math.PI : 0) + flip;
          out.cars.push({ x, z, ry, color: CAR_COL[Math.floor(r() * CAR_COL.length)] });
        }
      }
    }
    // ── slowly driving cars on the main street (+ one on the x=80 avenue)
    const moving: CarSpec[] = [];
    const mainRoad = XR.find((q) => q.main)!;
    [[1, -220, 5.2], [1, 40, 4.4], [-1, 160, 5.8], [-1, -120, 4.8]].forEach(([dir, t, v], i) => {
      moving.push({
        x: t, z: mainRoad.at + (dir > 0 ? -2.6 : 2.6), ry: dir > 0 ? Math.PI / 2 : -Math.PI / 2,
        color: CAR_COL[i % CAR_COL.length], move: { axis: 'x', dir: dir as 1 | -1, v, t },
      });
    });
    const avenue = ZR.find((q) => q.at === 80)!;
    [[1, -150, 4.6], [-1, 110, 5.4]].forEach(([dir, t, v], i) => {
      moving.push({
        x: avenue.at + (dir > 0 ? 2.4 : -2.4), z: t, ry: dir > 0 ? 0 : Math.PI,
        color: CAR_COL[(i + 2) % CAR_COL.length], move: { axis: 'z', dir: dir as 1 | -1, v, t },
      });
    });
    out.cars = [...moving, ...out.cars];
    out.nMove = moving.length;

    // ── sidewalk benches / bins / planters
    for (const rd of ROADS) {
      for (const s of [-1, 1]) {
        for (let t = -WORLD_HALF + 16; t < WORLD_HALF - 16; t += 9) {
          const tt = t + (r() - 0.5) * 3;
          if (nearCrossing(rd, tt, 12)) continue;
          const kind = r();
          const type = kind < 0.07 ? 'bench' : kind < 0.17 ? 'planter' : kind < 0.24 ? 'bin' : null;
          if (!type) continue;
          const core = Math.abs(rd.at) < CORE && Math.abs(tt) < CORE;
          const sw = core ? 3 : 2;
          const along = (o: number) => ({ x: rd.dir === 'x' ? tt : rd.at + s * o, z: rd.dir === 'x' ? rd.at + s * o : tt });
          const toRoad = rd.dir === 'x' ? (s < 0 ? 0 : Math.PI) : -s * Math.PI / 2; // local +z faces the carriageway
          const alongRy = rd.dir === 'x' ? 0 : Math.PI / 2;
          if (type === 'bench') {
            const p = along(rd.w / 2 + 0.55 + sw * 0.55);
            if (!clear(p.x, p.z, 3.4)) continue;
            out.benchW.push({ ...p, y: 0.18, ry: toRoad, color: WOODS[Math.floor(r() * WOODS.length)] });
            out.benchL.push({ ...p, y: 0.18, ry: toRoad });
          } else if (type === 'bin') {
            const p = along(rd.w / 2 + 0.9);
            if (!clear(p.x, p.z, 2.4, 1.6)) continue;
            out.binB.push({ ...p, y: 0.18, ry: 0, color: BIN_COL[Math.floor(r() * BIN_COL.length)] });
            out.binL.push({ ...p, y: 0.18, ry: 0 });
          } else {
            const p0 = along(rd.w / 2 + 1.35);
            if (!clear(p0.x, p0.z, 3.4, 2.6)) continue;
            const p = { ...p0, ry: alongRy };
            out.planter.push({ x: p.x, z: p.z, y: 0.18, ry: p.ry });
            out.soil.push({ x: p.x, z: p.z, y: 0.18, ry: p.ry });
            for (const lx of [-0.45, 0.45]) {
              const w = loc(p, lx, 0);
              out.shrub.push({ ...w, y: 0.18 + 0.72, ry: 0, sx: 0.9 + r() * 0.35, sy: 0.8 + r() * 0.3, sz: 0.9 + r() * 0.35, color: SHRUB[Math.floor(r() * SHRUB.length)] });
            }
            for (let k = 0; k < 6; k++) {
              const w = loc(p, (r() - 0.5) * 1.4, (r() - 0.5) * 0.4);
              out.flower.push({ ...w, y: 0.18 + 0.66 + r() * 0.14, ry: 0, color: FLOWERS[Math.floor(r() * FLOWERS.length)] });
            }
          }
        }
      }
    }

    // ── bollards + road signs at every junction corner
    for (const xr of XR) {
      for (const zr of ZR) {
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const kz = xr.at + sz * (xr.w / 2 + 0.35);
            for (const k of [1.0, 2.4]) {
              const x = zr.at + sx * (zr.w / 2 + k);
              if (!clear(x, kz, 1.2, 1.0)) continue;
              out.bollard.push({ x, z: kz, y: 0.18, ry: 0, color: '#3a3d42' });
              out.bollardTop.push({ x, z: kz, y: 0.18, ry: 0, color: '#e9e6df' });
            }
            if ((sx + sz) % 2 === 0) continue; // a sign on every other corner
            const x = zr.at + sx * (zr.w / 2 + 4.2), z = xr.at + sz * (xr.w / 2 + 1.7);
            if (!clear(x, z, 1.6, 1.4)) continue;
            out.signPole.push({ x, z, y: 0.18, ry: 0, color: '#4a4e55' });
            out.signPlate.push({ x, z, y: 0.18, ry: sx * Math.PI / 2, color: SIGN_COL[Math.floor(r() * SIGN_COL.length)] });
          }
        }
      }
    }

    // ── pool: loungers + umbrellas on the deck ends, bins in the corners
    for (const sx of [-1, 1]) {
      for (const lx of [18.9, 21.5]) {
        for (const z of [-2.9, 0, 2.9]) {
          out.lounger.push({ x: sx * lx, z, y: POOL_Y, ry: -sx * Math.PI / 2, color: r() < 0.5 ? '#f6f3ec' : '#e9e2d2' });
        }
      }
      for (const z of [-3.2, 3.2]) {
        const hue = r() < 0.5 ? '#f2ebdc' : '#e7d3b0';
        out.umbPole.push({ x: sx * 24.2, z, y: POOL_Y, ry: 0 });
        out.umbTop.push({ x: sx * 24.2, z, y: POOL_Y, ry: 0, color: hue });
      }
      for (const sz of [-1, 1]) {
        out.binB.push({ x: sx * 24.8, z: sz * 13.2, y: POOL_Y, ry: 0, color: BIN_COL[0] });
        out.binL.push({ x: sx * 24.8, z: sz * 13.2, y: POOL_Y, ry: 0 });
      }
    }

    // ── playground: spring riders + seesaws on the rubber surface, bins outside the fence
    const PX = 0, PZ = -90;
    [-1.8, -0.2, 1.4].forEach((x, i) => out.rider.push({ x: PX + x, z: PZ + 1.8, y: 0.1, ry: i * 0.9, color: ['#e86d4f', '#3f78b8', '#f5c451'][i] }));
    [[-10.4, 4.6, 0.3], [-10.4, 0.2, -0.3]].forEach(([x, z, ry], i) => out.seesaw.push({ x: PX + x, z: PZ + z, y: 0.1, ry, color: ['#3f78b8', '#e86d4f'][i] }));
    for (const sx of [-1, 1]) {
      out.binB.push({ x: PX + sx * 14.6, z: PZ + 4.5, y: 0, ry: 0, color: BIN_COL[1] });
      out.binL.push({ x: PX + sx * 14.6, z: PZ + 4.5, y: 0, ry: 0 });
    }

    // ── modern lamps along the outer roads (the baked map already has its own lamps inside)
    for (const rd of ROADS) {
      for (const end of [-1, 1]) {
        let k = 0;
        for (let t = WORLD_HALF + 22; t < 740; t += 34, k++) {
          const s = k % 2 ? 1 : -1;
          const off = rd.w / 2 + 1.3;
          const along = end * t;
          const x = rd.dir === 'x' ? along : rd.at + s * off;
          const z = rd.dir === 'x' ? rd.at + s * off : along;
          const ry = rd.dir === 'x' ? (s < 0 ? 0 : Math.PI) : -s * Math.PI / 2;
          out.lampPole.push({ x, z, y: 0, ry, color: '#2c2f35' });
          out.lampHead.push({ x, z, y: 0, ry, color: new THREE.Color(3.0, 2.3, 1.3) });
        }
      }
    }
    return out;
  }, [ready]);

  if (!L) return null;
  return (
    <group>
      <CarFleet cars={L.cars} nMove={L.nMove} />
      <Inst geo={G.benchWood} mat={M.wood} items={L.benchW} />
      <Inst geo={G.benchLegs} mat={M.concrete} items={L.benchL} />
      <Inst geo={G.binBody} mat={M.wood} items={L.binB} />
      <Inst geo={G.binLid} mat={M.dark} items={L.binL} />
      <Inst geo={G.planterBox} mat={M.concrete} items={L.planter} />
      <Inst geo={G.soil} mat={M.soil} items={L.soil} />
      <Inst geo={G.shrub} mat={M.wood} items={L.shrub} />
      <Inst geo={G.flower} mat={M.wood} items={L.flower} />
      <Inst geo={G.bollard} mat={M.wood} items={L.bollard} />
      <Inst geo={G.bollardTop} mat={M.wood} items={L.bollardTop} />
      <Inst geo={G.signPole} mat={M.wood} items={L.signPole} />
      <Inst geo={G.signPlate} mat={M.flat} items={L.signPlate} />
      <Inst geo={G.busMetal} mat={M.wood} items={L.bus} />
      <Inst geo={G.busGlass} mat={M.paneGlass} items={L.bus.map((b) => ({ ...b, color: undefined }))} />
      <Inst geo={G.busBench} mat={M.wood} items={L.bus.map((b) => ({ ...b, color: '#8a5a3a' }))} />
      <Inst geo={G.lounger} mat={M.wood} items={L.lounger} />
      <Inst geo={G.umbPole} mat={M.dark} items={L.umbPole} />
      <Inst geo={G.umbTop} mat={M.wood} items={L.umbTop} />
      <Inst geo={G.rider} mat={M.wood} items={L.rider} />
      <Inst geo={G.seesaw} mat={M.wood} items={L.seesaw} />
      <Inst geo={G.lampPole} mat={M.wood} items={L.lampPole} />
      <Inst geo={G.lampHead} mat={M.glow} items={L.lampHead} />
    </group>
  );
};

export const StreetProps = React.memo(StreetPropsImpl);
