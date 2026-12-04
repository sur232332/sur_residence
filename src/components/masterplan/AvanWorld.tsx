import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Html } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { loadConfiguredTexture } from '@/utils/pbrTextureLoader';
import { getWaterNormal } from './materials';
import { AvanData, autoFaceNearestStreet, buildBuildings, buildGround, buildRoads, heroPlacement, makeFacadeTexture, makeMosaicTexture, makeModernTexture, makePitchTexture, makeRibbonTexture, makeRoofTexture } from './avanBuild';
import { CardTrees, CustomGLBModel, FitPlace, FittedInstances, GlbCarFleet, GlbProps, GlbTrees, HERO_FILES, HeroKey, PROP_FILES, PropPlace, useModelAvailability } from './hybrid';
import { applyFlatZones, elev, FlatZone, loadTerrain, maxElev, minElev, terrainGeometry, terrainReady } from './terrain';
import { buildGeoPolysGeometry, GeoDistrictLabel, GeoHouseNumber, GeoStreetLabel, loadAvanFromGeoJSON, ParsedAvanGeoJSON } from './avanGeoJson';
import { generateCourtyardFill } from './courtyardFill';
import { CAR_COL, CarFleet, CarSpec, Inst, Place, makePath } from './StreetProps';
import { AMENITIES } from '@/config/avanAmenities';
import { applyNearFar, closeupMaterials, DetailLODManager, lodDepthMaterial, setCloseupTwilight } from './closeup';

const hash = (i: number, s = 0) => {
  let h = (i * 2654435761 + s * 40503) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
};
const GREENS = ['#4f7a35', '#5f8a3c', '#3f6a30', '#6f9440', '#58803a'];
const SHRUB_COLS = ['#467532', '#55873a', '#3d692c', '#639442'];

function asphaltTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#6b6b6d'; g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 1400; i++) { const v = 90 + Math.random() * 60; g.fillStyle = `rgba(${v},${v},${v},0.35)`; g.fillRect(Math.random() * 128, Math.random() * 128, 1.5, 1.5); }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function paverTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#cfc8ba'; g.fillRect(0, 0, 64, 64);
  g.strokeStyle = 'rgba(90,80,65,0.35)'; g.lineWidth = 1.5;
  g.strokeRect(0.5, 0.5, 63, 63); g.beginPath(); g.moveTo(32, 0); g.lineTo(32, 64); g.moveTo(0, 32); g.lineTo(64, 32); g.stroke();
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function glassTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const g = cv.getContext('2d')!;
  const gr = g.createLinearGradient(0, 0, 64, 64);
  gr.addColorStop(0, '#9fb7c9'); gr.addColorStop(1, '#6f8aa0');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#cfd6da'; g.fillRect(0, 0, 64, 3); g.fillRect(0, 0, 3, 64); g.fillRect(0, 30, 64, 1.5);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function groundAoTexture() {
  const cv = document.createElement('canvas');
  cv.width = 64; cv.height = 4;
  const g = cv.getContext('2d')!;
  const gr = g.createLinearGradient(0, 0, 64, 0);
  gr.addColorStop(0.0, 'rgba(15, 22, 36, 0.44)');
  gr.addColorStop(0.35, 'rgba(15, 22, 36, 0.22)');
  gr.addColorStop(1.0, 'rgba(15, 22, 36, 0.0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 4);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.RepeatWrapping;
  return t;
}

const shrubGeo = new THREE.IcosahedronGeometry(0.62, 1).scale(1.15, 0.78, 1.15).translate(0, 0.42, 0);
const shrubMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
const trunkGeo = new THREE.CylinderGeometry(0.18, 0.26, 1, 5).translate(0, 0.5, 0);
const crownGeo = new THREE.SphereGeometry(1, 7, 5);
const trunkMat = new THREE.MeshLambertMaterial({ color: '#6a4a32' });
const crownMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });

const BlobTrees: React.FC<{ list: number[][] }> = ({ list }) => {
  const trunks = useMemo<Place[]>(() => list.map(([x, z, s]) => ({ x, y: 0, z, ry: 0, sx: 1, sy: s * 0.45, sz: 1 })), [list]);
  const crowns = useMemo<Place[]>(() => list.map(([x, z, s], i) => ({
    x, y: s * 0.72, z, ry: hash(i, 3) * 6, sx: s * 0.46, sy: s * 0.4, sz: s * 0.46, color: GREENS[Math.floor(hash(i, 5) * GREENS.length)],
  })), [list]);
  return (
    <>
      <Inst geo={trunkGeo} mat={trunkMat} items={trunks} />
      <Inst geo={crownGeo} mat={crownMat} items={crowns} />
    </>
  );
};

const DISTRICT_OFFSET: Record<string, [number, number, number]> = {
  'Հովհաննիսյան թաղամաս': [95, -85, 68],
  'Իսահակյան թաղամաս': [-85, 85, 42],
  'Չարենց թաղամաս': [35, -25, 56],
  'Դուրյան թաղամաս': [0, 20, 52],
  'Ավան-Առինջ': [0, 0, 54],
};

const GeoDistrictLabels: React.FC<{ list: GeoDistrictLabel[] }> = ({ list }) => (
  <>
    {list.map(({ x, z, name }, i) => {
      const [ox, oz, lift] = DISTRICT_OFFSET[name] ?? [0, 0, 52 + (i % 2) * 32];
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

const GeoStreetLabels: React.FC<{ list: GeoStreetLabel[] }> = ({ list }) => (
  <>
    {list.map(({ x, z, name }, i) => (
      <Html key={`${name}_${i}`} position={[x, elev(x, z) + 7.0, z]} center zIndexRange={[7, 0]} style={{ pointerEvents: 'none' }}>
        <div className="whitespace-nowrap rounded-md border border-slate-700/25 bg-white/85 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-slate-800 shadow-sm backdrop-blur-[2px]">
          {name}
        </div>
      </Html>
    ))}
  </>
);

const GeoHouseNumbers: React.FC<{ list: GeoHouseNumber[] }> = ({ list }) => {
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3 } | null;
  const [shown, setShown] = useState<number[]>([]);
  const last = useRef({ t: 0, key: '' });
  const filtered = useMemo(
    () => list.filter((it) => it.num !== '18/13' && !AMENITIES.some((a) => (a.x - it.x) ** 2 + (a.z - it.z) ** 2 < 24 * 24)),
    [list]
  );
  useFrame(({ camera, clock }) => {
    if (clock.elapsedTime - last.current.t < 0.35) return;
    last.current.t = clock.elapsedTime;
    const tgt = controls?.target;
    if (!tgt) return;
    const dist = camera.position.distanceTo(tgt);
    let pick: number[] = [];
    if (dist < 380) {
      const R = Math.min(260, dist * 0.9);
      const c: [number, number][] = [];
      filtered.forEach((it, i) => {
        const d2 = (it.x - tgt.x) ** 2 + (it.z - tgt.z) ** 2;
        if (d2 < R * R) c.push([d2, i]);
      });
      pick = c.sort((a, b) => a[0] - b[0]).slice(0, 60).map(([, i]) => i);
    }
    const key = pick.join(',');
    if (key !== last.current.key) { last.current.key = key; setShown(pick); }
  });
  return (
    <>
      {shown.map((i) => {
        const it = filtered[i];
        return (
          <Html key={i} position={[it.x, elev(it.x, it.z) + it.h + 1.2, it.z]} center zIndexRange={[6, 0]} style={{ pointerEvents: 'none' }}>
            <div className="rounded-md border border-slate-900/20 bg-white/90 px-1.5 py-px text-[10px] font-bold leading-tight text-slate-900 shadow">{it.num}</div>
          </Html>
        );
      })}
    </>
  );
};

export interface MasterPoi {
  x: number;
  z: number;
  category: string;
  name: string;
}

const POI_BADGE_STYLE: Record<string, string> = {
  playground: 'border-amber-300/60 bg-amber-950/80 text-amber-100',
  supermarket: 'border-sky-300/60 bg-sky-950/80 text-sky-100',
  shop: 'border-emerald-300/60 bg-emerald-950/80 text-emerald-100',
  school: 'border-indigo-300/60 bg-indigo-950/80 text-indigo-100',
  kindergarten: 'border-pink-300/60 bg-pink-950/80 text-pink-100',
  clinic: 'border-rose-300/60 bg-rose-950/80 text-rose-100',
  pharmacy: 'border-teal-300/60 bg-teal-950/80 text-teal-100',
  locker: 'border-orange-300/70 bg-orange-950/85 text-orange-100',
  parking: 'border-slate-300/60 bg-slate-900/85 text-slate-100',
};

const GeoPoiLabels: React.FC<{ list: MasterPoi[] }> = ({ list }) => {
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3 } | null;
  const [shown, setShown] = useState<number[]>([]);
  const last = useRef({ t: 0, key: '' });
  const filtered = useMemo(
    () =>
      list.filter(
        (it) =>
          POI_BADGE_STYLE[it.category] &&
          !AMENITIES.some((a) => (a.x - it.x) ** 2 + (a.z - it.z) ** 2 < 20 * 20)
      ),
    [list]
  );
  useFrame(({ camera, clock }) => {
    if (clock.elapsedTime - last.current.t < 0.4) return;
    last.current.t = clock.elapsedTime;
    const tgt = controls?.target;
    if (!tgt) return;
    const dist = camera.position.distanceTo(tgt);
    let pick: number[] = [];
    if (dist < 420) {
      const R = Math.min(280, dist * 0.95);
      const c: [number, number][] = [];
      filtered.forEach((it, i) => {
        const d2 = (it.x - tgt.x) ** 2 + (it.z - tgt.z) ** 2;
        if (d2 < R * R) c.push([d2, i]);
      });
      pick = c.sort((a, b) => a[0] - b[0]).slice(0, 22).map(([, i]) => i);
    }
    const key = pick.join(',');
    if (key !== last.current.key) {
      last.current.key = key;
      setShown(pick);
    }
  });
  return (
    <>
      {shown.map((i) => {
        const it = filtered[i];
        const lift = it.category === 'locker' || it.category === 'parking' ? 4.2 : it.category === 'playground' ? 4.8 : 9.5;
        return (
          <Html key={i} position={[it.x, elev(it.x, it.z) + lift, it.z]} center zIndexRange={[7, 0]} style={{ pointerEvents: 'none' }}>
            <div className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold shadow-md backdrop-blur-sm ${POI_BADGE_STYLE[it.category]}`}>
              {it.name}
            </div>
          </Html>
        );
      })}
    </>
  );
};

const KEEP_H = new Set<string>(['shopping', 'hospital', 'sports', 'culture', 'shop']);

const AvanInner: React.FC<{ parsed: ParsedAvanGeoJSON; pois: MasterPoi[]; models: Set<string>; satellite: boolean; twilight: boolean; onSelect?: (id: string) => void }> = ({
  parsed,
  pois,
  models,
  satellite,
  twilight,
  onSelect,
}) => {
  const { data, heroIndexMap, streetLabels, houseNumbers, districtLabels, greenPolys, playgroundPolys, pitchPolys } = parsed;

  // Auto-fit Blender .glb hero models strictly onto their REAL GeoJSON polygons + Auto-Face Nearest Street
  const heroes = useMemo(() => {
    return (Object.keys(HERO_FILES) as HeroKey[])
      .filter((k) => heroIndexMap[k] !== undefined && models.has(HERO_FILES[k]))
      .map((k) => {
        const idx = heroIndexMap[k];
        const p = heroPlacement(data, idx);
        const ry = autoFaceNearestStreet(p, data.r);
        return {
          key: k,
          i: idx,
          url: HERO_FILES[k],
          ...p,
          ry,
          fit: { len: p.len, depth: p.depth, h: KEEP_H.has(k) ? undefined : p.h },
        };
      });
  }, [data, heroIndexMap, models]);

  // Typical 7-10 storey rectangular apartment blocks -> instanced residential_tuff.glb fitted per real OSM polygon + Auto-Face Nearest Street
  const blocks = useMemo(() => {
    if (!models.has(PROP_FILES.residential)) return [];
    const taken = new Set(heroes.map((h) => h.i));
    const out: (ReturnType<typeof heroPlacement> & { i: number })[] = [];
    data.b.forEach(([k, lv, f], i) => {
      if (k !== 2 || lv < 8 || lv > 10 || taken.has(i) || f.length / 2 > 8) return;
      const p = heroPlacement(data, i);
      if (p.len < 14 || p.len > 160 || p.depth < 8 || p.depth > 18) return;
      let A = 0; const n = f.length / 2;
      for (let a = 0; a < n; a++) { const b = (a + 1) % n; A += f[a * 2] * f[b * 2 + 1] - f[b * 2] * f[a * 2 + 1]; }
      if (Math.abs(A) / 2 / (p.len * p.depth) < 0.8) return;
      const ry = autoFaceNearestStreet(p, data.r);
      const segs = Math.max(1, Math.round(p.len / 24)), sl = p.len / segs;
      const ux = Math.cos(ry), uz = -Math.sin(ry);
      for (let s = 0; s < segs; s++) {
        const o = (s - (segs - 1) / 2) * sl;
        out.push({ ...p, ry, x: p.x + ux * o, z: p.z + uz * o, len: sl, i });
      }
    });
    return out;
  }, [data, models, heroes]);

  // Instanced 3D playground equipment on all verified 2GIS + OSM playgrounds from avan_poi_master.geojson
  const playgroundInstances = useMemo<FitPlace[]>(() => {
    if (!models.has(PROP_FILES.playhouse)) return [];
    return pois
      .filter((p) => p.category === 'playground')
      .map((p, idx) => ({
        x: p.x,
        z: p.z,
        ry: autoFaceNearestStreet({ x: p.x, z: p.z, ry: (idx * 1.1) % (Math.PI * 2) }, data.r),
        len: 5.5,
        depth: 4.5,
        h: 3.2,
      }));
  }, [pois, models, data.r]);

  const built = useMemo(() => {
    const b = buildBuildings(data, new Set([...heroes.map((h) => h.i), ...blocks.map((p) => p.i)]));
    const roads = buildRoads(data);
    const fill = generateCourtyardFill(data);
    const greenGeo = buildGeoPolysGeometry(greenPolys, 0.05);
    const playGeo = buildGeoPolysGeometry(playgroundPolys, 0.16, 2);
    const pitchGeo = buildGeoPolysGeometry(pitchPolys, 0.16, 2);
    return { b, roads, fill, greenGeo, playGeo, pitchGeo };
  }, [data, heroes, blocks, greenPolys, playgroundPolys, pitchPolys]);

  const mats = useMemo(() => {
    const fb = makeFacadeTexture(true), fp = makeFacadeTexture(false);
    const asph = asphaltTexture(), pav = paverTexture(), gl = glassTexture(), aoTex = groundAoTexture();
    const po = (f: number) => ({ polygonOffset: true, polygonOffsetFactor: -f, polygonOffsetUnits: -f });
    return {
      // far LOD of the windowed facades (collapsed per building inside NEAR_R, where real recessed windows take over)
      balc: applyNearFar(new THREE.MeshStandardMaterial({ map: fb.map, emissiveMap: fb.emissive, emissive: new THREE.Color(1, 0.82, 0.55), emissiveIntensity: 0, vertexColors: true, roughness: 0.9 }), true),
      plain: applyNearFar(new THREE.MeshStandardMaterial({ map: fp.map, emissiveMap: fp.emissive, emissive: new THREE.Color(1, 0.82, 0.55), emissiveIntensity: 0, vertexColors: true, roughness: 0.9 }), true),
      farDepth: lodDepthMaterial(true),
      glass: new THREE.MeshPhysicalMaterial({ map: gl, vertexColors: true, roughness: 0.04, metalness: 0.92, envMapIntensity: 2.6, clearcoat: 1, clearcoatRoughness: 0.03 }),
      roof: new THREE.MeshStandardMaterial({ map: makeRoofTexture(), vertexColors: true, roughness: 0.92, side: THREE.DoubleSide }),
      plinth: closeupMaterials().plinth,
      asphalt: new THREE.MeshStandardMaterial({ map: asph, color: '#8d94a0', roughness: 0.92, ...po(2) }),
      courtAsphalt: new THREE.MeshStandardMaterial({ map: asph, color: '#aeb4be', roughness: 0.94, ...po(2) }),
      curbs: new THREE.MeshStandardMaterial({ color: '#e6e2d8', roughness: 0.82 }),
      groundAO: new THREE.MeshBasicMaterial({ map: aoTex, transparent: true, depthWrite: false, ...po(1.6) }),
      walk: new THREE.MeshStandardMaterial({ map: pav, color: '#e6e2d8', roughness: 0.92, ...po(2) }),
      marks: new THREE.MeshBasicMaterial({ color: '#f8f7f2', ...po(3) }),
      foot: new THREE.MeshStandardMaterial({ color: '#c8bc9f', roughness: 0.96, ...po(2) }),
      ribbon: new THREE.MeshStandardMaterial({ map: makeRibbonTexture(), vertexColors: true, roughness: 0.4, metalness: 0.15, envMapIntensity: 1.3 }),
      mosaic: new THREE.MeshStandardMaterial({ map: makeMosaicTexture(), vertexColors: true, roughness: 0.92 }),
      modern: new THREE.MeshStandardMaterial({ map: makeModernTexture(), vertexColors: true, roughness: 0.35, metalness: 0.1, envMapIntensity: 1.2 }),
      greenPoly: new THREE.MeshStandardMaterial({ color: '#8bb86c', roughness: 0.96, ...po(0.4) }),
      playPoly: new THREE.MeshStandardMaterial({ color: '#d47c54', roughness: 0.92, ...po(2.5) }),
      pitchPoly: new THREE.MeshStandardMaterial({ map: makePitchTexture(), color: '#ffffff', roughness: 0.88, ...po(2.5) }),
    };
  }, []);

  useEffect(() => {
    // warm window light ONLY at twilight / night; daytime glass stays dark-blue reflective
    mats.balc.emissiveIntensity = twilight ? 1.8 : 0;
    mats.plain.emissiveIntensity = twilight ? 1.8 : 0;
    setCloseupTwilight(twilight);
  }, [mats, twilight]);

  // real recessed windows (< 190 m) + 1.5 m aprons / curbs / plinth AO (< 420 m), lazy 120 m chunks
  const detailLod = useMemo(() => new DetailLODManager(built.b.detail, mats.groundAO), [built, mats]);
  useEffect(() => () => detailLod.dispose(), [detailLod]);
  useFrame(({ camera }) => detailLod.update(camera.position));

  const grass = useMemo(() => {
    const tex = loadConfiguredTexture('/textures/grass/diff.jpg', true, 1, 1, 8);
    return new THREE.MeshStandardMaterial({ map: tex, color: '#b4ce8c', roughness: 0.98 });
  }, []);
  const groundGeo = useMemo(() => (terrainReady() ? terrainGeometry(8) : buildGround(16000, 8)), []);

  useFrame((_, dt) => {
    const n = getWaterNormal();
    n.offset.x += dt * 0.015; n.offset.y += dt * 0.01;
  });

  const L = useMemo(() => {
    const cars: CarSpec[] = [];
    const TRAFFIC = ['#f2f2f2', '#1d2024', '#b7bcc4', '#1f3350', '#4a4e55'];
    let ci = 0;
    data.drive.forEach((flat, pi) => {
      const path = makePath(flat);
      ([1, -1] as const).forEach((dir, li) => {
        const n = Math.max(2, Math.floor(path.total / 75));
        const gap = path.total / n;
        const v = 4.2 + hash(pi, li + 11) * 1.6;
        const t0 = hash(pi, li + 3) * gap;
        for (let i = 0; i < n; i++) {
          const jitter = (hash(i, pi * 7 + li) - 0.5) * gap * 0.3;
          const col = TRAFFIC[Math.floor(hash(ci++, 21) * TRAFFIC.length)];
          cars.push({ x: 0, z: 0, ry: 0, color: col, move: { axis: 'path', dir, v, t: (t0 + i * gap + jitter + path.total) % path.total, path, lane: 3.2 } });
        }
      });
    });
    const nMove = cars.length;
    data.cars.forEach(([x, z, ry, c]) => cars.push({ x, z, ry, color: CAR_COL[c % CAR_COL.length] }));
    // Front 40-space parking lot in front of Marshal Babajanyan 18/13 (two neat rows between 18/13 and street)
    for (let row = 0; row < 2; row++) {
      const pz = row === 0 ? -253.5 : -262.0;
      const ry = row === 0 ? Math.PI : 0;
      for (let slot = 0; slot < 16; slot++) {
        if (hash(slot, row * 19 + 7) < 0.25) continue; // leave ~25% empty spaces naturally
        const px = 581.5 + slot * 3.05;
        cars.push({ x: px, z: pz, ry, color: CAR_COL[(slot * 3 + row * 5) % CAR_COL.length] });
      }
    }

    const treesA = data.treeA.slice(0, 320);
    const treesRest = [...built.fill.trees.map(([x, z, s]) => [x, z, s * 4.6])];
    const courtyardShrubs: Place[] = built.fill.shrubs.map(([x, z, s, ci2]) => ({
      x, y: 0.02, z, ry: hash(ci2 + Math.round(x), Math.round(z)) * 6,
      sx: s, sy: s * 0.9, sz: s, color: SHRUB_COLS[ci2 % SHRUB_COLS.length],
    }));

    const P = (x: number, z: number, ry: number): PropPlace => ({ x, z, ry });
    const props: Record<string, PropPlace[]> = {
      Lamp: [...data.lamps, ...built.fill.lamps].map(([x, z, ry]) => P(x, z, ry)),
    };

    return { cars, nMove, treesA, treesRest, courtyardShrubs, props };
  }, [data, built]);

  return (
    <group>
      {/* Hide flat grass base inside satellite mode so Esri World Imagery shines directly underneath 3D buildings & roads */}
      {!satellite && <mesh geometry={groundGeo} material={grass} receiveShadow />}
      {!satellite && built.greenGeo && <mesh geometry={built.greenGeo} material={mats.greenPoly} receiveShadow />}
      {built.playGeo && <mesh geometry={built.playGeo} material={mats.playPoly} receiveShadow />}
      {built.pitchGeo && <mesh geometry={built.pitchGeo} material={mats.pitchPoly} receiveShadow />}
      <mesh geometry={built.roads.walk} material={mats.walk} receiveShadow />
      <mesh geometry={built.roads.foot} material={mats.foot} receiveShadow />
      <mesh geometry={built.roads.courtAsphalt} material={mats.courtAsphalt} receiveShadow />
      <mesh geometry={built.roads.asphalt} material={mats.asphalt} receiveShadow />
      <mesh geometry={built.roads.curbs} material={mats.curbs} receiveShadow />
      <mesh geometry={built.roads.marks} material={mats.marks} />
      <mesh geometry={built.b.groundAO} material={mats.groundAO} renderOrder={2} />
      <primitive object={detailLod.group} />
      <Inst geo={shrubGeo} mat={shrubMat} items={L.courtyardShrubs} />

      <mesh geometry={built.b.balc} material={mats.balc} customDepthMaterial={mats.farDepth} castShadow receiveShadow />
      <mesh geometry={built.b.plain} material={mats.plain} customDepthMaterial={mats.farDepth} castShadow receiveShadow />
      <mesh geometry={built.b.glass} material={mats.glass} castShadow receiveShadow />
      <mesh geometry={built.b.ribbon} material={mats.ribbon} castShadow receiveShadow />
      <mesh geometry={built.b.mosaic} material={mats.mosaic} castShadow receiveShadow />
      <mesh geometry={built.b.modern} material={mats.modern} castShadow receiveShadow />
      <mesh geometry={built.b.roofs} material={mats.roof} castShadow receiveShadow />
      <mesh geometry={built.b.plinth} material={mats.plinth} castShadow receiveShadow />

      {models.has(PROP_FILES.sedan) && models.has(PROP_FILES.suv)
        ? <GlbCarFleet cars={L.cars} nMove={L.nMove} fallback={<CarFleet cars={L.cars} nMove={L.nMove} />} />
        : <CarFleet cars={L.cars} nMove={L.nMove} />}

      {blocks.length > 0 && (
        <FittedInstances
          url={PROP_FILES.residential}
          places={blocks}
          twilight={twilight}
          fallback={null}
        />
      )}

      {heroes.map((h) => {
        const maxH = maxElev(h.x, h.z, h.len / 2, h.depth / 2, h.ry) + 0.14;
        const minH = minElev(h.x, h.z, h.len / 2, h.depth / 2, h.ry);
        const plinthH = Math.max(2.0, maxH - minH + 2.0);
        return (
          <CustomGLBModel
            key={h.key}
            url={h.url}
            position={[h.x, maxH, h.z]}
            rotationY={h.ry}
            fit={h.fit}
            plinth={{ w: h.len, d: h.depth, h: plinthH }}
            twilight={twilight}
            onClick={h.key !== 'avanview' && onSelect ? () => onSelect(h.key) : undefined}
          />
        );
      })}

      {playgroundInstances.length > 0 && (
        <FittedInstances
          url={PROP_FILES.playhouse}
          places={playgroundInstances}
          twilight={twilight}
          fallback={null}
        />
      )}

      <GeoDistrictLabels list={districtLabels} />
      <GeoStreetLabels list={streetLabels} />
      <GeoHouseNumbers list={houseNumbers} />
      <GeoPoiLabels list={pois} />

      {models.has(PROP_FILES.props) && <GlbProps sets={L.props} fallback={null} />}
      {models.has(PROP_FILES.oak)
        ? <GlbTrees list={L.treesA} fallback={<BlobTrees list={L.treesA.map(([x, z, s]) => [x, z, s * 4.6])} />} />
        : <BlobTrees list={L.treesA.map(([x, z, s]) => [x, z, s * 4.6])} />}
      {models.has(PROP_FILES.cards)
        ? <CardTrees list={L.treesRest} fallback={<BlobTrees list={L.treesRest} />} />
        : <BlobTrees list={L.treesRest} />}
    </group>
  );
};

export const AvanWorld: React.FC<{ satellite?: boolean; twilight?: boolean; onReady?: () => void; onSelect?: (id: string) => void }> = ({
  satellite = false,
  twilight = false,
  onReady,
  onSelect,
}) => {
  const [parsed, setParsed] = useState<ParsedAvanGeoJSON | null>(null);
  const [pois, setPois] = useState<MasterPoi[]>([]);
  const models = useModelAvailability();

  useEffect(() => {
    let live = true;
    Promise.all([
      loadAvanFromGeoJSON('/data/avan_full_map.geojson'),
      loadTerrain('/data/avan_dem.json').catch((e) => console.warn('[Avan] DEM missing, flat ground', e)),
      fetch('/data/avan_poi_master.geojson')
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ])
      .then(([res, , poiFc]) => {
        if (!live) return;
        // Level real hero building footprints smoothly on DEM terrain
        const zones: FlatZone[] = Object.values(res.heroIndexMap).map((idx) => {
          const p = heroPlacement(res.data, idx);
          return { x: p.x, z: p.z, hx: p.len / 2 + 6, hz: p.depth / 2 + 6, ry: p.ry, margin: 16 };
        });
        applyFlatZones(zones);
        if (poiFc && Array.isArray(poiFc.features)) {
          const list: MasterPoi[] = poiFc.features
            .map((f: any) => ({
              x: Number(f.properties?.x),
              z: Number(f.properties?.z),
              category: String(f.properties?.category || ''),
              name: String(f.properties?.name || ''),
            }))
            .filter((p: MasterPoi) => Number.isFinite(p.x) && Number.isFinite(p.z) && p.name);
          setPois(list);
        }
        setParsed(res);
      })
      .catch((e) => console.error('[Avan] GeoJSON load error', e));
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (parsed && models) onReady?.();
  }, [parsed, models, onReady]);

  if (!parsed || !models) return null;
  return <AvanInner parsed={parsed} pois={pois} models={models} satellite={satellite} twilight={twilight} onSelect={onSelect} />;
};
