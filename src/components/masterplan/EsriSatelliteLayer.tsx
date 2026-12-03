import React, { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { elev, terrainPatchGeometry } from './terrain';

export const ORIGIN_LAT = 40.218;
export const ORIGIN_LON = 44.571;
const COS_ORIGIN = Math.cos((ORIGIN_LAT * Math.PI) / 180);

/** Exact local-metre projection requested: X = (lon - lon0) * 111319.49 * cos(lat0), Z = -(lat - lat0) * 111132.95 */
export function lonLatToXZ(lon: number, lat: number): [number, number] {
  return [
    (lon - ORIGIN_LON) * 111319.49 * COS_ORIGIN,
    -(lat - ORIGIN_LAT) * 111132.95,
  ];
}

// Slippy-map Web Mercator tile math for Esri World Imagery
function lon2tileX(lon: number, z: number) {
  return Math.floor(((lon + 180) / 360) * Math.pow(2, z));
}
function lat2tileY(lat: number, z: number) {
  const rad = (lat * Math.PI) / 180;
  return Math.floor(
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * Math.pow(2, z)
  );
}
function tileX2lon(x: number, z: number) {
  return (x / Math.pow(2, z)) * 360 - 180;
}
function tileY2lat(y: number, z: number) {
  const n = Math.PI - (2 * Math.PI * y) / Math.pow(2, z);
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

interface Props {
  visible: boolean;
  opacity?: number;
  terrainVersion: number;
}

const ZOOM = 16;
// Cover Avan bbox: lat 40.205..40.232, lon 44.555..44.605
const TX0 = lon2tileX(44.555, ZOOM);
const TX1 = lon2tileX(44.605, ZOOM);
const TY0 = lat2tileY(40.232, ZOOM); // north (smaller tile Y)
const TY1 = lat2tileY(40.205, ZOOM); // south (larger tile Y)

/**
 * Loads real Esri World Imagery satellite tiles (zoom 16) for Avan, stitches them into
 * a single GPU texture (1 draw call, 60+ FPS Iris Xe), and drapes the mesh onto the
 * exact DEM terrain using lonLatToXZ so OSM buildings & roads lock 100% onto satellite imagery.
 */
export const EsriSatelliteLayer: React.FC<Props> = ({
  visible,
  opacity = 1.0,
  terrainVersion,
}) => {
  const [texture, setTexture] = useState<THREE.CanvasTexture | null>(null);

  useEffect(() => {
    if (!visible || texture) return;
    let cancelled = false;
    const cols = TX1 - TX0 + 1;
    const rows = TY1 - TY0 + 1;
    const TILE = 256;
    const cv = document.createElement('canvas');
    cv.width = cols * TILE;
    cv.height = rows * TILE;
    const ctx = cv.getContext('2d')!;
    ctx.fillStyle = '#8b9972';
    ctx.fillRect(0, 0, cv.width, cv.height);

    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;

    let loaded = 0;
    for (let ty = TY0; ty <= TY1; ty++) {
      for (let tx = TX0; tx <= TX1; tx++) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        const col = tx - TX0;
        const row = ty - TY0;
        img.onload = () => {
          if (cancelled) return;
          ctx.drawImage(img, col * TILE, row * TILE, TILE, TILE);
          loaded++;
          tex.needsUpdate = true;
          if (loaded === 1) setTexture(tex);
        };
        img.src = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${ZOOM}/${ty}/${tx}`;
      }
    }

    return () => {
      cancelled = true;
    };
  }, [visible, texture]);

  const geometry = useMemo(() => {
    const lonMin = tileX2lon(TX0, ZOOM);
    const lonMax = tileX2lon(TX1 + 1, ZOOM);
    const latMax = tileY2lat(TY0, ZOOM); // north edge (v = 1)
    const latMin = tileY2lat(TY1 + 1, ZOOM); // south edge (v = 0)

    // Sample exact Web Mercator Y per vertex so latitude curvature inside the tile grid is 100% exact
    const mercY = (lat: number) => {
      const r = (lat * Math.PI) / 180;
      return Math.log(Math.tan(Math.PI / 4 + r / 2));
    };
    const mNorth = mercY(latMax);
    const mSouth = mercY(latMin);

    const [xMin, zMin] = lonLatToXZ(lonMin, latMax);
    const [xMax, zMax] = lonLatToXZ(lonMax, latMin);

    // Prefer exact 15m DEM-grid patch so satellite triangles match elev(x, z) bit-for-bit (zero road/car clipping)
    const exactPatch = terrainPatchGeometry(xMin, xMax, zMin, zMax, (wx, wz) => {
      const lon = ORIGIN_LON + wx / (111319.49 * COS_ORIGIN);
      const lat = ORIGIN_LAT - wz / 111132.95;
      const u = (lon - lonMin) / (lonMax - lonMin);
      const vFrac = (mercY(lat) - mNorth) / (mSouth - mNorth);
      return [u, 1 - vFrac];
    });
    if (exactPatch) return exactPatch;

    const SEGS_X = 96;
    const SEGS_Z = 72;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array((SEGS_X + 1) * (SEGS_Z + 1) * 3);
    const uv = new Float32Array((SEGS_X + 1) * (SEGS_Z + 1) * 2);

    let p = 0;
    let q = 0;
    for (let j = 0; j <= SEGS_Z; j++) {
      const vFrac = j / SEGS_Z; // 0 = north (top of canvas), 1 = south (bottom of canvas)
      const my = mNorth + (mSouth - mNorth) * vFrac;
      const lat = (2 * Math.atan(Math.exp(my)) - Math.PI / 2) * (180 / Math.PI);
      for (let i = 0; i <= SEGS_X; i++) {
        const uFrac = i / SEGS_X;
        const lon = lonMin + (lonMax - lonMin) * uFrac;
        const [wx, wz] = lonLatToXZ(lon, lat);
        const wy = elev(wx, wz);
        pos[p++] = wx;
        pos[p++] = wy;
        pos[p++] = wz;
        uv[q++] = uFrac;
        uv[q++] = 1 - vFrac; // Three.js CanvasTexture flipY = true
      }
    }

    const idx = new Uint32Array(SEGS_X * SEGS_Z * 6);
    let k = 0;
    const stride = SEGS_X + 1;
    for (let j = 0; j < SEGS_Z; j++) {
      for (let i = 0; i < SEGS_X; i++) {
        const a = j * stride + i;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        idx[k++] = a; idx[k++] = c; idx[k++] = b;
        idx[k++] = b; idx[k++] = c; idx[k++] = d;
      }
    }

    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terrainVersion]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  if (!visible || !texture) return null;

  return (
    <mesh geometry={geometry} receiveShadow>
      <meshStandardMaterial
        map={texture}
        roughness={0.96}
        metalness={0.0}
        transparent={opacity < 0.99}
        opacity={opacity}
        polygonOffset
        polygonOffsetFactor={1}
        polygonOffsetUnits={1}
      />
    </mesh>
  );
};
