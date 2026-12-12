import { describe, expect, it } from 'vitest';
import { packStations, unpackStations, type SnowStation } from './stations';

const st: SnowStation = { id: 'gs1', name: 'Obergurgl', lat: 46.866712, lon: 11.024488, ele: 1941.4, hs: 87.25, hs24: -3.04, hs72: null, temp: -6.66, tmin: null, tmax: null, region: 'Tirol', date: '2026-12-12T05:00:00Z', operator: 'GeoSphere Austria' };

describe('pack/unpackStations', () => {
  it('round-trips with rounded values', () => {
    const back = unpackStations(JSON.parse(JSON.stringify(packStations([st], []))))!;
    expect(back).toHaveLength(1);
    expect(back[0]).toEqual({ ...st, lat: 46.8667, lon: 11.0245, ele: 1941, hs: 87.3, hs24: -3, temp: -6.7 });
  });
  it('rejects unknown shapes', () => {
    expect(unpackStations(null)).toBeNull();
    expect(unpackStations({ v: 2, rows: [] })).toBeNull();
    expect(unpackStations({ v: 1, cols: ['id'], rows: [] })).toBeNull();
  });
});
