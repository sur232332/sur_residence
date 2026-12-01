import React, { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { useGLTF } from '@react-three/drei';
import { loadConfiguredTexture } from '@/utils/pbrTextureLoader';
import { getCityMaterials, getWaterNormal } from './materials';
import { useFrame } from '@react-three/fiber';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { AvanData, BUILDING_AMENITY, buildBuildings, buildExtras, buildGround, buildRoads, heroIndices, heroPlacement, makeFacadeTexture, makePitchTexture, makeMosaicTexture, makeModernTexture, makeBasketballTexture, makeTennisTexture, makeRibbonTexture } from './avanBuild';
import { CustomGLBModel, FittedInstances, GlbCarFleet, GlbTrees, HERO_FILES, HeroKey, PROP_FILES, useModelAvailability } from './hybrid';
import { CAR_COL, CarFleet, CarSpec, G, Inst, M, Place, makePath } from './StreetProps';

const MODEL_URL = '/models/noerling/noerling_masterplan.glb';
const DRACO_PATH = '/draco/';

const hash = (i: number, s = 0) => {
  let h = (i * 2654435761 + s * 40503) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
};
const GREENS = ['#4f7a35', '#5f8a3c', '#3f6a30', '#6f9440', '#58803a'];
const WOODS = ['#8a5a3a', '#a2703f', '#6f4a30'];
const NO_CAST = new Set(['railGlass', 'water', 'paint', 'asphalt', 'pavers', 'grass', 'poolTile']);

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

// ───────────── real tree meshes from the baked Noerling glb (instanced) ─────────────
const RealTrees: React.FC<{ list: number[][] }> = ({ list }) => {
  const { scene } = useGLTF(MODEL_URL, DRACO_PATH);
  const group = useMemo(() => {
    scene.updateMatrixWorld(true);
    const seen = new Map<string, THREE.Object3D>();
    scene.traverse((o) => {
      if (!/^Tree_\d+/.test(o.name)) return;
      const hold: THREE.Mesh[] = [];
      o.traverse((c) => { if ((c as THREE.Mesh).isMesh) hold.push(c as THREE.Mesh); });
      if (hold.length && !seen.has(hold[0].geometry.uuid)) seen.set(hold[0].geometry.uuid, o);
    });
    const templ = [...seen.values()].slice(0, 3);
    const g = new THREE.Group();
    if (!templ.length) return g;
    const shades = [[1, 1, 1], [0.86, 1, 0.78], [1.1, 1.02, 0.82], [0.78, 0.94, 0.9]];
    const T = new THREE.Matrix4(), R = new THREE.Matrix4(), S = new THREE.Matrix4(), Mx = new THREE.Matrix4();
    const col = new THREE.Color();
    templ.forEach((node, kind) => {
      const mine = list.map((t, i) => ({ t, i })).filter(({ t }) => (t[3] | 0) % templ.length === kind);
      if (!mine.length) return;
      const p = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
      node.matrixWorld.decompose(p, q, sc);
      const inv = node.matrixWorld.clone().invert();
      const baseS = sc.x;
      node.traverse((c) => {
        const m = c as THREE.Mesh;
        if (!m.isMesh || Array.isArray(m.material)) return;
        const mat = (m.material as THREE.MeshStandardMaterial).clone();
        if (/Maple|Cypress/i.test(mat.name)) {
          mat.alphaTest = 0.4; mat.transparent = false; mat.depthWrite = true; mat.side = THREE.DoubleSide;
          if (/_green/i.test(mat.name)) mat.color.setRGB(0.42, 0.78, 0.3);
          else if (/Maple1_MZRT_b/i.test(mat.name)) mat.color.setRGB(0.95, 0.72, 0.38);
          else if (/Cypress_2_sided/i.test(mat.name)) mat.color.setRGB(0.75, 0.95, 0.7);
        }
        const rel = new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld);
        const inst = new THREE.InstancedMesh(m.geometry, mat, mine.length);
        mine.forEach(({ t, i }, n) => {
          const k = t[2] * baseS;
          T.makeTranslation(t[0], 0, t[1]);
          R.makeRotationY(hash(i, 7) * Math.PI * 2);
          S.makeScale(k, k, k);
          Mx.copy(T).multiply(R).multiply(S).multiply(rel);
          inst.setMatrixAt(n, Mx);
          const [r, gg, b] = shades[Math.floor(hash(i, 9) * shades.length)];
          const br = 0.92 + hash(i, 11) * 0.16;
          inst.setColorAt(n, col.setRGB(r * br, gg * br, b * br));
        });
        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        inst.frustumCulled = false;
        inst.castShadow = true;
        g.add(inst);
      });
    });
    return g;
  }, [scene, list]);
  return <primitive object={group} />;
};

// ───────────── cheap blob trees (trunk + low-poly crown) ─────────────
const trunkGeo = new THREE.CylinderGeometry(0.18, 0.26, 1, 5).translate(0, 0.5, 0);
const crownGeo = new THREE.SphereGeometry(1, 7, 5);
const trunkMat = new THREE.MeshLambertMaterial({ color: '#6a4a32' });
const crownMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
const BlobTrees: React.FC<{ list: number[][]; shadow?: boolean }> = ({ list, shadow }) => {
  const trunks = useMemo<Place[]>(() => list.map(([x, z, s]) => ({ x, y: 0, z, ry: 0, sx: 1, sy: s * 0.45, sz: 1 })), [list]);
  const crowns = useMemo<Place[]>(() => list.map(([x, z, s], i) => ({
    x, y: s * 0.42 + s * 0.3, z, ry: hash(i, 3) * 6, sx: s * 0.46, sy: s * 0.4, sz: s * 0.46, color: GREENS[Math.floor(hash(i, 5) * GREENS.length)],
  })), [list]);
  void shadow;
  return (
    <>
      <Inst geo={trunkGeo} mat={trunkMat} items={trunks} />
      <Inst geo={crownGeo} mat={crownMat} items={crowns} />
    </>
  );
};

// ───────────── endless outer fill: low houses + trees around the district so no square edge is ever visible ─────────────
const unitBox = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
const houseMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
const OUTER = ['#d9a58a', '#e3c4a0', '#eee8dc', '#cf9a7e', '#dcc7a6', '#e0b08f', '#a79f93'];
const OuterFill: React.FC<{ hx: number; hz: number }> = ({ hx, hz }) => {
  const { houses, trees } = useMemo(() => {
    const houses: Place[] = [], trees: number[][] = [];
    const R = 3000, step = 52;
    for (let x = -R; x <= R; x += step) {
      for (let z = -R; z <= R; z += step) {
        const jx = x + (hash(x * 7 + z, 1) - 0.5) * step * 0.7, jz = z + (hash(x + z * 5, 2) - 0.5) * step * 0.7;
        if (Math.abs(jx) < hx + 12 && Math.abs(jz) < hz + 12) continue; // inside the real district
        const d = Math.hypot(jx, jz);
        if (d > R) continue;
        // roads: leave a street grid
        if (Math.abs(((jx + 4000) % 208)) < 9 || Math.abs(((jz + 4000) % 208)) < 9) continue;
        const r = hash(x * 3 + z * 11, 4);
        if (r < 0.55) {
          const w = 9 + hash(x, z) * 8, dd = 9 + hash(z, x) * 8, h = 4 + hash(x + 1, z + 2) * 8;
          houses.push({ x: jx, y: 0, z: jz, ry: Math.floor(hash(x, z + 9) * 4) * 0.2, sx: w, sy: h, sz: dd, color: OUTER[Math.floor(hash(x - 3, z + 3) * OUTER.length)] });
        } else if (r < 0.95) trees.push([jx, jz, 4 + hash(x + 5, z) * 2.5]);
      }
    }
    return { houses, trees };
  }, [hx, hz]);
  return (
    <>
      <Inst geo={unitBox} mat={houseMat} items={houses} />
      <BlobTrees list={trees} />
    </>
  );
};

// models whose own height is right (OSM levels are wrong/low there) -> uniform scale
const KEEP_H = new Set<string>(['shopping', 'hospital', 'sports']);

// ───────────── the district ─────────────
const AvanInner: React.FC<{ data: AvanData; models: Set<string>; onSelect?: (id: string) => void }> = ({ data, models, onSelect }) => {
  const [hx, hz] = data.box;
  // hero buildings that have a Blender model in public/models/ -> hidden from the procedural mesh
  const heroes = useMemo(() => {
    const idx = heroIndices(data);
    return (Object.keys(HERO_FILES) as HeroKey[])
      .filter((k) => idx[k] !== undefined && models.has(HERO_FILES[k]))
      .map((k) => {
        const p = heroPlacement(data, idx[k]);
        // OSM level counts are unreliable for the supermarket -> keep the model's own proportions in height
        return { key: k, i: idx[k], url: HERO_FILES[k], ...p, fit: { len: p.len, depth: p.depth, h: KEEP_H.has(k) ? undefined : p.h } };
      });
  }, [data, models]);
  // typical 7-10 storey rectangular panel blocks -> one instanced residential_tuff.glb, fitted per footprint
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
      if (Math.abs(A) / 2 / (p.len * p.depth) < 0.8) return; // only near-rectangular footprints
      // long multi-entrance blocks -> repeat the ~24 m section along the facade (no stretched balconies)
      const segs = Math.max(1, Math.round(p.len / 24)), sl = p.len / segs;
      const ux = Math.cos(p.ry), uz = -Math.sin(p.ry);
      for (let s = 0; s < segs; s++) {
        const o = (s - (segs - 1) / 2) * sl;
        out.push({ ...p, x: p.x + ux * o, z: p.z + uz * o, len: sl, i });
      }
    });
    return out;
  }, [data, models, heroes]);
  const built = useMemo(() => {
    const b = buildBuildings(data, new Set([...heroes.map((h) => h.i), ...blocks.map((p) => p.i)])), roads = buildRoads(data), extras = buildExtras(data);
    return { b, roads, extras };
  }, [data, heroes, blocks]);

  const mats = useMemo(() => {
    const fb = makeFacadeTexture(true), fp = makeFacadeTexture(false);
    const asph = asphaltTexture(), pav = paverTexture(), gl = glassTexture();
    const po = (f: number) => ({ polygonOffset: true, polygonOffsetFactor: -f, polygonOffsetUnits: -f });
    return {
      balc: new THREE.MeshStandardMaterial({ map: fb.map, emissiveMap: fb.emissive, emissive: new THREE.Color(1, 0.82, 0.55), emissiveIntensity: 0.45, vertexColors: true, roughness: 0.9 }),
      plain: new THREE.MeshStandardMaterial({ map: fp.map, emissiveMap: fp.emissive, emissive: new THREE.Color(1, 0.82, 0.55), emissiveIntensity: 0.45, vertexColors: true, roughness: 0.9 }),
      glass: new THREE.MeshPhysicalMaterial({ map: gl, vertexColors: true, roughness: 0.04, metalness: 0.92, envMapIntensity: 2.6, clearcoat: 1, clearcoatRoughness: 0.03 }),
      roof: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide }),
      asphalt: new THREE.MeshStandardMaterial({ map: asph, color: '#cfcfcf', roughness: 0.95, ...po(1) }),
      walk: new THREE.MeshStandardMaterial({ map: pav, roughness: 0.95, ...po(0.5) }),
      marks: new THREE.MeshBasicMaterial({ color: '#efece2', ...po(2) }),
      foot: new THREE.MeshStandardMaterial({ color: '#bba98a', roughness: 1, ...po(0.8) }),
      zebra: new THREE.MeshBasicMaterial({ color: '#f1efe6' }),
      pitch: new THREE.MeshStandardMaterial({ map: makePitchTexture(), roughness: 1 }),
      basket: new THREE.MeshStandardMaterial({ map: makeBasketballTexture(), roughness: 0.9 }),
      tennis: new THREE.MeshStandardMaterial({ map: makeTennisTexture(), roughness: 0.95 }),
      ribbon: new THREE.MeshStandardMaterial({ map: makeRibbonTexture(), vertexColors: true, roughness: 0.4, metalness: 0.15, envMapIntensity: 1.3 }),
      mosaic: new THREE.MeshStandardMaterial({ map: makeMosaicTexture(), vertexColors: true, roughness: 0.92 }),
      modern: new THREE.MeshStandardMaterial({ map: makeModernTexture(), vertexColors: true, roughness: 0.35, metalness: 0.1, envMapIntensity: 1.2 }),
    };
  }, []);
  const cityMats = useMemo(() => getCityMaterials(), []);
  const grass = useMemo(() => {
    const tex = loadConfiguredTexture('/textures/grass/diff.jpg', true, 1, 1, 8);
    return new THREE.MeshStandardMaterial({ map: tex, color: '#b9b784', roughness: 1 });
  }, []);
  const groundGeo = useMemo(() => buildGround(16000, 8), []);

  useFrame((_, dt) => {
    const n = getWaterNormal();
    n.offset.x += dt * 0.015; n.offset.y += dt * 0.01;
  });

  // street furniture lists
  const L = useMemo(() => {
    const zebra: Place[] = [];
    data.zebra.forEach(([x, z, dx, dz, w]) => {
      const n = Math.max(3, Math.floor(w / 1.0));
      const ry = Math.atan2(dx, dz);
      for (let i = 0; i < n; i++) {
        const o = i - (n - 1) / 2;
        zebra.push({ x: x - dz * o, y: 0.112, z: z + dx * o, ry });
      }
    });
    const cars: CarSpec[] = [];
    data.drive.forEach((flat, pi) => {
      const path = makePath(flat);
      const n = Math.max(3, Math.round(path.total / 70));
      for (let i = 0; i < n; i++) {
        const dir = (i % 2 ? 1 : -1) as 1 | -1;
        cars.push({
          x: 0, z: 0, ry: 0, color: CAR_COL[(i + pi) % CAR_COL.length],
          move: { axis: 'path', dir, v: 3.5 + hash(i, pi) * 2.5, t: hash(i, pi + 4) * path.total, path, lane: 3.4 },
        });
      }
    });
    const nMove = cars.length;
    data.cars.forEach(([x, z, ry, c]) => cars.push({ x, z, ry, color: CAR_COL[c % CAR_COL.length] }));
    const lampPole: Place[] = [], lampHead: Place[] = [];
    const add = (x: number, z: number, ry: number) => {
      lampPole.push({ x, z, y: 0.04, ry, color: '#2c2f35' });
      lampHead.push({ x, z, y: 0.04, ry, color: new THREE.Color(3.0, 2.3, 1.3) });
    };
    data.lamps.forEach(([x, z, ry]) => add(x, z, ry));
    built.extras.lamps.forEach(([x, z, ry]) => add(x, z, ry));
    const bus: Place[] = data.bus.map(([x, z, ry]) => ({ x, z, y: 0.04, ry, color: '#4a4e55' }));
    const benchW: Place[] = [], benchL: Place[] = [];
    data.benches.forEach(([x, z, ry], i) => {
      benchW.push({ x, z, y: 0.04, ry, color: WOODS[i % WOODS.length] });
      benchL.push({ x, z, y: 0.04, ry });
    });
    const treesA = [...built.extras.trees, ...data.treeA].slice(0, 460);
    const treesRest = [...data.treeA.slice(460 - built.extras.trees.length).map(([x, z, s]) => [x, z, s * 4.6]), ...data.treeB];
    const pg: THREE.BufferGeometry[] = data.pitch.map(([x, z, ry]) =>
      new THREE.PlaneGeometry(18, 28).rotateX(-Math.PI / 2).rotateY(ry).translate(x, 0.11, z));
    const pitchGeo = pg.length ? mergeGeometries(pg, false) : null;
    // lit signs on the longest facade: Yerevan City (shopping) and Gold's Gym (sports)
    const signs: SignSpec[] = [];
    (['shopping', 'sports'] as const).forEach((id) => {
      if (heroes.some((h) => h.key === id)) return; // the Blender model has its own 3D sign
      const si = data.b.findIndex((b) => b[3] === BUILDING_AMENITY.indexOf(id));
      if (si < 0) return;
      const [, lv, flat] = data.b[si];
      const n = flat.length / 2;
      let A = 0;
      for (let i = 0; i < n; i++) { const j = (i + 1) % n; A += flat[i * 2] * flat[j * 2 + 1] - flat[j * 2] * flat[i * 2 + 1]; }
      const sg = A > 0 ? 1 : -1;
      let best = 0, bl = 0;
      for (let i = 0; i < n; i++) { const j = (i + 1) % n; const l = Math.hypot(flat[j * 2] - flat[i * 2], flat[j * 2 + 1] - flat[i * 2 + 1]); if (l > bl) { bl = l; best = i; } }
      const j = (best + 1) % n, dx = flat[j * 2] - flat[best * 2], dz = flat[j * 2 + 1] - flat[best * 2 + 1];
      const nx = (sg * dz) / bl, nz = (-sg * dx) / bl;
      const h = Math.max(1, lv) * 3 + (id === 'shopping' ? 2 : 0.2);
      const w = Math.min(bl * (id === 'sports' ? 0.85 : 0.7), id === 'sports' ? 30 : 16);
      signs.push({ x: (flat[best * 2] + flat[j * 2]) / 2 + nx * 0.4, y: h - w / 8 - 0.3, z: (flat[best * 2 + 1] + flat[j * 2 + 1]) / 2 + nz * 0.4, ry: Math.atan2(nx, nz), w, kind: id });
    });
    return { pitchGeo, signs, zebra, cars, nMove, lampPole, lampHead, bus, benchW, benchL, treesA, treesRest };
  }, [data, built, heroes]);

  return (
    <group>
      <mesh geometry={groundGeo} material={grass} receiveShadow />
      <mesh geometry={built.roads.walk} material={mats.walk} receiveShadow />
      <mesh geometry={built.roads.foot} material={mats.foot} receiveShadow />
      <mesh geometry={built.roads.asphalt} material={mats.asphalt} receiveShadow />
      <mesh geometry={built.roads.marks} material={mats.marks} />
      <mesh geometry={built.b.balc} material={mats.balc} castShadow receiveShadow />
      <mesh geometry={built.b.plain} material={mats.plain} castShadow receiveShadow />
      <mesh geometry={built.b.glass} material={mats.glass} castShadow receiveShadow />
      <mesh geometry={built.b.ribbon} material={mats.ribbon} castShadow receiveShadow />
      <mesh geometry={built.b.mosaic} material={mats.mosaic} castShadow receiveShadow />
      <mesh geometry={built.b.modern} material={mats.modern} castShadow receiveShadow />
      {built.extras.courts.map((c, i) => (
        <mesh key={i} position={[c.x, 0.12, c.z]} rotation={[-Math.PI / 2, 0, c.ry]} material={c.kind === 'basket' ? mats.basket : mats.tennis} receiveShadow>
          <planeGeometry args={[30, 16]} />
        </mesh>
      ))}
      <mesh geometry={built.b.roofs} material={mats.roof} castShadow receiveShadow />
      {built.extras.meshes.map(({ bucket, geometry }) => (
        <mesh key={bucket} geometry={geometry} material={cityMats[bucket]} castShadow={!NO_CAST.has(bucket)} receiveShadow />
      ))}
      {L.pitchGeo && <mesh geometry={L.pitchGeo} material={mats.pitch} receiveShadow />}
      {L.signs.map((sg) => <SignBoard key={sg.kind} {...sg} />)}
      <ZebraStripes items={L.zebra} mat={mats.zebra} />
      {models.has(PROP_FILES.car)
        ? <GlbCarFleet cars={L.cars} nMove={L.nMove} fallback={<CarFleet cars={L.cars} nMove={L.nMove} />} />
        : <CarFleet cars={L.cars} nMove={L.nMove} />}
      {blocks.length > 0 && <FittedInstances url={PROP_FILES.residential} places={blocks} fallback={<BlocksFallback data={data} keep={[...new Set(blocks.map((p) => p.i))]} mats={mats} />} />}
      {heroes.map((h) => (
        <CustomGLBModel key={h.key} url={h.url} position={[h.x, 0, h.z]} rotationY={h.ry} fit={h.fit} onClick={h.key !== 'avanview' && onSelect ? () => onSelect(h.key) : undefined} />
      ))}
      <Inst geo={G.lampPole} mat={M.wood} items={L.lampPole} />
      <Inst geo={G.lampHead} mat={M.glow} items={L.lampHead} />
      <Inst geo={G.busMetal} mat={M.wood} items={L.bus} />
      <Inst geo={G.busGlass} mat={M.paneGlass} items={L.bus.map((b) => ({ ...b, color: undefined }))} />
      <Inst geo={G.busBench} mat={M.wood} items={L.bus.map((b) => ({ ...b, color: '#8a5a3a' }))} />
      <Inst geo={G.benchWood} mat={M.wood} items={L.benchW} />
      <Inst geo={G.benchLegs} mat={M.concrete} items={L.benchL} />
      {models.has(PROP_FILES.tree) ? <GlbTrees list={L.treesA} fallback={<RealTreesSafe list={L.treesA} />} /> : <RealTreesSafe list={L.treesA} />}
      <BlobTrees list={L.treesRest} />
      <OuterFill hx={hx} hz={hz} />
    </group>
  );
};

interface SignSpec { x: number; y: number; z: number; ry: number; w: number; kind: 'shopping' | 'sports' }
function signTexture(kind: SignSpec['kind']) {
  const cv = document.createElement('canvas');
  cv.width = 1024; cv.height = 128;
  const g = cv.getContext('2d')!;
  g.textBaseline = 'middle';
  if (kind === 'shopping') {
    g.fillStyle = '#0f2a4a'; g.fillRect(0, 0, 1024, 128);
    g.strokeStyle = '#ffd36b'; g.lineWidth = 6; g.strokeRect(8, 8, 1008, 112);
    g.fillStyle = '#ffffff'; g.font = '700 64px system-ui, sans-serif'; g.textAlign = 'center';
    g.fillText('ԵՐԵՎԱՆ ՍԻԹԻ', 512, 68);
  } else {
    // Gold's Gym (photo ref): gold letters + round logo on the light upper band
    g.fillStyle = '#e9e6de'; g.fillRect(0, 0, 1024, 128);
    g.fillStyle = '#1b1b1b'; g.beginPath(); g.arc(250, 64, 52, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#e0a800'; g.lineWidth = 7; g.beginPath(); g.arc(250, 64, 44, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#e0a800'; g.font = '800 40px Georgia, serif'; g.textAlign = 'center'; g.fillText('G', 250, 66);
    g.font = '800 76px Georgia, serif'; g.textAlign = 'left';
    g.lineWidth = 3; g.strokeStyle = '#6b4e00';
    g.strokeText("GOLD'S GYM", 330, 68); g.fillText("GOLD'S GYM", 330, 68);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
const SignBoard: React.FC<SignSpec> = ({ x, y, z, ry, w, kind }) => {
  const mat = useMemo(() => new THREE.MeshBasicMaterial({ map: signTexture(kind), color: new THREE.Color(kind === 'shopping' ? 1.7 : 1.15, kind === 'shopping' ? 1.7 : 1.15, kind === 'shopping' ? 1.7 : 1.1), toneMapped: false }), [kind]);
  return (
    <mesh position={[x, y, z]} rotation-y={ry} material={mat}>
      <planeGeometry args={[w, w / 8]} />
    </mesh>
  );
};

/** if residential_tuff.glb cannot load, draw those blocks procedurally again (the site never loses buildings) */
const BlocksFallback: React.FC<{ data: AvanData; keep: number[]; mats: Record<string, THREE.Material> }> = ({ data, keep, mats }) => {
  const g = useMemo(() => {
    const k = new Set(keep);
    return buildBuildings(data, new Set(data.b.map((_, i) => i).filter((i) => !k.has(i))));
  }, [data, keep]);
  return (
    <>
      {(['balc', 'plain', 'glass', 'mosaic', 'modern', 'ribbon'] as const).map((key) => <mesh key={key} geometry={g[key]} material={mats[key]} castShadow receiveShadow />)}
      <mesh geometry={g.roofs} material={mats.roof} castShadow receiveShadow />
    </>
  );
};

const stripeGeo = new THREE.BoxGeometry(0.5, 0.02, 3.2);
const ZebraStripes: React.FC<{ items: Place[]; mat: THREE.Material }> = ({ items, mat }) => <Inst geo={stripeGeo} mat={mat} items={items} />;

class Boundary extends React.Component<{ fallback: React.ReactNode; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.warn('[Avan] tree models unavailable, using simple trees', e); }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}
const RealTreesSafe: React.FC<{ list: number[][] }> = ({ list }) => (
  <Boundary fallback={<BlobTrees list={list.map(([x, z, s]) => [x, z, s * 4.6])} />}>
    <React.Suspense fallback={null}>
      <RealTrees list={list} />
    </React.Suspense>
  </Boundary>
);

export const AvanWorld: React.FC<{ onReady?: () => void; onSelect?: (id: string) => void }> = ({ onReady, onSelect }) => {
  const [data, setData] = useState<AvanData | null>(null);
  const models = useModelAvailability();
  useEffect(() => {
    let live = true;
    fetch('/data/avan.json').then((r) => r.json()).then((d: AvanData) => { if (live) setData(d); }).catch((e) => console.error('[Avan] data', e));
    return () => { live = false; };
  }, []);
  useEffect(() => { if (data && models) onReady?.(); }, [data, models, onReady]);
  if (!data || !models) return null;
  return <AvanInner data={data} models={models} onSelect={onSelect} />;
};
