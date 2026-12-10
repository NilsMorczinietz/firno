import { describe, it, expect } from 'vitest';
import { riskParams, judge, levelAt, levelParams, riskSpans, runoutSpans, hasPeriods, periodAt, problemHits, glideSpots } from './risk';
import type { RegionBulletin } from '../services/avalanche';

const bulletin = (over: Partial<RegionBulletin>): RegionBulletin => ({
  regionId: 'AT-07-01', regionName: 'Test', maxLevel: 3, ratings: [], problems: [], highlights: '', activity: '', snowpack: '', tendency: '',
  headline: '', validFrom: '', validTo: '', published: '', lang: 'de', provider: 'AT-07', trend: null, ...over,
});

describe('avalanche check (reduction method)', () => {
  const b = bulletin({
    ratings: [{ level: 3, elevation: { lower: '2000' }, period: 'all_day' }, { level: 2, elevation: { upper: '2000' }, period: 'all_day' }],
    problems: [{ type: 'wind_slab', aspects: ['N', 'NE', 'E'], elevation: { lower: '2200' }, period: 'all_day' }, { type: 'gliding_snow', aspects: ['S'], period: 'all_day' }],
  });
  const p = riskParams(b);

  it('picks the level by elevation band', () => {
    expect(levelAt(p, 1500)).toBe(2);
    expect(levelAt(p, 2500)).toBe(3);
  });

  it('applies the limit slope angle per level (bands without problems as published)', () => {
    // below 2000 m the bulletin names no problem → level 2 applies everywhere there
    expect(judge(p, 38, 1500, 180).cls).toBe(1); // level 2 → 40°, 38° = borderline
    expect(judge(p, 41, 1500, 180).cls).toBe(2);
    expect(judge(p, 41, 1500, 180)).toMatchObject({ level: 2, outside: false });
  });

  it('uses the published level in the core zone and one level lower outside (SLF)', () => {
    const v = judge(p, 36, 2300, 10); // north slope above 2200 m: wind slab core zone → level 3 → 35°
    expect(v).toMatchObject({ level: 3, base: 3, outside: false, cls: 2 });
    expect(v.core?.type).toBe('wind_slab');
    // south slope above 2200 m: gliding snow names S → still the published level
    expect(judge(p, 36, 2300, 180)).toMatchObject({ level: 3, outside: false, cls: 2 });
    // west slope above 2200 m: no problem there → level 2 → 40°
    expect(judge(p, 36, 2300, 270)).toMatchObject({ level: 2, base: 3, outside: true, cls: 1 });
    // north slope 2000–2200 m: rated 3, wind slab only from 2200 m, gliding snow S → outside → 2
    expect(judge(p, 36, 2100, 0)).toMatchObject({ level: 2, outside: true });
    // flat terrain has no aspect → as published
    expect(judge(p, 10, 2300, 270)).toMatchObject({ level: 3, outside: false, cls: 0 });
  });

  it('never goes below level 1 and keeps bulletins without problems as published', () => {
    const one = riskParams(bulletin({ maxLevel: 1, ratings: [{ level: 1, period: 'all_day' }], problems: [{ type: 'wind_slab', aspects: ['N'], period: 'all_day' }] }));
    expect(judge(one, 45, 2000, 180)).toMatchObject({ level: 1, cls: 1 });
    const none = riskParams(bulletin({ ratings: [{ level: 3, period: 'all_day' }], problems: [{ type: 'no_distinct_avalanche_problem', aspects: [], period: 'all_day' }] }));
    expect(judge(none, 36, 2000, 180)).toMatchObject({ level: 3, outside: false, cls: 2 });
  });

  it('merges critical route sections', () => {
    const samples = [10, 20, 37, 38, 20, 20, 20, 20, 42].map((slope, i) => ({ d: i * 25, slope, aspect: 180, lat: 47 + i * 1e-4, lon: 11, ele: 1500 }));
    const spans = riskSpans(samples, p);
    expect(spans.length).toBe(2);
    expect(spans[0]).toMatchObject({ cls: 1, from: 50, to: 75, base: 2, outside: false });
    expect(spans[1]).toMatchObject({ cls: 2, from: 200 });
    expect(spans[0].path.length).toBeGreaterThan(1);
  });
});

describe('level 1: extremely steep slopes', () => {
  it('flags > 40° as borderline, never as avoid', () => {
    const p = levelParams(1);
    expect(judge(p, 39, 1500, 0).cls).toBe(0);
    expect(judge(p, 41, 1500, 0)).toMatchObject({ cls: 1, level: 1, limit: 40 });
    expect(judge(p, 55, 1500, 0).cls).toBe(1);
  });
});

describe('runout sections along the route', () => {
  const S = Array.from({ length: 20 }, (_, i) => ({ d: i * 25, lat: 47 + i * 0.0002, lon: 10 }));
  const hit = (cls: 1 | 2, slope = 38) => ({ cls, slope, aspect: 0, ele: 1800, dist: 300, drop: 200 });
  it('merges adjacent hits and takes the worst class', () => {
    const hits = S.map((_, i) => (i >= 4 && i <= 7 ? hit(i === 6 ? 2 : 1, 30 + i) : null));
    const sp = runoutSpans(S, hits);
    expect(sp).toHaveLength(1);
    expect(sp[0]).toMatchObject({ from: 100, to: 175, cls: 2 });
    expect(sp[0].worst.slope).toBe(36);
  });
  it('splits on a large gap and leaves out skipped points', () => {
    const hits = S.map((_, i) => (i === 2 || i === 12 ? hit(1) : null));
    expect(runoutSpans(S, hits)).toHaveLength(2);
    expect(runoutSpans(S, hits, (i) => i === 12)).toHaveLength(1);
  });
});

describe('suitable danger level without a bulletin', () => {
  it('follows the slope limits 40° / 35° / 30°', async () => {
    const { suitableLevel, levelParams } = await import('./risk');
    const s = (...deg: number[]) => deg.map((slope) => ({ slope }));
    expect(suitableLevel(s(20, 29)).level).toBe(4);
    expect(suitableLevel(s(20, 31)).level).toBe(3);
    expect(suitableLevel(s(36)).level).toBe(2);
    expect(suitableLevel(s(42)).level).toBe(1);
    expect(suitableLevel(s(42)).steepest).toBe(42);
    expect(levelAt(levelParams(3), 1500)).toBe(3);
  });
});

describe('morning/afternoon, forest and avalanche problems', () => {
  const spring = bulletin({
    maxLevel: 3,
    ratings: [{ level: 2, period: 'earlier' }, { level: 3, period: 'later' }],
    problems: [{ type: 'wet_snow', aspects: ['E', 'SE', 'S'], period: 'later' }, { type: 'wind_slab', aspects: ['N'], elevation: { lower: '2400' }, period: 'all_day' }],
  });

  it('splits the bulletin by part of the day', () => {
    expect(hasPeriods(spring)).toBe(true);
    expect(hasPeriods(bulletin({ ratings: [{ level: 2, period: 'all_day' }] }))).toBe(false);
    const am = riskParams(spring, 'earlier'), pm = riskParams(spring, 'later'), all = riskParams(spring);
    expect(am.maxLevel).toBe(2);
    expect(pm.maxLevel).toBe(3);
    expect(am.core.map((c) => c.type)).toEqual(['wind_slab']); // wet snow only in the afternoon
    expect(pm.core.map((c) => c.type)).toEqual(['wet_snow', 'wind_slab']);
    // morning: level 2, only wind slab N above 2400 m → a south slope at 1800 m is outside → level 1 (> 40° borderline)
    expect(judge(am, 36, 1800, 180)).toMatchObject({ level: 1, outside: true, cls: 0 });
    expect(judge(am, 36, 2500, 0)).toMatchObject({ level: 2, cls: 1 }); // core zone: level 2 → 40°, 36° borderline
    // afternoon: level 3 with wet snow E–S → south slope in the core zone → 35°; west slope outside → level 2
    expect(judge(pm, 36, 1800, 180)).toMatchObject({ level: 3, cls: 2 });
    expect(judge(pm, 36, 1800, 270)).toMatchObject({ level: 2, cls: 1 });
    expect(all.maxLevel).toBe(3); // merged = conservative
    expect(periodAt(Date.parse('2026-03-10T09:30:00+01:00'))).toBe('earlier');
    expect(periodAt(Date.parse('2026-03-10T13:00:00+01:00'))).toBe('later');
    expect(periodAt(Date.parse('2026-07-10T11:30:00+02:00'))).toBe('earlier'); // summer time
  });

  it('judges each sample with its own parameters and treats forest as borderline', () => {
    const am = riskParams(spring, 'earlier'), pm = riskParams(spring, 'later');
    const samples = [41, 41, 10, 10, 10, 36, 36].map((slope, i) => ({ d: i * 40, slope, aspect: 180, lat: 47 + i * 1e-3, lon: 11, ele: 1800 }));
    // first two in the morning (outside the core zone → level 1: 41° extremely steep = borderline), last two in the afternoon (core zone: avoid)
    const spans = riskSpans(samples, (i) => (i < 3 ? am : pm));
    expect(spans.map((s) => s.cls)).toEqual([1, 2]);
    // afternoon section inside forest: reported as borderline, flagged as forest
    const wood = riskSpans(samples, (i) => (i < 3 ? am : pm), 60, (i) => i >= 5);
    expect(wood[1]).toMatchObject({ cls: 1, forest: true });
    // mixed open/forest section: open terrain decides
    const mixed = riskSpans(samples, pm, 60, (i) => i === 6);
    expect(mixed[mixed.length - 1]).toMatchObject({ cls: 2, forest: false });
  });

  it('finds route samples inside the problem aspects and elevations', () => {
    const samples = [
      { d: 0, slope: 35, aspect: 0, lat: 0, lon: 0, ele: 2500 }, // N, high → hit
      { d: 100, slope: 25, aspect: 0, lat: 0, lon: 0, ele: 2500 }, // too flat
      { d: 200, slope: 38, aspect: 0, lat: 0, lon: 0, ele: 2000 }, // too low
      { d: 300, slope: 33, aspect: 90, lat: 0, lon: 0, ele: 2600 }, // wrong aspect
    ];
    expect(problemHits(samples, spring.problems[1], 'AT-07')).toEqual({ n: 1, first: 0, maxSlope: 35 });
    expect(problemHits(samples, { aspects: [] }, 'AT-07').n).toBe(3); // no aspects given = all
  });
});

describe('gliding snow spots', () => {
  const smp = (slope: number, aspect: number, ele: number, d: number) => ({ d, slope, aspect, ele, lat: 47, lon: 11 });
  const probs = [{ aspects: ['S', 'SW'], elevation: { upper: '2000' } }];
  const samples = [smp(32, 180, 1700, 0), smp(25, 180, 1700, 100), smp(35, 0, 1700, 200), smp(33, 200, 2100, 300), smp(30, 225, 1800, 400)];
  it('needs smooth ground, ≥ 28°, the problem aspects and elevations', () => {
    expect(glideSpots(samples, probs, () => true, 'euregio')).toEqual([0, 4]);
    expect(glideSpots(samples, probs, (i) => i !== 0, 'euregio')).toEqual([4]); // 0: forest / dwarf pine / scree
  });
  it('nothing without a gliding snow problem', () => {
    expect(glideSpots(samples, [], () => true, 'euregio')).toEqual([]);
  });
});
