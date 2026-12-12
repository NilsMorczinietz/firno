import { describe, it, expect } from 'vitest';
import { classifyOsm, cellOf, cellsIn, distanceTo, avalancheAlong, relativeHeight, avTitle, officialPathEnd, type AvFeature, type AvKind } from './avalancheData';

describe('classifyOsm', () => {
  it('recognises supporting structures with their variant', () => {
    expect(classifyOsm({ man_made: 'avalanche_protection', avalanche_protection: 'snow_bridge', barrier: 'fence' })).toEqual({ k: 'support', v: '' });
    expect(classifyOsm({ man_made: 'avalanche_protection', avalanche_protection: 'snow_bridge', material: 'wood' })).toEqual({ k: 'support', v: 'wood' });
    expect(classifyOsm({ barrier: 'avalanche_protection', material: 'steel' })).toEqual({ k: 'support', v: 'steel' });
    expect(classifyOsm({ man_made: 'snow_net' })).toEqual({ k: 'support', v: 'net' });
    expect(classifyOsm({ avalanche_protection: 'snow_net' })).toEqual({ k: 'support', v: 'net' });
    // taggings in use besides man_made/barrier=avalanche_protection (Bavaria mostly uses fence=avalanche)
    expect(classifyOsm({ barrier: 'fence', fence: 'avalanche' })).toEqual({ k: 'support', v: '' });
    expect(classifyOsm({ barrier: 'fence', 'fence:function': 'avalanche', material: 'wood' })).toEqual({ k: 'support', v: 'wood' });
    expect(classifyOsm({ barrier: 'fence', fence_type: 'avalanche_protection' })).toEqual({ k: 'support', v: '' });
    expect(classifyOsm({ barrier: 'avalanche_barrier' })).toEqual({ k: 'dam', v: '' });
    expect(classifyOsm({ natural: 'avalanche_dam' })).toEqual({ k: 'dam', v: '' });
    expect(classifyOsm({ barrier: 'wall', wall: 'avalanche_barrier' })).toEqual({ k: 'dam', v: '' });
    expect(classifyOsm({ utility: 'snow_avalanche_control' })).toEqual({ k: 'blast', v: 'gazex' });
    expect(classifyOsm({ aerialway: 'avalanche' })).toEqual({ k: 'blast', v: 'cable' });
    expect(classifyOsm({ man_made: 'avalanche_protector' })).toEqual({ k: 'shed', v: '' });
    expect(classifyOsm({ hazard: 'curves;avalanche;rock_slide' })).toEqual({ k: 'hazard', v: '' });
    // generic tags whose name says it
    expect(classifyOsm({ barrier: 'fence', name: 'Lawinenverbauung' })).toEqual({ k: 'support', v: '' });
    expect(classifyOsm({ man_made: 'embankment', name: 'Lawinenschutzdamm' })).toEqual({ k: 'dam', v: '' });
    expect(classifyOsm({ man_made: 'embankment', name: 'Sperrdamm Allerheiligenhof-Lawine' })).toEqual({ k: 'dam', v: '' });
    expect(classifyOsm({ aerialway: 'goods', name: 'Lawinensprenglift' })).toEqual({ k: 'blast', v: 'cable' });
    expect(classifyOsm({ highway: 'primary', tunnel: 'yes', name: 'Lawinengalerie Stelvio' })).toEqual({ k: 'shed', v: '' });
    // … but not road barriers, memorials or torrent control
    expect(classifyOsm({ barrier: 'lift_gate', name: 'Lawinenschranke' })).toBeNull();
    expect(classifyOsm({ historic: 'memorial', name: 'Gedenkstein Lawinenopfer 1976' })).toBeNull();
    expect(classifyOsm({ barrier: 'retaining_wall', name: 'Wildbachverbauung - Dosiersperren' })).toBeNull();
    // snow (drift) fences along roads are not avalanche structures; ordinary fences neither
    expect(classifyOsm({ man_made: 'snow_fence' })).toBeNull();
    expect(classifyOsm({ barrier: 'fence', fence_type: 'wood' })).toBeNull();
  });
  it('recognises dams, galleries, blasting installations and hazard spots', () => {
    expect(classifyOsm({ avalanche_protection: 'dam' })?.k).toBe('dam');
    expect(classifyOsm({ man_made: 'avalanche_protection', avalanche_protection: 'mound' })?.k).toBe('dam');
    expect(classifyOsm({ tunnel: 'avalanche_protector', highway: 'primary' })?.k).toBe('shed');
    expect(classifyOsm({ avalanche_protection: 'gazex' })).toEqual({ k: 'blast', v: 'gazex' });
    expect(classifyOsm({ avalanche_protection: 'avalhex' })).toEqual({ k: 'blast', v: 'avalhex' });
    expect(classifyOsm({ man_made: 'gazex' })?.k).toBe('blast');
    expect(classifyOsm({ hazard: 'avalanche' })?.k).toBe('hazard');
  });
  it('ignores rockfall nets, gas tanks, removed structures and unrelated objects', () => {
    expect(classifyOsm({ man_made: 'avalanche_protection', avalanche_protection: 'rockfall' })).toBeNull();
    expect(classifyOsm({ avalanche_protection: 'gasex_storage' })).toBeNull();
    expect(classifyOsm({ 'demolished:man_made': 'avalanche_protection' })).toBeNull();
    expect(classifyOsm({ barrier: 'fence' })).toBeNull();
    expect(classifyOsm({ highway: 'path' })).toBeNull();
  });
});

describe('cells', () => {
  it('maps coordinates to 0.25° cells', () => {
    expect(cellOf(11.39, 47.29)).toEqual([45, 189]);
    expect(cellOf(11.5, 47.5)).toEqual([46, 190]);
    expect(cellsIn(11.4, 47.2, 11.6, 47.3).sort()).toEqual(['45_188', '45_189', '46_188', '46_189']);
  });
});

const line = (k: AvKind, coords: [number, number][], i = 'w1'): AvFeature => ({ type: 'Feature', properties: { i, k, s: 'osm' }, geometry: { type: 'LineString', coordinates: coords } });
const lat0 = 47.3, lon0 = 11.4, my = 1 / 110570, mx = 1 / (111320 * Math.cos((lat0 * Math.PI) / 180));

describe('distanceTo', () => {
  it('measures to the closest point of a line', () => {
    const f = line('support', [[lon0, lat0], [lon0 + 100 * mx, lat0]]);
    const r = distanceTo(lon0 + 50 * mx, lat0 + 30 * my, f.geometry);
    expect(r.d).toBeCloseTo(30, 0);
    expect(r.lon).toBeCloseTo(lon0 + 50 * mx, 6);
  });
  it('is 0 inside a polygon and positive outside', () => {
    const g: AvFeature['geometry'] = { type: 'Polygon', coordinates: [[[lon0, lat0], [lon0 + 100 * mx, lat0], [lon0 + 100 * mx, lat0 + 100 * my], [lon0, lat0 + 100 * my], [lon0, lat0]]] };
    expect(distanceTo(lon0 + 50 * mx, lat0 + 50 * my, g).d).toBe(0);
    expect(distanceTo(lon0 + 150 * mx, lat0 + 50 * my, g).d).toBeCloseTo(50, 0);
  });
  it('handles points', () => {
    expect(distanceTo(lon0, lat0 + 70 * my, { type: 'Point', coordinates: [lon0, lat0] }).d).toBeCloseTo(70, 0);
  });
});

describe('avalancheAlong', () => {
  // route straight north, one sample every 25 m over 2 km
  const route = Array.from({ length: 81 }, (_, k) => ({ lat: lat0 + k * 25 * my, lon: lon0, d: k * 25, ele: 1500 + k * 10 }));
  it('finds a crossing row of snow bridges as "on" the route', () => {
    const f = line('support', [[lon0 - 50 * mx, lat0 + 500 * my], [lon0 + 50 * mx, lat0 + 500 * my]]);
    const hits = avalancheAlong(route, [f]);
    expect(hits).toHaveLength(1);
    expect(hits[0].on).toBe(true);
    expect(hits[0].dist).toBeLessThan(1);
    expect(hits[0].near.d).toBe(500);
    expect(hits[0].from).toBeLessThan(500);
    expect(hits[0].to).toBeGreaterThan(500);
  });
  it('reports structures 150 m beside the route as "near", 400 m away not at all', () => {
    const near = line('support', [[lon0 + 150 * mx, lat0 + 900 * my], [lon0 + 200 * mx, lat0 + 950 * my]], 'a');
    const far = line('support', [[lon0 + 400 * mx, lat0 + 1500 * my], [lon0 + 450 * mx, lat0 + 1500 * my]], 'b');
    const hits = avalancheAlong(route, [near, far]);
    expect(hits).toHaveLength(1);
    expect(hits[0].ids).toEqual(['a']);
    expect(hits[0].on).toBe(false);
    expect(hits[0].dist).toBeCloseTo(150, -1);
  });
  it('merges neighbouring structures of one kind into one section and keeps kinds apart', () => {
    const a = line('support', [[lon0 - 20 * mx, lat0 + 300 * my], [lon0 + 20 * mx, lat0 + 300 * my]], 'a');
    const b = line('support', [[lon0 - 20 * mx, lat0 + 360 * my], [lon0 + 20 * mx, lat0 + 360 * my]], 'b');
    const blast: AvFeature = { type: 'Feature', properties: { i: 'n9', k: 'blast', s: 'osm', v: 'gazex' }, geometry: { type: 'Point', coordinates: [lon0 + 100 * mx, lat0 + 330 * my] } };
    const hits = avalancheAlong(route, [a, b, blast]);
    const sup = hits.filter((h) => h.k === 'support');
    expect(sup).toHaveLength(1);
    expect(sup[0].ids.sort()).toEqual(['a', 'b']);
    expect(hits.find((h) => h.k === 'blast')?.on).toBe(true);
  });
  it('counts polygons only when the route runs inside', () => {
    const zone: AvFeature = { type: 'Feature', properties: { i: 'z1', k: 'path', s: 'x' }, geometry: { type: 'Polygon', coordinates: [[[lon0 - 50 * mx, lat0 + 1000 * my], [lon0 + 50 * mx, lat0 + 1000 * my], [lon0 + 50 * mx, lat0 + 1200 * my], [lon0 - 50 * mx, lat0 + 1200 * my], [lon0 - 50 * mx, lat0 + 1000 * my]]] } };
    const beside: AvFeature = { type: 'Feature', properties: { i: 'z2', k: 'path', s: 'x' }, geometry: { type: 'Polygon', coordinates: [[[lon0 + 10 * mx, lat0 + 1500 * my], [lon0 + 60 * mx, lat0 + 1500 * my], [lon0 + 60 * mx, lat0 + 1600 * my], [lon0 + 10 * mx, lat0 + 1500 * my]]] } };
    const hits = avalancheAlong(route, [zone, beside]);
    expect(hits).toHaveLength(1);
    expect(hits[0].ids).toEqual(['z1']);
    expect(hits[0].from).toBe(1000);
    expect(hits[0].to).toBe(1200);
  });
  it('returns nothing without features or route', () => {
    expect(avalancheAlong(route, [])).toEqual([]);
    expect(avalancheAlong([], [line('support', [[lon0, lat0], [lon0, lat0 + my]])])).toEqual([]);
  });
});

describe('texts', () => {
  it('names the variants', () => {
    expect(avTitle({ k: 'support', v: 'net' })).toMatch(/Schneenetze/);
    expect(avTitle({ k: 'support', v: 'wood' })).toMatch(/aus Holz/);
    expect(avTitle({ k: 'zone', v: 'red' })).toBe('Rote Lawinen-Gefahrenzone');
    expect(avTitle({ k: 'blast', v: 'avalhex' })).toMatch(/Avalhex/);
  });
  it('classifies the height relation', () => {
    expect(relativeHeight(80)).toBe('above');
    expect(relativeHeight(-40)).toBe('below');
    expect(relativeHeight(10)).toBe('level');
    expect(relativeHeight(null)).toBeNull();
  });
});

describe('officialPathEnd', () => {
  // track from east (10.02) to west (10.00) along lat 47; mapped path covers lon 10.010–10.021
  const box = (w: number, e: number, s = 46.999, n = 47.001): AvFeature => ({ type: 'Feature', properties: { i: `p${w}`, k: 'path', s: 'lfu', n: 'Testlahne' }, geometry: { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] } });
  const src = { lat: 47, lon: 10.02 }, spot = { lat: 47, lon: 10.0 };
  it('reports how far before the spot the mapped path of the same track ends', () => {
    const r = officialPathEnd(src, spot, [box(10.01, 10.021)]);
    expect(r?.n).toBe('Testlahne');
    expect(r!.gap).toBeGreaterThan(700);
    expect(r!.gap).toBeLessThan(800);
  });
  it('is silent when the spot lies inside a mapped path', () => {
    expect(officialPathEnd(src, spot, [box(9.99, 10.021)])).toBeNull();
  });
  it('ignores paths that only cross the line further down (another track)', () => {
    expect(officialPathEnd(src, spot, [box(10.004, 10.006)])).toBeNull();
  });
  it('is silent without mapped paths', () => {
    expect(officialPathEnd(src, spot, [])).toBeNull();
  });
});
