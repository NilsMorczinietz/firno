// Forest mask on a raster grid from OpenStreetMap landcover (class "wood" in the OpenMapTiles vector tiles of
// OpenFreeMap: landuse=forest and natural=wood). Used by the avalanche check:
//  - In dense forest, slab avalanches rarely release (trees anchor the snowpack and break up the slab), so a slope
//    that is too steep by the reduction method is shown paler and the route check reports it separately.
//  - Release areas in forest only count as possible sources of large avalanches (runout "Grenzbereich"), as in
//    AutoATES / Flow-Py, where forest removes or weakens potential release areas.
// OpenStreetMap does not tell dense from open forest, clearings and glades are often not mapped and larch forest is
// bare in winter – so forest never makes a slope "unkritisch", it only lowers "meiden" to a paler warning.

/** Even-odd scanline fill of one (multi)polygon given as rings in pixel coordinates; sets covered pixel centres to 1. */
export function fillRings(mask: Uint8Array, W: number, H: number, rings: [number, number][][]): void {
  let y0 = Infinity, y1 = -Infinity;
  for (const r of rings) for (const p of r) { if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
  const rStart = Math.max(0, Math.floor(y0)), rEnd = Math.min(H - 1, Math.ceil(y1));
  const xs: number[] = [];
  for (let row = rStart; row <= rEnd; row++) {
    const yc = row + 0.5;
    xs.length = 0;
    for (const r of rings) {
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const [xa, ya] = r[j], [xb, yb] = r[i];
        if ((ya <= yc && yb > yc) || (yb <= yc && ya > yc)) xs.push(xa + ((yc - ya) * (xb - xa)) / (yb - ya));
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil(xs[k] - 0.5)), to = Math.min(W - 1, Math.floor(xs[k + 1] - 0.5));
      for (let x = from; x <= to; x++) mask[row * W + x] = 1;
    }
  }
}

/** The part of a vector tile layer that is needed here (structurally compatible with @mapbox/vector-tile). */
export interface LandcoverLayer {
  length: number;
  extent: number;
  feature(i: number): { type: number; properties: Record<string, unknown>; loadGeometry(): { x: number; y: number }[][] };
}

/** Forest mask (size × size) for the raster tile z/x/y from the landcover layer of the vector tile zv/vx/vy (zv ≤ z;
 *  deeper raster zooms use a section of the coarser vector tile). */
export function forestMask(layer: LandcoverLayer | undefined, size: number, z: number, x: number, y: number, zv: number, vx: number, vy: number): Uint8Array {
  const mask = new Uint8Array(size * size);
  if (!layer) return mask;
  const k = 2 ** (z - zv), offX = x - vx * k, offY = y - vy * k, ext = layer.extent || 4096;
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    if (f.type !== 3 || f.properties.class !== 'wood') continue;
    const rings = f.loadGeometry().map((r) => r.map((p) => [((p.x / ext) * k - offX) * size, ((p.y / ext) * k - offY) * size] as [number, number]));
    fillRings(mask, size, size, rings);
  }
  return mask;
}
