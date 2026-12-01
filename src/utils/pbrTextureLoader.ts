import * as THREE from 'three';

export interface PBRTextureSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  aoMap: THREE.Texture;
}

const loader = new THREE.TextureLoader();
const singleTexCache = new Map<string, THREE.Texture>();
const pbrSetCache = new Map<string, PBRTextureSet>();

export function loadConfiguredTexture(
  url: string,
  isColorData: boolean,
  repeatX = 1,
  repeatY = 1,
  anisotropy = 16
): THREE.Texture {
  const key = `${url}_${repeatX}x${repeatY}_${isColorData ? 'srgb' : 'lin'}`;
  const cached = singleTexCache.get(key);
  if (cached) return cached;

  const tex = loader.load(url);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.colorSpace = isColorData
    ? THREE.SRGBColorSpace
    : THREE.LinearSRGBColorSpace;
  tex.needsUpdate = true;

  singleTexCache.set(key, tex);
  return tex;
}

/**
 * Loads a complete Poly Haven photographic CC0 PBR texture set
 * (Albedo in SRGBColorSpace; Normal GL, Roughness, AO in LinearSRGBColorSpace)
 */
export function loadRealPBRSet(
  folder: 'wood_deck' | 'grass' | 'plaster' | 'pavers' | 'asphalt' | 'pool_tiles',
  repeatX = 1,
  repeatY = 1,
  anisotropy = 16
): PBRTextureSet {
  const cacheKey = `${folder}_${repeatX}x${repeatY}`;
  const existing = pbrSetCache.get(cacheKey);
  if (existing) return existing;

  const base = `/textures/${folder}`;
  const set: PBRTextureSet = {
    map: loadConfiguredTexture(`${base}/diff.jpg`, true, repeatX, repeatY, anisotropy),
    normalMap: loadConfiguredTexture(`${base}/nor_gl.jpg`, false, repeatX, repeatY, anisotropy),
    roughnessMap: loadConfiguredTexture(`${base}/rough.jpg`, false, repeatX, repeatY, anisotropy),
    aoMap: loadConfiguredTexture(`${base}/ao.jpg`, false, repeatX, repeatY, anisotropy),
  };

  pbrSetCache.set(cacheKey, set);
  return set;
}

/**
 * Generates real-world metric Box-Projected UV & UV1 attributes on any BufferGeometry
 * that lacks UVs (such as architectural walls, slabs, wood decks, roads, and lawns in residence.glb)
 * so photographic Albedo, Normal, Roughness, and AO maps tile accurately in meters without stretching.
 */
export function ensureWorldBoxUVs(
  geometry: THREE.BufferGeometry,
  metersPerTile = 2.5
): void {
  if (!geometry.attributes.position) return;

  if (!geometry.attributes.normal) {
    geometry.computeVertexNormals();
  }

  // Only generate UVs if missing or marked for metric projection
  if (!geometry.attributes.uv) {
    const pos = geometry.attributes.position;
    const norm = geometry.attributes.normal;
    const count = pos.count;
    const uvs = new Float32Array(count * 2);

    for (let i = 0; i < count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);

      const nx = Math.abs(norm.getX(i));
      const ny = Math.abs(norm.getY(i));
      const nz = Math.abs(norm.getZ(i));

      let u = 0;
      let v = 0;

      if (ny >= nx && ny >= nz) {
        // Horizontal surface (ground, roof, deck, slab)
        u = x / metersPerTile;
        v = z / metersPerTile;
      } else if (nx >= nz) {
        // East / West facade wall
        u = z / metersPerTile;
        v = y / metersPerTile;
      } else {
        // North / South facade wall
        u = x / metersPerTile;
        v = y / metersPerTile;
      }

      uvs[i * 2] = u;
      uvs[i * 2 + 1] = v;
    }

    const uvAttr = new THREE.BufferAttribute(uvs, 2);
    geometry.setAttribute('uv', uvAttr);
    geometry.setAttribute('uv1', uvAttr);
  } else if (!geometry.attributes.uv1) {
    geometry.setAttribute('uv1', geometry.attributes.uv);
  }
}
