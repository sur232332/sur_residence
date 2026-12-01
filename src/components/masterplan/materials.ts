import * as THREE from 'three';
import { loadConfiguredTexture } from '@/utils/pbrTextureLoader';
import type { Bucket } from './kit';

// Only albedo maps are loaded (≈1/4 of a full PBR set) to keep the download light.
const diff = (folder: string) => loadConfiguredTexture(`/textures/${folder}/diff.jpg`, true, 1, 1, 8);

let waterNormal: THREE.Texture | null = null;
export function getWaterNormal() {
  if (!waterNormal) waterNormal = loadConfiguredTexture('/textures/water/waternormals.jpg', false, 1, 1, 4);
  return waterNormal;
}

let cache: Record<Bucket, THREE.Material> | null = null;
export function getCityMaterials(): Record<Bucket, THREE.Material> {
  if (cache) return cache;
  const plaster = diff('plaster');
  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
  cache = {
    concrete: std({ map: plaster, vertexColors: true, roughness: 0.88 }),
    concreteDark: std({ map: plaster, color: '#a9a49b', roughness: 0.9 }),
    wood: std({ map: diff('wood_deck'), color: '#e6bd92', roughness: 0.7 }),
    glass: new THREE.MeshPhysicalMaterial({
      color: '#6f8aa0', roughness: 0.08, metalness: 0.55, envMapIntensity: 2.2, clearcoat: 0.6, clearcoatRoughness: 0.1,
    }),
    railGlass: new THREE.MeshPhysicalMaterial({
      color: '#d4e8ef', roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.35, depthWrite: false, envMapIntensity: 1.4,
    }),
    metal: std({ color: '#2e3137', metalness: 0.7, roughness: 0.35 }),
    roof: std({ color: '#8a8782', roughness: 0.95 }),
    asphalt: std({ map: diff('asphalt'), color: '#b4b4b4', roughness: 0.95 }),
    paint: std({ color: '#f5f5f0', roughness: 0.6 }),
    pavers: std({ map: diff('pavers'), color: '#efe9de', roughness: 0.85 }),
    grass: std({ map: diff('grass'), color: '#cfe0b0', roughness: 1 }),
    poolTile: std({ map: diff('pool_tiles'), roughness: 0.3 }),
    water: new THREE.MeshPhysicalMaterial({
      color: '#33b4dc', roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.9, envMapIntensity: 1.6,
      clearcoat: 1, normalMap: getWaterNormal(), normalScale: new THREE.Vector2(0.35, 0.35),
    }),
    colored: std({ vertexColors: true, roughness: 0.8 }),
    emissive: std({ color: '#f5c451', emissive: '#f5b84a', emissiveIntensity: 1.3 }),
  };
  return cache;
}
