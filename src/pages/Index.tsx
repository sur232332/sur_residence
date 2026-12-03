import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { Globe2, Layers, Moon, Pencil, Sun } from 'lucide-react';
import { AmenityId } from '@/config/avanAmenities';
import {
  CustomPlacement,
  CustomPropType,
  DEFAULT_OVERLAY,
  fromCustomGeoJSON,
  OverlayState,
  solveTwoPointOverlay,
} from '@/config/editorTypes';
import { MapCommand, MasterplanScene } from '@/components/masterplan/MasterplanScene';
import { AmenityBar } from '@/components/ui/AmenityBar';
import { InfoCard } from '@/components/ui/InfoCard';
import { CourtyardEditorPanel, ReferenceOverlayPanel } from '@/components/ui/EditorPanels';

const OVERLAY_STORAGE_KEY = 'avan_ref_overlay_v1';

export default function Index() {
  const [selectedId, setSelectedId] = useState<AmenityId | null>(null);
  const [flat, setFlat] = useState(false);
  const [satellite, setSatellite] = useState(true);
  const [twilight, setTwilight] = useState(false);
  const [command, setCommand] = useState<MapCommand | null>(null);

  // Reference Image Overlay (O key)
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [overlay, setOverlay] = useState<OverlayState>(() => {
    try {
      const saved = localStorage.getItem(OVERLAY_STORAGE_KEY);
      if (saved) return { ...DEFAULT_OVERLAY, ...JSON.parse(saved), calibrating: false, imgPts: [], worldPts: [] };
    } catch {
      // ignore storage errors
    }
    return DEFAULT_OVERLAY;
  });

  // Interactive Courtyard Editor (E key) + public/data/avan_custom.geojson
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorPropType, setEditorPropType] = useState<CustomPropType>('playhouse');
  const [editorRotationDeg, setEditorRotationDeg] = useState(0);
  const [customItems, setCustomItems] = useState<CustomPlacement[]>([]);

  // Load saved custom courtyard placements from public/data/avan_custom.geojson
  useEffect(() => {
    let live = true;
    fetch('/data/avan_custom.geojson')
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (live && json) setCustomItems(fromCustomGeoJSON(json));
      })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  // Persist non-image overlay calibration settings in localStorage
  useEffect(() => {
    try {
      const { x, z, width, rotationDeg, opacity, elevationOffset, aspect } = overlay;
      localStorage.setItem(OVERLAY_STORAGE_KEY, JSON.stringify({ x, z, width, rotationDeg, opacity, elevationOffset, aspect }));
    } catch {
      // ignore
    }
  }, [overlay]);

  // Global keyboard shortcuts: O (Reference Overlay), E (Courtyard Editor), R (Rotate +15 deg)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.code === 'KeyO') {
        setOverlayOpen((prev) => !prev);
      } else if (e.code === 'KeyE') {
        setEditorOpen((prev) => {
          const next = !prev;
          if (next) setSelectedId(null);
          return next;
        });
      } else if (e.code === 'KeyN') {
        setTwilight((prev) => !prev);
      } else if (e.code === 'KeyR' && editorOpen) {
        setEditorRotationDeg((prev) => (prev + 15) % 360);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editorOpen]);

  const send = useCallback((c: Omit<MapCommand, 'nonce'> | { type: 'fly'; id: AmenityId } | { type: 'overview' } | { type: 'zoom'; factor: number } | { type: 'view'; top: boolean }) => {
    setCommand({ ...c, nonce: Date.now() } as MapCommand);
  }, []);

  const select = (id: AmenityId) => {
    if (editorOpen) return;
    setSelectedId(id);
    setFlat(false);
    send({ type: 'fly', id });
  };
  const overview = () => {
    setSelectedId(null);
    setFlat(false);
    send({ type: 'overview' });
  };
  const toggleView = () => {
    const next = !flat;
    setFlat(next);
    send({ type: 'view', top: next });
  };

  const patchOverlay = useCallback((patch: Partial<OverlayState>) => {
    setOverlay((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleStartCalibrate = useCallback(() => {
    setOverlay((prev) => ({
      ...prev,
      calibrating: !prev.calibrating,
      imgPts: [],
      worldPts: [],
    }));
  }, []);

  const handleAddImgPt = useCallback((pt: [number, number]) => {
    setOverlay((prev) => ({
      ...prev,
      imgPts: [...prev.imgPts, pt].slice(0, 2),
    }));
  }, []);

  const handlePickWorldPt = useCallback((pt: [number, number]) => {
    setOverlay((prev) => {
      const nextWorld = [...prev.worldPts, pt].slice(0, 2);
      if (prev.imgPts.length === 2 && nextWorld.length === 2) {
        const solved = solveTwoPointOverlay(
          prev.aspect,
          [prev.imgPts[0], prev.imgPts[1]],
          [nextWorld[0], nextWorld[1]]
        );
        return {
          ...prev,
          ...solved,
          calibrating: false,
          imgPts: [],
          worldPts: [],
        };
      }
      return { ...prev, worldPts: nextWorld };
    });
  }, []);

  const handlePlaceCustomProp = useCallback(
    (x: number, z: number) => {
      setCustomItems((prev) => [
        ...prev,
        {
          id: `${editorPropType}_${Date.now()}`,
          type: editorPropType,
          x,
          z,
          ry: (editorRotationDeg * Math.PI) / 180,
          scale: 1,
        },
      ]);
    },
    [editorPropType, editorRotationDeg]
  );

  return (
    <main className="relative h-[100dvh] w-screen overflow-hidden bg-slate-950 text-slate-50">
      <Suspense fallback={<div className="flex h-full w-full items-center justify-center text-sm text-slate-300">Բեռնվում է 3D քարտեզը...</div>}>
        <MasterplanScene
          selectedId={selectedId}
          command={command}
          onSelect={select}
          satellite={satellite}
          twilight={twilight}
          overlay={overlay}
          onPickOverlayWorldPoint={handlePickWorldPt}
          customItems={customItems}
          editorActive={editorOpen}
          editorPropType={editorPropType}
          editorRotationDeg={editorRotationDeg}
          onPlaceCustomProp={handlePlaceCustomProp}
        />
      </Suspense>

      {/* Top-right Controls: Twilight (N), Esri Satellite, Overlay (O), Editor (E), 2D/3D Toggle */}
      <div className="fixed right-3 top-[max(0.75rem,env(safe-area-inset-top))] z-30 flex items-center gap-1.5 sm:right-6 sm:top-6">
        <button
          type="button"
          onClick={() => setTwilight((prev) => !prev)}
          title="Ցերեկ / Մթնշաղ լուսավորություն (ստեղն N)"
          className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-semibold shadow-lg backdrop-blur transition ${
            twilight
              ? 'border-amber-300 bg-amber-400 text-slate-950'
              : 'border-white/20 bg-slate-950/80 text-amber-200 hover:bg-slate-900'
          }`}
        >
          {twilight ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          <span className="hidden sm:inline">{twilight ? 'Ցերեկ' : 'Մթնշաղ'}</span>
        </button>
        <button
          type="button"
          onClick={() => setSatellite((prev) => !prev)}
          title="Esri World Imagery արբանյակային շերտ"
          className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-semibold shadow-lg backdrop-blur transition ${
            satellite
              ? 'border-indigo-300 bg-indigo-400 text-slate-950'
              : 'border-white/20 bg-slate-950/80 text-indigo-200 hover:bg-slate-900'
          }`}
        >
          <Globe2 className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Արբանյակ</span>
        </button>
        <button
          type="button"
          onClick={() => setOverlayOpen((prev) => !prev)}
          title="2GIS / Արբանյակային տակդիր (ստեղն O)"
          className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-semibold shadow-lg backdrop-blur transition ${
            overlayOpen
              ? 'border-sky-300 bg-sky-400 text-slate-950'
              : 'border-white/20 bg-slate-950/80 text-sky-200 hover:bg-slate-900'
          }`}
        >
          <Layers className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Տակդիր (O)</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setEditorOpen((prev) => {
              const next = !prev;
              if (next) setSelectedId(null);
              return next;
            });
          }}
          title="Բակային Խմբագրիչ (ստեղն E)"
          className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-semibold shadow-lg backdrop-blur transition ${
            editorOpen
              ? 'border-emerald-300 bg-emerald-400 text-slate-950'
              : 'border-white/20 bg-slate-950/80 text-emerald-200 hover:bg-slate-900'
          }`}
        >
          <Pencil className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Խմբագրիչ (E)</span>
        </button>

        <button
          type="button"
          onClick={toggleView}
          className="rounded-full border border-white/20 bg-slate-950/80 px-3 py-1.5 text-xs font-semibold text-amber-200 shadow-lg backdrop-blur hover:bg-slate-900"
        >
          {flat ? '3D տեսք' : '2D քարտեզ'}
        </button>
      </div>

      <div className="pointer-events-none fixed left-3 top-[max(0.75rem,env(safe-area-inset-top))] z-20 sm:left-6 sm:top-6">
        <div className="rounded-2xl border border-white/15 bg-slate-950/75 px-4 py-2.5 shadow-xl backdrop-blur-xl">
          <h1 className="font-serif text-xl font-semibold tracking-wide text-amber-200 sm:text-2xl">Ավան</h1>
          <p className="text-[11px] text-slate-300 sm:text-xs">Երևան · 2GIS 3D Ինտերակտիվ Քարտեզ</p>
        </div>
        <p className="mt-2 hidden max-w-xs rounded-xl bg-slate-950/55 px-3 py-1.5 text-[11px] text-slate-200 backdrop-blur md:block">
          Քաշեք՝ տեղաշարժ · աջ կոճակ՝ 360° · <kbd className="rounded bg-white/15 px-1">O</kbd> տակդիր · <kbd className="rounded bg-white/15 px-1">E</kbd> խմբագրիչ
        </p>
      </div>

      <ReferenceOverlayPanel
        open={overlayOpen}
        overlay={overlay}
        onChange={patchOverlay}
        onClose={() => setOverlayOpen(false)}
        onStartCalibrate={handleStartCalibrate}
        onAddImgPt={handleAddImgPt}
      />

      <CourtyardEditorPanel
        open={editorOpen}
        activeType={editorPropType}
        rotationDeg={editorRotationDeg}
        items={customItems}
        onSelectType={setEditorPropType}
        onChangeRotation={setEditorRotationDeg}
        onUndo={() => setCustomItems((prev) => prev.slice(0, -1))}
        onClear={() => setCustomItems([])}
        onClose={() => setEditorOpen(false)}
      />

      {!editorOpen && (
        <InfoCard selectedId={selectedId} onClose={() => setSelectedId(null)} onOverview={overview} />
      )}

      <a
        href="https://www.openstreetmap.org/copyright"
        target="_blank"
        rel="noreferrer"
        className="fixed bottom-[4.9rem] right-3 z-10 max-w-[60%] text-right text-[8px] leading-tight text-white/55 hover:text-white sm:bottom-24 sm:right-6"
      >
        Map data © OpenStreetMap contributors (ODbL) · 3D models: original (Blender + Hunyuan3D-2 shapes)
      </a>

      <AmenityBar
        selectedId={selectedId}
        onSelect={select}
        onOverview={overview}
        onZoom={(factor) => send({ type: 'zoom', factor })}
      />
    </main>
  );
}
