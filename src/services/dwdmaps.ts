// DWD-GeoServer (WMS, CORS offen, frei): Niederschlagsradar mit 2-h-Vorhersage und
// ICON-EU-Neuschneeprognose (fester Niederschlag, Summe ab Modelllauf).

const WMS = 'https://maps.dwd.de/geoserver/dwd';

export type WxLayer = 'radar' | 'snowFc';

interface Def { layer: string; before: number; stepMin: number; label: string }
export const WX: Record<WxLayer, Def> = {
  // Radar: Analyse bis zur Referenzzeit, danach Nowcast (+2 h); 2 h Rückblick
  radar: { layer: 'Niederschlagsradar', before: 120, stepMin: 5, label: 'Niederschlagsradar' },
  // ICON-EU: stündlich bis +120 h, Summe ab Referenzzeit (Modelllauf)
  snowFc: { layer: 'Icon-eu_reg00625_fd_sl_TOTSNOW', before: 0, stepMin: 180, label: 'Neuschnee-Vorhersage' },
};

/** Farbstufen (aus den DWD-Legenden) für eine kompakte Legende. */
export const WX_LEGEND: Record<WxLayer, { unit: string; stops: [string, string][] }> = {
  radar: { unit: 'mm/h', stops: [['#33ffff', '0,1'], ['#019934', '0,5'], ['#99cc01', '2'], ['#ffff01', '3'], ['#ff8901', '10'], ['#fe0000', '30'], ['#cc0098', '75'], ['#0000fe', '150']] },
  snowFc: { unit: 'mm ≈ cm Neuschnee', stops: [['#c0c0c0', '0,1'], ['#fefe5b', '5'], ['#a0d625', '15'], ['#36c969', '20'], ['#00a6dd', '30'], ['#0000fe', '40'], ['#9730c2', '60'], ['#fe0000', '100']] },
};

export interface WxCaps { ref: number; start: number; end: number; step: number; fetched: number }

const capsCache = new Map<WxLayer, Promise<WxCaps>>();

/** Zeitachse aus den (kleinen) Capabilities der einzelnen Ebene. Radar alle 5 min neu. */
export function wxCaps(id: WxLayer, force = false): Promise<WxCaps> {
  const hit = capsCache.get(id);
  if (hit && !force) return hit;
  const p = (async () => {
    const res = await fetch(`${WMS}/${WX[id].layer}/ows?service=WMS&version=1.3.0&request=GetCapabilities`);
    if (!res.ok) throw new Error(`DWD-Karten nicht erreichbar (HTTP ${res.status})`);
    const xml = await res.text();
    const ext = /<Dimension name="time"[^>]*>([^<]+)<\/Dimension>/.exec(xml)?.[1] ?? '';
    const refDef = /<Dimension name="REFERENCE_TIME" default="([^"]+)"/.exec(xml)?.[1];
    const [a, b] = ext.split('/');
    const end = Date.parse(b);
    const ref = refDef ? Date.parse(refDef) : end;
    if (!Number.isFinite(end)) throw new Error('DWD-Zeitachse unbekannt');
    const step = WX[id].stepMin * 60_000;
    const start = id === 'radar' ? ref - WX.radar.before * 60_000 : ref + step;
    return { ref, start: Math.max(start, Date.parse(a) || start), end: id === 'snowFc' ? Math.min(end, ref + 120 * 3600_000) : end, step, fetched: Date.now() };
  })();
  capsCache.set(id, p);
  p.catch(() => capsCache.delete(id));
  return p;
}

/** GetMap-URL für einen Ausschnitt in Web-Mercator (EPSG:3857). */
export function wxImageUrl(id: WxLayer, bbox: [number, number, number, number], w: number, h: number, time: number, ref?: number): string {
  const q = new URLSearchParams({
    service: 'WMS', version: '1.1.1', request: 'GetMap', layers: WX[id].layer, styles: '', format: 'image/png', transparent: 'true',
    srs: 'EPSG:3857', bbox: bbox.map((v) => Math.round(v)).join(','), width: String(Math.round(w)), height: String(Math.round(h)),
    time: new Date(time).toISOString(),
  });
  if (ref != null && id === 'snowFc') q.set('dim_reference_time', new Date(ref).toISOString());
  return `${WMS}/wms?${q}`;
}

/** Standardzeit: Radar = letzte Analyse, Neuschnee = Summe der nächsten ~3 Tage. */
export function defaultTime(id: WxLayer, c: WxCaps): number {
  if (id === 'radar') return c.ref;
  const target = Date.now() + 72 * 3600_000;
  const t = c.ref + Math.round((target - c.ref) / c.step) * c.step;
  return Math.max(c.start, Math.min(c.end, t));
}
