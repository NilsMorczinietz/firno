// Steigungs-Farbverlauf für die Tour auf der Karte (MapLibre line-gradient) und die Legende.
import type { TrackPoint } from './geo';

/** Farbrampe über der Steigung (Betrag, 0.1 = 10 %): Türkis → Mint → Gold → Orange → Rot – angelehnt an den Marken-Verlauf. */
export const SLOPE_RAMP: [number, string][] = [
  [0, '#2a9d8f'],
  [0.08, '#57c08d'],
  [0.15, '#e3c25b'],
  [0.25, '#f19a4a'],
  [0.35, '#e0533d'],
  [0.5, '#a3122a'],
];

const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const toHex = (v: number[]) => '#' + v.map((x) => Math.round(x).toString(16).padStart(2, '0')).join('');

export function slopeColor(grade: number): string {
  const g = Math.abs(grade);
  if (g <= SLOPE_RAMP[0][0]) return SLOPE_RAMP[0][1];
  for (let i = 1; i < SLOPE_RAMP.length; i++) {
    const [g1, c1] = SLOPE_RAMP[i];
    if (g <= g1) {
      const [g0, c0] = SLOPE_RAMP[i - 1];
      const t = (g - g0) / (g1 - g0);
      const a = hex(c0), b = hex(c1);
      return toHex(a.map((x, k) => x + (b[k] - x) * t));
    }
  }
  return SLOPE_RAMP[SLOPE_RAMP.length - 1][1];
}

/** CSS-Verlauf für die Legende (0 … 40 % Steigung). */
export const SLOPE_CSS = `linear-gradient(90deg, ${SLOPE_RAMP.filter(([g]) => g <= 0.4).map(([g, c]) => `${c} ${Math.round((g / 0.4) * 100)}%`).join(', ')}, ${slopeColor(0.4)} 100%)`;

/**
 * Stützstellen [Anteil der Strecke 0…1, Steigung] – geglättet über ein Fenster von ±40…100 m,
 * damit GPS-Höhenrauschen nicht als Farbflackern erscheint. null, wenn keine Höhen vorliegen.
 */
export function slopeStops(pts: TrackPoint[], cum: number[], samples = 240): [number, number][] | null {
  const n = pts.length;
  const total = cum[n - 1] ?? 0;
  if (n < 2 || total <= 0) return null;
  // Höhen ohne Lücken (fehlende Werte vom Nachbarn übernehmen)
  const ele: number[] = new Array(n);
  let last: number | null = null;
  for (let i = 0; i < n; i++) { const e = pts[i].ele; if (e != null) last = e; ele[i] = last ?? NaN; }
  const first = ele.find((e) => !Number.isNaN(e));
  if (first == null) return null;
  for (let i = 0; i < n && Number.isNaN(ele[i]); i++) ele[i] = first;

  let j = 0;
  const eleAt = (d: number) => {
    d = Math.max(0, Math.min(total, d));
    while (j > 0 && cum[j] > d) j--;
    while (j < n - 2 && cum[j + 1] < d) j++;
    const span = cum[j + 1] - cum[j];
    const t = span > 0 ? (d - cum[j]) / span : 0;
    return ele[j] + (ele[j + 1] - ele[j]) * Math.max(0, Math.min(1, t));
  };
  const w = Math.max(40, Math.min(100, total / 150));
  const k = Math.max(2, Math.min(samples, n));
  const out: [number, number][] = [];
  for (let i = 0; i < k; i++) {
    const d = (total * i) / (k - 1);
    const a = Math.max(0, d - w), b = Math.min(total, d + w);
    out.push([i / (k - 1), b > a ? (eleAt(b) - eleAt(a)) / (b - a) : 0]);
  }
  return out;
}
