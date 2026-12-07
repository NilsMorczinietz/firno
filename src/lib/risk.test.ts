import { describe, it, expect } from 'vitest';
import { riskParams, judge, levelAt, riskSpans, runoutSpans } from './risk';
import type { RegionBulletin } from '../services/avalanche';

const bulletin = (over: Partial<RegionBulletin>): RegionBulletin => ({
  regionId: 'AT-07-01', regionName: 'Test', maxLevel: 3, ratings: [], problems: [], highlights: '', activity: '', snowpack: '', tendency: '',
  headline: '', validFrom: '', validTo: '', published: '', lang: 'de', provider: 'AT-07', ...over,
});

describe('Lawinen-Check (Reduktionsmethode)', () => {
  const b = bulletin({
    ratings: [{ level: 3, elevation: { lower: '2000' }, period: 'all_day' }, { level: 2, elevation: { upper: '2000' }, period: 'all_day' }],
    problems: [{ type: 'wind_slab', aspects: ['N', 'NE', 'E'], elevation: { lower: '2200' }, period: 'all_day' }, { type: 'gliding_snow', aspects: ['S'], period: 'all_day' }],
  });
  const p = riskParams(b);

  it('wählt die Stufe nach Höhenlage', () => {
    expect(levelAt(p, 1500)).toBe(2);
    expect(levelAt(p, 2500)).toBe(3);
  });

  it('wendet die Grenzneigung je Stufe an', () => {
    expect(judge(p, 38, 1500, 180).cls).toBe(1); // Stufe 2 → 40°, 38° = Grenzbereich
    expect(judge(p, 41, 1500, 180).cls).toBe(2);
    expect(judge(p, 36, 2100, 180).cls).toBe(2); // Stufe 3 → 35°
    expect(judge(p, 28, 2100, 180).cls).toBe(0);
  });

  it('verschärft in der Kernzone um eine Stufe, Gleitschnee zählt nicht', () => {
    const v = judge(p, 31, 2300, 10); // Nordhang über 2200 m → Stufe 4 → 30°
    expect(v.level).toBe(4);
    expect(v.cls).toBe(2);
    expect(v.core?.type).toBe('wind_slab');
    expect(judge(p, 31, 2300, 180)).toMatchObject({ level: 3, cls: 1, core: null }); // Südhang: nur Gleitschnee → Stufe 3, Grenzbereich
  });

  it('fasst kritische Routenabschnitte zusammen', () => {
    const samples = [10, 20, 37, 38, 20, 20, 20, 20, 42].map((slope, i) => ({ d: i * 25, slope, aspect: 180, lat: 47 + i * 1e-4, lon: 11, ele: 1500 }));
    const spans = riskSpans(samples, p);
    expect(spans.length).toBe(2);
    expect(spans[0]).toMatchObject({ cls: 1, from: 50, to: 75 });
    expect(spans[1]).toMatchObject({ cls: 2, from: 200 });
    expect(spans[0].path.length).toBeGreaterThan(1);
  });
});

describe('Auslauf-Abschnitte entlang der Route', () => {
  const S = Array.from({ length: 20 }, (_, i) => ({ d: i * 25, lat: 47 + i * 0.0002, lon: 10 }));
  const hit = (cls: 1 | 2, slope = 38) => ({ cls, slope, aspect: 0, ele: 1800, dist: 300, drop: 200 });
  it('fasst benachbarte Treffer zusammen und nimmt die schlimmste Klasse', () => {
    const hits = S.map((_, i) => (i >= 4 && i <= 7 ? hit(i === 6 ? 2 : 1, 30 + i) : null));
    const sp = runoutSpans(S, hits);
    expect(sp).toHaveLength(1);
    expect(sp[0]).toMatchObject({ from: 100, to: 175, cls: 2 });
    expect(sp[0].worst.slope).toBe(36);
  });
  it('trennt bei großer Lücke und lässt übersprungene Punkte aus', () => {
    const hits = S.map((_, i) => (i === 2 || i === 12 ? hit(1) : null));
    expect(runoutSpans(S, hits)).toHaveLength(2);
    expect(runoutSpans(S, hits, (i) => i === 12)).toHaveLength(1);
  });
});
