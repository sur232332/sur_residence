// Noerling masterplan data. World units = metres. three.js axes: x east, y up, z south.
export * from './avanAmenities';

export interface TowerSpec { x: number; z: number; w: number; d: number; floors: number; rot: number; tint: 0 | 1 | 2; variant: number }
const P = Math.PI;
export const TOWERS: TowerSpec[] = [
  { x: -52, z: -35, w: 26, d: 14, floors: 12, rot: 0, tint: 0, variant: 0 },
  { x: 52, z: -35, w: 26, d: 14, floors: 14, rot: 0, tint: 1, variant: 1 },
  { x: 0, z: -38, w: 24, d: 14, floors: 16, rot: 0, tint: 2, variant: 2 },
  { x: -55, z: 30, w: 26, d: 14, floors: 10, rot: P / 2, tint: 1, variant: 3 },
  { x: 55, z: 30, w: 26, d: 14, floors: 12, rot: -P / 2, tint: 0, variant: 4 },
  { x: -45, z: -115, w: 26, d: 14, floors: 15, rot: 0, tint: 2, variant: 5 },
  { x: 45, z: -115, w: 26, d: 14, floors: 13, rot: 0, tint: 0, variant: 6 },
  { x: 0, z: -132, w: 24, d: 14, floors: 17, rot: 0, tint: 1, variant: 7 },
  { x: -45, z: 100, w: 26, d: 14, floors: 13, rot: P, tint: 1, variant: 8 },
  { x: 45, z: 100, w: 26, d: 14, floors: 15, rot: P, tint: 2, variant: 9 },
  { x: 0, z: 128, w: 24, d: 14, floors: 11, rot: P, tint: 0, variant: 10 },
  { x: -117, z: 88, w: 26, d: 14, floors: 10, rot: 0, tint: 2, variant: 11 },
  { x: -117, z: 128, w: 26, d: 14, floors: 14, rot: 0, tint: 0, variant: 12 },
  { x: 117, z: 35, w: 26, d: 14, floors: 11, rot: 0, tint: 1, variant: 13 },
  { x: -117, z: 35, w: 26, d: 14, floors: 9, rot: 0, tint: 0, variant: 14 },
];

export interface RoadLine { dir: 'x' | 'z'; at: number; from: number; to: number; w: number; main?: boolean }
export const WORLD_HALF = 330;
export const CORE = 165;
export const ROADS: RoadLine[] = [
  { dir: 'x', at: -60, from: -WORLD_HALF, to: WORLD_HALF, w: 12, main: true },
  { dir: 'x', at: 60, from: -WORLD_HALF, to: WORLD_HALF, w: 10 },
  { dir: 'x', at: -155, from: -WORLD_HALF, to: WORLD_HALF, w: 10 },
  { dir: 'x', at: 155, from: -WORLD_HALF, to: WORLD_HALF, w: 10 },
  { dir: 'z', at: -80, from: -WORLD_HALF, to: WORLD_HALF, w: 10 },
  { dir: 'z', at: 80, from: -WORLD_HALF, to: WORLD_HALF, w: 10 },
  { dir: 'z', at: -155, from: -WORLD_HALF, to: WORLD_HALF, w: 10 },
  { dir: 'z', at: 155, from: -WORLD_HALF, to: WORLD_HALF, w: 10 },
];

