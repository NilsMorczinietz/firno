// Outlook for tour days beyond the forecast, from past winters: typical avalanche danger level and snow depth.
import type { DangerClimate } from '../services/avalanche';
import type { WeatherClimate } from '../services/weather';

export interface DangerOutlook { typical: number; alt: { level: number; word: string } | null }
/** Typical danger level (median of the archived reports) and the next most frequent level, in words. */
export function dangerOutlook(c: DangerClimate): DangerOutlook {
  const n = c.counts.reduce((x, y) => x + y, 0) || 1;
  let acc = 0, typical = 1;
  for (let l = 1; l < c.counts.length; l++) { acc += c.counts[l] ?? 0; if (acc >= n / 2) { typical = l; break; } }
  let alt: DangerOutlook['alt'] = null, best = 0;
  for (let l = 1; l < c.counts.length; l++) {
    const share = (c.counts[l] ?? 0) / n;
    if (l === typical || share < 0.1 || share <= best) continue;
    best = share;
    alt = { level: l, word: share >= 0.35 ? 'oft' : share >= 0.2 ? 'an etwa jedem vierten Tag' : 'manchmal' };
  }
  return { typical, alt };
}

export interface SnowOutlook { med: number; lo: number; hi: number; years: string }
/** Snow depth on the calendar day in past years (cm): median and range. */
export function snowOutlook(w: WeatherClimate): SnowOutlook | null {
  const v = w.snow.map((x, k) => (x == null ? null : { cm: Math.round(x * 100), yr: w.years[k] })).filter((x): x is { cm: number; yr: number } => !!x);
  if (!v.length) return null;
  const s = v.map((x) => x.cm).sort((x, y) => x - y);
  const med = s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2);
  const yrs = v.map((x) => x.yr);
  const r10 = (x: number) => (x < 20 ? x : Math.round(x / 10) * 10);
  return { med: r10(med), lo: r10(s[0]), hi: r10(s[s.length - 1]), years: yrs.length === 1 ? `${yrs[0]}` : `${Math.min(...yrs)}–${Math.max(...yrs)}` };
}

