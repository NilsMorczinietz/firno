import { describe, it, expect } from 'vitest';
import { convert, wmoOf } from './metno';

/** Synthetic MET Norway response: 48 hourly steps, then 6-hourly up to 5 days. */
function resp() {
  const t0 = Date.UTC(2027, 0, 10, 0);
  const steps: number[] = [];
  for (let h = 0; h < 48; h++) steps.push(t0 + h * 3600e3);
  for (let h = 48; h <= 120; h += 6) steps.push(t0 + h * 3600e3);
  return {
    geometry: { coordinates: [11, 47.5, 2000] as [number, number, number] },
    properties: {
      timeseries: steps.map((ms, i) => ({
        time: new Date(ms).toISOString(),
        data: {
          instant: { details: { air_temperature: -5 + (i % 24) / 4, wind_speed: 5, wind_from_direction: 270, cloud_area_fraction: 50, relative_humidity: 70 } },
          next_1_hours: i < 48 ? { summary: { symbol_code: 'lightsnow' }, details: { precipitation_amount: 1 } } : undefined,
          next_6_hours: { summary: { symbol_code: 'cloudy' }, details: { precipitation_amount: 6 } },
        },
      })),
    },
  };
}

describe('MET Norway backup', () => {
  const r = convert(resp(), 47.5, 11, 2000);
  it('fills every hour (6-hourly steps interpolated) in local time', () => {
    expect(r.hourly.time.length).toBe(120);
    for (const k of Object.keys(r.hourly)) expect(r.hourly[k].length).toBe(120);
    expect(r.hourly.time[0]).toBe('2027-01-10T01:00'); // 00 UTC = 01 CET
    expect(r.hourly.precipitation[60]).toBeCloseTo(1, 5); // 6 mm per 6 h
  });
  it('derives snowfall, wind in km/h, freezing level and daily values', () => {
    expect(r.hourly.snowfall[0]).toBeCloseTo(0.7, 5); // 1 mm at -5 °C
    expect(r.hourly.wind_speed_10m[0]).toBeCloseTo(18, 5);
    expect(r.hourly.freezing_level_height[0]).toBeLessThan(2000);
    expect(r.daily.time.length).toBeGreaterThanOrEqual(4);
    expect(r.daily.sunrise[0]).toMatch(/^2027-01-10T0[78]:/);
    expect(r.current.snow_depth).toBeNull();
  });
  it('maps symbols to WMO codes', () => {
    expect(wmoOf('clearsky_day', 0)).toBe(0);
    expect(wmoOf('heavysnowshowers_night', -3)).toBe(86);
    expect(wmoOf('rain', 4)).toBe(63);
    expect(wmoOf('lightsleet', -1)).toBe(73);
  });
});
