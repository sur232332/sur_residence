import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Html } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { AvanData } from './avanBuild';

/**
 * Marshal Babajanyan 18/13 block (40.220075, 44.578096 -> x 603, z -231):
 *  Gold's Gym (OSM footprint) + Avan House of Culture side by side, a small garden in front of them,
 *  Babajanyan St. (z ~ -270), and beyond it the real sunken garage yard (-3.5 m) with retaining walls,
 *  an entrance ramp and rows of lock-up garages (OSM: long thin "roof" buildings + service lanes there).
 * World: metres, x east, z south (same projection as scripts/avan/build_avan.py).
 */
export const PIT = { x0: 478, x1: 588, z0: -414, z1: -310, depth: 3.5 };
export const RAMP = { x0: 512, x1: 526, zTop: PIT.z1, zBot: PIT.z1 - 26 }; // on the real OSM service lanes (x 513 / 527)
export const CULTURE = { x: 545, z: -232, ry: Math.PI, len: 40, depth: 22 }; // entrance faces Babajanyan St. (north)
export const GARDEN = { x0: 522, x1: 640, z0: -263, z1: -249 };

const inRect = (x: number, z: number, x0: number, x1: number, z0: number, z1: number, m = 0) =>
  x > x0 - m && x < x1 + m && z > z0 - m && z < z1 + m;
const inPit = (x: number, z: number, m = 0) => inRect(x, z, PIT.x0, PIT.x1, PIT.z0, PIT.z1, m);
const inCulture = (x: number, z: number, m = 0) =>
  inRect(x, z, CULTURE.x - CULTURE.len / 2, CULTURE.x + CULTURE.len / 2, CULTURE.z - CULTURE.depth / 2, CULTURE.z + CULTURE.depth / 2, m);
const inGarden = (x: number, z: number) => inRect(x, z, GARDEN.x0, GARDEN.x1, GARDEN.z0, GARDEN.z1);

/** remove everything that would float over the pit or stand inside the culture house / garden */
export function carveBabajanyan(d: AvanData): AvanData {
  const cen = (f: number[]) => { let x = 0, z = 0; const n = f.length / 2; for (let i = 0; i < n; i++) { x += f[i * 2]; z += f[i * 2 + 1]; } return [x / n, z / n]; };
  const keepPt = (p: number[]) => !inPit(p[0], p[1], 2) && !inCulture(p[0], p[1], 3);
  const keepSoft = (p: number[]) => keepPt(p) && !inGarden(p[0], p[1]);
  return {
    ...d,
    // buildings: keep indices stable (other code addresses data.b by index) -> park removed ones underground
    b: d.b.map((b) => {
      const [x, z] = cen(b[2]);
      return inPit(x, z, 1) || inCulture(x, z, 2) ? ([b[0], 0, [-9000, -9000, -8999, -9000, -8999, -8999], ...b.slice(3)] as unknown as typeof b) : b;
    }),
    r: d.r.filter(([, , f]) => { for (let i = 0; i < f.length; i += 2) if (inPit(f[i], f[i + 1], 3)) return false; return true; }),
    treeA: d.treeA.filter(keepSoft), treeB: d.treeB.filter(keepSoft),
    lamps: d.lamps.filter(keepPt), cars: d.cars.filter(keepSoft), benches: d.benches.filter(keepSoft),
    zebra: d.zebra.filter(keepPt), bus: d.bus.filter(keepPt),
  };
}

/** ground plane with the pit cut out (world-planar UVs, tile metres per texture repeat) */
export function groundWithPit(size: number, tile: number) {
  const h = size / 2;
  const s = new THREE.Shape([new THREE.Vector2(-h, -h), new THREE.Vector2(h, -h), new THREE.Vector2(h, h), new THREE.Vector2(-h, h)]);
  // shape space (x, y) -> world (x, -z) after rotateX(-90deg)
  s.holes.push(new THREE.Path([new THREE.Vector2(PIT.x0, -PIT.z0), new THREE.Vector2(PIT.x0, -PIT.z1), new THREE.Vector2(PIT.x1, -PIT.z1), new THREE.Vector2(PIT.x1, -PIT.z0)]));
  const g = new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / tile, uv.getY(i) / tile);
  return g;
}

/** placements for garage_row.glb: double rows along z, facing the service lanes */
export function garagePlaces() {
  const cols: [number, number][] = [[484, 1], [497, -1], [503, 1], [516, -1], [522, 1], [535, -1], [541, 1], [554, -1], [560, 1]];
  const zs = [-392.2, -363.2, -334.2];
  const out: { x: number; z: number; ry: number; y: number }[] = [];
  cols.forEach(([x, f]) => zs.forEach((z) => {
    if (z > RAMP.zBot - 13 && x > RAMP.x0 - 3 && x < RAMP.x1 + 3) return; // keep the ramp landing free
    out.push({ x, z, ry: f > 0 ? Math.PI / 2 : -Math.PI / 2, y: -PIT.depth });
  }));
  return out;
}

function concreteTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#a9a69f'; g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 1800; i++) { const v = 130 + Math.random() * 70; g.fillStyle = `rgba(${v},${v},${v - 6},0.25)`; g.fillRect(Math.random() * 128, Math.random() * 128, 2, 2); }
  g.fillStyle = 'rgba(60,58,54,0.35)';
  for (let x = 0; x < 128; x += 32) g.fillRect(x, 0, 1.5, 128);          // formwork panel joints
  g.fillRect(0, 63, 128, 1.2);
  const gr = g.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(40,35,30,0.25)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);                          // damp foot
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

/** retaining walls, coping + railing, floor and the entrance ramp (all merged-cheap: < 40 meshes) */
export const SunkenYard: React.FC<{ asphalt: THREE.Material; walk: THREE.Material }> = ({ asphalt, walk }) => {
  const mats = useMemo(() => {
    const tex = concreteTexture();
    tex.repeat.set(1 / 4, 1 / 4);
    return {
      wall: new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92 }),
      coping: new THREE.MeshStandardMaterial({ color: '#cfccc4', roughness: 0.8 }),
      rail: new THREE.MeshStandardMaterial({ color: '#3a3f45', metalness: 0.7, roughness: 0.4 }),
    };
  }, []);
  const D = PIT.depth, T = 0.5;
  const W = PIT.x1 - PIT.x0, Lz = PIT.z1 - PIT.z0, cx = (PIT.x0 + PIT.x1) / 2, cz = (PIT.z0 + PIT.z1) / 2;
  // wall segments: [cx, cz, sx, sz] (outside the hole, inner face on the edge)
  const walls: [number, number, number, number][] = [
    [cx, PIT.z0 - T / 2, W + 2 * T, T],                                          // north
    [PIT.x0 - T / 2, cz, T, Lz],                                                 // west
    [PIT.x1 + T / 2, cz, T, Lz],                                                 // east
    [(PIT.x0 + RAMP.x0) / 2, PIT.z1 + T / 2, RAMP.x0 - PIT.x0 + T, T],           // south, west of the ramp
    [(RAMP.x1 + PIT.x1) / 2 + T / 2, PIT.z1 + T / 2, PIT.x1 - RAMP.x1 + T, T],   // south, east of the ramp
    [RAMP.x0 - T / 2, (RAMP.zTop + RAMP.zBot) / 2, T, RAMP.zTop - RAMP.zBot],     // ramp side walls
    [RAMP.x1 + T / 2, (RAMP.zTop + RAMP.zBot) / 2, T, RAMP.zTop - RAMP.zBot],
  ];
  const rampLen = RAMP.zTop - RAMP.zBot, rampAng = Math.atan2(D, rampLen);
  return (
    <group>
      {/* pit floor */}
      <mesh position={[cx, -D, cz]} rotation-x={-Math.PI / 2} material={asphalt} receiveShadow>
        <planeGeometry args={[W, Lz]} />
      </mesh>
      {walls.map(([x, z, sx, sz], i) => (
        <group key={i}>
          <mesh position={[x, -D / 2 + 0.05, z]} material={mats.wall} castShadow receiveShadow>
            <boxGeometry args={[sx, D + 0.1, sz]} />
          </mesh>
          <mesh position={[x, 0.12, z]} material={mats.coping} castShadow>
            <boxGeometry args={[sx + 0.1, 0.24, sz + 0.2]} />
          </mesh>
          <mesh position={[x, 1.05, z]} material={mats.rail}>
            <boxGeometry args={[sx > sz ? sx : 0.05, 0.05, sx > sz ? 0.05 : sz]} />
          </mesh>
        </group>
      ))}
      {/* railing posts every 2.5 m */}
      <RailPosts mat={mats.rail} walls={walls} />
      {/* entrance ramp from street level down to the yard + its side walls */}
      <mesh position={[(RAMP.x0 + RAMP.x1) / 2, -D / 2, (RAMP.zTop + RAMP.zBot) / 2]} rotation-x={-Math.PI / 2 - rampAng} material={walk} receiveShadow>
        <planeGeometry args={[RAMP.x1 - RAMP.x0, Math.hypot(rampLen, D)]} />
      </mesh>
      {/* street-level apron joining the ramp to Babajanyan St. */}
      <mesh position={[(RAMP.x0 + RAMP.x1) / 2, 0.05, PIT.z1 + 20]} rotation-x={-Math.PI / 2} material={asphalt} receiveShadow>
        <planeGeometry args={[RAMP.x1 - RAMP.x0, 40]} />
      </mesh>
    </group>
  );
};

const RailPosts: React.FC<{ mat: THREE.Material; walls: [number, number, number, number][] }> = ({ mat, walls }) => {
  const ref = useRef<THREE.InstancedMesh>(null);
  const pts = useMemo(() => {
    const p: [number, number][] = [];
    walls.forEach(([x, z, sx, sz]) => {
      const along = sx > sz, len = along ? sx : sz, n = Math.max(1, Math.round(len / 2.5));
      for (let i = 0; i <= n; i++) { const o = -len / 2 + (len * i) / n; p.push(along ? [x + o, z] : [x, z + o]); }
    });
    return p;
  }, [walls]);
  useEffect(() => {
    const m = ref.current; if (!m) return;
    const o = new THREE.Object3D();
    pts.forEach(([x, z], i) => { o.position.set(x, 0.62, z); o.updateMatrix(); m.setMatrixAt(i, o.matrix); });
    m.instanceMatrix.needsUpdate = true;
  }, [pts]);
  return <instancedMesh ref={ref} args={[undefined, mat, pts.length]}><boxGeometry args={[0.05, 0.9, 0.05]} /></instancedMesh>;
};

/** garden in front of the culture house + gym: paved promenade, clipped hedges, flower beds */
export const CultureGarden: React.FC<{ walk: THREE.Material }> = ({ walk }) => {
  const m = useMemo(() => ({
    hedge: new THREE.MeshStandardMaterial({ color: '#3f6a2c', roughness: 0.95 }),
    bed: new THREE.MeshStandardMaterial({ color: '#c9475a', roughness: 0.9 }),
  }), []);
  const w = GARDEN.x1 - GARDEN.x0, cx = (GARDEN.x0 + GARDEN.x1) / 2, cz = (GARDEN.z0 + GARDEN.z1) / 2;
  return (
    <group>
      <mesh position={[cx, 0.09, cz]} rotation-x={-Math.PI / 2} material={walk} receiveShadow>
        <planeGeometry args={[w, 3.2]} />
      </mesh>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[cx, 0.4, cz + s * 3.4]} material={m.hedge} castShadow receiveShadow>
          <boxGeometry args={[w - 6, 0.7, 0.8]} />
        </mesh>
      ))}
      {[-45, -15, 15, 45].map((o) => (
        <mesh key={o} position={[cx + o, 0.18, cz]} material={m.bed} receiveShadow>
          <cylinderGeometry args={[1.6, 1.7, 0.3, 20]} />
        </mesh>
      ))}
    </group>
  );
};
export const gardenTrees = () => [-52, -36, -20, -4, 12, 28, 44].map((o, i) => [(GARDEN.x0 + GARDEN.x1) / 2 + o, GARDEN.z0 + 1.2 + (i % 2) * 11.6, 0.8, 0]);
export const gardenBenches = () => [-30, 0, 30].map((o) => ({ x: (GARDEN.x0 + GARDEN.x1) / 2 + o, z: (GARDEN.z0 + GARDEN.z1) / 2 + 2.1, ry: Math.PI }));

// ───────────── subdistrict badges + house numbers ─────────────
interface Numbers { n: [number, number, number, string][]; d: [number, number, string, number][] }
export function useAvanNumbers() {
  const [d, setD] = useState<Numbers | null>(null);
  useEffect(() => {
    let live = true;
    fetch('/data/avan_numbers.json').then((r) => r.json()).then((j: Numbers) => { if (live) setD(j); }).catch(() => {});
    return () => { live = false; };
  }, []);
  return d;
}

export const DistrictLabels: React.FC<{ list: Numbers['d'] }> = ({ list }) => (
  <>
    {list.map(([x, z, name], i) => (
      // alternate heights: Hovhannisyan / Isahakyan / Charents anchors are close together in the east
      <Html key={name} position={[x, 50 + (i % 2) * 45, z]} center zIndexRange={[8, 0]} style={{ pointerEvents: 'none' }}>
        <div className="whitespace-nowrap rounded-xl border border-amber-200/40 bg-slate-950/55 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-amber-100 shadow-lg backdrop-blur-sm sm:text-xs">
          {name}
        </div>
      </Html>
    ))}
  </>
);

/** house numbers on the roofs, only when zoomed in: the ~60 nearest to the view centre (cheap DOM) */
export const HouseNumbers: React.FC<{ list: Numbers['n'] }> = ({ list }) => {
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3 } | null;
  const [shown, setShown] = useState<number[]>([]);
  const last = useRef({ t: 0, key: '' });
  useFrame(({ camera, clock }) => {
    if (clock.elapsedTime - last.current.t < 0.35) return;
    last.current.t = clock.elapsedTime;
    const tgt = controls?.target;
    if (!tgt) return;
    const dist = camera.position.distanceTo(tgt);
    let pick: number[] = [];
    if (dist < 340) {
      const R = Math.min(240, dist * 0.9);
      const c: [number, number][] = [];
      list.forEach(([x, z], i) => { const d2 = (x - tgt.x) ** 2 + (z - tgt.z) ** 2; if (d2 < R * R) c.push([d2, i]); });
      pick = c.sort((a, b) => a[0] - b[0]).slice(0, 60).map(([, i]) => i);
    }
    const key = pick.join(',');
    if (key !== last.current.key) { last.current.key = key; setShown(pick); }
  });
  return (
    <>
      {shown.map((i) => {
        const [x, z, h, n] = list[i];
        return (
          <Html key={i} position={[x, h + 1.2, z]} center zIndexRange={[6, 0]} style={{ pointerEvents: 'none' }}>
            <div className="rounded-md border border-slate-900/20 bg-white/90 px-1.5 py-px text-[10px] font-bold leading-tight text-slate-900 shadow">{n}</div>
          </Html>
        );
      })}
    </>
  );
};
