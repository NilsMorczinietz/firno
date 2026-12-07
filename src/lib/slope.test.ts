import { describe, it, expect } from 'vitest';
import { slopeStops, slopeColor, SLOPE_RAMP } from './slope';
import { cumulativeDistance, type TrackPoint } from './geo';

// 2 km nach Norden: erst 1 km flach, dann 1 km mit 20 % Steigung
const pts: TrackPoint[] = Array.from({ length: 201 }, (_, i) => {
  const d = i * 10;
  return { lat: 47.5 + d / 111195, lon: 10.3, ele: d <= 1000 ? 900 : 900 + (d - 1000) * 0.2, t: null };
});

describe('slope', () => {
  it('Stützstellen steigen monoton von 0 bis 1 und spiegeln die Steigung', () => {
    const s = slopeStops(pts, cumulativeDistance(pts), 41)!;
    expect(s[0][0]).toBe(0);
    expect(s.at(-1)![0]).toBe(1);
    for (let i = 1; i < s.length; i++) expect(s[i][0]).toBeGreaterThan(s[i - 1][0]);
    expect(Math.abs(s[10][1])).toBeLessThan(0.01); // flacher Teil
    expect(s[35][1]).toBeCloseTo(0.2, 2); // steiler Teil
  });
  it('ohne Höhen kein Verlauf', () => {
    const flat = pts.map((p) => ({ ...p, ele: null }));
    expect(slopeStops(flat, cumulativeDistance(flat))).toBeNull();
  });
  it('Farbrampe: Enden und Interpolation, Abstieg wie Aufstieg', () => {
    expect(slopeColor(0)).toBe(SLOPE_RAMP[0][1]);
    expect(slopeColor(0.9)).toBe(SLOPE_RAMP.at(-1)![1]);
    expect(slopeColor(-0.15)).toBe(slopeColor(0.15));
    expect(slopeColor(0.04)).toMatch(/^#[0-9a-f]{6}$/);
  });
});
