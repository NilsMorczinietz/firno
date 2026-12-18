// Avalanche bulletins (EAWS/CAAML v6) for Bavaria, Austria, Switzerland and South Tyrol.
// Sources: static.avalanche.report (all EAWS services, one file per service and day), for Switzerland the SLF directly
// (aws.slf.ch – German and ~70 KB instead of 4.5 MB English with embedded geometries on avalanche.report) and for
// Bavaria the warning service's own file (the data path it names in its reuse notes; same content, half the size).

import { getJSON, NetError } from '../lib/net';
import { treelineFor } from '../lib/treeline';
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
  cornices: { label: 'Wechten', help: 'Überhängende Schneegebilde an Graten: Absturz- und Auslösegefahr.' },
  favourable_situation: { label: 'Günstige Situation', help: 'Kein ausgeprägtes Lawinenproblem.' },
  no_distinct_avalanche_problem: { label: 'Kein ausgeprägtes Problem', help: 'Kein ausgeprägtes Lawinenproblem.' },
};

/** Warning services. `credit`/`license` only where an open licence is published: lawinen.report open data
 *  (CC BY 4.0 for Tyrol, South Tyrol, Trentino and Carinthia, credit text as recommended there) and Salzburg's own imprint
 *  (CC BY 4.0, credit „Land Salzburg, Lawinenwarndienst Salzburg“). Bavaria: permission of the Lawinenwarnzentrale
 *  (12.12.2026) under its reuse notes (lawinenwarndienst.bayern.de/presse/#caaml): credit „Lawinenwarndienst Bayern“ with a
 *  link to its site. Styria: consent of the Steiermärkische Landesregierung (15.12.2026, GZ LADKS-139/2026-82, revocable):
 *  credit „Copyright: Land Steiermark“, bulletin and its content unmodified, firno's own figures and interpretations marked
 *  as such, integration with firno's own means. Vorarlberg: the Lawinenwarndienst (17.12.2026) calls its data freely usable
 *  under the Land's imprint, provided: credit „Lawinenwarndienst Vorarlberg“ with a clickable link, publication time and end
 *  of validity at the top, expired data marked as outdated (also when no update arrives), the official level shown unmodified
 *  in the official colours and not mixed with own figures, and a note that firno replaces neither the bulletin nor one's own
 *  judgement on site. The other services' bulletins are aggregated on avalanche.report without a licence; rights stay with
 *  the service. Switzerland: SLF data service terms (slf.ch/de/services-und-produkte/slf-datenservice, checked 14.12.2026):
 *  CC BY 4.0 with a clearly visible link to www.slf.ch; the SLF also asks apps to link its field feedback tool
 *  (SLF_FEEDBACK). `via`: where the current bulletin is fetched (default avalanche.report). */
export const PROVIDERS: Record<string, { name: string; url: string; credit?: string; license?: string; via?: string }> = {
  'DE-BY': { name: 'Lawinenwarndienst Bayern', url: 'https://lawinenwarndienst.bayern.de/', credit: 'Lawinenwarndienst Bayern', via: 'lawinenwarndienst.bayern.de' },
  'AT-02': { name: 'Lawinenwarndienst Kärnten', url: 'https://lawinenwarndienst.ktn.gv.at/', credit: 'Lawinenwarndienst Kärnten, Amt der Kärntner Landesregierung', license: 'CC BY 4.0' },
  'AT-03': { name: 'Lawinenwarndienst Niederösterreich', url: 'https://www.lawinenwarndienst-niederoesterreich.at/' },
  'AT-04': { name: 'Lawinenwarndienst Oberösterreich', url: 'https://www.land-oberoesterreich.gv.at/lawinenwarndienst.htm' },
  'AT-05': { name: 'Lawinenwarndienst Salzburg', url: 'https://lawine.salzburg.at/', credit: 'Land Salzburg, Lawinenwarndienst Salzburg', license: 'CC BY 4.0' },
  'AT-06': { name: 'Lawinenwarndienst Steiermark', url: 'https://www.lawine-steiermark.at/', credit: 'Lawinenwarndienst Steiermark, Copyright: Land Steiermark' },
  'AT-07': { name: 'Lawinenwarndienst Tirol', url: 'https://lawinen.report/', credit: 'Lawinenwarndienst des Landes Tirol', license: 'CC BY 4.0' },
  'AT-08': { name: 'Lawinenwarndienst Vorarlberg', url: 'https://warndienste.cnv.at/dibos/lawine/', credit: 'Lawinenwarndienst Vorarlberg' },
  'CH': { name: 'WSL-Institut für Schnee- und Lawinenforschung SLF', url: 'https://www.slf.ch/de/lawinenbulletin-und-schneesituation/', credit: 'WSL-Institut für Schnee- und Lawinenforschung SLF', license: 'CC BY 4.0' },
  'IT-32-BZ': { name: 'Lawinenwarndienst Südtirol', url: 'https://lawinen.report/', credit: 'Lawinenwarndienst der Autonomen Provinz Bozen', license: 'CC BY 4.0' },
};
/** Is the bulletin past its end of validity (e.g. a stored copy while offline, or no newer bulletin published yet)? */
export const isExpired = (b: { validTo: string }, now = Date.now()) => Date.parse(b.validTo) < now;
/** SLF's public feedback tool for observations from the field (the SLF asks data users to link it). */
export const SLF_FEEDBACK = 'https://pro.slf.ch/reply/public/#/';
/** Service for a region ID (AT-07-14-01 → AT-07, CH-2224 → CH, IT-32-BZ-01-02 → IT-32-BZ). */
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
  /** Expected development for the following day (CAAML tendencyType), if the service gives one */
  trend: 'decreasing' | 'steady' | 'increasing' | null;
  validFrom: string; validTo: string; published: string; lang: string; provider: string;
}
export interface AvalancheReport { date: string; byRegion: Map<string, RegionBulletin>; missing: string[] }

type RawBulletin = {
  regions: { regionID: string; name: string }[];
  dangerRatings?: { mainValue: string; elevation?: { lowerBound?: string; upperBound?: string }; validTimePeriod?: string }[];
  avalancheProblems?: { problemType: string; aspects?: string[]; elevation?: { lowerBound?: string; upperBound?: string }; validTimePeriod?: string; comment?: string }[];
  avalancheActivity?: { highlights?: string; comment?: string };
  snowpackStructure?: { comment?: string };
  tendency?: { highlights?: string; comment?: string; tendencyType?: string }[] | string;
  validTime: { startTime: string; endTime: string };
  publicationTime: string; lang: string;
};

function localDate(d: Date) { return d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }); }

/** Which bulletin days are candidates? From 5 pm the bulletin for tomorrow is published. */
export function candidateDates(now = new Date()): string[] {
  const hour = Number(now.toLocaleString('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hour12: false }));
  const day = 86400_000;
  const today = localDate(now), tomorrow = localDate(new Date(now.getTime() + day)), yesterday = localDate(new Date(now.getTime() - day));
  return hour >= 17 ? [tomorrow, today] : [today, yesterday];
}

/** Texts sometimes come with HTML line breaks (SLF: "<br/>") – output as plain text with line breaks. */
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
    // SLF: no "avalancheActivity"; the danger description is in the avalanche problems
    const problemText = [...new Set((b.avalancheProblems ?? []).map((p) => plain(p.comment)).filter(Boolean))].join('\n\n');
    for (const r of b.regions) {
      out.push({
        regionId: r.regionID, regionName: names.get(r.regionID) ?? r.name, maxLevel, ratings, problems,
        highlights: plain(b.avalancheActivity?.highlights), activity: plain(b.avalancheActivity?.comment) || problemText, snowpack: plain(b.snowpackStructure?.comment),
        tendency: Array.isArray(b.tendency) ? b.tendency.map((t) => plain(t.highlights ?? t.comment)).filter(Boolean).join(' ') : plain(b.tendency),
        trend: Array.isArray(b.tendency) ? (b.tendency.map((t) => t.tendencyType).find((t) => t === 'decreasing' || t === 'steady' || t === 'increasing') as RegionBulletin['trend']) ?? null : null,
        headline, validFrom: b.validTime.startTime, validTo: b.validTime.endTime, published: b.publicationTime, lang: b.lang,
        // Euregio files also contain neighbouring regions (Tyrol in the South Tyrol file) → service from the region ID
        provider: providerOf(r.regionID),
      });
    }
  }
  return out;
}

/** Bavaria's current bulletin, published by the Lawinenwarnzentrale itself (CORS open, German, CAAML v6 JSON) */
const BY_LATEST = 'https://static.de-by.lawinen-warnung.eu/bulletins/latest/DE-BY_de_CAAMLv6.json';

// Bulletins known to be missing (service out of season, next day not yet published) – remembered for 30 min in this
// browser tab, so every start doesn't repeat the same 404s
const MISSING_KEY = 'firno:aval-missing', MISSING_TTL = 30 * 60_000;
const missingMap = (): Record<string, number> => { try { return JSON.parse(sessionStorage.getItem(MISSING_KEY) ?? '{}'); } catch { return {}; } };
const isMissing = (k: string) => Date.now() - (missingMap()[k] ?? 0) < MISSING_TTL;
const markMissing = (k: string) => {
  const now = Date.now();
  const m = Object.fromEntries(Object.entries(missingMap()).filter(([, t]) => now - t < MISSING_TTL));
  try { sessionStorage.setItem(MISSING_KEY, JSON.stringify({ ...m, [k]: now })); } catch { /* ignore */ }
};

let regionsPromise: Promise<GeoJSON.FeatureCollection> | null = null;
export function avalancheRegions(): Promise<GeoJSON.FeatureCollection> {
  regionsPromise ??= getJSON<GeoJSON.FeatureCollection>('/data/avalanche-regions.geojson', { source: 'Lawinenregionen' }).catch((e) => { regionsPromise = null; throw e; });
  return regionsPromise;
}

/** `providers`: load only these services (e.g. the ones a route touches) – default all. */
export async function loadAvalancheReport(date?: string, providers: string[] = Object.keys(PROVIDERS)): Promise<AvalancheReport> {
  // Regions (only needed for the names) load in parallel with the bulletins – not before them
  const regions = avalancheRegions();
  regions.catch(() => {}); // awaited below
  type Raw = { bulletins: RawBulletin[] };
  const dates = date ? [date] : candidateDates();
  const byRegion = new Map<string, RegionBulletin>();
  const missing: string[] = [];
  let usedDate = dates[0];
  // All services in parallel; a missing bulletin (e.g. Lower Austria out of season) is not an error
  const results = await Promise.all(providers.filter((x) => x in PROVIDERS).map(async (prov) => {
    if (prov === 'CH' && !date) { // SLF directly: always the currently valid bulletin (published at 5 pm for the next day, updated at 8 am)
      try {
        const raw = await getJSON<Raw>('https://aws.slf.ch/api/bulletin/caaml/de/json', { ttl: 15 * 60_000, source: PROVIDERS.CH.name });
        return { prov, raw: raw as Raw | null, d: null as string | null };
      } catch { /* fall back to avalanche.report */ }
    }
    if (prov === 'DE-BY' && !date) { // Bavaria's own file: always the latest bulletin; use it if it is one of the candidate days
      try {
        const raw = await getJSON<Raw>(BY_LATEST, { ttl: 15 * 60_000, source: PROVIDERS['DE-BY'].name });
        const end = raw.bulletins?.[0]?.validTime?.endTime;
        const d = end ? localDate(new Date(Date.parse(end) - 1)) : null;
        if (d && dates.includes(d)) return { prov, raw: raw as Raw | null, d };
      } catch { /* fall back to avalanche.report */ }
    }
    for (const d of dates) {
      if (isMissing(`${d}-${prov}`)) continue;
      try {
        // German text first (most services publish it), the English original as fallback
        const url = (lang: string) => `https://static.avalanche.report/eaws_bulletins/${d}/${d}-${prov}${lang}.json`;
        const opts = { ttl: 15 * 60_000, source: PROVIDERS[prov].name };
        const raw = await getJSON<Raw>(url('.de'), opts).catch((e) => {
          if (e instanceof NetError && e.kind === 'notfound') return getJSON<Raw>(url(''), opts);
          throw e;
        });
        return { prov, raw, d };
      } catch (e) {
        if (e instanceof NetError && e.kind === 'notfound') markMissing(`${d}-${prov}`);
        if (!(e instanceof NetError) || e.kind !== 'notfound') {
          if (providers.length > 2 && (prov === 'DE-BY' || prov === 'AT-07')) throw e; // Core area: show the error; otherwise just "missing"
          return { prov, raw: null, d: null };
        }
      }
    }
    return { prov, raw: null, d: null };
  }));
  const fc = await regions;
  const names = new Map(fc.features.map((f) => [String(f.properties!.id), String(f.properties!.name)]));
  for (const r of results) {
    if (!r.raw) { missing.push(r.prov); continue; }
    // the region's own service takes precedence over the copy in a neighbouring file
    for (const rb of parse(r.raw, r.prov, names)) if (!byRegion.has(rb.regionId) || rb.provider === r.prov) byRegion.set(rb.regionId, rb);
    if (r.d && (r.prov === 'DE-BY' || providers.length <= 2)) usedDate = r.d;
  }
  return { date: usedDate, byRegion, missing };
}

/** Region (micro-region) at a coordinate. */
type RegionIndex = { id: string; name: string; bbox: [number, number, number, number]; geom: GeoJSON.Geometry }[];
let regionIndex: Promise<RegionIndex> | null = null;
/** Regions with bounding boxes – the point-in-polygon test only runs for the few boxes that contain the point. */
function regionsIndexed(): Promise<RegionIndex> {
  regionIndex ??= avalancheRegions().then((fc) => fc.features.map((f) => {
    let w = 180, s = 90, e = -180, n = -90;
    const walk = (c: unknown): void => {
      if (typeof (c as number[])[0] === 'number') { const [x, y] = c as number[]; if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; }
      else for (const cc of c as unknown[]) walk(cc);
    };
    walk((f.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon).coordinates);
    return { id: String(f.properties!.id), name: String(f.properties!.name), bbox: [w, s, e, n] as [number, number, number, number], geom: f.geometry };
  })).catch((e) => { regionIndex = null; throw e; });
  return regionIndex;
}

export async function regionAt(lat: number, lon: number): Promise<{ id: string; name: string } | null> {
  return (await regionsAt([{ lat, lon }]))[0];
}

/** Warning region for many points at once (route samples). */
export async function regionsAt(pts: { lat: number; lon: number }[]): Promise<({ id: string; name: string } | null)[]> {
  const idx = await regionsIndexed();
  let last: RegionIndex[number] | null = null; // consecutive route points are usually in the same region
  return pts.map(({ lat, lon }) => {
    const inBox = (r: RegionIndex[number]) => lon >= r.bbox[0] && lon <= r.bbox[2] && lat >= r.bbox[1] && lat <= r.bbox[3];
    if (last && inBox(last) && pointInGeometry(lon, lat, last.geom)) return { id: last.id, name: last.name };
    for (const r of idx) if (inBox(r) && pointInGeometry(lon, lat, r.geom)) { last = r; return { id: r.id, name: r.name }; }
    return null;
  });
}

/** Bulletin for a micro-region – sub-regions (AT-07-14-01) inherit from the parent entry if needed. */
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

export function elevationText(e?: { lower?: string; upper?: string }, regionId?: string): string {
  if (!e) return 'alle Höhen';
  const f = (v: string) => (v === 'treeline' ? (regionId ? `Waldgrenze (≈ ${treelineFor(regionId)} m)` : 'Waldgrenze') : `${v} m`);
  if (e.lower && e.upper) return `${f(e.lower)}–${f(e.upper)}`;
  if (e.lower) return `oberhalb ${f(e.lower)}`;
  if (e.upper) return `unterhalb ${f(e.upper)}`;
  return 'alle Höhen';
}

export function periodText(p: string): string {
  return p === 'earlier' ? 'vormittags' : p === 'later' ? 'nachmittags' : 'ganztags';
}

/** Do two region IDs denote the same area (identical, or one is a sub-region of the other)? */
const sameRegion = (a: string, b: string) => a === b || a.startsWith(b + '-') || b.startsWith(a + '-');

/** Danger level that counts for an elevation range: the highest rating whose band overlaps [lo, hi]. */
export function levelForRange(b: { ratings: DangerRating[]; maxLevel: number; provider: string; regionId?: string }, lo: number, hi: number): number {
  let lvl = 0;
  for (const r of b.ratings) {
    const lower = r.elevation?.lower, upper = r.elevation?.upper;
    const tl = (v: string) => (v === 'treeline' ? treelineFor(b.regionId, b.provider) : Number(v));
    const rl = lower ? tl(lower) : -1e4, ru = upper ? tl(upper) : 1e4;
    if (rl <= hi && ru >= lo && r.level > lvl) lvl = r.level;
  }
  return lvl || b.maxLevel;
}

export interface DangerClimate { days: number; counts: number[]; from: number; to: number }

/** Danger levels around a calendar day in past winters (avalanche.report archive, from 2021/22): how often
 *  was which level forecast for the route's regions and elevation range? One sample every 2 days, ±4 days. */
export async function dangerClimate(regionIds: string[], date: string, eleRange: [number, number], seasons = 5): Promise<DangerClimate | null> {
  const provs = [...new Set(regionIds.map(providerOf))].filter((x) => x in PROVIDERS);
  if (!provs.length) return null;
  const [y, m, d] = date.split('-').map(Number);
  const now = new Date();
  const jobs: Promise<number>[] = [];
  let from = 9999, to = 0;
  for (let k = 1; k <= seasons + 1 && jobs.length < seasons * 5; k++) {
    for (const off of [-4, -2, 0, 2, 4]) {
      const t = new Date(Date.UTC(y - k, m - 1, d + off));
      if (t.getTime() > now.getTime() - 86400_000 || t.getUTCFullYear() < 2021) continue;
      const ds = t.toISOString().slice(0, 10);
      from = Math.min(from, t.getUTCFullYear()); to = Math.max(to, t.getUTCFullYear());
      jobs.push(Promise.all(provs.map((prov) => getJSON<{ bulletins: RawBulletin[] }>(`https://static.avalanche.report/eaws_bulletins/${ds}/${ds}-${prov}.json`, { ttl: 30 * 86400_000, source: 'Lawinenberichte (Archiv)' })
        .then((raw) => {
          let lvl = -1; // −1 = route regions not in this file (e.g. region IDs changed)
          for (const b of raw.bulletins ?? []) {
            if (!b.regions.some((r) => regionIds.some((id) => sameRegion(id, r.regionID)))) continue;
            const ratings: DangerRating[] = (b.dangerRatings ?? []).map((r) => ({ level: LEVEL[r.mainValue] ?? 0, elevation: r.elevation ? { lower: r.elevation.lowerBound, upper: r.elevation.upperBound } : undefined, period: 'all_day' }));
            const maxLevel = ratings.reduce((a, r) => Math.max(a, r.level), 0);
            const regionId = regionIds.find((id) => b.regions.some((r) => sameRegion(id, r.regionID)));
            lvl = Math.max(lvl, levelForRange({ ratings, maxLevel, provider: prov, regionId }, eleRange[0], eleRange[1]));
          }
          return lvl;
        }).catch(() => -1))).then((ls) => Math.max(...ls)));
    }
  }
  const levels = (await Promise.all(jobs)).filter((l) => l >= 0);
  if (levels.length < 5) return null;
  const counts = [0, 0, 0, 0, 0, 0];
  for (const l of levels) counts[l]++;
  return { days: levels.length, counts, from, to };
}
