// Lawinenlageberichte (EAWS/CAAML v6) für Bayern, Österreich, die Schweiz und Südtirol.
// Quellen: static.avalanche.report (alle EAWS-Dienste, eine Datei je Dienst und Tag) und für die Schweiz direkt das SLF
// (aws.slf.ch – deutsch und ~70 KB statt 4,5 MB englisch mit eingebetteten Geometrien bei avalanche.report).

import { getJSON, NetError } from '../lib/net';
import { pointInGeometry } from '../lib/geo';

export const DANGER = [
  { level: 0, label: 'Keine Angabe', color: '#9aa0a6', ink: '#111' },
  { level: 1, label: 'gering', color: '#ccff66', ink: '#1b1b1b' },
  { level: 2, label: 'mäßig', color: '#ffff00', ink: '#1b1b1b' },
  { level: 3, label: 'erheblich', color: '#ff9900', ink: '#1b1b1b' },
  { level: 4, label: 'groß', color: '#ff0000', ink: '#ffffff' },
  { level: 5, label: 'sehr groß', color: '#a30000', ink: '#ffffff' },
] as const;

const LEVEL: Record<string, number> = { low: 1, moderate: 2, considerable: 3, high: 4, very_high: 5, no_snow: 0, no_rating: 0 };

export const PROBLEMS: Record<string, { label: string; help: string }> = {
  new_snow: { label: 'Neuschnee', help: 'Frischer Schnee, der sich noch nicht mit der Altschneedecke verbunden hat.' },
  wind_slab: { label: 'Triebschnee', help: 'Vom Wind verfrachteter Schnee, oft hinter Kämmen, in Rinnen und Mulden.' },
  persistent_weak_layers: { label: 'Altschnee', help: 'Schwache Schichten tief in der Schneedecke. Schwer zu erkennen, Lawinen oft groß.' },
  wet_snow: { label: 'Nassschnee', help: 'Durchfeuchtete Schneedecke, meist im Tagesverlauf bei Wärme und Sonne.' },
  gliding_snow: { label: 'Gleitschnee', help: 'Die ganze Schneedecke gleitet auf glattem Untergrund (Gras, Fels). Zeitpunkt kaum vorhersehbar.' },
  cornices: { label: 'Wechten', help: 'Überhängende Schneegebilde an Graten – Absturz- und Auslösegefahr.' },
  favourable_situation: { label: 'Günstige Situation', help: 'Kein ausgeprägtes Lawinenproblem.' },
  no_distinct_avalanche_problem: { label: 'Kein ausgeprägtes Problem', help: 'Kein ausgeprägtes Lawinenproblem.' },
};

export const PROVIDERS: Record<string, { name: string; url: string }> = {
  'DE-BY': { name: 'Lawinenwarndienst Bayern', url: 'https://www.lawinenwarndienst.bayern.de/' },
  'AT-02': { name: 'Lawinenwarndienst Kärnten', url: 'https://lawinenwarndienst.ktn.gv.at/' },
  'AT-03': { name: 'Lawinenwarndienst Niederösterreich', url: 'https://www.lawinenwarndienst-niederoesterreich.at/' },
  'AT-04': { name: 'Lawinenwarndienst Oberösterreich', url: 'https://www.land-oberoesterreich.gv.at/lawinenwarndienst.htm' },
  'AT-05': { name: 'Lawinenwarndienst Salzburg', url: 'https://lawine.salzburg.at/' },
  'AT-06': { name: 'Lawinenwarndienst Steiermark', url: 'https://www.lawine-steiermark.at/' },
  'AT-07': { name: 'Lawinenwarndienst Tirol', url: 'https://lawinen.report/' },
  'AT-08': { name: 'Lawinenwarndienst Vorarlberg', url: 'https://warndienste.cnv.at/dibos/lawine/index.html' },
  'CH': { name: 'WSL-Institut für Schnee- und Lawinenforschung SLF', url: 'https://www.slf.ch/de/lawinenbulletin-und-schneesituation/' },
  'IT-32-BZ': { name: 'Lawinenwarndienst Südtirol', url: 'https://lawinen.report/' },
};
/** Dienst zu einer Regions-ID (AT-07-14-01 → AT-07, CH-2224 → CH, IT-32-BZ-01-02 → IT-32-BZ). */
export function providerOf(regionId: string): string {
  if (regionId.startsWith('CH')) return 'CH';
  if (regionId.startsWith('IT-32-BZ')) return 'IT-32-BZ';
  return regionId.slice(0, 5);
}

export interface DangerRating { level: number; elevation?: { lower?: string; upper?: string }; period: 'all_day' | 'earlier' | 'later' }
export interface Problem { type: string; aspects: string[]; elevation?: { lower?: string; upper?: string }; period: string }
export interface RegionBulletin {
  regionId: string; regionName: string; maxLevel: number; ratings: DangerRating[]; problems: Problem[];
  highlights: string; activity: string; snowpack: string; tendency: string; headline: string;
  validFrom: string; validTo: string; published: string; lang: string; provider: string;
}
export interface AvalancheReport { date: string; byRegion: Map<string, RegionBulletin>; missing: string[] }

type RawBulletin = {
  regions: { regionID: string; name: string }[];
  dangerRatings?: { mainValue: string; elevation?: { lowerBound?: string; upperBound?: string }; validTimePeriod?: string }[];
  avalancheProblems?: { problemType: string; aspects?: string[]; elevation?: { lowerBound?: string; upperBound?: string }; validTimePeriod?: string; comment?: string }[];
  avalancheActivity?: { highlights?: string; comment?: string };
  snowpackStructure?: { comment?: string };
  tendency?: { highlights?: string; comment?: string }[];
  validTime: { startTime: string; endTime: string };
  publicationTime: string; lang: string;
};

function localDate(d: Date) { return d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }); }

/** Welche Berichtstage kommen in Frage? Ab 17 Uhr erscheint der Bericht für morgen. */
export function candidateDates(now = new Date()): string[] {
  const hour = Number(now.toLocaleString('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hour12: false }));
  const day = 86400_000;
  const today = localDate(now), tomorrow = localDate(new Date(now.getTime() + day)), yesterday = localDate(new Date(now.getTime() - day));
  return hour >= 17 ? [tomorrow, today] : [today, yesterday];
}

/** Texte kommen teils mit HTML-Zeilenumbrüchen (SLF: „<br/>“) – als reiner Text mit Zeilenumbrüchen ausgeben. */
const plain = (t?: string) => (t ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

function parse(raw: { bulletins: RawBulletin[]; customData?: { ALBINA?: { generalHeadline?: string } } }, _provider: string, names: Map<string, string>): RegionBulletin[] {
  const out: RegionBulletin[] = [];
  const headline = raw.customData?.ALBINA?.generalHeadline ?? '';
  for (const b of raw.bulletins ?? []) {
    const ratings: DangerRating[] = (b.dangerRatings ?? []).map((r) => ({
      level: LEVEL[r.mainValue] ?? 0,
      elevation: r.elevation ? { lower: r.elevation.lowerBound, upper: r.elevation.upperBound } : undefined,
      period: (r.validTimePeriod as DangerRating['period']) ?? 'all_day',
    }));
    const maxLevel = ratings.reduce((m, r) => Math.max(m, r.level), 0);
    const problems: Problem[] = (b.avalancheProblems ?? []).map((p) => ({
      type: p.problemType, aspects: p.aspects ?? [], elevation: p.elevation ? { lower: p.elevation.lowerBound, upper: p.elevation.upperBound } : undefined, period: p.validTimePeriod ?? 'all_day',
    }));
    // SLF: keine „avalancheActivity“, die Gefahrenbeschreibung steht bei den Lawinenproblemen
    const problemText = [...new Set((b.avalancheProblems ?? []).map((p) => plain(p.comment)).filter(Boolean))].join('\n\n');
    for (const r of b.regions) {
      out.push({
        regionId: r.regionID, regionName: names.get(r.regionID) ?? r.name, maxLevel, ratings, problems,
        highlights: plain(b.avalancheActivity?.highlights), activity: plain(b.avalancheActivity?.comment) || problemText, snowpack: plain(b.snowpackStructure?.comment),
        tendency: b.tendency?.map((t) => plain(t.highlights ?? t.comment)).filter(Boolean).join(' ') ?? '',
        headline, validFrom: b.validTime.startTime, validTo: b.validTime.endTime, published: b.publicationTime, lang: b.lang,
        // Euregio-Dateien enthalten auch Nachbarregionen (Tirol in der Südtirol-Datei) → Dienst aus der Regions-ID
        provider: providerOf(r.regionID),
      });
    }
  }
  return out;
}

let regionsPromise: Promise<GeoJSON.FeatureCollection> | null = null;
export function avalancheRegions(): Promise<GeoJSON.FeatureCollection> {
  regionsPromise ??= getJSON<GeoJSON.FeatureCollection>('/data/avalanche-regions.geojson', { source: 'Lawinenregionen' }).catch((e) => { regionsPromise = null; throw e; });
  return regionsPromise;
}

export async function loadAvalancheReport(date?: string): Promise<AvalancheReport> {
  const fc = await avalancheRegions();
  const names = new Map(fc.features.map((f) => [String(f.properties!.id), String(f.properties!.name)]));
  const dates = date ? [date] : candidateDates();
  const byRegion = new Map<string, RegionBulletin>();
  const missing: string[] = [];
  let usedDate = dates[0];
  // Alle Dienste parallel; ein fehlender Bericht (z. B. Niederösterreich außerhalb der Saison) ist kein Fehler
  const results = await Promise.all(Object.keys(PROVIDERS).map(async (prov) => {
    if (prov === 'CH' && !date) { // SLF direkt: immer der aktuell gültige Bericht (erscheint um 17 Uhr für den Folgetag, Update um 8 Uhr)
      try {
        const raw = await getJSON<{ bulletins: RawBulletin[] }>('https://aws.slf.ch/api/bulletin/caaml/de/json', { ttl: 15 * 60_000, source: PROVIDERS.CH.name });
        return { prov, rows: parse(raw, prov, names), d: null as string | null };
      } catch { /* weiter mit avalanche.report */ }
    }
    for (const d of dates) {
      try {
        const raw = await getJSON<{ bulletins: RawBulletin[] }>(`https://static.avalanche.report/eaws_bulletins/${d}/${d}-${prov}.json`, { ttl: 15 * 60_000, source: PROVIDERS[prov].name });
        return { prov, rows: parse(raw, prov, names), d };
      } catch (e) {
        if (!(e instanceof NetError) || e.kind !== 'notfound') {
          if (prov === 'DE-BY' || prov === 'AT-07') throw e; // Kerngebiet: Fehler zeigen; sonst nur „fehlt“
          return { prov, rows: null, d: null };
        }
      }
    }
    return { prov, rows: null, d: null };
  }));
  for (const r of results) {
    if (!r.rows) { missing.push(r.prov); continue; }
    // eigener Dienst hat Vorrang vor der Kopie in einer Nachbardatei
    for (const rb of r.rows) if (!byRegion.has(rb.regionId) || rb.provider === r.prov) byRegion.set(rb.regionId, rb);
    if (r.prov === 'DE-BY' && r.d) usedDate = r.d;
  }
  return { date: usedDate, byRegion, missing };
}

/** Region (Mikroregion) an einer Koordinate. */
export async function regionAt(lat: number, lon: number): Promise<{ id: string; name: string } | null> {
  const fc = await avalancheRegions();
  for (const f of fc.features) if (pointInGeometry(lon, lat, f.geometry)) return { id: String(f.properties!.id), name: String(f.properties!.name) };
  return null;
}

/** Bericht zu einer Mikroregion – Unterregionen (AT-07-14-01) erben vom Eltern-Eintrag, falls nötig. */
export function bulletinFor(report: AvalancheReport | null, id: string | null | undefined): RegionBulletin | null {
  if (!report || !id) return null;
  let key = id;
  while (key) {
    const b = report.byRegion.get(key);
    if (b) return b;
    const i = key.lastIndexOf('-');
    if (i <= 5) break;
    key = key.slice(0, i);
  }
  return null;
}

export function elevationText(e?: { lower?: string; upper?: string }): string {
  if (!e) return 'alle Höhen';
  const f = (v: string) => (v === 'treeline' ? 'Waldgrenze' : `${v} m`);
  if (e.lower && e.upper) return `${f(e.lower)} – ${f(e.upper)}`;
  if (e.lower) return `oberhalb ${f(e.lower)}`;
  if (e.upper) return `unterhalb ${f(e.upper)}`;
  return 'alle Höhen';
}

export function periodText(p: string): string {
  return p === 'earlier' ? 'vormittags' : p === 'later' ? 'nachmittags' : 'ganztags';
}
