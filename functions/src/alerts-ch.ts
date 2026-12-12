// Weather warnings for Switzerland (MeteoSwiss) from the MeteoAlarm feed, for one point: /api/alerts-ch?lat=…&lon=…
//
// MeteoSwiss has no warnings API with browser access (no CORS) and no warnings in its open data. The MeteoAlarm feed
// (EUMETNET, run by GeoSphere Austria) has them with area polygons, but without CORS and as one ~9 MB document in five
// languages – so this function keeps the feed in memory and returns the German texts of the warnings covering the point.
//
// Terms (meteoalarm.org/en/live/page/terms-and-conditions, § 5): CC BY 4.0-equivalent; name the national service
// (MeteoSchweiz), show the time of issue, link to www.meteoalarm.org, publish their delay disclaimer (sources page), pass
// the texts unmodified, and stay real-time: delay on average < 5 min, never > 10 min. Here: the feed is refreshed every
// 3 min during the day (keepWarm) and on requests once it is 2 min old, CDN 1 min, app 1 min: on average ≈ 3 min, at most
// 8 min. If the feed cannot be refreshed for 6 min, the function fails (the app then says so) rather than serving
// outdated warnings or a wrong "no warnings".
import { onRequest } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';

const FEED = 'https://feeds.meteoalarm.org/api/v1/warnings/feeds-switzerland';
const FRESH = 2 * 60_000, MAX_AGE = 6 * 60_000;

interface Area { name: string; altitude: number | null; ceiling: number | null; rings: [number, number][][]; bbox: [number, number, number, number] }
export interface ChWarning {
  id: string; sent: string; onset: string; expires: string | null; level: number; severity: string;
  event: string; headline: string; description: string; instruction: string; areas: Area[];
}

type CapInfo = {
  language?: string; event?: string; headline?: string; description?: string; instruction?: string; severity?: string;
  onset?: string; effective?: string; expires?: string; parameter?: { valueName: string; value: string }[];
  area?: { areaDesc?: string; polygon?: string[]; altitude?: number; ceiling?: number }[];
};
type Feed = { warnings?: { alert: { identifier: string; sent: string; msgType?: string; info?: CapInfo[] } }[] };

/** CAP polygon "lat,lon lat,lon …" → ring of [lon, lat]. */
export function parsePolygon(s: string): [number, number][] {
  return s.trim().split(/\s+/).map((p) => { const [la, lo] = p.split(',').map(Number); return [lo, la] as [number, number]; })
    .filter(([lo, la]) => Number.isFinite(lo) && Number.isFinite(la));
}

/** Even-odd rule over all rings of an area (CAP areas list each polygon separately; holes do not occur in this feed). */
export function inArea(a: Area, lon: number, lat: number): boolean {
  if (lon < a.bbox[0] || lon > a.bbox[2] || lat < a.bbox[1] || lat > a.bbox[3]) return false;
  let inside = false;
  for (const r of a.rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** MeteoAlarm feed → warnings with German texts (English if missing), as the app needs them. */
export function parseFeed(f: Feed): ChWarning[] {
  const out: ChWarning[] = [];
  for (const { alert } of f.warnings ?? []) {
    if (alert.msgType === 'Cancel') continue;
    const infos = alert.info ?? [];
    const info = infos.find((i) => i.language?.startsWith('de')) ?? infos.find((i) => i.language?.startsWith('en')) ?? infos[0];
    if (!info) continue;
    // awareness_level "2; yellow; Moderate" … "4; red; Extreme" → 1–3 like the DWD/GeoSphere colours in the app
    const aw = Number(info.parameter?.find((p) => p.valueName === 'awareness_level')?.value.split(';')[0]);
    if (!(aw >= 2)) continue; // 1 = green (no warning)
    const areas: Area[] = (info.area ?? []).map((a) => {
      const rings = (a.polygon ?? []).map(parsePolygon).filter((r) => r.length >= 3);
      const xs = rings.flat().map((p) => p[0]), ys = rings.flat().map((p) => p[1]);
      return { name: a.areaDesc ?? '', altitude: a.altitude ?? null, ceiling: a.ceiling ?? null, rings, bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as Area['bbox'] };
    }).filter((a) => a.rings.length);
    out.push({
      id: alert.identifier, sent: alert.sent, onset: info.onset ?? info.effective ?? alert.sent, expires: info.expires ?? null,
      level: Math.min(3, aw - 1), severity: (info.severity ?? 'Moderate').toLowerCase(),
      event: info.event ?? '', headline: info.headline ?? info.event ?? 'Wetterwarnung', description: info.description ?? '', instruction: info.instruction ?? '',
      areas,
    });
  }
  return out;
}

let cache: { t: number; list: ChWarning[] } | null = null;
let loading: Promise<void> | null = null;
function refresh(): Promise<void> {
  return (loading ??= (async () => {
    try {
      const res = await fetch(FEED, { signal: AbortSignal.timeout(25_000), headers: { 'User-Agent': 'firno.de (alpine tour planner)' } });
      if (!res.ok) throw new Error(`MeteoAlarm HTTP ${res.status}`);
      cache = { t: Date.now(), list: parseFeed((await res.json()) as Feed) };
    } catch (e) { logger.warn('MeteoAlarm feed failed', String(e)); }
    finally { loading = null; }
  })());
}
/** The feed is 12 MB and takes ~8 s to load, so requests never wait for it while the copy in memory is still within
 *  MAX_AGE: the keepWarm schedule (index.ts) refreshes it every few minutes (`wait`), and an older copy only starts a
 *  refresh. */
async function warnings(wait = false): Promise<{ t: number; list: ChWarning[] }> {
  const age = cache ? Date.now() - cache.t : Infinity;
  if (age > FRESH) {
    const p = refresh();
    if (wait || age > MAX_AGE) await p;
  }
  if (!cache || Date.now() - cache.t > MAX_AGE) throw new Error('feed unavailable');
  return cache;
}

export const alertsCH = onRequest({ region: 'europe-west1', memory: '512MiB', cors: [/^http:\/\/localhost(:\d+)?$/, 'https://firno.de', 'https://firno-de.web.app'] }, async (req, res) => {
  if (req.query.warm != null) { // keepWarm schedule: refresh the feed, answer nothing
    await warnings(true).catch(() => {});
    res.set('Cache-Control', 'no-store').status(204).end();
    return;
  }
  const lat = Number(req.query.lat), lon = Number(req.query.lon);
  if (!(lat > 45 && lat < 48.5 && lon > 5.5 && lon < 11)) { res.status(400).json({ error: 'lat/lon outside Switzerland' }); return; }
  try {
    const { t, list } = await warnings();
    const now = Date.now();
    const hits = list.flatMap((w) => {
      if (w.expires && Date.parse(w.expires) < now) return [];
      const a = w.areas.find((x) => inArea(x, lon, lat));
      return a ? [{ ...w, areas: undefined, area: a.name, altitude: a.altitude, ceiling: a.ceiling }] : [];
    });
    res.set('Cache-Control', 'public, max-age=60, s-maxage=60');
    res.json({ fetched: new Date(t).toISOString(), sender: 'MeteoSchweiz', warnings: hits });
  } catch {
    res.set('Cache-Control', 'no-store');
    res.status(503).json({ error: 'MeteoAlarm feed unavailable' });
  }
});
