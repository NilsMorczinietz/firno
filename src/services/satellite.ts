// Recent satellite imagery via NASA GIBS (WMTS, free, open CORS, no key).
//  - "Detail": HLS (Harmonized Landsat Sentinel-2), 30 m, every 2–5 days depending on overpass, strips with gaps
//  - "Täglich": VIIRS NOAA-20 true colour, 375 m, full coverage (with clouds)

export type SatMode = 'hls' | 'viirs';

const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best';

interface ModeDef { layers: string[]; matrix: string; ext: 'png' | 'jpg'; maxzoom: number; probeZ: number; days: number; label: string; res: string }
export const SAT_MODES: Record<SatMode, ModeDef> = {
  hls: { layers: ['HLS_S30_Nadir_BRDF_Adjusted_Reflectance', 'HLS_L30_Nadir_BRDF_Adjusted_Reflectance'], matrix: 'GoogleMapsCompatible_Level12', ext: 'png', maxzoom: 12, probeZ: 9, days: 24, label: 'Detail', res: '30 m' },
  viirs: { layers: ['VIIRS_NOAA20_CorrectedReflectance_TrueColor'], matrix: 'GoogleMapsCompatible_Level9', ext: 'jpg', maxzoom: 9, probeZ: 7, days: 10, label: 'Täglich', res: '375 m' },
};

export function satTiles(mode: SatMode, date: string, i = 0): string {
  const m = SAT_MODES[mode];
  const layer = m.layers[i] ?? m.layers[0];
  return `${GIBS}/${layer}/default/${date}/${m.matrix}/{z}/{y}/{x}.${m.ext}`;
}

export interface SatDate { date: string; cover: number }

function tileOf(lat: number, lon: number, z: number) {
  const n = 2 ** z;
  const x = Math.floor(((lon + 180) / 360) * n);
  const s = Math.sin((lat * Math.PI) / 180);
  const y = Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n);
  return { x, y };
}

const cache = new Map<string, Promise<number>>();

/** Fraction (0–1) of the tile with image data – empty/black tiles = 0. */
function coverage(url: string, jpeg: boolean, low = false): Promise<number> {
  let p = cache.get(url);
  if (!p) {
    p = (async () => {
      const res = await fetch(url, { priority: low ? 'low' : 'auto' } as RequestInit);
      if (!res.ok) return 0;
      const blob = await res.blob();
      if (blob.size < 600) return 0; // GIBS returns an empty 334-byte PNG for days without an overpass
      const bmp = await createImageBitmap(blob);
      const c = new OffscreenCanvas(64, 64);
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(bmp, 0, 0, 64, 64);
      const d = ctx.getImageData(0, 0, 64, 64).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (jpeg ? d[i] + d[i + 1] + d[i + 2] > 24 : d[i + 3] > 0) n++;
      return n / (64 * 64);
    })().catch(() => 0);
    cache.set(url, p);
  }
  return p;
}

const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Available acquisition days at a location, newest first (only days with ≥ 5 % coverage). Probes the newest days
 *  first, a few at a time, and reports the first well-covered day through `onBest` right away, so the image can load
 *  while the older days are still checked for the date list. */
export async function satDates(mode: SatMode, lat: number, lon: number, onBest?: (list: SatDate[]) => void): Promise<SatDate[]> {
  const m = SAT_MODES[mode];
  const { x, y } = tileOf(lat, lon, m.probeZ);
  const now = Date.now();
  const days = Array.from({ length: m.days }, (_, i) => isoDay(now - i * 86400_000));
  const probe = async (date: string, low: boolean): Promise<SatDate> => {
    const covers = await Promise.all(m.layers.map((_, i) => coverage(satTiles(mode, date, i).replace('{z}', String(m.probeZ)).replace('{y}', String(y)).replace('{x}', String(x)), m.ext === 'jpg', low)));
    return { date, cover: Math.min(1, covers.reduce((a, b) => a + b, 0)) };
  };
  const out: SatDate[] = [];
  let told = false;
  for (let i = 0; i < days.length; i += 4) {
    // once the image is chosen, the rest only fills the date list: behind the image's own tiles
    out.push(...(await Promise.all(days.slice(i, i + 4).map((d) => probe(d, told)))));
    if (!told && onBest && out.some((d) => d.cover >= 0.6)) { told = true; onBest(out.filter((d) => d.cover >= 0.05)); }
  }
  return out.filter((d) => d.cover >= 0.05);
}

/** Best suggestion: newest day with ≥ 60 % coverage, otherwise the newest overall. */
export function bestDate(list: SatDate[]): string | null {
  return (list.find((d) => d.cover >= 0.6) ?? list[0])?.date ?? null;
}
