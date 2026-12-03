import React, { useMemo, useState } from 'react';
import * as THREE from 'three';
import { elev } from './terrain';
import { GlbProps, GlbTrees, PROP_FILES, PropPlace } from './hybrid';
import { CUSTOM_PROP_META, CustomPlacement, CustomPropType } from '@/config/editorTypes';

interface Props {
  items: CustomPlacement[];
  editorActive: boolean;
  activeType: CustomPropType;
  rotationDeg: number;
  onPlace: (x: number, z: number) => void;
}

const GazeboMesh: React.FC<{ p: CustomPlacement }> = ({ p }) => {
  const y = elev(p.x, p.z);
  return (
    <group position={[p.x, y, p.z]} rotation-y={p.ry} scale={p.scale}>
      <mesh position={[0, 0.08, 0]} receiveShadow>
        <cylinderGeometry args={[2.5, 2.6, 0.16, 8]} />
        <meshStandardMaterial color="#d2c8b8" roughness={0.88} />
      </mesh>
      {[0, 1, 2, 3, 4, 5].map((i) => {
        const a = (i / 6) * Math.PI * 2;
        return (
          <mesh key={i} position={[Math.cos(a) * 2.1, 1.35, Math.sin(a) * 2.1]} castShadow>
            <cylinderGeometry args={[0.07, 0.07, 2.5, 8]} />
            <meshStandardMaterial color="#6b4428" roughness={0.7} />
          </mesh>
        );
      })}
      <mesh position={[0, 3.05, 0]} castShadow>
        <coneGeometry args={[2.9, 1.05, 8]} />
        <meshStandardMaterial color="#8c442c" roughness={0.82} />
      </mesh>
    </group>
  );
};

const MiniPitchMesh: React.FC<{ p: CustomPlacement }> = ({ p }) => {
  const y = elev(p.x, p.z);
  return (
    <group position={[p.x, y + 0.12, p.z]} rotation-y={p.ry} scale={p.scale}>
      <mesh rotation-x={-Math.PI / 2} receiveShadow>
        <planeGeometry args={[16, 24]} />
        <meshStandardMaterial color="#3b8c4e" roughness={0.95} />
      </mesh>
      <mesh position={[0, 0.02, 0]} rotation-x={-Math.PI / 2}>
        <ringGeometry args={[2.4, 2.58, 28]} />
        <meshBasicMaterial color="#ffffff" />
      </mesh>
    </group>
  );
};

/**
 * Renders all custom courtyard placements loaded from public/data/avan_custom.geojson
 * and placed via the interactive E-mode editor, using existing local Blender .glb models
 * (plain .glb, no Draco, InstancedMesh batched for 60+ FPS on Intel Iris Xe).
 */
export const CourtyardEditorLayer: React.FC<Props> = ({
  items,
  editorActive,
  activeType,
  rotationDeg,
  onPlace,
}) => {
  const [hoverPt, setHoverPt] = useState<[number, number] | null>(null);

  const grouped = useMemo(() => {
    const playhouse: PropPlace[] = [];
    const swing: PropPlace[] = [];
    const bench: PropPlace[] = [];
    const lamp: PropPlace[] = [];
    const goal: PropPlace[] = [];
    const garage: PropPlace[] = [];
    const trees: number[][] = [];
    const gazebos: CustomPlacement[] = [];
    const pitches: CustomPlacement[] = [];

    for (const it of items) {
      const p: PropPlace = { x: it.x, z: it.z, ry: it.ry, s: it.scale };
      switch (it.type) {
        case 'playhouse': playhouse.push(p); break;
        case 'swing': swing.push(p); break;
        case 'bench': bench.push(p); break;
        case 'lamp': lamp.push(p); break;
        case 'garage': garage.push(p); break;
        case 'tree': trees.push([it.x, it.z, it.scale, 0]); break;
        case 'gazebo': gazebos.push(it); break;
        case 'pitch':
          pitches.push(it);
          goal.push(
            { x: it.x + Math.sin(it.ry) * 10.5 * it.scale, z: it.z + Math.cos(it.ry) * 10.5 * it.scale, ry: it.ry + Math.PI, s: it.scale },
            { x: it.x - Math.sin(it.ry) * 10.5 * it.scale, z: it.z - Math.cos(it.ry) * 10.5 * it.scale, ry: it.ry, s: it.scale }
          );
          break;
      }
    }
    return { playhouse, swing, bench, lamp, goal, garage, trees, gazebos, pitches };
  }, [items]);

  const ghostRadius = CUSTOM_PROP_META[activeType].radius;

  return (
    <group>
      {/* Existing Blender .glb props batched via InstancedMesh */}
      {grouped.playhouse.length > 0 && (
        <GlbProps url={PROP_FILES.playhouse} sets={{ PlayHouse: grouped.playhouse }} fallback={null} />
      )}
      {(grouped.swing.length > 0 || grouped.bench.length > 0 || grouped.lamp.length > 0 || grouped.goal.length > 0) && (
        <GlbProps
          url={PROP_FILES.props}
          sets={{
            Swing: grouped.swing,
            Bench: grouped.bench,
            Lamp: grouped.lamp,
            Goal: grouped.goal,
          }}
          fallback={null}
        />
      )}
      {grouped.garage.length > 0 && (
        <GlbProps url={PROP_FILES.garage} sets={{ GarageRow: grouped.garage }} fallback={null} />
      )}
      {grouped.trees.length > 0 && (
        <GlbTrees list={grouped.trees} park={grouped.trees} fallback={null} />
      )}
      {grouped.gazebos.map((g) => <GazeboMesh key={g.id} p={g} />)}
      {grouped.pitches.map((p) => <MiniPitchMesh key={p.id} p={p} />)}

      {/* Interactive E-mode placement plane + live ghost preview */}
      {editorActive && (
        <>
          <mesh
            rotation-x={-Math.PI / 2}
            position={[0, 0, 0]}
            visible={false}
            onPointerMove={(e) => {
              setHoverPt([e.point.x, e.point.z]);
            }}
            onPointerOut={() => setHoverPt(null)}
            onClick={(e) => {
              if (e.delta > 6) return;
              e.stopPropagation();
              onPlace(e.point.x, e.point.z);
            }}
          >
            <planeGeometry args={[3400, 3400]} />
            <meshBasicMaterial transparent opacity={0} />
          </mesh>

          {hoverPt && (
            <group position={[hoverPt[0], elev(hoverPt[0], hoverPt[1]) + 0.35, hoverPt[1]]} rotation-y={(rotationDeg * Math.PI) / 180}>
              <mesh rotation-x={-Math.PI / 2}>
                <ringGeometry args={[ghostRadius * 0.78, ghostRadius, 32]} />
                <meshBasicMaterial color="#22c55e" transparent opacity={0.9} side={THREE.DoubleSide} />
              </mesh>
              {/* Heading arrow showing rotation angle */}
              <mesh position={[0, 0.25, ghostRadius * 0.7]} rotation-x={Math.PI / 2}>
                <coneGeometry args={[0.45, 1.3, 8]} />
                <meshBasicMaterial color="#facc15" />
              </mesh>
            </group>
          )}
        </>
      )}
    </group>
  );
};
