import { describe, it, expect } from 'vitest';
import { earthUrl, googleMapsUrl, mapillaryUrl, bearing, facing } from './lookAt';

describe('look-at links', () => {
  it('builds Google Earth, Street View and Mapillary URLs', () => {
    const t = { lat: 47.5, lon: 11.25, ele: 1650.4, heading: -90 };
    expect(earthUrl(t)).toBe('https://earth.google.com/web/@47.500000,11.250000,1650a,1200d,35y,270h,60t,0r');
    expect(googleMapsUrl(t)).toBe('https://www.google.com/maps/@?api=1&map_action=map&center=47.500000,11.250000&zoom=16&basemap=satellite');
    expect(mapillaryUrl(t)).toBe('https://www.mapillary.com/app/?lat=47.500000&lng=11.250000&z=15');
  });
  it('bearing and facing', () => {
    expect(bearing({ lat: 47, lon: 11 }, { lat: 47.01, lon: 11 })).toBe(0);
    expect(bearing({ lat: 47, lon: 11 }, { lat: 47, lon: 11.01 })).toBe(90);
    expect(facing(135)).toBe(315); // SE-facing slope is seen looking NW
  });
});
