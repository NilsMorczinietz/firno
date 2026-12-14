// Observations from the avalanche warning services via avalanche.report (CC BY 4.0, CORS for our own domain):
//  - Avalanche incidents (LWD Tyrol and Carinthia, current season – other services don't publish any there)
//  - Snow profiles with stability tests (CAAML v6 in a ZIP; Switzerland doesn't report any there). Only profiles
//    credited to one of the four licensing services are CC BY 4.0 and shown, see isOpenProfile.


const API = 'https://avalanche.report';

export interface Incident {
  id: string; time: string; lat: number; lon: number; location: string; region: string;
  /** warning service that published it (AT-07 Tyrol, AT-02 Carinthia) */
  service: string;
  type?: string; size?: string; problem?: string; trigger?: string;
  aspect?: string; elevation?: number; incline?: number; length?: number; width?: number; depth?: number;
  involved?: number; fatalities?: number; injured?: number; activity?: string[]; text?: string;
}

export interface ProfileLayer { top: number; thick: number; grain?: string; grain2?: string; hardness?: string; wet?: string; size?: number }
export interface ProfileTest { kind: string; score: string; depth?: number; propagates: boolean }
export interface SnowProfile {
  id: string; time: string; lat: number; lon: number; name: string; region: string;
  /** name in srcRef (person or warning service), e.g. "LWD Tirol" */
  source: string;
  elevation?: number; aspect?: string; slope?: number; hs?: number; airTemp?: number; comment?: string;
  layers: ProfileLayer[]; tests: ProfileTest[]; critical: boolean;
}

/** Season year as on avalanche.report: season 2026/27 = 2026 (from October). */
export function seasonYear(d = new Date()): number { return d.getMonth() >= 8 ? d.getFullYear() : d.getFullYear() - 1; }

const stripHtml = (h?: string) => (h ? new DOMParser().parseFromString(h, 'text/html').body.textContent?.replace(/\s+/g, ' ').trim() ?? '' : '');

type RawIncident = { id: string; publicData: Record<string, unknown> & { involvementsFatalitiesBurials?: Record<string, unknown>; incidentDescription?: { de?: string }; incidentLede?: { de?: string } } };

let incidentsP: Promise<Incident[]> | null = null;
export function loadIncidents(): Promise<Incident[]> {
  incidentsP ??= (async () => {
    const lists = await Promise.all(['AT-07', 'AT-02'].map(async (region, i) => {
      const res = await fetch(`${API}/api/incidents?region=${region}&seasonYear=${seasonYear()}`).catch(() => null);
      if (!res?.ok) { if (i === 0) throw new Error(`Lawinenabgänge nicht verfügbar (HTTP ${res?.status ?? 'offline'})`); return []; }
      return ((await res.json()) as RawIncident[]).map((r) => ({ ...r, service: region }));
    }));
    const raw = lists.flat();
    return raw.flatMap((r): Incident[] => {
      const p = r.publicData;
      const lat = Number(p.latitude), lon = Number(p.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return [];
      const inv = p.involvementsFatalitiesBurials ?? {};
      const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
      const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
      return [{
        id: r.id, time: String(p.dateTime), lat, lon, location: str(p.location) ?? 'Unbekannter Ort', region: str(p.avalancheRegion) ?? '', service: r.service,
        type: str(p.avalancheType), size: str(p.avalancheSize), problem: str(p.relevantAvalancheProblem), trigger: str(p.trigger),
        aspect: str(p.startZoneAspect), elevation: num(p.startZoneElevation), incline: num(p.startZoneIncline),
        length: num(p.avalancheLength), width: num(p.slabWidth), depth: num(p.crownDepthAvg),
        involved: num(inv.numberInvolved), fatalities: num(inv.fatalities), injured: num(inv.injuredSurvivors),
        activity: Array.isArray(inv.incidentActivity) ? (inv.incidentActivity as string[]) : undefined,
        text: stripHtml(p.incidentLede?.de || p.incidentDescription?.de).slice(0, 600) || undefined,
      }];
    }).sort((a, b) => b.time.localeCompare(a.time));
  })().catch((e) => { incidentsP = null; throw e; });
  return incidentsP;
}

// ---------- Snow profiles (CAAML) ----------
// avalanche.report licenses snow profiles under CC BY 4.0 only when they carry the copyright of one of the
// licensing services (Tirol, Südtirol, Trentino, Kärnten), https://avalanche.report/more/open-data. The CAAML has
// no copyright field; LWD Tirol confirmed on 2026-12-14 that the only marker is the source name (e.g. "LWD Tirol")
// and that all other profiles are not licensed. So everything else is dropped, not just shown with a rights note.
const OPEN_PROFILE_SOURCE = /\b(LWD|Lawinenwarndienst)\s*(Tirol|S(ü|ue)dtirol|Trentino|K(ä|ae)rnten)\b|\bMeteotrentino\b/i;
export const isOpenProfile = (source: string): boolean => OPEN_PROFILE_SOURCE.test(source);

const NS = 'http://caaml.org/Schemas/SnowProfileIACS/v6.0.4';

function parseProfile(xml: string): SnowProfile | null {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const root = doc.documentElement;
  if (!root || root.nodeName === 'parsererror') return null;
  const q = (el: Element | Document, name: string) => el.getElementsByTagNameNS(NS, name)[0] as Element | undefined;
  const txt = (el: Element | Document | undefined, name: string) => (el ? q(el, name)?.textContent?.trim() || undefined : undefined);
  const numOf = (s?: string) => (s != null && s !== '' && Number.isFinite(Number(s)) ? Number(s) : undefined);
  const pos = doc.getElementsByTagNameNS('http://www.opengis.net/gml', 'pos')[0]?.textContent?.trim().split(/\s+/).map(Number);
  if (!pos || pos.length < 2 || !pos.every(Number.isFinite)) return null;
  const loc = q(doc, 'locRef');
  const strat = q(doc, 'stratProfile');
  const layers: ProfileLayer[] = strat ? Array.from(strat.getElementsByTagNameNS(NS, 'Layer')).map((l) => ({
    top: numOf(txt(l, 'depthTop')) ?? 0, thick: numOf(txt(l, 'thickness')) ?? 0,
    grain: txt(l, 'grainFormPrimary'), grain2: txt(l, 'grainFormSecondary'), hardness: txt(l, 'hardness'), wet: txt(l, 'wetness'),
    size: numOf(txt(l, 'avg')),
  })) : [];
  const tests: ProfileTest[] = [];
  const stb = q(doc, 'stbTests');
  if (stb) for (const t of Array.from(stb.children)) {
    const kind = t.localName.replace('Test', '');
    for (const f of Array.from(t.getElementsByTagNameNS(NS, 'failedOn'))) {
      const raw = txt(f, 'testScore') ?? '';
      const fc = txt(f, 'fractureCharacter') ?? '';
      const depth = numOf(txt(f, 'depthTop'));
      const score = kind === 'Compr' ? `CT${raw}${fc ? ` ${fc}` : ''}` : kind === 'KB' ? `Blocktest ${raw}` : raw;
      // Fracture propagation: ECTP…, PST "End", CT with "SC"/"SP" (sudden fracture)
      const prop = /^ECTP/.test(raw) || /End/.test(txt(f, 'fracturePropagation') ?? '') || /SC|SP|Q1/.test(fc);
      tests.push({ kind, score: score || fc, depth, propagates: prop });
    }
    if (!t.getElementsByTagNameNS(NS, 'failedOn').length && t.getElementsByTagNameNS(NS, 'noFailure').length) tests.push({ kind, score: 'kein Bruch', propagates: false });
  }
  const time = txt(doc, 'timePosition') ?? '';
  return {
    id: root.getAttributeNS('http://www.opengis.net/gml', 'id') ?? `${pos.join(',')}-${time}`, time,
    lon: pos[0], lat: pos[1], name: txt(loc, 'name') ?? 'Schneeprofil', source: txt(q(doc, 'srcRef'), 'name') ?? '',
    region: loc?.getElementsByTagNameNS('https://profea-app.at/schema/snowprofile', 'microRegionId')[0]?.textContent ?? '',
    elevation: numOf(txt(loc, 'position')), aspect: loc ? txt(q(loc, 'validAspect'), 'position') : undefined,
    slope: loc ? numOf(txt(q(loc, 'validSlopeAngle'), 'position')) : undefined,
    hs: numOf(txt(q(doc, 'hS'), 'height')) ?? numOf(txt(doc, 'profileDepth')), airTemp: numOf(txt(doc, 'airTempPres')),
    comment: txt(q(doc, 'metaData'), 'comment')?.replace(/\[Test Groups\].*$/s, '').trim() || undefined,
    layers, tests, critical: tests.some((t) => t.propagates),
  };
}

let profilesP: Promise<SnowProfile[]> | null = null;
/** Profiles from the last `days` days. */
export function loadProfiles(days = 21): Promise<SnowProfile[]> {
  profilesP ??= (async () => {
    const to = new Date(), from = new Date(Date.now() - days * 86400_000);
    const d = (x: Date) => x.toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
    const res = await fetch(`${API}/profiles-app/api/profiles/export?format=zip&regions=DE-BY,AT-02,AT-03,AT-04,AT-05,AT-06,AT-07,AT-08,IT-32-BZ,IT-32-TN&dateFrom=${d(from)}&dateTo=${d(to)}`);
    if (!res.ok) throw new Error(`Schneeprofile nicht verfügbar (HTTP ${res.status})`);
    const { unzipSync, strFromU8 } = await import('fflate'); // only needed for the snow profile layer
    const files = unzipSync(new Uint8Array(await res.arrayBuffer()), { filter: (f) => f.name.endsWith('.xml') });
    return Object.values(files).map((u) => parseProfile(strFromU8(u))).filter((p): p is SnowProfile => !!p && isOpenProfile(p.source)).sort((a, b) => b.time.localeCompare(a.time));
  })().catch((e) => { profilesP = null; throw e; });
  return profilesP;
}

// ---------- Display texts ----------
export const SIZE_DE: Record<string, string> = { small: 'klein', medium: 'mittel', large: 'groß', very_large: 'sehr groß', extreme: 'extrem' };
export const TYPE_DE: Record<string, string> = { slab: 'Schneebrett', loose: 'Lockerschnee', glide: 'Gleitschnee' };
export const TRIGGER_DE: Record<string, string> = { person: 'Personenauslösung', natural: 'spontan', explosive: 'Sprengung', unknown: 'unbekannt' };
export const ACTIVITY_DE: Record<string, string> = { Freeriding: 'Variantenfahren', Touring: 'Skitour', OffPiste: 'Variantenfahren', Other: 'Sonstiges', Skitouring: 'Skitour', Hiking: 'Wandern', Snowshoeing: 'Schneeschuh', Mountaineering: 'Bergsteigen', Climbing: 'Klettern', OnPiste: 'Piste' };
export const GRAIN_DE: Record<string, string> = {
  PP: 'Neuschnee', DF: 'filzig', RG: 'rundkörnig', FC: 'kantig', FCxr: 'kantig', DH: 'Becherkristalle', SH: 'Oberflächenreif', MF: 'Schmelzform', MFcr: 'Schmelzkruste', IF: 'Eislamelle', PPgp: 'Graupel',
};
/** Hand hardness → index 1 (fist) … 6 (ice), intermediate steps like "1F-P" as the mean. */
export function hardnessIndex(h?: string): number {
  const map: Record<string, number> = { F: 1, '4F': 2, '1F': 3, P: 4, K: 5, I: 6 };
  if (!h) return 1;
  const parts = h.split('-').map((x) => map[x.replace(/[+-]$/, '')]).filter((x) => x != null);
  return parts.length ? parts.reduce((a, b) => a + b, 0) / parts.length : 1;
}
/** Weak layers (for colouring): faceted, depth hoar, surface hoar. */
export const isWeak = (g?: string) => !!g && /^(FC|DH|SH)/.test(g);
