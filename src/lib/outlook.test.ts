import { describe, it, expect } from 'vitest';
import { dangerOutlook, snowOutlook } from './outlook';

const clim = (counts: number[]) => ({ days: counts.reduce((x, y) => x + y, 0), counts, from: 2021, to: 2025 });

describe('danger outlook', () => {
  it('median level and the next most frequent one in words', () => {
    expect(dangerOutlook(clim([0, 2, 14, 9, 0, 0]))).toEqual({ typical: 2, alt: { level: 3, word: 'oft' } });
    expect(dangerOutlook(clim([0, 0, 20, 5, 0, 0]))).toEqual({ typical: 2, alt: { level: 3, word: 'an etwa jedem vierten Tag' } });
    expect(dangerOutlook(clim([0, 1, 24, 0, 0, 0])).alt).toBeNull(); // 4 % is not worth mentioning
    expect(dangerOutlook(clim([0, 3, 4, 13, 5, 0])).typical).toBe(3);
  });
});

describe('snow outlook', () => {
  const w = (snow: (number | null)[]) => ({ years: [2021, 2022, 2023, 2024, 2025].slice(0, snow.length), snow, tmax: [0, 0, 0] as [number, number, number], tmin: [0, 0, 0] as [number, number, number], sunshine: 0, snowWeek: 0 });
  it('median and range in cm, rounded to 10 cm above 20 cm', () => {
    expect(snowOutlook(w([1.12, 0.64, null, 1.48, 0.95]))).toEqual({ med: 100, lo: 60, hi: 150, years: '2021–2025' });
    expect(snowOutlook(w([0.05, 0.12, 0]))).toEqual({ med: 5, lo: 0, hi: 12, years: '2021–2023' });
    expect(snowOutlook(w([null, null]))).toBeNull();
  });
});
