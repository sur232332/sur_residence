import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { AMENITIES, AmenityId } from '@/config/avanAmenities';
import { babylonXZToLonLat, legacyThreeXZToBlosmXZ } from '@/components/babylon/babylonTerrain';

interface Props {
  open: boolean;
  onSelectBuilding: (id: AmenityId) => void;
  onClose: () => void;
}

declare global {
  interface Window {
    mapgl?: {
      Map: new (el: HTMLElement, opts: Record<string, unknown>) => {
        destroy: () => void;
      };
      Marker: new (map: unknown, opts: Record<string, unknown>) => {
        on: (ev: string, fn: () => void) => void;
      };
    };
  }
}

/**
 * Interactive 2D / 2GIS Map view centered on Avan (Marshal Babajanyan 18/13: [44.57750, 40.22022]).
 * Tries official 2GIS MapGL API when VITE_2GIS_KEY is configured, and seamlessly falls back to
 * high-detail 2GIS-style Leaflet map with all Avan addresses, playgrounds, and clickable 3D jump markers.
 */
export const TwoGisMapOverlay: React.FC<Props> = ({ open, onSelectBuilding, onClose }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [engineLabel, setEngineLabel] = useState<'2GIS MapGL' | '2D Քարտեզ (OSM/2GIS)'>('2D Քարտեզ (OSM/2GIS)');

  useEffect(() => {
    if (!open || !containerRef.current) return;
    const el = containerRef.current;
    let disposed = false;
    let leafletMap: L.Map | null = null;
    let mapglInstance: { destroy: () => void } | null = null;

    const initLeafletFallback = async () => {
      if (disposed || !el) return;
      setEngineLabel('2D Քարտեզ (OSM/2GIS)');
      leafletMap = L.map(el, {
        center: [40.22022, 44.57750],
        zoom: 16,
        zoomControl: true,
      });

      // Crisp 2GIS-like cartographic basemap (OSM standard with all Yerevan/Avan house numbers & Armenian street names)
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors · Ավան 2D/2GIS',
      }).addTo(leafletMap);

      // Clickable markers for all major 3D landmarks -> jump straight into Babylon.js 3D view!
      for (const a of AMENITIES) {
        const [bx, bz] = legacyThreeXZToBlosmXZ(a.x, a.z);
        const [lon, lat] = babylonXZToLonLat(bx, bz);
        const icon = L.divIcon({
          className: 'avan-2d-pin',
          html: `<div style="display:inline-flex;align-items:center;gap:5px;white-space:nowrap;background:#0f172a;color:#fde68a;border:2px solid #f5c451;border-radius:9999px;padding:3px 9px;font-size:11px;font-weight:700;box-shadow:0 4px 12px rgba(0,0,0,0.35);cursor:pointer;"><span>${a.label}</span></div>`,
          iconSize: [140, 28],
          iconAnchor: [70, 14],
        });
        const mk = L.marker([lat, lon], { icon }).addTo(leafletMap);
        mk.on('click', () => onSelectBuilding(a.id));
      }

      // Overlay verified 2GIS + OSM playgrounds & POIs from avan_poi_master.geojson
      try {
        const poiFc = await fetch('/data/avan_poi_master.geojson').then((r) => (r.ok ? r.json() : null));
        if (disposed || !leafletMap || !poiFc?.features) return;
        for (const f of poiFc.features) {
          const coords = f.geometry?.coordinates;
          const props = f.properties || {};
          if (!Array.isArray(coords) || coords.length < 2) continue;
          const cat = String(props.category || '');
          const color =
            cat === 'playground' ? '#f59e0b' :
            cat === 'locker' ? '#ea580c' :
            cat === 'parking' ? '#475569' :
            cat === 'shop' || cat === 'supermarket' ? '#10b981' :
            cat === 'school' || cat === 'kindergarten' ? '#6366f1' :
            cat === 'clinic' || cat === 'pharmacy' ? '#e11d48' :
            '#22c55e';
          L.circleMarker([coords[1], coords[0]], {
            radius: cat === 'playground' ? 6 : 5,
            color: '#ffffff',
            weight: 1.5,
            fillColor: color,
            fillOpacity: 0.9,
          })
            .bindTooltip(String(props.name || cat), { direction: 'top', offset: [0, -6] })
            .addTo(leafletMap);
        }
      } catch {
        // ignore optional POI overlay failure
      }
    };

    const apiKey = import.meta.env.VITE_2GIS_KEY as string | undefined;
    if (apiKey) {
      const bootMapGL = () => {
        if (disposed || !window.mapgl) {
          initLeafletFallback();
          return;
        }
        try {
          setEngineLabel('2GIS MapGL');
          mapglInstance = new window.mapgl.Map(el, {
            center: [44.57750, 40.22022],
            zoom: 16.2,
            key: apiKey,
          });
          for (const a of AMENITIES) {
            const [bx, bz] = legacyThreeXZToBlosmXZ(a.x, a.z);
            const [lon, lat] = babylonXZToLonLat(bx, bz);
            const mk = new window.mapgl.Marker(mapglInstance, {
              coordinates: [lon, lat],
              label: { text: a.label },
            });
            mk.on('click', () => onSelectBuilding(a.id));
          }
        } catch {
          initLeafletFallback();
        }
      };

      if (window.mapgl) {
        bootMapGL();
      } else {
        const sc = document.createElement('script');
        sc.src = 'https://mapgl.2gis.com/api/js/v1';
        sc.async = true;
        sc.onload = bootMapGL;
        sc.onerror = () => initLeafletFallback();
        document.head.appendChild(sc);
      }
    } else {
      initLeafletFallback();
    }

    return () => {
      disposed = true;
      leafletMap?.remove();
      mapglInstance?.destroy();
    };
  }, [open, onSelectBuilding]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-30 flex flex-col bg-slate-950">
      <div className="flex items-center justify-between border-b border-white/10 bg-slate-950/95 px-4 py-2.5 text-xs text-slate-200">
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-amber-300 px-2.5 py-0.5 font-bold text-slate-950">{engineLabel}</span>
          <span className="hidden text-slate-300 sm:inline">
            Սեղմեք ցանկացած շենքի նշիչի վրա՝ 3D Babylon.js տեսքին անցնելու համար
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-full border border-amber-300/60 bg-amber-300 px-3.5 py-1 text-xs font-bold text-slate-950 shadow hover:bg-amber-200"
        >
          Վերադառնալ 3D տեսք
        </button>
      </div>
      <div ref={containerRef} className="relative flex-1 w-full h-full" />
    </div>
  );
};
