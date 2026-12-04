import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, Html, MapControls, Sky } from '@react-three/drei';
import * as THREE from 'three';
import { elev } from './terrain';
import { AMENITIES, Amenity, AmenityId, MAP_HALF, OVERVIEW } from '@/config/avanAmenities';
import { AMENITY_ICONS } from '@/components/ui/AmenityBar';
import { PostFX } from './PostFX';
import { AvanWorld } from './AvanWorld';
import { EsriSatelliteLayer } from './EsriSatelliteLayer';
import { ReferenceOverlayMesh } from './ReferenceOverlayMesh';
import { CourtyardEditorLayer } from './CourtyardEditorLayer';
import { CustomPlacement, CustomPropType, OverlayState } from '@/config/editorTypes';

export type MapCommand = { nonce: number } & (
  | { type: 'fly'; id: AmenityId }
  | { type: 'overview' }
  | { type: 'zoom'; factor: number }
  | { type: 'view'; top: boolean }
);

export type NodeMap = Record<string, THREE.Object3D>;
const MIN_DIST = 18;
/** park + playground, polyclinic + school, and sports + culture stand close together -> stagger their badges so they never overlap */
const LABEL_LIFT: Record<string, number> = { square: 0, playground: 26, hospital: 0, school: 24, shopping: 0, daycare: 0, sports: 0, culture: 8, shop: 2 };
const MAX_DIST = 2700;
/** phones / tablets: lighter render */
const LOW = typeof window !== 'undefined' && (window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 768);
const GOLD = '#f5c451';
const RING_GLOW = new THREE.Color(2.6, 1.9, 0.55); // >1 = emissive, picked up by the bloom
const SUN = new THREE.Vector3(-0.65, 0.33, 0.38).normalize();
const SUN_TWILIGHT = new THREE.Vector3(-0.92, 0.035, 0.38).normalize();

/** Ararat on the horizon so the map never ends in a void (scaled up: the district is ~2 km wide) */
const Horizon: React.FC = () => (
  <group scale={4.2} position={[-1500, 0, 600]}>
    <mesh position={[-700, 190, 1700]}>
      <coneGeometry args={[900, 380, 40]} />
      <meshBasicMaterial color="#aab2c6" fog={false} />
    </mesh>
    <mesh position={[-700, 330, 1700]}>
      <coneGeometry args={[237, 100, 40]} />
      <meshBasicMaterial color="#f4f2ef" fog={false} />
    </mesh>
    <mesh position={[-1260, 95, 1480]}>
      <coneGeometry args={[450, 190, 30]} />
      <meshBasicMaterial color="#b4bacb" fog={false} />
    </mesh>
  </group>
);

const Labels: React.FC<{ selectedId: AmenityId | null; onSelect: (id: AmenityId) => void }> = ({ selectedId, onSelect }) => (
  <>
    {AMENITIES.map((a) => {
      const Icon = AMENITY_ICONS[a.id];
      const sel = a.id === selectedId;
      return (
        <Html key={a.id} position={[a.x, elev(a.x, a.z) + a.h + 1.5 + LABEL_LIFT[a.id], a.z]} zIndexRange={sel ? [19, 18] : [15, 0]} style={{ pointerEvents: 'none' }}>
          <div className="flex -translate-x-1/2 -translate-y-full flex-col items-center" style={{ pointerEvents: 'auto' }}>
            <button
              type="button"
              onClick={() => onSelect(a.id)}
              className={`flex items-center gap-1.5 whitespace-nowrap rounded-full border py-1 pl-1 pr-2.5 text-[11px] font-semibold shadow-lg backdrop-blur-md transition-all sm:text-xs ${
                sel
                  ? 'scale-110 border-amber-300 bg-slate-950/90 text-amber-100'
                  : 'border-white/70 bg-white/85 text-slate-900 hover:bg-white'
              }`}
            >
              <span className={`flex h-5 w-5 items-center justify-center rounded-full ${sel ? 'bg-amber-300 text-slate-950' : 'bg-slate-900 text-amber-200'}`}>
                <Icon className="h-3 w-3" />
              </span>
              <span className="flex flex-col text-left leading-tight">
                <span>{a.label}</span>
                {sel && <span className="text-[10px] font-normal text-amber-200/80">{a.stat}</span>}
              </span>
            </button>
            <span className={`h-4 w-px ${sel ? 'bg-amber-300' : 'bg-white/90'}`} />
            <span className={`h-1.5 w-1.5 rounded-full ${sel ? 'bg-amber-300' : 'bg-white'} shadow`} />
          </div>
        </Html>
      );
    })}
  </>
);

// ───────────────────────── selection highlight ─────────────────────────
const Highlight: React.FC<{ a: Amenity | null }> = ({ a }) => {
  const glow = useRef<THREE.Mesh>(null);
  const ring = useRef<THREE.Mesh>(null);
  const shape = useMemo(() => {
    if (!a) return null;
    const g = new THREE.EdgesGeometry(new THREE.BoxGeometry(a.w * 2 + 2, a.h + 1, a.d * 2 + 2));
    g.translate(0, (a.h + 1) / 2, 0);
    return { edges: g, w: a.w * 2 + 8, d: a.d * 2 + 8, cx: 0, cz: 0 };
  }, [a]);
  const edges = shape?.edges;
  useFrame(({ clock }) => {
    if (glow.current) (glow.current.material as THREE.MeshBasicMaterial).opacity = 0.2 + Math.sin(clock.elapsedTime * 3) * 0.08;
    if (ring.current) {
      const k = 1 + Math.sin(clock.elapsedTime * 2.4) * 0.03;
      ring.current.scale.set(shape!.w * 0.78 * k, shape!.d * 0.78 * k, 1);
    }
  });
  if (!a || !edges) return null;
  return (
    <group position={[a.x, elev(a.x, a.z), a.z]}>
      <lineSegments geometry={edges} renderOrder={10}>
        <lineBasicMaterial color={GOLD} depthTest={false} transparent opacity={0.95} />
      </lineSegments>
      <mesh ref={ring} rotation-x={-Math.PI / 2} position={[shape!.cx, 0.45, shape!.cz]} scale={[shape!.w * 0.78, shape!.d * 0.78, 1]} renderOrder={9}>
        <ringGeometry args={[0.94, 1, 96]} />
        <meshBasicMaterial color={RING_GLOW} toneMapped={false} transparent opacity={0.95} depthWrite={false} />
      </mesh>
      <mesh ref={glow} rotation-x={-Math.PI / 2} position={[shape!.cx, 0.3, shape!.cz]}>
        <planeGeometry args={[shape!.w, shape!.d]} />
        <meshBasicMaterial color={GOLD} transparent opacity={0.2} depthWrite={false} />
      </mesh>
    </group>
  );
};

// ───────────────────────── shadows are static: render the shadow map only a few times ─────────────────────────
const ShadowBake: React.FC = () => {
  const gl = useThree((s) => s.gl);
  if (import.meta.env.DEV) (window as unknown as { __avanGL: unknown }).__avanGL = gl; // dev: renderer.info for perf checks
  const next = useRef(0);
  const marks = [0.15, 1, 3, 6, 12];
  useEffect(() => {
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
  }, [gl]);
  useFrame(({ clock }) => {
    if (next.current < marks.length && clock.elapsedTime >= marks[next.current]) {
      gl.shadowMap.needsUpdate = true;
      next.current += 1;
    }
  });
  return null;
};

// ───────────────────────── camera rig ─────────────────────────
interface Flight { t: number; dur: number; fromP: THREE.Vector3; toP: THREE.Vector3; fromT: THREE.Vector3; toT: THREE.Vector3 }
const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

const CameraRig: React.FC<{ command: MapCommand | null; shift: boolean }> = ({ command, shift }) => {
  const vo = useRef(0);
  const controls = useRef<any>(null);
  const camera = useThree((s) => s.camera);
  const scene = useThree((s) => s.scene);
  const gl = useThree((s) => s.gl);
  const size = useThree((s) => s.size);
  const flight = useRef<Flight | null>(null);
  // portrait / phone screens need the camera further back to show the same area
  const k = THREE.MathUtils.clamp(1.15 / (size.width / Math.max(1, size.height)), 1, 1.65);
  const overviewPos = () => new THREE.Vector3(...OVERVIEW.position).multiplyScalar(k);

  useEffect(() => {
    camera.position.copy(overviewPos());
    // dev-only hook: reproducible close-up camera for before/after ArchViz screenshots
    if (import.meta.env.DEV) {
      (window as any).__avanCam = {
        scene,
        gl,
        get: () => ({ p: camera.position.toArray(), t: controls.current?.target.toArray() }),
        set: (p: number[], t: number[]) => {
          flight.current = null;
          camera.position.set(p[0], p[1], p[2]);
          controls.current?.target.set(t[0], t[1], t[2]);
          controls.current?.update();
        },
      };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const c = controls.current;
    if (!command || !c) return;
    const begin = (toP: THREE.Vector3, toT: THREE.Vector3, dur: number) => {
      flight.current = { t: 0, dur, fromP: camera.position.clone(), toP, fromT: c.target.clone(), toT };
    };
    if (command.type === 'overview') {
      begin(overviewPos(), new THREE.Vector3(...OVERVIEW.target), 1.8);
    } else if (command.type === 'fly') {
      const a = AMENITIES.find((x) => x.id === command.id);
      if (!a) return;
      const target = new THREE.Vector3(a.x, elev(a.x, a.z) + Math.min(a.h * 0.4, 14), a.z);
      const dist = (Math.max(a.w, a.d) * 1.9 + a.h * 0.9 + 22) * k;
      const dir = new THREE.Vector3(...(a.view ?? [-0.55, 0.62, 0.6])).normalize();
      const toP = target.clone().add(dir.multiplyScalar(dist));
      begin(toP, target, 2.0);
    } else if (command.type === 'view') {
      // smooth 90 deg top-down <-> back to the isometric overview angle, same target and distance
      const off = camera.position.clone().sub(c.target);
      const len = Math.max(off.length(), 120);
      const dir = command.top
        ? new THREE.Vector3(0, 1, 0.015)
        : new THREE.Vector3(...OVERVIEW.position).sub(new THREE.Vector3(...OVERVIEW.target)).normalize();
      begin(c.target.clone().add(dir.normalize().multiplyScalar(len)), c.target.clone(), 1.6);
    } else {
      const off = camera.position.clone().sub(c.target);
      const len = THREE.MathUtils.clamp(off.length() * command.factor, MIN_DIST, MAX_DIST * k);
      begin(c.target.clone().add(off.setLength(len)), c.target.clone(), 0.45);
    }
      // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [command]);

  useFrame((_, dt) => {
    const c = controls.current;
    if (!c) return;
    // phones: the info card covers the lower part of the screen -> lift the scene so the selected building stays visible
    const want = shift && size.width < 640 ? size.height * 0.2 : 0;
    if (Math.abs(vo.current - want) > 0.5) {
      vo.current += (want - vo.current) * Math.min(1, dt * 5);
      const cam0 = camera as THREE.PerspectiveCamera;
      if (Math.abs(vo.current) < 0.5) cam0.clearViewOffset();
      else cam0.setViewOffset(size.width, size.height, 0, vo.current, size.width, size.height);
    }
    // huge far plane -> raise the near plane with the distance so nothing z-fights
    const cam = camera as THREE.PerspectiveCamera;
    const nn = THREE.MathUtils.clamp(camera.position.distanceTo(c.target) * 0.03, 0.8, 30);
    if (Math.abs(cam.near - nn) > nn * 0.08) { cam.near = nn; cam.updateProjectionMatrix(); }
    const f = flight.current;
    if (f) {
      f.t += Math.min(dt, 0.1);
      const k = Math.min(1, f.t / f.dur);
      const e = ease(k);
      camera.position.lerpVectors(f.fromP, f.toP, e);
      c.target.lerpVectors(f.fromT, f.toT, e);
      if (k >= 1) flight.current = null;
    } else {
      const lim = MAP_HALF;
      const tx = THREE.MathUtils.clamp(c.target.x, -lim, lim);
      const tz = THREE.MathUtils.clamp(c.target.z, -lim, lim);
      const dx = tx - c.target.x, dz = tz - c.target.z;
      if (dx || dz) { c.target.x += dx; c.target.z += dz; camera.position.x += dx; camera.position.z += dz; }
    }
  });

  return (
    <MapControls
      ref={controls}
      makeDefault
      target={OVERVIEW.target}
      enableDamping
      dampingFactor={0.08}
      zoomSpeed={0.9}
      rotateSpeed={0.7}
      panSpeed={0.9}
      minDistance={MIN_DIST}
      maxDistance={MAX_DIST * k}
      minPolarAngle={0}
      maxPolarAngle={Math.PI / 2.35}
      screenSpacePanning={false}
      zoomToCursor
      onStart={() => { flight.current = null; }}
    />
  );
};

// ───────────────────────── scene ─────────────────────────
interface Props {
  selectedId: AmenityId | null;
  command: MapCommand | null;
  onSelect: (id: AmenityId) => void;
  satellite: boolean;
  twilight: boolean;
  overlay: OverlayState;
  onPickOverlayWorldPoint: (pt: [number, number]) => void;
  customItems: CustomPlacement[];
  editorActive: boolean;
  editorPropType: CustomPropType;
  editorRotationDeg: number;
  onPlaceCustomProp: (x: number, z: number) => void;
}

export const MasterplanScene: React.FC<Props> = ({
  selectedId,
  command,
  onSelect,
  satellite,
  twilight,
  overlay,
  onPickOverlayWorldPoint,
  customItems,
  editorActive,
  editorPropType,
  editorRotationDeg,
  onPlaceCustomProp,
}) => {
  const [ready, setReady] = useState(false);
  const [terrainVersion, setTerrainVersion] = useState(0);
  const onReady = useCallback(() => {
    setReady(true);
    setTerrainVersion((v) => v + 1);
  }, []);
  const onHero = useCallback((id: string) => onSelect(id as AmenityId), [onSelect]);
  const selected = AMENITIES.find((a) => a.id === selectedId) ?? null;
  const sunDir = twilight ? SUN_TWILIGHT : SUN;
  const sunPos = useMemo(() => sunDir.clone().multiplyScalar(1600).toArray() as [number, number, number], [sunDir]);
  return (
    <Canvas
      dpr={LOW ? [1, 1.25] : [1, 1.5]}
      shadows="soft"
      gl={{ antialias: true, powerPreference: 'high-performance', toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.05 }}
      camera={{ position: OVERVIEW.position, fov: 45, near: 2, far: 16000 }}
      className="h-full w-full"
    >
      <Sky
        distance={9000}
        sunPosition={sunDir.toArray() as [number, number, number]}
        turbidity={twilight ? 10 : 5}
        rayleigh={twilight ? 3.2 : 1.4}
        mieCoefficient={twilight ? 0.012 : 0.004}
        mieDirectionalG={0.85}
      />
      <fog attach="fog" args={[twilight ? '#242c44' : '#d8cbb8', 1700, 4300]} />
      <Suspense fallback={null}>
        <Environment files="/hdri/kloofendal_48d_partly_cloudy_puresky_1k.hdr" environmentIntensity={twilight ? 0.24 : 0.75} />
      </Suspense>
      <hemisphereLight args={[twilight ? '#3c5285' : '#cfe0ff', twilight ? '#1d2233' : '#7d6b4f', twilight ? 0.55 : 0.85]} />
      <directionalLight
        position={sunPos}
        intensity={twilight ? 1.15 : 3.1}
        color={twilight ? '#ff9352' : '#ffd7a8'}
        castShadow
        shadow-mapSize={LOW ? [2048, 2048] : [4096, 4096]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.6}
        shadow-camera-left={-1650}
        shadow-camera-right={1650}
        shadow-camera-top={1650}
        shadow-camera-bottom={-1650}
        shadow-camera-near={200}
        shadow-camera-far={4200}
      />
      <Horizon />
      <EsriSatelliteLayer visible={satellite} terrainVersion={terrainVersion} />
      <AvanWorld satellite={satellite} twilight={twilight} onReady={onReady} onSelect={onHero} />
      <ReferenceOverlayMesh
        overlay={overlay}
        terrainVersion={terrainVersion}
        onPickWorldPoint={onPickOverlayWorldPoint}
      />
      <CourtyardEditorLayer
        items={customItems}
        editorActive={editorActive}
        activeType={editorPropType}
        rotationDeg={editorRotationDeg}
        onPlace={onPlaceCustomProp}
      />
      {AMENITIES.map((a) => (
        <mesh
          key={a.id}
          visible={false}
          position={[a.x, elev(a.x, a.z) + a.h / 2, a.z]}
          onClick={(e) => { if (e.delta > 8) return; e.stopPropagation(); onSelect(a.id); }}
          onPointerOver={() => { document.body.style.cursor = 'pointer'; }}
          onPointerOut={() => { document.body.style.cursor = ''; }}
        >
          <boxGeometry args={[a.w * 2, a.h, a.d * 2]} />
        </mesh>
      ))}
      <Highlight a={selected} />
      <Labels selectedId={selectedId} onSelect={onSelect} />
      <CameraRig command={command} shift={!!selectedId} />
      {ready && <ShadowBake />}
      <PostFX />
    </Canvas>
  );
};
