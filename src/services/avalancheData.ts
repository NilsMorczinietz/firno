// Loads the static avalanche data set (structures, known avalanche paths – see src/lib/avalancheData.ts) cell by cell.
// Used by the map layer (cells in view) and the route check (cells along the route, independent of the map view).

import { getJSON } from '../lib/net';
import { cellsIn, type AvFeature, type AvIndex } from '../lib/avalancheData';

const BASE = '/data/avalanche/';
const MIN = 60_000;
const DAY = 86400_000;
const SOURCE = 'Lawinenverbauungen';

let indexJob: Promise<AvIndex> | null = null;
let indexNow: AvIndex | null = null;
/** Attribution of a source (for popups; available once any data was shown). */
export function avSourceInfo(src: string): { attribution: string; url: string } | null {
  const x = indexNow?.sources[src];
  return x ? { attribution: x.attribution, url: x.url } : null;
}
/** The index (which source has data in which cell). Re-checked after 10 min so a new data build shows up right
 * after a deploy (cell URLs carry the build time); offline the last copy is used. */
export function avIndex(): Promise<AvIndex> {
  indexJob ??= getJSON<AvIndex>(`${BASE}index.json`, { source: SOURCE, ttl: 10 * MIN, persist: true, staleOk: 60 * DAY })
    .then((idx) => {
      if (!idx || idx.v !== 1 || typeof idx.cells !== 'object') throw new Error('Lawinenverbauungen: ungültige Daten.');
      indexNow = idx;
      return idx;
    })
    .catch((e) => { indexJob = null; throw e; });
  return indexJob;
}

const cells = new Map<string, Promise<AvFeature[]>>();
function cellFile(src: string, key: string, version: string): Promise<AvFeature[]> {
  const id = `${src}/${key}`;
  let job = cells.get(id);
  if (!job) {
    // the generation time in the URL: a new data set is never mixed with cached old cells
    job = getJSON<GeoJSON.FeatureCollection>(`${BASE}${id}.json?v=${encodeURIComponent(version)}`, { source: SOURCE, persist: true, staleOk: 60 * DAY })
      .then((fc) => (Array.isArray(fc?.features) ? (fc.features as unknown as AvFeature[]) : []))
      .catch((e) => { cells.delete(id); throw e; });
    cells.set(id, job);
  }
  return job;
}

export interface AvLoad {
  features: AvFeature[];
  /** cells that could not be loaded (the result is incomplete) */
  failed: number;
  /** names of the sources with data in the area (for attribution) */
  sources: string[];
}

/** All features in a lon/lat box (west, south, east, north), deduplicated. `maxCells` guards against huge areas. */
export async function avFeaturesIn(w: number, s: number, e: number, n: number, maxCells = 48): Promise<AvLoad> {
  const idx = await avIndex();
  const keys = cellsIn(w, s, e, n).filter((k) => idx.cells[k]?.length);
  if (keys.length > maxCells) return { features: [], failed: keys.length, sources: [] };
  const jobs = keys.flatMap((k) => idx.cells[k].filter((src) => idx.sources[src]).map((src) => ({ src, job: cellFile(src, k, idx.sources[src].generated) })));
  const res = await Promise.allSettled(jobs.map((j) => j.job));
  const seen = new Set<string>();
  const features: AvFeature[] = [];
  const used = new Set<string>();
  let failed = 0;
  res.forEach((r, k) => {
    if (r.status === 'rejected') { failed++; return; }
    for (const f of r.value) {
      const id = `${f.properties.s}:${f.properties.i}`;
      if (seen.has(id)) continue;
      seen.add(id);
      features.push(f);
      used.add(jobs[k].src);
    }
  });
  return { features, failed, sources: [...used].map((s) => idx.sources[s].attribution) };
}

/** Features near a route (its bounding box plus `margin` metres). */
export function avFeaturesAlong(pts: { lat: number; lon: number }[], margin = 500): Promise<AvLoad> {
  let w = 180, s = 90, e = -180, n = -90;
  for (const p of pts) { if (p.lon < w) w = p.lon; if (p.lon > e) e = p.lon; if (p.lat < s) s = p.lat; if (p.lat > n) n = p.lat; }
  const dy = margin / 110570, dx = margin / (111320 * Math.cos((((s + n) / 2) * Math.PI) / 180));
  return avFeaturesIn(w - dx, s - dy, e + dx, n + dy, 64);
}
