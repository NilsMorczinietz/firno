import { describe, it, expect } from 'vitest';
import { autoTourName } from './tourName';

const pt = (lat: number, lon: number, ele: number) => ({ lat, lon, ele });
const places: Record<string, string> = { '47.63,11.68': 'Buchstein', '47.66,11.7': 'Tegernseer Hütte' };
const lookup = (lat: number, lon: number) => places[`${+lat.toFixed(2)},${+lon.toFixed(2)}`] ?? null;

describe('autoTourName', () => {
  it('out and back: named after the summit', () => {
    expect(autoTourName([pt(47.6, 11.6, 900), pt(47.63, 11.68, 1700), pt(47.6, 11.6, 900)], lookup)).toBe('Buchstein');
  });
  it('one way: summit – destination', () => {
    expect(autoTourName([pt(47.6, 11.6, 900), pt(47.63, 11.68, 1700), pt(47.66, 11.7, 1500)], lookup)).toBe('Buchstein – Tegernseer Hütte');
  });
  it('one way without named summit: destination', () => {
    expect(autoTourName([pt(47.6, 11.6, 900), pt(47.62, 11.65, 1800), pt(47.66, 11.7, 1500)], lookup)).toBe('Tegernseer Hütte');
  });
  it('nothing named nearby', () => {
    expect(autoTourName([pt(47.1, 11.1, 900), pt(47.2, 11.2, 1000)], lookup)).toBeNull();
  });
});
