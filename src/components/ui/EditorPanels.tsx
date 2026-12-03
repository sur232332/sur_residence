import React, { useRef, useState } from 'react';
import {
  Check, Copy, Crosshair, Download, Eye, EyeOff, Layers, Pencil, RotateCw, Save, Trash2, Undo2, Upload, X,
} from 'lucide-react';
import {
  CUSTOM_PROP_META, CustomPlacement, CustomPropType, OverlayState, toCustomGeoJSON,
} from '@/config/editorTypes';

interface OverlayPanelProps {
  open: boolean;
  overlay: OverlayState;
  onChange: (patch: Partial<OverlayState>) => void;
  onClose: () => void;
  onStartCalibrate: () => void;
  onAddImgPt: (pt: [number, number]) => void;
}

export const ReferenceOverlayPanel: React.FC<OverlayPanelProps> = ({
  open,
  overlay,
  onChange,
  onClose,
  onStartCalibrate,
  onAddImgPt,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  if (!open) return null;

  const handleFile = (file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      const img = new Image();
      img.onload = () => {
        onChange({
          imageUrl: url,
          aspect: img.width / Math.max(1, img.height),
          visible: true,
          calibrating: false,
          imgPts: [],
          worldPts: [],
        });
      };
      img.src = url;
    };
    reader.readAsDataURL(file);
  };

  return (
    <aside className="fixed left-3 top-24 z-30 w-[calc(100vw-1.5rem)] max-w-xs rounded-2xl border border-sky-300/35 bg-slate-950/90 p-3.5 text-xs text-slate-100 shadow-2xl backdrop-blur-xl sm:left-6">
      <div className="mb-2.5 flex items-center justify-between">
        <div className="flex items-center gap-1.5 font-semibold text-sky-200">
          <Layers className="h-4 w-4" />
          <span>2GIS / Տակդիր Նկար (O)</span>
        </div>
        <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white">
          <X className="h-4 w-4" />
        </button>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => handleFile(e.target.files?.[0])}
      />

      <div className="mb-2.5 flex gap-1.5">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-sky-400/20 px-3 py-2 font-semibold text-sky-100 ring-1 ring-sky-400/40 hover:bg-sky-400/30"
        >
          <Upload className="h-3.5 w-3.5" />
          <span>{overlay.imageUrl ? 'Փոխել նկարը' : 'Վերբեռնել 2GIS նկար'}</span>
        </button>
        {overlay.imageUrl && (
          <button
            type="button"
            onClick={() => onChange({ visible: !overlay.visible })}
            title={overlay.visible ? 'Թաքցնել' : 'Ցուցադրել'}
            className="rounded-xl bg-white/10 px-2.5 py-2 text-slate-200 hover:bg-white/20"
          >
            {overlay.visible ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
          </button>
        )}
      </div>

      {overlay.imageUrl && (
        <>
          {/* 2-Point Corner Calibration */}
          <button
            type="button"
            onClick={onStartCalibrate}
            className={`mb-2.5 flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 font-semibold transition ${
              overlay.calibrating
                ? 'bg-emerald-500 text-slate-950'
                : 'bg-amber-400/20 text-amber-200 ring-1 ring-amber-300/40 hover:bg-amber-400/30'
            }`}
          >
            <Crosshair className="h-3.5 w-3.5" />
            <span>
              {!overlay.calibrating
                ? '2-կետով կպցնել շենքերի անկյուններին'
                : overlay.imgPts.length < 2
                  ? `Սեղմիր նկարի ${overlay.imgPts.length + 1}-ին անկյունը`
                  : `Սեղմիր 3D քարտեզի ${overlay.worldPts.length + 1}-ին անկյունը`}
            </span>
          </button>

          {overlay.calibrating && overlay.imgPts.length < 2 && (
            <div className="relative mb-2.5 overflow-hidden rounded-xl border border-emerald-400/60">
              <img
                src={overlay.imageUrl}
                alt="Reference preview"
                className="max-h-40 w-full cursor-crosshair object-contain bg-black/50"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const u = (e.clientX - rect.left) / rect.width;
                  const v = (e.clientY - rect.top) / rect.height;
                  onAddImgPt([u, v]);
                }}
              />
              {overlay.imgPts.map(([u, v], idx) => (
                <span
                  key={idx}
                  style={{ left: `${u * 100}%`, top: `${v * 100}%` }}
                  className="pointer-events-none absolute -ml-2 -mt-2 flex h-4 w-4 items-center justify-center rounded-full bg-emerald-400 text-[9px] font-bold text-slate-950 shadow"
                >
                  {idx + 1}
                </span>
              ))}
            </div>
          )}

          {/* Fine Sliders */}
          <div className="space-y-2 text-[11px]">
            <label className="block">
              <div className="flex justify-between text-slate-300">
                <span>Թափանցիկություն (Opacity)</span>
                <span className="font-mono">{Math.round(overlay.opacity * 100)}%</span>
              </div>
              <input
                type="range" min={0.05} max={1} step={0.02} value={overlay.opacity}
                onChange={(e) => onChange({ opacity: Number(e.target.value) })}
                className="mt-0.5 w-full accent-sky-400"
              />
            </label>

            <label className="block">
              <div className="flex justify-between text-slate-300">
                <span>Մասշտաբ (Լայնություն, մ)</span>
                <span className="font-mono">{Math.round(overlay.width)} մ</span>
              </div>
              <input
                type="range" min={40} max={1200} step={5} value={overlay.width}
                onChange={(e) => onChange({ width: Number(e.target.value) })}
                className="mt-0.5 w-full accent-sky-400"
              />
            </label>

            <label className="block">
              <div className="flex justify-between text-slate-300">
                <span>Պտույտ (Rotation)</span>
                <span className="font-mono">{overlay.rotationDeg.toFixed(1)}°</span>
              </div>
              <input
                type="range" min={-180} max={180} step={0.5} value={overlay.rotationDeg}
                onChange={(e) => onChange({ rotationDeg: Number(e.target.value) })}
                className="mt-0.5 w-full accent-sky-400"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-slate-400">X (մ)</span>
                <input
                  type="number" step={2} value={overlay.x}
                  onChange={(e) => onChange({ x: Number(e.target.value) })}
                  className="mt-0.5 w-full rounded-lg border border-white/15 bg-white/5 px-2 py-1 font-mono text-white"
                />
              </label>
              <label className="block">
                <span className="text-slate-400">Z (մ)</span>
                <input
                  type="number" step={2} value={overlay.z}
                  onChange={(e) => onChange({ z: Number(e.target.value) })}
                  className="mt-0.5 w-full rounded-lg border border-white/15 bg-white/5 px-2 py-1 font-mono text-white"
                />
              </label>
            </div>
          </div>
        </>
      )}
    </aside>
  );
};

interface EditorPanelProps {
  open: boolean;
  activeType: CustomPropType;
  rotationDeg: number;
  items: CustomPlacement[];
  onSelectType: (t: CustomPropType) => void;
  onChangeRotation: (deg: number) => void;
  onUndo: () => void;
  onClear: () => void;
  onClose: () => void;
}

export const CourtyardEditorPanel: React.FC<EditorPanelProps> = ({
  open,
  activeType,
  rotationDeg,
  items,
  onSelectType,
  onChangeRotation,
  onUndo,
  onClear,
  onClose,
}) => {
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  if (!open) return null;

  const geojsonText = () => JSON.stringify(toCustomGeoJSON(items), null, 2);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(geojsonText());
      setStatusMsg('Պատճենվեց clipboard-ում');
      setTimeout(() => setStatusMsg(null), 2200);
    } catch {
      setStatusMsg('Չհաջողվեց պատճենել');
    }
  };

  const handleSave = async () => {
    const body = geojsonText();
    try {
      const res = await fetch('/__save_custom_geojson', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      if (res.ok) {
        setStatusMsg('Պահպանվեց public/data/avan_custom.geojson');
        setTimeout(() => setStatusMsg(null), 2600);
        return;
      }
    } catch {
      // Fallback to browser download in production builds
    }
    const blob = new Blob([body], { type: 'application/geo+json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'avan_custom.geojson';
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg('Ներբեռնվեց avan_custom.geojson');
    setTimeout(() => setStatusMsg(null), 2600);
  };

  return (
    <aside className="fixed right-3 top-20 z-30 w-[calc(100vw-1.5rem)] max-w-xs rounded-2xl border border-emerald-300/35 bg-slate-950/90 p-3.5 text-xs text-slate-100 shadow-2xl backdrop-blur-xl sm:right-6">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
          <Pencil className="h-4 w-4" />
          <span>Բակային Խմբագրիչ (E)</span>
        </div>
        <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white">
          <X className="h-4 w-4" />
        </button>
      </div>

      <p className="mb-2.5 text-[11px] text-slate-300">
        Ընտրիր մոդելը և մեկ կտտոցով տեղադրիր քարտեզի վրա։ <kbd className="rounded bg-white/10 px-1">R</kbd>՝ պտույտ +15°։
      </p>

      <div className="mb-2.5 grid grid-cols-2 gap-1.5">
        {(Object.keys(CUSTOM_PROP_META) as CustomPropType[]).map((key) => {
          const active = activeType === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => onSelectType(key)}
              className={`rounded-xl px-2.5 py-2 text-left text-[11px] font-medium transition ${
                active
                  ? 'bg-emerald-400 text-slate-950 font-semibold shadow'
                  : 'bg-white/5 text-slate-200 hover:bg-white/15'
              }`}
            >
              {CUSTOM_PROP_META[key].label}
            </button>
          );
        })}
      </div>

      <div className="mb-2.5 flex items-center gap-2 text-[11px]">
        <RotateCw className="h-3.5 w-3.5 text-emerald-300" />
        <input
          type="range" min={0} max={345} step={15} value={rotationDeg}
          onChange={(e) => onChangeRotation(Number(e.target.value))}
          className="flex-1 accent-emerald-400"
        />
        <span className="w-9 text-right font-mono">{rotationDeg}°</span>
      </div>

      <div className="mb-2.5 flex items-center justify-between text-[11px] text-slate-300">
        <span>Տեղադրված օբյեկտներ՝ <strong className="text-white">{items.length}</strong></span>
        <div className="flex gap-1">
          <button type="button" onClick={onUndo} disabled={!items.length} className="flex items-center gap-1 rounded-lg bg-white/10 px-2 py-1 hover:bg-white/20 disabled:opacity-40">
            <Undo2 className="h-3 w-3" /> Հետ
          </button>
          <button type="button" onClick={onClear} disabled={!items.length} className="flex items-center gap-1 rounded-lg bg-rose-500/20 px-2 py-1 text-rose-200 hover:bg-rose-500/30 disabled:opacity-40">
            <Trash2 className="h-3 w-3" /> Մաքրել
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={handleSave}
          className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-400 px-3 py-2 font-semibold text-slate-950 shadow hover:bg-emerald-300"
        >
          <Save className="h-3.5 w-3.5" />
          <span>Save GeoJSON</span>
        </button>
        <button
          type="button"
          onClick={handleCopy}
          className="flex items-center justify-center gap-1.5 rounded-xl bg-white/10 px-3 py-2 font-semibold text-white hover:bg-white/20"
        >
          {statusMsg ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
          <span>Copy GeoJSON</span>
        </button>
      </div>

      {statusMsg && (
        <div className="mt-2 flex items-center gap-1.5 rounded-lg bg-emerald-500/20 px-2.5 py-1.5 text-[11px] text-emerald-200">
          <Download className="h-3.5 w-3.5 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}
    </aside>
  );
};
