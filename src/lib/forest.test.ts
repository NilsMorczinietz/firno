import { describe, it, expect } from 'vitest';
import { fillRings, forestMask, decodeCover, cutCover, groundAt, COVER_PALETTE, COVER_OPEN, COVER_LOW, COVER_SPARSE, COVER_DENSE, type LandcoverLayer } from './forest';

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

describe('canopy cover classes', () => {
  it('decodes the palette written by build-forest.mjs', () => {
    const rgba = new Uint8Array(COVER_PALETTE.flat());
    expect([...decodeCover(rgba)]).toEqual([COVER_OPEN, COVER_LOW, COVER_SPARSE, COVER_DENSE]);
  });
  it('cuts and enlarges with nearest neighbour', () => {
    const S = 4, src = new Uint8Array([0, 1, 2, 3, 3, 3, 3, 3, 0, 0, 0, 0, 1, 1, 1, 1]);
    expect([...cutCover(src, S, 2, 0, 2, 4)]).toEqual([2, 2, 3, 3, 2, 2, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3]);
    expect([...cutCover(src, S, 0, 0, 4, 4)]).toEqual([...src]);
  });
  it('shrinks conservatively: dense only if three quarters are dense', () => {
    const S = 4;
    const threeDense = new Uint8Array([3, 3, 0, 3, 3, 0, 3, 3, 0, 0, 0, 0, 2, 2, 1, 1]);
    // blocks: [3,3,3,0]→3 · [0,3,3,3]→3 · [0,0,2,2]→0 · [0,0,1,1]→0
    expect([...cutCover(threeDense, S, 0, 0, 4, 2)]).toEqual([3, 3, 0, 0]);
    const half = new Uint8Array([3, 0, 3, 3, 0, 3, 3, 3, 2, 2, 2, 3, 2, 2, 3, 3]);
    // [3,0,0,3]→0 · [3,3,3,3]→3 · [2,2,2,2]→2 · [2,3,3,3]→3
    expect([...cutCover(half, S, 0, 0, 4, 2)]).toEqual([0, 3, 2, 3]);
  });
});

describe('surface from landcover', () => {
  const sq = (x0: number, y0: number, x1: number, y1: number) => [[{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }, { x: x0, y: y0 }]];
  const layer = (fs: { cls: string; sub: string; rings: { x: number; y: number }[][] }[]): LandcoverLayer => ({
    length: fs.length, extent: 4096,
    feature: (i) => ({ type: 3, properties: { class: fs[i].cls, subclass: fs[i].sub }, loadGeometry: () => fs[i].rings }),
  });
  it('finds the mapped surface and prefers the more specific one on overlaps', () => {
    const l = layer([
      { cls: 'grass', sub: 'meadow', rings: sq(0, 0, 4096, 4096) },
      { cls: 'rock', sub: 'scree', rings: sq(0, 0, 1024, 1024) },
      { cls: 'grass', sub: 'park', rings: sq(2048, 2048, 4096, 4096) },
    ]);
    expect(groundAt(l, 0.1, 0.1)).toBe('scree');
    expect(groundAt(l, 0.5, 0.1)).toBe('meadow');
    expect(groundAt(l, 0.9, 0.9)).toBe('meadow'); // park is not a mountain surface
  });
  it('respects holes and returns null outside', () => {
    const ring = [...sq(0, 0, 2048, 2048), ...sq(512, 512, 1536, 1536)];
    const l = layer([{ cls: 'ice', sub: 'glacier', rings: ring }]);
    expect(groundAt(l, 0.05, 0.05)).toBe('glacier');
    expect(groundAt(l, 0.25, 0.25)).toBeNull(); // in the hole (nunatak)
    expect(groundAt(l, 0.8, 0.8)).toBeNull();
    expect(groundAt(undefined, 0.5, 0.5)).toBeNull();
  });
});
