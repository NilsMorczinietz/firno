// Way codes for tracks without them (recorded tracks, imported GPX): loads the base map's z14 vector tiles along the
// track (usually already in the HTTP cache from viewing it) and the bundled piste tiles, then matches (lib/wayMatch.ts).
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { getJSON } from '../lib/net';
import { codeFromOmt, matchCodes, pisteFromType, type MatchLine } from '../lib/wayMatch';
import { Piste } from '../lib/ways';
import type { TrackPoint } from '../lib/geo';

const OFM = 'https://tiles.openfreemap.org/planet';
const Z = 14, PZ = 13; // base map ways / piste tiles (their max zoom)
const MAX_TILES = 160; // ≈ 150 km of track; longer ones are not matched
const PISTE_BOUNDS = [9.6, 47.15, 13.2, 47.95]; // CORE_BOUNDS in map/style.ts

const tileOf = (lon: number, lat: number, z: number): [number, number] => {
  const n = 2 ** z, s = Math.sin((lat * Math.PI) / 180);
  return [Math.floor(((lon + 180) / 360) * n), Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n)];
};

/** Tiles the track passes, plus the neighbour when a point lies within ~30 m of a tile edge. */
function tilesAlong(pts: TrackPoint[], z: number): [number, number][] {
  const set = new Map<string, [number, number]>();
  const dLat = 30 / 110570;
  for (const p of pts) {
    const dLon = dLat / Math.cos((p.lat * Math.PI) / 180);
    for (const [ox, oy] of [[0, 0], [dLon, 0], [-dLon, 0], [0, dLat], [0, -dLat]]) {
      const [x, y] = tileOf(p.lon + ox, p.lat + oy, z);
      set.set(`${x}/${y}`, [x, y]);
    }
  }
  return [...set.values()];
}

/** Lines of one layer of a tile in lon/lat, with a value per feature (null = skip the feature). */
function linesOf(buf: ArrayBuffer, layer: string, z: number, x: number, y: number, value: (p: Record<string, unknown>) => number | null): MatchLine[] {
  const l = new VectorTile(new PbfReader(new Uint8Array(buf))).layers[layer];
  if (!l) return [];
  const out: MatchLine[] = [];
  const n = 2 ** z;
  for (let i = 0; i < l.length; i++) {
    const f = l.feature(i);
    if (f.type !== 2) continue; // lines only
    const c = value(f.properties as Record<string, unknown>);
    if (c == null) continue;
    for (const ring of f.loadGeometry()) {
      out.push({
        c,
        coords: ring.map((q) => {
          const lon = ((x + q.x / l.extent) / n) * 360 - 180;
          const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + q.y / l.extent)) / n))) * 180) / Math.PI;
          return [lon, lat] as [number, number];
        }),
      });
    }
  }
  return out;
}

async function tileBytes(url: string): Promise<ArrayBuffer | null> {
  try {
    const r = await fetch(url);
    return r.ok ? await r.arrayBuffer() : null;
  } catch { return null; }
}

const cache = new WeakMap<TrackPoint[], Promise<TrackPoint[] | null>>();

/** The track with codes matched from the map, or null (too long, base map unreachable). Memoized per point array. */
export function matchedWays(pts: TrackPoint[]): Promise<TrackPoint[] | null> {
  let p = cache.get(pts);
  if (!p) {
    p = run(pts).catch(() => null).then((r) => { if (!r) cache.delete(pts); return r; });
    cache.set(pts, p);
  }
  return p;
}

async function run(pts: TrackPoint[]): Promise<TrackPoint[] | null> {
  if (pts.length < 2) return null;
  const tiles = tilesAlong(pts, Z);
  if (tiles.length > MAX_TILES) return null;
  const tj = await getJSON<{ tiles: string[] }>(OFM, { ttl: 86_400_000, persist: true, staleOk: 30 * 86_400_000, source: 'Kartendaten' });
  const tpl = tj.tiles[0];
  const ways: MatchLine[] = [];
  let ok = 0;
  // a few at a time: decoding yields between tiles, the UI stays responsive
  for (let i = 0; i < tiles.length; i += 6) {
    const part = tiles.slice(i, i + 6);
    const bufs = await Promise.all(part.map(([x, y]) => tileBytes(tpl.replace('{z}', String(Z)).replace('{x}', String(x)).replace('{y}', String(y)))));
    bufs.forEach((b, j) => { if (b) { ok++; ways.push(...linesOf(b, 'transportation', Z, part[j][0], part[j][1], codeFromOmt)); } });
  }
  if (!ok) return null;
  const pistes: MatchLine[] = [];
  const [w, s, e, n] = PISTE_BOUNDS;
  const pTiles = tilesAlong(pts.filter((p) => p.lon > w && p.lon < e && p.lat > s && p.lat < n), PZ);
  const pBufs = await Promise.all(pTiles.map(([x, y]) => tileBytes(`${location.origin}/data/pistes/${PZ}/${x}/${y}.pbf`)));
  pBufs.forEach((b, j) => {
    if (b && b.byteLength) pistes.push(...linesOf(b, 'pistes', PZ, pTiles[j][0], pTiles[j][1], (p) => { const v = pisteFromType(p.t); return v === Piste.None ? null : v; }));
  });
  const codes = matchCodes(pts, ways, pistes);
  return pts.map((p, i) => ({ ...p, w: codes[i] }));
}
