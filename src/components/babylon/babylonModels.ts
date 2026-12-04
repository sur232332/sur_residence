import {
  CascadedShadowGenerator,
  Color3,
  Material,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Quaternion,
  Scene,
  SceneLoader,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { elev, maxElev, minElev } from './babylonTerrain';
import {
  autoFaceNearestStreetBabylon,
  BabPlacement,
  computeBabylonPlacement,
  ParsedBabylonWorld,
} from './babylonWorldBuilder';

export const HERO_GLBS: Record<string, string> = {
  shopping: 'yerevan_city.glb',
  avanview: 'avan_view.glb',
  hospital: 'polyclinic.glb',
  school: 'school.glb',
  daycare: 'daycare.glb',
  sports: 'golds_gym.glb',
  shop: 'shop_18_13.glb',
};

const KEEP_H = new Set(['shopping', 'hospital', 'sports', 'shop']);

export interface LoadedBabylonAssets {
  emissiveGlassMats: PBRMaterial[];
  lampBulbMats: PBRMaterial[];
  updateTraffic: (dt: number) => void;
}

interface TrafficCar {
  path: { x: number; z: number; d: number }[];
  total: number;
  t: number;
  dir: 1 | -1;
  speed: number;
  lane: number;
  ry: number;
  init: boolean;
  isSuv: boolean;
  slotIndex: number;
}

function tuneGlbMaterial(mat: Material, isFoliage: boolean, emissiveOut: PBRMaterial[], freezeStatic = true) {
  if (!(mat instanceof PBRMaterial)) return;
  if (isFoliage || /leaves|foliage|card/i.test(mat.name)) {
    // STRICT Babylon foliage standard: NO alpha blend Z-sorting bugs!
    mat.transparencyMode = Material.MATERIAL_ALPHATEST;
    mat.alphaCutOff = 0.45;
    mat.backFaceCulling = false;
    mat.needDepthPrePass = false;
    mat.roughness = Math.max(mat.roughness ?? 0.75, 0.72);
    if (freezeStatic) mat.freeze();
    return;
  }
  if (/pinktuff|tuff/i.test(mat.name)) {
    // Rich warm Armenian pink/apricot tuff under ACES Filmic
    mat.albedoColor = new Color3(1.08, 0.96, 0.90);
  }
  if (mat.emissiveTexture || /emissive|porchled/i.test(mat.name)) {
    emissiveOut.push(mat);
    if (/glass|window/i.test(mat.name)) mat.environmentIntensity = 1.65;
    return; // keep unfrozen so Day/Sunset/Night slider updates emissiveIntensity
  }
  if (/glass|window/i.test(mat.name)) {
    mat.environmentIntensity = 1.65;
  }
  if (freezeStatic) mat.freeze();
}

/**
 * Loads all custom Blender .glb models (1K WebP PBR, NO Draco) into Babylon.js:
 * - Hero buildings with exact getBoundingInfo().boundingBox.minimumWorld.y grounding + basalt plinth
 * - ThinInstances for 9-storey residential_tuff.glb, trees (MATERIAL_ALPHATEST), cars, streetlamps, playhouses
 */
export async function loadBabylonModels(
  scene: Scene,
  world: ParsedBabylonWorld,
  shadowGen: CascadedShadowGenerator | null,
  heroPlacements: Record<string, BabPlacement>,
  blockPlacements: BabPlacement[]
): Promise<LoadedBabylonAssets> {
  const emissiveGlassMats: PBRMaterial[] = [];
  const lampBulbMats: PBRMaterial[] = [];

  const plinthMat = new PBRMaterial('GlbPlinthMat', scene);
  plinthMat.albedoColor = Color3.FromHexString('#585652');
  plinthMat.roughness = 0.94;
  plinthMat.metallic = 0.0;

  // 1. Load Hero Landmark .glb models
  const heroEntries = Object.entries(heroPlacements).filter(([k]) => HERO_GLBS[k]);
  await Promise.all(
    heroEntries.map(async ([key, p]) => {
      const file = HERO_GLBS[key];
      try {
        const res = await SceneLoader.ImportMeshAsync('', '/models/', file, scene);
        const root = new TransformNode(`Hero_${key}`, scene);
        const gltfRoot = res.meshes[0];
        gltfRoot.parent = root;

        // Compute raw bounding box before fitting
        root.computeWorldMatrix(true);
        let minV = new Vector3(Infinity, Infinity, Infinity);
        let maxV = new Vector3(-Infinity, -Infinity, -Infinity);
        for (const m of res.meshes) {
          if (m.getTotalVertices() === 0) continue;
          m.computeWorldMatrix(true);
          const bb = m.getBoundingInfo().boundingBox;
          minV = Vector3.Minimize(minV, bb.minimumWorld);
          maxV = Vector3.Maximize(maxV, bb.maximumWorld);
          m.receiveShadows = true;
          if (m.material) tuneGlbMaterial(m.material, false, emissiveGlassMats);
          shadowGen?.addShadowCaster(m, false);
        }
        const size = maxV.subtract(minV);
        const center = minV.add(maxV).scale(0.5);
        const sx = p.len / Math.max(size.x, 0.01);
        const sz = p.depth / Math.max(size.z, 0.01);
        const sy = KEEP_H.has(key) ? (sx + sz) / 2 : p.h / Math.max(size.y, 0.01);

        gltfRoot.position.set(-center.x * sx, -minV.y * sy, -center.z * sz);
        gltfRoot.scaling.multiplyInPlace(new Vector3(sx, sy, sz));

        const maxH = maxElev(p.x, p.z, p.len / 2, p.depth / 2, p.ry) + 0.14;
        const minH = minElev(p.x, p.z, p.len / 2, p.depth / 2, p.ry);
        root.position.set(p.x, maxH, p.z);
        root.rotation.set(0, p.ry, 0);

        // Exact post-transform world-space minimumWorld.y verification
        root.computeWorldMatrix(true);
        let actualMinY = Infinity;
        for (const m of res.meshes) {
          if (m.getTotalVertices() === 0) continue;
          m.computeWorldMatrix(true);
          actualMinY = Math.min(actualMinY, m.getBoundingInfo().boundingBox.minimumWorld.y);
        }
        if (Number.isFinite(actualMinY) && Math.abs(actualMinY - maxH) > 0.005) {
          root.position.y += maxH - actualMinY;
        }

        // Solid basalt plinth extending down to minElev - 2.5m + freeze static world matrices for 60+ FPS
        const plinthH = Math.max(2.5, maxH - minH + 2.5);
        const plinth = MeshBuilder.CreateBox(`Plinth_${key}`, { width: p.len * 0.995, height: plinthH + 0.1, depth: p.depth * 0.995 }, scene);
        plinth.material = plinthMat;
        plinth.parent = root;
        plinth.position.set(0, -plinthH / 2 + 0.05, 0);
        plinth.receiveShadows = true;
        shadowGen?.addShadowCaster(plinth, false);
        root.computeWorldMatrix(true);
        res.meshes.forEach((m) => m.freezeWorldMatrix());
        plinth.freezeWorldMatrix();
      } catch (e) {
        console.warn(`[Babylon] Hero ${file} skipped:`, e);
      }
    })
  );

  // Helper: flatten loaded glb meshes into thin-instanced parts
  const loadThinInstancedGlb = async (
    file: string,
    isFoliage: boolean,
    castShadow: boolean,
    buildMatrices: (boxMin: Vector3, boxMax: Vector3) => Float32Array
  ): Promise<{ meshes: Mesh[]; boxMin: Vector3 } | null> => {
    try {
      const container = await SceneLoader.LoadAssetContainerAsync('/models/', file, scene);
      container.addAllToScene();
      const gltfRoot = container.meshes[0];
      gltfRoot.computeWorldMatrix(true);
      let minV = new Vector3(Infinity, Infinity, Infinity);
      let maxV = new Vector3(-Infinity, -Infinity, -Infinity);
      const validMeshes: Mesh[] = [];
      for (const m of container.meshes) {
        if (!(m instanceof Mesh) || m.getTotalVertices() === 0) continue;
        m.computeWorldMatrix(true);
        // Bake gltfRoot LH conversion into geometry vertices so ThinInstance matrices apply directly in world space!
        m.bakeTransformIntoVertices(m.getWorldMatrix());
        m.parent = null;
        m.position.set(0, 0, 0);
        m.rotationQuaternion = null;
        m.rotation.set(0, 0, 0);
        m.scaling.set(1, 1, 1);
        m.computeWorldMatrix(true);
        const bb = m.getBoundingInfo().boundingBox;
        minV = Vector3.Minimize(minV, bb.minimumWorld);
        maxV = Vector3.Maximize(maxV, bb.maximumWorld);
        if (m.material) tuneGlbMaterial(m.material, isFoliage, emissiveGlassMats);
        m.receiveShadows = true;
        m.alwaysSelectAsActiveMesh = true;
        validMeshes.push(m);
      }
      gltfRoot.dispose(false, false);
      if (validMeshes.length === 0) return null;

      const matBuf = buildMatrices(minV, maxV);
      for (const m of validMeshes) {
        m.thinInstanceSetBuffer('matrix', matBuf, 16, false);
        m.freezeWorldMatrix();
        if (castShadow && !isFoliage) shadowGen?.addShadowCaster(m, false);
      }
      return { meshes: validMeshes, boxMin: minV };
    } catch (e) {
      console.warn(`[Babylon] ThinInstance ${file} skipped:`, e);
      return null;
    }
  };

  // 2. Instanced 9-Storey Yerevan Tuff Residential Blocks (residential_tuff.glb + basalt plinths)
  if (blockPlacements.length > 0) {
    const heights = blockPlacements.map((p) => ({
      maxH: maxElev(p.x, p.z, p.len / 2, p.depth / 2, p.ry) + 0.14,
      minH: minElev(p.x, p.z, p.len / 2, p.depth / 2, p.ry),
    }));
    await loadThinInstancedGlb('residential_tuff.glb', false, true, (minV, maxV) => {
      const size = maxV.subtract(minV);
      const center = minV.add(maxV).scale(0.5);
      const buf = new Float32Array(blockPlacements.length * 16);
      const q = new Quaternion();
      const s = new Vector3();
      const t = new Vector3();
      const m = new Matrix();
      const cMat = Matrix.Translation(-center.x, -minV.y, -center.z);
      blockPlacements.forEach((p, i) => {
        s.set(p.len / Math.max(size.x, 0.01), p.h / Math.max(size.y, 0.01), p.depth / Math.max(size.z, 0.01));
        Quaternion.RotationYawPitchRollToRef(p.ry, 0, 0, q);
        t.set(p.x, heights[i].maxH, p.z);
        Matrix.ComposeToRef(s, q, t, m);
        cMat.multiplyToRef(m, m);
        m.copyToArray(buf, i * 16);
      });
      return buf;
    });

    // Shared thin-instanced basalt plinths for all 9-storey blocks
    const plinthBox = MeshBuilder.CreateBox('ResPlinthBase', { size: 1 }, scene);
    plinthBox.material = plinthMat;
    plinthBox.receiveShadows = true;
    plinthBox.alwaysSelectAsActiveMesh = true;
    const pBuf = new Float32Array(blockPlacements.length * 16);
    const q = new Quaternion(), s = new Vector3(), t = new Vector3(), m = new Matrix();
    blockPlacements.forEach((p, i) => {
      const plTop = heights[i].maxH + 0.05;
      const plBot = heights[i].minH - 2.0;
      const plH = Math.max(0.5, plTop - plBot);
      s.set(p.len * 0.995, plH, p.depth * 0.995);
      Quaternion.RotationYawPitchRollToRef(p.ry, 0, 0, q);
      t.set(p.x, plBot + plH / 2, p.z);
      Matrix.ComposeToRef(s, q, t, m);
      m.copyToArray(pBuf, i * 16);
    });
    plinthBox.thinInstanceSetBuffer('matrix', pBuf, 16, true);
    shadowGen?.addShadowCaster(plinthBox, false);
  }

  // 3. Instanced Trees (tree_oak.glb + tree_poplar.glb) with MATERIAL_ALPHATEST, cleanly grounded above terrain
  const oaks = world.treesNear.filter((t) => t.kind % 3 !== 1);
  const poplars = world.treesNear.filter((t) => t.kind % 3 === 1);
  const buildTreeMatrices = (list: { x: number; z: number; s: number }[], scaleMul = 1) => (minV: Vector3) => {
    const buf = new Float32Array(list.length * 16);
    const q = new Quaternion(), s = new Vector3(), t = new Vector3(), m = new Matrix();
    list.forEach((tr, i) => {
      const sc = tr.s * scaleMul;
      s.set(sc, sc, sc);
      Quaternion.RotationYawPitchRollToRef(((i * 2.399) % (Math.PI * 2)), 0, 0, q);
      t.set(tr.x, elev(tr.x, tr.z) + 0.02 - minV.y * sc, tr.z);
      Matrix.ComposeToRef(s, q, t, m);
      m.copyToArray(buf, i * 16);
    });
    return buf;
  };
  const allOaks = [...oaks, ...world.treesFar.slice(0, 320)];
  if (allOaks.length > 0) await loadThinInstancedGlb('tree_oak.glb', true, false, buildTreeMatrices(allOaks, 1.0));
  if (poplars.length > 0) await loadThinInstancedGlb('tree_poplar.glb', true, false, buildTreeMatrices(poplars, 0.85));

  // 4. Instanced Playgrounds (playhouse.glb) on all verified 2GIS + OSM playgrounds
  const playPois = world.pois.filter((p) => p.category === 'playground');
  if (playPois.length > 0) {
    await loadThinInstancedGlb('playhouse.glb', false, true, (minV, maxV) => {
      const size = maxV.subtract(minV);
      const center = minV.add(maxV).scale(0.5);
      const buf = new Float32Array(playPois.length * 16);
      const q = new Quaternion(), s = new Vector3(), t = new Vector3(), m = new Matrix();
      const cMat = Matrix.Translation(-center.x, -minV.y, -center.z);
      playPois.forEach((p, i) => {
        const ry = autoFaceNearestStreetBabylon({ x: p.x, z: p.z, ry: (i * 1.1) % (Math.PI * 2) }, world.roads);
        s.set(5.5 / Math.max(size.x, 0.01), 3.2 / Math.max(size.y, 0.01), 4.5 / Math.max(size.z, 0.01));
        Quaternion.RotationYawPitchRollToRef(ry, 0, 0, q);
        t.set(p.x, elev(p.x, p.z) + 0.16, p.z);
        Matrix.ComposeToRef(s, q, t, m);
        cMat.multiplyToRef(m, m);
        m.copyToArray(buf, i * 16);
      });
      return buf;
    });
  }

  // 5. Streetlamps (thin-instanced pole + glowing warm bulb for Sunset/Night!)
  if (world.lamps.length > 0) {
    const poleMat = new PBRMaterial('LampPoleMat', scene);
    poleMat.albedoColor = Color3.FromHexString('#343940');
    poleMat.metallic = 0.75;
    poleMat.roughness = 0.4;
    const bulbMat = new PBRMaterial('LampBulbMat', scene);
    bulbMat.albedoColor = Color3.FromHexString('#fff4d6');
    bulbMat.emissiveColor = Color3.FromHexString('#ffca74');
    bulbMat.emissiveIntensity = 0.2;
    lampBulbMats.push(bulbMat);

    const pole = MeshBuilder.CreateCylinder('LampPole', { height: 6.8, diameterTop: 0.12, diameterBottom: 0.20, tessellation: 6 }, scene);
    pole.material = poleMat;
    pole.alwaysSelectAsActiveMesh = true;
    const bulb = MeshBuilder.CreateSphere('LampBulb', { diameter: 0.48, segments: 6 }, scene);
    bulb.material = bulbMat;
    bulb.alwaysSelectAsActiveMesh = true;

    const pBuf = new Float32Array(world.lamps.length * 16);
    const bBuf = new Float32Array(world.lamps.length * 16);
    const q = new Quaternion(), one = Vector3.One(), t = new Vector3(), m = new Matrix();
    world.lamps.forEach((lp, i) => {
      const gy = elev(lp.x, lp.z);
      Quaternion.RotationYawPitchRollToRef(lp.ry, 0, 0, q);
      t.set(lp.x, gy + 3.4, lp.z);
      Matrix.ComposeToRef(one, q, t, m);
      m.copyToArray(pBuf, i * 16);
      t.set(lp.x + Math.sin(lp.ry) * 0.65, gy + 6.75, lp.z + Math.cos(lp.ry) * 0.65);
      Matrix.ComposeToRef(one, q, t, m);
      m.copyToArray(bBuf, i * 16);
    });
    pole.thinInstanceSetBuffer('matrix', pBuf, 16, true);
    bulb.thinInstanceSetBuffer('matrix', bBuf, 16, true);
  }

  // 6. Moving & Parked Car Fleet (car_sedan.glb + car_suv.glb via ThinInstances)
  const trafficCars: TrafficCar[] = [];
  const sedanStatic: { x: number; z: number; ry: number }[] = [];
  const suvStatic: { x: number; z: number; ry: number }[] = [];

  // Build driving paths
  world.drivePaths.forEach((flat, pi) => {
    const pts: { x: number; z: number; d: number }[] = [];
    let acc = 0;
    for (let i = 0; i < flat.length; i += 2) {
      if (i > 0) acc += Math.hypot(flat[i] - flat[i - 2], flat[i + 1] - flat[i - 1]);
      pts.push({ x: flat[i], z: flat[i + 1], d: acc });
    }
    if (acc < 60) return;
    ([1, -1] as const).forEach((dir, li) => {
      const n = Math.max(2, Math.floor(acc / 85));
      const gap = acc / n;
      for (let i = 0; i < n; i++) {
        const isSuv = (trafficCars.length % 3) === 2;
        trafficCars.push({
          path: pts,
          total: acc,
          t: (i * gap + pi * 17 + li * 31) % acc,
          dir,
          speed: 5.0 + ((i + pi) % 3) * 0.9,
          lane: 3.1,
          ry: 0,
          init: false,
          isSuv,
          slotIndex: 0,
        });
      }
    });
  });

  world.parkedCars.forEach((c, i) => {
    if (i % 3 === 2) suvStatic.push(c);
    else sedanStatic.push(c);
  });

  const movingSedans = trafficCars.filter((c) => !c.isSuv);
  const movingSuvs = trafficCars.filter((c) => c.isSuv);
  movingSedans.forEach((c, i) => { c.slotIndex = i; });
  movingSuvs.forEach((c, i) => { c.slotIndex = i; });

  const sedanCount = movingSedans.length + sedanStatic.length;
  const suvCount = movingSuvs.length + suvStatic.length;
  const sedanBuf = new Float32Array(sedanCount * 16);
  const suvBuf = new Float32Array(suvCount * 16);

  const writeCarMat = (buf: Float32Array, idx: number, x: number, z: number, ry: number, minY: number) => {
    const fx = Math.sin(ry), fz = Math.cos(ry);
    const ec = elev(x, z);
    const ef = elev(x + fx * 1.6, z + fz * 1.6);
    const eb = elev(x - fx * 1.6, z - fz * 1.6);
    const pitch = -Math.atan2(ef - eb, 3.2);
    const roadY = Math.max(ec, (ef + eb) / 2) + 0.145 - minY;
    const q = Quaternion.RotationYawPitchRoll(ry, pitch, 0);
    const m = Matrix.Compose(Vector3.One(), q, new Vector3(x, roadY, z));
    m.copyToArray(buf, idx * 16);
  };

  let sedanMeshes: Mesh[] = [];
  let suvMeshes: Mesh[] = [];
  let sedanMinY = 0;
  let suvMinY = 0;

  if (sedanCount > 0) {
    const res = await loadThinInstancedGlb('car_sedan.glb', false, false, (minV) => {
      sedanMinY = minV.y;
      sedanStatic.forEach((c, i) => writeCarMat(sedanBuf, movingSedans.length + i, c.x, c.z, c.ry, minV.y));
      return sedanBuf;
    });
    if (res) sedanMeshes = res.meshes;
  }
  if (suvCount > 0) {
    const res = await loadThinInstancedGlb('car_suv.glb', false, false, (minV) => {
      suvMinY = minV.y;
      suvStatic.forEach((c, i) => writeCarMat(suvBuf, movingSuvs.length + i, c.x, c.z, c.ry, minV.y));
      return suvBuf;
    });
    if (res) suvMeshes = res.meshes;
  }

  const sampleRoad = (pts: { x: number; z: number; d: number }[], dist: number) => {
    const d = Math.max(0, Math.min(pts[pts.length - 1].d, dist));
    let lo = 0, hi = pts.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (pts[mid].d <= d) lo = mid; else hi = mid - 1;
    }
    const a = pts[lo], b = pts[lo + 1];
    const seg = Math.max(0.001, b.d - a.d);
    const f = (d - a.d) / seg;
    return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f };
  };

  const updateTraffic = (dt: number) => {
    if (trafficCars.length === 0) return;
    const d = Math.min(dt, 0.08);
    for (const c of trafficCars) {
      c.t += c.speed * c.dir * d;
      let wrapped = false;
      if (c.t > c.total) { c.t = 0; wrapped = true; }
      if (c.t < 0) { c.t = c.total; wrapped = true; }
      const p0 = sampleRoad(c.path, c.t);
      const pA = sampleRoad(c.path, c.t - c.dir * 1.4);
      const pB = sampleRoad(c.path, c.t + c.dir * 1.4);
      let dx = pB.x - pA.x, dz = pB.z - pA.z;
      const L = Math.hypot(dx, dz) || 1;
      dx /= L; dz /= L;
      // Right-hand lane offset in LH (+X East, +Z North): right vector of (dx, dz) is (dz, -dx)
      const wx = p0.x + dz * c.lane;
      const wz = p0.z - dx * c.lane;
      const want = Math.atan2(dx, dz);
      if (wrapped || !c.init) { c.ry = want; c.init = true; }
      else {
        let da = want - c.ry;
        da = Math.atan2(Math.sin(da), Math.cos(da));
        c.ry += da * (1 - Math.exp(-d * 14));
      }
      if (c.isSuv) writeCarMat(suvBuf, c.slotIndex, wx, wz, c.ry, suvMinY);
      else writeCarMat(sedanBuf, c.slotIndex, wx, wz, c.ry, sedanMinY);
    }
    for (const m of sedanMeshes) m.thinInstanceBufferUpdated('matrix');
    for (const m of suvMeshes) m.thinInstanceBufferUpdated('matrix');
  };

  // Run one initial tick so moving cars are immediately positioned on roads
  updateTraffic(0.016);

  return { emissiveGlassMats, lampBulbMats, updateTraffic };
}
