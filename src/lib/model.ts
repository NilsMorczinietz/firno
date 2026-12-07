// Persönliches Gehzeit-Modell.
// Basis: DIN 33466 (DAV-Formel). Daraus lernt firno je Steigungsklasse deinen Faktor
// (tatsächliche Zeit / DIN-Zeit) und je Bedingung (schneefrei, Winterweg, Tiefschnee) einen Zuschlag.
// Wenige Daten werden zur Formel bzw. zu Standardwerten hin „geschrumpft“ (Bayes-artige Glättung).

import { NBINS, type BinAgg, type Segment } from './analysis';

export const CONDITIONS = [
  { id: 'schneefrei', label: 'Schneefrei', prior: 1.0, help: 'Trockener oder nasser Weg ohne geschlossene Schneedecke.' },
  { id: 'winterweg', label: 'Winterweg', prior: 1.2, help: 'Geräumter, gewalzter oder gut gespurter Winterweg.' },
  { id: 'tiefschnee', label: 'Tiefschnee', prior: 1.65, help: 'Unverspurter Schnee, Spurarbeit oder Schneeschuhe.' },
] as const;
export type Condition = (typeof CONDITIONS)[number]['id'];

export const ACTIVITIES = [
  { id: 'wandern', label: 'Wandern' },
  { id: 'schneeschuh', label: 'Schneeschuh' },
  { id: 'skitour', label: 'Skitour' },
] as const;
export type Activity = (typeof ACTIVITIES)[number]['id'];

export interface ModelTrack {
  id: string;
  name?: string;
  condition: Condition;
  activity: Activity;
  bins: BinAgg[];
  movingTime: number | null;
  pauseTime: number | null;
}

export interface Model {
  binFactor: number[]; // je Steigungsklasse
  binWeight: number[]; // DIN-Sekunden Daten je Klasse
  condFactor: Record<Condition, number>;
  condCount: Record<Condition, number>;
  pauseRatio: number;
  globalFactor: number;
  sigma: number; // Streuung (log) für die Spanne
  sigmaFromData: boolean;
  nTracks: number;
  activity: Activity | 'alle';
  activityFallback: boolean;
  loo: { id: string; name?: string; actual: number; predicted: number }[];
}

const K_BIN = 1500; // Prior-Gewicht (DIN-Sekunden) je Klasse
const K_GLOBAL = 2400;
const K_COND = 3600;

function sum(a: number[]) { return a.reduce((x, y) => x + y, 0); }

export function fitModel(all: ModelTrack[], activity?: Activity, withLoo = true): Model {
  let tracks = all.filter((t) => t.bins.some((b) => b.act > 0));
  let usedActivity: Activity | 'alle' = 'alle';
  let activityFallback = false;
  if (activity) {
    const same = tracks.filter((t) => t.activity === activity);
    if (same.length >= 3) { tracks = same; usedActivity = activity; }
    else activityFallback = tracks.length > 0;
  }

  const condFactor = Object.fromEntries(CONDITIONS.map((c) => [c.id, c.prior])) as Record<Condition, number>;
  const condCount = Object.fromEntries(CONDITIONS.map((c) => [c.id, 0])) as Record<Condition, number>;
  for (const t of tracks) condCount[t.condition]++;

  let binFactor = new Array(NBINS).fill(1);
  let globalFactor = 1;
  const binWeight = new Array(NBINS).fill(0);

  for (let iter = 0; iter < 6; iter++) {
    // 1) globaler Faktor
    let act = 0, din = 0;
    for (const t of tracks) for (const b of t.bins) { act += b.act; din += b.din * condFactor[t.condition]; }
    globalFactor = (act + K_GLOBAL * 1) / (din + K_GLOBAL);
    // 2) Klassen-Faktoren
    binFactor = binFactor.map((_, i) => {
      let a = 0, d = 0;
      for (const t of tracks) { a += t.bins[i].act; d += t.bins[i].din * condFactor[t.condition]; }
      binWeight[i] = d;
      return (a + K_BIN * globalFactor) / (d + K_BIN);
    });
    // 3) Bedingungs-Faktoren (Referenz schneefrei bleibt nahe 1)
    for (const c of CONDITIONS) {
      let a = 0, p = 0;
      for (const t of tracks) {
        if (t.condition !== c.id) continue;
        for (let i = 0; i < NBINS; i++) { a += t.bins[i].act; p += t.bins[i].din * binFactor[i]; }
      }
      condFactor[c.id] = (a + K_COND * c.prior) / (p + K_COND);
    }
  }

  // Pausenanteil (Median), geschrumpft zu 12 %
  const ratios = tracks.filter((t) => t.movingTime && t.pauseTime != null && t.movingTime > 1800).map((t) => t.pauseTime! / t.movingTime!).sort((a, b) => a - b);
  const med = ratios.length ? ratios[Math.floor(ratios.length / 2)] : 0.12;
  const pauseRatio = Math.min(0.6, (med * ratios.length + 0.12 * 2) / (ratios.length + 2));

  const model: Model = {
    binFactor, binWeight, condFactor, condCount, pauseRatio, globalFactor,
    sigma: 0.15, sigmaFromData: false, nTracks: tracks.length, activity: usedActivity, activityFallback, loo: [],
  };

  // Kreuzvalidierung: jede Tour mit den übrigen vorhersagen
  if (withLoo && tracks.length >= 4) {
    const logs: number[] = [];
    for (const t of tracks) {
      const actual = sum(t.bins.map((b) => b.act));
      if (actual < 1200) continue;
      const m = fitModel(tracks.filter((x) => x !== t), undefined, false);
      const predicted = predictBins(m, t.bins, t.condition);
      if (predicted <= 0) continue;
      logs.push(Math.log(actual / predicted));
      model.loo.push({ id: t.id, name: t.name, actual, predicted });
    }
    if (logs.length >= 3) {
      const mean = sum(logs) / logs.length;
      const sd = Math.sqrt(sum(logs.map((l) => (l - mean) ** 2)) / (logs.length - 1));
      model.sigma = Math.max(0.05, Math.min(0.4, Math.sqrt(sd ** 2 + mean ** 2)));
      model.sigmaFromData = true;
    }
  }
  return model;
}

function predictBins(m: Model, bins: BinAgg[], cond: Condition): number {
  let s = 0;
  for (let i = 0; i < NBINS; i++) s += bins[i].din * m.binFactor[i];
  return s * m.condFactor[cond];
}

export interface Prediction {
  moving: number; pause: number; total: number;
  low: number; high: number; // Spanne (80 %) der Gesamtzeit
  din: number;
  cumTime: number[]; // Bewegungszeit kumuliert an jedem Abschnittsende (inkl. Pausen anteilig)
  cumDist: number[];
}

/** Vorhersage für eine Route (Abschnitte aus analyze()). buffer: zusätzlicher Faktor, z. B. 1.1 */
export function predict(m: Model, segments: Segment[], cond: Condition, buffer = 1): Prediction {
  const cumTime: number[] = [0];
  const cumDist: number[] = [segments[0]?.d0 ?? 0];
  let moving = 0, din = 0;
  for (const s of segments) {
    const t = s.din * m.binFactor[s.bin] * m.condFactor[cond] * buffer;
    moving += t; din += s.din;
    cumTime.push(moving * (1 + m.pauseRatio));
    cumDist.push(s.d0 + s.dist);
  }
  const pause = moving * m.pauseRatio;
  const total = moving + pause;
  const z = 1.2816; // 80 %-Intervall
  return { moving, pause, total, low: total * Math.exp(-z * m.sigma), high: total * Math.exp(z * m.sigma), din, cumTime, cumDist };
}

/** Erwartete Uhrzeit an Distanz d (Meter) bei Startzeit start (ms). */
export function timeAtDistance(p: Prediction, d: number): number {
  const { cumDist, cumTime } = p;
  if (d <= cumDist[0]) return 0;
  for (let i = 1; i < cumDist.length; i++) {
    if (d <= cumDist[i]) {
      const f = (d - cumDist[i - 1]) / (cumDist[i] - cumDist[i - 1] || 1);
      return cumTime[i - 1] + f * (cumTime[i] - cumTime[i - 1]);
    }
  }
  return cumTime[cumTime.length - 1];
}

/** Persönliche Geschwindigkeit relativ zur DIN-Formel (1.2 = 20 % schneller). */
export function relativeSpeed(m: Model): number[] {
  return m.binFactor.map((f) => 1 / f);
}
