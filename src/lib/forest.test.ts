import { describe, it, expect } from 'vitest';
import { fillRings, forestMask, type LandcoverLayer } from './forest';

const count = (m: Uint8Array) => m.reduce((a, v) => a + v, 0);

describe('forest mask', () => {
  it('fills a square and leaves a hole (even-odd)', () => {
    const m = new Uint8Array(100);
    fillRings(m, 10, 10, [[[2, 2], [8, 2], [8, 8], [2, 8], [2, 2]], [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]]]);
    expect(count(m)).toBe(36 - 4);
    expect(m[3 * 10 + 3]).toBe(1);
    expect(m[5 * 10 + 5]).toBe(0); // hole (clearing)
    expect(m[0]).toBe(0);
  });

  it('clips polygons that leave the grid', () => {
    const m = new Uint8Array(16);
    fillRings(m, 4, 4, [[[-5, -5], [9, -5], [9, 9], [-5, 9]]]);
    expect(count(m)).toBe(16);
  });

  it('maps vector tile coordinates and uses a quarter of a coarser tile', () => {
    // wood covering the left half of the vector tile (extent 4096), plus a non-wood polygon everywhere
    const layer: LandcoverLayer = {
      length: 2, extent: 4096,
      feature: (i) => i === 0
        ? { type: 3, properties: { class: 'wood' }, loadGeometry: () => [[{ x: 0, y: 0 }, { x: 2048, y: 0 }, { x: 2048, y: 4096 }, { x: 0, y: 4096 }, { x: 0, y: 0 }]] }
        : { type: 3, properties: { class: 'grass' }, loadGeometry: () => [[{ x: 0, y: 0 }, { x: 4096, y: 0 }, { x: 4096, y: 4096 }, { x: 0, y: 4096 }, { x: 0, y: 0 }]] },
    };
    const same = forestMask(layer, 8, 14, 100, 200, 14, 100, 200);
    expect(count(same)).toBe(32);
    expect(same[0]).toBe(1);
    expect(same[7]).toBe(0);
    // raster z15: the left child tile lies entirely in wood, the right one not at all
    expect(count(forestMask(layer, 8, 15, 200, 400, 14, 100, 200))).toBe(64);
    expect(count(forestMask(layer, 8, 15, 201, 400, 14, 100, 200))).toBe(0);
    expect(count(forestMask(undefined, 8, 14, 0, 0, 14, 0, 0))).toBe(0);
  });
});
