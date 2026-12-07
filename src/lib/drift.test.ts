import { describe, expect, it } from 'vitest';
import { driftReview, type PastHour } from './drift';

const hours = (n: number, h: Partial<PastHour>): PastHour[] => Array.from({ length: n }, () => ({ snow: 0, wind: 5, gust: 10, dir: 270, temp: -5, precip: 0, ...h }));

describe('wind-drifted snow estimate', () => {
  it('new snow with westerly wind → likely, lee aspects NE/E/SE', () => {
    const r = driftReview([...hours(10, { snow: 1 }), ...hours(6, { wind: 40, gust: 70, dir: 270 }), ...hours(56, {})], 0.5);
    expect(r.snow).toBe(10);
    expect(r.level).toBe(2);
    expect(Math.round(r.windFrom!)).toBe(270);
    expect(r.lee).toEqual(['NE', 'E', 'SE']);
    expect(r.maxGust).toBe(70);
  });

  it('averages directions across north correctly (NW and NE → N, lee S)', () => {
    const r = driftReview([...hours(5, { snow: 1 }), ...hours(3, { wind: 30, dir: 315 }), ...hours(3, { wind: 30, dir: 45 })], 0.3);
    expect(Math.round(r.windFrom!) % 360).toBe(0);
    expect(r.lee).toEqual(['SE', 'S', 'SW']);
  });

  it('calm weather or wind without snow → no drifting', () => {
    expect(driftReview(hours(72, { snow: 0.5 }), 0.8).level).toBe(0);
    expect(driftReview(hours(72, { wind: 30 }), 0).level).toBe(0);
  });

  it('strong wind moves older snow without new snow → possible', () => {
    const r = driftReview([...hours(4, { wind: 50, dir: 180 }), ...hours(68, {})], 0.6);
    expect(r.level).toBe(1);
    expect(r.lee).toEqual(['NW', 'N', 'NE']);
  });

  it('counts rain hours above freezing', () => {
    expect(driftReview(hours(5, { precip: 1, temp: 3 }), 0.4).rainHours).toBe(5);
  });
});
