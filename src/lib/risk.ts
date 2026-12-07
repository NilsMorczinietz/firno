// „Lawinen-Check“: Grenzhangneigung nach der Elementaren Reduktionsmethode (W. Munter),
// verschärft um eine Stufe in den Expositionen/Höhenlagen, die der Lawinenbericht als
// Kernzone der Lawinenprobleme nennt. Reine Funktionen – laufen im Worker und im UI.

import type { RegionBulletin } from '../services/avalanche';

export const ASPECTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
export const ASPECT_DE: Record<string, string> = { N: 'N', NE: 'NO', E: 'O', SE: 'SO', S: 'S', SW: 'SW', W: 'W', NW: 'NW' };

/** Steilster zulässiger Hangbereich je Gefahrenstufe (Grad). Stufe 1: keine generelle Grenze. */
export const LIMIT = [90, 90, 40, 35, 30, 25];

/** Lawinenprobleme, deren Kernzone die Grenze verschärft (Gleitschnee/Wechten hängen kaum an der Hangneigung). */
const CORE_PROBLEMS = new Set(['new_snow', 'wind_slab', 'persistent_weak_layers', 'wet_snow']);

export interface RiskBand { level: number; lo: number; hi: number }
export interface RiskCore { mask: number; lo: number; hi: number; type: string }
/** Kompakte, serialisierbare Parameter einer Region (für den Worker). */
export interface RiskParams { bands: RiskBand[]; core: RiskCore[]; maxLevel: number }

/** Waldgrenze grob je Warndienst (CAAML erlaubt „treeline“ statt Meterangabe):
 *  Bayerische Alpen ~1700 m, Nordalpen Österreich ~1800 m, Zentralalpen/Schweiz/Südtirol ~2000 m. */
const TREELINE: Record<string, number> = { 'DE-BY': 1700, 'AT-03': 1700, 'AT-04': 1700, 'AT-06': 1800, 'AT-08': 1800, 'AT-05': 1850, CH: 2000, 'IT-32-BZ': 2000 };
function bound(v: string | undefined, provider: string, fallback: number): number {
  if (v == null || v === '') return fallback;
  if (v === 'treeline') return TREELINE[provider] ?? 1900;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function aspectIndex(deg: number): number {
  return Math.round((((deg % 360) + 360) % 360) / 45) % 8;
}

/** Bericht → Parameter. Vormittag/Nachmittag werden konservativ zusammengefasst (jeweils der höhere Wert). */
export function riskParams(b: RegionBulletin): RiskParams {
  const bands: RiskBand[] = b.ratings.filter((r) => r.level > 0).map((r) => ({
    level: r.level, lo: bound(r.elevation?.lower, b.provider, -1e4), hi: bound(r.elevation?.upper, b.provider, 1e4),
  }));
  const core: RiskCore[] = b.problems.filter((p) => CORE_PROBLEMS.has(p.type)).map((p) => {
    let mask = 0;
    for (const a of p.aspects) { const i = ASPECTS.indexOf(a as (typeof ASPECTS)[number]); if (i >= 0) mask |= 1 << i; }
    if (!p.aspects.length) mask = 255;
    return { mask, lo: bound(p.elevation?.lower, b.provider, -1e4), hi: bound(p.elevation?.upper, b.provider, 1e4), type: p.type };
  });
  return { bands, core, maxLevel: b.maxLevel };
}

/** Gefahrenstufe in einer Höhe (ohne Kernzone). */
export function levelAt(p: RiskParams, ele: number): number {
  let lvl = 0;
  for (const r of p.bands) if (ele >= r.lo && ele < r.hi && r.level > lvl) lvl = r.level;
  return lvl || p.maxLevel;
}

/** Liegt der Punkt in einer Kernzone? Gibt das erste passende Problem zurück. */
export function coreAt(p: RiskParams, ele: number, aspect: number): RiskCore | null {
  const bit = 1 << aspectIndex(aspect);
  for (const c of p.core) if (c.mask & bit && ele >= c.lo && ele < c.hi) return c;
  return null;
}

export interface RiskVerdict { level: number; core: RiskCore | null; limit: number; cls: 0 | 1 | 2 }

/** Bewertung eines Punkts: cls 2 = laut Methode meiden, 1 = Grenzbereich (bis 5° darunter), 0 = unkritisch. */
export function judge(p: RiskParams, slope: number, ele: number, aspect: number): RiskVerdict {
  const base = levelAt(p, ele);
  const core = slope >= 20 ? coreAt(p, ele, aspect) : null;
  const level = Math.min(5, base + (core ? 1 : 0));
  const limit = LIMIT[level] ?? 90;
  const cls = slope >= limit ? 2 : slope >= limit - 5 ? 1 : 0;
  return { level, core, limit, cls };
}

/** Kurztext zur Kernzone, z. B. „Triebschnee · N, NO, O · ab 2000 m“. */
export function coreText(c: RiskCore, label: (t: string) => string): string {
  const asp = c.mask === 255 ? 'alle Expositionen' : ASPECTS.filter((_, i) => c.mask & (1 << i)).map((a) => ASPECT_DE[a]).join(', ');
  const ele = c.lo > -1e4 && c.hi < 1e4 ? `${c.lo}–${c.hi} m` : c.lo > -1e4 ? `ab ${c.lo} m` : c.hi < 1e4 ? `bis ${c.hi} m` : 'alle Höhen';
  return `${label(c.type)} · ${asp} · ${ele}`;
}

export interface RiskSpan { from: number; to: number; cls: 1 | 2; maxSlope: number; aspect: number; ele: number; limit: number; level: number; core: boolean; path: { lat: number; lon: number }[] }

/** Abschnitte einer Route, die laut Methode zu meiden (cls 2) oder grenzwertig (cls 1) sind. Lücken ≤ gap m werden zusammengefasst. */
export function riskSpans(samples: { d: number; slope: number; aspect: number; lat: number; lon: number; ele: number | null }[], p: RiskParams, gap = 60): RiskSpan[] {
  const out: RiskSpan[] = [];
  let cur: RiskSpan | null = null;
  let prev: (typeof samples)[number] | null = null;
  let tail: { lat: number; lon: number } | null = null; // erster Punkt nach dem Abschnitt (damit auch 1-Punkt-Abschnitte als Linie erscheinen)
  const close = () => { if (cur) { if (tail) cur.path.push(tail); out.push(cur); } cur = null; tail = null; };
  for (const s of samples) {
    const v = s.ele == null ? null : judge(p, s.slope, s.ele, s.aspect);
    if (!v || !v.cls) {
      if (cur && !tail) tail = { lat: s.lat, lon: s.lon };
      if (cur && s.d - cur.to > gap) close();
      prev = s;
      continue;
    }
    if (cur && s.d - cur.to <= gap && (cur.cls === v.cls || v.cls === 2 || cur.cls === 2)) {
      cur.to = s.d; tail = null; cur.path.push({ lat: s.lat, lon: s.lon });
      if (v.cls === 2) cur.cls = 2;
      if (s.slope > cur.maxSlope) Object.assign(cur, { maxSlope: s.slope, aspect: s.aspect, ele: s.ele!, limit: v.limit, level: v.level, core: !!v.core });
    } else {
      close();
      cur = { from: s.d, to: s.d, cls: v.cls as 1 | 2, maxSlope: s.slope, aspect: s.aspect, ele: s.ele!, limit: v.limit, level: v.level, core: !!v.core, path: prev ? [{ lat: prev.lat, lon: prev.lon }, { lat: s.lat, lon: s.lon }] : [{ lat: s.lat, lon: s.lon }] };
    }
    prev = s;
  }
  close();
  return out;
}

/** Auslauf-Treffer eines Routenpunkts (aus dem Worker): Klasse und maßgeblicher Anrisshang. */
export interface RunoutInfo { cls: 1 | 2; slope: number; aspect: number; ele: number; dist: number; drop: number }
export interface RunoutSpan { from: number; to: number; cls: 1 | 2; worst: RunoutInfo; path: { lat: number; lon: number }[] }

/** Routenabschnitte im Auslaufbereich kritischer Hänge. `skip` blendet Punkte aus, die schon selbst als zu steil gelten. */
export function runoutSpans(samples: { d: number; lat: number; lon: number }[], hits: (RunoutInfo | null)[], skip: (i: number) => boolean = () => false, gap = 60): RunoutSpan[] {
  const out: RunoutSpan[] = [];
  let cur: RunoutSpan | null = null;
  samples.forEach((s, i) => {
    const h = skip(i) ? null : hits[i];
    if (!h) {
      if (cur && s.d - cur.to > gap) { out.push(cur); cur = null; }
      return;
    }
    if (cur && s.d - cur.to <= gap) {
      cur.to = s.d; cur.path.push({ lat: s.lat, lon: s.lon });
      if (h.cls > cur.cls || (h.cls === cur.cls && h.slope > cur.worst.slope)) { cur.cls = Math.max(cur.cls, h.cls) as 1 | 2; cur.worst = h; }
    } else {
      if (cur) out.push(cur);
      const prev = samples[i - 1];
      cur = { from: s.d, to: s.d, cls: h.cls, worst: h, path: prev ? [{ lat: prev.lat, lon: prev.lon }, { lat: s.lat, lon: s.lon }] : [{ lat: s.lat, lon: s.lon }] };
    }
  });
  if (cur) out.push(cur);
  // Endpunkt anhängen, damit auch kurze Abschnitte als Linie erscheinen
  for (const sp of out) {
    const j = samples.findIndex((s) => s.d > sp.to);
    if (j >= 0) sp.path.push({ lat: samples[j].lat, lon: samples[j].lon });
  }
  return out;
}
