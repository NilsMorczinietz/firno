// Weather & snow: Open-Meteo (model), DWD warnings via Bright Sky, measuring stations (avalanche.report).

import { getJSON, NetError } from '../lib/net';
import { metnoForecast } from './metno';
import { countryAt } from './places';
import { fromLV95 } from '../lib/swiss';
import { driftReview, type DriftReview, type PastHour } from '../lib/drift';

const OM = 'https://api.open-meteo.com/v1/forecast';
const TZ = 'Europe/Berlin';

export interface WeatherNow {
  temp: number; feels: number; code: number; wind: number; gust: number; windDir: number;
  snowDepth: number | null; cloud: number; humidity: number; isDay: boolean;
}
export interface WeatherDay {
  date: string; code: number; tmax: number; tmin: number; snow: number; precip: number; precipProb: number | null;
  windMax: number; gustMax: number; sunrise: string; sunset: string; sunshine: number;
}
/** One model hour of the whole series (3 days back, 6 days ahead) – basis for the conditions on a planned tour day. */
export interface SeriesHour {
  t: number; temp: number; snow: number; precip: number; wind: number; gust: number; dir: number | null; cloud: number;
  freezing: number | null; snowDepth: number | null;
  /** Direct normal irradiance and diffuse horizontal irradiance (W/m², mean of the preceding hour) */
  dni: number; dhi: number;
}
export interface WeatherHour { time: string; temp: number; precip: number; snow: number; freezing: number | null; wind: number; gust: number; code: number; cloud: number }
export interface Forecast {
  lat: number; lon: number; elevation: number;
  now: WeatherNow; days: WeatherDay[]; hours: WeatherHour[];
  newSnow24: number; newSnow72: number;
  /** Wind and new snow of the last 72 hours with a wind-drifted snow estimate */
  past72: DriftReview;
  freezingNow: number | null;
  /** Freezing level (m a.s.l.) for every model hour (3 days back, 6 days ahead), t = epoch ms */
  freezing: { t: number; v: number | null }[];
  series: SeriesHour[];
  /** From the backup service (MET Norway): no past hours and no snow depth – the 72-h review is unknown */
  backup?: boolean;
}

type OMResp = {
  latitude: number; longitude: number; elevation: number;
  current: Record<string, number>;
  hourly: Record<string, (number | null)[]> & { time: string[] };
  daily: Record<string, (number | null)[]> & { time: string[]; sunrise: string[]; sunset: string[] };
};

const CURRENT = 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m,snow_depth,cloud_cover,relative_humidity_2m,is_day';
const HOURLY = 'temperature_2m,precipitation,snowfall,freezing_level_height,wind_speed_10m,wind_gusts_10m,wind_direction_10m,weather_code,cloud_cover';
/** Only for single points (route, tapped spot): snow depth and radiation per hour – the map's weather spots don't need them. */
const HOURLY_EXTRA = ',snow_depth,direct_normal_irradiance,diffuse_radiation';
const DAILY = 'weather_code,temperature_2m_max,temperature_2m_min,snowfall_sum,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,sunrise,sunset,sunshine_duration';

function mapResp(r: OMResp): Forecast {
  const c = r.current;
  const h = r.hourly;
  const nowIso = new Date().toISOString().slice(0, 13);
  // Index of the current hour (times are local → compare roughly via Date)
  const nowMs = Date.now();
  let idx = h.time.findIndex((t) => new Date(t).getTime() > nowMs);
  if (idx < 0) idx = h.time.length - 1;
  void nowIso;
  const sumSnow = (hrs: number) => {
    let s = 0;
    for (let i = Math.max(0, idx - hrs); i < idx; i++) s += h.snowfall[i] ?? 0;
    return s;
  };
  const hours: WeatherHour[] = h.time.slice(idx, idx + 72).map((time, k) => {
    const i = idx + k;
    return {
      time, temp: h.temperature_2m[i] ?? 0, precip: h.precipitation[i] ?? 0, snow: h.snowfall[i] ?? 0,
      freezing: h.freezing_level_height[i], wind: h.wind_speed_10m[i] ?? 0, gust: h.wind_gusts_10m[i] ?? 0,
      code: h.weather_code[i] ?? 0, cloud: h.cloud_cover[i] ?? 0,
    };
  });
  const past: PastHour[] = [];
  for (let i = Math.max(0, idx - 72); i < idx; i++) {
    past.push({ snow: h.snowfall[i] ?? 0, wind: h.wind_speed_10m[i] ?? 0, gust: h.wind_gusts_10m[i] ?? 0, dir: h.wind_direction_10m?.[i] ?? null, temp: h.temperature_2m[i] ?? 0, precip: h.precipitation[i] ?? 0 });
  }
  const d = r.daily;
  const todayStr = new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
  const days: WeatherDay[] = d.time.map((date, i) => ({
    date, code: d.weather_code[i] ?? 0, tmax: d.temperature_2m_max[i] ?? 0, tmin: d.temperature_2m_min[i] ?? 0,
    snow: d.snowfall_sum[i] ?? 0, precip: d.precipitation_sum[i] ?? 0, precipProb: d.precipitation_probability_max[i],
    windMax: d.wind_speed_10m_max[i] ?? 0, gustMax: d.wind_gusts_10m_max[i] ?? 0,
    sunrise: d.sunrise[i], sunset: d.sunset[i], sunshine: (d.sunshine_duration[i] ?? 0) / 3600,
  })).filter((x) => x.date >= todayStr);
  return {
    lat: r.latitude, lon: r.longitude, elevation: r.elevation,
    now: {
      temp: c.temperature_2m, feels: c.apparent_temperature, code: c.weather_code, wind: c.wind_speed_10m, gust: c.wind_gusts_10m,
      windDir: c.wind_direction_10m, snowDepth: c.snow_depth ?? null, cloud: c.cloud_cover, humidity: c.relative_humidity_2m, isDay: c.is_day === 1,
    },
    days, hours, newSnow24: sumSnow(24), newSnow72: sumSnow(72), past72: driftReview(past, c.snow_depth ?? null), freezingNow: h.freezing_level_height[idx] ?? null,
    freezing: h.time.map((t, i) => ({ t: new Date(t).getTime(), v: h.freezing_level_height[i] ?? null })),
    series: h.time.map((t, i) => ({
      t: new Date(t).getTime(), temp: h.temperature_2m[i] ?? 0, snow: h.snowfall[i] ?? 0, precip: h.precipitation[i] ?? 0,
      wind: h.wind_speed_10m[i] ?? 0, gust: h.wind_gusts_10m[i] ?? 0, dir: h.wind_direction_10m?.[i] ?? null, cloud: h.cloud_cover[i] ?? 0,
      freezing: h.freezing_level_height[i] ?? null, snowDepth: h.snow_depth?.[i] ?? null,
      dni: h.direct_normal_irradiance?.[i] ?? 0, dhi: h.diffuse_radiation?.[i] ?? 0,
    })),
  };
}

function url(lat: string, lon: string, elev?: string, extra = false) {
  return `${OM}?latitude=${lat}&longitude=${lon}${elev ? `&elevation=${elev}` : ''}&current=${CURRENT}&hourly=${HOURLY}${extra ? HOURLY_EXTRA : ''}&daily=${DAILY}&timezone=${encodeURIComponent(TZ)}&past_days=3&forecast_days=6&wind_speed_unit=kmh`;
}

export async function forecastAt(lat: number, lon: number, elevation?: number | null, signal?: AbortSignal): Promise<Forecast> {
  try {
    const r = await getJSON<OMResp>(url(lat.toFixed(4), lon.toFixed(4), elevation != null ? String(Math.round(elevation)) : undefined, true), { ttl: 10 * 60_000, persist: true, staleOk: 3 * 3600_000, signal, source: 'Wetterdienst (Open-Meteo)' });
    return mapResp(r);
  } catch (e) {
    // Open-Meteo down or rate-limited and nothing stored: fall back to MET Norway (less data, see metno.ts)
    if (e instanceof NetError && (e.kind === 'aborted' || e.kind === 'notfound')) throw e;
    try {
      return { ...mapResp(await metnoForecast(lat, lon, elevation, signal)), backup: true };
    } catch { throw e; }
  }
}

export interface WeatherSpot { id: string; name: string; lat: number; lon: number; ele: number; kind: 'gipfel' | 'tal' }

// Weather spots: summits and valley towns in the Alps (elevation is passed to the model → summit values).
// Only the spots in the visible map extent are loaded (MapView.tsx).
const S = (id: string, name: string, lat: number, lon: number, ele: number, kind: 'gipfel' | 'tal'): WeatherSpot => ({ id, name, lat, lon, ele, kind });
export const SPOTS: WeatherSpot[] = [
  // Allgäu
  S('nebelhorn', 'Nebelhorn', 47.4214, 10.3436, 2224, 'gipfel'), S('fellhorn', 'Fellhorn', 47.3511, 10.2242, 2038, 'gipfel'),
  S('ifen', 'Hoher Ifen', 47.3547, 10.1006, 2230, 'gipfel'), S('hochgrat', 'Hochgrat', 47.4936, 10.0786, 1834, 'gipfel'),
  S('gruenten', 'Grünten', 47.5614, 10.3331, 1738, 'gipfel'), S('iseler', 'Iseler', 47.4794, 10.4339, 1876, 'gipfel'),
  S('breitenberg', 'Breitenberg', 47.5428, 10.5778, 1838, 'gipfel'), S('tegelberg', 'Tegelberg', 47.5622, 10.7686, 1881, 'gipfel'),
  S('oberstdorf', 'Oberstdorf', 47.4097, 10.2792, 813, 'tal'), S('balderschwang', 'Balderschwang', 47.4686, 10.0956, 1044, 'tal'),
  S('hindelang', 'Bad Hindelang', 47.5050, 10.3719, 825, 'tal'), S('fuessen', 'Füssen', 47.5697, 10.7006, 808, 'tal'),
  // Bavarian Alps
  S('zugspitze', 'Zugspitze', 47.4211, 10.9853, 2962, 'gipfel'), S('garmisch', 'Garmisch-Partenkirchen', 47.4917, 11.0955, 708, 'tal'),
  S('wendelstein', 'Wendelstein', 47.7036, 12.0122, 1838, 'gipfel'), S('bayrischzell', 'Bayrischzell', 47.6739, 12.0119, 802, 'tal'),
  S('jenner', 'Jenner', 47.5764, 13.0225, 1874, 'gipfel'), S('berchtesgaden', 'Berchtesgaden', 47.6314, 13.0017, 572, 'tal'),
  // Vorarlberg, Tyrol
  S('lech', 'Lech', 47.2083, 10.1417, 1444, 'tal'), S('damuels', 'Damüls', 47.2803, 9.8917, 1431, 'tal'), S('schruns', 'Schruns', 47.0800, 9.9167, 690, 'tal'),
  S('valluga', 'Valluga', 47.1578, 10.2131, 2809, 'gipfel'), S('stanton', 'St. Anton am Arlberg', 47.1297, 10.2683, 1304, 'tal'),
  S('galtuer', 'Galtür', 46.9683, 10.1856, 1584, 'tal'),
  S('hafelekar', 'Hafelekar', 47.3122, 11.3858, 2269, 'gipfel'), S('innsbruck', 'Innsbruck', 47.2692, 11.4041, 574, 'tal'),
  S('patscherkofel', 'Patscherkofel', 47.2089, 11.4611, 2246, 'gipfel'),
  S('gaislachkogl', 'Gaislachkogl', 46.9437, 10.9733, 3058, 'gipfel'), S('soelden', 'Sölden', 46.9656, 11.0076, 1368, 'tal'), S('obergurgl', 'Obergurgl', 46.8703, 11.0275, 1907, 'tal'),
  S('hintertux', 'Hintertux', 47.1103, 11.6806, 1500, 'tal'), S('mayrhofen', 'Mayrhofen', 47.1667, 11.8667, 630, 'tal'),
  S('kitzbuehelerhorn', 'Kitzbüheler Horn', 47.4561, 12.4386, 1996, 'gipfel'), S('kitzbuehel', 'Kitzbühel', 47.4464, 12.3922, 762, 'tal'),
  S('lienz', 'Lienz', 46.8297, 12.7697, 673, 'tal'),
  // Salzburg, Styria, Carinthia
  S('schmittenhoehe', 'Schmittenhöhe', 47.3292, 12.7375, 1965, 'gipfel'), S('zellamsee', 'Zell am See', 47.3256, 12.7944, 757, 'tal'),
  S('sonnblick', 'Hoher Sonnblick', 47.0542, 12.9578, 3106, 'gipfel'), S('badgastein', 'Bad Gastein', 47.1150, 13.1342, 1002, 'tal'),
  S('obertauern', 'Obertauern', 47.2500, 13.5667, 1740, 'tal'), S('heiligenblut', 'Heiligenblut', 47.0397, 12.8414, 1288, 'tal'),
  S('dachstein', 'Dachstein (Hunerkogel)', 47.4703, 13.6267, 2687, 'gipfel'), S('ramsau', 'Ramsau am Dachstein', 47.4206, 13.6544, 1135, 'tal'),
  S('planai', 'Planai', 47.3697, 13.6928, 1906, 'gipfel'), S('schladming', 'Schladming', 47.3933, 13.6872, 745, 'tal'),
  S('dobratsch', 'Dobratsch', 46.6036, 13.6719, 2166, 'gipfel'), S('kleinkirchheim', 'Bad Kleinkirchheim', 46.8131, 13.7967, 1087, 'tal'),
  S('nassfeld', 'Nassfeld', 46.5603, 13.2800, 1530, 'tal'),
  // Switzerland
  S('saentis', 'Säntis', 47.2494, 9.3433, 2502, 'gipfel'), S('pilatus', 'Pilatus', 46.9789, 8.2539, 2128, 'gipfel'),
  S('weissfluhjoch', 'Weissfluhjoch', 46.8333, 9.8064, 2690, 'gipfel'), S('davos', 'Davos', 46.8027, 9.8360, 1560, 'tal'), S('klosters', 'Klosters', 46.8697, 9.8814, 1191, 'tal'),
  S('arosaweisshorn', 'Weisshorn (Arosa)', 46.7892, 9.6458, 2653, 'gipfel'), S('arosa', 'Arosa', 46.7833, 9.6797, 1775, 'tal'), S('lenzerheide', 'Lenzerheide', 46.7283, 9.5583, 1470, 'tal'),
  S('corvatsch', 'Corvatsch', 46.4181, 9.8217, 3303, 'gipfel'), S('stmoritz', 'St. Moritz', 46.4908, 9.8355, 1822, 'tal'),
  S('titlis', 'Titlis', 46.7722, 8.4378, 3238, 'gipfel'), S('engelberg', 'Engelberg', 46.8197, 8.4036, 1000, 'tal'),
  S('gemsstock', 'Gemsstock', 46.6022, 8.6111, 2961, 'gipfel'), S('andermatt', 'Andermatt', 46.6356, 8.5939, 1437, 'tal'),
  S('jungfraujoch', 'Jungfraujoch', 46.5475, 7.9853, 3466, 'gipfel'), S('grindelwald', 'Grindelwald', 46.6242, 8.0414, 1034, 'tal'),
  S('adelboden', 'Adelboden', 46.4925, 7.5603, 1353, 'tal'), S('gstaad', 'Gstaad', 46.4747, 7.2861, 1050, 'tal'),
  S('montfort', 'Mont Fort', 46.0828, 7.3189, 3329, 'gipfel'), S('verbier', 'Verbier', 46.0961, 7.2286, 1500, 'tal'),
  S('gornergrat', 'Gornergrat', 45.9839, 7.7847, 3089, 'gipfel'), S('zermatt', 'Zermatt', 46.0207, 7.7491, 1608, 'tal'), S('saasfee', 'Saas-Fee', 46.1081, 7.9286, 1800, 'tal'),
  // South Tyrol
  S('sulden', 'Sulden', 46.5167, 10.5833, 1906, 'tal'), S('sterzing', 'Sterzing', 46.8956, 11.4333, 948, 'tal'),
  S('kronplatz', 'Kronplatz', 46.7383, 11.9556, 2275, 'gipfel'), S('corvara', 'Corvara', 46.5497, 11.8742, 1568, 'tal'),
];

/** What a weather tile on the map shows – requested with as few variables as possible: Open-Meteo counts every location
 *  and every block of 10 variables as a separate call against the per-connection limit. */
export interface SpotWeather { now: { temp: number; code: number; isDay: boolean; snowDepth: number | null; wind: number; gust: number }; newSnow24: number }

export async function forecastSpots(spots: WeatherSpot[], signal?: AbortSignal): Promise<Map<string, SpotWeather>> {
  type R = { current: Record<string, number>; hourly: { time: string[]; snowfall: (number | null)[] } };
  const r = await getJSON<R[] | R>(
    `${OM}?latitude=${spots.map((s) => s.lat).join(',')}&longitude=${spots.map((s) => s.lon).join(',')}&elevation=${spots.map((s) => s.ele).join(',')}`
    + `&current=temperature_2m,weather_code,wind_speed_10m,wind_gusts_10m,snow_depth,is_day&hourly=snowfall&past_days=1&forecast_days=1&timezone=${encodeURIComponent(TZ)}&wind_speed_unit=kmh`,
    { ttl: 15 * 60_000, persist: true, staleOk: 3 * 3600_000, signal, source: 'Wetterdienst (Open-Meteo)' },
  );
  const arr = Array.isArray(r) ? r : [r];
  const now = Date.now();
  return new Map(arr.map((x, i) => {
    const c = x.current;
    const newSnow24 = x.hourly.time.reduce((sum, t, k) => { const ms = new Date(t).getTime(); return ms <= now && ms > now - 24 * 3600_000 ? sum + (x.hourly.snowfall[k] ?? 0) : sum; }, 0);
    return [spots[i].id, { now: { temp: c.temperature_2m, code: c.weather_code, isDay: c.is_day === 1, snowDepth: c.snow_depth ?? null, wind: c.wind_speed_10m, gust: c.wind_gusts_10m }, newSnow24 }];
  }));
}

/** Historical weather on the tour day (for analysis in the browser if the Function hasn't added anything yet). */
export async function historicDay(lat: number, lon: number, date: string, elevation?: number | null) {
  const old = Date.now() - new Date(date).getTime() > 6 * 86400_000;
  const base = old ? 'https://archive-api.open-meteo.com/v1/archive' : 'https://api.open-meteo.com/v1/forecast';
  const r = await getJSON<{ daily: Record<string, (number | null)[]> }>(
    `${base}?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}${elevation != null ? `&elevation=${Math.round(elevation)}` : ''}&start_date=${date}&end_date=${date}&daily=weather_code,temperature_2m_max,temperature_2m_min,snowfall_sum,precipitation_sum,wind_speed_10m_max&timezone=${encodeURIComponent(TZ)}`,
    { ttl: 24 * 3600_000, persist: true, staleOk: 365 * 86400_000, source: 'Wetterarchiv (Open-Meteo)' },
  );
  const d = r.daily;
  return { code: d.weather_code?.[0] ?? null, tmax: d.temperature_2m_max?.[0] ?? null, tmin: d.temperature_2m_min?.[0] ?? null, snow: d.snowfall_sum?.[0] ?? null, precip: d.precipitation_sum?.[0] ?? null, wind: d.wind_speed_10m_max?.[0] ?? null };
}

// ---------- DWD warnings (Bright Sky) ----------
export interface Alert {
  id: string; headline: string; event: string; description: string; instruction: string;
  severity: 'minor' | 'moderate' | 'severe' | 'extreme'; onset: string; expires: string | null; level: number;
  /** Time of issue (shown where the source requires it – MeteoAlarm) */
  issued?: string;
}

/** DWD headlines come half in capitals („Amtliche WARNUNG vor STRENGEM FROST“) → normal casing, same wording.
 *  A capitalised word followed by another one is an adjective (lower case), otherwise a noun. */
export function readableHeadline(h: string): string {
  const w = h.split(/(\s+)/);
  const caps = (x: string) => /^[A-ZÄÖÜ]{2,}[A-ZÄÖÜß-]*$/.test(x);
  return w.map((x, i) => {
    if (!caps(x)) return x;
    const next = w.slice(i + 1).find((y) => y.trim());
    const lower = x.toLowerCase();
    return i > 0 && next && caps(next) ? lower : lower.charAt(0).toUpperCase() + lower.slice(1);
  }).join('');
}

/** DWD instructions: „Hinweis auf: mögliche Frostschäden. Handlungsempfehlungen: ggf. …“ → plain sentences. */
export function tidyInstruction(t: string): string {
  return t.replace(/Hinweis auf:\s*/gi, '').replace(/\s*Handlungsempfehlungen:\s*/gi, ' ').replace(/\s+/g, ' ').trim()
    .replace(/(^|[.!?]\s+)([a-zäöü])/g, (_, a: string, b: string) => a + b.toUpperCase());
}

/** Mountain-relevant events first among warnings of the same level (frost or slippery roads matter less on a tour). */
const MINOR_EVENT = /FROST|GLÄTTE|GLATTEIS|NEBEL|HITZE|UV-/i;

/** Source of the warnings. `supported = false`: no freely accessible source exists for this country → link only.
 *  `via`: distributed through MeteoAlarm (their terms: name the service, time of issue, link, delay disclaimer). */
export interface AlertSource { name: string; short: string; url: string; supported: boolean; via?: 'meteoalarm' }
const ALERT_SOURCES: Record<string, AlertSource> = {
  DE: { name: 'Deutscher Wetterdienst', short: 'DWD', url: 'https://www.dwd.de/DE/wetter/warnungen/warnWetter_node.html', supported: true },
  AT: { name: 'GeoSphere Austria', short: 'GeoSphere', url: 'https://warnungen.zamg.at/', supported: true },
  CH: { name: 'MeteoSchweiz', short: 'MeteoSchweiz', url: 'https://www.meteoschweiz.admin.ch/wetter/gefahren.html', supported: true, via: 'meteoalarm' },
  LI: { name: 'MeteoSchweiz', short: 'MeteoSchweiz', url: 'https://www.meteoschweiz.admin.ch/wetter/gefahren.html', supported: true, via: 'meteoalarm' },
  OTHER: { name: 'MeteoAlarm', short: 'MeteoAlarm', url: 'https://www.meteoalarm.org/de/live/', supported: false },
};

/** Official weather warnings at a point: Germany (DWD via Bright Sky), Austria (GeoSphere Austria), Switzerland and
 *  Liechtenstein (MeteoSwiss via MeteoAlarm, through the function alertsCH). Other countries: link only (supported = false). */
export async function alertsAt(lat: number, lon: number, signal?: AbortSignal): Promise<{ alerts: Alert[]; place: string | null; source: AlertSource }> {
  const c = await countryAt(lat, lon);
  const source = ALERT_SOURCES[c] ?? ALERT_SOURCES.OTHER;
  if (c === 'AT') return { ...(await geosphereAlerts(lat, lon, signal)), source };
  if (c === 'CH' || c === 'LI') return { ...(await meteoAlarmCH(lat, lon, signal)), source };
  if (c !== 'DE') return { alerts: [], place: null, source };
  const r = await getJSON<{ alerts: Record<string, string | null>[]; location: { name?: string; district?: string } | null }>(
    `https://api.brightsky.dev/alerts?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}`,
    { ttl: 5 * 60_000, signal, source: 'Deutscher Wetterdienst (Bright Sky)' },
  );
  const level = { minor: 1, moderate: 2, severe: 3, extreme: 4 } as const;
  const alerts = (r.alerts ?? []).map((a) => ({
    id: String(a.id ?? a.alert_id),
    headline: readableHeadline(a.headline_de ?? a.headline_en ?? 'Wetterwarnung'),
    event: a.event_de ?? a.event_en ?? '',
    description: a.description_de ?? a.description_en ?? '',
    instruction: tidyInstruction(a.instruction_de ?? ''),
    severity: (a.severity ?? 'minor') as Alert['severity'],
    onset: a.onset ?? a.effective ?? '',
    expires: a.expires ?? null,
    level: level[(a.severity ?? 'minor') as keyof typeof level] ?? 1,
  })).sort((a, b) => b.level - a.level || Number(MINOR_EVENT.test(a.event)) - Number(MINOR_EVENT.test(b.event)));
  return { alerts, place: r.location?.district ?? r.location?.name ?? null, source };
}

/** MeteoSwiss warnings (via MeteoAlarm) from our function – the feed has no CORS. Short cache: MeteoAlarm requires
 *  redistribution within 10 min (function ≤ 2 min + CDN 1 min + here 1 min). Texts unchanged (also a MeteoAlarm term). */
async function meteoAlarmCH(lat: number, lon: number, signal?: AbortSignal): Promise<{ alerts: Alert[]; place: string | null }> {
  type W = { id: string; sent: string; onset: string; expires: string | null; level: number; severity: string; headline: string; event: string; description: string; instruction: string; area: string };
  const base = import.meta.env.DEV ? 'https://firno-de.web.app' : '';
  const r = await getJSON<{ warnings: W[] }>(`${base}/api/alerts-ch?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}`, { ttl: 60_000, signal, source: 'MeteoSchweiz (Warnungen)' });
  const sev = (x: string): Alert['severity'] => (x === 'extreme' || x === 'severe' || x === 'moderate' ? x : 'minor');
  const alerts = r.warnings.map((w) => ({
    id: `ch-${w.id}`, headline: w.headline, event: w.event, description: w.description, instruction: w.instruction,
    severity: sev(w.severity), onset: w.onset, expires: w.expires, level: w.level, issued: w.sent,
  })).sort((a, b) => b.level - a.level || Number(MINOR_EVENT.test(a.event)) - Number(MINOR_EVENT.test(b.event)));
  return { alerts, place: r.warnings[0]?.area ?? null };
}

/** GeoSphere Austria (formerly ZAMG): warnings for the municipality at the point. Levels yellow/orange/red → 1/2/3 as with the DWD. */
async function geosphereAlerts(lat: number, lon: number, signal?: AbortSignal): Promise<{ alerts: Alert[]; place: string | null }> {
  type W = { properties: { warnid: number; warntypid: number; warnstufeid: number; text: string; auswirkungen?: string; empfehlungen?: string; meteotext?: string; rawinfo?: { start?: string; end?: string } } };
  const r = await getJSON<{ properties?: { location?: { properties?: { name?: string } }; warnings?: W[] } }>(
    `https://warnungen.zamg.at/wsapp/api/getWarningsForCoords?lon=${lon.toFixed(4)}&lat=${lat.toFixed(4)}&lang=de`,
    { ttl: 5 * 60_000, signal, source: 'GeoSphere Austria (Warnungen)' },
  );
  const TYPE = ['', 'Sturm', 'Starkregen', 'Schneefall', 'Glatteis', 'Gewitter', 'Hitze', 'Kälte'];
  const SEV = ['minor', 'minor', 'moderate', 'severe'] as const;
  const list = (t?: string) => (t ?? '').replace(/\r/g, '').replace(/^\*\s*/gm, '• ').trim();
  const time = (s?: string) => (s && /^\d+$/.test(s) ? new Date(Number(s) * 1000).toISOString() : '');
  const alerts: Alert[] = (r.properties?.warnings ?? []).map(({ properties: w }) => ({
    id: `geo-${w.warnid}`,
    headline: w.text,
    event: `${TYPE[w.warntypid] ?? 'Wetter'}warnung`,
    description: [w.meteotext, list(w.auswirkungen)].filter(Boolean).join('\n\n'),
    instruction: list(w.empfehlungen),
    severity: SEV[w.warnstufeid] ?? 'minor',
    onset: time(w.rawinfo?.start), expires: time(w.rawinfo?.end) || null,
    level: Math.min(3, Math.max(1, w.warnstufeid)),
  })).sort((a, b) => b.level - a.level);
  return { alerts, place: r.properties?.location?.properties?.name ?? null };
}

// ---------- Snow measuring stations (Tyrol avalanche warning service and others) ----------
export interface SnowStation { id: string; name: string; lat: number; lon: number; ele: number; hs: number | null; hs24: number | null; hs72: number | null; temp: number | null; tmin: number | null; tmax: number | null; region: string; date: string; operator: string }

/** The app's area: the Alps in Bavaria, Austria, Switzerland and South Tyrol (generous rectangle). */
const AREA = { w: 5.9, e: 17.2, s: 45.8, n: 48.4 };
const inArea = (lon: number, lat: number) => lon > AREA.w && lon < AREA.e && lat > AREA.s && lat < AREA.n;

async function lwdStations(): Promise<SnowStation[]> {
  const r = await getJSON<GeoJSON.FeatureCollection<GeoJSON.Point>>('https://static.avalanche.report/weather_stations/stations.geojson', { ttl: 20 * 60_000, source: 'Messstationen (avalanche.report)' });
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

async function geosphereStations(): Promise<SnowStation[]> {
  const meta = await getJSON<GsMeta>(`${GEOSPHERE}/current/tawes-v1-10min/metadata`, { ttl: 24 * 3600_000, source: 'GeoSphere Austria' });
  const sts = meta.stations.filter((x) => x.is_active && inArea(x.lon, x.lat));
  if (!sts.length) return [];
  const ids = sts.map((x) => x.id).join(',');
  const cur = await getJSON<GsData>(`${GEOSPHERE}/current/tawes-v1-10min?parameters=SCHNEE,TL&station_ids=${ids}&output_format=geojson`, { ttl: 10 * 60_000, source: 'GeoSphere Austria' });
  // Snow depth 24 h ago for the change (one query for all stations)
  const latest = cur.timestamps.map((t) => Date.parse(t)).filter(Number.isFinite).sort((a, b) => b - a)[0];
  const old = new Map<string, number>();
  if (latest) {
    const t0 = new Date(latest - 24 * 3600_000), t1 = new Date(latest - 24 * 3600_000 + 10 * 60_000);
    const iso = (d: Date) => d.toISOString().slice(0, 16);
    try {
      const hist = await getJSON<GsData>(`${GEOSPHERE}/historical/tawes-v1-10min?parameters=SCHNEE&station_ids=${ids}&start=${iso(t0)}&end=${iso(t1)}&output_format=geojson`, { ttl: 10 * 60_000, source: 'GeoSphere Austria' });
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
 *  The SLF measuring networks (IMIS) cannot be accessed from the browser without permission. */
async function meteoswissStations(): Promise<SnowStation[]> {
  type P = { station_name: string; value: number | null; reference_ts: string; altitude: string };
  const r = await getJSON<GeoJSON.FeatureCollection<GeoJSON.Point, P>>('https://data.geo.admin.ch/ch.meteoschweiz.messwerte-schneehoehe-automatisch-10min/ch.meteoschweiz.messwerte-schneehoehe-automatisch-10min_de.json',
    { ttl: 10 * 60_000, source: 'MeteoSchweiz (Messwerte)' });
  return r.features.flatMap((f): SnowStation[] => {
    const [e, n] = f.geometry.coordinates;
    const { lat, lon } = fromLV95(e, n);
    const p = f.properties;
    if (p.value == null || p.value < 0) return [];
    return [{ id: `ms${f.id}`, name: p.station_name, lat, lon, ele: Number(p.altitude) || 0, hs: p.value, hs24: null, hs72: null, temp: null, tmin: null, tmax: null, region: 'Schweiz', date: p.reference_ts, operator: 'MeteoSchweiz' }];
  });
}

/** Measuring stations: avalanche warning services (avalanche.report), GeoSphere Austria, MeteoSwiss. If one source fails, the others remain. */
export async function snowStations(): Promise<SnowStation[]> {
  const res = await Promise.allSettled([lwdStations(), geosphereStations(), meteoswissStations()]);
  const list = res.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  const failed = res.find((r) => r.status === 'rejected');
  if (!list.length && failed) throw (failed as PromiseRejectedResult).reason;
  return list;
}

// ---------- Weather codes ----------
export function weatherLabel(code: number): string {
  if (code === 0) return 'Klar';
  if (code === 1) return 'Überwiegend klar';
  if (code === 2) return 'Teils bewölkt';
  if (code === 3) return 'Bedeckt';
  if (code === 45 || code === 48) return 'Nebel';
  if (code >= 51 && code <= 55) return 'Nieselregen';
  if (code === 56 || code === 57) return 'Gefrierender Niesel';
  if (code >= 61 && code <= 65) return 'Regen';
  if (code === 66 || code === 67) return 'Gefrierender Regen';
  if (code >= 71 && code <= 75) return 'Schneefall';
  if (code === 77) return 'Schneegriesel';
  if (code >= 80 && code <= 82) return 'Regenschauer';
  if (code === 85 || code === 86) return 'Schneeschauer';
  if (code >= 95) return 'Gewitter';
  return '–';
}

export type WeatherIconKind = 'sun' | 'moon' | 'partly' | 'cloud' | 'fog' | 'drizzle' | 'rain' | 'snow' | 'storm';
export function weatherIcon(code: number, isDay = true): WeatherIconKind {
  if (code <= 1) return isDay ? 'sun' : 'moon';
  if (code === 2) return 'partly';
  if (code === 3) return 'cloud';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 51 && code <= 57) return 'drizzle';
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 95) return 'storm';
  return 'cloud';
}

export function windDirName(deg: number): string {
  return ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
}

export function beaufort(kmh: number): number {
  const lim = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118];
  const i = lim.findIndex((l) => kmh < l);
  return i < 0 ? 12 : i;
}

/** Freezing level at a point in time, linearly interpolated between model hours; null outside the forecast range. */
export function freezingAt(fc: Forecast, ms: number): number | null {
  const f = fc.freezing;
  if (!f.length || ms < f[0].t || ms > f[f.length - 1].t) return null;
  let lo = 0, hi = f.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (f[m].t <= ms) lo = m; else hi = m; }
  const a = f[lo], b = f[hi];
  if (a.v == null || b.v == null) return a.v ?? b.v;
  const k = b.t > a.t ? (ms - a.t) / (b.t - a.t) : 0;
  return a.v + (b.v - a.v) * k;
}

// ---------- Climatology for tour days beyond the forecast ----------
export interface WeatherClimate {
  years: number[];
  /** Snow depth (m) on the calendar day per year (model, null = unknown) */
  snow: (number | null)[];
  /** Median and typical range (10th–90th percentile) of the daily highs and lows, mean sunshine hours, mean new snow per week */
  tmax: [number, number, number]; tmin: [number, number, number]; sunshine: number; snowWeek: number;
}

const quantile = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); const i = (s.length - 1) * q; const lo = Math.floor(i); return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo); };

/** Weather around a calendar day (±7 days) in the last `n` years at a point and elevation (Open-Meteo archive, reanalysis). */
export async function weatherClimate(lat: number, lon: number, elevation: number, date: string, n = 5): Promise<WeatherClimate | null> {
  const [y, m, d] = date.split('-').map(Number);
  const today = Date.now();
  const years: number[] = [];
  for (let k = 1; years.length < n && k <= n + 1; k++) if (Date.UTC(y - k, m - 1, d + 7) < today - 6 * 86400_000) years.push(y - k);
  if (!years.length) return null;
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
  const rows = await Promise.all(years.map(async (yr) => {
    const c = Date.UTC(yr, m - 1, d);
    try {
      const r = await getJSON<{ daily: Record<string, (number | null)[]> & { time: string[] }; hourly: { time: string[]; snow_depth: (number | null)[] } }>(
        `https://archive-api.open-meteo.com/v1/archive?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&elevation=${Math.round(elevation)}&start_date=${iso(c - 7 * 86400_000)}&end_date=${iso(c + 7 * 86400_000)}&daily=temperature_2m_max,temperature_2m_min,snowfall_sum,sunshine_duration&hourly=snow_depth&timezone=${encodeURIComponent(TZ)}`,
        { ttl: 30 * 86400_000, persist: true, staleOk: 365 * 86400_000, source: 'Wetterarchiv (Open-Meteo)' },
      );
      const noon = r.hourly.time.findIndex((t) => t.startsWith(iso(c)) && t.endsWith('12:00'));
      return { d: r.daily, snow: noon >= 0 ? r.hourly.snow_depth[noon] : null };
    } catch { return null; }
  }));
  const ok = rows.map((r, i) => (r ? { ...r, yr: years[i] } : null)).filter((r): r is NonNullable<typeof r> => !!r);
  if (!ok.length) return null;
  const all = (k: string) => ok.flatMap((r) => r.d[k] ?? []).filter((v): v is number => v != null);
  const tx = all('temperature_2m_max'), tn = all('temperature_2m_min'), sun = all('sunshine_duration'), sf = all('snowfall_sum');
  if (!tx.length) return null;
  const q3 = (xs: number[]): [number, number, number] => [quantile(xs, 0.5), quantile(xs, 0.1), quantile(xs, 0.9)];
  return {
    years: ok.map((r) => r.yr), snow: ok.map((r) => r.snow),
    tmax: q3(tx), tmin: q3(tn), sunshine: sun.length ? sun.reduce((a, b) => a + b, 0) / sun.length / 3600 : 0,
    snowWeek: sf.length ? (sf.reduce((a, b) => a + b, 0) / sf.length) * 7 : 0,
  };
}
