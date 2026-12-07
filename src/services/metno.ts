// Backup weather service: MET Norway Locationforecast 2.0 (ECMWF-based, free, CORS, CC BY 4.0).
// Used only when Open-Meteo fails and no stored answer is left. The response is converted into Open-Meteo's shape so the
// rest of firno works unchanged. It has less data: no past hours (new snow and wind of the last 72 h are unknown), no
// snow depth, snowfall derived from precipitation and temperature, freezing level and solar radiation estimated, hourly
// steps only for ~2.5 days (then 6-hourly, interpolated here).

import { getJSON } from '../lib/net';
import { sunPosition, sunTimes } from '../lib/sun';

const TZ = 'Europe/Berlin';

type Details = Record<string, number | undefined>;
type Step = {
  time: string;
  data: {
    instant: { details: Details };
    next_1_hours?: { summary: { symbol_code: string }; details: Details };
    next_6_hours?: { summary: { symbol_code: string }; details: Details };
  };
};
type MetResp = { geometry: { coordinates: [number, number, number] }; properties: { timeseries: Step[] } };

/** Open-Meteo shaped response (see weather.ts) */
export type OMLike = {
  latitude: number; longitude: number; elevation: number;
  current: Record<string, number>;
  hourly: Record<string, (number | null)[]> & { time: string[] };
  daily: Record<string, (number | null)[]> & { time: string[]; sunrise: string[]; sunset: string[] };
};

const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** Local time as Open-Meteo writes it: "2026-12-08T14:00" */
const local = (ms: number) => fmt.format(new Date(ms)).replace(' ', 'T');

/** MET Norway symbol → WMO weather code (as used by Open-Meteo) */
export function wmoOf(symbol: string | undefined, temp: number): number {
  const s = (symbol ?? '').replace(/_(day|night|polartwilight)$/, '');
  if (s.includes('thunder')) return 95;
  if (s === 'clearsky') return 0;
  if (s === 'fair') return 1;
  if (s === 'partlycloudy') return 2;
  if (s === 'cloudy') return 3;
  if (s === 'fog') return 45;
  const heavy = s.startsWith('heavy'), light = s.startsWith('light');
  if (s.includes('sleet')) return temp <= 0 ? (s.includes('showers') ? 85 : 73) : (s.includes('showers') ? 80 : 61);
  if (s.includes('snow')) return s.includes('showers') ? (heavy ? 86 : 85) : heavy ? 75 : light ? 71 : 73;
  if (s.includes('rain')) return s.includes('showers') ? (heavy ? 82 : light ? 80 : 81) : heavy ? 65 : light ? 61 : 63;
  return 3;
}

/** Snow share of precipitation by temperature; 1 mm water ≈ 0.7 cm fresh snow (as Open-Meteo). */
const snowCm = (mm: number, t: number) => mm * 0.7 * Math.max(0, Math.min(1, (1.5 - t) / 2));

/** Clear-sky radiation (Meinel) reduced by cloud cover – only to keep the firn/wet-snow model running. */
function radiation(lat: number, lon: number, ms: number, cloud: number) {
  const alt = sunPosition(lat, lon, new Date(ms - 1800_000)).altitude;
  if (alt <= 0) return { dni: 0, dhi: 0 };
  const sin = Math.sin((alt * Math.PI) / 180);
  const clear = 1353 * 0.7 ** ((1 / sin) ** 0.678);
  return { dni: clear * (1 - cloud / 100) ** 2, dhi: (70 + 150 * (cloud / 100)) * sin };
}

export async function metnoForecast(lat: number, lon: number, elevation?: number | null, signal?: AbortSignal): Promise<OMLike> {
  const alt = elevation != null ? `&altitude=${Math.round(elevation)}` : '';
  const r = await getJSON<MetResp>(`https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}${alt}`,
    { ttl: 30 * 60_000, persist: true, staleOk: 6 * 3600_000, signal, source: 'Ersatz-Wetterdienst (MET Norway)' });
  return convert(r, lat, lon, elevation ?? r.geometry.coordinates[2] ?? 0);
}

export function convert(r: MetResp, lat: number, lon: number, ele: number): OMLike {
  const ts = r.properties.timeseries.map((s) => ({ ...s, ms: Date.parse(s.time) }));
  const keys = ['temperature_2m', 'precipitation', 'snowfall', 'freezing_level_height', 'wind_speed_10m', 'wind_gusts_10m', 'wind_direction_10m', 'weather_code', 'cloud_cover', 'snow_depth', 'direct_normal_irradiance', 'diffuse_radiation'];
  const hourly = { time: [] as string[], ...Object.fromEntries(keys.map((k) => [k, [] as (number | null)[]])) } as OMLike['hourly'];
  const H = 3600_000;
  for (let k = 0; k < ts.length - 1; k++) {
    const a = ts[k], b = ts[k + 1];
    const steps = Math.max(1, Math.round((b.ms - a.ms) / H));
    const p1 = a.data.next_1_hours, p6 = a.data.next_6_hours;
    const mm = steps === 1 ? p1?.details.precipitation_amount ?? 0 : (p6?.details.precipitation_amount ?? 0) / 6;
    const symbol = steps === 1 ? p1?.summary.symbol_code : p6?.summary.symbol_code;
    const A = a.data.instant.details, B = b.data.instant.details;
    for (let j = 0; j < steps; j++) {
      const f = j / steps, ms = a.ms + j * H;
      const lerp = (key: string) => { const x = A[key], y = B[key] ?? x; return x == null ? null : x + ((y ?? x) - x) * f; };
      const t = lerp('air_temperature') ?? 0, cloud = lerp('cloud_area_fraction') ?? 0, wind = (lerp('wind_speed') ?? 0) * 3.6;
      const gust = A.wind_speed_of_gust != null ? (lerp('wind_speed_of_gust') ?? 0) * 3.6 : wind * 1.6; // gusts estimated where not given
      const rad = radiation(lat, lon, ms, cloud);
      const row: Record<string, number | null> = {
        temperature_2m: t, precipitation: mm, snowfall: snowCm(mm, t), freezing_level_height: Math.max(0, ele + t / 0.0065),
        wind_speed_10m: wind, wind_gusts_10m: gust, wind_direction_10m: A.wind_from_direction ?? null, weather_code: wmoOf(symbol, t),
        cloud_cover: cloud, snow_depth: null, direct_normal_irradiance: rad.dni, diffuse_radiation: rad.dhi,
      };
      hourly.time.push(local(ms));
      for (const key of keys) hourly[key].push(row[key]);
    }
  }
  // Daily values from the hours
  const byDay = new Map<string, number[]>();
  hourly.time.forEach((t, i) => { const d = t.slice(0, 10); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d)!.push(i); });
  const days = [...byDay.entries()].filter(([, idx]) => idx.length >= 12); // only (nearly) complete days
  const col = (key: string, idx: number[]) => idx.map((i) => hourly[key][i] ?? 0);
  const daily = {
    time: days.map(([d]) => d),
    sunrise: days.map(([d]) => local(sunTimes(lat, lon, d).sunrise.getTime())),
    sunset: days.map(([d]) => local(sunTimes(lat, lon, d).sunset.getTime())),
    weather_code: days.map(([, idx]) => Math.max(...idx.filter((i) => { const h = Number(hourly.time[i].slice(11, 13)); return h >= 7 && h <= 18; }).map((i) => hourly.weather_code[i] ?? 0), 0)),
    temperature_2m_max: days.map(([, idx]) => Math.max(...col('temperature_2m', idx))),
    temperature_2m_min: days.map(([, idx]) => Math.min(...col('temperature_2m', idx))),
    snowfall_sum: days.map(([, idx]) => col('snowfall', idx).reduce((x, y) => x + y, 0)),
    precipitation_sum: days.map(([, idx]) => col('precipitation', idx).reduce((x, y) => x + y, 0)),
    precipitation_probability_max: days.map(() => null),
    wind_speed_10m_max: days.map(([, idx]) => Math.max(...col('wind_speed_10m', idx))),
    wind_gusts_10m_max: days.map(([, idx]) => Math.max(...col('wind_gusts_10m', idx))),
    sunshine_duration: days.map(([, idx]) => idx.reduce((s, i) => s + ((hourly.direct_normal_irradiance[i] ?? 0) > 120 ? 3600 : 0), 0)),
  } as unknown as OMLike['daily'];
  const now = ts[0]?.data.instant.details ?? {};
  const t0 = now.air_temperature ?? 0, w0 = (now.wind_speed ?? 0) * 3.6;
  return {
    latitude: lat, longitude: lon, elevation: ele,
    current: {
      temperature_2m: t0, apparent_temperature: now.apparent_air_temperature ?? t0, weather_code: wmoOf(ts[0]?.data.next_1_hours?.summary.symbol_code, t0),
      wind_speed_10m: w0, wind_gusts_10m: now.wind_speed_of_gust != null ? now.wind_speed_of_gust * 3.6 : w0 * 1.6, wind_direction_10m: now.wind_from_direction ?? 0,
      snow_depth: null as unknown as number, cloud_cover: now.cloud_area_fraction ?? 0, relative_humidity_2m: now.relative_humidity ?? 0,
      is_day: sunPosition(lat, lon, new Date()).altitude > 0 ? 1 : 0,
    },
    hourly, daily,
  };
}
