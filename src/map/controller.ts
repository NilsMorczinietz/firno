// Connects the app state to the MapLibre map (one map instance for the whole app).
import { COVER_Z, type Ground } from '../lib/forest';
import type { AlphaBeta } from '../lib/runout';
import { demBytes } from '../lib/demFetch';
import { preconnect } from '../lib/intent';
import maplibregl, { type Map as MLMap, type GeoJSONSource, type MapMouseEvent, type ExpressionSpecification } from 'maplibre-gl';
import { sheetVisible } from '../lib/sheet';
import mlcontour from 'maplibre-contour';
import { buildStyle, DEM_TILES, CORE_BOUNDS, CONTOUR_PRE_MAXZOOM, WILDLIFE_FILTER, BLANK_PNG } from './style';
import { addIcons } from './icons';
import { useApp, savedView, saveView, type LayerId } from '../store/app';
import { decodeTrack } from '../lib/codec';
import { cumulativeDistance, pointAtDistance, nearestAlong, pointInGeometry, haversine, type TrackPoint } from '../lib/geo';
import { sunPosition } from '../lib/sun';
import { DANGER, avalancheRegions, bulletinFor, isExpired } from '../services/avalanche';
import { riskParams, type RiskParams } from '../lib/risk';
import { SAT_MODES, satTiles, satDates, bestDate, type SatDate } from '../services/satellite';
import { wxImageUrl, defaultTime, OVERVIEW, SHARP_FROM, type WxLayer } from '../services/dwdmaps';
import { wxCaps, overviewUrl } from '../services/wxClient';
import { loadIncidents, loadProfiles, type Incident, type SnowProfile } from '../services/observations';
import { incidentPopup, profilePopup, webcamPopup, avalanchePopup } from './popups';
import { avFeaturesIn } from '../services/avalancheData';
import { emergencyData, EMERGENCY_KINDS, type EmergencyKind } from '../services/places';
import { snowStations, forecastAt } from '../services/weather';
import { elevationAt } from '../lib/dem';
import { MARKER_TYPES } from '../services/db';
import { planPoints, addWaypoint, moveWaypoint, removeWaypoint, setLegFree, insertWaypoint } from '../services/planner';
import { friendlyError, getJSON } from '../lib/net';
import { slopeStops, slopeColor } from '../lib/slope';
import { toast } from '../store/app';
import { LOOK_LINKS, type LookTarget } from '../lib/lookAt';
import { initialUrl } from '../lib/urlState';
import SlopeWorker from '../workers/slope.worker.ts?worker';
import OrthoWorker from '../workers/ortho.worker.ts?worker';

let map: MLMap | null = null;
let contourUrl: string | null = null;
const data = new Map<string, GeoJSON.FeatureCollection>();
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
let wpMarkers: maplibregl.Marker[] = [];
let popup: maplibregl.Popup | null = null;

export const getMap = () => map;
export const getContourUrl = () => contourUrl;
export const snapshotData = () => new Map(data);

const busy = (ids: LayerId[], v: boolean) => useApp.getState().setLayerLoading(ids, v);

// ---------- Protocols (once) ----------
let protocolsReady = false;
let resolveProtocols: () => void = () => {};
const protocolsSet = new Promise<void>((r) => { resolveProtocols = r; });
/** Waits (max. 15 s) until the map has registered its protocols and worker pool – point queries from a place opened via
 *  the URL arrive before that. */
async function protocols(): Promise<boolean> {
  if (!protocolsReady) await Promise.race([protocolsSet, new Promise((r) => setTimeout(r, 15000))]);
  return protocolsReady;
}
let pool: Worker[] = [];
let seq = 0;
const pending = new Map<number, { res: (b: unknown) => void; rej: (e: Error) => void }>();
/** Last avalanche-check configuration – handed to workers that start later. */
let riskConfig: unknown[] | null = null;
/** Slope/avalanche-check workers, started on first use (the layers only draw from zoom 11 – no reason to start
 *  up to 3 workers with the map). */
function workers(): Worker[] {
  if (pool.length) return pool;
  pool = Array.from({ length: Math.min(3, Math.max(1, (navigator.hardwareConcurrency ?? 4) - 2)) }, () => new SlopeWorker());
  for (const w of pool) {
    w.onmessage = (e: MessageEvent<{ id: number; buf?: ArrayBuffer; data?: unknown; error?: string; type?: string; z?: number; x?: number; y?: number }>) => {
      // a worker asks for an elevation tile: served from the shared broker (a copy per worker, the original stays cached)
      if (e.data.type === 'dem-req') {
        const { id, z, x, y } = e.data;
        void demBytes(z!, x!, y!).then((b) => { const buf = b ? b.slice(0) : null; w.postMessage({ type: 'dem-res', id, buf }, buf ? [buf] : []); });
        return;
      }
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.buf) p.res(e.data.buf);
      else if (e.data.data !== undefined) p.res(e.data.data);
      else p.rej(new Error(e.data.error ?? 'Slope computation failed'));
    };
    if (riskConfig) w.postMessage({ type: 'config', regions: riskConfig });
  }
  return pool;
}
const workerFor = (z: number, x: number, y: number) => { const ws = workers(); return ws[Math.abs((x * 73856093) ^ (y * 19349663) ^ z) % ws.length]; };

export interface RunoutHit { cls: 1 | 2; slope: number; aspect: number; ele: number; dist: number; drop: number; ab?: AlphaBeta }
/** Are the points in the runout zone of a critical slope? (null = no, or no bulletin)
 *  Without `params` today's bulletin of each region counts; with `params` (e.g. the bulletin for a planned day) that one everywhere. */
export async function runoutAt(pts: { lat: number; lon: number }[], params?: RiskParams, opts: { ab?: boolean } = {}): Promise<(RunoutHit | null)[]> {
  if (!pts.length || !(await protocols())) return pts.map(() => null);
  if (!params) await riskReady;
  const key = params ? JSON.stringify(params) : undefined;
  // group per tile (z12) and send to the responsible worker
  const groups = new Map<string, { w: Worker; idx: number[] }>();
  pts.forEach((p, i) => {
    const n = 4096, gx = Math.floor(((p.lon + 180) / 360) * n);
    const s = Math.sin((p.lat * Math.PI) / 180), gy = Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n);
    const key = `${gx}/${gy}`;
    if (!groups.has(key)) groups.set(key, { w: workerFor(12, gx, gy), idx: [] });
    groups.get(key)!.idx.push(i);
  });
  const out: (RunoutHit | null)[] = pts.map(() => null);
  await Promise.all([...groups.values()].map(({ w, idx }) => new Promise<void>((res, rej) => {
    const id = ++seq;
    pending.set(id, { res: (d) => { (d as (RunoutHit | null)[]).forEach((h, k) => { out[idx[k]] = h; }); res(); }, rej });
    w.postMessage({ type: 'runout-pts', id, pts: idx.map((i) => [pts[i].lat, pts[i].lon]), params, key, ab: opts.ab });
  })));
  return out;
}
/** Bulletin-independent avalanche terrain at the points: release area (`rel` 2 open, 1 in forest) or runout of an open
 *  30–60° slope (cls 2 = α 28°, 1 = α 22°), with the release cell. null = no avalanche terrain known there. */
export async function terrainAt(pts: { lat: number; lon: number }[], opts: { ab?: boolean } = {}): Promise<(RunoutHit & { rel?: number } | null)[]> {
  if (!pts.length || !(await protocols())) return pts.map(() => null);
  const groups = new Map<string, { w: Worker; idx: number[] }>();
  pts.forEach((p, i) => {
    const n = 4096, gx = Math.floor(((p.lon + 180) / 360) * n);
    const s = Math.sin((p.lat * Math.PI) / 180), gy = Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n);
    const key = `${gx}/${gy}`;
    if (!groups.has(key)) groups.set(key, { w: workerFor(12, gx, gy), idx: [] });
    groups.get(key)!.idx.push(i);
  });
  const out: (RunoutHit & { rel?: number } | null)[] = pts.map(() => null);
  await Promise.all([...groups.values()].map(({ w, idx }) => new Promise<void>((res, rej) => {
    const id = ++seq;
    pending.set(id, { res: (d) => { (d as (RunoutHit | null)[]).forEach((h, k) => { out[idx[k]] = h; }); res(); }, rej });
    w.postMessage({ type: 'runout-pts', id, pts: idx.map((i) => [pts[i].lat, pts[i].lon]), terrain: true, ab: opts.ab });
  })));
  return out;
}
/** Vegetation at a point: class 0 open · 1 dwarf pine / low woody plants · 2 open forest · 3 dense forest;
 *  `osm`: from OpenStreetMap (outside the canopy height map – then only 0 or 3, density unknown). */
export interface Cover { cls: 0 | 1 | 2 | 3; osm: boolean }
/** Vegetation per point (canopy height map, OpenStreetMap where missing). null entries: unknown (no map yet / data missing). */
export async function coverAt(pts: { lat: number; lon: number }[]): Promise<(Cover | null)[]> {
  if (!pts.length || !(await protocols())) return pts.map(() => null);
  const groups = new Map<string, number[]>();
  pts.forEach((p, i) => {
    const n = 16384, gx = Math.floor(((p.lon + 180) / 360) * n);
    const s = Math.sin((p.lat * Math.PI) / 180), gy = Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n);
    const k = `${gx}/${gy}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(i);
  });
  const out: (Cover | null)[] = pts.map(() => null);
  const ws = workers();
  let rr = 0;
  await Promise.all([...groups.values()].map((idx) => new Promise<void>((res) => {
    const id = ++seq;
    pending.set(id, { res: (d) => { (d as [number, number][]).forEach(([cls, src], k) => { out[idx[k]] = { cls: cls as Cover['cls'], osm: src === 1 }; }); res(); }, rej: () => res() });
    ws[rr++ % ws.length].postMessage({ type: 'forest-pts', id, pts: idx.map((i) => [pts[i].lat, pts[i].lon]) });
  })));
  return out;
}
/** Surface per point from OpenStreetMap landcover (meadow, rock, scree, scrub, glacier …); null: nothing mapped / unknown. */
export async function groundAt(pts: { lat: number; lon: number }[]): Promise<(Ground | null)[]> {
  if (!pts.length || !(await protocols())) return pts.map(() => null);
  const groups = new Map<string, number[]>();
  pts.forEach((p, i) => {
    const n = 16384, gx = Math.floor(((p.lon + 180) / 360) * n);
    const s = Math.sin((p.lat * Math.PI) / 180), gy = Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n);
    const k = `${gx}/${gy}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(i);
  });
  const out: (Ground | null)[] = pts.map(() => null);
  const ws = workers();
  let rr = 0;
  await Promise.all([...groups.values()].map((idx) => new Promise<void>((res) => {
    const id = ++seq;
    pending.set(id, { res: (d) => { (d as (Ground | null)[]).forEach((g, k) => { out[idx[k]] = g; }); res(); }, rej: () => res() });
    ws[rr++ % ws.length].postMessage({ type: 'ground-pts', id, pts: idx.map((i) => [pts[i].lat, pts[i].lon]) });
  })));
  return out;
}
/** Are the points inside dense forest (the only vegetation the avalanche check counts as protection)? null: unknown. */
export async function forestAt(pts: { lat: number; lon: number }[]): Promise<(boolean | null)[]> {
  return (await coverAt(pts)).map((c) => (c ? c.cls === 3 : null));
}
let riskVersion = 0;
let riskConfigured = false;
let resolveRisk: () => void = () => {};
const riskReady = new Promise<void>((r) => { resolveRisk = r; });
/** 1 × 1 px transparent – "no tile" for raster sources. */
const EMPTY_PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQI12NgAAIAAAUAAeImBZsAAAAASUVORK5CYII='), (c) => c.charCodeAt(0)).buffer;
let orthoPool: Worker[] | null = null;
let orthoSeq = 0, orthoRR = 0;
const orthoPending = new Map<number, (r: { data: ArrayBuffer }) => void>();
/** National/state aerial imagery: ortho://<URL without https://> – white areas outside the territory become transparent (ortho.worker.ts). */
function orthoProtocol(params: { url: string }) {
  orthoPool ??= Array.from({ length: 2 }, () => {
    const w = new OrthoWorker();
    w.onmessage = (e: MessageEvent<{ id: number; buf?: ArrayBuffer; empty?: boolean; error?: string }>) => {
      const done = orthoPending.get(e.data.id);
      if (!done) return;
      orthoPending.delete(e.data.id);
      done({ data: e.data.buf ?? EMPTY_PNG.slice(0) });
    };
    return w;
  });
  const id = ++orthoSeq;
  return new Promise<{ data: ArrayBuffer }>((res) => {
    orthoPending.set(id, res);
    orthoPool![orthoRR++ % orthoPool!.length].postMessage({ id, url: 'https://' + params.url.slice('ortho://'.length) });
  });
}

function setupProtocols() {
  if (protocolsReady) return;
  protocolsReady = true;
  resolveProtocols();
  // Elevation tiles for hillshade and 3D terrain: shared with the workers, one download per tile (lib/demFetch.ts)
  maplibregl.addProtocol('demtile', async (params) => {
    const [z, x, y] = params.url.slice('demtile://'.length).split('/').map(Number);
    const buf = await demBytes(z, x, y);
    if (!buf) throw new Error('404 elevation tile');
    return { data: buf.slice(0) }; // MapLibre transfers the buffer – keep the shared one intact
  });
  maplibregl.addProtocol('ortho', orthoProtocol);
  maplibregl.addProtocol('ext', extProtocol);
  maplibregl.addProtocol('cover', coverProtocol);
  // Slope angle in the worker pool (started on the first tile)
  let rr = 0;
  maplibregl.addProtocol('slope', (params) => {
    const [z, x, y] = params.url.replace('slope://', '').split('/').map(Number);
    const id = ++seq;
    return new Promise((res, rej) => {
      pending.set(id, { res: (buf) => res({ data: buf as ArrayBuffer }), rej });
      const ws = workers();
      ws[rr++ % ws.length].postMessage({ id, z, x, y });
    });
  });
  // Avalanche check: risk://v{version}/{z}/{x}/{y} – version changes with the avalanche bulletin
  maplibregl.addProtocol('risk', (params) => {
    const [, z, x, y] = params.url.replace('risk://', '').split('/');
    const id = ++seq;
    // only compute once the avalanche bulletin has been handed to the workers
    return riskReady.then(() => new Promise((res, rej) => {
      pending.set(id, { res: (buf) => res({ data: buf as ArrayBuffer }), rej });
      // Same runout window (parent tile at z12) → same worker, so that its cache is hit
      const zn = Number(z), zr = Math.min(zn, 12);
      workerFor(zr, Number(x) >> (zn - zr), Number(y) >> (zn - zr)).postMessage({ id, mode: 'risk', z: zn, x: Number(x), y: Number(y) });
    }));
  });
  // Avalanche terrain independent of the bulletin: avterrain://{z}/{x}/{y} (same worker as the z12 window)
  maplibregl.addProtocol('avterrain', (params) => {
    const [z, x, y] = params.url.replace('avterrain://', '').split('/').map(Number);
    const id = ++seq;
    return new Promise((res, rej) => {
      pending.set(id, { res: (buf) => res({ data: buf as ArrayBuffer }), rej });
      const zr = Math.min(z, 12);
      workerFor(zr, x >> (z - zr), y >> (z - zr)).postMessage({ id, mode: 'terrain', z, x, y });
    });
  });
  // Contour lines from the elevation model (maplibre-contour)
  try {
    const dem = new mlcontour.DemSource({ url: DEM_TILES[0], encoding: 'terrarium', maxzoom: 13, worker: true, cacheSize: 60 });
    // In the core area, contour lines up to z13 come from the server as prebuilt tiles (scripts/build-contours.mjs) –
    // there the on-device computation returns empty tiles and loads no elevation model.
    dem.setupMaplibre({
      addProtocol: (id, fn) => maplibregl.addProtocol(id, id !== dem.contourProtocolId ? fn as never : (params, abort) => {
        const [z, x, y] = params.url.slice(params.url.indexOf('://') + 3).split(/[/?]/).map(Number);
        if (z < CONTOUR_PRE_MAXZOOM && tileInCore(z, x, y)) return Promise.resolve({ data: new ArrayBuffer(0) });
        return (fn as unknown as maplibregl.AddProtocolAction)(params, abort);
      }),
    });
    contourUrl = dem.contourProtocolUrl({
      thresholds: { 10: [200, 1000], 11: [100, 500], 12: [50, 250], 13: [20, 100], 14: [20, 100], 15: [10, 50] },
      elevationKey: 'ele', levelKey: 'level', contourLayer: 'contours', overzoom: 1,
    });
  } catch {
    contourUrl = null;
  }
}

/** Is the tile entirely inside the core area (where we have our own, nicer data)? */
function tileInsideCore(z: number, x: number, y: number) {
  const n = 2 ** z;
  const lon = (tx: number) => (tx / n) * 360 - 180;
  const lat = (ty: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n))) * 180) / Math.PI;
  const [w, s, e, nn] = CORE_BOUNDS;
  return lon(x) >= w && lon(x + 1) <= e && lat(y) <= nn && lat(y + 1) >= s;
}

/** Third-party raster tiles only outside the core area: ext://<URL without https://, ending in /{z}/{x}/{y}.png>.
 *  This way Waymarked Trails and OpenSnowMap complement our own hiking trail and piste data across Austria and Switzerland. */
async function extProtocol(params: { url: string }, abort: AbortController) {
  const url = 'https://' + params.url.slice('ext://'.length);
  const m = /\/(\d+)\/(\d+)\/(\d+)\.\w+$/.exec(url);
  if (m && tileInsideCore(+m[1], +m[2], +m[3])) return { data: EMPTY_PNG.slice(0) };
  const res = await fetch(url, { signal: abort.signal });
  if (!res.ok) return { data: EMPTY_PNG.slice(0) };
  return { data: await res.arrayBuffer() };
}

/** Forest density tiles (public/data/forest, scripts/build-forest.mjs): cover://{z}/{x}/{y}. Only files listed in the
 *  index (z11) and their overview parents (z9, z10) are requested – a missing file would be answered with index.html.
 *  Above z11 the worker magnifies the z11 class tile with crisp edges (same worker per z11 tile, so its cache is hit). */
let coverTiles: Promise<Set<string>> | null = null;
async function coverProtocol(params: { url: string }, abort: AbortController) {
  const [z, x, y] = params.url.slice('cover://'.length).split('/').map(Number);
  if (z > 11) {
    const id = ++seq;
    return new Promise<{ data: ArrayBuffer }>((res, rej) => {
      pending.set(id, { res: (buf) => res({ data: buf as ArrayBuffer }), rej });
      workerFor(11, x >> (z - 11), y >> (z - 11)).postMessage({ id, mode: 'cover', z, x, y });
    });
  }
  coverTiles ??= fetch('/data/forest/index.json').then((r) => (r.ok ? r.json() : null)).then((j: { zoom: number; tiles: string[] } | null) => {
    const set = new Set<string>();
    for (const t of j?.tiles ?? []) {
      const [tx, ty] = t.split('/').map(Number);
      for (let zz = j!.zoom; zz >= 9; zz--) set.add(`${zz}/${tx >> (j!.zoom - zz)}/${ty >> (j!.zoom - zz)}`);
    }
    return set;
  }).catch(() => { coverTiles = null; return new Set<string>(); });
  if (!(await coverTiles).has(`${z}/${x}/${y}`)) return { data: EMPTY_PNG.slice(0) };
  const res = await fetch(`/data/forest/${z}/${x}/${y}.png`, { signal: abort.signal });
  return { data: res.ok && res.headers.get('content-type')?.startsWith('image/') ? await res.arrayBuffer() : EMPTY_PNG.slice(0) };
}

/** Is the tile (fully or partly) inside the core area? Same boundary as the precomputed tiles. */
function tileInCore(z: number, x: number, y: number) {
  const n = 2 ** z;
  const tx = (lon: number) => Math.floor(((lon + 180) / 360) * n);
  const ty = (lat: number) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n); };
  const [w, s, e, nn] = CORE_BOUNDS;
  return x >= tx(w) && x <= tx(e) && y >= ty(nn) && y <= ty(s);
}

let styleReady = false;

/** Should a layer be visible according to the app state? */
export function layerOn(md: { g?: LayerId; b?: string } | undefined, s = useApp.getState()): boolean {
  if (!md) return true;
  const raster = s.basemap === 'satellite' || s.basemap === 'aerial';
  let on = true;
  if (md.g) on = !!s.layers[md.g];
  if (md.b === 'vector') on = on && !raster;
  if (md.b === 'satellite') on = s.basemap === 'satellite';
  if (md.b === 'aerial') on = s.basemap === 'aerial';
  if (md.g === 'avalanche') on = on && !!s.avalanche;
  if (md.g === 'satNow') on = on && !!s.sat.date && (md.b !== 'sat2' || SAT_MODES[s.sat.mode].layers.length > 1);
  return on;
}

/** Style including current visibilities – so disabled layers don't flash up while loading. */
function styleNow() {
  const s = useApp.getState();
  const style = buildStyle({ theme: s.resolved, basemap: s.basemap, contourUrl, relief3d: s.layers.terrain3d, riskVersion, sat: satSpec() });
  for (const l of style.layers) {
    const md = (l as { metadata?: { g?: LayerId; b?: string } }).metadata;
    if (md) l.layout = { ...(l.layout ?? {}), visibility: layerOn(md, s) ? 'visible' : 'none' } as typeof l.layout;
  }
  return style;
}

// ---------- Data ----------
export function setData(id: string, fc: GeoJSON.FeatureCollection) {
  data.set(id, fc);
  const src = map?.getSource(id) as GeoJSONSource | undefined;
  src?.setData(fc);
}
function resendAll() { for (const [id, fc] of data) (map?.getSource(id) as GeoJSONSource | undefined)?.setData(fc); }

const line = (pts: TrackPoint[], props: Record<string, unknown> = {}): GeoJSON.Feature => ({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: pts.map((p) => [p.lon, p.lat]) } });
const point = (lon: number, lat: number, props: Record<string, unknown> = {}): GeoJSON.Feature => ({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [lon, lat] } });

// ---------- Visibility ----------
function applyVisibility() {
  // Note: map.isStyleLoaded() is false while tiles are loading – hence our own flag.
  if (!map || !styleReady) return;
  const s = useApp.getState();
  // getLayersOrder + getLayer instead of getStyle(): no serialisation of the whole style on every toggle/slider input
  for (const id of map.getLayersOrder()) {
    const md = (map.getLayer(id) as { metadata?: { g?: LayerId; b?: string } } | undefined)?.metadata;
    if (!md) continue;
    const v = layerOn(md, s) ? 'visible' : 'none';
    if (map.getLayoutProperty(id, 'visibility') !== v) map.setLayoutProperty(id, 'visibility', v);
  }
  if (s.layers.sunshade && map.getLayer('hillshade')) {
    const c = map.getCenter();
    const [y, m, d] = s.plan.date.split('-').map(Number);
    const h = Math.floor(s.sunHour), min = Math.round((s.sunHour - h) * 60);
    const pos = sunPosition(c.lat, c.lng, new Date(y, m - 1, d, h, min));
    map.setPaintProperty('hillshade', 'hillshade-illumination-anchor', 'map');
    map.setPaintProperty('hillshade', 'hillshade-illumination-direction', pos.azimuth);
    map.setPaintProperty('hillshade', 'hillshade-exaggeration', pos.altitude < 0 ? 1 : Math.min(1, 0.45 + (25 - Math.min(25, pos.altitude)) / 40));
    if (map.getLayoutProperty('hillshade', 'visibility') !== 'visible') map.setLayoutProperty('hillshade', 'visibility', 'visible');
  } else if (map.getLayer('hillshade')) {
    map.setPaintProperty('hillshade', 'hillshade-illumination-anchor', 'viewport');
    map.setPaintProperty('hillshade', 'hillshade-illumination-direction', 315);
  }
  applyTerrain();
}

function applyTerrain() {
  if (!map) return;
  const s = useApp.getState();
  const want = s.layers.terrain3d;
  const cur = map.getTerrain();
  if (want && (!cur || cur.exaggeration !== s.exaggeration)) map.setTerrain({ source: 'terrain', exaggeration: s.exaggeration });
  if (!want && cur) map.setTerrain(null);
}

// ---------- Lazy data for layers ----------
// Avalanche structures / known avalanche paths: static cells (0.25°), loaded for the current view from zoom 10.
// Loaded cells stay in memory (services/avalancheData), so panning back and forth costs nothing.
const AV_MINZOOM = 10;
let avSeq = 0, avShown = '';
async function syncAvData() {
  if (!map) return;
  const s = useApp.getState();
  if (!(s.layers.avStructures || s.layers.avPaths) || map.getZoom() < AV_MINZOOM - 0.5) return;
  const b = map.getBounds();
  const key = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map((v) => Math.floor(v * 2)).join(',');
  if (key === avShown) return;
  const seq = ++avSeq;
  busy(['avStructures', 'avPaths'], true);
  try {
    const r = await avFeaturesIn(b.getWest(), b.getSouth(), b.getEast(), b.getNorth());
    if (seq !== avSeq) return;
    setData('avdata', { type: 'FeatureCollection', features: r.features as unknown as GeoJSON.Feature[] });
    avShown = r.failed ? '' : key; // incomplete → try again on the next move
    if (r.failed) toast({ kind: 'warn', text: 'Lawinenverbauungen: nicht alle Daten geladen.' });
  } catch (e) {
    if (seq === avSeq) toast({ kind: 'error', text: friendlyError(e, 'Lawinenverbauungen konnten nicht geladen werden.') });
  } finally {
    if (seq === avSeq) busy(['avStructures', 'avPaths'], false);
  }
}

let emergencyLoaded = false, stationsLoaded = false, incidentsLoaded = false, profilesLoaded = false, webcamsLoaded = false;
const incidents = new Map<string, Incident>();
const profiles = new Map<string, SnowProfile>();
const ageDays = (iso: string) => Math.max(0, (Date.now() - Date.parse(iso)) / 86400_000);
const shortDay = (iso: string) => new Date(iso).toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' });
const SIZE_IDX: Record<string, number> = { small: 0.85, medium: 1, large: 1.15, very_large: 1.3, extreme: 1.4 };
async function ensureLayerData() {
  const s = useApp.getState();
  void syncAvData();
  if ((s.layers.emergency || s.layers.aed) && !emergencyLoaded) {
    emergencyLoaded = true; busy(['emergency', 'aed'], true);
    try { setData('emergency', await emergencyData()); } catch (e) { emergencyLoaded = false; toast({ kind: 'error', text: friendlyError(e) }); }
    busy(['emergency', 'aed'], false);
  }
  if (s.layers.incidents && !incidentsLoaded) {
    incidentsLoaded = true; busy(['incidents'], true);
    try {
      const list = await loadIncidents();
      incidents.clear(); for (const i of list) incidents.set(i.id, i);
      setData('incidents', { type: 'FeatureCollection', features: list.map((i) => point(i.lon, i.lat, { id: i.id, age: ageDays(i.time), sz: SIZE_IDX[i.size ?? ''] ?? 1, label: shortDay(i.time) })) });
      if (!list.length) toast({ kind: 'info', text: 'Diese Saison noch keine Lawinenabgänge gemeldet.' });
    } catch (e) { incidentsLoaded = false; toast({ kind: 'error', text: friendlyError(e) }); }
    busy(['incidents'], false);
  }
  if (s.layers.profiles && !profilesLoaded) {
    profilesLoaded = true; busy(['profiles'], true);
    try {
      const list = await loadProfiles();
      profiles.clear(); for (const p of list) profiles.set(p.id, p);
      setData('profiles', { type: 'FeatureCollection', features: list.map((p) => point(p.lon, p.lat, { id: p.id, age: ageDays(p.time), crit: p.critical ? 1 : 0, label: shortDay(p.time) })) });
      if (!list.length) toast({ kind: 'info', text: 'Keine offen lizenzierten Schneeprofile der letzten 3 Wochen (nur Lawinenwarndienste Tirol, Südtirol, Trentino und Kärnten).' });
    } catch (e) { profilesLoaded = false; toast({ kind: 'error', text: friendlyError(e) }); }
    busy(['profiles'], false);
  }
  if (s.layers.webcams && !webcamsLoaded) {
    webcamsLoaded = true; busy(['webcams'], true);
    try { setData('webcams', await getJSON<GeoJSON.FeatureCollection>('/data/webcams.geojson', WEBCAMS_OPTS)); }
    catch (e) { webcamsLoaded = false; toast({ kind: 'error', text: friendlyError(e) }); }
    busy(['webcams'], false);
  }
  if (s.layers.stations && !stationsLoaded) {
    stationsLoaded = true; busy(['stations'], true);
    try {
      const st = await snowStations();
      setData('stations', { type: 'FeatureCollection', features: st.map((x) => point(x.lon, x.lat, { ...x })) });
    } catch (e) { stationsLoaded = false; toast({ kind: 'error', text: friendlyError(e) }); }
    busy(['stations'], false);
  }
}

const WEBCAMS_OPTS = { source: 'Webcams', ttl: 30 * 60_000 };

// ---------- Prefetch on intent (lib/intent.ts) ----------
// Called when the pointer is on or heading for a layer switch: starts the same (memoized) loads the layer will make, so
// the data is there or on its way when the click arrives. Never sets map data itself.
const prefetched = new Map<string, number>();
const tileXY = (lon: number, lat: number, z: number): [number, number] => {
  const n = 2 ** z, s = Math.sin((lat * Math.PI) / 180);
  return [Math.floor(((lon + 180) / 360) * n), Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n)];
};
/** Tiles of the current view at zoom z (clamped), at most `max`. */
function viewTiles(zmin: number, zmax: number, max = 24): [number, number, number][] {
  if (!map) return [];
  const z = Math.max(zmin, Math.min(zmax, Math.floor(map.getZoom())));
  const b = map.getBounds();
  const [x0, y0] = tileXY(b.getWest(), b.getNorth(), z), [x1, y1] = tileXY(b.getEast(), b.getSouth(), z);
  const out: [number, number, number][] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (out.length < max) out.push([z, x, y]);
  return out;
}
const warm = (url: string) => { void fetch(url, { priority: 'low' } as RequestInit).catch(() => {}); };
const ownTiles = (dir: string, zmin: number, zmax: number) => {
  for (const [z, x, y] of viewTiles(zmin, zmax)) if (tileInCore(z, x, y)) warm(`/data/${dir}/${z}/${x}/${y}.pbf`);
};
export function prefetchLayer(id: string) {
  if (!map) return;
  const s = useApp.getState();
  if (s.layers[id as LayerId]) return; // already on: nothing to win
  const key = `${id}@${Math.round(map.getZoom())}/${map.getCenter().lng.toFixed(1)}/${map.getCenter().lat.toFixed(1)}`;
  if (Date.now() - (prefetched.get(key) ?? 0) < 120_000) return;
  prefetched.set(key, Date.now());
  const quiet = (p: Promise<unknown>) => { void p.catch(() => {}); };
  switch (id) {
    case 'incidents': quiet(loadIncidents()); break;
    case 'profiles': quiet(loadProfiles()); quiet(import('fflate')); break;
    case 'webcams': quiet(getJSON('/data/webcams.geojson', WEBCAMS_OPTS)); break;
    case 'stations': quiet(snowStations()); break;
    case 'emergency': case 'aed': quiet(emergencyData()); break;
    // the time axis and the first frame the layer will show
    case 'radar': case 'snowFc': quiet(wxCaps(id).then((c) => frameBlob(overviewUrl(id, defaultTime(id, c), c.ref)))); break;
    case 'satNow': preconnect('https://gibs.earthdata.nasa.gov'); break;
    case 'avStructures': case 'avPaths': {
      if (map.getZoom() < AV_MINZOOM - 0.5) break;
      const b = map.getBounds();
      quiet(avFeaturesIn(b.getWest(), b.getSouth(), b.getEast(), b.getNorth()));
      break;
    }
    case 'pistes': ownTiles('pistes', 10, 13); break;
    case 'trails': ownTiles('trails', 8, 13); break;
    case 'viaFerrata': ownTiles('via-ferrata', 11, 13); break;
    case 'contours': ownTiles('contours', 10, 13); break;
    case 'slope': case 'risk': case 'avTerrain': case 'sunshade': case 'forest':
      // start the worker pool (script load + setup) and fetch the elevation tiles the workers will ask for
      if (id !== 'sunshade') workers();
      for (const [z, x, y] of viewTiles(11, 12, 16)) void demBytes(z, x, y);
      break;
  }
}

/** Pointer on a basemap choice: fetch the tiles of the current view for that style's raster sources (into the HTTP
 *  cache, where MapLibre's own request finds them). Vector basemaps share sources already on screen. */
export function prefetchBasemap(id: string) {
  if (!map || useApp.getState().basemap === id) return;
  const key = `bm:${id}@${Math.round(map.getZoom())}/${map.getCenter().lng.toFixed(2)}/${map.getCenter().lat.toFixed(2)}`;
  if (Date.now() - (prefetched.get(key) ?? 0) < 120_000) return;
  prefetched.set(key, Date.now());
  const style = map.getStyle();
  const srcIds = new Set(style.layers.filter((l) => (l.metadata as { b?: string } | undefined)?.b === id && 'source' in l).map((l) => (l as { source: string }).source));
  for (const sid of srcIds) {
    const src = style.sources[sid];
    if (src?.type !== 'raster') continue;
    const tpl = src.tiles?.[0];
    // plain XYZ over http only (custom protocols and WMS bbox templates do their own loading)
    if (!tpl || !/^https?:/.test(tpl) || /\{(?![zxy]\})/.test(tpl)) continue;
    const zoom = map.getZoom() + ((src.tileSize ?? 512) === 256 ? 1 : 0);
    const z = Math.max(src.minzoom ?? 0, Math.min(src.maxzoom ?? 22, Math.round(zoom)));
    const [w, s, e, n] = src.bounds ?? [-180, -85, 180, 85];
    for (const [tz, x, y] of viewTiles(z, z, 20)) {
      // skip tiles outside the source's coverage (e.g. the Swiss aerial images)
      const lon0 = (x / 2 ** tz) * 360 - 180, lon1 = ((x + 1) / 2 ** tz) * 360 - 180;
      const lat = (yy: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * yy) / 2 ** tz))) * 180) / Math.PI;
      if (lon1 < w || lon0 > e || lat(y) < s || lat(y + 1) > n) continue;
      warm(tpl.replace('{z}', String(tz)).replace('{x}', String(x)).replace('{y}', String(y)));
    }
  }
}

/** Pointer on (or keyboard highlight of) a search result: elevation and forecast for the place card, and the elevation
 *  and basemap tiles around the destination, so the flight ends on a finished map. */
export function prefetchPlace(arg: string) {
  const [lat, lon, zoom] = arg.split(',').map(Number);
  if (!map || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
  void elevationAt(lat, lon).then((e) => forecastAt(lat, lon, e)).catch(() => {});
  const z = Math.min(14, Math.floor(zoom || 13));
  const n = 2 ** z, s = Math.sin((lat * Math.PI) / 180);
  const fx = ((lon + 180) / 360) * n, fy = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
  const tx = Math.floor(fx), ty = Math.floor(fy), dx = fx - tx < 0.5 ? -1 : 1, dy = fy - ty < 0.5 ? -1 : 1;
  const ofm = (map.getSource('ofm') as { tiles?: string[] } | undefined)?.tiles?.[0];
  for (const [x, y] of [[tx, ty], [tx + dx, ty], [tx, ty + dy], [tx + dx, ty + dy]]) {
    void demBytes(z, x, y);
    if (ofm) warm(ofm.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)));
  }
}

/** Start downloading the tiles of the first view while the app is still booting.
 *  The start view is known as soon as the modules have run, but MapLibre asks for its first tiles only after React,
 *  the style and WebGL are set up (≈ 2 s later on a mid-range phone). Fetching the same tiles now lets the network
 *  overlap with that work: elevation tiles land in the shared DEM broker, everything else in the HTTP cache, where the
 *  browser hands MapLibre's own requests the stored (or still arriving) response. */
export function warmStart() {
  // an opened plan, track or shared tour moves the view to its own bounds
  if (map || initialUrl.selectedId || location.pathname.startsWith('/s/')) return;
  const sv = initialUrl.view ?? savedView();
  const [lon, lat] = sv?.center ?? [11.4, 47.27]; // same defaults as initMap
  const zoom = sv?.zoom ?? 11;
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || !Number.isFinite(zoom)) return;
  const { layers: L } = useApp.getState();
  const w = window.innerWidth, h = window.innerHeight;
  /** Tiles (512 px, as all our sources) at zoom z covering the window around the centre plus `ring` tiles, nearest first. */
  const cover = (z: number, max: number, ring = 0): [number, number, number][] => {
    const n = 2 ** z, s = Math.sin((lat * Math.PI) / 180);
    const fx = ((lon + 180) / 360) * n, fy = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
    const px = 512 * 2 ** (zoom - z), hx = w / 2 / px + ring, hy = h / 2 / px + ring;
    const out: [number, number, number][] = [];
    for (let y = Math.max(0, Math.floor(fy - hy)); y <= Math.min(n - 1, Math.floor(fy + hy)); y++) {
      for (let x = Math.floor(fx - hx); x <= Math.floor(fx + hx); x++) out.push([x, y, (x + 0.5 - fx) ** 2 + (y + 0.5 - fy) ** 2]);
    }
    return out.sort((a, b) => a[2] - b[2]).slice(0, max).map(([x, y]) => [z, ((x % n) + n) % n, y]);
  };
  const url = (tpl: string, [z, x, y]: [number, number, number]) => tpl.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
  const get = (u: string) => fetch(u).then((r) => (r.ok ? r : null)).catch(() => null);

  // Elevation (hillshade, avalanche check, slope; raster-dem sources round the zoom). The worker layers read each
  // tile's 3×3 neighbourhood (gradient border, avalanche runout window), so up to z12 they also need the ring around
  // the view – otherwise those 16 tiles only start once the bulletin has arrived.
  const zd = Math.max(0, Math.min(14, Math.round(zoom)));
  const ring = (L.risk || L.slope || L.avTerrain) && zd >= 11 && zd <= 12 ? 1 : 0;
  const demTiles = L.hillshade || L.risk || L.slope || L.avTerrain || L.sunshade ? cover(zd, 36, ring) : [];
  const onScreen = new Set(cover(zd, 36).map((t) => t.join('/')));
  for (const t of demTiles) void demBytes(...t, !onScreen.has(t.join('/'))); // the ring yields to the visible tiles
  // Basemap vector tiles (labels, paths and roads on every basemap; vector sources floor the zoom)
  void get('https://tiles.openfreemap.org/planet').then((r) => r?.json()).then((tj: { tiles?: string[] } | undefined) => {
    const tpl = tj?.tiles?.[0];
    if (tpl) for (const t of cover(Math.max(0, Math.min(14, Math.floor(zoom))), 16)) void get(url(tpl, t));
  }).catch(() => {});
  // Precomputed contour lines in the core area
  if (L.contours && zoom >= 10 && zoom < CONTOUR_PRE_MAXZOOM) {
    for (const t of cover(Math.min(13, Math.floor(zoom)), 16)) if (tileInCore(...t)) void get(url('/data/contours/{z}/{x}/{y}.pbf', t));
  }
  // Canopy class tiles for the avalanche check and the forest layer (one z11 tile covers a whole start view)
  if ((L.risk || L.forest) && zd >= COVER_Z) {
    const k = 2 ** (zd - COVER_Z);
    const keys = new Set((demTiles.length ? demTiles : cover(zd, 36)).map(([, x, y]) => `${Math.floor(x / k)}/${Math.floor(y / k)}`));
    void get('/data/forest/index.json').then((r) => r?.json()).then((j: { tiles?: string[] } | undefined) => {
      const have = new Set(j?.tiles ?? []);
      for (const key of keys) if (have.has(key)) void get(`/data/forest/${COVER_Z}/${key}.png`);
    }).catch(() => {});
  }
}

export async function syncAvalanche() {
  const rep = useApp.getState().avalanche;
  if (!rep) { setData('avalanche', EMPTY); return; }
  const fc = await avalancheRegions();
  const features = fc.features.map((f) => {
    const id = String(f.properties!.id);
    let b = rep.byRegion.get(id);
    let k = id;
    while (!b && k.lastIndexOf('-') > 5) { k = k.slice(0, k.lastIndexOf('-')); b = rep.byRegion.get(k); }
    // an expired bulletin is never shown as current: grey like "no data" (the dialog says it has expired)
    const stale = !!b && isExpired(b);
    const level = b && !stale ? b.maxLevel : 0;
    return { ...f, properties: { ...f.properties, level, stale, color: DANGER[level].color } };
  });
  setData('avalanche', { type: 'FeatureCollection', features });
  applyVisibility();
}

/** Avalanche check: pass regions with a bulletin to the workers and re-request tiles. */
async function syncRisk() {
  const { avalanche: rep, avalancheError } = useApp.getState();
  if (!rep && !avalancheError) return; // bulletin still loading – tiles wait
  const fc = await avalancheRegions().catch(() => null);
  if (!fc || !protocolsReady) return;
  const regions = [];
  for (const f of rep ? fc.features : []) {
    const b = bulletinFor(rep, String(f.properties!.id));
    if (!b || b.maxLevel <= 0 || isExpired(b)) continue; // no avalanche check on an expired bulletin
    let w = 180, so = 90, e = -180, n = -90;
    const walk = (c: unknown): void => {
      if (typeof (c as number[])[0] === 'number') { const [x, y] = c as number[]; w = Math.min(w, x); e = Math.max(e, x); so = Math.min(so, y); n = Math.max(n, y); }
      else for (const cc of c as unknown[]) walk(cc);
    };
    walk((f.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon).coordinates);
    regions.push({ bbox: [w, so, e, n], geom: f.geometry, params: riskParams(b) });
  }
  riskConfig = regions;
  for (const wk of pool) wk.postMessage({ type: 'config', regions }); // not started yet: they get riskConfig on start
  if (!riskConfigured) { riskConfigured = true; resolveRisk(); return; }
  // new bulletin: replace source and layers
  riskVersion++;
  replaceRaster('risk', [`risk://v${riskVersion}/{z}/{x}/{y}`]);
}

/** Change a raster source's tile URL: recreate the source and its layers
 *  (setTiles on raster sources can render tiles without a texture while reloading → render errors). */
function replaceRaster(id: string, tiles: string[], maxzoom?: number) {
  if (!map || !styleReady || !map.getSource(id)) return;
  const old = map.getStyle().sources[id] as maplibregl.RasterSourceSpecification;
  const layers = map.getStyle().layers;
  const mine = layers.map((l, i) => ({ l, i })).filter(({ l }) => (l as { source?: string }).source === id);
  if (!mine.length) return;
  const before = layers.slice(mine[mine.length - 1].i + 1).find((l) => (l as { source?: string }).source !== id)?.id;
  for (const { l } of mine) map.removeLayer(l.id);
  map.removeSource(id);
  map.addSource(id, { ...old, tiles, ...(maxzoom != null ? { maxzoom } : {}) });
  for (const { l } of mine) map.addLayer(l, before);
}

// ---------- DWD: radar & new-snow forecast ----------
// Two images per layer: the overview frame of the Alps from the wx function (CDN, instant, nothing to load when
// panning) and, when zoomed in beyond its resolution, the sharp image of the viewport straight from the DWD on top.
// If the function fails, the viewport image alone does the job as before.
const WX_SRC: Record<WxLayer, string> = { radar: 'radar', snowFc: 'snowfc' };
const OV_COORDS: Coords4 = [[OVERVIEW.w, OVERVIEW.n], [OVERVIEW.e, OVERVIEW.n], [OVERVIEW.e, OVERVIEW.s], [OVERVIEW.w, OVERVIEW.s]];
const HIDDEN: Coords4 = [[0, 0.0001], [0.0001, 0.0001], [0.0001, 0], [0, 0]];
type Coords4 = [[number, number], [number, number], [number, number], [number, number]];
const R = 6378137;
const merc = (lon: number, lat: number): [number, number] => [(lon * Math.PI * R) / 180, R * Math.log(Math.tan(Math.PI / 4 + (Math.max(-85, Math.min(85, lat)) * Math.PI) / 360))];
const wxDirect: Record<WxLayer, boolean> = { radar: false, snowFc: false };
const shown = new Map<string, { url: string | null; t: number | null; seq: number }>();

// Loaded frames as object URLs (a few dozen, so scrubbing back and the radar loop come from memory)
const frameBlobs = new Map<string, Promise<string | null>>();
const frameReady = new Set<string>();
function frameBlob(url: string): Promise<string | null> {
  let p = frameBlobs.get(url);
  if (p) { frameBlobs.delete(url); frameBlobs.set(url, p); return p; }
  p = fetch(url).then(async (r) => (r.ok && (r.headers.get('content-type') ?? '').startsWith('image/') ? URL.createObjectURL(await r.blob()) : null)).catch(() => null);
  p.then((o) => { if (o) frameReady.add(url); else frameBlobs.delete(url); }).catch(() => {});
  frameBlobs.set(url, p);
  if (frameBlobs.size > 40) {
    const [k, old] = frameBlobs.entries().next().value!;
    frameBlobs.delete(k); frameReady.delete(k);
    // the texture is already on the GPU: the object URL can go
    void old.then((o) => { if (o) setTimeout(() => URL.revokeObjectURL(o), 10_000); });
  }
  return p;
}

/** Shows an image in an image source once it is loaded (null hides it at once); false if it could not be loaded. */
async function showImage(src: string, url: string | null, coords: Coords4 = HIDDEN, t: number | null = null): Promise<boolean> {
  const cur = shown.get(src) ?? { url: null, t: null, seq: 0 };
  shown.set(src, cur);
  if (cur.url === url) return true;
  const seq = ++cur.seq;
  if (!url) {
    cur.url = null; cur.t = null;
    (map?.getSource(src) as maplibregl.ImageSource | undefined)?.updateImage({ url: BLANK_PNG, coordinates: HIDDEN });
    return true;
  }
  const obj = await frameBlob(url);
  if (seq !== cur.seq) return true; // something newer is on its way
  if (!obj) return false;
  cur.url = url; cur.t = t;
  (map?.getSource(src) as maplibregl.ImageSource | undefined)?.updateImage({ url: obj, coordinates: coords });
  return true;
}

function wxFrame(id: WxLayer, t: number) {
  if (!map) return null;
  const caps = useApp.getState().wx[id].caps;
  const b = map.getBounds();
  const w = Math.max(-180, b.getWest()), e = Math.min(180, b.getEast());
  const so = Math.max(-85, b.getSouth()), n = Math.min(85, b.getNorth());
  const [x0, y0] = merc(w, so), [x1, y1] = merc(e, n);
  const cv = map.getCanvas();
  const scale = Math.min(1, 1400 / Math.max(cv.clientWidth, cv.clientHeight));
  const url = wxImageUrl(id, [x0, y0, x1, y1], cv.clientWidth * scale, cv.clientHeight * scale, t, caps?.ref);
  return { url, coordinates: [[w, n], [e, n], [e, so], [w, so]] as Coords4 };
}

/** Load the time axis (once, or every 5 min for radar) and show the images for viewport and time. */
async function syncWx(id: WxLayer, refreshCaps = false) {
  const s = useApp.getState();
  if (!map || !styleReady || !s.layers[id]) return;
  let { t, caps } = s.wx[id];
  if (!caps || refreshCaps) {
    busy([id], true);
    try {
      const next = await wxCaps(id, refreshCaps);
      const atLatest = !caps || t == null || (id === 'radar' && t === caps.ref);
      caps = next;
      if (atLatest || t == null || t < next.start || t > next.end) t = defaultTime(id, next);
      useApp.getState().setWx(id, { caps, t, error: null });
      return; // store change triggers syncWx again
    } catch (e) {
      useApp.getState().setWx(id, { error: friendlyError(e) });
      return;
    } finally { busy([id], false); }
  }
  if (t == null) return;
  const src = WX_SRC[id], hi = `${src}-hi`;
  if (wxDirect[id]) void showImage(src, null);
  else {
    const ref = caps.ref, step = caps.step, start = caps.start, end = caps.end;
    void showImage(src, overviewUrl(id, t, ref), OV_COORDS, t).then((ok) => {
      if (!ok) { wxDirect[id] = true; void syncWx(id); return; }
      // the neighbouring frames, for the time slider (the radar loop preloads its own)
      if (!(id === 'radar' && useApp.getState().radarPlaying)) for (const n of [t - step, t + step]) if (n >= start && n <= end) void frameBlob(overviewUrl(id, n, ref));
    });
  }
  const playing = id === 'radar' && s.radarPlaying;
  if (!wxDirect[id] && (playing || map.getZoom() < SHARP_FROM[id])) { void showImage(hi, null); return; }
  // another time: never leave the old sharp image over the new overview
  if (shown.get(hi)?.t !== t) void showImage(hi, null);
  const f = wxFrame(id, t);
  if (f) void showImage(hi, f.url, f.coordinates, t);
}

let radarTimer: ReturnType<typeof setInterval> | null = null;
let radarRefresh: ReturnType<typeof setInterval> | null = null;
/** Play radar: 10-min steps over the overview frames, the next one preloaded. */
function syncRadarPlay() {
  const s = useApp.getState();
  const on = s.radarPlaying && s.layers.radar;
  if (!on) { if (radarTimer) clearInterval(radarTimer); radarTimer = null; void syncWx('radar'); return; }
  if (radarTimer) return;
  // start with the past two hours (rendered ahead by the function) and load the loop's forecast frames meanwhile
  const c0 = s.wx.radar.caps;
  if (c0 && !wxDirect.radar) {
    if ((s.wx.radar.t ?? c0.ref) >= c0.ref) s.setWx('radar', { t: c0.start });
    const loop: string[] = [];
    for (let t = c0.start; t <= c0.end; t += 2 * c0.step) loop.push(overviewUrl('radar', t, c0.ref));
    void (async () => { for (let i = 0; i < loop.length; i += 2) await Promise.all(loop.slice(i, i + 2).map(frameBlob)); })();
  }
  radarTimer = setInterval(() => {
    const st = useApp.getState();
    const c = st.wx.radar.caps;
    if (!c) return;
    const step = 2 * c.step;
    const cur = st.wx.radar.t ?? c.start;
    const next = cur + step > c.end ? c.start : cur + step;
    const after = next + step > c.end ? c.start : next + step;
    if (wxDirect.radar) {
      st.setWx('radar', { t: next });
      const pre = wxFrame('radar', after); if (pre) new Image().src = pre.url;
      return;
    }
    // advance only to a loaded frame: a slow one holds the loop instead of skipping or flashing
    const url = overviewUrl('radar', next, c.ref);
    if (!frameReady.has(url)) { void frameBlob(url); return; }
    st.setWx('radar', { t: next });
    void frameBlob(overviewUrl('radar', after, c.ref));
  }, 900);
}
function syncRadarRefresh() {
  const on = useApp.getState().layers.radar;
  if (!on) { if (radarRefresh) clearInterval(radarRefresh); radarRefresh = null; return; }
  radarRefresh ??= setInterval(() => void syncWx('radar', true), 5 * 60_000);
}

// ---------- Current satellite ----------
function satSpec() {
  const s = useApp.getState().sat;
  const date = s.date ?? new Date().toISOString().slice(0, 10);
  const m = SAT_MODES[s.mode];
  return { tiles: m.layers.map((_, i) => satTiles(s.mode, date, i)), maxzoom: m.maxzoom, opacity: s.opacity };
}
function syncSatSources() {
  const sp = satSpec();
  replaceRaster('satnow', [sp.tiles[0]], sp.maxzoom);
  replaceRaster('satnow2', [sp.tiles[1] ?? sp.tiles[0]], sp.maxzoom);
  applyVisibility();
}
let satProbeKey = '';
/** Determine available capture dates for the map center (only with the layer active, once per probe tile). */
async function probeSat(force = false) {
  const s = useApp.getState();
  if (!map || !s.layers.satNow) return;
  const c = map.getCenter();
  const z = SAT_MODES[s.sat.mode].probeZ, n = 2 ** z;
  const key = `${s.sat.mode}/${Math.floor(((c.lng + 180) / 360) * n)}/${Math.floor((0.5 - Math.log(Math.tan(Math.PI / 4 + (c.lat * Math.PI) / 360)) / (2 * Math.PI)) * n)}`;
  if (key === satProbeKey && !force) return;
  satProbeKey = key;
  busy(['satNow'], true);
  try {
    const apply = (dates: SatDate[]) => {
      if (key !== satProbeKey) return;
      const cur = useApp.getState().sat;
      const keep = cur.picked && cur.date && dates.some((d) => d.date === cur.date);
      useApp.getState().setSat({ dates, date: keep ? cur.date : bestDate(dates), picked: !!keep });
    };
    // the first well-covered day shows at once; the full list (older days) follows
    const dates = await satDates(s.sat.mode, c.lat, c.lng, (early) => { apply(early); busy(['satNow'], false); });
    apply(dates);
  } finally { busy(['satNow'], false); }
}

// ---------- Tours ----------
function syncMyTracks() {
  const s = useApp.getState();
  const features = s.tracks.filter((t) => t.id !== s.selectedId && t.kind === 'track').map((t) => {
    try { return line(decodeTrack(t.preview), { id: t.id, name: t.name }); } catch { return null; }
  }).filter(Boolean) as GeoJSON.Feature[];
  setData('mytracks', { type: 'FeatureCollection', features });
}

let selCum: number[] = [];
let selGradient: ExpressionSpecification | null = null;
/** Color the selected tour by gradient (line-gradient over line-progress). */
function gradientFor(pts: TrackPoint[], cum: number[]): ExpressionSpecification | null {
  const stops = slopeStops(pts, cum);
  if (!stops) return null;
  const expr: unknown[] = ['interpolate', ['linear'], ['line-progress']];
  for (const [t, g] of stops) expr.push(t, slopeColor(g));
  return expr as ExpressionSpecification;
}
function applySelGradient() {
  if (!map || !styleReady || !map.getLayer('sel-line')) return;
  map.setPaintProperty('sel-line', 'line-gradient', selGradient ?? undefined);
}
function selectedLine(): TrackPoint[] | null {
  const s = useApp.getState();
  if (s.selectedPoints) return s.selectedPoints;
  if (s.path.startsWith('/s/') && s.shared) return s.shared.points;
  return null;
}

function syncSelected() {
  const s = useApp.getState();
  const pts = selectedLine();
  selCum = pts ? cumulativeDistance(pts) : [];
  setData('selected', pts ? { type: 'FeatureCollection', features: [line(pts)] } : EMPTY);
  selGradient = pts ? gradientFor(pts, selCum) : null;
  applySelGradient();
  const markers = s.shared && s.path.startsWith('/s/') ? s.shared.share?.markers ?? [] : s.tracks.find((t) => t.id === s.selectedId)?.markers ?? [];
  setData('markers', pts ? { type: 'FeatureCollection', features: markers.map((m) => point(m.lon, m.lat, { id: m.id, color: MARKER_TYPES[m.type]?.color ?? '#333', label: m.note || MARKER_TYPES[m.type]?.label })) } : EMPTY);
  syncEndpoints();
}

function syncEndpoints() {
  const pts = selectedLine() ?? (useApp.getState().tab === 'plan' ? planPoints() : null);
  if (!pts || pts.length < 2) { setData('endpoints', EMPTY); return; }
  const a = pts[0], b = pts[pts.length - 1];
  setData('endpoints', { type: 'FeatureCollection', features: [point(b.lon, b.lat, { k: 'end' }), point(a.lon, a.lat, { k: 'start' })] });
}

function syncPlan() {
  const s = useApp.getState();
  const p = s.plan;
  const feats: GeoJSON.Feature[] = [];
  if (p.imported) feats.push(line(p.imported));
  else p.legs.forEach((leg, i) => { if (leg.length > 1) feats.push(line(leg, { straight: p.routing === 'straight' || !!p.free[i], i })); });
  setData('plan', { type: 'FeatureCollection', features: feats });
  syncWaypoints();
  syncEndpoints();
}

/** Highlight critical sections of the planned route (avalanche check). */
/** A critical section of the route for the map: `title`/`why` explain it in a popup; `src` = release area above (runout). */
export interface RiskFeature { cls: number; path: { lat: number; lon: number }[]; title?: string; why?: string; src?: { lat: number; lon: number } | null; look?: LookTarget }

export function setRouteRisk(spans: RiskFeature[], runout: RiskFeature[] = []) {
  const props = (sp: RiskFeature, kind: string) => ({ cls: sp.cls, kind, title: sp.title ?? '', why: sp.why ?? '', look: sp.look ? JSON.stringify(sp.look) : '' });
  const line = (sp: RiskFeature, kind: string) => ({ type: 'Feature' as const, properties: props(sp, kind), geometry: { type: 'LineString' as const, coordinates: sp.path.map((q) => [q.lon, q.lat]) } });
  const feats: GeoJSON.Feature[] = [...runout.filter((sp) => sp.path.length > 1).map((sp) => line(sp, 'run')), ...spans.filter((sp) => sp.path.length > 1).map((sp) => line(sp, 'slope'))];
  for (const sp of runout) {
    if (!sp.src || !sp.path.length) continue;
    const mid = sp.path[Math.floor(sp.path.length / 2)];
    feats.push({ type: 'Feature', properties: props(sp, 'link'), geometry: { type: 'LineString', coordinates: [[mid.lon, mid.lat], [sp.src.lon, sp.src.lat]] } });
    feats.push({ type: 'Feature', properties: { ...props(sp, 'src'), title: 'Anrissgebiet', why: sp.why ?? '' }, geometry: { type: 'Point', coordinates: [sp.src.lon, sp.src.lat] } });
  }
  setData('routerisk', { type: 'FeatureCollection', features: feats });
}

/** Way summary on the map: coloured route sections (`focus` = highlighted with a casing, drawn on top). */
export function setRouteWays(spans: { path: { lat: number; lon: number }[]; color: string; off?: boolean; focus?: boolean }[]) {
  setData('routeways', { type: 'FeatureCollection', features: spans.filter((sp) => sp.path.length > 1).map((sp) => ({
    type: 'Feature' as const, properties: { c: sp.color, off: !!sp.off, f: !!sp.focus }, geometry: { type: 'LineString' as const, coordinates: sp.path.map((q) => [q.lon, q.lat]) },
  })) });
}

/** "Ansehen: Google Earth 3D · Street View · Mapillary" for map popups */
export function lookLinksEl(t: LookTarget): HTMLElement {
  const row = el('div', 'look-links');
  row.append(el('span', 'muted', 'Ansehen:'));
  for (const l of LOOK_LINKS) {
    const a = el('a', undefined, l.label) as HTMLAnchorElement;
    a.href = l.url(t); a.target = '_blank'; a.rel = 'noopener noreferrer'; a.title = l.title;
    row.append(a);
  }
  return row;
}

function riskPopup(pr: Record<string, string | number>, at: { lat: number; lon: number }): HTMLElement {
  const box = el('div', 'pop');
  box.append(el('div', 'pop-kicker', Number(pr.cls) === 2 ? 'Lawinen-Check · meiden' : 'Lawinen-Check · Grenzbereich'), el('div', 'pop-title', String(pr.title || 'Kritische Stelle')));
  if (pr.why) box.append(el('div', 'pop-text', String(pr.why)));
  let look: LookTarget = at;
  try { if (pr.look) look = typeof pr.look === 'string' ? JSON.parse(pr.look) : (pr.look as unknown as LookTarget); } catch { /* keep the clicked point */ }
  box.append(lookLinksEl(look));
  box.append(el('div', 'pop-note', 'Eigene Auswertung von firno aus Höhenmodell und Lawinenbericht, keine Aussage des Lawinenwarndienstes. Vor Ort prüfen.'));
  return box;
}

/** Fly to a critical spot and explain it (from the lists in the panel). */
export function focusRisk(lat: number, lon: number, title: string, why: string, cls = 2, look?: LookTarget) {
  if (!map) return;
  map.flyTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), 14.5), duration: 800 });
  showPopup([lon, lat], riskPopup({ title, why, cls, look: look ? JSON.stringify(look) : '' }, { lat, lon }));
}

/** Name of the peak, hut or saddle closest to a point (from the loaded map tiles), within `maxDist` metres.
 *  Peaks and huts win over saddles at similar distance. Null without loaded tiles or nothing near. */
export function placeNameNear(lat: number, lon: number, maxDist = 250): string | null {
  if (!map || !map.getSource('ofm')) return null;
  const cands: { name: string; d: number }[] = [];
  const take = (layer: string, ok: (pr: Record<string, unknown>) => boolean, penalty = 0) => {
    let feats: GeoJSON.Feature[] = [];
    try { feats = map!.querySourceFeatures('ofm', { sourceLayer: layer }) as unknown as GeoJSON.Feature[]; } catch { return; }
    for (const f of feats) {
      const pr = (f.properties ?? {}) as Record<string, unknown>;
      const name = String(pr['name:de'] ?? pr.name_de ?? pr.name ?? '').trim();
      if (!name || f.geometry.type !== 'Point' || !ok(pr)) continue;
      const [x, y] = f.geometry.coordinates;
      const d = haversine({ lat, lon }, { lat: y, lon: x });
      if (d <= maxDist) cands.push({ name, d: d + penalty });
    }
  };
  take('mountain_peak', (pr) => pr.class === 'peak' || pr.class === 'volcano');
  take('mountain_peak', (pr) => pr.class === 'saddle', 80);
  take('poi', (pr) => ['alpine_hut', 'wilderness_hut', 'shelter'].includes(String(pr.subclass)));
  cands.sort((p, q) => p.d - q.d);
  return cands[0]?.name ?? null;
}

/** Wildlife protection and refuge areas along a route (from the loaded map tiles). Returns contiguous
 *  sections per area. Without loaded tiles (route outside the viewport, zoom < 8) → empty list. */
export function protectedAreasAlong(pts: { lat: number; lon: number; d: number }[]): { name: string; from: number; to: number }[] {
  if (!map || !map.getSource('ofm')) return [];
  let feats: GeoJSON.Feature[] = [];
  try { feats = map.querySourceFeatures('ofm', { sourceLayer: 'park', filter: WILDLIFE_FILTER as never }) as unknown as GeoJSON.Feature[]; } catch { return []; }
  if (!feats.length) return [];
  const out: { name: string; from: number; to: number }[] = [];
  let cur: { name: string; from: number; to: number } | null = null;
  for (const q of pts) {
    const hit = feats.find((f) => (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon') && pointInGeometry(q.lon, q.lat, f.geometry));
    const name = hit ? String(hit.properties?.name ?? hit.properties?.['name:de'] ?? 'Wildschutzgebiet') : null;
    if (name && cur && cur.name === name) cur.to = q.d;
    else { if (cur) out.push(cur); cur = name ? { name, from: q.d, to: q.d } : null; }
  }
  if (cur) out.push(cur);
  return out;
}

export type ViaFerrataKind = 'vf' | 'rope' | 'alpine';
export const VIA_FERRATA_INFO: Record<ViaFerrataKind, { label: string; text: string }> = {
  vf: { label: 'Klettersteig', text: 'Nur mit Klettersteigset, Helm und Erfahrung. Im Winter meist vereist oder eingeschneit, dann nicht begehbar.' },
  rope: { label: 'Gesicherter Steig', text: 'Drahtseile, Leitern oder Eisenstifte an ausgesetzten Stellen. Trittsicherheit und Schwindelfreiheit nötig; mit Schnee und Eis gefährlich.' },
  alpine: { label: 'Alpinweg', text: 'Schwieriger, teils wegloser Steig (SAC T4–T6): Trittsicherheit, Orientierung und alpine Erfahrung nötig.' },
};
/** Popup for via ferratas, secured paths and alpine routes */
function viaFerrataPopup(pr: Record<string, string | number>): HTMLElement {
  const k = (String(pr.k) as ViaFerrataKind) in VIA_FERRATA_INFO ? String(pr.k) as ViaFerrataKind : 'rope';
  const box = el('div', 'pop');
  const grade = pr.g ? (k === 'vf' ? `Schwierigkeit ${pr.g}` : `SAC ${pr.g}`) : '';
  box.append(el('div', 'pop-kicker', [VIA_FERRATA_INFO[k].label, grade].filter(Boolean).join(' · ')), el('div', 'pop-title', String(pr.n ?? VIA_FERRATA_INFO[k].label)));
  box.append(el('div', 'pop-text', VIA_FERRATA_INFO[k].text));
  if (k === 'vf') box.append(el('div', 'pop-note', 'Skala A (leicht) bis F (extrem schwierig). Daten: OpenStreetMap. Vor Ort prüfen.'));
  else box.append(el('div', 'pop-note', 'Daten: OpenStreetMap. Angaben vor Ort prüfen.'));
  return box;
}

/** Via ferratas, secured paths and alpine routes along the route (distance ≤ 15 m) – from the loaded tiles. */
export function viaFerrataAlong(pts: { lat: number; lon: number; d: number }[]): { k: ViaFerrataKind; g: string; n: string; from: number; to: number; path: { lat: number; lon: number }[] }[] {
  if (!map || !map.getSource('via-ferrata') || !pts.length) return [];
  let feats: GeoJSON.Feature[] = [];
  try { feats = map.querySourceFeatures('via-ferrata', { sourceLayer: 'via-ferrata' }) as unknown as GeoJSON.Feature[]; } catch { return []; }
  if (!feats.length) return [];
  // Only lines near the route (bounding box + margin)
  let w = 180, s = 90, e = -180, n = -90;
  for (const q of pts) { w = Math.min(w, q.lon); e = Math.max(e, q.lon); s = Math.min(s, q.lat); n = Math.max(n, q.lat); }
  const pad = 0.001;
  const kx = 111320 * Math.cos((((s + n) / 2) * Math.PI) / 180), ky = 110570;
  const segs: { ax: number; ay: number; bx: number; by: number; k: ViaFerrataKind; g: string; n: string }[] = [];
  for (const f of feats) {
    const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [];
    const pr = f.properties ?? {};
    for (const l of lines) for (let i = 1; i < l.length; i++) {
      const [x1, y1] = l[i - 1], [x2, y2] = l[i];
      if (Math.max(x1, x2) < w - pad || Math.min(x1, x2) > e + pad || Math.max(y1, y2) < s - pad || Math.min(y1, y2) > n + pad) continue;
      segs.push({ ax: x1 * kx, ay: y1 * ky, bx: x2 * kx, by: y2 * ky, k: pr.k as ViaFerrataKind, g: String(pr.g ?? ''), n: String(pr.n ?? '') });
    }
  }
  if (!segs.length) return [];
  const RANK: Record<ViaFerrataKind, number> = { vf: 3, rope: 2, alpine: 1 };
  const out: { k: ViaFerrataKind; g: string; n: string; from: number; to: number; path: { lat: number; lon: number }[] }[] = [];
  let cur: (typeof out)[number] | null = null;
  for (const q of pts) {
    const px = q.lon * kx, py = q.lat * ky;
    let best: (typeof segs)[number] | null = null;
    for (const sg of segs) {
      const dx = sg.bx - sg.ax, dy = sg.by - sg.ay, l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((px - sg.ax) * dx + (py - sg.ay) * dy) / l2)) : 0;
      const ex = sg.ax + t * dx - px, ey = sg.ay + t * dy - py;
      if (ex * ex + ey * ey <= 225 && (!best || RANK[sg.k] > RANK[best.k])) best = sg;
    }
    if (best && cur && cur.k === best.k && q.d - cur.to <= 60) { cur.to = q.d; cur.path.push({ lat: q.lat, lon: q.lon }); if (!cur.g && best.g) cur.g = best.g; if (!cur.n && best.n) cur.n = best.n; }
    else if (best) { if (cur) out.push(cur); cur = { k: best.k, g: best.g, n: best.n, from: q.d, to: q.d, path: [{ lat: q.lat, lon: q.lon }] }; }
  }
  if (cur) out.push(cur);
  return out;
}

export function setTimeTicks(ticks: { lat: number; lon: number; label: string }[]) {
  setData('timeticks', { type: 'FeatureCollection', features: ticks.map((t) => point(t.lon, t.lat, { label: t.label })) });
}

function syncWaypoints() {
  if (!map) return;
  const s = useApp.getState();
  const wps = s.tab === 'plan' && !s.plan.imported ? s.plan.waypoints : [];
  while (wpMarkers.length > wps.length) wpMarkers.pop()!.remove();
  wps.forEach((w, i) => {
    let m = wpMarkers[i];
    if (!m) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'wp';
      el.setAttribute('aria-label', `Wegpunkt ${i + 1} (ziehen zum Verschieben, Doppelklick zum Entfernen)`);
      m = new maplibregl.Marker({ element: el, draggable: true }).setLngLat([w.lon, w.lat]).addTo(map!);
      m.on('dragend', () => { const ll = m.getLngLat(); moveWaypoint(wpMarkers.indexOf(m), { lat: ll.lat, lon: ll.lng }); });
      el.addEventListener('dblclick', (ev) => { ev.stopPropagation(); removeWaypoint(wpMarkers.indexOf(m)); });
      el.addEventListener('click', (ev) => ev.stopPropagation());
      wpMarkers[i] = m;
    } else m.setLngLat([w.lon, w.lat]);
    const el = m.getElement();
    el.textContent = i === 0 ? 'S' : i === wps.length - 1 && wps.length > 1 ? 'Z' : String(i);
    el.dataset.kind = i === 0 ? 'start' : i === wps.length - 1 && wps.length > 1 ? 'end' : 'via';
  });
}

function syncHover() {
  const s = useApp.getState();
  const pts = selectedLine() ?? (s.tab === 'plan' ? planPoints() : null);
  if (s.hoverD == null || !pts || pts.length < 2) { setData('hover', EMPTY); return; }
  const cum = pts === selectedLine() ? selCum : cumulativeDistance(pts);
  const p = pointAtDistance(pts, cum, s.hoverD);
  setData('hover', { type: 'FeatureCollection', features: [point(p.lon, p.lat)] });
}

function syncInspect() {
  const i = useApp.getState().inspect;
  setData('inspect', i ? { type: 'FeatureCollection', features: [point(i.lon, i.lat)] } : EMPTY);
}

// ---------- Interaction ----------
const INTERACTIVE = ['routerisk-src', 'routerisk', 'routerisk-run', 'emergency', 'aed', 'mytracks-hit', 'stations', 'obs-incidents', 'obs-profiles', 'webcams', 'sel-markers', 'via-ferrata-hit', 'plan-hit', 'av-hit-s', 'av-points', 'av-zone-fill', 'av-path-line', 'av-events'];

function el(tag: string, cls?: string, text?: string) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function showPopup(lngLat: [number, number], content: HTMLElement, maxWidth = '280px') {
  popup?.remove();
  popup = new maplibregl.Popup({ closeButton: true, maxWidth, className: 'fpop', offset: 14 }).setLngLat(lngLat).setDOMContent(content).addTo(map!);
}

/** Popup for one leg of the planned route: follow paths or draw it as a straight line. */
function legPopup(i: number, at: { lat: number; lon: number }): HTMLElement {
  const p = useApp.getState().plan;
  const free = !!p.free[i] || p.routing === 'straight';
  const box = el('div', 'pop');
  box.append(el('div', 'pop-kicker', `Abschnitt ${i + 1} von ${p.legs.length}`), el('div', 'pop-title', free ? 'Gerade Linie (freihand)' : 'Folgt Wegen'));
  const ins = el('button', 'btn sm pop-wide', 'Ankerpunkt hier einfügen') as HTMLButtonElement;
  ins.type = 'button';
  ins.addEventListener('click', () => { popup?.remove(); if (insertWaypoint(i, at) != null) toast({ kind: 'info', text: 'Ankerpunkt eingefügt. Zum Anpassen ziehen.' }); });
  if (p.routing === 'straight') { box.append(el('div', 'pop-text', 'Wegführung „Gerade“ ist für die ganze Route gewählt.'), ins); return box; }
  const seg = el('div', 'pop-seg');
  const opt = (label: string, val: boolean) => {
    const b = el('button', `btn sm${val === free ? ' on' : ''}`, label) as HTMLButtonElement;
    b.type = 'button'; b.setAttribute('aria-pressed', String(val === free));
    b.addEventListener('click', () => { popup?.remove(); setLegFree(i, val); });
    return b;
  };
  seg.append(opt('Am Weg', false), opt('Gerade', true));
  box.append(seg, ins, el('div', 'pop-note', 'Gerade für Abschnitte ohne Weg, z. B. über freie Hänge. Beim Zeichnen: Umschalt-Klick; Klick auf die Route fügt einen Ankerpunkt ein.'));
  return box;
}

function onClick(e: MapMouseEvent) {
  const s = useApp.getState();
  const ll = { lat: e.lngLat.lat, lon: e.lngLat.lng };
  if (s.tab === 'plan' && s.plan.drawing && !s.plan.imported) {
    // Click on the route itself: insert an anchor point there (drag it to reshape the route)
    const onRoute = map!.getLayer('plan-hit') ? map!.queryRenderedFeatures(e.point, { layers: ['plan-hit'] })[0] : undefined;
    if (onRoute?.properties?.i != null && !e.originalEvent.shiftKey && insertWaypoint(Number(onRoute.properties.i), ll) != null) return;
    // Shift-click: draw this leg freehand (straight), regardless of the snap setting
    addWaypoint(ll, e.originalEvent.shiftKey ? true : undefined);
    return;
  }
  if (s.markMode) {
    const pts = selectedLine();
    if (pts) {
      const n = nearestAlong(pts, selCum, ll);
      if (n.dist > 300) { toast({ kind: 'warn', text: 'Näher an die Tour tippen.' }); return; }
      const p = pts[n.i];
      s.openDialog({ type: 'marker', d: n.d, lat: p.lat, lon: p.lon, ele: p.ele });
      s.setMarkMode(false);
      return;
    }
  }
  const layers = INTERACTIVE.filter((l) => map!.getLayer(l) && map!.getLayoutProperty(l, 'visibility') !== 'none');
  const hits = map!.queryRenderedFeatures(e.point, { layers });
  // Critical spots of the safety check win over the route underneath (that's what one taps on)
  const f = hits.find((x) => x.layer.id.startsWith('routerisk')) ?? hits[0];
  if (f) {
    const lp = f.layer.id;
    const pr = f.properties as Record<string, string | number>;
    if (lp.startsWith('routerisk')) { showPopup([e.lngLat.lng, e.lngLat.lat], riskPopup(pr, { lat: e.lngLat.lat, lon: e.lngLat.lng })); return; }
    if (lp === 'mytracks-hit') { s.select(String(pr.id)); return; }
    if (lp === 'plan-hit') { if (s.tab === 'plan' && !s.plan.imported && pr.i != null) showPopup([e.lngLat.lng, e.lngLat.lat], legPopup(Number(pr.i), ll)); return; }
    if (lp === 'via-ferrata-hit') { showPopup([e.lngLat.lng, e.lngLat.lat], viaFerrataPopup(pr)); return; }
    if (lp.startsWith('av-')) { showPopup([e.lngLat.lng, e.lngLat.lat], avalanchePopup(pr, { lat: e.lngLat.lat, lon: e.lngLat.lng })); return; }
    const c = (f.geometry as GeoJSON.Point).coordinates as [number, number];
    if (lp === 'emergency' || lp === 'aed') {
      const k = pr.k as EmergencyKind;
      const box = el('div', 'pop');
      box.append(el('div', 'pop-kicker', EMERGENCY_KINDS[k].label), el('div', 'pop-title', String(pr.n ?? EMERGENCY_KINDS[k].label)));
      if (pr.p) { const a = el('a', 'pop-link', `☎ ${pr.p}`) as HTMLAnchorElement; a.href = `tel:${String(pr.p).replace(/[^\d+]/g, '')}`; box.append(a); }
      if (pr.l) box.append(el('div', 'pop-text', `Ort: ${pr.l}`));
      if (pr.o) box.append(el('div', 'pop-text', `Zugänglich: ${pr.o}`));
      if (k === 'klinik') box.append(el('div', 'pop-text', pr.e ? 'Mit Notaufnahme' : 'Notaufnahme: keine Angabe'));
      box.append(el('div', 'pop-note', 'Im Notfall immer zuerst den Notruf wählen: 112 (Österreich 140, Schweiz 1414).'));
      showPopup(c, box);
      return;
    }
    if (lp === 'stations') {
      const box = el('div', 'pop');
      box.append(el('div', 'pop-kicker', `Messstation · ${Math.round(Number(pr.ele))} m`), el('div', 'pop-title', String(pr.name)));
      const rows: [string, string][] = [
        ['Schneehöhe', pr.hs != null && pr.hs !== '' ? `${Math.round(Number(pr.hs))} cm` : '–'],
        ['Änderung 24 h', pr.hs24 != null && pr.hs24 !== '' ? `${Number(pr.hs24) > 0 ? '+' : ''}${Math.round(Number(pr.hs24))} cm` : '–'],
        ['Lufttemperatur', pr.temp != null && pr.temp !== '' ? `${Number(pr.temp).toFixed(1)} °C` : '–'],
      ];
      const dl = el('dl', 'pop-dl');
      for (const [k, v] of rows) dl.append(el('dt', '', k), el('dd', '', v));
      box.append(dl, el('div', 'pop-note', `${pr.operator} · ${new Date(String(pr.date)).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}`));
      showPopup(c, box);
      return;
    }
    if (lp === 'obs-incidents') { const i = incidents.get(String(pr.id)); if (i) { showPopup(c, incidentPopup(i)); return; } }
    if (lp === 'obs-profiles') { const p = profiles.get(String(pr.id)); if (p) { showPopup(c, profilePopup(p), '320px'); return; } }
    if (lp === 'webcams') {
      showPopup(c, webcamPopup(pr), '320px');
      if (pr.dir != null && pr.dir !== '') setData('webcamcone', { type: 'FeatureCollection', features: [viewCone(c, Number(pr.dir), Number(pr.fov) || 60, Math.min(8, Number(pr.r) || 5))] });
      popup?.once('close', () => setData('webcamcone', EMPTY));
      return;
    }
    if (lp === 'sel-markers') return;
  }
  popup?.remove();
  s.setInspect(ll);
}

/** A webcam's field of view as a circular sector (direction and opening angle in degrees, radius in km). */
function viewCone([lon, lat]: [number, number], dir: number, fov: number, rKm: number): GeoJSON.Feature {
  const pts: [number, number][] = [[lon, lat]];
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180), ky = 110.57;
  const full = fov >= 360;
  if (full) pts.length = 0; // 360°: full circle without center point
  const half = full ? 180 : Math.min(170, Math.max(10, fov)) / 2;
  for (let a = dir - half; a <= dir + half + 0.01; a += 4) {
    const r = (a * Math.PI) / 180;
    pts.push([lon + (Math.sin(r) * rKm) / kx, lat + (Math.cos(r) * rKm) / ky]);
  }
  pts.push(full ? pts[0] : [lon, lat]);
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [pts] } };
}

// ---------- Initialization ----------
/** 2D/3D toggle styled like the other map buttons (like "3D" in map apps). */
class TerrainControl implements maplibregl.IControl {
  private el?: HTMLDivElement;
  private unsub?: () => void;
  onAdd() {
    const el = document.createElement('div');
    el.className = 'maplibregl-ctrl maplibregl-ctrl-group';
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ctrl-3d';
    b.textContent = '3D';
    b.setAttribute('aria-label', '3D-Gelände (Taste T)');
    b.title = '3D-Gelände ein/aus (Taste T)';
    const sync = () => b.setAttribute('aria-pressed', String(!!useApp.getState().layers.terrain3d));
    b.addEventListener('click', () => useApp.getState().toggleLayer('terrain3d'));
    sync();
    this.unsub = useApp.subscribe((st, prev) => { if (st.layers.terrain3d !== prev.layers.terrain3d) sync(); });
    el.append(b);
    this.el = el;
    return el;
  }
  onRemove() { this.unsub?.(); this.el?.remove(); }
}

/** Map in fullscreen: hide the toolbars and – where the browser supports it – real fullscreen (Fullscreen API).
 *  iPhone Safari doesn't support the API for pages → only hiding there. */
export function setMapFullscreen(on: boolean) {
  useApp.getState().setFullscreen(on);
  const el = document.documentElement;
  if (on && !document.fullscreenElement && el.requestFullscreen) el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
  if (!on && document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
}
if (typeof document !== 'undefined') {
  // Fullscreen left via Esc or browser gesture → show the toolbars again too
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && useApp.getState().fullscreen) useApp.getState().setFullscreen(false); });
}

const FS_ICON = {
  on: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
  off: '<path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/>',
};
class FullscreenToggle implements maplibregl.IControl {
  private el?: HTMLDivElement;
  private unsub?: () => void;
  onAdd() {
    const el = document.createElement('div');
    el.className = 'maplibregl-ctrl maplibregl-ctrl-group';
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ctrl-fs';
    const sync = () => {
      const on = useApp.getState().fullscreen;
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-label', on ? 'Vollbild beenden (Taste F)' : 'Karte im Vollbild (Taste F)');
      b.title = on ? 'Vollbild beenden (F oder Esc)' : 'Karte im Vollbild (F)';
      b.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${on ? FS_ICON.off : FS_ICON.on}</svg>`;
    };
    b.addEventListener('click', () => setMapFullscreen(!useApp.getState().fullscreen));
    sync();
    this.unsub = useApp.subscribe((st, prev) => { if (st.fullscreen !== prev.fullscreen) sync(); });
    el.append(b);
    this.el = el;
    return el;
  }
  onRemove() { this.unsub?.(); this.el?.remove(); }
}

/** Lowest zoom at which a layer group draws anything (from the style's minzoom); null = no style layers (markers, overlays). */
export function layerMinZoom(id: LayerId): number | null {
  if (!map || !styleReady) return null;
  let min: number | null = null;
  for (const lid of map.getLayersOrder()) {
    const l = map.getLayer(lid) as { metadata?: { g?: LayerId }; minzoom?: number } | undefined;
    if (l?.metadata?.g === id) min = Math.min(min ?? Infinity, l.minzoom ?? 0);
  }
  return min;
}

/** Zoom in (keeping the centre) until a layer becomes visible. */
export function zoomToAtLeast(z: number) { if (map && map.getZoom() < z) map.easeTo({ zoom: z + 0.1, duration: 600 }); }

/** Current map view for the URL (null before the map exists). */
export function mapView(): { center: [number, number]; zoom: number; bearing: number } | null {
  if (!map) return null;
  const c = map.getCenter();
  return { center: [c.lng, c.lat], zoom: map.getZoom(), bearing: map.getBearing() };
}

export function initMap(container: HTMLElement): MLMap {
  performance.mark('firno:map-init');
  setupProtocols();
  // View from the URL (reload, copied link) – always 2D – otherwise the last one on this device
  const sv = initialUrl.view ? { ...initialUrl.view, pitch: 0 } : savedView();
  const s = useApp.getState();
  map = new maplibregl.Map({
    container,
    style: styleNow(),
    center: sv?.center ?? [11.4, 47.27], // first visit: Innsbruck with Nordkette and Patscherkofel
    zoom: sv?.zoom ?? 11, // the avalanche check draws from zoom 11
    pitch: s.layers.terrain3d ? sv?.pitch ?? 50 : 0,
    bearing: sv?.bearing ?? 0,
    maxPitch: 80,
    hash: false,
    attributionControl: false,
    // High-resolution phone displays (DPR 2.6–3.5): cap at 2 – barely visible, but up to ~55 % fewer pixels per frame.
    // Anti-aliasing (MSAA) only on low-density screens, where jagged edges would otherwise stand out.
    pixelRatio: Math.min(2, window.devicePixelRatio || 1),
    canvasContextAttributes: { antialias: (window.devicePixelRatio || 1) < 2, preserveDrawingBuffer: false },
    fadeDuration: 150,
    maxTileCacheZoomLevels: 6,
    cancelPendingTileRequestsWhileZooming: true,
    locale: {
      'NavigationControl.ZoomIn': 'Hineinzoomen', 'NavigationControl.ZoomOut': 'Herauszoomen', 'NavigationControl.ResetBearing': 'Nach Norden ausrichten',
      'GeolocateControl.FindMyLocation': 'Meinen Standort anzeigen', 'GeolocateControl.LocationNotAvailable': 'Standort nicht verfügbar',
      'FullscreenControl.Enter': 'Vollbild', 'FullscreenControl.Exit': 'Vollbild beenden', 'ScaleControl.Meters': 'm', 'ScaleControl.Kilometers': 'km',
      'AttributionControl.ToggleAttribution': 'Quellen anzeigen', 'CooperativeGesturesHandler.WindowsHelpText': 'Strg + Scrollen zum Zoomen', 'CooperativeGesturesHandler.MobileHelpText': 'Mit zwei Fingern bewegen',
    },
  });
  if (import.meta.env.DEV) (window as unknown as { __firnoMap?: MLMap }).__firnoMap = map; // for E2E tests
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true, showCompass: true }), 'bottom-right');
  map.addControl(new TerrainControl(), 'bottom-right');
  map.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true, showAccuracyCircle: true }), 'bottom-right');
  map.addControl(new FullscreenToggle(), 'bottom-right');
  // Bottom left: scale bar, to its right a small info button (same height) that holds the attribution.
  // MapLibre inserts new bottom controls at the front → add the attribution first so it ends up right of the scale bar.
  map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');
  map.addControl(new maplibregl.ScaleControl({ unit: 'metric', maxWidth: 90 }), 'bottom-left');
  // Marks for performance analysis (DevTools → Performance, performance.getEntriesByType('mark'))
  map.once('load', () => performance.mark('firno:map-load'));
  map.once('idle', () => performance.mark('firno:map-idle'));
  map.once('load', () => {
    const a = container.querySelector('.maplibregl-ctrl-attrib');
    a?.classList.remove('maplibregl-compact-show');
    a?.removeAttribute('open');
  });

  map.on('style.load', () => {
    styleReady = true;
    shown.clear(); // new style: the image sources start empty
    resendAll();
    applySelGradient();
    applyVisibility();
    void syncWx('radar'); void syncWx('snowFc');
  });
  // Draw icons only when a visible layer needs them (saves time at startup and on style changes)
  map.on('styleimagemissing', (e: { id: string }) => { addIcons(map!, e.id); });
  // Progress bar at the top of the map while tiles/data load (only after 350 ms, so short loads don't flicker)
  let busyTimer: ReturnType<typeof setTimeout> | null = null;
  map.on('dataloading', () => { if (!busyTimer && !container.classList.contains('map-busy')) busyTimer = setTimeout(() => { container.classList.add('map-busy'); busyTimer = null; }, 350); });
  map.on('idle', () => { if (busyTimer) { clearTimeout(busyTimer); busyTimer = null; } container.classList.remove('map-busy'); });
  map.on('click', onClick);
  map.on('error', (e) => {
    const msg = String((e as { error?: Error }).error?.message ?? '');
    if (/Failed to fetch|NetworkError|AbortError|404|aborted/i.test(msg)) return; // individual tiles – ignore silently
    console.warn('Map error', msg);
  });
  let moveT: ReturnType<typeof setTimeout> | undefined;
  map.on('moveend', () => {
    clearTimeout(moveT);
    moveT = setTimeout(() => {
      const c = map!.getCenter();
      useApp.getState().setFocus({ lat: c.lat, lon: c.lng, zoom: map!.getZoom() });
      saveView({ center: [c.lng, c.lat], zoom: map!.getZoom(), pitch: map!.getPitch(), bearing: map!.getBearing() });
      if (useApp.getState().layers.sunshade) applyVisibility();
      void probeSat();
      void syncWx('radar'); void syncWx('snowFc');
      void syncAvData();
    }, 250);
  });
  for (const l of INTERACTIVE) {
    map.on('mouseenter', l, () => { map!.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', l, () => { const st = useApp.getState(); map!.getCanvas().style.cursor = st.markMode || (st.tab === 'plan' && st.plan.drawing) ? 'crosshair' : ''; });
  }

  // State → map
  let last = useApp.getState();
  useApp.subscribe((st) => {
    // Advance "prev" immediately: calls below may change the store again (nested notification)
    const prev = last;
    last = st;
    if (!map) return;
    if (st.resolved !== prev.resolved || st.basemap !== prev.basemap) {
      styleReady = false;
      map.setStyle(styleNow(), { diff: false });
    } else if (st.layers !== prev.layers || st.sunHour !== prev.sunHour || st.exaggeration !== prev.exaggeration) {
      applyVisibility();
      void ensureLayerData();
    }
    if (st.layers.terrain3d !== prev.layers.terrain3d) map.easeTo({ pitch: st.layers.terrain3d ? 55 : 0, duration: 700 });
    if (st.tracks !== prev.tracks || st.selectedId !== prev.selectedId) syncMyTracks();
    if (st.selectedPoints !== prev.selectedPoints || st.shared !== prev.shared || st.tracks !== prev.tracks || st.path !== prev.path) syncSelected();
    if (st.plan !== prev.plan || st.tab !== prev.tab) syncPlan();
    if (st.hoverD !== prev.hoverD) syncHover();
    if (st.inspect !== prev.inspect) syncInspect();
    if (st.avalanche !== prev.avalanche || st.avalancheError !== prev.avalancheError) { void syncAvalanche(); void syncRisk(); }
    for (const id of ['radar', 'snowFc'] as const) if (st.layers[id] !== prev.layers[id] || st.wx[id].t !== prev.wx[id].t) void syncWx(id);
    if (st.radarPlaying !== prev.radarPlaying || st.layers.radar !== prev.layers.radar) { syncRadarPlay(); syncRadarRefresh(); }
    if (st.sat.mode !== prev.sat.mode || st.sat.date !== prev.sat.date) syncSatSources();
    if (st.sat.mode !== prev.sat.mode || st.layers.satNow !== prev.layers.satNow) void probeSat(st.sat.mode !== prev.sat.mode);
    if (st.sat.opacity !== prev.sat.opacity) for (const id of ['satnow', 'satnow2']) if (map.getLayer(id)) map.setPaintProperty(id, 'raster-opacity', st.sat.opacity);
    if (st.markMode !== prev.markMode || st.plan.drawing !== prev.plan.drawing || st.tab !== prev.tab) {
      map.getCanvas().style.cursor = st.markMode || (st.tab === 'plan' && st.plan.drawing) ? 'crosshair' : '';
      map.getContainer().classList.toggle('drawing', st.markMode || (st.tab === 'plan' && st.plan.drawing));
      // Shift-click draws a freehand leg – MapLibre's box zoom (Shift+drag) would swallow that click
      if (st.tab === 'plan' && st.plan.drawing) map.boxZoom.disable(); else map.boxZoom.enable();
    }
  });
  void ensureLayerData();
  void syncRisk();
  void probeSat();
  syncRadarRefresh();
  syncMyTracks();
  syncSelected();
  syncPlan();
  if (pendingCamera) { const run = pendingCamera; pendingCamera = null; map.once('load', run); }
  return map;
}

/** Camera move requested before the (deferred) map start – replayed afterwards. */
let pendingCamera: (() => void) | null = null;

export function flyToBounds(b: [number, number, number, number], opts: { padding?: number; maxZoom?: number } = {}) {
  if (!map) { pendingCamera = () => flyToBounds(b, opts); return; }
  const mobile = window.innerWidth < 760;
  const W = map.getContainer().clientWidth, H = map.getContainer().clientHeight;
  const pad = opts.padding ?? 50;
  // Keep floating elements clear: status tiles on the right, elevation profile at the bottom (the sidebar sits beside the map).
  const status = mobile ? 0 : (document.querySelector('.status')?.getBoundingClientRect().width ?? 0) + 12;
  let left = pad + (mobile ? 0 : 64), right = pad + status;
  const top = pad + (mobile ? 56 : 10), bottom = pad + (mobile ? sheetVisible('half') : 190);
  if (W - left - right < 240) { const k = (W - 240) / (left + right); left *= k; right *= k; }
  map.fitBounds([[b[0], b[1]], [b[2], b[3]]], {
    padding: { top, bottom: Math.min(bottom, H - top - 160), left, right },
    maxZoom: opts.maxZoom ?? 15, duration: 900, pitch: useApp.getState().layers.terrain3d ? 45 : 0,
  });
}

export function flyTo(lat: number, lon: number, zoom = 13.5) {
  // Phone: place the target in the middle of the free map area above the half-open sheet
  const offset: [number, number] = window.innerWidth < 760 ? [0, -sheetVisible('half') / 2] : [0, 0];
  if (!map) { pendingCamera = () => flyTo(lat, lon, zoom); return; }
  map.flyTo({ center: [lon, lat], zoom, duration: 1100, essential: true, offset });
}

/** Phone: pan the point into the visible map area (above the half-open sheet) if it is covered. */
export function revealPoint(lat: number, lon: number) {
  const m = map;
  if (!m) return;
  const check = () => {
    const W = m.getContainer().clientWidth, H = m.getContainer().clientHeight;
    const bottom = H - sheetVisible('half');
    const p = m.project([lon, lat]);
    if (p.y > 60 && p.y < bottom - 28 && p.x > 20 && p.x < W - 20) return;
    m.panBy([p.x - W / 2, p.y - bottom / 2], { duration: 450 });
  };
  if (m.isMoving()) m.once('moveend', check); else check();
}
