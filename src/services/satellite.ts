// Aktuelle Satellitenbilder über NASA GIBS (WMTS, frei, CORS offen, ohne Schlüssel).
//  - Detail: HLS (Harmonized Landsat Sentinel-2), 30 m, je nach Überflug alle 2–5 Tage, Streifen mit Lücken
//  - Täglich: VIIRS NOAA-20 Echtfarben, 375 m, flächendeckend (mit Wolken)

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

/** Anteil (0–1) der Kachel mit Bilddaten – leere/schwarze Kacheln = 0. */
function coverage(url: string, jpeg: boolean): Promise<number> {
  let p = cache.get(url);
  if (!p) {
    p = (async () => {
      const res = await fetch(url);
      if (!res.ok) return 0;
      const blob = await res.blob();
      if (blob.size < 600) return 0; // GIBS liefert für Tage ohne Überflug eine leere 334-Byte-PNG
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

/** Verfügbare Aufnahmetage an einem Ort, neueste zuerst (nur Tage mit ≥ 5 % Abdeckung). */
export async function satDates(mode: SatMode, lat: number, lon: number): Promise<SatDate[]> {
  const m = SAT_MODES[mode];
  const { x, y } = tileOf(lat, lon, m.probeZ);
  const now = Date.now();
  const days = Array.from({ length: m.days }, (_, i) => isoDay(now - i * 86400_000));
  const out = await Promise.all(days.map(async (date) => {
    const covers = await Promise.all(m.layers.map((_, i) => coverage(satTiles(mode, date, i).replace('{z}', String(m.probeZ)).replace('{y}', String(y)).replace('{x}', String(x)), m.ext === 'jpg')));
    return { date, cover: Math.min(1, covers.reduce((a, b) => a + b, 0)) };
  }));
  return out.filter((d) => d.cover >= 0.05);
}

/** Bester Vorschlag: neuester Tag mit ≥ 60 % Abdeckung, sonst der neueste überhaupt. */
export function bestDate(list: SatDate[]): string | null {
  return (list.find((d) => d.cover >= 0.6) ?? list[0])?.date ?? null;
}
