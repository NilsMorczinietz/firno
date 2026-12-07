import { describe, expect, it } from 'vitest';
import { encodeTrack, decodeTrack } from './codec';
import { parseGpx, toGpx, GpxError, safeFileName } from './gpx';
import { analyze, dinSeconds, binOf, ascentDescent, detectPauses } from './analysis';
import { fitModel, predict, timeAtDistance, type ModelTrack } from './model';
import { haversine, toUTM, pointInGeometry, simplify } from './geo';
import type { TrackPoint } from './geo';

/** Synthetischer Track: geradeaus nach Norden, Steigung grade, Geschwindigkeit nach DIN × factor. */
function synth(opts: { km: number; grade: number; factor: number; pauseMin?: number; start?: number }): TrackPoint[] {
  const pts: TrackPoint[] = [];
  const step = 10; // m
  const mPerDegLat = 111195;
  let t = opts.start ?? Date.UTC(2026, 0, 10, 8, 0, 0);
  let ele = 900;
  const n = Math.round((opts.km * 1000) / step);
  for (let i = 0; i <= n; i++) {
    pts.push({ lat: 47.4 + (i * step) / mPerDegLat, lon: 10.3, ele, t });
    if (opts.pauseMin && i === Math.round(n / 2)) {
      for (let k = 1; k <= opts.pauseMin * 6; k++) { t += 10_000; pts.push({ lat: 47.4 + (i * step) / mPerDegLat, lon: 10.3, ele, t }); }
    }
    const dz = step * opts.grade;
    t += dinSeconds(step, Math.max(0, dz), Math.max(0, -dz)) * opts.factor * 1000;
    ele += dz;
  }
  return pts;
}

describe('codec', () => {
  it('kodiert und dekodiert verlustarm', () => {
    const pts = synth({ km: 2, grade: 0.1, factor: 1 });
    const back = decodeTrack(encodeTrack(pts));
    expect(back.length).toBe(pts.length);
    expect(Math.abs(back[50].lat - pts[50].lat)).toBeLessThan(1e-5);
    expect(Math.abs(back[50].ele! - pts[50].ele!)).toBeLessThan(0.06);
    expect(Math.abs(back[50].t! - pts[50].t!)).toBeLessThanOrEqual(1000);
  });
  it('funktioniert ohne Zeit und Höhe', () => {
    const pts = [{ lat: 47.1, lon: 10.1, ele: null, t: null }, { lat: 47.2, lon: 10.2, ele: null, t: null }];
    const back = decodeTrack(encodeTrack(pts));
    expect(back[1]).toEqual({ lat: 47.2, lon: 10.2, ele: null, t: null });
  });
});

describe('gpx', () => {
  it('liest Track mit Zeit und schreibt ihn wieder', () => {
    const pts = synth({ km: 1, grade: 0.05, factor: 1 });
    const xml = toGpx('Test & Tour', pts, [{ lat: 47.4, lon: 10.3, name: 'Hütte' }]);
    const g = parseGpx(xml);
    expect(g.name).toBe('Test & Tour');
    expect(g.isRoute).toBe(false);
    expect(g.points.length).toBe(pts.length);
    expect(g.waypoints[0].name).toBe('Hütte');
  });
  it('erkennt Routen ohne Zeit', () => {
    const xml = `<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><rte><name>Plan</name><rtept lat="47.4" lon="10.3"><ele>900</ele></rtept><rtept lat="47.41" lon="10.31"><ele>950</ele></rtept></rte></gpx>`;
    const g = parseGpx(xml);
    expect(g.isRoute).toBe(true);
    expect(g.name).toBe('Plan');
  });
  it('meldet kaputte Dateien verständlich', () => {
    expect(() => parseGpx('<html></html>')).toThrow(GpxError);
    expect(() => parseGpx('kein xml <<')).toThrow(GpxError);
  });
  it('erzeugt sichere Dateinamen', () => {
    expect(safeFileName('Grünten über Süd/West')).toBe('Gruenten_ueber_Sued_West');
  });
});

describe('analysis', () => {
  it('DIN-Formel stimmt', () => {
    expect(dinSeconds(4000, 0, 0)).toBeCloseTo(3600);
    expect(dinSeconds(4000, 300, 0)).toBeCloseTo(5400); // max(1,1)+1/2
    expect(dinSeconds(0, 600, 0)).toBeCloseTo(7200);
  });
  it('ordnet Steigungen Klassen zu', () => {
    expect(binOf(0)).toBe(3);
    expect(binOf(0.3)).toBe(6);
    expect(binOf(-0.3)).toBe(0);
  });
  it('Hysterese filtert Rauschen', () => {
    const noisy = Array.from({ length: 200 }, (_, i) => 1000 + (i % 2 ? 1 : -1));
    expect(ascentDescent(noisy).up).toBe(0);
  });
  it('erkennt Pausen und Bewegungszeit', () => {
    const pts = synth({ km: 4, grade: 0, factor: 1, pauseMin: 15 });
    const a = analyze(pts);
    expect(a.stats.pauseTime! / 60).toBeGreaterThan(13);
    expect(a.stats.pauseTime! / 60).toBeLessThan(18);
    expect(a.stats.movingTime! / 3600).toBeCloseTo(1, 1);
    expect(a.stats.distance).toBeGreaterThan(3990);
  });
  it('langsames Spuren ist keine Pause', () => {
    const pts = synth({ km: 1, grade: 0.35, factor: 2.2 });
    const p = detectPauses(pts);
    expect(p.reduce((s, x) => s + x, 0)).toBe(0);
  });
  it('Höhenmeter plausibel', () => {
    const a = analyze(synth({ km: 3, grade: 0.2, factor: 1 }));
    expect(a.stats.ascent).toBeGreaterThan(560);
    expect(a.stats.ascent).toBeLessThan(620);
  });
});

describe('model', () => {
  const mk = (id: string, km: number, grade: number, factor: number, condition: ModelTrack['condition'] = 'schneefrei'): ModelTrack => {
    const a = analyze(synth({ km, grade, factor, pauseMin: 10 }));
    return { id, condition, activity: 'wandern', bins: a.bins, movingTime: a.stats.movingTime, pauseTime: a.stats.pauseTime };
  };
  it('ohne Daten = DIN', () => {
    const m = fitModel([]);
    const route = analyze(synth({ km: 4, grade: 0, factor: 1 }));
    const p = predict(m, route.segments, 'schneefrei');
    expect(p.moving / 3600).toBeCloseTo(1, 1);
  });
  it('lernt schnelleren Geher', () => {
    const tracks = [mk('a', 6, 0.15, 0.8), mk('b', 5, -0.15, 0.8), mk('c', 8, 0.0, 0.8), mk('d', 6, 0.15, 0.8), mk('e', 4, 0.08, 0.8)];
    const m = fitModel(tracks);
    const route = analyze(synth({ km: 5, grade: 0.15, factor: 1 }));
    const p = predict(m, route.segments, 'schneefrei');
    const din = route.segments.reduce((s, x) => s + x.din, 0);
    expect(p.moving / din).toBeGreaterThan(0.76);
    expect(p.moving / din).toBeLessThan(0.9);
    expect(m.sigmaFromData).toBe(true);
    expect(p.low).toBeLessThan(p.total);
    expect(p.high).toBeGreaterThan(p.total);
  });
  it('lernt Winter-Zuschlag', () => {
    const tracks = [mk('a', 6, 0.15, 1), mk('b', 6, 0.15, 1), mk('c', 6, 0.15, 1), mk('w1', 6, 0.15, 1.5, 'tiefschnee'), mk('w2', 6, 0.15, 1.5, 'tiefschnee'), mk('w3', 6, 0.15, 1.5, 'tiefschnee')];
    const m = fitModel(tracks);
    expect(m.condFactor.tiefschnee / m.condFactor.schneefrei).toBeGreaterThan(1.35);
  });
  it('Zeit an Distanz monoton', () => {
    const m = fitModel([]);
    const route = analyze(synth({ km: 4, grade: 0.1, factor: 1 }));
    const p = predict(m, route.segments, 'winterweg');
    expect(timeAtDistance(p, 2000)).toBeLessThan(timeAtDistance(p, 3000));
    expect(timeAtDistance(p, 1e9)).toBeCloseTo(p.total, 0);
  });
});

describe('geo', () => {
  it('haversine', () => { expect(haversine({ lat: 47, lon: 10 }, { lat: 48, lon: 10 })).toBeCloseTo(111195, -2); });
  it('UTM Oberstdorf', () => { expect(toUTM(47.4097, 10.2792)).toMatch(/^32T 5965\d\d 5251\d{3}$/); });
  it('Punkt in Polygon', () => {
    const g: GeoJSON.Polygon = { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] };
    expect(pointInGeometry(5, 5, g)).toBe(true);
    expect(pointInGeometry(15, 5, g)).toBe(false);
  });
  it('vereinfacht gerade Linien', () => {
    const pts = Array.from({ length: 100 }, (_, i) => ({ lat: 47 + i * 1e-4, lon: 10 }));
    expect(simplify(pts, 1).length).toBe(2);
  });
});
