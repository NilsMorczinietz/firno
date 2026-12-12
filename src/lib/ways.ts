// Way type, surface and winter state of a route, per section, from OpenStreetMap tags (as BRouter reports them).
//
// Every track point may carry `w`: a compact code of the section that ENDS at this point (previous point → this
// point). The first point repeats the code of the first section. Planned legs get it from BRouter's WayTags,
// straight legs are "off" (no path); imported GPX files have none ("unknown").
//
//   code = way (bits 0–3) | surface << 4 (bits 4–6) | piste << 7 (bits 7–9) | SURF_GUESS (bit 10)
//
// The winter state is an expectation from the kind of way, never a report: whether a road is cleared or a trail
// broken today is not in any open data. Texts say so.

import type { TrackPoint } from './geo';

export const Way = { Unknown: 0, MajorRoad: 1, MinorRoad: 2, Pedestrian: 3, Track: 4, FootCycle: 5, Path: 6, Mountain: 7, Alpine: 8, Steps: 9, ViaFerrata: 10, Off: 11, Other: 12 } as const;
export type Way = (typeof Way)[keyof typeof Way];
export const Surf = { Unknown: 0, Paved: 1, Sett: 2, Gravel: 3, Natural: 4, Rock: 5, WoodMetal: 6 } as const;
export type Surf = (typeof Surf)[keyof typeof Surf];
export const Piste = { None: 0, Hike: 1, Marked: 2, Sled: 3, Nordic: 4, Downhill: 5, Skitour: 6, Sleigh: 7 } as const;
export type Piste = (typeof Piste)[keyof typeof Piste];
/** Surface derived from the way type (OSM default), not mapped explicitly */
export const SURF_GUESS = 1 << 10;

export const wayOf = (c: number): Way => (c & 15) as Way;
export const surfOf = (c: number): Surf => ((c >> 4) & 7) as Surf;
export const pisteOf = (c: number): Piste => ((c >> 7) & 7) as Piste;
export const code = (way: Way, surf: Surf = Surf.Unknown, piste: Piste = Piste.None, guess = false) => way | (surf << 4) | (piste << 7) | (guess ? SURF_GUESS : 0);
export const OFF = code(Way.Off);

const MAJOR = new Set(['motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link', 'tertiary', 'tertiary_link']);
const MINOR = new Set(['unclassified', 'residential', 'living_street', 'service', 'road', 'busway']);
const SURFACES: Record<string, Surf> = {
  asphalt: Surf.Paved, concrete: Surf.Paved, 'concrete:plates': Surf.Paved, 'concrete:lanes': Surf.Paved, cement: Surf.Paved, paved: Surf.Paved, chipseal: Surf.Paved,
  paving_stones: Surf.Sett, sett: Surf.Sett, cobblestone: Surf.Sett, 'cobblestone:flattened': Surf.Sett, unhewn_cobblestone: Surf.Sett, bricks: Surf.Sett, brick: Surf.Sett, grass_paver: Surf.Sett,
  gravel: Surf.Gravel, fine_gravel: Surf.Gravel, compacted: Surf.Gravel, pebblestone: Surf.Gravel,
  ground: Surf.Natural, dirt: Surf.Natural, earth: Surf.Natural, soil: Surf.Natural, grass: Surf.Natural, mud: Surf.Natural, sand: Surf.Natural, clay: Surf.Natural, unpaved: Surf.Natural, woodchips: Surf.Natural, 'dirt/sand': Surf.Natural,
  rock: Surf.Rock, rocks: Surf.Rock, rocky: Surf.Rock, stone: Surf.Rock,
  wood: Surf.WoodMetal, metal: Surf.WoodMetal,
};

/** Classifies BRouter WayTags ("highway=track surface=gravel tracktype=grade2 …"). */
export function classifyTags(tags: string): number {
  const t: Record<string, string> = {};
  for (const kv of tags.split(' ')) { const i = kv.indexOf('='); if (i > 0) t[kv.slice(0, i)] = kv.slice(i + 1); }
  const hw = t.highway ?? '', sac = t.sac_scale ?? '';
  let way: Way;
  if (!hw) way = t.route === 'ferry' ? Way.Other : t['piste:type'] ? Way.Path : Way.Unknown;
  else if (MAJOR.has(hw)) way = Way.MajorRoad;
  else if (MINOR.has(hw)) way = Way.MinorRoad;
  else if (hw === 'pedestrian') way = Way.Pedestrian;
  else if (hw === 'track') way = Way.Track;
  else if (hw === 'footway' || hw === 'cycleway' || hw === 'bridleway' || hw === 'corridor' || hw === 'platform') way = Way.FootCycle;
  else if (hw === 'steps') way = Way.Steps;
  else if (hw === 'via_ferrata') way = Way.ViaFerrata;
  else if (hw === 'path') way = Way.Path;
  else way = Way.Other;
  // SAC hiking scale: T1 hiking, T2/T3 mountain hiking, T4–T6 alpine (also on tracks/footways it rules the difficulty)
  if (way !== Way.ViaFerrata && way !== Way.Steps) {
    if (/^(alpine_hiking|demanding_alpine_hiking|difficult_alpine_hiking)$/.test(sac)) way = Way.Alpine;
    else if (/^(mountain_hiking|demanding_mountain_hiking)$/.test(sac) && (way === Way.Path || way === Way.FootCycle || way === Way.Track || way === Way.Other)) way = Way.Mountain;
  }
  let surf = SURFACES[t.surface ?? ''] ?? Surf.Unknown;
  let guess = false;
  if (!surf) {
    // OSM defaults: roads are paved; track grades describe the surface; trails are natural ground
    const tt = t.tracktype;
    if (tt === 'grade1') surf = Surf.Paved;
    else if (tt === 'grade2') surf = Surf.Gravel;
    else if (tt === 'grade3' || tt === 'grade4' || tt === 'grade5') surf = Surf.Natural;
    else if (way === Way.MajorRoad || way === Way.MinorRoad || way === Way.Pedestrian) surf = Surf.Paved;
    else if (way === Way.Path || way === Way.Mountain) surf = Surf.Natural;
    guess = surf !== Surf.Unknown;
  }
  // piste:type: BRouter reports values outside its lookup table as "unknown" – in practice nearly always "hike"
  const pt = t['piste:type'] ?? '';
  const piste = pt === 'hiking' || pt === 'hike' ? Piste.Hike : pt === 'unknown' ? Piste.Marked : pt === 'sled' ? Piste.Sled : pt === 'nordic' ? Piste.Nordic
    : pt === 'downhill' ? Piste.Downhill : pt === 'skitour' ? Piste.Skitour : pt === 'sleigh' ? Piste.Sleigh : Piste.None;
  return code(way, surf, piste, guess);
}

/** Codes per coordinate from a BRouter GeoJSON response: `messages` rows end at a coordinate and give the WayTags of
 *  everything since the previous row. Coordinates without a matching row keep the current code. */
export function codesFromBrouter(coords: number[][], messages: string[][] | undefined): number[] | null {
  if (!messages || messages.length < 2 || coords.length < 2) return null;
  const head = messages[0];
  const iLon = head.indexOf('Longitude'), iLat = head.indexOf('Latitude'), iTags = head.indexOf('WayTags');
  if (iLon < 0 || iLat < 0 || iTags < 0) return null;
  const rows = messages.slice(1).map((r) => ({ lon: Number(r[iLon]), lat: Number(r[iLat]), c: classifyTags(r[iTags] ?? '') }));
  const out = new Array<number>(coords.length);
  let r = 0;
  for (let k = 1; k < coords.length; k++) {
    const row = rows[Math.min(r, rows.length - 1)];
    out[k] = row.c;
    if (r < rows.length && Math.round(coords[k][0] * 1e6) === row.lon && Math.round(coords[k][1] * 1e6) === row.lat) r++;
  }
  out[0] = out[1];
  return out;
}

/** Reverses a point list and moves the codes along (a code belongs to the section ending at its point). */
export function reversePoints<T extends TrackPoint>(pts: T[]): T[] {
  const n = pts.length;
  const out = [...pts].reverse();
  if (!pts.some((p) => p.w != null)) return out;
  return out.map((p, j) => ({ ...p, w: pts[Math.min(n - 1, n - j)]?.w ?? p.w }));
}

/** Run-length encoding for storage: "code*count,code*count" (empty = no codes). */
export function encodeWays(pts: TrackPoint[]): string {
  if (!pts.some((p) => p.w != null)) return '';
  const out: string[] = [];
  let cur = pts[0].w ?? -1, n = 0;
  for (const p of pts) {
    const c = p.w ?? -1;
    if (c === cur) { n++; continue; }
    out.push(`${cur < 0 ? '' : cur}*${n}`); cur = c; n = 1;
  }
  out.push(`${cur < 0 ? '' : cur}*${n}`);
  return out.join(',');
}

export function decodeWays<T extends TrackPoint>(pts: T[], s: string | undefined | null): T[] {
  if (!s) return pts;
  const codes: (number | undefined)[] = [];
  for (const run of s.split(',')) {
    const [c, n] = run.split('*');
    const v = c === '' ? undefined : Number(c);
    for (let i = 0; i < Number(n); i++) codes.push(v);
  }
  if (codes.length !== pts.length) return pts; // geometry changed without the codes: rather none than wrong ones
  return pts.map((p, i) => (codes[i] == null ? p : { ...p, w: codes[i] }));
}

// ---------- Categories for the three views ----------

export type WayDim = 'winter' | 'way' | 'surface';
export interface WayCat { id: string; label: string; color: string; dark: string; help: string; texture?: boolean }

// Validated categorical colours (≤ 4 hues per view + neutral greys; colour-vision checks pass for all pairs)
const C = { blue: ['#257de0', '#338ced'], aqua: ['#00b894', '#00a888'], yellow: ['#f2a600', '#d28e05'], red: ['#ec4647', '#d94a4a'], grey: ['#7b838c', '#8b939c'], off: ['#a7adb4', '#6b737c'], unknown: ['#d5d9dd', '#3a424b'] } as const;
const cat = (id: string, label: string, c: readonly [string, string], help: string, texture = false): WayCat => ({ id, label, color: c[0], dark: c[1], help, texture });

const OFF_CAT = cat('off', 'Ohne Weg (gerade Linie)', C.off, 'Freihand gezeichnet: Gelände ohne Weg. Im Winter Spurarbeit; Steilheit und Lawinengefahr selbst beurteilen.', true);
const UNKNOWN_CAT = cat('unknown', 'Unbekannt', C.unknown, 'Wegart in OpenStreetMap nicht eindeutig, oder keine Wegdaten (importierte GPX-Dateien, Pläne von vor Dezember 2026).');
const UNKNOWN_SURF = cat('unknown', 'Nicht erfasst', C.unknown, 'Belag in OpenStreetMap nicht eingetragen und nicht aus der Wegart ableitbar, häufig bei Forstwegen ohne Ausbaustufe. Auch Abschnitte ohne Wegdaten (GPX-Import).');

export const CATS: Record<WayDim, WayCat[]> = {
  winter: [
    cat('groomed', 'Präpariert', C.aqua, 'In OpenStreetMap als Winterweg eingetragen: Winterwanderweg, Rodelbahn oder Pferdeschlittenweg. Wird gewalzt oder geräumt, nach Neuschnee aber erst nach der Präparierung gut begehbar. Auf Rodelbahnen am Rand gehen, Rodler kommen schnell von oben.'),
    cat('cleared', 'Straße mit Winterdienst', C.grey, 'Öffentliche Straßen werden üblicherweise geräumt und gestreut. Trotzdem oft Schneefahrbahn oder glatt, auf Verkehr achten. Abgelegene Alpstraßen sind im Winter teils gesperrt und nicht geräumt.'),
    cat('open', 'Forst- und Fußweg, Räumung ungewiss', C.yellow, 'Winterdienst ungewiss: Manche Forst- und Fahrwege werden für Holzabfuhr oder Hüttenzufahrt geräumt, andere nur festgetreten oder gar nicht. Fuß- und Radwege im Ort oft geräumt, außerorts meist nicht.'),
    cat('trail', 'Pfad, nicht geräumt', C.blue, 'Sommerwege und Skitourenrouten werden nicht präpariert. Eine Spur gibt es nur, wenn schon jemand gegangen ist; sonst Spurarbeit. Markierungen sind oft eingeschneit, Querungen können lawinengefährdet sein.'),
    cat('piste', 'Piste oder Loipe', C.red, 'Gespurte Loipen nicht zu Fuß betreten. Skipisten nur am Pistenrand aufsteigen, Pistenregeln und Sperrzeiten beachten; bei der Präparierung (Windenseil) besteht Lebensgefahr.'),
    OFF_CAT, UNKNOWN_CAT,
  ],
  way: [
    cat('road', 'Straße', C.grey, 'Straßen mit Autoverkehr, Wohn- und Zufahrtsstraßen, Fußgängerzonen.'),
    cat('track', 'Forst- und Fahrweg', C.yellow, 'Breite Wege für Land- und Forstwirtschaft (OSM highway=track).'),
    cat('path', 'Fuß-, Rad- und Wanderweg', C.aqua, 'Fuß- und Radwege, Wanderwege ohne besondere Anforderungen (SAC T1), Treppen.'),
    cat('mountain', 'Bergweg (T2–T3)', C.red, 'Bergwanderweg nach SAC-Skala T2 bis T3: Trittsicherheit nötig, teils steil und ausgesetzt.'),
    cat('alpine', 'Alpine Route (T4–T6)', C.blue, 'Alpinwanderweg T4 bis T6 oder Klettersteig: Hände nötig, Absturzgefahr. Im Winter Hochtourengelände.'),
    OFF_CAT, UNKNOWN_CAT,
  ],
  surface: [
    cat('paved', 'Asphalt und befestigt', C.grey, 'Asphalt, Beton, Pflaster, auch Holzstege und Brücken.'),
    cat('gravel', 'Schotter, verdichtet', C.yellow, 'Schotter, Kies und verdichtete Deckschicht.'),
    cat('natural', 'Naturboden', C.aqua, 'Erde, Wiese, Waldboden: bei Nässe rutschig, im Frühjahr matschig.'),
    cat('rock', 'Fels, Geröll', C.red, 'Fels und Blockgelände.'),
    OFF_CAT, UNKNOWN_SURF,
  ],
};

/** Finer label of a code within its category (shown as "davon …"). */
export function subLabel(dim: WayDim, c: number): string {
  const w = wayOf(c), s = surfOf(c), p = pisteOf(c);
  if (dim === 'winter') {
    if (p === Piste.Hike) return 'Winterwanderweg';
    if (p === Piste.Marked) return 'Winterweg (Art nicht angegeben)';
    if (p === Piste.Sled) return 'Rodelbahn';
    if (p === Piste.Sleigh) return 'Pferdeschlittenweg';
    if (p === Piste.Nordic) return 'Loipe';
    if (p === Piste.Downhill) return 'Skipiste';
    if (p === Piste.Skitour) return 'Skitourenroute';
  }
  if (dim === 'surface') {
    if (s === Surf.Sett) return 'Pflaster';
    if (s === Surf.WoodMetal) return 'Holz, Metall';
    if (c & SURF_GUESS) return 'aus dem Wegtyp abgeleitet';
    return '';
  }
  switch (w) {
    case Way.MajorRoad: return 'Hauptstraße';
    case Way.MinorRoad: return 'Nebenstraße';
    case Way.Pedestrian: return 'Fußgängerzone';
    case Way.Track: return 'Forstweg';
    case Way.FootCycle: return 'Fuß- oder Radweg';
    case Way.Path: return 'Wanderweg';
    case Way.Mountain: return 'Bergweg (T2–T3)';
    case Way.Alpine: return 'Alpine Route (T4–T6)';
    case Way.Steps: return 'Treppe';
    case Way.ViaFerrata: return 'Klettersteig';
    default: return '';
  }
}

/** Category id of a code in a view. */
export function catOf(dim: WayDim, c: number | undefined): string {
  if (c == null) return 'unknown';
  const w = wayOf(c), s = surfOf(c), p = pisteOf(c);
  if (w === Way.Off) return 'off';
  if (dim === 'winter') {
    if (p === Piste.Hike || p === Piste.Marked || p === Piste.Sled || p === Piste.Sleigh) return 'groomed';
    if (p === Piste.Nordic || p === Piste.Downhill) return 'piste';
    if (p === Piste.Skitour) return 'trail';
    if (w === Way.MajorRoad || w === Way.MinorRoad || w === Way.Pedestrian) return 'cleared';
    if (w === Way.Track || w === Way.FootCycle) return 'open';
    if (w === Way.Path || w === Way.Mountain || w === Way.Alpine || w === Way.Steps || w === Way.ViaFerrata) return 'trail';
    return 'unknown';
  }
  if (dim === 'way') {
    if (w === Way.MajorRoad || w === Way.MinorRoad || w === Way.Pedestrian) return 'road';
    if (w === Way.Track) return 'track';
    if (w === Way.FootCycle || w === Way.Path || w === Way.Steps) return 'path';
    if (w === Way.Mountain) return 'mountain';
    if (w === Way.Alpine || w === Way.ViaFerrata) return 'alpine';
    return 'unknown';
  }
  if (s === Surf.Paved || s === Surf.Sett || s === Surf.WoodMetal) return 'paved';
  if (s === Surf.Gravel) return 'gravel';
  if (s === Surf.Natural) return 'natural';
  if (s === Surf.Rock) return 'rock';
  return 'unknown';
}

export interface WaySpan { from: number; to: number; cat: string }
export interface WayShare { cat: WayCat; dist: number; share: number; subs: { label: string; dist: number }[] }
export interface WaySummary { spans: WaySpan[]; shares: WayShare[]; total: number; known: number }

/** Sections and shares of a route in one view. `cum` = cumulative distance per point (m). */
export function summarize(dim: WayDim, pts: TrackPoint[], cum: number[]): WaySummary {
  const cats = CATS[dim];
  const byId = new Map(cats.map((c) => [c.id, c]));
  const dist = new Map<string, number>();
  const subs = new Map<string, Map<string, number>>();
  const spans: WaySpan[] = [];
  let known = 0;
  for (let k = 1; k < pts.length; k++) {
    const d = cum[k] - cum[k - 1];
    if (!(d > 0)) continue;
    const id = catOf(dim, pts[k].w);
    dist.set(id, (dist.get(id) ?? 0) + d);
    if (id !== 'unknown') known += d;
    const sl = pts[k].w != null ? subLabel(dim, pts[k].w!) : '';
    if (sl) { const m = subs.get(id) ?? new Map<string, number>(); m.set(sl, (m.get(sl) ?? 0) + d); subs.set(id, m); }
    const last = spans[spans.length - 1];
    if (last && last.cat === id && Math.abs(last.to - cum[k - 1]) < 1e-6) last.to = cum[k];
    else spans.push({ from: cum[k - 1], to: cum[k], cat: id });
  }
  const total = cum[cum.length - 1] ?? 0;
  const shares = [...dist].filter(([, d]) => d > 0).map(([id, d]) => {
    const sm = subs.get(id);
    // only worth listing when the category holds more than one kind (or the one kind says more than its name)
    const list = sm ? [...sm].map(([label, dd]) => ({ label, dist: dd })).sort((a, b) => b.dist - a.dist) : [];
    return { cat: byId.get(id)!, dist: d, share: total ? d / total : 0, subs: list.length > 1 || (list.length === 1 && dim !== 'way') ? list : [] };
  }).sort((a, b) => (a.cat.id === 'unknown' ? 1 : b.cat.id === 'unknown' ? -1 : b.dist - a.dist));
  return { spans, shares, total, known };
}

// ---------- Groomed winter hiking trails (public/data/winter-trails.json) ----------

export interface WinterTrails { cover: [number, number, number, number]; lines: number[][] }
interface TrailIndex { cover: [number, number, number, number]; cells: Map<string, number[][]> }
const CELL = 0.01; // ≈ 1 km
const key = (x: number, y: number) => `${Math.floor(x / CELL)}_${Math.floor(y / CELL)}`;

export function indexTrails(t: WinterTrails): TrailIndex {
  const cells = new Map<string, number[][]>();
  for (const l of t.lines) {
    for (let i = 2; i < l.length; i += 2) {
      // segment as [x0, y0, x1, y1] in degrees, registered in every cell its bbox touches
      const s = [l[i - 2] / 1e5, l[i - 1] / 1e5, l[i] / 1e5, l[i + 1] / 1e5];
      for (let cx = Math.floor(Math.min(s[0], s[2]) / CELL); cx <= Math.floor(Math.max(s[0], s[2]) / CELL); cx++)
        for (let cy = Math.floor(Math.min(s[1], s[3]) / CELL); cy <= Math.floor(Math.max(s[1], s[3]) / CELL); cy++) {
          const k = `${cx}_${cy}`; const arr = cells.get(k); if (arr) arr.push(s); else cells.set(k, [s]);
        }
    }
  }
  return { cover: t.cover, cells };
}

/** Distance (m) from a point to the nearest indexed trail segment, if one lies within `max` metres. */
function nearTrail(idx: TrailIndex, lon: number, lat: number, max: number): boolean {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180), ky = 110570;
  const segs = idx.cells.get(key(lon, lat));
  if (!segs) return false;
  for (const [x0, y0, x1, y1] of segs) {
    const ax = (x0 - lon) * kx, ay = (y0 - lat) * ky, bx = (x1 - lon) * kx, by = (y1 - lat) * ky;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    if (Math.hypot(ax + t * dx, ay + t * dy) <= max) return true;
  }
  return false;
}

/** Marks sections that run on a groomed winter hiking trail (both ends and the middle within 12 m). Skipped where
 *  OSM already says sled/nordic/downhill/skitour and on freehand legs. Outside the covered area nothing changes. */
export function markWinterTrails<T extends TrackPoint>(pts: T[], idx: TrailIndex): T[] {
  const [w, s, e, n] = idx.cover;
  const inside = (p: TrackPoint) => p.lon >= w && p.lon <= e && p.lat >= s && p.lat <= n;
  if (!pts.some(inside)) return pts;
  const hit = pts.map((p) => inside(p) && nearTrail(idx, p.lon, p.lat, 12));
  return pts.map((p, k) => {
    if (k === 0 || p.w == null || wayOf(p.w) === Way.Off) return p;
    const pc = pisteOf(p.w);
    if (pc !== Piste.None && pc !== Piste.Marked) return p;
    const a = pts[k - 1], mid = { lon: (a.lon + p.lon) / 2, lat: (a.lat + p.lat) / 2 };
    if (!(hit[k] && hit[k - 1] && nearTrail(idx, mid.lon, mid.lat, 12))) return p;
    return { ...p, w: (p.w & ~(7 << 7)) | (Piste.Hike << 7) };
  }).map((p, k, arr) => (k === 0 && arr.length > 1 ? { ...p, w: arr[1].w ?? p.w } : p));
}
