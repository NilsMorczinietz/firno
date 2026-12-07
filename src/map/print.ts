// Professioneller Kartenexport: rendert eine eigene, unsichtbare Karte in Druckauflösung
// und setzt Titel, Legende, Maßstab, Nordpfeil, Höhenprofil, Notrufnummern und Quellen dazu.
import { WORDMARK } from '../lib/brand';
import maplibregl from 'maplibre-gl';
import { buildStyle } from './style';
import { addIcons } from './icons';
import { getContourUrl, snapshotData, layerOn } from './controller';
import { useApp, type Basemap, type LayerId } from '../store/app';
import type { TrackPoint } from '../lib/geo';
import { bboxOf, cumulativeDistance } from '../lib/geo';
import { smoothElevation } from '../lib/analysis';

export type PaperId = 'a5l' | 'a4p' | 'a4l' | 'a3p' | 'a3l' | 'sq' | 'hd' | 'uhd';
export const PAPERS: { id: PaperId; label: string; mm?: [number, number]; px?: [number, number] }[] = [
  { id: 'a4l', label: 'A4 quer', mm: [297, 210] },
  { id: 'a4p', label: 'A4 hoch', mm: [210, 297] },
  { id: 'a3l', label: 'A3 quer', mm: [420, 297] },
  { id: 'a3p', label: 'A3 hoch', mm: [297, 420] },
  { id: 'a5l', label: 'A5 quer', mm: [210, 148] },
  { id: 'sq', label: 'Quadrat 1080 px (Social Media)', px: [1080, 1080] },
  { id: 'hd', label: 'Full HD 1920 × 1080 px', px: [1920, 1080] },
  { id: 'uhd', label: '4K 3840 × 2160 px', px: [3840, 2160] },
];

export interface PrintOptions {
  paper: PaperId; dpi: number; basemap: Basemap; scale: number | 'auto';
  title: string; subtitle: string; legend: boolean; profile: boolean; emergency: boolean; grid: boolean; pitch3d: boolean;
  points: TrackPoint[]; color: string; emergencyText: string; slopeLayer: boolean; theme: 'light' | 'dark';
  markerLegend: { color: string; label: string }[];
}

export interface PrintResult { canvas: HTMLCanvasElement; effectiveDpi: number; scaleN: number; reduced: boolean }

const MM = 25.4;

function maxGlSize(): number {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') ?? c.getContext('webgl');
    if (!gl) return 4096;
    const r = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number;
    const v = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
    return Math.min(r, v[0], v[1], 8192);
  } catch { return 4096; }
}

export async function renderPrint(o: PrintOptions, onStatus: (s: string) => void): Promise<PrintResult> {
  const paper = PAPERS.find((p) => p.id === o.paper)!;
  const dpi = paper.px ? 96 * Math.max(1, paper.px[0] / 1500) : o.dpi;
  const pagePx = paper.px ?? [Math.round((paper.mm![0] / MM) * dpi), Math.round((paper.mm![1] / MM) * dpi)];
  const px = (mm: number) => (paper.px ? mm * (pagePx[0] / 297) : (mm / MM) * dpi); // mm → Pixel (Bildschirmformate skaliert)
  const margin = px(8), header = px(o.subtitle ? 17 : 12), footer = px(o.emergency ? 11 : 7), prof = o.profile ? px(paper.px ? 34 : 30) : 0;
  const mapW = Math.round(pagePx[0] - 2 * margin), mapH = Math.round(pagePx[1] - header - footer - prof - 2 * margin - (o.profile ? px(3) : 0));

  // WebGL-Grenze beachten
  const limit = maxGlSize();
  let ratio = dpi / 96;
  let reduced = false;
  if (Math.max(mapW, mapH) > limit) { ratio *= limit / Math.max(mapW, mapH); reduced = true; }
  const cssW = Math.round(mapW / (dpi / 96)), cssH = Math.round(mapH / (dpi / 96));

  onStatus('Karte wird in Druckauflösung aufgebaut …');
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${cssW}px;height:${cssH}px;pointer-events:none;`;
  document.body.appendChild(host);
  const bb = bboxOf(o.points);
  const map = new maplibregl.Map({
    container: host, style: buildStyle({ theme: o.theme, basemap: o.basemap, contourUrl: getContourUrl() }),
    interactive: false, attributionControl: false, pixelRatio: ratio, fadeDuration: 0,
    canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true }, center: [(bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2], zoom: 12,
  });
  try {
    // Nur Stil-Fehler brechen ab – einzelne fehlende Kacheln (z. B. Satellit) nicht
    await new Promise<void>((res, rej) => { map.once('load', () => res()); map.on('error', (e) => { const ev = e as { sourceId?: string; tile?: unknown }; if (!map.loaded() && !ev.sourceId && !ev.tile) rej(e.error); }); setTimeout(() => res(), 15000); });
    addIcons(map);
    const data = snapshotData();
    // Die zu druckende Route immer aus o.points – unabhängig davon, was gerade auf der Karte ausgewählt ist.
    const coords = o.points.map((p) => [p.lon, p.lat]);
    const a = o.points[0], z = o.points[o.points.length - 1];
    const set = (id: string, fc: GeoJSON.FeatureCollection) => (map.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData(fc);
    set('selected', { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } }] });
    set('endpoints', { type: 'FeatureCollection', features: [
      { type: 'Feature', properties: { k: 'end' }, geometry: { type: 'Point', coordinates: [z.lon, z.lat] } },
      { type: 'Feature', properties: { k: 'start' }, geometry: { type: 'Point', coordinates: [a.lon, a.lat] } },
    ] });
    if (map.getLayer('sel-line')) map.setPaintProperty('sel-line', 'line-color', o.color);
    for (const id of ['markers', 'timeticks', 'avalanche', 'emergency']) {
      const fc = data.get(id);
      if (fc) set(id, fc);
    }
    // Sichtbarkeit wie in der App (eingeschaltete Ebenen), Kartenstil aus dem Dialog
    const st = useApp.getState();
    const state = { ...st, basemap: o.basemap, layers: { ...st.layers, slope: o.slopeLayer, sunshade: false, satNow: false, radar: false, snowFc: false, webcams: false, incidents: false, profiles: false } }; // Live-Ebenen nicht drucken
    const hide = new Set(['mytracks', 'mytracks-hit', 'hover', 'inspect', 'stations', 'aed', 'plan-case', 'plan-line']);
    for (const l of map.getStyle().layers) {
      const md = (l as { metadata?: { g?: LayerId; b?: string } }).metadata;
      let on = !hide.has(l.id) && layerOn(md, state);
      if (md?.g === 'avalanche' && !data.get('avalanche')?.features.length) on = false;
      map.setLayoutProperty(l.id, 'visibility', on ? 'visible' : 'none');
    }
    if (map.getLayer('slope')) map.setPaintProperty('slope', 'raster-opacity', 0.7);
    if (o.pitch3d) map.setTerrain({ source: 'terrain', exaggeration: 1.3 });

    // Ausschnitt: fester Maßstab oder einpassen
    const lat = (bb[1] + bb[3]) / 2;
    if (o.scale === 'auto') {
      map.fitBounds([[bb[0], bb[1]], [bb[2], bb[3]]], { padding: Math.round(Math.min(cssW, cssH) * 0.08), duration: 0, pitch: o.pitch3d ? 50 : 0 });
    } else {
      const mppCss = o.scale * (MM / 96) / 1000; // Meter pro CSS-Pixel bei 96 dpi Druck
      const zoom = Math.log2((40075016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * mppCss));
      map.jumpTo({ center: [(bb[0] + bb[2]) / 2, lat], zoom, pitch: o.pitch3d ? 50 : 0 });
    }
    onStatus('Kacheln werden geladen …');
    await new Promise<void>((res) => { let done = false; const fin = () => { if (!done) { done = true; res(); } }; map.once('idle', fin); setTimeout(fin, 30000); });
    await new Promise((r) => setTimeout(r, 250));
    const zoom = map.getZoom();
    const mppCss = (40075016.686 * Math.cos((map.getCenter().lat * Math.PI) / 180)) / (512 * 2 ** zoom);
    const scaleN = paper.px ? 0 : mppCss / ((MM / 96) / 1000);

    onStatus('Seite wird gesetzt …');
    const page = document.createElement('canvas');
    page.width = pagePx[0]; page.height = pagePx[1];
    const c = page.getContext('2d')!;
    const ink = '#111418', soft = '#5b636b';
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, page.width, page.height);
    const font = (size: number, weight = 400) => `${weight} ${px(size)}px 'Inter Variable', Inter, system-ui, sans-serif`;

    // Kopf
    c.fillStyle = ink; c.font = font(6.2, 750); c.textBaseline = 'alphabetic';
    c.fillText(o.title || 'Tour', margin, margin + px(6.5), pagePx[0] - 2 * margin - px(40));
    if (o.subtitle) { c.fillStyle = soft; c.font = font(3.4, 500); c.fillText(o.subtitle, margin, margin + px(12.5), pagePx[0] - 2 * margin - px(40)); }
    { // Schriftzug „firno“ rechts oben, Grundlinie auf der des Titels (Umriss aus src/lib/brand.ts; Grundlinie = y 1000)
      const [vx, , vw] = WORDMARK.viewBox.split(' ').map(Number);
      const k = px(3.4) / WORDMARK.xHeight;
      c.save(); c.translate(pagePx[0] - margin - (vx + vw) * k, margin + px(6.5) - 1000 * k); c.scale(k, k);
      c.fillStyle = ink; c.fill(new Path2D(WORDMARK.path)); c.restore();
    }
    c.textAlign = 'right';
    c.fillStyle = soft; c.font = font(2.6, 500); c.fillText('firno.de', pagePx[0] - margin, margin + px(10.4));
    c.textAlign = 'left';

    // Karte
    const mx = margin, my = margin + header;
    c.drawImage(map.getCanvas(), mx, my, mapW, mapH);
    c.strokeStyle = ink; c.lineWidth = px(0.35); c.strokeRect(mx, my, mapW, mapH);

    // Gitter (UTM-ähnliche Kilometerlinien grob über Grad)
    if (o.grid && !o.pitch3d) {
      c.save(); c.beginPath(); c.rect(mx, my, mapW, mapH); c.clip();
      c.strokeStyle = 'rgba(30,60,120,.35)'; c.lineWidth = px(0.2);
      const b = map.getBounds();
      const stepM = scaleN > 60000 ? 5000 : scaleN > 30000 ? 2000 : 1000;
      const dLat = stepM / 111320, dLon = stepM / (111320 * Math.cos((lat * Math.PI) / 180));
      for (let x = Math.ceil(b.getWest() / dLon) * dLon; x < b.getEast(); x += dLon) { const p = map.project([x, lat]); const X = mx + (p.x / cssW) * mapW; c.beginPath(); c.moveTo(X, my); c.lineTo(X, my + mapH); c.stroke(); }
      for (let y = Math.ceil(b.getSouth() / dLat) * dLat; y < b.getNorth(); y += dLat) { const p = map.project([(b.getWest() + b.getEast()) / 2, y]); const Y = my + (p.y / cssH) * mapH; c.beginPath(); c.moveTo(mx, Y); c.lineTo(mx + mapW, Y); c.stroke(); }
      c.restore();
    }

    // Nordpfeil + Maßstab
    if (!o.pitch3d) {
      const nx = mx + mapW - px(10), ny = my + px(12);
      c.fillStyle = 'rgba(255,255,255,.92)'; c.beginPath(); c.arc(nx, ny, px(6), 0, Math.PI * 2); c.fill();
      c.fillStyle = ink; c.beginPath(); c.moveTo(nx, ny - px(4.6)); c.lineTo(nx + px(2.4), ny + px(2.6)); c.lineTo(nx, ny + px(1.4)); c.lineTo(nx - px(2.4), ny + px(2.6)); c.closePath(); c.fill();
      c.font = font(2.6, 800); c.textAlign = 'center'; c.fillText('N', nx, ny + px(5.4)); c.textAlign = 'left';
      const targetPx = mapW * 0.18;
      const metersAvail = (targetPx / mapW) * cssW * mppCss;
      const nice = [50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000].reduce((a, v) => (v <= metersAvail ? v : a), 50);
      const barPx = (nice / mppCss / cssW) * mapW;
      const sx = mx + px(4), sy = my + mapH - px(6);
      c.fillStyle = 'rgba(255,255,255,.92)'; c.fillRect(sx - px(2), sy - px(7), barPx + px(30), px(10));
      for (let i = 0; i < 4; i++) { c.fillStyle = i % 2 ? '#ffffff' : ink; c.fillRect(sx + (barPx / 4) * i, sy - px(1.6), barPx / 4, px(1.6)); }
      c.strokeStyle = ink; c.lineWidth = px(0.25); c.strokeRect(sx, sy - px(1.6), barPx, px(1.6));
      c.fillStyle = ink; c.font = font(2.6, 600);
      c.fillText(nice >= 1000 ? `${nice / 1000} km` : `${nice} m`, sx + barPx + px(2), sy);
      if (scaleN) { c.font = font(2.6, 500); c.fillText(`Maßstab ca. 1:${Math.round(scaleN / 500) * 500 > 0 ? (Math.round(scaleN / 500) * 500).toLocaleString('de-DE') : '–'}`, sx, sy - px(3)); }
    }

    // Legende
    if (o.legend) {
      const items: { color: string; label: string; kind: 'line' | 'dot' | 'box' }[] = [
        { color: o.color, label: 'Route', kind: 'line' },
        { color: '#2f9e44', label: 'Start', kind: 'dot' }, { color: '#e03131', label: 'Ziel', kind: 'dot' },
        ...o.markerLegend.map((m) => ({ ...m, kind: 'dot' as const })),
        ...(o.slopeLayer ? [{ color: '#f0d600', label: 'Hang 30–35°', kind: 'box' as const }, { color: '#f28c00', label: 'Hang 35–40°', kind: 'box' as const }, { color: '#e8251f', label: 'Hang 40–45°', kind: 'box' as const }, { color: '#b0168d', label: 'Hang > 45°', kind: 'box' as const }] : []),
      ];
      const lh = px(4.4), lw = px(36);
      const lx = mx + mapW - lw - px(4), ly = my + mapH - items.length * lh - px(8);
      c.fillStyle = 'rgba(255,255,255,.94)'; c.fillRect(lx, ly, lw, items.length * lh + px(5));
      c.strokeStyle = 'rgba(0,0,0,.25)'; c.lineWidth = px(0.2); c.strokeRect(lx, ly, lw, items.length * lh + px(5));
      items.forEach((it, i) => {
        const y = ly + px(4.5) + i * lh;
        c.fillStyle = it.color; c.strokeStyle = it.color;
        if (it.kind === 'line') { c.lineWidth = px(1.2); c.beginPath(); c.moveTo(lx + px(2.5), y - px(1)); c.lineTo(lx + px(8), y - px(1)); c.stroke(); }
        else if (it.kind === 'dot') { c.beginPath(); c.arc(lx + px(5), y - px(1), px(1.4), 0, Math.PI * 2); c.fill(); }
        else c.fillRect(lx + px(2.5), y - px(2.4), px(5.5), px(2.8));
        c.fillStyle = ink; c.font = font(2.7, 500); c.fillText(it.label, lx + px(10), y, lw - px(12));
      });
    }

    // Höhenprofil
    if (o.profile) {
      const py0 = my + mapH + px(3), ph = prof;
      const cum = cumulativeDistance(o.points);
      const ele = smoothElevation(o.points, cum);
      const vals = ele.filter((e): e is number => e != null);
      if (vals.length > 1) {
        const total = cum[cum.length - 1];
        let mn = Math.min(...vals), mxE = Math.max(...vals);
        const span = Math.max(80, mxE - mn); mn -= span * 0.08; mxE += span * 0.1;
        const left = mx + px(12), w = mapW - px(12), top = py0 + px(2), h = ph - px(7);
        const X = (d: number) => left + (d / total) * w, Y = (e: number) => top + (1 - (e - mn) / (mxE - mn)) * h;
        c.strokeStyle = '#e2e5e9'; c.lineWidth = px(0.2); c.fillStyle = soft; c.font = font(2.4, 500); c.textAlign = 'right';
        for (let k = 0; k <= 3; k++) { const e = mn + ((mxE - mn) * k) / 3; c.beginPath(); c.moveTo(left, Y(e)); c.lineTo(left + w, Y(e)); c.stroke(); c.fillText(`${Math.round(e)} m`, left - px(1.5), Y(e) + px(0.9)); }
        c.textAlign = 'center';
        const kmStep = total > 30000 ? 5000 : total > 12000 ? 2000 : 1000;
        for (let d = 0; d <= total; d += kmStep) c.fillText(`${d / 1000} km`, X(d), top + h + px(3.6));
        c.textAlign = 'left';
        c.beginPath(); c.moveTo(X(0), top + h);
        for (let i = 0; i < o.points.length; i += Math.max(1, Math.floor(o.points.length / 1500))) if (ele[i] != null) c.lineTo(X(cum[i]), Y(ele[i]!));
        c.lineTo(X(total), top + h); c.closePath();
        c.fillStyle = o.color + '33'; c.fill();
        c.beginPath();
        let first = true;
        for (let i = 0; i < o.points.length; i += Math.max(1, Math.floor(o.points.length / 1500))) { if (ele[i] == null) continue; if (first) { c.moveTo(X(cum[i]), Y(ele[i]!)); first = false; } else c.lineTo(X(cum[i]), Y(ele[i]!)); }
        c.strokeStyle = o.color; c.lineWidth = px(0.5); c.stroke();
      }
    }

    // Fuß: Notruf + Quellen
    const fy = pagePx[1] - margin;
    if (o.emergency) {
      c.fillStyle = '#d6122a'; c.fillRect(margin, fy - px(8.5), px(4), px(4));
      c.fillStyle = '#ffffff'; c.font = font(3, 800); c.textAlign = 'center'; c.fillText('+', margin + px(2), fy - px(5.4)); c.textAlign = 'left';
      c.fillStyle = ink; c.font = font(3, 700); c.fillText(o.emergencyText, margin + px(6), fy - px(5.6), pagePx[0] - 2 * margin - px(6));
    }
    c.fillStyle = soft; c.font = font(2.1, 400);
    c.fillText(`Karte: © OpenStreetMap-Mitwirkende (ODbL), OpenMapTiles, OpenFreeMap · Gelände © Mapterhorn${o.basemap === 'satellite' ? ' · Sentinel-2 cloudless © EOX' : o.basemap === 'dop' ? ' · Luftbild © Bayerische Vermessungsverwaltung, basemap.at (CC BY 4.0), swisstopo' : ''}${st.layers.risk ? ' · Lawinen-Check: Reduktionsmethode + Lawinenberichte (EAWS/avalanche.report, SLF)' : ''} · Wanderwege © OpenStreetMap · Erstellt ${new Date().toLocaleDateString('de-DE')} mit firno. Angaben ohne Gewähr.`, margin, fy - px(0.8), pagePx[0] - 2 * margin);

    return { canvas: page, effectiveDpi: paper.px ? 96 : Math.round(ratio * 96), scaleN, reduced };
  } finally {
    map.remove();
    host.remove();
  }
}

export async function canvasToPdf(canvas: HTMLCanvasElement, paper: PaperId): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const p = PAPERS.find((x) => x.id === paper)!;
  const [w, h] = p.mm ?? [p.px![0] * 0.2646, p.px![1] * 0.2646];
  const pdf = new jsPDF({ orientation: w > h ? 'landscape' : 'portrait', unit: 'mm', format: [w, h], compress: true });
  pdf.setProperties({ title: 'firno Tourenkarte', creator: 'firno – firno.de' });
  pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, w, h, undefined, 'FAST');
  return pdf.output('blob');
}
