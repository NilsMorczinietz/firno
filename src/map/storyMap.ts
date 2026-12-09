// Map background for the share image (src/lib/storyCard.ts): an invisible map at story resolution showing the
// route's area – winter map with hillshade and contours, or satellite imagery – with the route fitted into the free
// space between the signature and the text block. Returns the image and the route projected into its pixels; the
// route itself is drawn by the story card (same look on every background).

import maplibregl from 'maplibre-gl';
import { buildStyle } from './style';
import { addIcons } from './icons';
import { getContourUrl, layerOn } from './controller';
import { useApp, type Basemap, type LayerId } from '../store/app';

export interface StoryMapResult { image: HTMLCanvasElement; route: [number, number][]; peak: [number, number] | null }

const LAYERS: Partial<Record<LayerId, boolean>> = { hillshade: true, contours: true, peaks: true, places: true, paths: true, roads: true, lakes: true, water: true };

export async function renderStoryMap(o: { width: number; height: number; basemap: Basemap; route: [number, number][]; peak: [number, number] | null; box: [number, number, number, number]; signal?: AbortSignal }): Promise<StoryMapResult> {
  const ratio = 2; // labels and lines at a size that reads well on a phone screen
  const cssW = Math.round(o.width / ratio), cssH = Math.round(o.height / ratio);
  const st = useApp.getState();
  const layers = Object.fromEntries(Object.keys(st.layers).map((k) => [k, !!LAYERS[k as LayerId]])) as Record<LayerId, boolean>;
  const state = { ...st, basemap: o.basemap, layers };
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${cssW}px;height:${cssH}px;pointer-events:none;`;
  document.body.appendChild(host);
  let lo0 = Infinity, lo1 = -Infinity, la0 = Infinity, la1 = -Infinity;
  for (const [lon, lat] of o.route) { lo0 = Math.min(lo0, lon); lo1 = Math.max(lo1, lon); la0 = Math.min(la0, lat); la1 = Math.max(la1, lat); }
  // Only the layers the image shows, and only their sources – the app's data overlays (avalanche regions, tracks,
  // markers …) would otherwise load and parse for nothing.
  const style = buildStyle({ theme: o.basemap === 'dark' ? 'dark' : 'light', basemap: o.basemap, contourUrl: getContourUrl() });
  style.layers = style.layers.filter((l) => {
    const md = (l as { metadata?: { g?: LayerId; b?: string } }).metadata;
    return layerOn(md, state) && (!md?.g || !!LAYERS[md.g]);
  }).map((l) => ({ ...l, layout: { ...(l.layout ?? {}), visibility: 'visible' } }) as typeof l);
  const used = new Set(style.layers.map((l) => (l as { source?: string }).source).filter(Boolean));
  if (style.terrain) used.add(style.terrain.source);
  style.sources = Object.fromEntries(Object.entries(style.sources).filter(([id]) => used.has(id)));
  // Route fitted into the free space between signature and text block right from the start – no tiles for a
  // throwaway first view
  const [bx0, by0, bx1, by1] = o.box.map((v) => v / ratio);
  const map = new maplibregl.Map({
    container: host, style,
    interactive: false, attributionControl: false, pixelRatio: ratio, fadeDuration: 0,
    canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
    bounds: [[lo0, la0], [lo1, la1]], fitBoundsOptions: { padding: { left: bx0 + 20, top: by0 + 20, right: cssW - bx1 + 20, bottom: cssH - by1 + 20 }, maxZoom: 15.5 },
  });
  map.on('styleimagemissing', (e: { id: string }) => addIcons(map, e.id));
  // Waits end early when the caller no longer needs the image (other background chosen, dialog closed)
  const aborted = new Promise<never>((_, rej) => {
    const stop = () => rej(new DOMException('Aborted', 'AbortError'));
    if (o.signal?.aborted) stop(); else o.signal?.addEventListener('abort', stop, { once: true });
  });
  aborted.catch(() => {});
  const wait = (p: Promise<void>) => Promise.race([p, aborted]);
  try {
    // Done when everything is drawn (idle); on slow or failing tile servers after 25 s with what is there
    await wait(new Promise<void>((res, rej) => {
      map.once('idle', () => res());
      map.on('error', (e) => { const ev = e as { sourceId?: string; tile?: unknown }; if (!map.loaded() && !ev.sourceId && !ev.tile) rej(e.error); });
      setTimeout(res, 25000);
    }));
    await wait(new Promise((r) => setTimeout(r, 200)));
    // Labels only around the route: a second frame without symbol layers (tiles are cached, so it is quick) forms
    // the base; the labelled frame is blended in over the route band, fading out towards signature and text.
    const labelled = document.createElement('canvas');
    labelled.width = o.width; labelled.height = o.height;
    const lc = labelled.getContext('2d')!;
    lc.drawImage(map.getCanvas(), 0, 0, o.width, o.height);
    for (const l of map.getStyle().layers) if (l.type === 'symbol') map.setLayoutProperty(l.id, 'visibility', 'none');
    await wait(new Promise<void>((res) => { map.once('idle', () => res()); setTimeout(res, 5000); }));
    const image = document.createElement('canvas');
    image.width = o.width; image.height = o.height;
    const ctx = image.getContext('2d')!;
    ctx.drawImage(map.getCanvas(), 0, 0, o.width, o.height);
    const y0 = o.box[1], y1 = o.box[3] + 20, h = y1 - y0;
    const g = lc.createLinearGradient(0, y0, 0, y1);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(Math.min(0.4, 90 / h), '#000'); g.addColorStop(Math.max(0.6, 1 - 60 / h), '#000'); g.addColorStop(1, 'rgba(0,0,0,0)');
    lc.globalCompositeOperation = 'destination-in';
    lc.fillStyle = g; lc.fillRect(0, 0, o.width, o.height);
    ctx.drawImage(labelled, 0, 0);
    const proj = (p: [number, number]): [number, number] => { const q = map.project(p); return [q.x * ratio, q.y * ratio]; };
    return { image, route: o.route.map(proj), peak: o.peak ? proj(o.peak) : null };
  } finally {
    map.remove();
    host.remove();
  }
}
