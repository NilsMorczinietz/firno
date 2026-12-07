import { describe, expect, it } from 'vitest';
import { computeRunout, ALPHA_LIKELY, ALPHA_MAX, type DemGrid } from './runout';

const tan = (d: number) => Math.tan((d * Math.PI) / 180);

/** Ostseitiger 35°-Hang (x < 60) über ebenem Talboden auf 1000 m, 10-m-Raster. */
function valley(W = 200, H = 60): DemGrid {
  const res = 10;
  const h = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) h[y * W + x] = x < 60 ? 1000 + (60 - x) * res * tan(35) : 1000;
  return { h, W, H, res };
}

describe('Auslaufbereiche (Pauschalgefälle)', () => {
  it('reicht vom Hang bis in den Talboden – mit 28° kürzer als mit 22°', () => {
    const g = valley();
    const r = computeRunout(g, (s) => (s >= 30 ? 2 : 0));
    const row = 30;
    const at = (x: number) => r.cls[row * g.W + x];
    // Hanghöhe ab der obersten Anrisszelle (x = 1) bis zum Talboden
    const drop = 59 * 10 * tan(35);
    const reachLikely = 10 + drop / tan(ALPHA_LIKELY); // m ab x = 1
    const reachMax = 10 + drop / tan(ALPHA_MAX);
    const xLikely = Math.floor(reachLikely / 10), xMax = Math.floor(reachMax / 10);
    expect(at(65)).toBe(2); // Talweg direkt unter dem Hang
    expect(at(xLikely - 2)).toBe(2);
    expect(at(xLikely + 2)).toBe(1); // nur große Lawinen
    expect(at(xMax - 2)).toBe(1);
    expect(at(xMax + 2)).toBe(0); // außer Reichweite
    expect(at(190)).toBe(0);
  });

  it('ohne kritischen Hang (z. B. Stufe 2) gibt es keinen Auslaufbereich', () => {
    const g = valley();
    const r = computeRunout(g, () => 0);
    expect(r.cls.some((v) => v > 0)).toBe(false);
  });

  it('Grenzbereich-Hänge ergeben nur Grenzbereich, keine Meiden-Zone', () => {
    const g = valley();
    const r = computeRunout(g, (s) => (s >= 30 ? 1 : 0));
    expect(r.cls[30 * g.W + 65]).toBe(1);
    expect(r.cls.some((v) => v === 2)).toBe(false);
  });

  it('hinter einem Rücken kommt die Lawine nicht an', () => {
    // Wie oben, aber zwischen x = 64 und 100 ein 28° steiler Rücken (selbst kein Anrissgebiet), Kamm bei x = 82
    const make = (hill: boolean) => {
      const g = valley();
      if (hill) for (let y = 0; y < g.H; y++) for (let x = 64; x <= 100; x++) g.h[y * g.W + x] = 1000 + (18 - Math.abs(x - 82)) * 10 * tan(28);
      return { g, r: computeRunout(g, (s) => (s >= 30 ? 2 : 0)) };
    };
    const open = make(false), ridge = make(true);
    expect(open.r.cls[30 * open.g.W + 98]).toBe(1); // ohne Rücken: große Lawinen kommen bis hier
    expect(ridge.r.cls[30 * ridge.g.W + 98]).toBe(0); // dahinter geschützt
    expect(ridge.r.cls[30 * ridge.g.W + 66]).toBe(2); // vor dem Rücken weiterhin gefährdet
  });

  it('ist schnell genug für ein Kartenfenster (800 × 800 Zellen)', () => {
    const W = 800, H = 800, res = 13;
    const h = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) h[y * W + x] = 1500 + 400 * Math.sin(x / 60) * Math.cos(y / 75) + 2 * (x % 7);
    const t0 = performance.now();
    computeRunout({ h, W, H, res }, (s) => (s >= 35 ? 2 : s >= 30 ? 1 : 0));
    expect(performance.now() - t0).toBeLessThan(4000);
  });
});
