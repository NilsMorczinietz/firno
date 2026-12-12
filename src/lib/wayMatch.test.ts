import { describe, expect, it } from 'vitest';
import { codeFromOmt, matchCodes, pisteFromType, type MatchLine } from './wayMatch';
import { catOf, code, OFF, Piste, pisteOf, Surf, SURF_GUESS, Way, wayOf, surfOf } from './ways';
import type { TrackPoint } from './geo';

// 1e-5° lat ≈ 1.1 m; around 47° N 1e-5° lon ≈ 0.76 m
const LAT = 47.4, LON = 10.3;
const pt = (dx: number, dy: number): TrackPoint => ({ lon: LON + dx / 76000, lat: LAT + dy / 110570, ele: null, t: null });
const line = (c: number, ...xy: [number, number][]): MatchLine => ({ c, coords: xy.map(([x, y]) => [LON + x / 76000, LAT + y / 110570]) });
/** Points every 10 m along x from x0 to x1 at height y. */
const walk = (x0: number, x1: number, y = 0) => { const out: TrackPoint[] = []; for (let x = x0; x <= x1; x += 10) out.push(pt(x, y)); return out; };

const TRACK = code(Way.Track, Surf.Gravel, Piste.None, true);
const PATH = code(Way.Path, Surf.Natural, Piste.None, true);

describe('codeFromOmt', () => {
  it('maps OpenMapTiles classes to way codes', () => {
    expect(wayOf(codeFromOmt({ class: 'track', surface: 'unpaved' })!)).toBe(Way.Track);
    expect(surfOf(codeFromOmt({ class: 'track', surface: 'unpaved' })!)).toBe(Surf.Gravel);
    expect(codeFromOmt({ class: 'path', subclass: 'footway', surface: 'paved' })).toBe(code(Way.FootCycle, Surf.Paved));
    expect(codeFromOmt({ class: 'path', subclass: 'path' })).toBe(code(Way.Path, Surf.Natural, Piste.None, true));
    expect(codeFromOmt({ class: 'minor' })! & SURF_GUESS).toBeTruthy();
    expect(wayOf(codeFromOmt({ class: 'path', subclass: 'steps' })!)).toBe(Way.Steps);
    expect(codeFromOmt({ class: 'rail' })).toBeNull();
    expect(codeFromOmt({ class: 'aerialway' })).toBeNull();
  });
  it('knows piste types', () => {
    expect(pisteFromType('hike')).toBe(Piste.Hike);
    expect(pisteFromType('snow_park')).toBe(Piste.None);
  });
});

describe('matchCodes', () => {
  it('follows the way the track runs on, with GPS noise', () => {
    const pts = walk(0, 300).map((p, i) => ({ ...p, lat: p.lat + ((i % 3) - 1) * 6 / 110570 }));
    const codes = matchCodes(pts, [line(TRACK, [-50, 0], [400, 0]), line(PATH, [-50, 60], [400, 60])]);
    expect(codes.every((c) => c === TRACK)).toBe(true);
  });

  it('switches ways at a junction and ignores the crossing way', () => {
    // track along y=0 up to x=200, then the path continues; a road crosses at x=100
    const pts = walk(0, 400);
    const road = code(Way.MinorRoad, Surf.Paved);
    const codes = matchCodes(pts, [line(TRACK, [0, 0], [200, 0]), line(PATH, [200, 0], [400, 0]), line(road, [100, -200], [100, 200])]);
    expect(codes[5]).toBe(TRACK);
    expect(codes[15]).toBe(TRACK);
    expect(codes[35]).toBe(PATH);
    expect(codes.filter((c) => c === road)).toHaveLength(0);
  });

  it('marks sections away from every way as off', () => {
    const codes = matchCodes(walk(0, 200, 0), [line(TRACK, [0, 80], [200, 80])]);
    expect(codes.every((c) => c === OFF)).toBe(true);
    expect(catOf('way', codes[3])).toBe('off');
  });

  it('adds piste types, also where no way lies below', () => {
    const codes = matchCodes(walk(0, 200), [line(TRACK, [0, 0], [100, 0])], [line(Piste.Hike, [0, 2], [200, 2])]);
    expect(pisteOf(codes[5])).toBe(Piste.Hike);
    expect(wayOf(codes[5])).toBe(Way.Track);
    expect(pisteOf(codes[18])).toBe(Piste.Hike);
    expect(wayOf(codes[18])).toBe(Way.Path);
    expect(catOf('winter', codes[18])).toBe('groomed');
  });

  it('does not take a cross-country track next to the road for the road', () => {
    const road = code(Way.MinorRoad, Surf.Paved);
    const pts = walk(0, 300);
    const codes = matchCodes(pts, [line(road, [-10, 0], [310, 0])], [line(Piste.Nordic, [-10, 9], [310, 9])]);
    expect(codes.every((c) => c === road)).toBe(true);
    // but on the cross-country track itself it is one
    const on = matchCodes(walk(0, 300, 9), [line(road, [-10, 0], [310, 0])], [line(Piste.Nordic, [-10, 9], [310, 9])]);
    expect(catOf('winter', on[10])).toBe('piste');
  });

  it('smooths short flickers to a parallel way', () => {
    const pts = walk(0, 300);
    // a parallel path 12 m off touches the track for 20 m in the middle
    pts[15] = { ...pts[15], lat: pts[15].lat + 13 / 110570 };
    pts[16] = { ...pts[16], lat: pts[16].lat + 13 / 110570 };
    const codes = matchCodes(pts, [line(TRACK, [-10, 0], [310, 0]), line(PATH, [-10, 15], [310, 15])]);
    expect(codes.every((c) => c === TRACK)).toBe(true);
  });
});
