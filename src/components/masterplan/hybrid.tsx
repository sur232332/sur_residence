import React, { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import { CarSpec, samplePath } from './StreetProps';
import { elev, maxElev, minElev } from './terrain';
import { closeupMaterials } from './closeup';

/**
 * Hybrid map: procedural OSM base + original Blender models from public/models/ (plain .glb, 1K PBR, NO Draco:
 * no decoder download / decode stall on Intel Iris Xe). Built by scripts/avan_assets/build_assets.py.
 * A model is used only if its file really exists; otherwise the procedural version stays (never crashes).
 */
const useModel = (url: string) => useGLTF(url, false);
export const HERO_FILES = {
  shopping: '/models/yerevan_city.glb',
  avanview: '/models/avan_view.glb',
  hospital: '/models/polyclinic.glb',
  school: '/models/school.glb',
  daycare: '/models/daycare.glb',
  sports: '/models/golds_gym.glb',
  culture: '/models/culture_house.glb',
  shop: '/models/shop_18_13.glb',
} as const;
export const PROP_FILES = {
  sedan: '/models/car_sedan.glb', suv: '/models/car_suv.glb',
  oak: '/models/tree_oak.glb', park: '/models/tree_park.glb', poplar: '/models/tree_poplar.glb', cards: '/models/tree_cards.glb',
  residential: '/models/residential_tuff.glb', props: '/models/courtyard_props.glb', playhouse: '/models/playhouse.glb', garage: '/models/garage_row.glb',
} as const;
export type HeroKey = keyof typeof HERO_FILES;

/** HEAD-check every model once. Vite/SPA hosts answer missing files with index.html, so html = missing. */
async function exists(url: string) {
  try {
    const r = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    const ct = r.headers.get('content-type') ?? '';
    return r.ok && !ct.includes('text/html');
  } catch {
    return false;
  }
}
export function useModelAvailability(): Set<string> | null {
  const [found, setFound] = useState<Set<string> | null>(null);
  useEffect(() => {
    let live = true;
    const all: string[] = [...Object.values(HERO_FILES), ...Object.values(PROP_FILES)];
    Promise.all(all.map(async (u): Promise<string | null> => ((await exists(u)) ? u : null))).then((r) => {
      if (!live) return;
      const set = new Set(r.filter((u): u is string => !!u));
      if (set.size) console.info('[Avan] Blender models found:', [...set].join(', '));
      setFound(set);
    });
    return () => { live = false; };
  }, []);
  return found;
}

/** shadows on, env reflections tuned to the UE5-style lighting */
function prepare(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.castShadow = true;
    m.receiveShadow = true;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    mats.forEach((mat) => {
      const s = mat as THREE.MeshStandardMaterial;
      if (s.isMeshStandardMaterial) { s.envMapIntensity = s.metalness > 0.5 ? 1.6 : 1.1; s.needsUpdate = true; }
      // Blender glass uses Transmission 0.8; real transmission costs an extra full render pass in three.js
      // -> same look as a cheap reflective see-through glass (keeps 60 FPS)
      const ph = mat as THREE.MeshPhysicalMaterial;
      if (ph.isMeshPhysicalMaterial && ph.transmission > 0) {
        const t = ph.transmission;
        ph.transmission = 0; ph.transparent = true; ph.opacity = 1 - t * 0.6; ph.depthWrite = false;
        ph.roughness = Math.min(ph.roughness, 0.08); ph.metalness = Math.max(ph.metalness, 0.35); ph.envMapIntensity = 1.8;
        m.castShadow = false;
      }
    });
  });
}

class Boundary extends React.Component<{ fallback: React.ReactNode; children: React.ReactNode; name: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.warn(`[Avan] ${this.props.name} failed to load, keeping the procedural version`, e); }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

export interface FitBox { len: number; depth: number; h?: number }
interface GLBProps {
  url: string;
  position: [number, number, number];
  rotationY?: number;
  fit?: FitBox;
  plinth?: { w: number; d: number; h: number };
  twilight?: boolean;
  onClick?: () => void;
}

/** matrix that moves a model's bounding box onto the OSM footprint: base on the ground, centred, X = len, Z = depth, Y = h */
export function fitMatrix(root: THREE.Object3D, fit?: FitBox) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  if (!fit || size.x < 1e-3 || size.z < 1e-3) return new THREE.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z);
  const sx = fit.len / size.x, sz = fit.depth / size.z;
  const sy = fit.h ? fit.h / Math.max(size.y, 1e-3) : (sx + sz) / 2;
  return new THREE.Matrix4().makeScale(sx, sy, sz).multiply(new THREE.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z));
}

const GLBInner: React.FC<GLBProps> = ({ url, position, rotationY = 0, fit, plinth, twilight = false, onClick }) => {
  const { scene } = useModel(url);
  const { obj, emissiveMats } = useMemo(() => {
    const c = scene.clone(true);
    prepare(c);
    const eMats: THREE.MeshStandardMaterial[] = [];
    c.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      mats.forEach((mat) => {
        const s = mat as THREE.MeshStandardMaterial;
        if (s.isMeshStandardMaterial && (s.emissiveMap || /emissive|porchled/i.test(s.name))) {
          eMats.push(s);
        }
      });
    });
    const holder = new THREE.Group();
    holder.add(c);
    const M = fitMatrix(c, fit);
    c.applyMatrix4(M);
    // Recompute world matrix & Box3 after scale/transform so base min.y is guaranteed to sit at local y = 0
    c.updateMatrixWorld(true);
    const postBox = new THREE.Box3().setFromObject(c);
    if (Number.isFinite(postBox.min.y) && Math.abs(postBox.min.y) > 1e-4) {
      c.position.y -= postBox.min.y;
    }
    return { obj: holder, emissiveMats: eMats };
  }, [scene, fit]);

  useEffect(() => {
    emissiveMats.forEach((m) => {
      const isPorch = /porchled/i.test(m.name);
      m.emissiveIntensity = isPorch ? (twilight ? 4.5 : 0) : (twilight ? 2.2 : 0);
      m.needsUpdate = true;
    });
  }, [emissiveMats, twilight]);

  return (
    <group position={position} rotation-y={rotationY}>
      {plinth && plinth.h > 0.05 && (
        <mesh position={[0, -plinth.h / 2 + 0.05, 0]} castShadow receiveShadow>
          <boxGeometry args={[plinth.w * 0.995, plinth.h + 0.1, plinth.d * 0.995]} />
          <primitive object={closeupMaterials().plinth} attach="material" />
        </mesh>
      )}
      <primitive
        object={obj}
        onClick={(e: any) => { if (!onClick || e.delta > 4) return; e.stopPropagation(); onClick(); }}
      />
    </group>
  );
};
/** Reusable safe .glb loader: shadows, env tuning, error-boundary fallback */
export const CustomGLBModel: React.FC<GLBProps & { fallback?: React.ReactNode }> = ({ fallback = null, ...p }) => (
  <Boundary fallback={fallback} name={p.url}>
    <Suspense fallback={fallback}>
      <GLBInner {...p} />
    </Suspense>
  </Boundary>
);

/** flatten a glb into (geometry, material, matrix relative to the root) parts for InstancedMesh */
function partsOf(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const parts: { geo: THREE.BufferGeometry; mat: THREE.Material; rel: THREE.Matrix4 }[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    if (mats.length !== 1) return;
    const mat = mats[0] as THREE.MeshStandardMaterial;
    if (mat.isMeshStandardMaterial) mat.envMapIntensity = mat.metalness > 0.5 ? 1.6 : 1.1;
    parts.push({ geo: m.geometry, mat, rel: new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld) });
  });
  return parts;
}

/** car_*.glb -> one InstancedMesh per part, same parking + driving logic as the procedural fleet */
const GlbFleetInner: React.FC<{ url: string; cars: CarSpec[]; nMove: number }> = ({ url, cars, nMove }) => {
  const { scene } = useModel(url);
  const { parts, carMinY } = useMemo(() => {
    scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(scene);
    return {
      parts: partsOf(scene),
      carMinY: Number.isFinite(box.min.y) ? box.min.y : 0,
    };
  }, [scene]);
  const refs = useRef<(THREE.InstancedMesh | null)[]>([]);
  const live = useRef<CarSpec[]>([]);
  const tmp = useMemo(() => ({
    base: new THREE.Matrix4(), m: new THREE.Matrix4(), q: new THREE.Quaternion(), p: new THREE.Vector3(),
    one: new THREE.Vector3(1, 1, 1), up: new THREE.Vector3(0, 1, 0),
    sp: { x: 0, z: 0, dx: 0, dz: 1 }, spA: { x: 0, z: 0, dx: 0, dz: 1 }, spB: { x: 0, z: 0, dx: 0, dz: 1 },
    qp: new THREE.Quaternion(), ax: new THREE.Vector3(1, 0, 0),
  }), []);
  const init = useRef<boolean[]>([]);
  const placeOnPath = (c: CarSpec, snap: boolean, i: number, d: number) => {
    const mv = c.move!;
    if (mv.axis !== 'path' || !mv.path) return;
    samplePath(mv.path, mv.t, tmp.sp);
    // Compute smooth road tangent using a 2.4 m look-behind/look-ahead chord along the polyline so cars never crab sideways at corners
    const tA = Math.max(0, Math.min(mv.path.total, mv.t - mv.dir * 1.2));
    const tB = Math.max(0, Math.min(mv.path.total, mv.t + mv.dir * 1.2));
    samplePath(mv.path, tA, tmp.spA);
    samplePath(mv.path, tB, tmp.spB);
    let dx = tmp.spB.x - tmp.spA.x;
    let dz = tmp.spB.z - tmp.spA.z;
    const len = Math.hypot(dx, dz);
    if (len > 1e-3) { dx /= len; dz /= len; } else { dx = tmp.sp.dx * mv.dir; dz = tmp.sp.dz * mv.dir; }
    const lane = mv.lane ?? 3;
    c.x = tmp.sp.x - dz * lane;
    c.z = tmp.sp.z + dx * lane;
    const want = Math.atan2(dx, dz);
    if (snap || !init.current[i]) {
      c.ry = want;
      init.current[i] = true;
    } else {
      let da = want - c.ry;
      da = Math.atan2(Math.sin(da), Math.cos(da));
      c.ry += da * (1 - Math.exp(-d * 18));
    }
  };
  const write = (i: number, c: CarSpec) => {
    // Sit all 4 wheels cleanly on top of the +0.14m asphalt ribbon, pitched along the road slope
    const fx = Math.sin(c.ry), fz = Math.cos(c.ry);
    const ec = elev(c.x, c.z);
    const ef = elev(c.x + fx * 1.6, c.z + fz * 1.6), eb = elev(c.x - fx * 1.6, c.z - fz * 1.6);
    const roadY = Math.max(ec, (ef + eb) / 2) + 0.145 - carMinY;
    tmp.q.setFromAxisAngle(tmp.up, c.ry).multiply(tmp.qp.setFromAxisAngle(tmp.ax, -Math.atan2(ef - eb, 3.2)));
    tmp.base.compose(tmp.p.set(c.x, roadY, c.z), tmp.q, tmp.one);
    parts.forEach((pt, k) => refs.current[k]?.setMatrixAt(i, tmp.m.multiplyMatrices(tmp.base, pt.rel)));
  };
  const flag = () => refs.current.forEach((r) => { if (r) r.instanceMatrix.needsUpdate = true; });
  useLayoutEffect(() => {
    init.current = [];
    live.current = cars.map((c) => ({ ...c, move: c.move && { ...c.move } }));
    const col = new THREE.Color();
    live.current.forEach((c, i) => {
      if (i < nMove && c.move?.axis === 'path') placeOnPath(c, true, i, 0.016);
      write(i, c);
    });
    // tint only the part named like "Body"/"Paint" so every car gets its own colour
    parts.forEach((pt, k) => {
      const r = refs.current[k];
      if (!r) return;
      r.frustumCulled = false;
      if (/body|paint|shell/i.test(pt.mat.name)) { cars.forEach((c, i) => r.setColorAt(i, col.set(c.color))); if (r.instanceColor) r.instanceColor.needsUpdate = true; }
    });
    flag();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cars, parts]);
  useFrame((_, dt) => {
    if (!nMove) return;
    const d = Math.min(dt, 0.1);
    for (let i = 0; i < nMove; i++) {
      const c = live.current[i], mv = c.move!;
      if (mv.axis !== 'path' || !mv.path) continue;
      mv.t += mv.v * mv.dir * d;
      let wrapped = false;
      if (mv.t > mv.path.total) { mv.t = 0; wrapped = true; }
      if (mv.t < 0) { mv.t = mv.path.total; wrapped = true; }
      placeOnPath(c, wrapped, i, d);
      write(i, c);
    }
    flag();
  });
  return (
    <>
      {parts.map((pt, k) => (
        <instancedMesh key={k} ref={(r) => { refs.current[k] = r; }} args={[pt.geo, pt.mat, cars.length]} castShadow={false} />
      ))}
    </>
  );
};
/** every 3rd car is an SUV, the rest sedans; moving cars stay first in each list (nMove) */
export const GlbCarFleet: React.FC<{ cars: CarSpec[]; nMove: number; fallback: React.ReactNode }> = ({ fallback, cars, nMove }) => {
  const split = useMemo(() => {
    const out = { sedan: [] as CarSpec[], suv: [] as CarSpec[], ms: 0, mu: 0 };
    cars.forEach((c, i) => {
      const suv = i % 3 === 2;
      (suv ? out.suv : out.sedan).push(c);
      if (i < nMove) { if (suv) out.mu++; else out.ms++; }
    });
    return out;
  }, [cars, nMove]);
  return (
    <Boundary fallback={fallback} name="car_*.glb">
      <Suspense fallback={fallback}>
        <GlbFleetInner url={PROP_FILES.sedan} cars={split.sedan} nMove={split.ms} />
        <GlbFleetInner url={PROP_FILES.suv} cars={split.suv} nMove={split.mu} />
      </Suspense>
    </Boundary>
  );
};

/** tree_*.glb -> instanced, 4 natural green shades, random rotation; list = [x, z, scale, kind] */
const GlbTreesInner: React.FC<{ url: string; list: number[][] }> = ({ url, list }) => {
  const { scene } = useModel(url);
  const group = useMemo(() => {
    const g = new THREE.Group();
    const parts = partsOf(scene);
    const shades = [[1, 1, 1], [0.86, 1, 0.78], [1.1, 1.02, 0.82], [0.78, 0.94, 0.9]];
    const M = new THREE.Matrix4(), T = new THREE.Matrix4(), R = new THREE.Matrix4(), S = new THREE.Matrix4();
    const col = new THREE.Color();
    parts.forEach((pt) => {
      const m = pt.mat as THREE.MeshStandardMaterial;
      const isFoliage = /leaves|foliage|card/i.test(m.name) || !!m.alphaMap || m.transparent || m.alphaTest > 0;
      if (isFoliage) {
        // Strict alpha-cutout foliage (NO transparent: true Z-sorting bug!)
        m.transparent = false;
        m.alphaTest = 0.45;
        m.depthWrite = true;
        m.side = THREE.DoubleSide;
        m.needsUpdate = true;
      }
      const inst = new THREE.InstancedMesh(pt.geo, pt.mat, list.length);
      list.forEach((t, i) => {
        const h = ((i * 2654435761) >>> 0) / 4294967296;
        T.makeTranslation(t[0], elev(t[0], t[1]) - 0.15, t[1]); R.makeRotationY(h * Math.PI * 2); S.makeScale(t[2], t[2], t[2]);
        inst.setMatrixAt(i, M.copy(T).multiply(R).multiply(S).multiply(pt.rel));
        const [r, gg, b] = shades[Math.floor(h * 97) % 4];
        inst.setColorAt(i, col.setRGB(r, gg, b));
      });
      // alpha leaf cards in the shadow pass = big overdraw on Iris Xe -> only trunks / crown cores cast shadows
      inst.castShadow = !isFoliage; inst.frustumCulled = false;
      g.add(inst);
    });
    return g;
  }, [scene, list]);
  return <primitive object={group} />;
};
/** near trees: real 3D oak (kinds 0, 2) and Lombardy poplar (kind 1); park = AI-shaped decorative park trees */
export const GlbTrees: React.FC<{ list: number[][]; park?: number[][]; fallback: React.ReactNode }> = ({ list, park, fallback }) => {
  const { oak, poplar } = useMemo(() => ({
    oak: list.filter((t) => (t[3] | 0) % 3 !== 1),
    poplar: list.filter((t) => (t[3] | 0) % 3 === 1).map(([x, z, s, k]) => [x, z, s * 0.8, k]),
  }), [list]);
  return (
    <Boundary fallback={fallback} name="tree_*.glb">
      <Suspense fallback={fallback}>
        <GlbTreesInner url={PROP_FILES.oak} list={oak} />
        <GlbTreesInner url={PROP_FILES.poplar} list={poplar} />
        {park && park.length > 0 && <GlbTreesInner url={PROP_FILES.park} list={park} />}
      </Suspense>
    </Boundary>
  );
};

/** far / street trees (thousands): crossed-card impostors rendered from the same Blender trees (4 tris each) */
const CardTreesInner: React.FC<{ list: number[][] }> = ({ list }) => {
  const { scene } = useModel(PROP_FILES.cards);
  const group = useMemo(() => {
    const g = new THREE.Group();
    const kinds = ['Oak_Card', 'Poplar_Card'];
    const T = new THREE.Matrix4(), R = new THREE.Matrix4(), S = new THREE.Matrix4(), M = new THREE.Matrix4();
    const col = new THREE.Color();
    kinds.forEach((name, kind) => {
      const node = scene.getObjectByName(name);
      if (!node) return;
      const mine = list.filter((_, i) => (i % 4 === 1 ? 1 : 0) === kind);
      partsOf(node).forEach((pt) => {
        const mat = pt.mat as THREE.MeshStandardMaterial;
        mat.transparent = false;
        mat.alphaTest = 0.45;
        mat.depthWrite = true;
        mat.side = THREE.DoubleSide;
        mat.needsUpdate = true;
        const inst = new THREE.InstancedMesh(pt.geo, mat, mine.length);
        mine.forEach((t, i) => {
          const h = (((i + kind * 7919) * 2654435761) >>> 0) / 4294967296;
          const k = (t[2] / 4.6) * (kind ? 0.85 : 1);
          T.makeTranslation(t[0], elev(t[0], t[1]) - 0.15, t[1]); R.makeRotationY(h * Math.PI); S.makeScale(k, k, k);
          inst.setMatrixAt(i, M.copy(T).multiply(R).multiply(S).multiply(pt.rel));
          const v = 0.88 + h * 0.24;
          inst.setColorAt(i, col.setRGB(v, v * (0.98 + h * 0.04), v * 0.95));
        });
        inst.frustumCulled = false;
        g.add(inst);
      });
    });
    return g;
  }, [scene, list]);
  return <primitive object={group} />;
};
export const CardTrees: React.FC<{ list: number[][]; fallback: React.ReactNode }> = ({ list, fallback }) => (
  <Boundary fallback={fallback} name="tree_cards.glb">
    <Suspense fallback={fallback}>
      <CardTreesInner list={list} />
    </Suspense>
  </Boundary>
);

/** courtyard_props.glb: one root node per prop (Bench, Lamp, BusShelter, Fountain, Slide, Swing, Goal), each instanced */
export interface PropPlace { x: number; z: number; ry: number; s?: number; y?: number }
const PropsInner: React.FC<{ url: string; sets: Record<string, PropPlace[]> }> = ({ url, sets }) => {
  const { scene } = useModel(url);
  const group = useMemo(() => {
    const g = new THREE.Group();
    const T = new THREE.Matrix4(), R = new THREE.Matrix4(), S = new THREE.Matrix4(), M = new THREE.Matrix4();
    Object.entries(sets).forEach(([name, places]) => {
      const node = scene.getObjectByName(name);
      if (!node || !places.length) return;
      partsOf(node).forEach((pt) => {
        const inst = new THREE.InstancedMesh(pt.geo, pt.mat, places.length);
        places.forEach((p, i) => {
          const k = p.s ?? 1;
          T.makeTranslation(p.x, (p.y ?? 0.04) + elev(p.x, p.z), p.z); R.makeRotationY(p.ry); S.makeScale(k, k, k);
          inst.setMatrixAt(i, M.copy(T).multiply(R).multiply(S).multiply(pt.rel));
        });
        const transparent = (pt.mat as THREE.MeshStandardMaterial).transparent;
        inst.castShadow = !transparent && name !== 'Fountain'; inst.receiveShadow = true;
        inst.frustumCulled = false;
        g.add(inst);
      });
    });
    return g;
  }, [scene, sets]);
  return <primitive object={group} />;
};
export const GlbProps: React.FC<{ sets: Record<string, PropPlace[]>; fallback: React.ReactNode; url?: string }> = ({ sets, fallback, url = PROP_FILES.props }) => (
  <Boundary fallback={fallback} name={url}>
    <Suspense fallback={fallback}>
      <PropsInner url={url} sets={sets} />
    </Suspense>
  </Boundary>
);

/** one glb drawn many times, each instance auto-fitted to its own footprint (len x h x depth) -> InstancedMesh per part */
export interface FitPlace { x: number; z: number; ry: number; len: number; depth: number; h: number }
const FittedInner: React.FC<{ url: string; places: FitPlace[]; twilight?: boolean }> = ({ url, places, twilight = false }) => {
  const { scene } = useModel(url);
  const { group, emissiveMats } = useMemo(() => {
    const g = new THREE.Group();
    const parts = partsOf(scene);
    const eMats: THREE.MeshStandardMaterial[] = [];
    scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(scene);
    const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
    const C = new THREE.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z);
    const T = new THREE.Matrix4(), R = new THREE.Matrix4(), S = new THREE.Matrix4(), M = new THREE.Matrix4();
    const heights = places.map((p) => {
      const maxH = maxElev(p.x, p.z, p.len / 2, p.depth / 2, p.ry) + 0.14;
      const minH = minElev(p.x, p.z, p.len / 2, p.depth / 2, p.ry);
      return { maxH, minH };
    });
    parts.forEach((pt) => {
      const m = pt.mat as THREE.MeshStandardMaterial;
      if (m.isMeshStandardMaterial) {
        if (m.emissiveMap || /emissive|porchled/i.test(m.name)) {
          eMats.push(m);
          if (/glass/i.test(m.name)) {
            m.envMapIntensity = 2.0;
          }
        }
      }
      const inst = new THREE.InstancedMesh(pt.geo, pt.mat, places.length);
      places.forEach((p, i) => {
        T.makeTranslation(p.x, heights[i].maxH, p.z); R.makeRotationY(p.ry);
        S.makeScale(p.len / size.x, p.h / size.y, p.depth / size.z);
        inst.setMatrixAt(i, M.copy(T).multiply(R).multiply(S).multiply(C).multiply(pt.rel));
      });
      inst.castShadow = true; inst.receiveShadow = true; inst.frustumCulled = false;
      g.add(inst);
    });
    // Shared basalt plinth instances down to minElev - 2m so uphill blocks never sink and downhill blocks never float
    const plinthGeo = new THREE.BoxGeometry(1, 1, 1);
    const plinthMat = closeupMaterials().plinth; // porous basalt, world-projected 1K WebP PBR
    const plinthInst = new THREE.InstancedMesh(plinthGeo, plinthMat, places.length);
    places.forEach((p, i) => {
      const plTop = heights[i].maxH + 0.05;
      const plBot = heights[i].minH - 2.0;
      const plH = Math.max(0.5, plTop - plBot);
      T.makeTranslation(p.x, plBot + plH / 2, p.z);
      R.makeRotationY(p.ry);
      S.makeScale(p.len * 0.995, plH, p.depth * 0.995);
      plinthInst.setMatrixAt(i, M.copy(T).multiply(R).multiply(S));
    });
    plinthInst.castShadow = true; plinthInst.receiveShadow = true; plinthInst.frustumCulled = false;
    g.add(plinthInst);
    return { group: g, emissiveMats: eMats };
  }, [scene, places]);

  useEffect(() => {
    emissiveMats.forEach((m) => {
      const isPorch = /porchled/i.test(m.name);
      m.emissiveIntensity = isPorch ? (twilight ? 4.5 : 0) : (twilight ? 2.4 : 0);
      m.needsUpdate = true;
    });
  }, [emissiveMats, twilight]);

  return <primitive object={group} />;
};
export const FittedInstances: React.FC<{ url: string; places: FitPlace[]; twilight?: boolean; fallback: React.ReactNode }> = ({ url, places, twilight = false, fallback }) => (
  <Boundary fallback={fallback} name={url}>
    <Suspense fallback={fallback}>
      <FittedInner url={url} places={places} twilight={twilight} />
    </Suspense>
  </Boundary>
);
