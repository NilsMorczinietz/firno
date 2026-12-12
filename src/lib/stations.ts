// Snow measuring stations: avalanche warning services (avalanche.report), GeoSphere Austria (TAWES) and MeteoSwiss.
//
// Shared by the app (direct fallback) and the `stations` Cloud Function (functions/scripts/prepare.mjs copies this file),
// which collects all sources server-side and serves one compact, CDN-cached document. Pure: the caller passes the
// JSON fetcher.
import { fromLV95 } from './swiss';

export interface SnowStation { id: string; name: string; lat: number; lon: number; ele: number; hs: number | null; hs24: number | null; hs72: number | null; temp: number | null; tmin: number | null; tmax: number | null; region: string; date: string; operator: string }

/** Fetches JSON; `ttl` (ms) is how long the caller may reuse the answer, `source` names the provider in errors. */
export type FetchJSON = <T>(url: string, opts: { ttl: number; source: string }) => Promise<T>;

/** The app's area: the Alps in Bavaria, Austria, Switzerland and South Tyrol (generous rectangle). */
const AREA = { w: 5.9, e: 17.2, s: 45.8, n: 48.4 };
const inArea = (lon: number, lat: number) => lon > AREA.w && lon < AREA.e && lat > AREA.s && lat < AREA.n;

export async function lwdStations(get: FetchJSON): Promise<SnowStation[]> {
  const r = await get<GeoJSON.FeatureCollection<GeoJSON.Point>>('https://static.avalanche.report/weather_stations/stations.geojson', { ttl: 20 * 60_000, source: 'Messstationen (avalanche.report)' });
  return r.features
    .filter((f) => inArea(f.geometry.coordinates[0], f.geometry.coordinates[1]))
    .map((f, i) => {
      const p = f.properties as Record<string, number | string | null>;
      const num = (k: string) => (typeof p[k] === 'number' ? (p[k] as number) : null);
      return {
        id: `st${i}`, name: String(p.name ?? 'Station'), lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], ele: f.geometry.coordinates[2] ?? 0,
        hs: num('HS'), hs24: num('HSD24'), hs72: num('HSD72'), temp: num('LT'), tmin: num('LT_MIN'), tmax: num('LT_MAX'),
        region: String(p['LWD-Region'] ?? ''), date: String(p.date ?? ''), operator: String(p.operator ?? ''),
      };
    })
    .filter((s) => s.hs != null || s.temp != null);
}

// GeoSphere Austria (TAWES, 10-min values, CC BY 4.0): snow depth from snow gauges
const GEOSPHERE = 'https://dataset.api.hub.geosphere.at/v1/station';
type GsMeta = { stations: { id: string; name: string; lat: number; lon: number; altitude: number; is_active: boolean; state: string }[] };
type GsData = { timestamps: string[]; features: { geometry: { coordinates: [number, number] }; properties: { station: string; parameters: Record<string, { data: (number | null)[] }> } }[] };
const lastOf = (a?: (number | null)[]) => { if (!a) return { v: null, i: -1 }; for (let i = a.length - 1; i >= 0; i--) if (a[i] != null) return { v: a[i] as number, i }; return { v: null, i: -1 }; };
const title = (n: string) => n.toLowerCase().replace(/(^|[\s/(-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());

export async function geosphereStations(get: FetchJSON): Promise<SnowStation[]> {
  const meta = await get<GsMeta>(`${GEOSPHERE}/current/tawes-v1-10min/metadata`, { ttl: 24 * 3600_000, source: 'GeoSphere Austria' });
  const sts = meta.stations.filter((x) => x.is_active && inArea(x.lon, x.lat));
  if (!sts.length) return [];
  const ids = sts.map((x) => x.id).join(',');
  const cur = await get<GsData>(`${GEOSPHERE}/current/tawes-v1-10min?parameters=SCHNEE,TL&station_ids=${ids}&output_format=geojson`, { ttl: 10 * 60_000, source: 'GeoSphere Austria' });
  // Snow depth 24 h ago for the change (one query for all stations)
  const latest = cur.timestamps.map((t) => Date.parse(t)).filter(Number.isFinite).sort((a, b) => b - a)[0];
  const old = new Map<string, number>();
  if (latest) {
    const t0 = new Date(latest - 24 * 3600_000), t1 = new Date(latest - 24 * 3600_000 + 10 * 60_000);
    const iso = (d: Date) => d.toISOString().slice(0, 16);
    try {
      const hist = await get<GsData>(`${GEOSPHERE}/historical/tawes-v1-10min?parameters=SCHNEE&station_ids=${ids}&start=${iso(t0)}&end=${iso(t1)}&output_format=geojson`, { ttl: 10 * 60_000, source: 'GeoSphere Austria' });
      for (const f of hist.features) { const v = lastOf(f.properties.parameters.SCHNEE?.data).v; if (v != null) old.set(f.properties.station, v); }
    } catch { /* the change is optional */ }
  }
  const byId = new Map(sts.map((x) => [x.id, x]));
  return cur.features.flatMap((f): SnowStation[] => {
    const m = byId.get(f.properties.station);
    if (!m) return [];
    const hs = lastOf(f.properties.parameters.SCHNEE?.data), tl = lastOf(f.properties.parameters.TL?.data);
    if (hs.v == null && tl.v == null) return [];
    const ts = cur.timestamps[Math.max(hs.i, tl.i)] ?? '';
    const o = old.get(m.id);
    return [{
      id: `gs${m.id}`, name: title(m.name), lat: m.lat, lon: m.lon, ele: m.altitude, hs: hs.v, hs24: hs.v != null && o != null ? hs.v - o : null, hs72: null,
      temp: tl.v, tmin: null, tmax: null, region: m.state, date: ts, operator: 'GeoSphere Austria',
    }];
  });
}

/** MeteoSwiss: automatically measured snow depth (10-minute values, ~75 stations, Open Government Data via geo.admin.ch).
 *  The SLF measuring networks (IMIS) cannot be used without permission. */
export async function meteoswissStations(get: FetchJSON): Promise<SnowStation[]> {
  type P = { station_name: string; value: number | null; reference_ts: string; altitude: string };
  const r = await get<GeoJSON.FeatureCollection<GeoJSON.Point, P>>('https://data.geo.admin.ch/ch.meteoschweiz.messwerte-schneehoehe-automatisch-10min/ch.meteoschweiz.messwerte-schneehoehe-automatisch-10min_de.json',
    { ttl: 10 * 60_000, source: 'MeteoSchweiz (Messwerte)' });
  return r.features.flatMap((f): SnowStation[] => {
    const [e, n] = f.geometry.coordinates;
    const { lat, lon } = fromLV95(e, n);
    const p = f.properties;
    if (p.value == null || p.value < 0) return [];
    return [{ id: `ms${f.id}`, name: p.station_name, lat, lon, ele: Number(p.altitude) || 0, hs: p.value, hs24: null, hs72: null, temp: null, tmin: null, tmax: null, region: 'Schweiz', date: p.reference_ts, operator: 'MeteoSchweiz' }];
  });
}

/** All sources; if one fails the others remain (`failed` names the ones that did). Throws only if none delivered. */
export async function collectStations(get: FetchJSON): Promise<{ stations: SnowStation[]; failed: string[] }> {
  const names = ['avalanche.report', 'GeoSphere Austria', 'MeteoSchweiz'];
  const res = await Promise.allSettled([lwdStations(get), geosphereStations(get), meteoswissStations(get)]);
  const stations = res.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  const failed = names.filter((_, i) => res[i].status === 'rejected');
  const err = res.find((r) => r.status === 'rejected');
  if (!stations.length && err) throw (err as PromiseRejectedResult).reason;
  return { stations, failed };
}

// ---------- Compact transport form (the function's response) ----------
// Columns instead of objects: about half the size before compression; coordinates to ~10 m, values to 1 decimal.
const COLS = ['id', 'name', 'lat', 'lon', 'ele', 'hs', 'hs24', 'hs72', 'temp', 'tmin', 'tmax', 'region', 'date', 'operator'] as const;
export interface StationsDoc { v: 1; fetched: string; failed: string[]; cols: typeof COLS; rows: (string | number | null)[][] }

const r1 = (x: number | null) => (x == null ? null : Math.round(x * 10) / 10);
export function packStations(stations: SnowStation[], failed: string[], fetched = new Date()): StationsDoc {
  return {
    v: 1, fetched: fetched.toISOString(), failed, cols: COLS,
    rows: stations.map((s) => [s.id, s.name, Math.round(s.lat * 1e4) / 1e4, Math.round(s.lon * 1e4) / 1e4, Math.round(s.ele), r1(s.hs), r1(s.hs24), r1(s.hs72), r1(s.temp), r1(s.tmin), r1(s.tmax), s.region, s.date, s.operator]),
  };
}

/** Inverse of packStations; null if the document is not in the expected shape (the caller then falls back). */
export function unpackStations(d: unknown): SnowStation[] | null {
  const doc = d as Partial<StationsDoc> | null;
  if (!doc || doc.v !== 1 || !Array.isArray(doc.rows) || !Array.isArray(doc.cols) || doc.cols.join() !== COLS.join()) return null;
  return doc.rows.map((r) => Object.fromEntries(COLS.map((c, i) => [c, r[i]])) as unknown as SnowStation);
}
