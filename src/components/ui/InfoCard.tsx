import React, { useEffect } from 'react';
import { Clock, MapPin, X, Undo2 } from 'lucide-react';
import { AMENITIES, AmenityId } from '@/config/avanAmenities';
import { AMENITY_INFO } from '@/config/avanInfo';

interface Props { selectedId: AmenityId | null; onClose: () => void; onOverview: () => void }

/** Glassmorphism info card: right side on desktop, bottom sheet above the button bar on phones. */
export const InfoCard: React.FC<Props> = ({ selectedId, onClose, onOverview }) => {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  const a = AMENITIES.find((x) => x.id === selectedId);
  if (!a || !selectedId) return null;
  const info = AMENITY_INFO[selectedId];

  return (
    <aside
      key={selectedId}
      role="dialog"
      aria-label={a.label}
      className="avan-card fixed inset-x-3 bottom-[calc(5.4rem+env(safe-area-inset-bottom))] z-30 max-h-[44dvh] overflow-y-auto rounded-3xl border border-white/20 bg-white/10 p-4 text-slate-50 shadow-[0_8px_40px_rgba(0,0,0,0.45)] backdrop-blur-2xl sm:inset-x-auto sm:bottom-auto sm:right-6 sm:top-24 sm:max-h-[70dvh] sm:w-80"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-amber-300">{a.en}</p>
          <h2 className="mt-0.5 font-serif text-xl font-semibold leading-tight text-white">{a.label}</h2>
          <p className="mt-0.5 text-xs font-medium text-amber-200/90">{a.stat}</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Փակել" className="rounded-full border border-white/20 bg-white/10 p-1.5 text-slate-200 transition hover:bg-white/20 hover:text-white">
          <X className="h-4 w-4" />
        </button>
      </div>

      <p className="mt-3 text-xs leading-relaxed text-slate-100/90">{a.desc}</p>
      <p className="mt-1.5 text-xs leading-relaxed text-slate-200/75">{info.note}</p>

      <ul className="mt-3 space-y-2 text-xs">
        <li className="flex items-start gap-2 rounded-xl bg-black/20 px-3 py-2"><MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" /><span>{info.address}</span></li>
        <li className="flex items-start gap-2 rounded-xl bg-black/20 px-3 py-2"><Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" /><span>{info.hours}</span></li>
      </ul>

      <div className="mt-3 flex gap-2">
        <button type="button" onClick={onOverview} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-amber-300/50 bg-amber-300/15 px-3 py-2 text-xs font-semibold text-amber-100 transition hover:bg-amber-300/25">
          <Undo2 className="h-3.5 w-3.5" /> Վերադառնալ ընդհանուր տեսքին
        </button>
        <button type="button" onClick={onClose} className="rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-xs font-semibold text-slate-100 transition hover:bg-white/20">Փակել</button>
      </div>
    </aside>
  );
};
