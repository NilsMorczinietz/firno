import { describe, expect, it } from 'vitest';
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { buildStyle } from './style';
import type { Basemap } from '../store/app';

// An invalid expression makes MapLibre reject the whole style (blank map), so every variant is validated here.
describe('buildStyle', () => {
  const basemaps: Basemap[] = ['light', 'dark', 'winter', 'standard', 'satellite', 'aerial'];
  for (const theme of ['light', 'dark'] as const) for (const basemap of basemaps) {
    it(`is a valid style (${theme}, ${basemap})`, () => {
      const style = buildStyle({ theme, basemap, contourUrl: 'https://example.org/{z}/{x}/{y}.pbf', relief3d: basemap === 'winter' });
      expect(validateStyleMin(style).map((e) => e.message)).toEqual([]);
    });
  }
});
