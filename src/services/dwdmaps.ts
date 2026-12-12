// DWD GeoServer (WMS, open CORS, free): precipitation radar with 2 h forecast and
// ICON-EU new-snow forecast (solid precipitation, accumulated since model run).
//
// The GeoServer takes 1–4 s per image (and sometimes hangs), so the `wx` Cloud Function (functions/src/wx.ts, same
// code via functions/scripts/prepare.mjs) keeps the time axis and large overview frames of the Alps (OVERVIEW) in memory
// and the CDN. The app shows those at once and loads the sharp image of the viewport from the DWD only when zoomed in.
// No imports: this file is copied into the functions build.

const WMS = 'https://maps.dwd.de/geoserver/dwd';

export type WxLayer = 'radar' | 'snowFc';

interface Def { layer: string; before: number; stepMin: number; label: string }
export const WX: Record<WxLayer, Def> = {
  // Radar: analysis up to the reference time, then nowcast (+2 h); 2 h look-back
  radar: { layer: 'Niederschlagsradar', before: 120, stepMin: 5, label: 'Niederschlagsradar' },
  // ICON-EU: hourly up to +120 h, accumulated since reference time (model run)
  snowFc: { layer: 'Icon-eu_reg00625_fd_sl_TOTSNOW', before: 0, stepMin: 180, label: 'Neuschnee-Vorhersage' },
};

/** Colour steps (from the DWD legends) for a compact legend. */
export const WX_LEGEND: Record<WxLayer, { unit: string; stops: [string, string][] }> = {
  radar: { unit: 'mm/h', stops: [['#33ffff', '0,1'], ['#019934', '0,5'], ['#99cc01', '2'], ['#ffff01', '3'], ['#ff8901', '10'], ['#fe0000', '30'], ['#cc0098', '75'], ['#0000fe', '150']] },
  snowFc: { unit: 'mm ≈ cm Neuschnee', stops: [['#c0c0c0', '0,1'], ['#fefe5b', '5'], ['#a0d625', '15'], ['#36c969', '20'], ['#00a6dd', '30'], ['#0000fe', '40'], ['#9730c2', '60'], ['#fe0000', '100']] },
};

export interface WxCaps { ref: number; start: number; end: number; step: number; fetched: number }

export const capsUrl = (id: WxLayer) => `${WMS}/${WX[id].layer}/ows?service=WMS&version=1.3.0&request=GetCapabilities`;

/** Time axis from the (small) capabilities of a layer. */
export function parseCaps(id: WxLayer, xml: string, now = Date.now()): WxCaps {
  const ext = /<Dimension name="time"[^>]*>([^<]+)<\/Dimension>/.exec(xml)?.[1] ?? '';
  const refDef = /<Dimension name="REFERENCE_TIME" default="([^"]+)"/.exec(xml)?.[1];
  const [a, b] = ext.split('/');
  const end = Date.parse(b);
  const ref = refDef ? Date.parse(refDef) : end;
  if (!Number.isFinite(end) || !Number.isFinite(ref)) throw new Error('DWD-Zeitachse unbekannt');
  const step = WX[id].stepMin * 60_000;
  const start = id === 'radar' ? ref - WX.radar.before * 60_000 : ref + step;
  return { ref, start: Math.max(start, Date.parse(a) || start), end: id === 'snowFc' ? Math.min(end, ref + 120 * 3600_000) : end, step, fetched: now };
}

/** Is `t` a frame of this time axis? (guards the function against arbitrary requests) */
export const isFrame = (c: WxCaps, t: number) => t >= c.start && t <= c.end && (t - c.ref) % c.step === 0;

// ---------- Overview frames (pre-rendered by the function) ----------
const merc = (lon: number, lat: number): [number, number] => [(lon * Math.PI * 6378137) / 180, 6378137 * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))];
/** Fixed extent: the Alps from the Rhône to Vienna, Bavaria to the Po. */
export const OVERVIEW = { w: 5, s: 45, e: 17.5, n: 49 };
const [ox0, oy0] = merc(OVERVIEW.w, OVERVIEW.s), [ox1, oy1] = merc(OVERVIEW.e, OVERVIEW.n);
export const OVERVIEW_M: [number, number, number, number] = [ox0, oy0, ox1, oy1];
/** Width in px: ≈ 340 m per pixel for the smooth 7 km snow model, ≈ 680 m for the 1 km radar. */
export const OVERVIEW_W: Record<WxLayer, number> = { radar: 2048, snowFc: 4096 };
export const overviewH = (id: WxLayer) => Math.round((OVERVIEW_W[id] * (oy1 - oy0)) / (ox1 - ox0));
/** Map zoom from which the overview gets coarser than the screen: the sharp viewport image is loaded on top. */
export const SHARP_FROM: Record<WxLayer, number> = { radar: 8.5, snowFc: 9.5 };

/** GetMap URL for an extent in Web Mercator (EPSG:3857). */
export function wxImageUrl(id: WxLayer, bbox: [number, number, number, number], w: number, h: number, time: number, ref?: number): string {
  const q = new URLSearchParams({
    service: 'WMS', version: '1.1.1', request: 'GetMap', layers: WX[id].layer, styles: '', format: 'image/png', transparent: 'true',
    srs: 'EPSG:3857', bbox: bbox.map((v) => Math.round(v)).join(','), width: String(Math.round(w)), height: String(Math.round(h)),
    time: new Date(time).toISOString(),
  });
  if (ref != null && id === 'snowFc') q.set('dim_reference_time', new Date(ref).toISOString());
  return `${WMS}/wms?${q}`;
}

/** Default time: radar = latest analysis, new snow = total over the next ~3 days. */
export function defaultTime(id: WxLayer, c: WxCaps): number {
  if (id === 'radar') return c.ref;
  const target = Date.now() + 72 * 3600_000;
  const t = c.ref + Math.round((target - c.ref) / c.step) * c.step;
  return Math.max(c.start, Math.min(c.end, t));
}
