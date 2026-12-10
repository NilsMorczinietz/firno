// Local treeline per avalanche warning region, for bulletins that give "treeline" instead of metres.
// Values come from scripts/build-treeline.mjs (forest share of the canopy height map per 50 m band on the elevation model):
// Bavarian Prealps ~1550–1800 m, Northern Limestone Alps ~1650–1850 m, inner Alps/Valais/Engadin ~2100–2300 m.

import TABLE from './treeline.json';

const T = TABLE as Record<string, number>;
/** Fallback per warning service (rough, only for region IDs missing from the table). */
const BY_PROVIDER: Record<string, number> = { 'DE-BY': 1650, 'AT-02': 1850, 'AT-03': 1500, 'AT-04': 1700, 'AT-05': 1850, 'AT-06': 1800, 'AT-07': 1900, 'AT-08': 1750, CH: 2000, 'IT-32-BZ': 2050 };

/** Treeline (m) for a region ID such as "DE-BY-42" or "CH-4231"; coarser IDs use the median of their sub-regions. */
export function treelineFor(regionId?: string, provider?: string): number {
  if (regionId) {
    for (let k = regionId; k.length > 2; k = k.slice(0, Math.max(0, k.lastIndexOf('-')))) {
      if (T[k]) return T[k];
      const sub = Object.keys(T).filter((x) => x.startsWith(k + '-')).map((x) => T[x]).sort((a, b) => a - b);
      if (sub.length) return sub[sub.length >> 1];
      if (k.lastIndexOf('-') < 0) break;
    }
  }
  return (provider && BY_PROVIDER[provider]) || 1900;
}
