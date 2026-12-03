import React, { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { elev } from './terrain';
import { OverlayState } from '@/config/editorTypes';

interface Props {
  overlay: OverlayState;
  terrainVersion: number;
  onPickWorldPoint?: (pt: [number, number]) => void;
}

const SEGS = 48;

/**
 * Renders the user-uploaded 2GIS / satellite reference image draped smoothly onto
 * Avan's real DEM terrain (48x48 grid sampling elev(wx, wz) + elevationOffset).
 */
export const ReferenceOverlayMesh: React.FC<Props> = ({
  overlay,
  terrainVersion,
  onPickWorldPoint,
}) => {
  const [texture, setTexture] = useState<THREE.Texture | null>(null);

  useEffect(() => {
    if (!overlay.imageUrl) {
      setTexture(null);
      return;
    }
    const loader = new THREE.TextureLoader();
    let active = true;
    loader.load(overlay.imageUrl, (tex) => {
      if (!active) {
        tex.dispose();
        return;
      }
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      tex.needsUpdate = true;
      setTexture(tex);
    });
    return () => {
      active = false;
    };
  }, [overlay.imageUrl]);

  const geometry = useMemo(() => {
    const w = overlay.width;
    const h = overlay.width / Math.max(0.1, overlay.aspect);
    const geo = new THREE.PlaneGeometry(w, h, SEGS, SEGS);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const rad = (-overlay.rotationDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);

    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const lz = pos.getZ(i);
      const wx = overlay.x + lx * c - lz * s;
      const wz = overlay.z + lx * s + lz * c;
      const wy = elev(wx, wz) + overlay.elevationOffset;
      pos.setXYZ(i, wx, wy, wz);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlay.x, overlay.z, overlay.width, overlay.aspect, overlay.rotationDeg, overlay.elevationOffset, terrainVersion]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  const needsWorldPick = overlay.calibrating && overlay.imgPts.length === 2 && overlay.worldPts.length < 2;

  return (
    <group>
      {overlay.visible && texture && (
        <mesh geometry={geometry} renderOrder={4}>
          <meshBasicMaterial
            map={texture}
            transparent
            opacity={overlay.opacity}
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-4}
            polygonOffsetUnits={-4}
          />
        </mesh>
      )}

      {/* Full-map click catcher during 2-point building-corner calibration */}
      {needsWorldPick && (
        <mesh
          rotation-x={-Math.PI / 2}
          position={[0, 0, 0]}
          visible={false}
          onClick={(e) => {
            if (e.delta > 6 || !onPickWorldPoint) return;
            e.stopPropagation();
            onPickWorldPoint([e.point.x, e.point.z]);
          }}
        >
          <planeGeometry args={[4000, 4000]} />
          <meshBasicMaterial transparent opacity={0} />
        </mesh>
      )}

      {/* Visual pins for picked 3D world calibration corners */}
      {overlay.worldPts.map(([wx, wz], idx) => (
        <group key={idx} position={[wx, elev(wx, wz) + 0.5, wz]}>
          <mesh>
            <cylinderGeometry args={[0.8, 0.8, 12, 16]} />
            <meshBasicMaterial color={idx === 0 ? '#22c55e' : '#38bdf8'} />
          </mesh>
          <mesh position={[0, 7, 0]}>
            <sphereGeometry args={[1.8, 16, 12]} />
            <meshBasicMaterial color={idx === 0 ? '#22c55e' : '#38bdf8'} />
          </mesh>
        </group>
      ))}
    </group>
  );
};
