import * as THREE from 'three';
import { loadConfiguredTexture } from '@/utils/pbrTextureLoader';
import { buildApronChunk, buildDetailChunk, DetailChunk } from './avanBuild';

/**
 * Close-up ArchViz layer for the procedural OSM blocks.
 *  - 1K WebP PBR sets (scripts/avan_assets/texgen_closeup.py): tuff ashlar, porous basalt plinth, concrete apron,
 *    window interior-depth atlas + twilight emissive map
 *  - per-building near/far switch: inside NEAR_R the flat painted facade collapses in the vertex shader and the
 *    real recessed-window geometry (built lazily per 120 m chunk) takes over; outside it the reverse.
 */
export const NEAR_R = 190;
export const LOD_UNIFORMS = {
  uNearR: { value: NEAR_R },
  uCam: { value: new THREE.Vector3(0, 1e6, 0) },
};

const tex = (name: string, color: boolean) => loadConfiguredTexture(`/textures/avan/${name}.webp`, color, 1, 1, 8);

function pbr(name: string) {
  const orm = tex(`${name}_orm`, false);
  return { map: tex(`${name}_albedo`, true), normalMap: tex(`${name}_normal`, false), roughnessMap: orm, aoMap: orm };
}

/** collapse vertices of buildings on the wrong side of the near radius (keeps shadows in sync via the depth material) */
function lodPatch(src: string, far: boolean) {
  return 'attribute vec3 aBld;\nuniform float uNearR;\nuniform vec3 uCam;\n' + src.replace(
    '#include <project_vertex>',
    `#include <project_vertex>
    { float dB = distance(uCam, aBld); if (dB ${far ? '<' : '>='} uNearR) gl_Position = vec4(0.0, 0.0, 2.0, 1.0); }`,
  );
}

export function applyNearFar<M extends THREE.Material>(mat: M, far: boolean): M {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.uniforms.uNearR = LOD_UNIFORMS.uNearR;
    sh.uniforms.uCam = LOD_UNIFORMS.uCam;
    sh.vertexShader = lodPatch(sh.vertexShader, far);
  };
  const key = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => `${key()}|lod-${far ? 'far' : 'near'}`;
  mat.needsUpdate = true;
  return mat;
}

export function lodDepthMaterial(far: boolean) {
  return applyNearFar(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), far);
}

/** world-space box projection (for instanced / fitted box plinths whose own uvs are 0..1 per face) */
function worldUV(mat: THREE.MeshStandardMaterial, tile: number) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTile = { value: 1 / tile };
    sh.vertexShader = 'uniform float uTile;\n' + sh.vertexShader.replace(
      '#include <fog_vertex>',
      `#include <fog_vertex>
      {
        vec4 wpT = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wpT = instanceMatrix * wpT;
        #endif
        wpT = modelMatrix * wpT;
        vec3 wnT = normalize(inverseTransformDirection(transformedNormal, viewMatrix));
        vec2 tuv = abs(wnT.y) > 0.6 ? wpT.xz : vec2(abs(wnT.x) > abs(wnT.z) ? wpT.z : wpT.x, wpT.y);
        tuv *= uTile;
        #ifdef USE_MAP
          vMapUv = tuv;
        #endif
        #ifdef USE_NORMALMAP
          vNormalMapUv = tuv;
        #endif
        #ifdef USE_ROUGHNESSMAP
          vRoughnessMapUv = tuv;
        #endif
        #ifdef USE_AOMAP
          vAoMapUv = tuv;
        #endif
      }`,
    );
  };
  mat.customProgramCacheKey = () => `worlduv-${tile}`;
  return mat;
}

let shared: ReturnType<typeof makeMats> | null = null;
function makeMats() {
  const tuff = pbr('tuff_wall'), basalt = pbr('basalt'), apron = pbr('apron');
  const wall = new THREE.MeshStandardMaterial({
    ...tuff, vertexColors: true, roughness: 1, metalness: 0, normalScale: new THREE.Vector2(1.8, 1.8), aoMapIntensity: 0.85,
  });
  applyNearFar(wall, false);
  const glass = new THREE.MeshPhysicalMaterial({
    map: tex('glass_room_albedo', true), emissiveMap: tex('glass_room_emissive', true),
    color: '#7d93aa', emissive: new THREE.Color('#ffd2a0'), emissiveIntensity: 0,
    roughness: 0.08, metalness: 0.15, envMapIntensity: 1.5, clearcoat: 1, clearcoatRoughness: 0.04,
  });
  applyNearFar(glass, false);
  const plinth = worldUV(new THREE.MeshStandardMaterial({ ...basalt, roughness: 1, metalness: 0, normalScale: new THREE.Vector2(1.8, 1.8), aoMapIntensity: 0.9 }), 2.4);
  const apronMat = new THREE.MeshStandardMaterial({ ...apron, vertexColors: true, roughness: 1, metalness: 0, normalScale: new THREE.Vector2(1.2, 1.2), aoMapIntensity: 0.7 });
  return { wall, glass, plinth, apron: apronMat, wallDepth: lodDepthMaterial(false) };
}
/** shared (one program each) so the hybrid GLB plinths reuse the same basalt */
export function closeupMaterials() {
  if (!shared) shared = makeMats();
  return shared;
}

export function setCloseupTwilight(twilight: boolean) {
  const m = closeupMaterials();
  m.glass.emissiveIntensity = twilight ? 1.7 : 0; // warm interiors ONLY at sunset / night
  m.glass.envMapIntensity = twilight ? 0.9 : 1.5;
}

export const APRON_R = 420;

interface Layer { meshes: THREE.Mesh[] }

/**
 * Lazily builds / disposes chunk geometry around the camera; call update() every frame.
 *  - windows layer: real recessed windows inside NEAR_R (complementary to the flat far facade, per building)
 *  - apron layer:   1.5 m concrete apron + curb + plinth AO band inside APRON_R (sub-pixel further away)
 */
export class DetailLODManager {
  group = new THREE.Group();
  private win = new Map<number, Layer>();
  private apr = new Map<number, Layer>();
  private bounds: { yMin: number; yMax: number }[];
  constructor(private chunks: DetailChunk[], private aoMat: THREE.Material) {
    this.bounds = chunks.map((c) => {
      let yMin = Infinity, yMax = -Infinity;
      c.walls.forEach((w) => { yMin = Math.min(yMin, w.bld[1]); yMax = Math.max(yMax, w.bld[1]); });
      c.foots.forEach((f) => { yMin = Math.min(yMin, f.y); yMax = Math.max(yMax, f.y); });
      return { yMin, yMax };
    });
  }
  update(cam: THREE.Vector3) {
    LOD_UNIFORMS.uCam.value.copy(cam);
    const R = LOD_UNIFORMS.uNearR.value;
    let budget = 1;
    for (let i = 0; i < this.chunks.length; i++) {
      const c = this.chunks[i], b = this.bounds[i];
      const dh = Math.max(0, Math.hypot(cam.x - c.cx, cam.z - c.cz) - 86);
      const dy = cam.y < b.yMin ? b.yMin - cam.y : cam.y > b.yMax ? cam.y - b.yMax : 0;
      const lb = Math.hypot(dh, dy); // lower bound of the distance to anything in the chunk
      if (c.walls.length) {
        const has = this.win.has(i);
        // must exist before the flat facade collapses -> build synchronously when already inside R
        if (!has && lb < R + 40 && (lb < R || budget > 0)) { this.win.set(i, this.buildWin(i)); budget--; }
        else if (has && lb > R + 240) this.drop(this.win, i);
      }
      if (c.foots.length) {
        const has = this.apr.has(i);
        if (!has && lb < APRON_R && budget > 0) { this.apr.set(i, this.buildApron(i)); budget--; }
        else if (has && lb > APRON_R + 200) this.drop(this.apr, i);
      }
    }
  }
  private add(...m: THREE.Mesh[]) { this.group.add(...m); return { meshes: m }; }
  private buildWin(i: number) {
    const m = closeupMaterials();
    const g = buildDetailChunk(this.chunks[i]);
    const wall = new THREE.Mesh(g.wall, m.wall);
    wall.castShadow = wall.receiveShadow = true;
    wall.customDepthMaterial = m.wallDepth;
    const glass = new THREE.Mesh(g.glass, m.glass);
    glass.receiveShadow = true;
    return this.add(wall, glass);
  }
  private buildApron(i: number) {
    const m = closeupMaterials();
    const g = buildApronChunk(this.chunks[i]);
    const apron = new THREE.Mesh(g.apron, m.apron);
    const curb = new THREE.Mesh(g.curb, m.apron);
    apron.receiveShadow = curb.receiveShadow = true;
    const ao = new THREE.Mesh(g.plinthAO, this.aoMat);
    ao.renderOrder = 3;
    return this.add(apron, curb, ao);
  }
  private drop(map: Map<number, Layer>, i: number) {
    const l = map.get(i)!;
    l.meshes.forEach((m) => { this.group.remove(m); m.geometry.dispose(); });
    map.delete(i);
  }
  dispose() {
    [...this.win.keys()].forEach((i) => this.drop(this.win, i));
    [...this.apr.keys()].forEach((i) => this.drop(this.apr, i));
  }
  get liveCount() { return this.win.size + this.apr.size; }
}
