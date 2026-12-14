import { describe, expect, it } from 'vitest';
import { analyze, dinSeconds, REST_MIN_S, type Analysis } from './analysis';
import { fitModel, predict, scaledTimeAt, timeAtDistance, PAUSE_PRIOR, SHORT_PAUSE_PRIOR, type ModelTrack } from './model';
import { resolveRests, predictPlan, highestIndex } from './pauses';
import type { TrackPoint } from './geo';
import type { Marker } from '../services/db';

const M_PER_DEG_LAT = 111195;

/** Straight line north in 10-m steps at DIN speed, with pauses (minutes) at given fractions of the route. */
function walk(km: number, pauses: { at: number; min: number }[] = [], grade = 0): TrackPoint[] {
  const pts: TrackPoint[] = [];
  const n = Math.round((km * 1000) / 10);
  let t = Date.UTC(2026, 0, 10, 8, 0, 0), ele = 900;
  for (let i = 0; i <= n; i++) {
    const lat = 47.4 + (i * 10) / M_PER_DEG_LAT;
    pts.push({ lat, lon: 10.3, ele, t });
    for (const p of pauses) if (i === Math.round(n * p.at)) for (let k = 1; k <= p.min * 6; k++) { t += 10_000; pts.push({ lat, lon: 10.3, ele, t }); }
    const dz = 10 * grade;
    t += dinSeconds(10, Math.max(0, dz), Math.max(0, -dz)) * 1000;
    ele += dz;
  }
  return pts;
}

const track = (id: string, movingTime: number, pauseTime: number, restTime?: number | null): ModelTrack => ({
  id, condition: 'schneefrei', activity: 'wandern', movingTime, pauseTime, restTime,
  bins: Array.from({ length: 7 }, () => ({ dist: 1000, din: movingTime / 7, act: movingTime / 7 })),
});

describe('rest detection', () => {
  it('counts pauses of 10 min or more as rests, shorter ones as short stops', () => {
    const a = analyze(walk(6, [{ at: 0.3, min: 4 }, { at: 0.6, min: 25 }]));
    expect(a.stats.pauseTime).toBeGreaterThan(27 * 60);
    expect(a.stats.restTime).toBeGreaterThan(23 * 60);
    expect(a.stats.restTime).toBeLessThan(26 * 60);
    expect(a.stats.restTime!).toBeGreaterThanOrEqual(REST_MIN_S);
  });
  it('has no rest time without timestamps', () => {
    const a = analyze(walk(2).map((p) => ({ ...p, t: null })));
    expect(a.stats.restTime).toBeNull();
  });
});

describe('pause shares', () => {
  it('uses the defaults without tours', () => {
    const m = fitModel([]);
    expect(m.pauseRatio).toBe(PAUSE_PRIOR);
    expect(m.shortPauseRatio).toBe(SHORT_PAUSE_PRIOR);
  });
  it('learns the short-stop share only from tours with a known rest time', () => {
    const ts = [track('a', 10_000, 2_500, 2_000), track('b', 10_000, 2_500, 2_000), track('c', 10_000, 2_500, 2_000), track('old', 10_000, 4_000)];
    const m = fitModel(ts, undefined, false);
    expect(m.shortPauseTracks).toBe(3);
    expect(m.pauseTracks).toBe(4);
    // short share: median 5 %, shrunk towards 6 % with weight 2 → (0.05·3 + 0.06·2) / 5
    expect(m.shortPauseRatio).toBeCloseTo((0.05 * 3 + 0.06 * 2) / 5, 5);
    expect(m.shortPauseRatio).toBeLessThanOrEqual(m.pauseRatio);
  });
});

describe('predict with pauses', () => {
  const route = analyze(walk(8, [], 0.08).map((p) => ({ ...p, t: null })));
  const m = fitModel([]);

  it('without planned rests adds the share of all pauses', () => {
    const p = predict(m, route.segments, 'schneefrei');
    expect(p.rest).toBe(0);
    expect(p.total).toBeCloseTo(p.moving * (1 + PAUSE_PRIOR), 3);
    expect(p.ratioAuto).toBe(true);
  });

  it('with a planned rest adds short stops plus the fixed rest at its place', () => {
    const d = 5000, sec = 30 * 60;
    const p = predict(m, route.segments, 'schneefrei', 1, { rests: [{ d, sec, label: 'Gipfel' }] });
    expect(p.ratio).toBe(SHORT_PAUSE_PRIOR);
    expect(p.rest).toBe(sec);
    expect(p.total).toBeCloseTo(p.moving * (1 + SHORT_PAUSE_PRIOR) + sec, 3);
    const arrive = timeAtDistance(p, d);
    expect(p.rests[0]).toMatchObject({ d, sec, label: 'Gipfel' });
    expect(p.rests[0].arrive).toBeCloseTo(arrive, 3);
    // just after the rest the clock has moved on by the rest
    expect(timeAtDistance(p, d + 1) - arrive).toBeGreaterThan(sec);
    expect(timeAtDistance(p, d + 1) - arrive).toBeLessThan(sec + 5);
    expect(timeAtDistance(p, 1e9)).toBeCloseTo(p.total, 3);
    // the spread applies to the walking part only
    expect(p.high - p.total).toBeCloseTo((p.total - sec) * (Math.exp(1.2816 * m.sigma) - 1), 3);
  });

  it('times are non-decreasing along the route', () => {
    const p = predict(m, route.segments, 'schneefrei', 1, { rests: [{ d: 0, sec: 600 }, { d: 3000, sec: 900 }, { d: 99_999, sec: 300 }] });
    for (let i = 1; i < p.cumTime.length; i++) expect(p.cumTime[i]).toBeGreaterThanOrEqual(p.cumTime[i - 1]);
    for (let i = 1; i < p.cumDist.length; i++) expect(p.cumDist[i]).toBeGreaterThanOrEqual(p.cumDist[i - 1]);
    expect(p.rest).toBe(1800);
  });

  it('a share set by hand replaces the learned one', () => {
    const p = predict(m, route.segments, 'schneefrei', 1, { ratio: 0.2, rests: [{ d: 4000, sec: 600 }] });
    expect(p.ratio).toBe(0.2);
    expect(p.ratioAuto).toBe(false);
    expect(p.shortPause).toBeCloseTo(p.moving * 0.2, 3);
    const none = predict(m, route.segments, 'schneefrei', 1, { ratio: 0 });
    expect(none.total).toBeCloseTo(none.moving, 3);
  });

  it('scaling to another total keeps the rests fixed', () => {
    const p = predict(m, route.segments, 'schneefrei', 1, { rests: [{ d: 4000, sec: 1800 }] });
    const at = scaledTimeAt(p, (p.total - 1800) * 2 + 1800);
    expect(at(1e9)).toBeCloseTo((p.total - 1800) * 2 + 1800, 3);
    expect(at(4001) - at(4000)).toBeGreaterThan(1800);
    expect(at(4000)).toBeCloseTo(timeAtDistance(p, 4000) * 2, 3);
  });
});

describe('resolveRests', () => {
  const a = analyze([0, 1, 2, 3, 4].map((i) => ({ lat: 47.4 + (i * 500) / M_PER_DEG_LAT, lon: 10.3, ele: [900, 1100, 1400, 1200, 1000][i], t: null })));
  const marker = (id: string, lat: number, lon = 10.3): Marker => ({ id, lat, lon, ele: null, d: 0, type: 'huette', note: 'Alpe Oberberg', createdAt: 0 });

  it('puts the highest point, markers near the route and kilometres on the route', () => {
    const top = highestIndex(a)!;
    const r = resolveRests([
      { id: '1', at: 'km', d: 99_000, min: 10 },
      { id: '2', at: 'top', min: 30 },
      { id: '3', at: 'marker', markerId: 'm1', min: 45 },
      { id: '4', at: 'marker', markerId: 'far', min: 45 },
      { id: '5', at: 'marker', markerId: 'gone', min: 45 },
    ], a, [marker('m1', 47.4 + 510 / M_PER_DEG_LAT), marker('far', 47.4, 10.4)]);
    expect(r.map((x) => x.id)).toEqual(['3', '2', '1']);
    expect(r.find((x) => x.id === '2')!.d).toBe(a.cum[top]);
    expect(r.find((x) => x.id === '3')).toMatchObject({ sec: 2700, label: 'Alpe Oberberg' });
    expect(r.find((x) => x.id === '1')!.d).toBe(a.cum[a.cum.length - 1]);
  });

  it('predictPlan applies buffer, share and rests of a plan', () => {
    const route: Analysis = analyze(walk(6, [], 0.1).map((p) => ({ ...p, t: null })));
    const m = fitModel([]);
    const p = predictPlan(m, route, 'schneefrei', { buffer: 1.2, pauseRatio: 0.1, rests: [{ id: 'x', at: 'top', min: 20 }] });
    const base = predict(m, route.segments, 'schneefrei');
    expect(p.moving).toBeCloseTo(base.moving * 1.2, 3);
    expect(p.total).toBeCloseTo(p.moving * 1.1 + 1200, 3);
    expect(p.rests[0].label).toBe('Höchster Punkt');
  });
});
