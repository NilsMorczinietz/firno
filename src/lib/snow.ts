// Snow surface over the day: overnight refreeze, firn window and wet-snow timing per slope, plus new snow and
// wind before a given start time. Pure functions on the hourly model series (services/weather.ts → SeriesHour).
//
// Surface model (simplified energy balance of a melt–freeze crust, per slope):
//   Q = (1 − albedo) · G_slope + L_net(cloud) + h · T_air
//   G_slope = DNI · max(0, cos θ) + DHI · (1 + cos β) / 2          (beam + isotropic diffuse on the inclined plane)
//   cos θ   = cos β · sin α + sin β · cos α · cos(A − γ)               (α sun altitude, A sun azimuth, β slope, γ aspect)
//   L_net   ≈ −75 W/m² under a clear sky, ≈ −15 W/m² overcast         (snow radiates strongly into a clear sky)
//   h       ≈ 10 W/(m² K) bulk transfer for sensible heat
// Energy accumulates from the end of the night. The crust first has to be warmed to 0 °C (cold content
// ≈ 84 kJ/m² per kelvin for 10 cm at 400 kg/m³, mean crust temperature ≈ half the surface value), the rest
// melts (334 kJ per mm water equivalent). Albedo of melt–freeze snow ≈ 0.7:
//   melt < 0.5 mm → still frozen (hard, icy), 0.5–5 mm → firn (the top centimetres soften), > 5 mm → soft/wet.
// The thresholds are calibrated to the usual field rules (spring, ~2000 m: E slopes from ~9, S ~10–12,
// W afternoons). Behind the terrain horizon (ridges, from the elevation model) only diffuse light counts.
// This is a guide for timing, not a measurement – forest shading is not included.

import type { SeriesHour } from '../services/weather';
import type { Horizon } from './dem';
import { driftReview, type DriftReview, type PastHour } from './drift';
import { sunPosition } from './sun';

const LAPSE = 0.0065; // K per metre (standard atmosphere)
const RAD = Math.PI / 180;
const CC_PER_K = 84_000; // J/m² per kelvin of crust cooling (10 cm, 400 kg/m³, c = 2100 J/(kg K))
const LF = 334_000; // J per kg (= per mm w.e. and m²)
export const FIRN_MM = 0.5;
export const SOFT_MM = 5;

/** Air temperature at elevation z from a model hour valid at elevation zf. */
export const tempAt = (h: SeriesHour, zf: number, z: number) => h.temp + LAPSE * (zf - z);

/** Index of the hour containing time t (series hours are stamped at the end of their interval). */
export function hourIndex(series: SeriesHour[], t: number): number {
  let lo = 0, hi = series.length - 1;
  if (!series.length || t < series[0].t - 3600_000 || t > series[hi].t) return -1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (series[m].t < t) lo = m + 1; else hi = m; }
  return lo;
}

/** Is the whole period [t0, t1] covered by the model series? */
export const covers = (series: SeriesHour[], t0: number, t1: number) => series.length > 0 && t0 >= series[0].t - 3600_000 && t1 <= series[series.length - 1].t;

/** cos of the sun's incidence angle on a slope (≤ 0: the slope faces away from the sun or the sun is down). */
export function incidence(altDeg: number, azDeg: number, slopeDeg: number, aspectDeg: number): number {
  if (altDeg <= 0) return 0;
  const a = altDeg * RAD, b = slopeDeg * RAD;
  return Math.cos(b) * Math.sin(a) + Math.sin(b) * Math.cos(a) * Math.cos((azDeg - aspectDeg) * RAD);
}

/** Elevation angle of the terrain horizon towards an azimuth (0 = open horizon or unknown). */
export function horizonAngle(hz: Horizon | null | undefined, az: number): number {
  if (!hz) return 0;
  const x = (az - hz.az0) / hz.step;
  if (x < 0 || x > hz.h.length - 1) return 0;
  const i = Math.floor(x), f = x - i;
  return hz.h[i] * (1 - f) + (hz.h[Math.min(i + 1, hz.h.length - 1)] ?? 0) * f;
}

/** Does the slope get direct sun at time t (sun above the terrain horizon and facing the slope)? Returns cos θ or 0. */
export function directSun(t: number, lat: number, lon: number, slopeDeg: number, aspectDeg: number, hz?: Horizon | null): number {
  const sp = sunPosition(lat, lon, new Date(t));
  if (sp.altitude <= horizonAngle(hz, sp.azimuth)) return 0;
  return Math.max(0, incidence(sp.altitude, sp.azimuth, slopeDeg, aspectDeg));
}

/** Shortwave irradiance on a slope (W/m²) for one model hour – sun position at the middle of the hour.
 *  Behind the terrain horizon only the diffuse part reaches the slope. */
export function slopeIrradiance(h: SeriesHour, lat: number, lon: number, slopeDeg: number, aspectDeg: number, hz?: Horizon | null): number {
  return h.dni * directSun(h.t - 1800_000, lat, lon, slopeDeg, aspectDeg, hz) + h.dhi * (1 + Math.cos(slopeDeg * RAD)) / 2;
}

export type Refreeze = 'good' | 'weak' | 'none';
export interface Night {
  /** Lowest air temperature at the elevation and mean cloud cover (%) during the night */
  tmin: number; cloud: number;
  /** Estimated lowest snow surface temperature (clear sky: radiative cooling up to 6 K below the air) */
  tsurf: number;
  refreeze: Refreeze;
}

/** The night before `t` (18:00 the evening before until `t`, at most 14 h) at elevation z. */
export function nightBefore(series: SeriesHour[], zf: number, z: number, t: number): Night | null {
  const t0 = Math.max(t - 14 * 3600_000, startOfEvening(t));
  if (!covers(series, t0, t)) return null;
  let tmin = Infinity, cloud = 0, n = 0;
  for (const h of series) {
    if (h.t <= t0 || h.t > t) continue;
    tmin = Math.min(tmin, tempAt(h, zf, z)); cloud += h.cloud; n++;
  }
  if (!n) return null;
  cloud /= n;
  const tsurf = tmin - 6 * (1 - cloud / 100);
  const refreeze: Refreeze = tsurf <= -3 ? 'good' : tsurf <= 0 ? 'weak' : 'none';
  return { tmin, cloud, tsurf, refreeze };
}

function startOfEvening(t: number): number {
  const d = new Date(t);
  d.setHours(18, 0, 0, 0);
  if (d.getTime() >= t) d.setDate(d.getDate() - 1);
  return d.getTime();
}

export interface SurfaceDay {
  /** Times (epoch ms) when the surface turns to firn and when it becomes soft/wet; null = not on this day */
  firnFrom: number | null; softFrom: number | null;
  /** Surface did not freeze overnight: soft/wet from the morning */
  unfrozen: boolean;
  /** First direct sun on the slope (epoch ms), null = none all day */
  sunFrom: number | null;
}

/** Course of the surface on one slope over a day: from 4:00 (local) until 20:00. */
export function surfaceDay(series: SeriesHour[], zf: number, slope: { slope: number; aspect: number; ele: number; lat: number; lon: number }, day: string, albedo = 0.7, hz?: Horizon | null): SurfaceDay | null {
  const [y, m, d] = day.split('-').map(Number);
  const t0 = new Date(y, m - 1, d, 4).getTime(), t1 = new Date(y, m - 1, d, 20).getTime();
  const night = nightBefore(series, zf, slope.ele, new Date(y, m - 1, d, 7).getTime());
  if (!night || !covers(series, t0, t1)) return null;
  const unfrozen = night.refreeze === 'none';
  // the crust is not uniformly as cold as its surface: on average about half the surface deficit
  const cc = CC_PER_K * Math.max(0, -night.tsurf) / 2;
  // not refrozen: the surface is soft/wet from the morning on
  let e = 0, firnFrom: number | null = unfrozen ? t0 : null, softFrom: number | null = unfrozen ? t0 : null, sunFrom: number | null = null;
  for (const h of series) {
    if (h.t <= t0 || h.t > t1) continue;
    const g = slopeIrradiance(h, slope.lat, slope.lon, slope.slope, slope.aspect, hz);
    if (sunFrom == null && h.dni > 50) {
      // first direct sun to the quarter hour within this model hour
      for (let q = 3; q >= 0 && sunFrom == null; q--) {
        const tq = h.t - q * 900_000;
        if (directSun(tq, slope.lat, slope.lon, slope.slope, slope.aspect, hz) > 0.05) sunFrom = tq - 900_000;
      }
    }
    const lw = -75 * (1 - 0.8 * (h.cloud / 100));
    const q = (1 - albedo) * g + lw + 10 * tempAt(h, zf, slope.ele);
    const before = e;
    e = Math.max(0, e + q * 3600);
    const melt = (x: number) => Math.max(0, x - cc) / LF;
    // interpolate the crossing time within the hour
    const cross = (mm: number) => { const target = cc + mm * LF; return h.t - 3600_000 + Math.max(0, Math.min(1, (target - before) / (e - before || 1))) * 3600_000; };
    if (firnFrom == null && melt(e) >= FIRN_MM) firnFrom = cross(FIRN_MM);
    if (softFrom == null && melt(e) >= SOFT_MM) softFrom = cross(SOFT_MM);
  }
  return { firnFrom, softFrom, unfrozen, sunFrom };
}

/** Surface state on a slope at time t. */
export function surfaceAt(sd: SurfaceDay, t: number): 'frozen' | 'firn' | 'soft' {
  if (sd.softFrom != null && t >= sd.softFrom) return 'soft';
  if (sd.firnFrom != null && t >= sd.firnFrom) return 'firn';
  return 'frozen';
}

/** New snow (cm) in the `hours` before t. */
export function snowBefore(series: SeriesHour[], t: number, hours: number): number {
  let s = 0;
  for (const h of series) if (h.t > t - hours * 3600_000 && h.t <= t) s += h.snow;
  return s;
}

/** Wind-drift review for the 72 h before t (same logic as for "now"). */
export function driftBefore(series: SeriesHour[], t: number, snowDepth: number | null): DriftReview | null {
  if (!covers(series, t - 72 * 3600_000, t)) return null;
  const past: PastHour[] = series.filter((h) => h.t > t - 72 * 3600_000 && h.t <= t)
    .map((h) => ({ snow: h.snow, wind: h.wind, gust: h.gust, dir: h.dir, temp: h.temp, precip: h.precip }));
  return driftReview(past, snowDepth);
}

/** Melt–freeze regime: the last days had thaw by day (at elevation z) and no relevant new snow → firn is possible at all. */
export function meltFreeze(series: SeriesHour[], zf: number, z: number, t: number): boolean {
  if (!covers(series, t - 48 * 3600_000, t)) return false;
  let warm = 0;
  for (const h of series) if (h.t > t - 48 * 3600_000 && h.t <= t && tempAt(h, zf, z) > 0.5) warm++;
  return warm >= 4 && snowBefore(series, t, 48) < 5;
}

export interface SteepPass { d: number; t: number; slope: number; aspect: number; ele: number; softFrom: number; unfrozen: boolean }

/** Steep route samples (≥ minSlope) that are already soft/wet when the route passes them (`timeAt(d)` = epoch ms).
 *  Slopes are grouped by aspect sector, 5° and 100 m so that the surface model runs only a few times. */
export function softAlong(series: SeriesHour[], zf: number, day: string, samples: { d: number; slope: number; aspect: number; ele: number | null; lat: number; lon: number }[], timeAt: (d: number) => number, minSlope = 30, horizons: Horizon[] = []): SteepPass[] {
  const cache = new Map<string, SurfaceDay | null>();
  const out: SteepPass[] = [];
  for (const s of samples) {
    if (s.slope < minSlope || s.ele == null) continue;
    const sec = Math.round((((s.aspect % 360) + 360) % 360) / 45) % 8, sb = Math.floor(s.slope / 5) * 5 + 2.5, eb = Math.round(s.ele / 100) * 100;
    const hz = nearestHorizon(horizons, s.lat, s.lon);
    const key = `${sec}|${sb}|${eb}|${hz ? horizons.indexOf(hz) : -1}`;
    let sd = cache.get(key);
    if (sd === undefined) { sd = surfaceDay(series, zf, { slope: sb, aspect: sec * 45, ele: eb, lat: s.lat, lon: s.lon }, day, 0.7, hz); cache.set(key, sd); }
    if (!sd || sd.softFrom == null) continue;
    const t = timeAt(s.d);
    if (t >= sd.softFrom) out.push({ d: s.d, t, slope: s.slope, aspect: s.aspect, ele: s.ele, softFrom: sd.softFrom, unfrozen: sd.unfrozen });
  }
  return out;
}

export interface FirnWindow { aspect: number; from: number | null; to: number | null; sunFrom: number | null }

/** Nearest horizon profile (within ~1 km) to a point. */
export function nearestHorizon(list: Horizon[], lat: number, lon: number): Horizon | null {
  let best: Horizon | null = null, bd = Infinity;
  const k = Math.cos((lat * Math.PI) / 180);
  for (const h of list) { const d = (h.lat - lat) ** 2 + ((h.lon - lon) * k) ** 2; if (d < bd) { bd = d; best = h; } }
  return bd < (1000 / 111_320) ** 2 ? best : null;
}

/** Firn window per aspect sector (degrees) for 30° slopes at elevation `ele` (horizon of the nearest route point). */
export function firnWindows(series: SeriesHour[], zf: number, day: string, aspects: number[], ele: number, lat: number, lon: number, hz?: Horizon | null): FirnWindow[] {
  return aspects.map((aspect) => {
    const sd = surfaceDay(series, zf, { slope: 30, aspect, ele, lat, lon }, day, 0.7, hz);
    return { aspect, from: sd?.firnFrom ?? null, to: sd?.softFrom ?? null, sunFrom: sd?.sunFrom ?? null };
  });
}
