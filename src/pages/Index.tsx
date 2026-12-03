import React, { Suspense, useCallback, useState } from 'react';
import { AmenityId } from '@/config/avanAmenities';
import { MapCommand, MasterplanScene } from '@/components/masterplan/MasterplanScene';
import { AmenityBar } from '@/components/ui/AmenityBar';
import { InfoCard } from '@/components/ui/InfoCard';

export default function Index() {
  const [selectedId, setSelectedId] = useState<AmenityId | null>(null);
  const [flat, setFlat] = useState(false);
  const [command, setCommand] = useState<MapCommand | null>(null);
  const send = useCallback((c: Omit<MapCommand, 'nonce'> | { type: 'fly'; id: AmenityId } | { type: 'overview' } | { type: 'zoom'; factor: number } | { type: 'view'; top: boolean }) => {
    setCommand({ ...c, nonce: Date.now() } as MapCommand);
  }, []);

  const select = (id: AmenityId) => {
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

  return (
    <main className="relative h-[100dvh] w-screen overflow-hidden bg-slate-950 text-slate-50">
      <Suspense fallback={<div className="flex h-full w-full items-center justify-center text-sm text-slate-300">Բեռնվում է 3D քարտեզը...</div>}>
        <MasterplanScene selectedId={selectedId} command={command} onSelect={select} />
      </Suspense>

      <button
        type="button"
        onClick={toggleView}
        className="fixed right-3 top-[max(0.75rem,env(safe-area-inset-top))] z-30 rounded-full border border-white/20 bg-slate-950/80 px-3 py-1.5 text-xs font-semibold text-amber-200 shadow-lg backdrop-blur hover:bg-slate-900 sm:right-6 sm:top-6"
      >
        {flat ? '3D տեսք' : '2D քարտեզ'}
      </button>

      <div className="pointer-events-none fixed left-3 top-[max(0.75rem,env(safe-area-inset-top))] z-20 sm:left-6 sm:top-6">
        <div className="rounded-2xl border border-white/15 bg-slate-950/75 px-4 py-2.5 shadow-xl backdrop-blur-xl">
          <h1 className="font-serif text-xl font-semibold tracking-wide text-amber-200 sm:text-2xl">Ավան</h1>
          <p className="text-[11px] text-slate-300 sm:text-xs">Երևան · Ինտերակտիվ 3D քարտեզ</p>
        </div>
        <p className="mt-2 hidden max-w-xs rounded-xl bg-slate-950/55 px-3 py-1.5 text-[11px] text-slate-200 backdrop-blur md:block">
          Քաշեք՝ տեղաշարժ · աջ կոճակ / երկու մատ՝ պտույտ 360° · անիվ / pinch՝ մեծացում
        </p>
      </div>

      <InfoCard selectedId={selectedId} onClose={() => setSelectedId(null)} onOverview={overview} />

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
