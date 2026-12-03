import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Html } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { AvanData, findAvanView, heroPlacement } from './avanBuild';
import { AMENITIES } from '@/config/avanAmenities';
import { FlatZone, elev } from './terrain';

/**
 * Marshal Babajanyan 18/13 block (40.220075, 44.578096 -> x 603, z -231):
 *  Gold's Gym (OSM footprint) + Avan House of Culture side by side, a small garden in front of them,
 *  Babajanyan St. (z ~ -270), and beyond it the real sunken garage yard (-3.5 m) with retaining walls,
 *  an entrance ramp and rows of lock-up garages (OSM: long thin "roof" buildings + service lanes there).
 * World: metres, x east, z south (same projection as scripts/avan/build_avan.py).
 */
export const PIT = { x0: 478, x1: 588, z0: -414, z1: -310, depth: 3.5 };
// Southern garage cooperative ("Փոսը") directly between 18/13 (z=-220) and 15/16/17/18 (z=-184..-163)
export const SOUTH_PIT = { x0: 556, x1: 632, z0: -218, z1: -197, depth: 1.9 };
export const RAMP = { x0: 512, x1: 526, zTop: PIT.z1, zBot: PIT.z1 - 26 }; // on the real OSM service lanes (x 513 / 527)
// Directly attached to Gold's Gym's west side (x = 575.7, z = -246.6..-220.2), angled along Alma-Ata St. (SW->NE)
export const CULTURE = { x: 556.5, z: -231.5, ry: Math.PI - 0.36, len: 38, depth: 24 };
export const GARDEN = { x0: 530, x1: 636, z0: -265, z1: -248 };

const inRect = (x: number, z: number, x0: number, x1: number, z0: number, z1: number, m = 0) =>
  x > x0 - m && x < x1 + m && z > z0 - m && z < z1 + m;
const inPit = (x: number, z: number, m = 0) =>
  inRect(x, z, PIT.x0, PIT.x1, PIT.z0, PIT.z1, m) || inRect(x, z, SOUTH_PIT.x0, SOUTH_PIT.x1, SOUTH_PIT.z0, SOUTH_PIT.z1, m);
const inCulture = (x: number, z: number, m = 0) =>
  inRect(x, z, CULTURE.x - CULTURE.len / 2, CULTURE.x + CULTURE.len / 2, CULTURE.z - CULTURE.depth / 2, CULTURE.z + CULTURE.depth / 2, m);
const inGarden = (x: number, z: number) => inRect(x, z, GARDEN.x0, GARDEN.x1, GARDEN.z0, GARDEN.z1);

/** terrain areas that must be level: hero buildings, park, playground, pitches, the Babajanyan block and garage yard */
export function flatZones(d: AvanData): FlatZone[] {
  const z: FlatZone[] = AMENITIES.map((a) => ({ x: a.x, z: a.z, hx: a.w + 6, hz: a.d + 6, margin: 20 }));
  const v = findAvanView(d);
  if (v >= 0) { const p = heroPlacement(d, v); z.push({ x: p.x, z: p.z, hx: p.len / 2 + 5, hz: p.depth / 2 + 5, ry: p.ry, margin: 16 }); }
  const [px, pz, pw, pd] = d.park, [gx, gz, gw, gd] = d.play;
  z.push({ x: px, z: pz, hx: pw / 2 + 4, hz: pd / 2 + 4, margin: 22 }, { x: gx, z: gz, hx: gw / 2 + 3, hz: gd / 2 + 3, margin: 18 });
  d.pitch.forEach(([x, zz, ry]) => z.push({ x, z: zz, hx: 11, hz: 17, ry, margin: 14 }));
  // Gold's Gym + House of Culture + triangular garden + Babajanyan St. north of Gold's Gym, and the garage yard
  z.push({ x: 584, z: -248, hx: 68, hz: 34, margin: 18 });
  z.push({ x: (PIT.x0 + PIT.x1) / 2, z: (PIT.z0 + PIT.z1) / 2 + 6, hx: (PIT.x1 - PIT.x0) / 2 + 6, hz: (PIT.z1 - PIT.z0) / 2 + 12, margin: 16 });
  return z;
}

/** clip a road polyline against the pit instead of dropping the whole street (keeps roads north of Gold's Gym connected) */
function clipRoadOutOfPit(road: [number, number, number[]]): [number, number, number[]][] {
  const [c, w, f] = road;
  const out: [number, number, number[]][] = [];
  let cur: number[] = [];
  for (let i = 0; i < f.length; i += 2) {
    const x = f[i], z = f[i + 1];
    if (inPit(x, z, 1.2)) {
      if (cur.length >= 4) out.push([c, w, cur]);
      cur = [];
    } else {
      cur.push(x, z);
    }
  }
  if (cur.length >= 4) out.push([c, w, cur]);
  return out;
}

/** remove everything that would float over the pit or stand inside the culture house / garden */
export function carveBabajanyan(d: AvanData): AvanData {
  const cen = (f: number[]) => { let x = 0, z = 0; const n = f.length / 2; for (let i = 0; i < n; i++) { x += f[i * 2]; z += f[i * 2 + 1]; } return [x / n, z / n]; };
  const keepPt = (p: number[]) => !inPit(p[0], p[1], 2) && !inCulture(p[0], p[1], 3);
  const keepSoft = (p: number[]) => keepPt(p) && !inGarden(p[0], p[1]);
  const clippedRoads: [number, number, number[]][] = [];
  for (const rd of d.r) clippedRoads.push(...clipRoadOutOfPit(rd));
  // Ensure the asphalt street directly north of Gold's Gym & Culture House is continuous with zero gap
  clippedRoads.push([2, 13, [494, -269.4, 513.2, -270.3, 530.3, -271.1, 585.0, -274.2, 634.9, -277.8, 676.0, -280.5]]);
  return {
    ...d,
    // buildings: keep indices stable (other code addresses data.b by index) -> park removed ones underground
    b: d.b.map((b) => {
      const [x, z] = cen(b[2]);
      return inPit(x, z, 1) || inCulture(x, z, 1.5) ? ([b[0], 0, [-9000, -9000, -8999, -9000, -8999, -8999], ...b.slice(3)] as unknown as typeof b) : b;
    }),
    r: clippedRoads,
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

/** placements for garage_row.glb: northern pit rows + southern garage cooperative between 18/13 and 15/16/18 */
export function garagePlaces() {
  const cols: [number, number][] = [[484, 1], [497, -1], [503, 1], [516, -1], [522, 1], [535, -1], [541, 1], [554, -1], [560, 1]];
  const zs = [-392.2, -363.2, -334.2];
  const out: { x: number; z: number; ry: number; y: number }[] = [];
  cols.forEach(([x, f]) => zs.forEach((z) => {
    if (z > RAMP.zBot - 13 && x > RAMP.x0 - 3 && x < RAMP.x1 + 3) return; // keep the ramp landing free
    out.push({ x, z, ry: f > 0 ? Math.PI / 2 : -Math.PI / 2, y: -PIT.depth });
  }));
  // Southern garage cooperative ("Փոսը") between 18/13 and residential blocks 15, 16, 17, 18 with central thru-lane
  const southXs = [571, 595, 619];
  for (const sx of southXs) {
    out.push({ x: sx, z: SOUTH_PIT.z0 + 3.2, ry: 0, y: -SOUTH_PIT.depth });
    out.push({ x: sx, z: SOUTH_PIT.z1 - 3.2, ry: Math.PI, y: -SOUTH_PIT.depth });
  }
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
  const y0 = elev(cx, cz);
  const apron = useMemo(() => {
    const g = new THREE.PlaneGeometry(RAMP.x1 - RAMP.x0, 42, 2, 14).rotateX(-Math.PI / 2).translate((RAMP.x0 + RAMP.x1) / 2, 0, PIT.z1 + 21);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) p.setY(i, elev(p.getX(i), p.getZ(i)) + 0.1);
    g.computeVertexNormals();
    return g;
  }, []);
  return (
    <>
    <mesh geometry={apron} material={asphalt} receiveShadow />
    <group position-y={y0}>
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
    </group>

    {/* Southern sunken garage cooperative ("Փոսը") between 18/13 and 15/16/17/18 with central thru-lane */}
    <group position-y={elev((SOUTH_PIT.x0 + SOUTH_PIT.x1) / 2, (SOUTH_PIT.z0 + SOUTH_PIT.z1) / 2)}>
      <mesh
        position={[(SOUTH_PIT.x0 + SOUTH_PIT.x1) / 2, -SOUTH_PIT.depth, (SOUTH_PIT.z0 + SOUTH_PIT.z1) / 2]}
        rotation-x={-Math.PI / 2}
        material={asphalt}
        receiveShadow
      >
        <planeGeometry args={[SOUTH_PIT.x1 - SOUTH_PIT.x0, SOUTH_PIT.z1 - SOUTH_PIT.z0]} />
      </mesh>
      {/* North & South retaining walls of the southern garage yard (west & east ends open for thru-driveways) */}
      {[SOUTH_PIT.z0 - 0.22, SOUTH_PIT.z1 + 0.22].map((wz, idx) => (
        <group key={idx}>
          <mesh position={[(SOUTH_PIT.x0 + SOUTH_PIT.x1) / 2, -SOUTH_PIT.depth / 2, wz]} material={mats.wall} castShadow receiveShadow>
            <boxGeometry args={[SOUTH_PIT.x1 - SOUTH_PIT.x0 + 0.5, SOUTH_PIT.depth + 0.12, 0.44]} />
          </mesh>
          <mesh position={[(SOUTH_PIT.x0 + SOUTH_PIT.x1) / 2, 0.08, wz]} material={mats.coping} castShadow>
            <boxGeometry args={[SOUTH_PIT.x1 - SOUTH_PIT.x0 + 0.6, 0.16, 0.56]} />
          </mesh>
        </group>
      ))}
    </group>
    </>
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

/** triangular park (Calisthenics park) in front of the Culture House + Gold's Gym */
export const CultureGarden: React.FC<{ walk: THREE.Material }> = ({ walk }) => {
  const m = useMemo(() => ({
    hedge: new THREE.MeshStandardMaterial({ color: '#3f6a2c', roughness: 0.95 }),
    bed: new THREE.MeshStandardMaterial({ color: '#c9475a', roughness: 0.9 }),
    pad: new THREE.MeshStandardMaterial({ color: '#c0593c', roughness: 0.92 }),
    bar: new THREE.MeshStandardMaterial({ color: '#262b33', metalness: 0.75, roughness: 0.35 }),
    accent: new THREE.MeshStandardMaterial({ color: '#eab308', metalness: 0.4, roughness: 0.4 }),
  }), []);
  const triGeo = useMemo(() => {
    const s = new THREE.Shape([
      new THREE.Vector2(-48, -7.5),
      new THREE.Vector2(48, -7.5),
      new THREE.Vector2(36, 7.5),
      new THREE.Vector2(-18, 7.5),
    ]);
    return new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2);
  }, []);
  const w = GARDEN.x1 - GARDEN.x0, cx = (GARDEN.x0 + GARDEN.x1) / 2, cz = (GARDEN.z0 + GARDEN.z1) / 2;
  return (
    <group position-y={elev(cx, cz)}>
      {/* triangular / tapered paved park plaza */}
      <mesh position={[cx, 0.08, cz]} geometry={triGeo} material={walk} receiveShadow />
      {/* clipped hedges */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[cx, 0.4, cz + s * 4.6]} material={m.hedge} castShadow receiveShadow>
          <boxGeometry args={[w - 16, 0.7, 0.75]} />
        </mesh>
      ))}
      {/* flower beds */}
      {[-34, -10, 32].map((o) => (
        <mesh key={o} position={[cx + o, 0.18, cz]} material={m.bed} receiveShadow>
          <cylinderGeometry args={[1.5, 1.6, 0.3, 20]} />
        </mesh>
      ))}
      {/* Calisthenics outdoor workout zone */}
      <group position={[cx + 12, 0.11, cz]}>
        <mesh rotation-x={-Math.PI / 2} material={m.pad} receiveShadow>
          <planeGeometry args={[11, 5.5]} />
        </mesh>
        {/* pull-up rig posts + crossbars */}
        {[-3.2, -1.2, 0.8].map((px) => (
          <mesh key={px} position={[px, 1.25, -0.8]} material={m.bar} castShadow>
            <cylinderGeometry args={[0.05, 0.05, 2.5, 8]} />
          </mesh>
        ))}
        <mesh position={[-2.2, 2.35, -0.8]} rotation-z={Math.PI / 2} material={m.accent} castShadow>
          <cylinderGeometry args={[0.032, 0.032, 2.0, 8]} />
        </mesh>
        <mesh position={[-0.2, 2.05, -0.8]} rotation-z={Math.PI / 2} material={m.accent} castShadow>
          <cylinderGeometry args={[0.032, 0.032, 2.0, 8]} />
        </mesh>
        {/* parallel dip bars */}
        {[-0.45, 0.45].map((dz) => (
          <group key={dz} position={[3.2, 0, dz]}>
            <mesh position={[-0.9, 0.65, 0]} material={m.bar} castShadow><cylinderGeometry args={[0.04, 0.04, 1.3, 8]} /></mesh>
            <mesh position={[0.9, 0.65, 0]} material={m.bar} castShadow><cylinderGeometry args={[0.04, 0.04, 1.3, 8]} /></mesh>
            <mesh position={[0, 1.28, 0]} rotation-z={Math.PI / 2} material={m.accent} castShadow><cylinderGeometry args={[0.03, 0.03, 1.85, 8]} /></mesh>
          </group>
        ))}
      </group>
    </group>
  );
};
export const gardenTrees = () => [-46, -30, -16, 2, 22, 38, 48].map((o, i) => [(GARDEN.x0 + GARDEN.x1) / 2 + o, GARDEN.z0 + 1.4 + (i % 2) * 13.0, 0.8, 0]);
export const gardenBenches = () => [-26, 2, 26].map((o) => ({ x: (GARDEN.x0 + GARDEN.x1) / 2 + o, z: (GARDEN.z0 + GARDEN.z1) / 2 + 2.6, ry: Math.PI }));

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

// Explicit separation offsets so Hovhannisyan & Isahakyan never overlap in 3D or 2D views
const DISTRICT_OFFSET: Record<string, [number, number, number]> = {
  'Հովհաննիսյան թաղամաս': [105, -95, 68],
  'Իսահակյան թաղամաս': [-85, 90, 42],
  'Չարենց թաղամաս': [40, -30, 56],
  'Դուրյան թաղամաս': [0, 20, 52],
  'Ավան-Առինջ': [0, 0, 54],
};

export const DistrictLabels: React.FC<{ list: Numbers['d'] }> = ({ list }) => (
  <>
    {list.map(([x, z, name], i) => {
      const [ox, oz, lift] = DISTRICT_OFFSET[name] ?? [0, 0, 50 + (i % 2) * 35];
      const lx = x + ox, lz = z + oz;
      return (
        <Html key={name} position={[lx, elev(lx, lz) + lift, lz]} center zIndexRange={[8, 0]} style={{ pointerEvents: 'none' }}>
          <div className="whitespace-nowrap rounded-xl border border-amber-200/40 bg-slate-950/60 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-amber-100 shadow-lg backdrop-blur-sm sm:text-xs">
            {name}
          </div>
        </Html>
      );
    })}
  </>
);

const STREETS_2GIS: Array<[number, number, string]> = [
  [468, -196, 'Ալմա-Աթայի փողոց'],
  [574, -274, 'Մարշալ Բաբաջանյան փողոց'],
  [140, -246, 'Մարշալ Բաբաջանյան փողոց'],
  [765, 92, 'Մարշալ Խուդյակովի փողոց'],
  [885, -108, 'Մարշալ Խուդյակովի փողոց'],
  [-260, -155, 'Աճառյան փողոց'],
];

/** Clean 2GIS-style street name badges along Avan's main arteries */
export const StreetLabels: React.FC = () => (
  <>
    {STREETS_2GIS.map(([x, z, name], i) => (
      <Html key={i} position={[x, elev(x, z) + 6.5, z]} center zIndexRange={[7, 0]} style={{ pointerEvents: 'none' }}>
        <div className="whitespace-nowrap rounded-md border border-slate-700/25 bg-white/85 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-slate-800 shadow-sm backdrop-blur-[2px]">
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
  // Hide 18/13 (Gold's Gym / Culture House main badge) and any roof number directly under a main amenity badge
  const filtered = useMemo(
    () => list.filter(([x, z, , n]) => n !== '18/13' && !AMENITIES.some((a) => (a.x - x) ** 2 + (a.z - z) ** 2 < 24 * 24)),
    [list]
  );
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
      filtered.forEach(([x, z], i) => { const d2 = (x - tgt.x) ** 2 + (z - tgt.z) ** 2; if (d2 < R * R) c.push([d2, i]); });
      pick = c.sort((a, b) => a[0] - b[0]).slice(0, 60).map(([, i]) => i);
    }
    const key = pick.join(',');
    if (key !== last.current.key) { last.current.key = key; setShown(pick); }
  });
  return (
    <>
      {shown.map((i) => {
        const [x, z, h, n] = filtered[i];
        return (
          <Html key={i} position={[x, elev(x, z) + h + 1.2, z]} center zIndexRange={[6, 0]} style={{ pointerEvents: 'none' }}>
            <div className="rounded-md border border-slate-900/20 bg-white/90 px-1.5 py-px text-[10px] font-bold leading-tight text-slate-900 shadow">{n}</div>
          </Html>
        );
      })}
    </>
  );
};
