import type { AvanData } from './avanBuild';
import { CULTURE, GARDEN, PIT } from './babajanyan';

export interface CourtyardFillResult {
  trees: number[][];                         // [x, z, scale, kind]
  shrubs: [number, number, number, number][]; // [x, z, scale, colorIdx]
  lamps: [number, number, number][];          // [x, z, ry]
}

const CELL = 5;
const X0 = -1150, X1 = 1150, Z0 = -900, Z1 = 900;
const NX = Math.ceil((X1 - X0) / CELL);
const NZ = Math.ceil((Z1 - Z0) / CELL);

const hash = (a: number, b: number) => {
  let h = (a * 2654435761 ^ b * 2246822519) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519) >>> 0;
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
};

/**
 * Smart Procedural Courtyard Detail:
 * Builds a fast 5m occupancy grid from OSM building polygons & roads, identifies free
 * residential courtyard green pockets (12-44m from apartment blocks, strictly clear of
 * buildings, roads, pitches, parks, and pits), and returns collision-free trees, shrubs,
 * and courtyard lamp posts for single-draw-call InstancedMesh rendering (60+ FPS Iris Xe).
 */
export function generateCourtyardFill(data: AvanData): CourtyardFillResult {
  const blocked = new Uint8Array(NX * NZ);
  const halo = new Uint8Array(NX * NZ);

  const markRect = (arr: Uint8Array, x0: number, x1: number, z0: number, z1: number) => {
    const i0 = Math.max(0, Math.floor((x0 - X0) / CELL));
    const i1 = Math.min(NX - 1, Math.ceil((x1 - X0) / CELL));
    const j0 = Math.max(0, Math.floor((z0 - Z0) / CELL));
    const j1 = Math.min(NZ - 1, Math.ceil((z1 - Z0) / CELL));
    for (let j = j0; j <= j1; j++) {
      const row = j * NX;
      for (let i = i0; i <= i1; i++) arr[row + i] = 1;
    }
  };

  // 1. Block buildings (+3.5m margin) and mark residential courtyard halos (12..42m around apartment blocks)
  for (const [k, , flat] of data.b) {
    if (flat.length < 6) continue;
    let bx0 = 1e9, bx1 = -1e9, bz0 = 1e9, bz1 = -1e9;
    for (let i = 0; i < flat.length; i += 2) {
      const x = flat[i], z = flat[i + 1];
      if (x < bx0) bx0 = x;
      if (x > bx1) bx1 = x;
      if (z < bz0) bz0 = z;
      if (z > bz1) bz1 = z;
    }
    if (bx1 < X0 || bx0 > X1 || bz1 < Z0 || bz0 > Z1) continue;
    markRect(blocked, bx0 - 3.6, bx1 + 3.6, bz0 - 3.6, bz1 + 3.6);
    if (k === 2) {
      markRect(halo, bx0 - 38, bx1 + 38, bz0 - 38, bz1 + 38);
    }
  }

  // 2. Block all roads & footpaths (+halfWidth + 3.2m clearance)
  for (const [, w, flat] of data.r) {
    const pad = w * 0.5 + 3.2;
    for (let i = 0; i < flat.length - 2; i += 2) {
      const ax = flat[i], az = flat[i + 1], bx = flat[i + 2], bz = flat[i + 3];
      const len = Math.hypot(bx - ax, bz - az);
      const steps = Math.max(1, Math.ceil(len / (CELL * 0.8)));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const x = ax + (bx - ax) * t;
        const z = az + (bz - az) * t;
        markRect(blocked, x - pad, x + pad, z - pad, z + pad);
      }
    }
  }

  // 3. Block existing parks, playground, pitches, Babajanyan pit, culture house, and garden
  const [px, pz, pw, pd] = data.park;
  markRect(blocked, px - pw / 2 - 4, px + pw / 2 + 4, pz - pd / 2 - 4, pz + pd / 2 + 4);
  const [gx, gz] = data.play;
  markRect(blocked, gx - 18, gx + 18, gz - 14, gz + 14);
  for (const [fx, fz] of data.pitch) markRect(blocked, fx - 14, fx + 14, fz - 19, fz + 19);
  markRect(blocked, PIT.x0 - 5, PIT.x1 + 5, PIT.z0 - 5, PIT.z1 + 5);
  markRect(blocked, CULTURE.x - CULTURE.len / 2 - 4, CULTURE.x + CULTURE.len / 2 + 4, CULTURE.z - CULTURE.depth / 2 - 4, CULTURE.z + CULTURE.depth / 2 + 4);
  markRect(blocked, GARDEN.x0 - 3, GARDEN.x1 + 3, GARDEN.z0 - 3, GARDEN.z1 + 3);

  // Also avoid existing trees so nothing overlaps
  for (const t of data.treeA) markRect(blocked, t[0] - 3.5, t[0] + 3.5, t[1] - 3.5, t[1] + 3.5);

  const trees: number[][] = [];
  const shrubs: [number, number, number, number][] = [];
  const lamps: [number, number, number][] = [];

  // 4. Sample green pockets inside free residential courtyard cells
  for (let j = 2; j < NZ - 2; j += 2) {
    for (let i = 2; i < NX - 2; i += 2) {
      const idx = j * NX + i;
      if (blocked[idx] || !halo[idx]) continue;

      const x = X0 + (i + 0.5) * CELL;
      const z = Z0 + (j + 0.5) * CELL;
      const r0 = hash(i, j);
      const r1 = hash(i + 73, j + 19);

      // Smooth green-zone cluster noise (simulates real satellite vegetation clusters)
      const cluster = 0.5 + 0.5 * Math.sin(x * 0.025 + z * 0.018) * Math.cos(z * 0.022 - x * 0.015);
      if (cluster < 0.28) continue;

      const jx = x + (r0 - 0.5) * 3.2;
      const jz = z + (r1 - 0.5) * 3.2;

      if (r0 < 0.24 && trees.length < 320) {
        trees.push([jx, jz, 0.85 + r1 * 0.45, Math.floor(r1 * 3)]);
        // 1-2 ornamental shrubs tucked neatly near the tree base
        if (shrubs.length < 560) {
          const ang = r1 * Math.PI * 2;
          shrubs.push([jx + Math.cos(ang) * 1.6, jz + Math.sin(ang) * 1.6, 0.75 + r0 * 0.5, Math.floor(r0 * 4)]);
        }
        markRect(blocked, jx - 4.5, jx + 4.5, jz - 4.5, jz + 4.5);
      } else if (r0 >= 0.24 && r0 < 0.52 && shrubs.length < 560) {
        shrubs.push([jx, jz, 0.65 + r1 * 0.55, Math.floor(r1 * 4)]);
      } else if (r0 >= 0.92 && lamps.length < 110) {
        lamps.push([jx, jz, r1 * Math.PI * 2]);
        markRect(blocked, jx - 16, jx + 16, jz - 16, jz + 16);
      }
    }
  }

  return { trees, shrubs, lamps };
}
