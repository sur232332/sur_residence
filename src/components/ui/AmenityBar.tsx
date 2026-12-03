import React, { useEffect, useRef } from 'react';
import {
  Baby, Compass, Dumbbell, GraduationCap, Hospital, Landmark, Minus, Plus, ShoppingBag, Store, ToyBrick, Trees,
} from 'lucide-react';
import { AMENITIES, AmenityId } from '@/config/avanAmenities';

export const AMENITY_ICONS: Record<AmenityId, React.ComponentType<{ className?: string }>> = {
  shopping: ShoppingBag, daycare: Baby, hospital: Hospital, square: Trees,
  playground: ToyBrick, school: GraduationCap, sports: Dumbbell, culture: Landmark, shop: Store,
};

interface Props {
  selectedId: AmenityId | null;
  onSelect: (id: AmenityId) => void;
  onOverview: () => void;
  onZoom: (factor: number) => void;
}

export const AmenityBar: React.FC<Props> = ({ selectedId, onSelect, onOverview, onZoom }) => {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bar.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  }, [selectedId]);
  return (
  <>
    {/* zoom controls */}
    <div className="fixed right-3 top-16 z-20 flex flex-col gap-1.5 sm:right-6 sm:top-1/2 sm:-translate-y-1/2">
      {[
        { k: 'in', icon: Plus, fn: () => onZoom(0.7), t: 'Մոտեցնել' },
        { k: 'out', icon: Minus, fn: () => onZoom(1.4), t: 'Հեռացնել' },
        { k: 'ov', icon: Compass, fn: onOverview, t: 'Ամբողջական տեսք' },
      ].map(({ k, icon: Icon, fn, t }) => (
        <button
          key={k}
          type="button"
          onClick={fn}
          aria-label={t}
          title={t}
          className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/20 bg-slate-950/80 text-white shadow-xl backdrop-blur-xl transition hover:border-amber-300/70 hover:text-amber-300"
        >
          <Icon className="h-5 w-5" />
        </button>
      ))}
    </div>

    {/* bottom amenity bar */}
    <div className="pointer-events-none fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-0 right-0 z-20 flex justify-center px-2 sm:px-6">
      <div ref={bar} className="no-scrollbar pointer-events-auto flex max-w-full items-center gap-1 overflow-x-auto rounded-2xl border border-white/15 bg-slate-950/80 p-1.5 shadow-2xl backdrop-blur-xl">
        {AMENITIES.map((a) => {
          const Icon = AMENITY_ICONS[a.id];
          const active = selectedId === a.id;
          return (
            <button
              key={a.id}
              type="button"
              data-active={active}
              onClick={() => onSelect(a.id)}
              className={`flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-medium transition-all sm:text-sm ${
                active ? 'bg-amber-300 text-slate-950 shadow-md' : 'text-slate-100/90 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="whitespace-nowrap">{a.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  </>
  );
};
