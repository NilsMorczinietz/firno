// Professional map export: renders a separate, invisible map at print resolution
// and adds title, legend, scale bar, north arrow, elevation profile, emergency numbers and sources.
import { WORDMARK } from '../lib/brand';
import maplibregl from 'maplibre-gl';
import { buildStyle } from './style';
import { addIcons } from './icons';
import { getContourUrl, snapshotData, layerOn } from './controller';
import { useApp, type Basemap, type LayerId } from '../store/app';
import type { TrackPoint } from '../lib/geo';
import { bboxOf, cumulativeDistance } from '../lib/geo';
import { smoothElevation } from '../lib/analysis';
import { slopeStops, slopeColor } from '../lib/slope';
import { COVER_PALETTE } from '../lib/forest';
import { clock } from '../lib/format';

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

/** Layers that can be chosen individually for the export (the rest follows the app). */
export const PRINT_LAYERS: { id: LayerId; label: string }[] = [
  { id: 'hillshade', label: 'Schummerung' },
  { id: 'forest', label: 'Wald' },
  { id: 'contours', label: 'Höhenlinien' },
  { id: 'slope', label: 'Hangneigung' },
  { id: 'risk', label: 'Lawinen-Check' },
  { id: 'avTerrain', label: 'Steilhänge & Auslauf' },
  { id: 'avalanche', label: 'Lawinenregionen' },
  { id: 'trails', label: 'Markierte Wanderwege' },
  { id: 'viaFerrata', label: 'Klettersteige & Alpinwege' },
  { id: 'paths', label: 'Wege & Steige' },
  { id: 'pistes', label: 'Pisten & Loipen' },
  { id: 'lifts', label: 'Lifte & Bergbahnen' },
  { id: 'wildlife', label: 'Schutzgebiete' },
  { id: 'peaks', label: 'Gipfel' },
  { id: 'huts', label: 'Hütten' },
];

/** Times of day along the route (forecast when planning, recording for tours) */
export interface PrintTiming { ticks: { d: number; label: string }[]; timeAt: (d: number) => number | null; start: number | null; end: number | null; predicted: boolean }

export interface PrintOptions {
  paper: PaperId; dpi: number; basemap: Basemap; scale: number | 'auto';
  title: string; subtitle: string; legend: boolean; profile: boolean; emergency: boolean; grid: boolean; pitch3d: boolean;
  points: TrackPoint[]; color: string; emergencyText: string; theme: 'light' | 'dark';
  /** selected layers (overrides the app setting) */
  layers: Partial<Record<LayerId, boolean>>;
  /** color the tour by gradient (as in the app for recorded tours) */
  graded: boolean;
  timing: PrintTiming | null;
  markerLegend: { color: string; label: string }[];
  /** markers in the elevation profile (distance in m) */
  profileMarkers: { d: number; color: string }[];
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
  const px = (mm: number) => (paper.px ? mm * (pagePx[0] / 297) : (mm / MM) * dpi); // mm → pixels (screen formats scaled)
  const landscape = pagePx[0] >= pagePx[1];
  const st = useApp.getState();
  const cum = cumulativeDistance(o.points);
  const total = cum[cum.length - 1] ?? 0;

  // Layers: selection from the dialog, live layers (radar, webcams …) never
  const layers = { ...st.layers, ...o.layers, sunshade: false, satNow: false, radar: false, snowFc: false, webcams: false, incidents: false, profiles: false, stations: false, weatherSpots: false, emergency: false, aed: false, myTracks: false };
  const state = { ...st, basemap: o.basemap, layers };

  // Page layout: header · map · band (elevation profile + legend) · footer. The legend sits in the band below the map
  // so it never covers the route. Its height depends on the number of entries → only known after the map is built;
  // so we calculate with the largest sensible height here and don't change the map afterwards.
  const page = document.createElement('canvas');
  page.width = pagePx[0]; page.height = pagePx[1];
  const c = page.getContext('2d')!;
  const font = (size: number, weight = 400) => `${weight} ${px(size)}px 'Inter Variable', Inter, system-ui, sans-serif`;
  const margin = px(8), header = px(o.subtitle ? 17 : 12);
  // Wrap the source line(s) up front – the footer height depends on it
  c.font = font(2.1, 400);
  const srcLines = wrap(c, sourcesText(o, st, layers), pagePx[0] - 2 * margin, 2);
  const footer = px(o.emergency ? 8 : 2.5) + srcLines.length * px(3);
  const lh = px(4.1); // legend line height
  const bandBase = o.profile ? px(paper.px ? 36 : 32) : 0;
  const legendGuess = o.legend ? estimateLegendRows(o, layers) : 0;
  const legendCols = o.legend ? (o.profile ? (landscape ? 2 : 1) : landscape ? 3 : 2) : 0;
  const legendNeed = o.legend ? Math.ceil(legendGuess / legendCols) * lh + px(7) : 0;
  const band = Math.max(bandBase, legendNeed);
  const gap = band ? px(4) : 0;
  const mapW = Math.round(pagePx[0] - 2 * margin), mapH = Math.round(pagePx[1] - header - footer - band - gap - 2 * margin);

  // Respect the WebGL limit
  const limit = maxGlSize();
  let ratio = dpi / 96;
  let reduced = false;
  if (Math.max(mapW, mapH) > limit) { ratio *= limit / Math.max(mapW, mapH); reduced = true; }
  const k96 = dpi / 96;
  const cssW = Math.round(mapW / k96), cssH = Math.round(mapH / k96);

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
    // Only style errors abort – individual missing tiles (e.g. satellite) don't
    await new Promise<void>((res, rej) => { map.once('load', () => res()); map.on('error', (e) => { const ev = e as { sourceId?: string; tile?: unknown }; if (!map.loaded() && !ev.sourceId && !ev.tile) rej(e.error); }); setTimeout(() => res(), 15000); });
    addIcons(map);
    const data = snapshotData();
    // The route to print always comes from o.points – regardless of what is currently selected on the map.
    const coords = o.points.map((p) => [p.lon, p.lat]);
    const a = o.points[0], z = o.points[o.points.length - 1];
    const set = (id: string, fc: GeoJSON.FeatureCollection) => (map.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData(fc);
    set('selected', { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } }] });
    set('endpoints', { type: 'FeatureCollection', features: [
      { type: 'Feature', properties: { k: 'end' }, geometry: { type: 'Point', coordinates: [z.lon, z.lat] } },
      { type: 'Feature', properties: { k: 'start' }, geometry: { type: 'Point', coordinates: [a.lon, a.lat] } },
    ] });
    const stops = o.graded ? slopeStops(o.points, cum) : null;
    if (map.getLayer('sel-line')) {
      if (stops) {
        const expr: unknown[] = ['interpolate', ['linear'], ['line-progress']];
        for (const [t, g] of stops) expr.push(t, slopeColor(g));
        map.setPaintProperty('sel-line', 'line-gradient', expr as maplibregl.ExpressionSpecification);
      } else map.setPaintProperty('sel-line', 'line-color', o.color);
    }
    // Times along the route: from this route's timing (not from whatever is currently on the map)
    const ticks = o.timing?.ticks ?? [];
    set('timeticks', { type: 'FeatureCollection', features: ticks.map((t) => ({ type: 'Feature', properties: { label: t.label }, geometry: { type: 'Point', coordinates: pointAt(o.points, cum, t.d) } })) });
    for (const id of ['markers', 'avalanche']) {
      const fc = data.get(id);
      if (fc) set(id, fc);
    }
    // Pistes & cross-country tracks only load in the app when switched on – fetch them for the export if needed
    if (layers.pistes) {
      try {
        const fc = data.get('pistes')?.features.length ? data.get('pistes')! : await (await fetch('/data/pistes.geojson')).json() as GeoJSON.FeatureCollection;
        // large GeoJSON file: wait until the worker has processed it, otherwise it's missing from the image
        const ready = new Promise<void>((res) => {
          const on = (e: maplibregl.MapSourceDataEvent) => { if (e.sourceId === 'pistes' && e.isSourceLoaded && e.sourceDataType !== 'metadata') { map.off('sourcedata', on); res(); } };
          map.on('sourcedata', on); setTimeout(res, 20000);
        });
        set('pistes', fc);
        await ready;
      } catch { /* continue without pistes */ }
    }
    const hide = new Set(['mytracks', 'mytracks-hit', 'hover', 'inspect', 'stations', 'aed', 'plan-case', 'plan-line', 'plan-free', 'plan-hit', 'routerisk', 'routeways', 'routeways-case', 'routeways-off']);
    for (const l of map.getStyle().layers) {
      const md = (l as { metadata?: { g?: LayerId; b?: string } }).metadata;
      let on = !hide.has(l.id) && layerOn(md, state);
      if (md?.g === 'avalanche' && !data.get('avalanche')?.features.length) on = false;
      map.setLayoutProperty(l.id, 'visibility', on ? 'visible' : 'none');
    }
    if (map.getLayer('slope')) map.setPaintProperty('slope', 'raster-opacity', 0.7);
    if (o.pitch3d) map.setTerrain({ source: 'terrain', exaggeration: 1.3 });

    // Viewport: fixed scale or fit (keep a margin at the top for the north arrow, at the bottom for the scale bar)
    const lat = (bb[1] + bb[3]) / 2;
    if (o.scale === 'auto') {
      const padX = Math.round(cssW * 0.06), padY = Math.round(cssH * 0.07);
      map.fitBounds([[bb[0], bb[1]], [bb[2], bb[3]]], { padding: { left: padX, right: padX + Math.round(px(6) / k96), top: padY + Math.round(px(10) / k96), bottom: padY + Math.round(px(8) / k96) }, duration: 0, pitch: o.pitch3d ? 50 : 0 });
    } else {
      const mppCss = o.scale * (MM / 96) / 1000; // meters per CSS pixel at 96 dpi print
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
    const ink = '#111418', soft = '#5b636b', faint = '#8a9299', plan = '#0d9488';
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, page.width, page.height);
    const fit = (text: string, maxW: number) => { if (c.measureText(text).width <= maxW) return text; let t = text; while (t.length > 1 && c.measureText(`${t}…`).width > maxW) t = t.slice(0, -1); return `${t.trimEnd()}…`; };

    // Header
    c.fillStyle = ink; c.font = font(6.2, 750); c.textBaseline = 'alphabetic';
    c.fillText(fit(o.title || 'Tour', pagePx[0] - 2 * margin - px(40)), margin, margin + px(6.5));
    if (o.subtitle) { c.fillStyle = soft; c.font = font(3.4, 500); c.fillText(fit(o.subtitle, pagePx[0] - 2 * margin - px(40)), margin, margin + px(12.5)); }
    { // "firno" wordmark top right, baseline on the title's baseline (outline from src/lib/brand.ts; baseline = y 1000)
      const [vx, , vw] = WORDMARK.viewBox.split(' ').map(Number);
      const k = px(3.4) / WORDMARK.xHeight;
      c.save(); c.translate(pagePx[0] - margin - (vx + vw) * k, margin + px(6.5) - 1000 * k); c.scale(k, k);
      c.fillStyle = ink; c.fill(new Path2D(WORDMARK.path)); c.restore();
    }
    c.textAlign = 'right';
    c.fillStyle = soft; c.font = font(2.6, 500); c.fillText('firno.de', pagePx[0] - margin, margin + px(10.4));
    c.textAlign = 'left';

    // Map
    const mx = margin, my = margin + header;
    c.drawImage(map.getCanvas(), mx, my, mapW, mapH);

    // Grid (kilometer lines, roughly via degrees)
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
    c.strokeStyle = ink; c.lineWidth = px(0.35); c.strokeRect(mx, my, mapW, mapH);

    // North arrow + scale bar
    if (!o.pitch3d) {
      const nx = mx + mapW - px(8), ny = my + px(9);
      c.fillStyle = 'rgba(255,255,255,.94)'; c.beginPath(); c.arc(nx, ny, px(5), 0, Math.PI * 2); c.fill();
      c.strokeStyle = 'rgba(17,20,24,.25)'; c.lineWidth = px(0.2); c.stroke();
      c.fillStyle = ink; c.beginPath(); c.moveTo(nx, ny - px(3.6)); c.lineTo(nx + px(1.9), ny + px(1.6)); c.lineTo(nx, ny + px(0.7)); c.lineTo(nx - px(1.9), ny + px(1.6)); c.closePath(); c.fill();
      c.font = font(2.1, 800); c.textAlign = 'center'; c.fillText('N', nx, ny + px(4.1)); c.textAlign = 'left';

      const targetPx = mapW * 0.16;
      const metersAvail = (targetPx / mapW) * cssW * mppCss;
      const nice = [50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000].reduce((acc, v) => (v <= metersAvail ? v : acc), 50);
      const barPx = (nice / mppCss / cssW) * mapW;
      const unit = nice >= 1000 ? `${nice / 1000} km` : `${nice} m`;
      const scaleTxt = scaleN ? `1:${(Math.round(scaleN / 500) * 500).toLocaleString('de-DE')}` : '';
      c.font = font(2.5, 600);
      const unitW = c.measureText(unit).width;
      c.font = font(2.3, 500);
      const scaleW = scaleTxt ? c.measureText(scaleTxt).width + px(3) : 0;
      const bx = mx + px(3), by = my + mapH - px(3) - px(6.4), bw = px(2.5) + scaleW + barPx + px(2) + unitW + px(2.5), bh = px(6.4);
      c.fillStyle = 'rgba(255,255,255,.94)'; c.fillRect(bx, by, bw, bh);
      c.strokeStyle = 'rgba(17,20,24,.25)'; c.lineWidth = px(0.2); c.strokeRect(bx, by, bw, bh);
      const cy = by + bh / 2;
      let x = bx + px(2.5);
      if (scaleTxt) { c.fillStyle = ink; c.font = font(2.3, 500); c.textBaseline = 'middle'; c.fillText(scaleTxt, x, cy + px(0.15)); x += scaleW; }
      for (let i = 0; i < 4; i++) { c.fillStyle = i % 2 ? '#ffffff' : ink; c.fillRect(x + (barPx / 4) * i, cy - px(0.8), barPx / 4, px(1.6)); }
      c.strokeStyle = ink; c.lineWidth = px(0.25); c.strokeRect(x, cy - px(0.8), barPx, px(1.6));
      c.fillStyle = ink; c.font = font(2.5, 600); c.textBaseline = 'middle'; c.fillText(unit, x + barPx + px(2), cy + px(0.15));
      c.textBaseline = 'alphabetic';
    }

    // Band below the map: elevation profile left, legend right
    const bandY = my + mapH + gap;
    const legend = o.legend ? legendItems(o, map, state, ticks.length > 0) : [];
    const legendW = !legend.length ? 0 : o.profile ? mapW * (landscape ? (legendCols === 2 ? 0.42 : 0.3) : 0.42) : mapW;
    const profW = o.profile ? mapW - legendW - (legendW ? px(6) : 0) : 0;

    if (o.profile && profW > 0) drawProfile(c, o, cum, total, { x: mx, y: bandY, w: profW, h: band }, { px, font, ink, soft, faint, plan, stops });

    if (legend.length) {
      const lx = mx + mapW - legendW, ly = bandY;
      if (o.profile) { c.strokeStyle = '#e2e5e9'; c.lineWidth = px(0.25); c.beginPath(); c.moveTo(lx - px(3), ly + px(1)); c.lineTo(lx - px(3), ly + band - px(1)); c.stroke(); }
      c.fillStyle = faint; c.font = font(2.2, 700); c.fillText('LEGENDE', lx, ly + px(3));
      const cols = legendCols, rows = Math.ceil(legend.length / cols), colW = (legendW - (cols - 1) * px(5)) / cols;
      legend.forEach((it, i) => {
        const col = Math.floor(i / rows), row = i % rows;
        const x0 = lx + col * (colW + px(5)), y = ly + px(7.4) + row * lh;
        c.save(); it.draw(c, x0, y - px(1.15), px(6.5), px); c.restore();
        const tx = x0 + px(8.5);
        c.fillStyle = ink; c.font = font(2.5, 600);
        const label = fit(it.label, colW - px(8.5));
        c.fillText(label, tx, y);
        if (it.desc) {
          const lw = c.measureText(label).width + px(1.6);
          c.fillStyle = soft; c.font = font(2.25, 400);
          const rest = colW - px(8.5) - lw;
          if (rest > px(8)) c.fillText(fit(it.desc, rest), tx + lw, y);
        }
      });
    }

    // Footer: emergency number + sources
    const fy = pagePx[1] - margin;
    const srcTop = fy - (srcLines.length - 1) * px(3) - px(0.8);
    if (o.emergency) {
      const sz = px(4.2), ex = margin, ey = srcTop - px(8.3);
      c.fillStyle = '#d6122a'; roundRect(c, ex, ey, sz, sz, px(0.8)); c.fill();
      c.save(); c.translate(ex + px(0.7), ey + px(0.7)); c.scale(px(2.8) / 24, px(2.8) / 24);
      c.strokeStyle = '#ffffff'; c.lineWidth = 2.4; c.lineJoin = 'round'; c.lineCap = 'round'; c.stroke(new Path2D(PHONE)); c.restore();
      c.fillStyle = ink; c.font = font(3, 700); c.fillText(fit(o.emergencyText, pagePx[0] - 2 * margin - px(6)), margin + px(6), ey + px(3.1));
    }
    c.fillStyle = soft; c.font = font(2.1, 400);
    srcLines.forEach((l, i) => c.fillText(l, margin, srcTop + i * px(3)));

    return { canvas: page, effectiveDpi: paper.px ? 96 : Math.round(ratio * 96), scaleN, reduced };
  } finally {
    map.remove();
    host.remove();
  }
}

// ---------- Helpers ----------

function sourcesText(o: PrintOptions, st: ReturnType<typeof useApp.getState>, layers: Record<LayerId, boolean>) {
  const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('de-DE');
  return [
    '© OpenStreetMap-Mitwirkende (ODbL), OpenMapTiles, OpenFreeMap', 'Gelände © Mapterhorn',
    o.basemap === 'satellite' ? 'Sentinel-2 cloudless © EOX' : o.basemap === 'aerial' ? 'Luftbild © Bayerische Vermessungsverwaltung, basemap.at (CC BY 4.0), swisstopo' : '',
    layers.risk || layers.avalanche ? `Lawinenbericht${st.avalanche?.date ? ` ${day(st.avalanche.date)}` : ''}: EAWS/avalanche.report, SLF` : '',
    layers.risk ? 'Lawinen-Check nach Reduktionsmethode, ersetzt keine Beurteilung vor Ort' : '',
    `Erstellt ${new Date().toLocaleDateString('de-DE')} mit firno.de · ohne Gewähr`,
  ].filter(Boolean).join(' · ');
}

/** Wrap text at " · " (at most max lines, rest truncated) */
function wrap(c: CanvasRenderingContext2D, text: string, maxW: number, max: number): string[] {
  const parts = text.split(' · ');
  const lines: string[] = [];
  let cur = '';
  for (const p of parts) {
    const next = cur ? `${cur} · ${p}` : p;
    if (c.measureText(next).width <= maxW || !cur) cur = next;
    else { lines.push(cur); cur = p; }
  }
  if (cur) lines.push(cur);
  if (lines.length > max) { const keep = lines.slice(0, max); keep[max - 1] = `${keep[max - 1]} · ${lines.slice(max).join(' · ')}`; return keep.map((l) => { let t = l; while (t.length > 1 && c.measureText(t).width > maxW) t = `${t.slice(0, -2)}…`; return t; }); }
  return lines;
}

/** lucide "phone" (24 × 24) */
const PHONE = 'M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z';

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}

/** Point on the route at distance d (m) */
function pointAt(pts: TrackPoint[], cum: number[], d: number): [number, number] {
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] < d) lo = m; else hi = m; }
  const span = cum[hi] - cum[lo], t = span > 0 ? (d - cum[lo]) / span : 0;
  return [pts[lo].lon + (pts[hi].lon - pts[lo].lon) * t, pts[lo].lat + (pts[hi].lat - pts[lo].lat) * t];
}

/** "nice" step size for axes */
function niceStep(range: number, target: number) {
  const raw = range / target;
  return [10, 20, 25, 50, 100, 200, 250, 500, 1000].find((s) => s >= raw) ?? 1000;
}

type PxFn = (mm: number) => number;
interface LegendItem { label: string; desc?: string; draw: (c: CanvasRenderingContext2D, x: number, y: number, w: number, px: PxFn) => void }

const line = (color: string, width = 0.7, dash?: number[], casing?: string) => (c: CanvasRenderingContext2D, x: number, y: number, w: number, px: PxFn) => {
  c.lineCap = dash ? 'butt' : 'round';
  if (casing) { c.strokeStyle = casing; c.lineWidth = px(width + 0.6); c.beginPath(); c.moveTo(x, y); c.lineTo(x + w, y); c.stroke(); }
  c.strokeStyle = color; c.lineWidth = px(width); c.setLineDash(dash ? dash.map(px) : []);
  c.beginPath(); c.moveTo(x, y); c.lineTo(x + w, y); c.stroke(); c.setLineDash([]);
};
const box = (fill: string, stroke?: string, dash?: number[]) => (c: CanvasRenderingContext2D, x: number, y: number, w: number, px: PxFn) => {
  c.fillStyle = fill; c.fillRect(x, y - px(1.3), w, px(2.6));
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = px(0.3); c.setLineDash(dash ? dash.map(px) : []); c.strokeRect(x, y - px(1.3), w, px(2.6)); c.setLineDash([]); }
};
const swatches = (colors: string[]) => (c: CanvasRenderingContext2D, x: number, y: number, w: number, px: PxFn) => {
  const sw = w / colors.length;
  colors.forEach((col, i) => { c.fillStyle = col; c.fillRect(x + i * sw, y - px(1.3), sw - px(0.3), px(2.6)); });
};
const dots = (colors: string[]) => (c: CanvasRenderingContext2D, x: number, y: number, w: number, px: PxFn) => {
  colors.forEach((col, i) => { const cx = x + px(1.6) + i * px(3.6); c.fillStyle = '#ffffff'; c.beginPath(); c.arc(cx, y, px(1.55), 0, Math.PI * 2); c.fill(); c.fillStyle = col; c.beginPath(); c.arc(cx, y, px(1.15), 0, Math.PI * 2); c.fill(); });
  void w;
};
const gradient = (stops: string[]) => (c: CanvasRenderingContext2D, x: number, y: number, w: number, px: PxFn) => {
  const g = c.createLinearGradient(x, 0, x + w, 0);
  stops.forEach((col, i) => g.addColorStop(i / (stops.length - 1), col));
  c.strokeStyle = g; c.lineWidth = px(1.1); c.lineCap = 'round'; c.beginPath(); c.moveTo(x, y); c.lineTo(x + w, y); c.stroke();
};

const RISK = ['#d6203c', '#f5a623'];
const SLOPE = ['#f0d600', '#f28c00', '#e8251f', '#b0168d'];
const COVER = [3, 2, 1].map((c) => `rgba(${COVER_PALETTE[c].slice(0, 3).join(',')},.55)`);
const DANGER = ['#ccff66', '#ffff00', '#ff9900', '#ff0000'];

/** Rough number of legend rows for the page layout (before the map is built). */
function estimateLegendRows(o: PrintOptions, layers: Record<LayerId, boolean>): number {
  let n = 2 + o.markerLegend.length + (o.timing?.ticks.length ? 1 : 0);
  if (layers.risk) n++;
  if (layers.slope) n++;
  if (layers.avalanche) n++;
  if (layers.forest) n++;
  if (layers.wildlife) n += 2;
  if (layers.trails) n++;
  if (layers.viaFerrata) n += 2;
  if (layers.paths) n += 2;
  if (layers.pistes) n += 3;
  if (layers.lifts) n++;
  if (layers.contours) n++;
  return n;
}

/** Legend from what is actually visible on the printed map (incl. a short explanation). */
function legendItems(o: PrintOptions, map: maplibregl.Map, state: { layers: Record<LayerId, boolean> }, hasTicks: boolean): LegendItem[] {
  const zoom = map.getZoom();
  const visible = (id: string) => {
    const l = map.getLayer(id);
    return !!l && map.getLayoutProperty(id, 'visibility') !== 'none' && zoom >= (l.minzoom ?? 0) && zoom < (l.maxzoom ?? 24);
  };
  /** Vector layer: only if something of it is actually visible in the viewport */
  const rendered = (...ids: string[]) => {
    const ls = ids.filter(visible);
    return ls.length > 0 && map.queryRenderedFeatures({ layers: ls }).length > 0;
  };
  const items: LegendItem[] = [];
  const t = o.timing;
  if (o.graded) items.push({ label: 'Route', desc: 'Farbe = Steigung', draw: gradient(['#2a9d8f', '#57c08d', '#e3c25b', '#f19a4a', '#e0533d']) });
  else items.push({ label: t?.predicted ? 'Geplante Route' : 'Route', desc: t?.predicted && t.start != null ? `Start ${clock(t.start)} Uhr` : undefined, draw: line(o.color, 1.1, undefined, '#ffffff') });
  items.push({ label: 'Start / Ziel', draw: dots(['#2f9e44', '#e03131']) });
  if (hasTicks) items.push({ label: 'Uhrzeit', desc: t?.predicted ? 'laut Gehzeit-Prognose' : 'laut Aufzeichnung', draw: dots(['#0d9488']) });
  for (const m of o.markerLegend) items.push({ label: m.label, draw: dots([m.color]) });
  if (state.layers.risk && visible('risk')) items.push({ label: 'Lawinen-Check', desc: 'meiden · Grenzbereich', draw: swatches(RISK) });
  if (state.layers.slope && visible('slope')) items.push({ label: 'Hangneigung', desc: '30° · 35° · 40° · 45°+', draw: swatches(SLOPE) });
  if (rendered('aval-fill')) items.push({ label: 'Lawinengefahr', desc: 'Stufe 1–4 der Region', draw: swatches(DANGER) });
  if (state.layers.forest && visible('forest-cover')) items.push({ label: 'Wald', desc: 'dicht · licht · Latschen', draw: swatches(COVER) });
  else if (rendered('forest-fill')) items.push({ label: 'Wald', draw: box('rgba(47,125,79,.32)', 'rgba(29,94,56,.6)') });
  if (rendered('wildlife-line', 'wildlife-fill')) items.push({ label: 'Wildschutzgebiet', desc: 'Wege nicht verlassen', draw: box('rgba(214,51,108,.08)', '#d6336c', [1, 0.7]) });
  if (rendered('nature-line')) items.push({ label: 'Naturschutzgebiet', draw: line('#2f9e44', 0.45, [1.3, 0.7]) });
  if (rendered('trails-line')) items.push({ label: 'Markierter Wanderweg', draw: (c, x, y, w, px) => { line('#8b2fc9', 0.7)(c, x, y - px(0.7), w, px); line('#be185d', 0.7)(c, x, y + px(0.7), w, px); } });
  if (rendered('via-ferrata-line')) {
    const ks = new Set(map.queryRenderedFeatures({ layers: ['via-ferrata-line'] }).map((f) => f.properties?.k));
    if (ks.has('vf')) items.push({ label: 'Klettersteig', desc: 'Ausrüstung nötig', draw: (c, x, y, w, px) => { line('#16191c', 0.5)(c, x, y, w, px); c.strokeStyle = '#16191c'; c.lineWidth = px(0.35); for (const cx of [x + w * 0.3, x + w * 0.7]) { c.beginPath(); c.moveTo(cx - px(0.8), y - px(0.8)); c.lineTo(cx + px(0.8), y + px(0.8)); c.moveTo(cx + px(0.8), y - px(0.8)); c.lineTo(cx - px(0.8), y + px(0.8)); c.stroke(); } } });
    if (ks.has('rope')) items.push({ label: 'Gesicherter Steig', desc: 'Drahtseil, Leitern', draw: (c, x, y, w, px) => { line('#16191c', 0.5)(c, x, y, w, px); c.strokeStyle = '#16191c'; c.lineWidth = px(0.35); for (const cx of [x + w * 0.3, x + w * 0.7]) { c.beginPath(); c.moveTo(cx, y - px(0.9)); c.lineTo(cx, y + px(0.9)); c.stroke(); } } });
  }
  if (rendered('via-ferrata-alpine')) items.push({ label: 'Alpinweg', desc: 'SAC T4–T6', draw: line('#1971c2', 0.45, [1.1, 0.7]) });
  if (rendered('path')) items.push({ label: 'Pfad / Steig', draw: line('#7b4f2c', 0.4, [0.8, 0.55]) });
  if (rendered('track')) items.push({ label: 'Fahrweg / Forstweg', draw: line('#8a7f73', 0.45, [1.6, 0.6]) });
  if (rendered('pistes-down')) items.push({ label: 'Skipiste', desc: 'blau · rot · schwarz', draw: (c, x, y, w, px) => { const s = w / 3; line('#1c7ed6', 0.7)(c, x, y, s - px(0.4), px); line('#e03131', 0.7)(c, x + s, y, s - px(0.4), px); line('#212529', 0.7)(c, x + 2 * s, y, s - px(0.4), px); } });
  if (rendered('pistes-nordic')) items.push({ label: 'Loipe', draw: line('#6741d9', 0.55, [1.2, 0.65]) });
  if (rendered('pistes-skitour', 'pistes-hike')) items.push({ label: 'Skitour / Winterwanderweg', draw: (c, x, y, w, px) => { line('#e8590c', 0.55, [0.65, 0.65])(c, x, y - px(0.6), w, px); line('#c2255c', 0.55)(c, x, y + px(0.7), w, px); } });
  if (rendered('aerialway')) items.push({ label: 'Lift / Bergbahn', draw: line('#1f2328', 0.45, [2.4, 0.4]) });
  if (rendered('contour-pre', 'contour-index-pre', 'contour', 'contour-index')) items.push({ label: 'Höhenlinien', desc: 'Zählkurven beschriftet', draw: (c, x, y, w, px) => { line('#b39f8a', 0.25)(c, x, y - px(0.7), w, px); line('#9a8268', 0.45)(c, x, y + px(0.7), w, px); } });
  return items;
}

interface Box { x: number; y: number; w: number; h: number }
interface Ink { px: PxFn; font: (s: number, w?: number) => string; ink: string; soft: string; faint: string; plan: string; stops: [number, number][] | null }

/** Elevation profile with times (as in the app: plan color or gradient coloring, dashed hour marks). */
function drawProfile(c: CanvasRenderingContext2D, o: PrintOptions, cum: number[], total: number, b: Box, k: Ink) {
  const { px, font, soft, faint, plan, stops } = k;
  const ele = smoothElevation(o.points, cum);
  const vals = ele.filter((e): e is number => e != null);
  if (vals.length < 2 || total <= 0) return;
  const ticks = o.timing?.ticks ?? [];
  const topPad = px(ticks.length ? 5.2 : 2.5), botPad = px(5);
  const left = b.x + px(11), w = b.w - px(11), top = b.y + topPad, h = b.h - topPad - botPad;
  let mn = Math.min(...vals), mxE = Math.max(...vals);
  const step = niceStep(Math.max(80, mxE - mn), 3);
  mn = Math.floor((mn - step * 0.15) / step) * step; mxE = Math.ceil((mxE + step * 0.15) / step) * step;
  const X = (d: number) => left + (d / total) * w, Y = (e: number) => top + (1 - (e - mn) / (mxE - mn)) * h;

  // Grid + elevation axis
  c.lineWidth = px(0.2); c.font = font(2.3, 500); c.textAlign = 'right'; c.textBaseline = 'middle';
  for (let e = mn; e <= mxE + 0.1; e += step) {
    c.strokeStyle = e === mn ? '#c9ced4' : '#eceef1'; c.beginPath(); c.moveTo(left, Y(e)); c.lineTo(left + w, Y(e)); c.stroke();
    c.fillStyle = soft; c.fillText(`${e.toLocaleString('de-DE')} m`, left - px(1.4), Y(e));
  }
  // Distance axis
  c.textAlign = 'center'; c.textBaseline = 'alphabetic';
  const kmStep = total > 40000 ? 10000 : total > 20000 ? 5000 : total > 8000 ? 2000 : total > 3000 ? 1000 : 500;
  for (let d = 0; d <= total + 1; d += kmStep) { c.fillStyle = soft; c.fillText(`${(d / 1000).toLocaleString('de-DE')} km`, X(d), top + h + px(3.8)); }

  // Area + line
  const every = Math.max(1, Math.floor(o.points.length / 1500));
  const path = new Path2D();
  let first = true;
  for (let i = 0; i < o.points.length; i += every) { const e = ele[i]; if (e == null) continue; if (first) { path.moveTo(X(cum[i]), Y(e)); first = false; } else path.lineTo(X(cum[i]), Y(e)); }
  const lastE = ele[ele.length - 1] ?? vals[vals.length - 1];
  path.lineTo(X(total), Y(lastE));
  const area = new Path2D(path); area.lineTo(X(total), top + h); area.lineTo(X(0), top + h); area.closePath();
  if (stops) {
    const g = c.createLinearGradient(left, 0, left + w, 0);
    for (const [t, gr] of stops) g.addColorStop(t, slopeColor(gr));
    c.save(); c.globalAlpha = 0.28; c.fillStyle = g; c.fill(area); c.restore();
    c.strokeStyle = g; c.lineWidth = px(0.65);
  } else {
    const g = c.createLinearGradient(0, top, 0, top + h);
    g.addColorStop(0, hexA(o.color, 0.35)); g.addColorStop(1, hexA(o.color, 0.05));
    c.fillStyle = g; c.fill(area);
    c.strokeStyle = o.color; c.lineWidth = px(0.55);
  }
  c.lineJoin = 'round'; c.stroke(path);

  // Markers
  for (const m of o.profileMarkers) {
    const i = cum.findIndex((x) => x >= m.d); const e = ele[i < 0 ? ele.length - 1 : i];
    if (e == null) continue;
    c.fillStyle = '#ffffff'; c.beginPath(); c.arc(X(m.d), Y(e), px(1.3), 0, Math.PI * 2); c.fill();
    c.fillStyle = m.color; c.beginPath(); c.arc(X(m.d), Y(e), px(0.95), 0, Math.PI * 2); c.fill();
  }

  // Times: dashed hour lines labeled at the top (as in the app)
  if (ticks.length) {
    c.font = font(2.3, 700); c.textAlign = 'center'; c.fillStyle = plan; c.strokeStyle = hexA(plan, 0.7); c.lineWidth = px(0.25);
    let lastX = -Infinity;
    for (const t of ticks) {
      const x = X(t.d);
      c.setLineDash([px(0.8), px(0.8)]); c.beginPath(); c.moveTo(x, top - px(0.6)); c.lineTo(x, top + h); c.stroke(); c.setLineDash([]);
      if (x - lastX > px(9)) { c.fillText(t.label, x, top - px(1.6)); lastX = x; }
    }
    // Arrival at the end, if there is room
    const end = o.timing?.end;
    if (end != null) {
      c.font = font(2.2, 600);
      const txt = `Ziel ${o.timing?.predicted ? 'ca. ' : ''}${clock(end)}`, tw = c.measureText(txt).width;
      if (X(total) - tw - lastX > px(7)) { c.textAlign = 'right'; c.fillStyle = faint; c.fillText(txt, X(total), top - px(1.6)); }
    }
  }
  c.textAlign = 'left'; c.textBaseline = 'alphabetic';
}

const hexA = (hex: string, a: number) => {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgba(${v[0]},${v[1]},${v[2]},${a})`;
};

export async function canvasToPdf(canvas: HTMLCanvasElement, paper: PaperId): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const p = PAPERS.find((x) => x.id === paper)!;
  const [w, h] = p.mm ?? [p.px![0] * 0.2646, p.px![1] * 0.2646];
  const pdf = new jsPDF({ orientation: w > h ? 'landscape' : 'portrait', unit: 'mm', format: [w, h], compress: true });
  pdf.setProperties({ title: 'firno Tourenkarte', creator: 'firno (firno.de)' });
  pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, w, h, undefined, 'FAST');
  return pdf.output('blob');
}
