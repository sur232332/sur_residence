import React, { useEffect, useRef, useState } from 'react';
import {
  ArcRotateCamera,
  CascadedShadowGenerator,
  Color3,
  Color4,
  DefaultRenderingPipeline,
  DirectionalLight,
  Engine,
  HDRCubeTexture,
  HemisphericLight,
  ImageProcessingConfiguration,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  ShadowGenerator,
  SSAO2RenderingPipeline,
  Texture,
  Vector3,
} from '@babylonjs/core';
import { SkyMaterial } from '@babylonjs/materials';
import { AMENITIES, AmenityId } from '@/config/avanAmenities';
import { AMENITY_ICONS } from '@/components/ui/AmenityBar';
import {
  applyFlatZones,
  buildBabylonSatellitePatchMesh,
  buildBabylonTerrainMesh,
  elev,
  FlatZone,
  loadBabylonTerrain,
  lonLatToBabylonXZ,
} from './babylonTerrain';
import { loadEsriSatelliteTexture } from './babylonTextures';
import {
  autoFaceNearestStreetBabylon,
  BabLabel,
  BabPlacement,
  buildBabylonProceduralCity,
  computeBabylonPlacement,
  loadBabylonWorldData,
} from './babylonWorldBuilder';
import { loadBabylonModels } from './babylonModels';

export type MapCommand = { nonce: number } & (
  | { type: 'fly'; id: AmenityId }
  | { type: 'overview' }
  | { type: 'zoom'; factor: number }
  | { type: 'view'; top: boolean }
);

interface Props {
  selectedId: AmenityId | null;
  command: MapCommand | null;
  onSelect: (id: AmenityId) => void;
  satellite: boolean;
  timeOfDay: number; // 6.0 .. 23.5 (13.0 = Day, 18.75 = Sunset, 21.5 = Night)
}

interface Flight {
  t: number;
  dur: number;
  fromAlpha: number;
  toAlpha: number;
  fromBeta: number;
  toBeta: number;
  fromRadius: number;
  toRadius: number;
  fromTarget: Vector3;
  toTarget: Vector3;
}

const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

const LABEL_LIFT: Record<string, number> = {
  square: 0,
  playground: 22,
  hospital: 0,
  school: 20,
  shopping: 0,
  daycare: 0,
  sports: 0,
  culture: 10,
  shop: 2,
};

const POI_STYLE: Record<string, string> = {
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

/** Helper: convert legacy Three.js amenity z (-North) to Babylon LH z (+North) */
const amBabXZ = (a: { x: number; z: number }): [number, number] => [a.x, -a.z];

export const BabylonMasterplan: React.FC<Props> = ({
  selectedId,
  command,
  onSelect,
  satellite,
  timeOfDay,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [fps, setFps] = useState(60);
  const [poiLabels, setPoiLabels] = useState<BabLabel[]>([]);
  const [streetLabels, setStreetLabels] = useState<BabLabel[]>([]);
  const [houseLabels, setHouseLabels] = useState<BabLabel[]>([]);

  // Refs to DOM elements for zero-rerender 60fps label projection
  const amElRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const poiElRefs = useRef<(HTMLDivElement | null)[]>([]);
  const streetElRefs = useRef<(HTMLDivElement | null)[]>([]);
  const houseElRefs = useRef<(HTMLDivElement | null)[]>([]);

  // Mutable refs for live scene handles
  const stateRef = useRef<{
    scene: Scene | null;
    camera: ArcRotateCamera | null;
    sun: DirectionalLight | null;
    hemi: HemisphericLight | null;
    skyMat: SkyMaterial | null;
    satMesh: Mesh | null;
    terrainMesh: Mesh | null;
    greenMesh: Mesh | null;
    emissiveMats: PBRMaterial[];
    lampMats: PBRMaterial[];
    asphaltMats: PBRMaterial[];
    flight: Flight | null;
    poiList: BabLabel[];
    streetList: BabLabel[];
    houseList: BabLabel[];
  }>({
    scene: null,
    camera: null,
    sun: null,
    hemi: null,
    skyMat: null,
    satMesh: null,
    terrainMesh: null,
    greenMesh: null,
    emissiveMats: [],
    lampMats: [],
    asphaltMats: [],
    flight: null,
    poiList: [],
    streetList: [],
    houseList: [],
  });

  // Apply Day / Sunset / Night lighting smoothly whenever timeOfDay changes
  const applyTimeOfDay = (hour: number) => {
    const st = stateRef.current;
    const { scene, sun, hemi, skyMat, emissiveMats, lampMats, asphaltMats } = st;
    if (!scene || !sun || !hemi || !skyMat) return;

    // 6.0 (dawn) .. 13.0 (noon) .. 18.75 (sunset) .. 21.5+ (night)
    const dayArc = Math.sin(Math.max(0, Math.min(1, (hour - 6.0) / 13.5)) * Math.PI);
    const nightFactor = hour >= 18.0 ? Math.min(1, (hour - 18.0) / 2.2) : hour <= 6.8 ? Math.min(1, (6.8 - hour) / 1.0) : 0;
    const sunsetFactor = Math.exp(-Math.pow((hour - 18.6) / 1.15, 2));

    // Sun direction vector
    const az = ((hour - 6.0) / 14.0) * Math.PI - Math.PI * 0.25;
    const elevRad = Math.max(0.06, dayArc * 1.05);
    const sx = Math.cos(elevRad) * Math.cos(az);
    const sy = Math.sin(elevRad);
    const sz = Math.cos(elevRad) * Math.sin(az);
    sun.direction.set(-sx, -sy, -sz).normalize();
    sun.position.set(sx * 900, sy * 900, sz * 900);

    // SkyMaterial inclination: 0 = zenith, 0.48 = horizon, 0.56 = night
    skyMat.inclination = 0.52 - dayArc * 0.44 + nightFactor * 0.08;
    skyMat.azimuth = 0.25 + (hour - 12) * 0.025;
    skyMat.turbidity = 4 + sunsetFactor * 8;
    skyMat.luminance = Math.max(0.18, 1.05 - nightFactor * 0.85);
    skyMat.rayleigh = 1.4 + sunsetFactor * 2.2;

    // Directional & Hemisphere Light
    const dayCol = new Color3(1.0, 0.92, 0.82);
    const sunCol = new Color3(1.0, 0.55, 0.28);
    const nightCol = new Color3(0.32, 0.44, 0.72);
    let dCol = Color3.Lerp(dayCol, sunCol, sunsetFactor);
    dCol = Color3.Lerp(dCol, nightCol, nightFactor);
    sun.diffuse = dCol;
    sun.intensity = Math.max(0.35, 2.8 * (1 - nightFactor * 0.82) * (1 - sunsetFactor * 0.25));

    hemi.diffuse = Color3.Lerp(new Color3(0.78, 0.88, 1.0), new Color3(0.18, 0.26, 0.48), nightFactor);
    hemi.groundColor = Color3.Lerp(new Color3(0.42, 0.36, 0.28), new Color3(0.08, 0.10, 0.16), nightFactor);
    hemi.intensity = Math.max(0.28, 0.82 - nightFactor * 0.52);

    // HDR Environment reflections intensity
    scene.environmentIntensity = Math.max(0.22, 0.85 - nightFactor * 0.6);

    // Atmospheric fog
    const fogDay = new Color3(0.84, 0.81, 0.76);
    const fogSun = new Color3(0.78, 0.56, 0.44);
    const fogNight = new Color3(0.09, 0.12, 0.22);
    let fCol = Color3.Lerp(fogDay, fogSun, sunsetFactor);
    fCol = Color3.Lerp(fCol, fogNight, nightFactor);
    scene.fogColor = fCol;
    scene.clearColor = new Color4(fCol.r, fCol.g, fCol.b, 1);

    // Emissive apartment windows & porch lights
    const winGlow = 0.18 + sunsetFactor * 1.1 + nightFactor * 2.4;
    for (const m of emissiveMats) {
      const isPorch = /porchled/i.test(m.name);
      m.emissiveIntensity = isPorch ? (0.8 + nightFactor * 4.0) : winGlow;
    }

    // Glowing streetlamp bulbs
    const lampGlow = 0.15 + sunsetFactor * 1.8 + nightFactor * 4.5;
    for (const m of lampMats) m.emissiveIntensity = lampGlow;

    // Subtle night-time specular road reflection
    for (const m of asphaltMats) {
      m.roughness = 0.84 - nightFactor * 0.46;
      m.metallic = 0.04 + nightFactor * 0.16;
    }
  };

  // Main Babylon.js Engine + Scene bootstrap
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let disposed = false;

    const engine = new Engine(canvas, true, {
      antialias: true,
      adaptToDeviceRatio: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    // Cap pixel ratio at 1.5 for 60+ FPS on Intel Iris Xe
    engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, 1.5));

    const scene = new Scene(engine);
    scene.useRightHandedSystem = false; // Left-Handed (+X East, +Z North, +Y Up)
    scene.fogMode = Scene.FOGMODE_LINEAR;
    scene.fogStart = 1400;
    scene.fogEnd = 4200;
    scene.imageProcessingConfiguration.toneMappingEnabled = true;
    scene.imageProcessingConfiguration.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    scene.imageProcessingConfiguration.exposure = 1.05;
    scene.imageProcessingConfiguration.contrast = 1.08;

    // ArcRotateCamera: starts overlooking Babajanyan 18/13 & central Avan
    const camera = new ArcRotateCamera(
      'AvanCam',
      Math.PI * 0.62,
      Math.PI * 0.30,
      580,
      new Vector3(580, 12, 220),
      scene
    );
    camera.attachControl(canvas, true);
    camera.lowerRadiusLimit = 22;
    camera.upperRadiusLimit = 2500;
    camera.lowerBetaLimit = 0.06;
    camera.upperBetaLimit = Math.PI / 2.15;
    camera.wheelPrecision = 0.35;
    camera.panningSensibility = 16;
    camera.panningAxis = new Vector3(1, 0, 1);
    camera.inertia = 0.82;
    camera.minZ = 1.5;
    camera.maxZ = 14000;
    // Cancel camera flight on user pointer interaction
    canvas.addEventListener('pointerdown', () => { stateRef.current.flight = null; });
    canvas.addEventListener('wheel', () => { stateRef.current.flight = null; });

    // HDR Environment Texture for realistic glass & metallic reflections
    const hdr = new HDRCubeTexture('/hdri/kloofendal_48d_partly_cloudy_puresky_1k.hdr', scene, 256, false, true, false, true);
    scene.environmentTexture = hdr;
    scene.environmentIntensity = 0.85;

    // Procedural Sky Dome (SkyMaterial)
    const skybox = MeshBuilder.CreateBox('SkyBox', { size: 12000 }, scene);
    const skyMat = new SkyMaterial('SkyMat', scene);
    skyMat.backFaceCulling = false;
    skyMat.inclination = 0.25;
    skyMat.azimuth = 0.25;
    skyMat.turbidity = 5;
    skyMat.luminance = 1.0;
    skyMat.rayleigh = 1.5;
    skybox.material = skyMat;
    skybox.infiniteDistance = true;
    skybox.isPickable = false;

    // Primary Sun (DirectionalLight) + Hemisphere Fill
    const sun = new DirectionalLight('SunLight', new Vector3(-0.55, -0.72, -0.42).normalize(), scene);
    sun.position = new Vector3(550, 720, 420);
    sun.intensity = 2.8;
    const hemi = new HemisphericLight('HemiLight', new Vector3(0, 1, 0), scene);
    hemi.intensity = 0.8;

    // CascadedShadowGenerator (4 cascades, PCF soft shadows, tuned for 60+ FPS on Intel Iris Xe)
    let shadowGen: CascadedShadowGenerator | null = null;
    try {
      shadowGen = new CascadedShadowGenerator(1024, sun);
      shadowGen.numCascades = 4;
      shadowGen.stabilizeCascades = true;
      shadowGen.lambda = 0.72;
      shadowGen.shadowMaxZ = 950;
      shadowGen.bias = 0.0012;
      shadowGen.normalBias = 0.025;
      shadowGen.usePercentageCloserFiltering = true;
      shadowGen.filteringQuality = ShadowGenerator.QUALITY_LOW;
    } catch (e) {
      console.warn('[Babylon] CascadedShadowGenerator fallback:', e);
    }

    // SSAO2RenderingPipeline (deep contact ambient occlusion for building bases, balconies & courtyards)
    let ssao: SSAO2RenderingPipeline | null = null;
    try {
      if (engine.webGLVersion >= 2) {
        ssao = new SSAO2RenderingPipeline('SSAO2', scene, { ssaoRatio: 0.4, blurRatio: 0.4 }, [camera], false);
        ssao.radius = 2.0;
        ssao.totalStrength = 0.85;
        ssao.expensiveBlur = false;
        ssao.samples = 12;
        ssao.maxZ = 750;
      }
    } catch (e) {
      console.warn('[Babylon] SSAO2 skipped:', e);
    }

    // DefaultRenderingPipeline (FXAA, Bloom, Sharpen, ACES ImageProcessing)
    const pipeline = new DefaultRenderingPipeline('DefaultPipeline', true, scene, [camera]);
    pipeline.fxaaEnabled = true;
    pipeline.bloomEnabled = true;
    pipeline.bloomThreshold = 0.82;
    pipeline.bloomWeight = 0.28;
    pipeline.bloomKernel = 48;
    pipeline.bloomScale = 0.5;
    pipeline.sharpenEnabled = true;
    pipeline.sharpen.edgeAmount = 0.16;
    pipeline.imageProcessingEnabled = true;

    stateRef.current.scene = scene;
    stateRef.current.camera = camera;
    stateRef.current.sun = sun;
    stateRef.current.hemi = hemi;
    stateRef.current.skyMat = skyMat;

    // Async load DEM terrain + GeoJSON + Esri Satellite + all 14+ Blender .glb models
    let updateTrafficFn: (dt: number) => void = () => {};
    (async () => {
      try {
        const [, world] = await Promise.all([
          loadBabylonTerrain('/data/avan_dem.json').catch(() => {}),
          loadBabylonWorldData(),
        ]);
        if (disposed) return;

        // Compute hero placements + Auto-Face Nearest Street
        const heroPlacements: Record<string, BabPlacement> = {};
        const flatZones: FlatZone[] = [];
        for (const [key, idx] of Object.entries(world.heroIndexMap)) {
          const p = computeBabylonPlacement(world.buildings[idx], idx);
          p.ry = autoFaceNearestStreetBabylon(p, world.roads);
          heroPlacements[key] = p;
          flatZones.push({ x: p.x, z: p.z, hx: p.len / 2 + 6, hz: p.depth / 2 + 6, ry: p.ry, margin: 16 });
        }
        applyFlatZones(flatZones);

        // Compute 7-10 storey residential tuff block placements + Auto-Face Nearest Street
        const heroIdxSet = new Set(Object.values(world.heroIndexMap));
        const blockPlacements: BabPlacement[] = [];
        const blockIdxSet = new Set<number>();
        world.buildings.forEach((b, i) => {
          if (b.kind !== 2 || b.levels < 8 || b.levels > 10 || heroIdxSet.has(i) || b.flat.length / 2 > 8) return;
          const p = computeBabylonPlacement(b, i);
          if (p.len < 14 || p.len > 160 || p.depth < 8 || p.depth > 18) return;
          const ry = autoFaceNearestStreetBabylon(p, world.roads);
          const segs = Math.max(1, Math.round(p.len / 24));
          const sl = p.len / segs;
          const ux = Math.cos(ry), uz = -Math.sin(ry);
          for (let s = 0; s < segs; s++) {
            const o = (s - (segs - 1) / 2) * sl;
            blockPlacements.push({ ...p, ry, x: p.x + ux * o, z: p.z + uz * o, len: sl, idx: i });
          }
          blockIdxSet.add(i);
        });

        // 1. Grass DEM terrain mesh
        const terrainMesh = buildBabylonTerrainMesh(scene, 8);
        const grassMat = new PBRMaterial('GrassTerrainMat', scene);
        const grassTex = new Texture('/textures/grass/diff.jpg', scene);
        grassTex.uScale = 1; grassTex.vScale = 1;
        grassMat.albedoTexture = grassTex;
        grassMat.albedoColor = Color3.FromHexString('#b2cc88');
        grassMat.roughness = 0.96;
        grassMat.metallic = 0.0;
        terrainMesh.material = grassMat;
        stateRef.current.terrainMesh = terrainMesh;

        // 2. Exact 15m DEM Esri World Imagery Satellite Patch
        const satInfo = loadEsriSatelliteTexture(scene);
        const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
        const mNorth = mercY(satInfo.latMax);
        const mSouth = mercY(satInfo.latMin);
        const [xMin, zBabMax] = lonLatToBabylonXZ(satInfo.lonMin, satInfo.latMax);
        const [xMax, zBabMin] = lonLatToBabylonXZ(satInfo.lonMax, satInfo.latMin);
        const satMesh = buildBabylonSatellitePatchMesh(scene, xMin, xMax, zBabMin, zBabMax, (wx, wz) => {
          const lon = 44.571 + wx / (111319.49 * Math.cos((40.218 * Math.PI) / 180));
          const lat = 40.218 + wz / 111132.95;
          const u = (lon - satInfo.lonMin) / (satInfo.lonMax - satInfo.lonMin);
          const vFrac = (mercY(lat) - mNorth) / (mSouth - mNorth);
          return [u, 1 - vFrac];
        });
        if (satMesh) {
          const satMat = new PBRMaterial('EsriSatMat', scene);
          satMat.albedoTexture = satInfo.texture;
          satMat.roughness = 0.96;
          satMat.metallic = 0.0;
          satMat.zOffset = 1; // push slightly behind roads (+0.14m, zOffset -2)
          satMesh.material = satMat;
          stateRef.current.satMesh = satMesh;
        }

        // 3. Procedural City (roads, flat parapet roofs, aprons/отмостка, basalt plinths, subdivided pitches)
        const hideSet = new Set<number>([...heroIdxSet, ...blockIdxSet]);
        const city = buildBabylonProceduralCity(scene, world, hideSet);
        city.shadowCasters.forEach((m) => shadowGen?.addShadowCaster(m, false));
        stateRef.current.greenMesh = city.greenMesh;
        stateRef.current.asphaltMats = [city.asphaltMat, city.courtAsphaltMat];

        // 4. Load all custom Blender .glb models & ThinInstances
        const loaded = await loadBabylonModels(scene, world, shadowGen, heroPlacements, blockPlacements);
        if (disposed) return;

        stateRef.current.emissiveMats = [...city.emissiveWallMats, ...loaded.emissiveGlassMats];
        stateRef.current.lampMats = loaded.lampBulbMats;
        updateTrafficFn = loaded.updateTraffic;

        // Populate projected label lists
        const filteredPois = world.pois.filter(
          (p) =>
            p.category &&
            POI_STYLE[p.category] &&
            !AMENITIES.some((a) => {
              const [ax, az] = amBabXZ(a);
              return (ax - p.x) ** 2 + (az - p.z) ** 2 < 20 * 20;
            })
        );
        stateRef.current.poiList = filteredPois;
        stateRef.current.streetList = world.streetLabels;
        stateRef.current.houseList = world.houseNumbers;
        setPoiLabels(filteredPois);
        setStreetLabels(world.streetLabels);
        setHouseLabels(world.houseNumbers);

        // Apply initial visibility & time-of-day
        if (stateRef.current.satMesh) stateRef.current.satMesh.setEnabled(satellite);
        if (stateRef.current.terrainMesh) stateRef.current.terrainMesh.setEnabled(!satellite);
        if (stateRef.current.greenMesh) stateRef.current.greenMesh.setEnabled(!satellite);
        applyTimeOfDay(timeOfDay);
        setLoading(false);
      } catch (err) {
        console.error('[Babylon] Scene init error:', err);
        setLoading(false);
      }
    })();

    // Render loop: traffic, camera flight, FPS counter & zero-rerender 2D HTML label projection
    let lastTime = performance.now();
    let fpsAccum = 0;
    let fpsFrames = 0;
    let labelTick = 0;
    const identity = Matrix.Identity();

    const projectToScreen = (wx: number, wy: number, wz: number, vp: any, tm: Matrix) => {
      const p = Vector3.Project(new Vector3(wx, wy, wz), identity, tm, vp);
      if (p.z < 0 || p.z > 1) return null;
      return { x: p.x, y: p.y };
    };

    engine.runRenderLoop(() => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      fpsAccum += dt;
      fpsFrames++;
      if (fpsAccum >= 0.5) {
        setFps(Math.round(fpsFrames / fpsAccum));
        fpsAccum = 0;
        fpsFrames = 0;
      }

      // Smooth camera flight
      const fl = stateRef.current.flight;
      if (fl) {
        fl.t += dt;
        const k = Math.min(1, fl.t / fl.dur);
        const e = ease(k);
        camera.alpha = fl.fromAlpha + (fl.toAlpha - fl.fromAlpha) * e;
        camera.beta = fl.fromBeta + (fl.toBeta - fl.fromBeta) * e;
        camera.radius = fl.fromRadius + (fl.toRadius - fl.fromRadius) * e;
        Vector3.LerpToRef(fl.fromTarget, fl.toTarget, e, camera.target);
        if (k >= 1) stateRef.current.flight = null;
      }

      updateTrafficFn(dt);
      scene.render();

      // Project HTML labels cleanly every 2nd frame
      labelTick++;
      if (labelTick % 2 === 0) {
        const w = engine.getRenderWidth();
        const h = engine.getRenderHeight();
        const dpr = w / Math.max(1, canvas.clientWidth);
        const vp = camera.viewport.toGlobal(w, h);
        const tm = scene.getTransformMatrix();
        const tgt = camera.target;
        const camDist = camera.radius;

        for (const a of AMENITIES) {
          const el = amElRefs.current[a.id];
          if (!el) continue;
          const [ax, az] = amBabXZ(a);
          const pt = projectToScreen(ax, elev(ax, az) + a.h + 2.5 + (LABEL_LIFT[a.id] ?? 0), az, vp, tm);
          if (!pt || pt.x < -60 || pt.x > w + 60 || pt.y < -40 || pt.y > h + 40) {
            el.style.display = 'none';
          } else {
            el.style.display = 'flex';
            el.style.transform = `translate3d(${pt.x / dpr}px, ${pt.y / dpr}px, 0) translate(-50%, -100%)`;
          }
        }

        // Street labels (visible at mid zoom)
        stateRef.current.streetList.forEach((s, i) => {
          const el = streetElRefs.current[i];
          if (!el) return;
          if (camDist > 1200) { el.style.display = 'none'; return; }
          const pt = projectToScreen(s.x, elev(s.x, s.z) + s.y, s.z, vp, tm);
          if (!pt || pt.x < 0 || pt.x > w || pt.y < 0 || pt.y > h) el.style.display = 'none';
          else { el.style.display = 'block'; el.style.transform = `translate3d(${pt.x / dpr}px, ${pt.y / dpr}px, 0) translate(-50%, -50%)`; }
        });

        // POI labels (visible when zoomed in < 460m)
        stateRef.current.poiList.forEach((p, i) => {
          const el = poiElRefs.current[i];
          if (!el) return;
          if (camDist > 460 || (p.x - tgt.x) ** 2 + (p.z - tgt.z) ** 2 > 290 * 290) {
            el.style.display = 'none';
            return;
          }
          const pt = projectToScreen(p.x, elev(p.x, p.z) + p.y, p.z, vp, tm);
          if (!pt || pt.x < 0 || pt.x > w || pt.y < 0 || pt.y > h) el.style.display = 'none';
          else { el.style.display = 'block'; el.style.transform = `translate3d(${pt.x / dpr}px, ${pt.y / dpr}px, 0) translate(-50%, -50%)`; }
        });

        // House numbers (visible when zoomed in < 320m)
        let shownHouses = 0;
        stateRef.current.houseList.forEach((hn, i) => {
          const el = houseElRefs.current[i];
          if (!el) return;
          if (shownHouses >= 36 || camDist > 320 || (hn.x - tgt.x) ** 2 + (hn.z - tgt.z) ** 2 > 200 * 200) {
            el.style.display = 'none';
            return;
          }
          const pt = projectToScreen(hn.x, elev(hn.x, hn.z) + hn.y, hn.z, vp, tm);
          if (!pt || pt.x < 0 || pt.x > w || pt.y < 0 || pt.y > h) el.style.display = 'none';
          else {
            shownHouses++;
            el.style.display = 'block';
            el.style.transform = `translate3d(${pt.x / dpr}px, ${pt.y / dpr}px, 0) translate(-50%, -50%)`;
          }
        });
      }
    });

    const onResize = () => engine.resize();
    window.addEventListener('resize', onResize);

    return () => {
      disposed = true;
      window.removeEventListener('resize', onResize);
      ssao?.dispose();
      pipeline.dispose();
      shadowGen?.dispose();
      scene.dispose();
      engine.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // React to Satellite toggle
  useEffect(() => {
    const st = stateRef.current;
    if (st.satMesh) st.satMesh.setEnabled(satellite);
    if (st.terrainMesh) st.terrainMesh.setEnabled(!satellite);
    if (st.greenMesh) st.greenMesh.setEnabled(!satellite);
  }, [satellite]);

  // React to Time-of-Day slider
  useEffect(() => {
    applyTimeOfDay(timeOfDay);
  }, [timeOfDay]);

  // React to MapCommands (fly, overview, zoom, 2D/3D top view)
  useEffect(() => {
    const cam = stateRef.current.camera;
    if (!command || !cam) return;
    const startFlight = (toAlpha: number, toBeta: number, toRadius: number, toTarget: Vector3, dur = 1.2) => {
      stateRef.current.flight = {
        t: 0,
        dur,
        fromAlpha: cam.alpha,
        toAlpha,
        fromBeta: cam.beta,
        toBeta,
        fromRadius: cam.radius,
        toRadius,
        fromTarget: cam.target.clone(),
        toTarget,
      };
    };
    if (command.type === 'overview') {
      startFlight(Math.PI * 0.62, Math.PI * 0.30, 880, new Vector3(320, 12, 100), 1.4);
    } else if (command.type === 'fly') {
      const a = AMENITIES.find((x) => x.id === command.id);
      if (!a) return;
      const [ax, az] = amBabXZ(a);
      const tgt = new Vector3(ax, elev(ax, az) + Math.min(a.h * 0.45, 10), az);
      const rad = Math.max(a.w, a.d) * 2.1 + a.h * 1.1 + 36;
      // View Babajanyan 18/13 from Marshal Babajanyan Street (North, +Z -> alpha = PI/2)
      const toAlpha = a.id === 'sports' || a.id === 'culture' ? Math.PI * 0.56 : Math.PI * 0.65;
      startFlight(toAlpha, Math.PI * 0.33, rad, tgt, 1.35);
    } else if (command.type === 'view') {
      startFlight(cam.alpha, command.top ? 0.08 : Math.PI * 0.30, Math.max(cam.radius, 180), cam.target.clone(), 1.1);
    } else if (command.type === 'zoom') {
      const nextR = Math.max(22, Math.min(2500, cam.radius * command.factor));
      startFlight(cam.alpha, cam.beta, nextR, cam.target.clone(), 0.4);
    }
  }, [command]);

  return (
    <div className="relative h-full w-full overflow-hidden">
      <canvas ref={canvasRef} className="block h-full w-full outline-none" />

      {/* Live Babylon.js Engine + FPS Badge */}
      <div className="pointer-events-none fixed bottom-20 left-3 z-20 rounded-xl border border-white/15 bg-slate-950/75 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 shadow-lg backdrop-blur-md sm:left-6">
        Babylon.js · {fps} FPS
      </div>

      {/* Projected 2D HTML Labels Layer */}
      <div className="pointer-events-none fixed inset-0 z-10 overflow-hidden">
        {AMENITIES.map((a) => {
          const Icon = AMENITY_ICONS[a.id];
          const sel = a.id === selectedId;
          return (
            <div
              key={a.id}
              ref={(el) => { amElRefs.current[a.id] = el; }}
              style={{ display: 'none', position: 'absolute', left: 0, top: 0, willChange: 'transform' }}
              className="flex-col items-center"
            >
              <button
                type="button"
                onClick={() => onSelect(a.id)}
                style={{ pointerEvents: 'auto' }}
                className={`flex items-center gap-1.5 whitespace-nowrap rounded-full border py-1 pl-1 pr-2.5 text-[11px] font-semibold shadow-lg backdrop-blur-md transition-colors sm:text-xs ${
                  sel
                    ? 'border-amber-300 bg-slate-950/90 text-amber-100'
                    : 'border-white/70 bg-white/85 text-slate-900 hover:bg-white'
                }`}
              >
                <span className={`flex h-5 w-5 items-center justify-center rounded-full ${sel ? 'bg-amber-300 text-slate-950' : 'bg-slate-900 text-amber-200'}`}>
                  <Icon className="h-3 w-3" />
                </span>
                <span>{a.label}</span>
              </button>
              <span className={`h-3 w-px ${sel ? 'bg-amber-300' : 'bg-white/90'}`} />
              <span className={`h-1.5 w-1.5 rounded-full ${sel ? 'bg-amber-300' : 'bg-white'} shadow`} />
            </div>
          );
        })}

        {streetLabels.map((s, i) => (
          <div
            key={`st_${i}`}
            ref={(el) => { streetElRefs.current[i] = el; }}
            style={{ display: 'none', position: 'absolute', left: 0, top: 0, willChange: 'transform' }}
            className="whitespace-nowrap rounded-md border border-slate-700/25 bg-white/85 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-slate-800 shadow-sm"
          >
            {s.text}
          </div>
        ))}

        {poiLabels.map((p, i) => (
          <div
            key={`poi_${i}`}
            ref={(el) => { poiElRefs.current[i] = el; }}
            style={{ display: 'none', position: 'absolute', left: 0, top: 0, willChange: 'transform' }}
            className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold shadow-md ${POI_STYLE[p.category || ''] || 'border-white/30 bg-slate-900/80 text-white'}`}
          >
            {p.text}
          </div>
        ))}

        {houseLabels.map((hn, i) => (
          <div
            key={`hn_${i}`}
            ref={(el) => { houseElRefs.current[i] = el; }}
            style={{ display: 'none', position: 'absolute', left: 0, top: 0, willChange: 'transform' }}
            className="rounded-md border border-slate-900/20 bg-white/90 px-1.5 py-px text-[10px] font-bold leading-tight text-slate-900 shadow"
          >
            {hn.text}
          </div>
        ))}
      </div>

      {loading && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/75 text-sm font-medium text-amber-100 backdrop-blur-md">
          Բեռնվում է Ավանի 3D քարտեզը (Babylon.js)...
        </div>
      )}
    </div>
  );
};
