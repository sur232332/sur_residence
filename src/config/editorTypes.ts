export const AVAN_LAT0 = 40.218;
export const AVAN_LON0 = 44.571;
const KX = 111319.49 * Math.cos((AVAN_LAT0 * Math.PI) / 180);
const KZ = 111132.95;

export function worldToLonLat(x: number, z: number): [number, number] {
  return [
    Number((AVAN_LON0 + x / KX).toFixed(6)),
    Number((AVAN_LAT0 - z / KZ).toFixed(6)),
  ];
}

export function lonLatToWorld(lon: number, lat: number): [number, number] {
  return [(lon - AVAN_LON0) * KX, -(lat - AVAN_LAT0) * KZ];
}

export type CustomPropType =
  | 'playhouse'
  | 'swing'
  | 'pitch'
  | 'gazebo'
  | 'bench'
  | 'tree'
  | 'garage'
  | 'lamp';

export const CUSTOM_PROP_META: Record<CustomPropType, { label: string; en: string; radius: number }> = {
  playhouse: { label: 'Խաղահրապարակ', en: 'Playhouse', radius: 4.5 },
  swing: { label: 'Ճոճանակ', en: 'Swing', radius: 2.4 },
  pitch: { label: 'Սպորտհրապարակ', en: 'Sports Court', radius: 9.5 },
  gazebo: { label: 'Տաղավար', en: 'Gazebo', radius: 2.6 },
  bench: { label: 'Նստարան', en: 'Bench', radius: 1.4 },
  tree: { label: 'Ծառ', en: 'Tree', radius: 2.2 },
  garage: { label: 'Գարաժ', en: 'Garage Row', radius: 5.5 },
  lamp: { label: 'Լուսասյուն', en: 'Lamp', radius: 0.9 },
};

export interface CustomPlacement {
  id: string;
  type: CustomPropType;
  x: number;
  z: number;
  ry: number; // radians
  scale: number;
}

export interface OverlayState {
  visible: boolean;
  imageUrl: string | null;
  aspect: number; // width / height
  opacity: number;
  x: number;
  z: number;
  width: number; // metres
  rotationDeg: number;
  elevationOffset: number;
  /** 2-point corner calibration: 2 normalized UV points on the image [u,v] (0..1) + 2 world [x,z] picks */
  calibrating: boolean;
  imgPts: [number, number][];
  worldPts: [number, number][];
}

export const DEFAULT_OVERLAY: OverlayState = {
  visible: true,
  imageUrl: null,
  aspect: 1.5,
  opacity: 0.65,
  x: 580,
  z: -240,
  width: 220,
  rotationDeg: 0,
  elevationOffset: 0.4,
  calibrating: false,
  imgPts: [],
  worldPts: [],
};

/** Compute exact OverlayState (x, z, width, rotationDeg) from 2 image UV corners and 2 world XZ corners */
export function solveTwoPointOverlay(
  aspect: number,
  imgPts: [[number, number], [number, number]],
  worldPts: [[number, number], [number, number]]
): { x: number; z: number; width: number; rotationDeg: number } {
  const [u1, v1] = imgPts[0], [u2, v2] = imgPts[1];
  const [wx1, wz1] = worldPts[0], [wx2, wz2] = worldPts[1];

  // Local image-plane normalized offsets (u in [-0.5, 0.5], v_z in [-0.5/aspect, 0.5/aspect])
  const lx1 = u1 - 0.5, lz1 = (v1 - 0.5) / aspect;
  const lx2 = u2 - 0.5, lz2 = (v2 - 0.5) / aspect;

  const dlx = lx2 - lx1, dlz = lz2 - lz1;
  const dwx = wx2 - wx1, dwz = wz2 - wz1;
  const lenL = Math.hypot(dlx, dlz) || 1e-4;
  const lenW = Math.hypot(dwx, dwz) || 1;

  const width = Math.max(15, Math.min(2400, lenW / lenL));
  const angL = Math.atan2(dlz, dlx);
  const angW = Math.atan2(dwz, dwx);
  const rad = angW - angL;

  const c = Math.cos(rad), s = Math.sin(rad);
  // Center world position so that (lx1 * width, lz1 * width) rotated by rad lands on (wx1, wz1)
  const rx1 = (lx1 * c - lz1 * s) * width;
  const rz1 = (lx1 * s + lz1 * c) * width;

  return {
    x: Number((wx1 - rx1).toFixed(1)),
    z: Number((wz1 - rz1).toFixed(1)),
    width: Number(width.toFixed(1)),
    rotationDeg: Number(((-rad * 180) / Math.PI).toFixed(2)),
  };
}

export function toCustomGeoJSON(items: CustomPlacement[]) {
  return {
    type: 'FeatureCollection',
    name: 'avan_custom',
    features: items.map((it) => ({
      type: 'Feature',
      id: it.id,
      properties: {
        type: it.type,
        rotationDeg: Number(((it.ry * 180) / Math.PI).toFixed(1)),
        scale: Number(it.scale.toFixed(2)),
        x: Number(it.x.toFixed(2)),
        z: Number(it.z.toFixed(2)),
      },
      geometry: {
        type: 'Point',
        coordinates: worldToLonLat(it.x, it.z),
      },
    })),
  };
}

export function fromCustomGeoJSON(raw: unknown): CustomPlacement[] {
  const fc = raw as { features?: Array<{ id?: string; properties?: Record<string, unknown>; geometry?: { coordinates?: [number, number] } }> };
  if (!fc || !Array.isArray(fc.features)) return [];
  const out: CustomPlacement[] = [];
  fc.features.forEach((f, idx) => {
    const p = f.properties || {};
    const type = p.type as CustomPropType;
    if (!CUSTOM_PROP_META[type]) return;
    let x = typeof p.x === 'number' ? p.x : 0;
    let z = typeof p.z === 'number' ? p.z : 0;
    if ((typeof p.x !== 'number' || typeof p.z !== 'number') && Array.isArray(f.geometry?.coordinates)) {
      [x, z] = lonLatToWorld(f.geometry.coordinates[0], f.geometry.coordinates[1]);
    }
    const deg = typeof p.rotationDeg === 'number' ? p.rotationDeg : 0;
    const scale = typeof p.scale === 'number' ? p.scale : 1;
    out.push({
      id: String(f.id ?? `custom_${idx}_${Date.now()}`),
      type,
      x,
      z,
      ry: (deg * Math.PI) / 180,
      scale,
    });
  });
  return out;
}
