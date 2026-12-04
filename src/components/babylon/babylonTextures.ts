import {
  DynamicTexture,
  Scene,
  Texture,
} from '@babylonjs/core';

function finishTex(dt: DynamicTexture, wrap = true): DynamicTexture {
  dt.wrapU = wrap ? Texture.WRAP_ADDRESSMODE : Texture.CLAMP_ADDRESSMODE;
  dt.wrapV = wrap ? Texture.WRAP_ADDRESSMODE : Texture.CLAMP_ADDRESSMODE;
  dt.anisotropicFilteringLevel = 8;
  dt.update(true);
  return dt;
}

/** Procedural 2x2 apartment facade (albedo + nighttime emissive map) for non-instanced OSM buildings */
export function makeBabylonFacadeTextures(scene: Scene, balcony: boolean): { map: DynamicTexture; emissive: DynamicTexture } {
  const N = 256, C = 128;
  const map = new DynamicTexture(`fac_${balcony ? 'b' : 'p'}`, { width: N, height: N }, scene, true);
  const emi = new DynamicTexture(`facE_${balcony ? 'b' : 'p'}`, { width: N, height: N }, scene, true);
  const g = map.getContext();
  const e = emi.getContext();

  g.fillStyle = '#f4f0e7';
  g.fillRect(0, 0, N, N);
  for (let y = 0; y < N; y += 16) {
    g.fillStyle = 'rgba(110,90,70,0.11)';
    g.fillRect(0, y, N, 1.5);
  }
  for (let y = 0; y < N; y += 16) {
    for (let x = (y / 16) % 2 ? 0 : 32; x < N; x += 64) {
      g.fillStyle = 'rgba(110,90,70,0.08)';
      g.fillRect(x, y, 1.2, 16);
    }
  }
  for (let i = 0; i < 2400; i++) {
    g.fillStyle = `rgba(${Math.random() < 0.5 ? '120,95,70' : '255,250,240'},${Math.random() * 0.07})`;
    g.fillRect(Math.random() * N, Math.random() * N, 2, 2);
  }

  e.fillStyle = '#000000';
  e.fillRect(0, 0, N, N);

  const states = [1, 0, 2, 0];
  states.forEach((st, k) => {
    const ox = (k % 2) * C;
    const oy = Math.floor(k / 2) * C;
    g.fillStyle = '#d6cfc2';
    g.fillRect(ox, oy + C - 7, C, 7);
    g.fillStyle = 'rgba(0,0,0,0.14)';
    g.fillRect(ox, oy + C - 8, C, 1.5);
    const wx = ox + (balcony ? 14 : 30);
    const wy = oy + 22;
    const ww = balcony ? 52 : 68;
    const wh = 66;
    g.fillStyle = '#eee9de';
    g.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
    const gr = g.createLinearGradient(wx, wy, wx + ww, wy + wh);
    if (st === 1) {
      gr.addColorStop(0, '#ffe2ae');
      gr.addColorStop(1, '#f3b867');
    } else if (st === 2) {
      gr.addColorStop(0, '#d8c9a8');
      gr.addColorStop(1, '#a89774');
    } else {
      gr.addColorStop(0, '#9dbbd2');
      gr.addColorStop(0.45, '#4b657e');
      gr.addColorStop(1, '#25354a');
    }
    g.fillStyle = gr;
    g.fillRect(wx, wy, ww, wh);
    if (st === 0) {
      g.fillStyle = 'rgba(255,255,255,0.22)';
      g.beginPath();
      g.moveTo(wx, wy + wh);
      g.lineTo(wx + ww * 0.5, wy);
      g.lineTo(wx + ww * 0.75, wy);
      g.lineTo(wx + ww * 0.25, wy + wh);
      g.fill();
    }
    g.fillStyle = '#eee9de';
    g.fillRect(wx + ww / 2 - 1.5, wy, 3, wh);
    g.fillRect(wx, wy + wh * 0.35, ww, 2.5);
    g.fillStyle = '#c7bfb0';
    g.fillRect(wx - 6, wy + wh + 4, ww + 12, 5);
    if (st === 1 || st === 2) {
      e.fillStyle = st === 1 ? '#ffc472' : '#c98c44';
      e.fillRect(wx, wy, ww, wh);
    }
    if (balcony) {
      const bx = ox + 78, bw = 44;
      g.fillStyle = '#2d3640';
      g.fillRect(bx, oy + 20, bw, 66);
      g.fillStyle = st === 1 ? '#6b5b40' : '#3b4650';
      g.fillRect(bx + 6, oy + 28, bw - 12, 52);
      g.fillStyle = '#ece6da';
      g.fillRect(bx - 3, oy + 86, bw + 6, 7);
      g.fillStyle = '#8a9298';
      for (let x = bx; x <= bx + bw - 2; x += 5) g.fillRect(x, oy + 58, 1.8, 28);
      g.fillRect(bx - 2, oy + 56, bw + 4, 3);
      if (st === 1) {
        e.fillStyle = '#5a3a14';
        e.fillRect(bx + 6, oy + 28, bw - 12, 30);
      }
    }
  });

  return { map: finishTex(map), emissive: finishTex(emi) };
}

export function makeBabylonAsphaltTexture(scene: Scene): DynamicTexture {
  const dt = new DynamicTexture('asphaltTex', { width: 256, height: 256 }, scene, true);
  const g = dt.getContext();
  g.fillStyle = '#5f636a';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4500; i++) {
    const v = 78 + Math.floor(Math.random() * 64);
    g.fillStyle = `rgba(${v},${v},${v + 2},0.34)`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  return finishTex(dt);
}

export function makeBabylonPaverTexture(scene: Scene): DynamicTexture {
  const dt = new DynamicTexture('paverTex', { width: 128, height: 128 }, scene, true);
  const g = dt.getContext();
  g.fillStyle = '#d3cdc0';
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(90,82,70,0.32)';
  g.lineWidth = 2;
  g.strokeRect(1, 1, 126, 126);
  g.beginPath();
  g.moveTo(64, 0); g.lineTo(64, 128);
  g.moveTo(0, 64); g.lineTo(128, 64);
  g.stroke();
  return finishTex(dt);
}

export function makeBabylonRoofTexture(scene: Scene): DynamicTexture {
  const dt = new DynamicTexture('roofTex', { width: 256, height: 256 }, scene, true);
  const g = dt.getContext();
  g.fillStyle = '#c2c0bc';
  g.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 32) {
    g.fillStyle = 'rgba(65,67,72,0.18)';
    g.fillRect(x, 0, 2, 256);
  }
  for (let i = 0; i < 4000; i++) {
    const v = 130 + Math.floor(Math.random() * 65);
    g.fillStyle = `rgba(${v},${v},${v},0.22)`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  return finishTex(dt);
}

export function makeBabylonPitchTexture(scene: Scene): DynamicTexture {
  const W = 576, H = 896;
  const dt = new DynamicTexture('pitchTex', { width: W, height: H }, scene, true);
  const g = dt.getContext();
  g.fillStyle = '#b5523a';
  g.fillRect(0, 0, W, H);
  g.strokeStyle = 'rgba(255,255,255,0.75)';
  g.lineWidth = 3;
  for (let i = 1; i < 4; i++) g.strokeRect(i * 16, i * 16, W - i * 32, H - i * 32);
  const m = 72, fx = m, fy = m, fw = W - 2 * m, fh = H - 2 * m;
  for (let i = 0; i < 12; i++) {
    g.fillStyle = i % 2 ? '#3d8b47' : '#4ba458';
    g.fillRect(fx, fy + (fh / 12) * i, fw, fh / 12 + 1);
  }
  g.strokeStyle = '#f6f6f0';
  g.lineWidth = 5;
  g.strokeRect(fx, fy, fw, fh);
  g.beginPath(); g.moveTo(fx, fy + fh / 2); g.lineTo(fx + fw, fy + fh / 2); g.stroke();
  g.beginPath(); g.arc(W / 2, H / 2, 60, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#f6f6f0';
  g.beginPath(); g.arc(W / 2, H / 2, 5, 0, Math.PI * 2); g.fill();
  for (const top of [true, false]) {
    const y0 = top ? fy : fy + fh;
    const d = top ? 1 : -1;
    g.strokeRect(W / 2 - 110, top ? y0 : y0 - 120, 220, 120);
    g.strokeRect(W / 2 - 50, top ? y0 : y0 - 44, 100, 44);
    g.beginPath(); g.arc(W / 2, y0 + d * 84, 5, 0, Math.PI * 2); g.fill();
  }
  return finishTex(dt, false);
}

/** Stitches Esri World Imagery zoom-16 tiles onto a single GPU DynamicTexture for Avan */
export function loadEsriSatelliteTexture(scene: Scene): {
  texture: DynamicTexture;
  lonMin: number;
  lonMax: number;
  latMin: number;
  latMax: number;
} {
  const ZOOM = 16;
  const lon2x = (lon: number) => Math.floor(((lon + 180) / 360) * Math.pow(2, ZOOM));
  const lat2y = (lat: number) => {
    const r = (lat * Math.PI) / 180;
    return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * Math.pow(2, ZOOM));
  };
  const x2lon = (x: number) => (x / Math.pow(2, ZOOM)) * 360 - 180;
  const y2lat = (y: number) => {
    const n = Math.PI - (2 * Math.PI * y) / Math.pow(2, ZOOM);
    return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  };

  const TX0 = lon2x(44.555), TX1 = lon2x(44.605);
  const TY0 = lat2y(40.232), TY1 = lat2y(40.205);
  const cols = TX1 - TX0 + 1;
  const rows = TY1 - TY0 + 1;
  const TILE = 256;

  const dt = new DynamicTexture('esriSatTex', { width: cols * TILE, height: rows * TILE }, scene, true);
  dt.wrapU = Texture.CLAMP_ADDRESSMODE;
  dt.wrapV = Texture.CLAMP_ADDRESSMODE;
  dt.anisotropicFilteringLevel = 8;
  const ctx = dt.getContext();
  ctx.fillStyle = '#8b9972';
  ctx.fillRect(0, 0, cols * TILE, rows * TILE);
  dt.update(true);

  let pendingUpdate = false;
  for (let ty = TY0; ty <= TY1; ty++) {
    for (let tx = TX0; tx <= TX1; tx++) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      const col = tx - TX0;
      const row = ty - TY0;
      img.onload = () => {
        if (scene.isDisposed) return;
        ctx.drawImage(img, col * TILE, row * TILE, TILE, TILE);
        if (!pendingUpdate) {
          pendingUpdate = true;
          requestAnimationFrame(() => {
            pendingUpdate = false;
            if (!scene.isDisposed) dt.update(true);
          });
        }
      };
      img.src = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${ZOOM}/${ty}/${tx}`;
    }
  }

  return {
    texture: dt,
    lonMin: x2lon(TX0),
    lonMax: x2lon(TX1 + 1),
    latMax: y2lat(TY0),
    latMin: y2lat(TY1 + 1),
  };
}
