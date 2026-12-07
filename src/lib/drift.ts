// Wind-drifted snow estimate from the last 72 model hours: how much new snow fell, how strong the wind blew and
// from where. Snow is eroded on windward slopes and deposited on lee slopes, behind ridges and in gullies.
// Rule of thumb from avalanche training: loose snow starts drifting at ~20–25 km/h, transport is most effective
// at 30–60 km/h. Model wind at 10 m tends to underestimate ridge winds, so the thresholds are on the low side.

import { ASPECTS, aspectIndex } from './risk';

export interface PastHour { snow: number; wind: number; gust: number; dir: number | null; temp: number; precip: number }

export interface DriftReview {
  /** New snow in the period (cm) */
  snow: number;
  maxWind: number;
  maxGust: number;
  /** Mean direction the transporting wind came from (degrees), null without relevant wind */
  windFrom: number | null;
  /** Hours with wind ≥ DRIFT_WIND */
  driftHours: number;
  /** 0 = unlikely, 1 = possible, 2 = likely */
  level: 0 | 1 | 2;
  /** Lee aspects as EAWS codes (N, NE, …): the aspect facing away from the wind and its two neighbours */
  lee: string[];
  /** Hours with rain (precipitation above freezing) */
  rainHours: number;
}

export const DRIFT_WIND = 25;
const STRONG_WIND = 40;

/** `snowDepth` in metres (model), used to judge whether there is snow that strong wind can move without new snow. */
export function driftReview(hours: PastHour[], snowDepth: number | null): DriftReview {
  let snow = 0, maxWind = 0, maxGust = 0, driftHours = 0, strongHours = 0, rainHours = 0, sx = 0, sy = 0;
  for (const h of hours) {
    snow += h.snow;
    maxWind = Math.max(maxWind, h.wind);
    maxGust = Math.max(maxGust, h.gust);
    if (h.precip >= 0.3 && h.snow < 0.1 && h.temp > 1) rainHours++;
    if (h.wind >= DRIFT_WIND) {
      driftHours++;
      if (h.wind >= STRONG_WIND) strongHours++;
      if (h.dir != null) {
        // weight by speed: stronger wind moves more snow
        const r = (h.dir * Math.PI) / 180;
        sx += Math.sin(r) * h.wind; sy += Math.cos(r) * h.wind;
      }
    }
  }
  const windFrom = sx || sy ? ((Math.atan2(sx, sy) * 180) / Math.PI + 360) % 360 : null;
  let level: 0 | 1 | 2 = 0;
  if (snow >= 5 && driftHours >= 3) level = 2;
  else if (snow >= 2 && driftHours >= 2) level = 1;
  // Older loose snow can be moved by strong wind even without fresh snow
  else if ((snowDepth ?? 0) >= 0.2 && strongHours >= 3) level = 1;
  if (windFrom == null) level = 0;
  const lee = windFrom == null || level === 0 ? [] : [-1, 0, 1].map((k) => ASPECTS[(aspectIndex(windFrom + 180) + k + 8) % 8]);
  return { snow, maxWind, maxGust, windFrom, driftHours, level, lee, rainHours };
}
