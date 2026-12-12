// Groomed winter hiking trails for the way summary: loaded once on demand (≈ 65 KB gzip), see src/lib/ways.ts.
import { getJSON } from '../lib/net';
import { indexTrails, markWinterTrails, type WinterTrails } from '../lib/ways';
import type { TrackPoint } from '../lib/geo';

let idx: Promise<ReturnType<typeof indexTrails> | null> | null = null;

/** Marks route sections on groomed winter hiking trails; returns the points unchanged if the data can't be loaded. */
export async function withWinterTrails<T extends TrackPoint>(pts: T[]): Promise<T[]> {
  if (!pts.some((p) => p.w != null)) return pts;
  idx ??= getJSON<WinterTrails>('/data/winter-trails.json', { ttl: 7 * 86_400_000, persist: true, staleOk: 365 * 86_400_000, source: 'Winterwanderwege' })
    .then(indexTrails)
    .catch(() => { idx = null; return null; });
  const i = await idx;
  return i ? markWinterTrails(pts, i) : pts;
}
