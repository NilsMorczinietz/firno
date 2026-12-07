import { describe, it, expect } from 'vitest';
import { incidence, surfaceDay, nightBefore, snowBefore, meltFreeze, hourIndex, surfaceAt } from './snow';
import { sunPosition } from './sun';
import type { SeriesHour } from '../services/weather';

const LAT = 47.3, LON = 11.4, ZF = 2000;

/** Synthetic hourly series over several days: clear-sky radiation (Meinel), sinusoidal temperature. */
function series(first: string, days: number, o: { tmin: number; tmax: number; cloud?: number; snow?: (t: Date) => number }): SeriesHour[] {
  const [y, m, d] = first.split('-').map(Number);
  const out: SeriesHour[] = [];
  for (let k = 1; k <= days * 24; k++) {
    const t = new Date(y, m - 1, d, k);
    const sp = sunPosition(LAT, LON, new Date(t.getTime() - 1800_000));
    const cloud = o.cloud ?? 0;
    const am = sp.altitude > 0 ? 1 / Math.sin((sp.altitude * Math.PI) / 180) : Infinity;
    const clear = sp.altitude > 0 ? 1353 * 0.7 ** (am ** 0.678) : 0;
    const dni = clear * (1 - cloud / 100) ** 2;
    const dhi = sp.altitude > 0 ? 70 * Math.sin((sp.altitude * Math.PI) / 180) + 150 * (cloud / 100) * Math.sin((sp.altitude * Math.PI) / 180) : 0;
    const hr = t.getHours() + t.getMinutes() / 60;
    const temp = o.tmin + (o.tmax - o.tmin) * (0.5 - 0.5 * Math.cos(((hr - 4) / 24) * 2 * Math.PI * (hr >= 4 && hr <= 15 ? 24 / 22 : 1)));
    out.push({ t: t.getTime(), temp, snow: o.snow?.(t) ?? 0, precip: 0, wind: 5, gust: 10, dir: 270, cloud, freezing: 2500, snowDepth: 1.5, dni, dhi });
  }
  return out;
}

const slope = (aspect: number, s = 35) => ({ slope: s, aspect, ele: 2000, lat: LAT, lon: LON });
const hhmm = (t: number | null) => (t == null ? null : new Date(t).getHours() + new Date(t).getMinutes() / 60);

describe('sun on a slope', () => {
  it('incidence: a south slope faces the noon sun, a north slope gets little or none', () => {
    expect(incidence(30, 180, 35, 180)).toBeCloseTo(Math.sin((65 * Math.PI) / 180), 5);
    expect(incidence(20, 180, 35, 0)).toBeLessThan(0);
    expect(incidence(-5, 180, 30, 180)).toBe(0);
    expect(incidence(90, 0, 0, 0)).toBeCloseTo(1, 5);
  });
});

describe('snow surface over the day', () => {
  const spring = series('2027-03-13', 4, { tmin: -4, tmax: 5 });
  const day = '2027-03-15';

  it('clear spring night refreezes well', () => {
    const n = nightBefore(spring, ZF, 2000, new Date(2027, 2, 15, 7).getTime())!;
    expect(n.refreeze).toBe('good');
    expect(n.tsurf).toBeLessThan(n.tmin);
  });

  it('firn timing follows the sun: E before S before W; S slopes soften mid-morning and get soft around midday', () => {
    const e = surfaceDay(spring, ZF, slope(90), day)!, s = surfaceDay(spring, ZF, slope(180), day)!, w = surfaceDay(spring, ZF, slope(270), day)!;
    expect(hhmm(e.firnFrom)!).toBeLessThan(hhmm(s.firnFrom)!);
    expect(hhmm(s.firnFrom)!).toBeLessThan(hhmm(w.firnFrom)!);
    expect(hhmm(s.firnFrom)!).toBeGreaterThan(8.5);
    expect(hhmm(s.firnFrom)!).toBeLessThan(11.5);
    expect(hhmm(s.softFrom)!).toBeGreaterThan(11);
    expect(hhmm(s.softFrom)!).toBeLessThan(14.5);
    expect(surfaceAt(s, new Date(2027, 2, 15, 7, 30).getTime())).toBe('frozen');
    expect(e.sunFrom!).toBeLessThan(w.sunFrom!);
  });

  it('a steep north slope in March hardly softens', () => {
    const n = surfaceDay(spring, ZF, slope(0, 38), day)!;
    expect(n.softFrom == null || hhmm(n.softFrom)! > 15).toBe(true);
  });

  it('warm overcast night: no refreeze, soft from the morning', () => {
    const warm = series('2027-03-13', 4, { tmin: 3, tmax: 8, cloud: 95 });
    const sd = surfaceDay(warm, ZF, slope(180), day)!;
    expect(sd.unfrozen).toBe(true);
    expect(surfaceAt(sd, new Date(2027, 2, 15, 8).getTime())).toBe('soft');
  });

  it('cold midwinter day: a south slope stays dry', () => {
    const winter = series('2027-01-13', 4, { tmin: -14, tmax: -7 });
    const sd = surfaceDay(winter, ZF, slope(180), '2027-01-15')!;
    expect(sd.softFrom).toBeNull();
    expect(meltFreeze(winter, ZF, 2000, new Date(2027, 0, 15, 7).getTime())).toBe(false);
    expect(meltFreeze(spring, ZF, 2000, new Date(2027, 2, 15, 7).getTime())).toBe(true);
  });

  it('new snow sum and hour lookup', () => {
    const snowy = series('2027-02-01', 4, { tmin: -8, tmax: -3, snow: (t) => (t.getDate() === 2 ? 1 : 0) });
    expect(snowBefore(snowy, new Date(2027, 1, 4, 8).getTime(), 72)).toBeCloseTo(24, 0);
    expect(snowBefore(snowy, new Date(2027, 1, 4, 8).getTime(), 24)).toBe(0);
    expect(hourIndex(snowy, new Date(2027, 1, 1, 5, 30).getTime())).toBe(5);
    expect(hourIndex(snowy, new Date(2027, 2, 1).getTime())).toBe(-1);
  });
});

describe('terrain horizon', async () => {
  const { horizonAngle, directSun } = await import('./snow');
  // a ridge 25° high from south-east to south-southwest (azimuth 105–195°), open elsewhere
  const hz = { lat: LAT, lon: LON, az0: 45, step: 30, h: Float32Array.from([0, 0, 25, 25, 25, 25, 0, 0, 0, 0]) };
  it('interpolates between azimuths and is open outside the profile', () => {
    expect(horizonAngle(hz, 135)).toBe(25);
    expect(horizonAngle(hz, 90)).toBeCloseTo(12.5, 5);
    expect(horizonAngle(hz, 20)).toBe(0);
    expect(horizonAngle(null, 180)).toBe(0);
  });
  it('blocks the low winter sun behind the ridge but not the open sky', () => {
    const noon = new Date(2026, 11, 21, 12, 15).getTime(); // sun ~19° high in the south
    expect(directSun(noon, LAT, LON, 0, 0)).toBeGreaterThan(0);
    expect(directSun(noon, LAT, LON, 0, 0, hz)).toBe(0);
    expect(directSun(new Date(2026, 5, 21, 13, 15).getTime(), LAT, LON, 0, 0, hz)).toBeGreaterThan(0.9); // summer sun ~66° at solar noon (CEST)
  });
});
