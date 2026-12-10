import { describe, it, expect } from 'vitest';
import { slopeBias, SLOPE_Z } from './slopeGrid';

describe('slope grid', () => {
  it('uses z13 as reference and calibrated offsets for coarser grids', () => {
    expect(SLOPE_Z).toBe(13);
    expect(slopeBias(14)).toBe(0);
    expect(slopeBias(13)).toBe(0);
    expect(slopeBias(12)).toBe(1);
    expect(slopeBias(11)).toBe(2);
  });
});
