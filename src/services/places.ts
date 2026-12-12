// Place search (Photon), routing on trails (BRouter), emergency numbers and emergency locations.

import { codesFromBrouter, OFF } from '../lib/ways';
import { getJSON, getText, NetError } from '../lib/net';
import type { TrackPoint } from '../lib/geo';
import { haversine, pointInGeometry } from '../lib/geo';
import { regionAt } from './avalanche';

// ---------- Search ----------
export interface Place { id: string; name: string; detail: string; lat: number; lon: number; kind: string; extent?: [number, number, number, number] }

type PhotonFeature = { geometry: { coordinates: [number, number] }; properties: Record<string, string | number | number[] | undefined> };

const KIND: Record<string, string> = {
  peak: 'Gipfel', alpine_hut: 'Hütte', wilderness_hut: 'Hütte', village: 'Ort', town: 'Ort', city: 'Stadt', hamlet: 'Weiler',
  lake: 'See', saddle: 'Sattel', parking: 'Parkplatz', station: 'Bahnhof', aerialway: 'Bergbahn', viewpoint: 'Aussicht',
  bus_stop: 'Haltestelle', restaurant: 'Gasthaus', guest_house: 'Gasthaus', hotel: 'Hotel', ridge: 'Grat', water: 'Gewässer',
};

/** Place search: Photon (as you type). If Photon has not answered after PHOTON_GRACE (it is sometimes overloaded and takes
 *  15 s or more) or fails, the settled query also goes once to Nominatim; the first non-empty answer wins. Nominatim forbids
 *  autocomplete use – it is only asked after a pause of ≥ 1.5 s and at most once per second. */
export async function searchPlaces(q: string, near: { lat: number; lon: number }, signal?: AbortSignal): Promise<Place[]> {
  const coord = /^\s*(-?\d{1,2}(?:[.,]\d+)?)\s*[,; ]\s*(-?\d{1,3}(?:[.,]\d+)?)\s*$/.exec(q);
  if (coord) {
    const lat = Number(coord[1].replace(',', '.')), lon = Number(coord[2].replace(',', '.'));
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return [{ id: 'coord', name: `${lat.toFixed(5)}, ${lon.toFixed(5)}`, detail: 'Koordinate', lat, lon, kind: 'Koordinate' }];
  }
  const t0 = Date.now();
  let startNom = () => {}, timer: ReturnType<typeof setTimeout> | undefined;
  const nom = new Promise<Place[]>((res, rej) => {
    let started = false;
    const abort = () => { clearTimeout(timer); rej(new DOMException('Aborted', 'AbortError')); };
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort, { once: true });
    startNom = () => {
      if (started || signal?.aborted) return; // aborted: already rejected by the listener above
      started = true;
      const wait = Math.max(MIN_PAUSE - (Date.now() - t0), NOM_INTERVAL - (Date.now() - lastNominatim), 0);
      timer = setTimeout(() => {
        lastNominatim = Date.now();
        searchNominatim(q, near, signal).then((r) => (r.length ? res(r) : rej(EMPTY)), rej);
      }, wait);
    };
  });
  const grace = setTimeout(() => startNom(), PHOTON_GRACE);
  const ph = searchPhoton(q, near, signal).catch((e) => { startNom(); throw e; });
  try {
    return await Promise.any([ph, nom]);
  } catch (e) {
    const [pe, ne] = (e as AggregateError).errors ?? [e, e];
    if (ne === EMPTY) return [];
    throw pe;
  } finally {
    clearTimeout(grace);
  }
}
const PHOTON_GRACE = 3000, MIN_PAUSE = 1500, NOM_INTERVAL = 1100, EMPTY = new Error('empty');
let lastNominatim = 0;

async function searchPhoton(q: string, near: { lat: number; lon: number }, signal?: AbortSignal): Promise<Place[]> {
  const r = await getJSON<{ features: PhotonFeature[] }>(
    `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&lang=de&limit=8&lat=${near.lat.toFixed(3)}&lon=${near.lon.toFixed(3)}&location_bias_scale=0.4`,
    { signal, ttl: 3600_000, source: 'Ortssuche', timeout: 20000 },
  );
  return r.features.map((f, i) => {
    const p = f.properties;
    const name = String(p.name ?? p.street ?? 'Ort');
    const detail = placeDetail(p.ele, p.city ?? p.county, p.state, p.countrycode);
    const ext = p.extent as number[] | undefined;
    return {
      id: `${p.osm_type}${p.osm_id ?? i}`, name, detail, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1],
      kind: KIND[String(p.osm_value)] ?? 'Ort',
      extent: ext && ext.length === 4 ? [ext[0], ext[3], ext[2], ext[1]] : undefined,
    };
  });
}

type NominatimHit = {
  osm_type: string; osm_id: number; lat: string; lon: string; type: string; name?: string; display_name: string;
  boundingbox?: [string, string, string, string]; address?: Record<string, string>; extratags?: Record<string, string> | null;
};
/** Nominatim (OpenStreetMap Foundation) – fallback only, see searchPlaces. Results biased towards ±0.6° around `near`. */
export async function searchNominatim(q: string, near: { lat: number; lon: number }, signal?: AbortSignal): Promise<Place[]> {
  const d = 0.6, vb = [near.lon - d, near.lat + d, near.lon + d, near.lat - d].map((v) => v.toFixed(3)).join(',');
  const r = await getJSON<NominatimHit[]>(
    `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=jsonv2&limit=8&accept-language=de&addressdetails=1&extratags=1&viewbox=${vb}`,
    { signal, ttl: 3600_000, source: 'Ortssuche', timeout: 10000 },
  );
  return r.map((h) => {
    const a = h.address ?? {}, bb = h.boundingbox?.map(Number);
    return {
      id: `${h.osm_type[0]?.toUpperCase()}${h.osm_id}`, name: h.name || h.display_name.split(',')[0], lat: Number(h.lat), lon: Number(h.lon),
      detail: placeDetail(h.extratags?.ele, a.city ?? a.town ?? a.village ?? a.municipality ?? a.county, a.state, a.country_code?.toUpperCase()),
      kind: KIND[h.type] ?? 'Ort',
      extent: h.osm_type !== 'node' && bb?.length === 4 && bb.every(Number.isFinite) ? [bb[2], bb[0], bb[3], bb[1]] : undefined,
    };
  });
}

function placeDetail(ele: unknown, place: unknown, state: unknown, cc: unknown) {
  const e = typeof ele === 'number' ? Math.round(ele) : parseFloat(String(ele ?? ''));
  return [Number.isFinite(e) ? `${Math.round(e)} m` : '', place ?? '', state ?? '', cc && cc !== 'DE' ? String(cc) : ''].filter(Boolean).join(' · ');
}

export async function reverseCountry(lat: number, lon: number): Promise<{ country: string; name: string } | null> {
  try {
    const r = await getJSON<{ features: PhotonFeature[] }>(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lon}&lang=de&limit=1`, { ttl: 24 * 3600_000, source: 'Ortssuche', timeout: 6000 });
    const p = r.features[0]?.properties;
    if (!p) return null;
    return { country: String(p.countrycode ?? '').toUpperCase(), name: String(p.name ?? p.city ?? '') };
  } catch { return null; }
}

export type Country = 'DE' | 'AT' | 'CH' | 'LI' | 'IT' | 'FR' | 'SI' | 'CZ';

/** Country for an avalanche region ID (DE-BY-…, AT-07-…, CH-…, IT-32-BZ-…). */
export function countryOfRegion(id?: string | null): Country | null {
  if (!id) return null;
  return id.startsWith('DE') ? 'DE' : id.startsWith('AT') ? 'AT' : id.startsWith('CH') ? 'CH' : id.startsWith('IT') ? 'IT' : null;
}

/** Immediate rough country lookup (Alpine region) until the exact borders are loaded (countryAt). */
export function guessCountry(lat: number, lon: number): Country {
  if (lon < 9.53 && lat < 47.6 && lon > 5.95 && lat > 45.8) return 'CH';
  if (lat < 46.95 && lat > 46.15 && lon >= 9.53 && lon < 10.45) return 'CH'; // Graubünden, Engadine
  if (lat < 46.95 && lon >= 10.45 && lon < 12.2) return 'IT';               // South Tyrol, Trentino
  if (lat < 46.55) return lon > 13.7 ? 'SI' : 'IT';
  if (lon > 13.02 && lat < 48.2) return 'AT';                               // Salzburg to Vienna
  if (lat > 47.62) return 'DE';
  // Allgäu/Kleinwalsertal border area, roughly
  if (lat > 47.4 && lon > 9.9 && lon < 13.1) return lat > 47.47 || (lon > 10.15 && lon < 10.45) ? 'DE' : 'AT';
  return 'AT';
}

let countriesPromise: Promise<GeoJSON.FeatureCollection> | null = null;
/** Country at a coordinate: first via the avalanche micro-regions (exact borders in the mountains),
 *  otherwise via the national borders (public/data/countries.geojson, Natural Earth), finally a rough estimate. */
export async function countryAt(lat: number, lon: number): Promise<Country> {
  // Liechtenstein lies within the SLF regions → check the national border first
  const nearLI = lon > 9.47 && lon < 9.64 && lat > 47.04 && lat < 47.28;
  try {
    if (!nearLI) {
      const r = await regionAt(lat, lon);
      const c = countryOfRegion(r?.id);
      if (c) return c;
    }
  } catch { /* regions could not be loaded */ }
  try {
    countriesPromise ??= getJSON<GeoJSON.FeatureCollection>('/data/countries.geojson', { source: 'Staatsgrenzen' }).catch((e) => { countriesPromise = null; throw e; });
    const fc = await countriesPromise;
    // Liechtenstein first (it is partly contained in the simplified Swiss or Austrian polygons)
    const order = [...fc.features].sort((x, y) => (x.properties!.c === 'LI' ? -1 : y.properties!.c === 'LI' ? 1 : 0));
    for (const f of order) if (pointInGeometry(lon, lat, f.geometry)) return f.properties!.c as Country;
  } catch { /* offline → estimate */ }
  return guessCountry(lat, lon);
}

// ---------- Emergency numbers ----------
export interface EmergencyNumber { number: string; label: string; note?: string; primary?: boolean }
export const EMERGENCY: Record<Country, { country: string; numbers: EmergencyNumber[] }> = {
  DE: {
    country: 'Deutschland',
    numbers: [
      { number: '112', label: 'Notruf · Bergwacht · Feuerwehr', note: 'Bergwacht Bayern wird über die 112 alarmiert.', primary: true },
      { number: '110', label: 'Polizei' },
      { number: '116 117', label: 'Ärztlicher Bereitschaftsdienst' },
      { number: '089 19240', label: 'Giftnotruf München' },
    ],
  },
  AT: {
    country: 'Österreich',
    numbers: [
      { number: '140', label: 'Alpinnotruf (Bergrettung)', primary: true },
      { number: '112', label: 'Euro-Notruf', note: 'Funktioniert auch ohne eigenes Netz in jedem verfügbaren Netz.' },
      { number: '144', label: 'Rettung' },
      { number: '133', label: 'Polizei' },
      { number: '122', label: 'Feuerwehr' },
    ],
  },
  CH: {
    country: 'Schweiz',
    numbers: [
      { number: '1414', label: 'Rega (Rettungsflug, Bergrettung)', note: 'Im Wallis alarmiert die 144 die Bergrettung (Air Zermatt, Air-Glaciers).', primary: true },
      { number: '144', label: 'Sanitätsnotruf' },
      { number: '112', label: 'Euro-Notruf' },
      { number: '117', label: 'Polizei' },
      { number: '118', label: 'Feuerwehr' },
      { number: '145', label: 'Vergiftungen (Tox Info Suisse)' },
    ],
  },
  LI: {
    country: 'Liechtenstein',
    numbers: [
      { number: '112', label: 'Notruf · Bergrettung', note: 'Rettungsflüge übernimmt die Rega (1414).', primary: true },
      { number: '144', label: 'Rettungsdienst' },
      { number: '1414', label: 'Rega (Luftrettung)' },
      { number: '117', label: 'Polizei' },
      { number: '118', label: 'Feuerwehr' },
    ],
  },
  IT: {
    country: 'Italien',
    numbers: [
      { number: '112', label: 'Einheitlicher Notruf (Bergrettung)', primary: true },
      { number: '118', label: 'Rettungsdienst (wo noch nicht über 112)' },
    ],
  },
  FR: {
    country: 'Frankreich',
    numbers: [
      { number: '112', label: 'Notruf · Bergrettung (PGHM)', primary: true },
      { number: '15', label: 'Rettungsdienst (SAMU)' },
    ],
  },
  SI: {
    country: 'Slowenien',
    numbers: [
      { number: '112', label: 'Notruf · Bergrettung (GRZS)', primary: true },
      { number: '113', label: 'Polizei' },
    ],
  },
  CZ: {
    country: 'Tschechien',
    numbers: [
      { number: '112', label: 'Notruf', primary: true },
      { number: '1210', label: 'Bergwacht (Horská služba)' },
      { number: '155', label: 'Rettungsdienst' },
    ],
  },
};

// ---------- Emergency locations ----------
export type EmergencyKind = 'bergwacht' | 'feuerwehr' | 'klinik' | 'heli' | 'aed' | 'polizei';
export const EMERGENCY_KINDS: Record<EmergencyKind, { label: string; color: string }> = {
  bergwacht: { label: 'Bergwacht / Bergrettung', color: '#d6122a' },
  feuerwehr: { label: 'Feuerwehr', color: '#e8590c' },
  klinik: { label: 'Klinik', color: '#1864ab' },
  heli: { label: 'Hubschrauber-Landeplatz', color: '#2b8a3e' },
  aed: { label: 'Defibrillator (AED)', color: '#0b7a3e' },
  polizei: { label: 'Polizei', color: '#364fc7' },
};

let emPromise: Promise<GeoJSON.FeatureCollection<GeoJSON.Point>> | null = null;
export function emergencyData() {
  emPromise ??= getJSON<GeoJSON.FeatureCollection<GeoJSON.Point>>('/data/emergency.geojson', { source: 'Notfall-Standorte' }).catch((e) => { emPromise = null; throw e; });
  return emPromise;
}

export async function nearestEmergency(lat: number, lon: number, kinds: EmergencyKind[], n = 1) {
  const fc = await emergencyData();
  const q = { lat, lon };
  return fc.features
    .filter((f) => kinds.includes(f.properties!.k))
    .map((f) => ({ kind: f.properties!.k as EmergencyKind, name: (f.properties!.n as string) ?? EMERGENCY_KINDS[f.properties!.k as EmergencyKind].label, phone: f.properties!.p as string | undefined, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], dist: haversine(q, { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] }), er: !!f.properties!.e }))
    .sort((a, b) => a.dist - b.dist)
    .slice(0, n);
}

// ---------- Routing ----------
export type RoutingMode = 'hiking-mountain' | 'winter' | 'shortest' | 'straight';
export const ROUTING_MODES: readonly RoutingMode[] = ['hiking-mountain', 'winter', 'shortest', 'straight'];
/** Spot the router should avoid (radius in m). */
export interface AvoidSpot { lat: number; lon: number; r: number }

/** Custom winter profile (public/brouter/firno-winter.brf): prefers ski touring/winter hiking trails, forest roads and cleared
 *  roads, makes summer paths from T2 upwards much more expensive, avoids pistes and cross-country trails. BRouter.de accepts custom
 *  profiles via POST and returns an ID that is valid for a few hours – we upload it once per session. */
const WINTER_KEY = 'firno.brouter.winter';
let winterId: Promise<string> | null = null;
function winterProfile(fresh = false): Promise<string> {
  if (!fresh && !winterId) {
    try {
      const c = JSON.parse(sessionStorage.getItem(WINTER_KEY) ?? 'null') as { id: string; t: number } | null;
      if (c && Date.now() - c.t < 3 * 3600_000) winterId = Promise.resolve(c.id);
    } catch { /* ignore */ }
  }
  if (fresh || !winterId) {
    winterId = (async () => {
      const brf = await getText('/brouter/firno-winter.brf', { timeout: 10000, source: 'Winterprofil' });
      const r = await fetch('https://brouter.de/brouter/profile', { method: 'POST', body: brf, headers: { 'Content-Type': 'text/plain' } });
      const j = (await r.json()) as { profileid?: string; error?: string };
      if (!r.ok || !j.profileid) throw new NetError('Das Winterprofil konnte nicht geladen werden.', 'http', r.status, 'Routenplaner');
      try { sessionStorage.setItem(WINTER_KEY, JSON.stringify({ id: j.profileid, t: Date.now() })); } catch { /* ignore */ }
      return j.profileid;
    })();
    winterId.catch(() => { winterId = null; });
  }
  return winterId;
}

export async function routeBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }, mode: RoutingMode = 'hiking-mountain', signal?: AbortSignal, avoid: AvoidSpot[] = [], retry = true): Promise<TrackPoint[]> {
  const profile = mode === 'winter' ? await winterProfile(!retry) : mode;
  // soft no-go areas: crossing them is costly but possible if there is no other way
  const nogos = avoid.length ? `&nogos=${avoid.map((s) => `${s.lon.toFixed(5)},${s.lat.toFixed(5)},${Math.round(s.r)},40`).join('|')}` : '';
  const url = `https://brouter.de/brouter?lonlats=${a.lon.toFixed(6)},${a.lat.toFixed(6)}|${b.lon.toFixed(6)},${b.lat.toFixed(6)}&profile=${profile}&alternativeidx=0&format=geojson${nogos}`;
  let txt: string;
  try { txt = await getText(url, { signal, timeout: 20000, source: 'Routenplaner (BRouter)' }); }
  catch (e) {
    // expired custom profile (BRouter then responds with HTTP 500) → upload it again once
    if (mode === 'winter' && retry && e instanceof NetError && e.kind === 'http') return routeBetween(a, b, mode, signal, avoid, false);
    if (e instanceof NetError && e.kind === 'http') throw new NetError('Zwischen diesen Punkten wurde kein Weg gefunden. Punkt näher an einen Weg setzen oder „Gerade Linie“ wählen.', 'http', e.status, 'Routenplaner');
    throw e;
  }
  if (!txt.trim().startsWith('{')) {
    if (mode === 'winter' && retry && /profile/i.test(txt)) return routeBetween(a, b, mode, signal, avoid, false);
    throw new NetError(/not mapped|position/i.test(txt)
      ? 'Ein Punkt liegt zu weit abseits von Wegen. Bitte näher an einen Weg setzen.'
      : 'Zwischen diesen Punkten wurde kein Weg gefunden.', 'http', undefined, 'Routenplaner');
  }
  const gj = JSON.parse(txt) as GeoJSON.FeatureCollection<GeoJSON.LineString, { messages?: string[][] }>;
  const coords = gj.features[0]?.geometry.coordinates ?? [];
  // way type, surface and piste tags per section (src/lib/ways.ts)
  const codes = codesFromBrouter(coords, gj.features[0]?.properties?.messages);
  return coords.map((c, i) => ({ lon: c[0], lat: c[1], ele: c[2] ?? null, t: null, ...(codes ? { w: codes[i] } : {}) }));
}

export function straightLine(a: { lat: number; lon: number }, b: { lat: number; lon: number }): TrackPoint[] {
  const d = haversine(a, b);
  const n = Math.max(1, Math.ceil(d / 25));
  return Array.from({ length: n + 1 }, (_, i) => ({ lat: a.lat + ((b.lat - a.lat) * i) / n, lon: a.lon + ((b.lon - a.lon) * i) / n, ele: null, t: null, w: OFF }));
}
