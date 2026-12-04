import React, { useCallback, useEffect, useState } from 'react';
import { Globe2, Map as MapIcon, Moon, Sun, Sunrise } from 'lucide-react';
import { AmenityId } from '@/config/avanAmenities';
import { BabylonMasterplan, MapCommand } from '@/components/babylon/BabylonMasterplan';
import { AmenityBar } from '@/components/ui/AmenityBar';
import { InfoCard } from '@/components/ui/InfoCard';
import { TwoGisMapOverlay } from '@/components/ui/TwoGisMapOverlay';

function formatHour(h: number): string {
  const hh = Math.floor(h);
  const mm = Math.round((h - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export default function Index() {
  const [selectedId, setSelectedId] = useState<AmenityId | null>(null);
  const [map2dOpen, setMap2dOpen] = useState(false);
  const [satellite, setSatellite] = useState(false); // Rich green Armenian grass PBR by default; toggle Esri Satellite anytime!
  const [timeOfDay, setTimeOfDay] = useState(13.5); // 6.0..23.5 (13.5 = Day, 18.75 = Sunset, 21.5 = Night)
  const [command, setCommand] = useState<MapCommand | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.code === 'KeyN') {
        setTimeOfDay((prev) => (prev < 17 ? 18.75 : prev < 20 ? 21.5 : 13.5));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const send = useCallback(
    (
      c:
        | Omit<MapCommand, 'nonce'>
        | { type: 'fly'; id: AmenityId }
        | { type: 'overview' }
        | { type: 'zoom'; factor: number }
        | { type: 'view'; top: boolean }
    ) => {
      setCommand({ ...c, nonce: Date.now() } as MapCommand);
    },
    []
  );

  const select = (id: AmenityId) => {
    setMap2dOpen(false);
    setSelectedId(id);
    send({ type: 'fly', id });
  };
  const overview = () => {
    setMap2dOpen(false);
    setSelectedId(null);
    send({ type: 'overview' });
  };
  const toggleView = () => {
    setMap2dOpen((prev) => !prev);
  };

  return (
    <main className="relative h-[100dvh] w-screen overflow-hidden bg-slate-950 text-slate-50">
      <BabylonMasterplan
        selectedId={selectedId}
        command={command}
        onSelect={select}
        satellite={satellite}
        timeOfDay={timeOfDay}
      />

      {/* Top-right Controls: Day/Sunset/Night Slider, Esri Satellite, 2D/3D Toggle */}
      <div className="fixed right-3 top-[max(0.75rem,env(safe-area-inset-top))] z-30 flex flex-wrap items-center justify-end gap-1.5 sm:right-6 sm:top-6">
        <div className="flex items-center gap-1.5 rounded-full border border-white/20 bg-slate-950/85 px-2.5 py-1 text-xs shadow-lg backdrop-blur-md">
          <button
            type="button"
            onClick={() => setTimeOfDay(13.5)}
            title="Ցերեկ (13:30)"
            className={`rounded-full p-1 transition ${timeOfDay < 17.5 ? 'bg-amber-300 text-slate-950' : 'text-amber-200 hover:bg-white/10'}`}
          >
            <Sun className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setTimeOfDay(18.75)}
            title="Մայրամուտ (18:45)"
            className={`rounded-full p-1 transition ${timeOfDay >= 17.5 && timeOfDay < 20.0 ? 'bg-orange-400 text-slate-950' : 'text-orange-200 hover:bg-white/10'}`}
          >
            <Sunrise className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setTimeOfDay(21.5)}
            title="Գիշեր (21:30)"
            className={`rounded-full p-1 transition ${timeOfDay >= 20.0 ? 'bg-indigo-400 text-slate-950' : 'text-indigo-200 hover:bg-white/10'}`}
          >
            <Moon className="h-3.5 w-3.5" />
          </button>
          <input
            type="range"
            min={6.5}
            max={23.0}
            step={0.25}
            value={timeOfDay}
            onChange={(e) => setTimeOfDay(parseFloat(e.target.value))}
            aria-label="Օրվա ժամը (Ցերեկ / Մայրամուտ / Գիշեր)"
            className="h-1.5 w-20 cursor-pointer accent-amber-300 sm:w-24"
          />
          <span className="w-10 text-right font-mono text-[11px] font-semibold text-amber-100">
            {formatHour(timeOfDay)}
          </span>
        </div>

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
          onClick={toggleView}
          className="flex items-center gap-1.5 rounded-full border border-white/20 bg-slate-950/80 px-3 py-1.5 text-xs font-semibold text-amber-200 shadow-lg backdrop-blur hover:bg-slate-900"
        >
          <MapIcon className="h-3.5 w-3.5" />
          <span>{map2dOpen ? '3D տեսք' : '2D / 2GIS Քարտեզ'}</span>
        </button>
      </div>

      <TwoGisMapOverlay
        open={map2dOpen}
        onSelectBuilding={select}
        onClose={() => setMap2dOpen(false)}
      />

      <div className="pointer-events-none fixed left-3 top-[max(0.75rem,env(safe-area-inset-top))] z-20 sm:left-6 sm:top-6">
        <div className="rounded-2xl border border-white/15 bg-slate-950/75 px-4 py-2.5 shadow-xl backdrop-blur-xl">
          <h1 className="font-serif text-xl font-semibold tracking-wide text-amber-200 sm:text-2xl">Ավան</h1>
          <p className="text-[11px] text-slate-300 sm:text-xs">Երևան · Babylon.js 3D ArchViz Քարտեզ</p>
        </div>
        <p className="mt-2 hidden max-w-xs rounded-xl bg-slate-950/55 px-3 py-1.5 text-[11px] text-slate-200 backdrop-blur md:block">
          Քաշեք՝ պտույտ · աջ կոճակ՝ տեղաշարժ · <kbd className="rounded bg-white/15 px-1">N</kbd> ցերեկ / մայրամուտ / գիշեր
        </p>
      </div>

      <InfoCard selectedId={selectedId} onClose={() => setSelectedId(null)} onOverview={overview} />
      <AmenityBar selectedId={selectedId} onSelect={select} onOverview={overview} onZoom={(factor) => send({ type: 'zoom', factor })} />
    </main>
  );
}
