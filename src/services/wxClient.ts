// Time axis and overview frames of the DWD layers from the `wx` function (fast, cached); the DWD directly as fallback.
import { getJSON } from '../lib/net';
import { capsUrl, parseCaps, type WxCaps, type WxLayer } from './dwdmaps';

export const WX_API = `${import.meta.env.DEV ? 'https://firno-de.web.app' : ''}/api/wx`;

const capsCache = new Map<WxLayer, Promise<WxCaps>>();
const valid = (c: Partial<WxCaps> | null) => !!c && [c.ref, c.start, c.end, c.step].every((v) => typeof v === 'number' && Number.isFinite(v));

/** Time axis of a layer. Radar refreshes every 5 min (force). */
export function wxCaps(id: WxLayer, force = false): Promise<WxCaps> {
  const hit = capsCache.get(id);
  if (hit && !force) return hit;
  const p = (async () => {
    try {
      const c = await getJSON<WxCaps>(`${WX_API}?layer=${id}&caps`, { timeout: 5000, source: 'DWD-Karten' });
      if (valid(c)) return { ...c, fetched: Date.now() };
    } catch { /* ask the DWD itself */ }
    const res = await fetch(capsUrl(id));
    if (!res.ok) throw new Error(`DWD-Karten nicht erreichbar (HTTP ${res.status})`);
    return parseCaps(id, await res.text());
  })();
  capsCache.set(id, p);
  p.catch(() => capsCache.delete(id));
  return p;
}

/** Pre-rendered overview frame (see OVERVIEW in dwdmaps.ts). */
export const overviewUrl = (id: WxLayer, t: number, ref: number) => `${WX_API}?layer=${id}&t=${new Date(t).toISOString()}&ref=${new Date(ref).toISOString()}`;
