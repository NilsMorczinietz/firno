import { describe, expect, it } from 'vitest';
import { classifyTags, codesFromBrouter, decodeWays, encodeWays, indexTrails, markWinterTrails, pisteOf, Piste, reversePoints, summarize, surfOf, Surf, wayOf, Way, OFF, code, SURF_GUESS, catOf } from './ways';
import type { TrackPoint } from './geo';

describe('classifyTags', () => {
  it('maps highway, surface and grades', () => {
    const c = classifyTags('highway=track surface=gravel tracktype=grade2');
    expect(wayOf(c)).toBe(Way.Track);
    expect(surfOf(c)).toBe(Surf.Gravel);
    expect(c & SURF_GUESS).toBe(0);
  });
  it('derives the surface from the way type when none is mapped', () => {
    const road = classifyTags('highway=residential');
    expect(surfOf(road)).toBe(Surf.Paved);
    expect(road & SURF_GUESS).toBeTruthy();
    expect(surfOf(classifyTags('highway=track tracktype=grade4'))).toBe(Surf.Natural);
    expect(surfOf(classifyTags('highway=path'))).toBe(Surf.Natural);
    expect(surfOf(classifyTags('highway=track'))).toBe(Surf.Unknown);
  });
  it('lets the SAC scale rule the difficulty', () => {
    expect(wayOf(classifyTags('highway=path sac_scale=mountain_hiking'))).toBe(Way.Mountain);
    expect(wayOf(classifyTags('highway=path sac_scale=demanding_alpine_hiking'))).toBe(Way.Alpine);
    expect(wayOf(classifyTags('highway=path sac_scale=hiking'))).toBe(Way.Path);
    expect(wayOf(classifyTags('highway=residential sac_scale=mountain_hiking'))).toBe(Way.MinorRoad);
    expect(wayOf(classifyTags('highway=via_ferrata sac_scale=alpine_hiking'))).toBe(Way.ViaFerrata);
  });
  it('reads piste types including BRouter\'s "unknown"', () => {
    expect(pisteOf(classifyTags('highway=track piste:type=sled'))).toBe(Piste.Sled);
    expect(pisteOf(classifyTags('highway=path piste:type=unknown'))).toBe(Piste.Marked);
    expect(pisteOf(classifyTags('piste:type=nordic'))).toBe(Piste.Nordic);
    expect(wayOf(classifyTags('piste:type=nordic'))).toBe(Way.Path);
    expect(wayOf(classifyTags(''))).toBe(Way.Unknown);
  });
});

describe('codesFromBrouter', () => {
  const head = ['Longitude', 'Latitude', 'Elevation', 'Distance', 'WayTags'];
  const coords = [[11, 47], [11.001, 47], [11.002, 47], [11.003, 47]];
  it('assigns each row to the coordinates up to its end point', () => {
    const msgs = [head, ['11001000', '47000000', '0', '0', 'highway=residential'], ['11003000', '47000000', '0', '0', 'highway=track surface=gravel']];
    const out = codesFromBrouter(coords, msgs)!;
    expect(out.map(wayOf)).toEqual([Way.MinorRoad, Way.MinorRoad, Way.Track, Way.Track]);
  });
  it('returns null without usable messages', () => {
    expect(codesFromBrouter(coords, undefined)).toBeNull();
    expect(codesFromBrouter(coords, [['x']])).toBeNull();
    expect(codesFromBrouter(coords, [['Longitude', 'Latitude'], ['1', '2']])).toBeNull();
  });
});

const P = (lon: number, w?: number): TrackPoint => ({ lat: 47, lon, ele: null, t: null, ...(w != null ? { w } : {}) });
const Q = (lat: number, lon: number, w: number): TrackPoint => ({ lat, lon, ele: null, t: null, w });

describe('reversePoints', () => {
  it('moves codes to the other end of their section', () => {
    const a = code(Way.MinorRoad), b = code(Way.Track);
    const pts = [P(0, a), P(1, a), P(2, b), P(3, b)];
    const r = reversePoints(pts);
    expect(r.map((p) => p.lon)).toEqual([3, 2, 1, 0]);
    // sections reversed: 3→2 (track), 2→1 (track), 1→0 (road)
    expect(r.map((p) => p.w)).toEqual([b, b, b, a]);
    expect(reversePoints(reversePoints(pts)).slice(1).map((p) => p.w)).toEqual(pts.slice(1).map((p) => p.w));
  });
  it('leaves points without codes alone', () => {
    expect(reversePoints([P(0), P(1)]).every((p) => p.w == null)).toBe(true);
  });
});

describe('encodeWays / decodeWays', () => {
  it('round-trips with gaps', () => {
    const pts = [P(0, 5), P(1, 5), P(2), P(3, 9)];
    const s = encodeWays(pts);
    expect(s).toBe('5*2,*1,9*1');
    const back = decodeWays(pts.map((p) => P(p.lon)), s);
    expect(back.map((p) => p.w)).toEqual([5, 5, undefined, 9]);
  });
  it('drops codes when the geometry no longer matches', () => {
    const pts = [P(0), P(1), P(2)];
    expect(decodeWays(pts, '5*2')).toBe(pts);
    expect(encodeWays(pts)).toBe('');
    expect(decodeWays(pts, undefined)).toBe(pts);
  });
});

describe('summarize', () => {
  it('sums distances per category and merges adjacent spans', () => {
    const road = code(Way.MinorRoad, Surf.Paved), track = code(Way.Track, Surf.Gravel), sled = code(Way.Track, Surf.Gravel, Piste.Sled);
    const pts = [P(0, road), P(1, road), P(2, road), P(3, track), P(4, sled), P(5, OFF), P(6)];
    const cum = [0, 100, 200, 300, 400, 500, 600];
    const s = summarize('winter', pts, cum);
    expect(s.total).toBe(600);
    expect(s.known).toBe(500);
    expect(s.spans.map((x) => [x.from, x.to, x.cat])).toEqual([[0, 200, 'cleared'], [200, 300, 'open'], [300, 400, 'groomed'], [400, 500, 'off'], [500, 600, 'unknown']]);
    expect(s.shares[0].cat.id).toBe('cleared');
    expect(s.shares[s.shares.length - 1].cat.id).toBe('unknown');
    expect(s.shares.find((x) => x.cat.id === 'groomed')!.subs).toEqual([{ label: 'Rodelbahn', dist: 100 }]);
    const surf = summarize('surface', pts, cum);
    expect(surf.shares.find((x) => x.cat.id === 'gravel')!.dist).toBe(200);
  });
  it('treats skitour routes as untracked trails and pistes as no-go for walkers', () => {
    expect(catOf('winter', code(Way.Path, Surf.Natural, Piste.Skitour))).toBe('trail');
    expect(catOf('winter', code(Way.Unknown, Surf.Unknown, Piste.Downhill))).toBe('piste');
    expect(catOf('winter', undefined)).toBe('unknown');
  });
});

describe('markWinterTrails', () => {
  // trail along lat 47 from lon 11.000 to 11.010
  const idx = indexTrails({ cover: [10, 46, 12, 48], lines: [[1100000, 4700000, 1101000, 4700000]] });
  const path = code(Way.Path, Surf.Natural);
  it('upgrades sections on a groomed winter trail', () => {
    const pts: TrackPoint[] = [Q(47, 11.001, path), Q(47.00005, 11.003, path), Q(47.001, 11.004, path)];
    const out = markWinterTrails(pts, idx);
    expect(pisteOf(out[1].w!)).toBe(Piste.Hike);
    expect(pisteOf(out[0].w!)).toBe(Piste.Hike); // first point mirrors the first section
    expect(pisteOf(out[2].w!)).toBe(Piste.None); // ~110 m off the trail
  });
  it('keeps freehand legs, other pistes and routes outside the covered area', () => {
    const off: TrackPoint[] = [Q(47, 11.001, OFF), Q(47, 11.003, OFF)];
    expect(markWinterTrails(off, idx)[1].w).toBe(OFF);
    const sled = code(Way.Track, Surf.Gravel, Piste.Sled);
    expect(markWinterTrails([Q(47, 11.001, sled), Q(47, 11.003, sled)], idx)[1].w).toBe(sled);
    const far: TrackPoint[] = [Q(40, 11.001, path), Q(40, 11.003, path)];
    expect(markWinterTrails(far, idx)).toBe(far);
  });
});

describe('reduceForStorage', () => {
  it('keeps the points where the way type changes', async () => {
    const { reduceForStorage } = await import('./analysis');
    const road = code(Way.MinorRoad), track = code(Way.Track);
    // straight line along lat 47: Douglas-Peucker alone would keep only both ends
    const pts = Array.from({ length: 11 }, (_, i) => ({ lat: 47, lon: 11 + i * 0.001, ele: null, t: null, w: i <= 4 ? road : track }));
    const out = reduceForStorage(pts);
    expect(out.map((p) => p.lon)).toEqual([11, 11.004, 11.01]);
    expect(out.map((p) => p.w)).toEqual([road, road, track]);
  });
});
