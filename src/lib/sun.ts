// Sonnenzeiten und Sonnenstand (SunCalc).
import * as SunCalc from 'suncalc';

export interface SunTimes {
  dawn: Date; sunrise: Date; noon: Date; sunset: Date; dusk: Date;
  goldenHour: Date; daylight: number; // Minuten
}

/** Datum „YYYY-MM-DD“ als Mittag lokaler Zeit (vermeidet UTC-Verschiebung). */
export function middayOf(date: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0);
}

export function sunTimes(lat: number, lon: number, date: Date | string = new Date()): SunTimes {
  const d = typeof date === 'string' ? middayOf(date) : date;
  // In den Alpen gibt es immer Sonnenauf- und -untergang (kein Polartag).
  const t = SunCalc.getTimes(d, lat, lon) as unknown as Record<'dawn' | 'sunrise' | 'solarNoon' | 'sunset' | 'dusk' | 'goldenHour', Date>;
  return {
    dawn: t.dawn, sunrise: t.sunrise, noon: t.solarNoon, sunset: t.sunset, dusk: t.dusk, goldenHour: t.goldenHour,
    daylight: (t.sunset.getTime() - t.sunrise.getTime()) / 60000,
  };
}

/** Sonnenstand: Azimut als Kompassrichtung (0 = Nord) und Höhe in Grad. */
export function sunPosition(lat: number, lon: number, when: Date) {
  const p = SunCalc.getPosition(when, lat, lon);
  return { azimuth: ((p.azimuth * 180) / Math.PI + 180 + 360) % 360, altitude: (p.altitude * 180) / Math.PI };
}

export function localDateString(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
