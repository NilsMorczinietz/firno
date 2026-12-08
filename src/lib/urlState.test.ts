import { describe, it, expect } from 'vitest';
import { parseUrl, buildUrl, isAppRoute } from './urlState';

const defaults = { contours: true, forest: true, slope: false, terrain3d: false };

describe('URL state', () => {
  it('round-trips tab, tour, layers, base map, place and map view', () => {
    const url = buildUrl({ tab: 'plan', selectedId: 'abc123', view: { center: [11.68, 47.63], zoom: 14.2, bearing: 30 }, layers: { ...defaults, slope: true, forest: false, terrain3d: true }, defaults, basemap: 'winter', inspect: { lat: 47.6, lon: 11.7, name: 'Buchstein Gipfel', ele: 1600 } });
    expect(url).toBe('/planen/abc123?ebenen=-forest,slope&grundkarte=winter&ort=47.60000,11.70000&ortname=Buchstein%20Gipfel&orthoehe=1600#14.20/47.63000/11.68000/30');
    const u = new URL(url, 'https://firno.de');
    const s = parseUrl(u);
    expect(s).toEqual({ tab: 'plan', selectedId: 'abc123', view: { center: [11.68, 47.63], zoom: 14.2, bearing: 30 }, layers: { forest: false, slope: true }, basemap: 'winter', inspect: { lat: 47.6, lon: 11.7, name: 'Buchstein Gipfel', ele: 1600 } });
  });
  it('defaults and plain URLs', () => {
    expect(buildUrl({ tab: 'map', selectedId: 'x', view: null, layers: defaults, defaults, basemap: 'light', inspect: null })).toBe('/?ebenen=&grundkarte=light');
    expect(parseUrl({ pathname: '/', search: '', hash: '' })).toEqual({ tab: 'map', selectedId: null, view: null, layers: null, basemap: null, inspect: null });
    expect(parseUrl({ pathname: '/touren', search: '?ebenen=', hash: '#bad' }).layers).toEqual({});
  });
  it('pages and share links are not app routes', () => {
    expect(isAppRoute('/hilfe')).toBe(false);
    expect(isAppRoute('/s/xyz')).toBe(false);
    expect(isAppRoute('/touren/abc')).toBe(true);
    expect(parseUrl({ pathname: '/hilfe', search: '', hash: '' }).tab).toBeNull();
  });
});
