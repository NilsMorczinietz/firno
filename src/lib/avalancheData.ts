// Avalanche protection structures and known avalanche terrain as static data ("Lawinenverbauungen & Lawinenstriche").
// Shared by the data scripts (scripts/fetch-avalanche-*.mjs, run with Node's type stripping – so this module must not
// import anything and only use erasable TypeScript) and the app (map layer, route check, inspect card).
//
// Safety stance: a structure never makes a slope safer in firno's eyes. Supporting structures (snow bridges, rakes,
// nets) stand in the release zones of known avalanche paths that threaten settlements and roads below; they are designed
// for those, not for people on the slope. In big snow years they fill up, slopes between and above them still release,
// and the structures themselves are a fall and injury hazard. So they only ever add warnings.
//
// Storage: public/data/avalanche/index.json lists, per 0.5° cell, which sources have a file there;
// public/data/avalanche/{source}/{cx}_{cy}.json holds a FeatureCollection with compact properties (AvProps).

export type AvKind =
  | 'support' // supporting structures in the release zone: snow bridges, rakes, nets (Stützverbau)
  | 'dam' // deflecting / catching dams and mounds in the track or runout
  | 'shed' // avalanche galleries over roads and railways
  | 'blast' // fixed installations for artificial release (Gazex, Avalhex, Catex …)
  | 'hazard' // avalanche hazard spot mapped in OpenStreetMap (hazard=avalanche)
  | 'path' // known avalanche path / catchment from an official register
  | 'zone' // official hazard zone (red / yellow …)
  | 'event'; // documented avalanche event

/** Compact feature properties as stored in the cell files. */
export interface AvProps {
  /** stable id, unique per source (deduplicates features stored in several cells) */
  i: string;
  k: AvKind;
  /** variant: support → 'net' | 'wood' | 'steel' | ''; zone → 'red' | 'yellow' | 'blue' …; event → year */
  v?: string;
  /** name, if known */
  n?: string;
  /** source id (see index.json „sources“) */
  s: string;
  /** free extra info, already German (e.g. official classification) */
  x?: string;
}
export type AvGeometry = GeoJSON.Point | GeoJSON.LineString | GeoJSON.MultiLineString | GeoJSON.Polygon | GeoJSON.MultiPolygon;
export interface AvFeature { type: 'Feature'; properties: AvProps; geometry: AvGeometry }

export interface AvSource { label: string; attribution: string; url: string; license: string; generated: string; count: number }
export interface AvIndex { v: 1; cell: number; generated: string; sources: Record<string, AvSource>; cells: Record<string, string[]> }

/** Cell size of the data files in degrees. */
export const AV_CELL = 0.25;
export const cellKey = (cx: number, cy: number) => `${cx}_${cy}`;
export const cellOf = (lon: number, lat: number): [number, number] => [Math.floor(lon / AV_CELL), Math.floor(lat / AV_CELL)];
/** Keys of all cells touching a lon/lat box (west, south, east, north). */
export function cellsIn(w: number, s: number, e: number, n: number): string[] {
  const [x0, y0] = cellOf(w, s), [x1, y1] = cellOf(e, n);
  const out: string[] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push(cellKey(x, y));
  return out;
}

// ---------- OpenStreetMap tags → kind ----------

const BLAST = new Set(['gazex', 'gasex', 'catex', 'gas_ignition', 'avalhex', 'casex', 'blaster', 'daisybell', 'wyssen', 'avalanche_tower', 'blasting']);
const DAM = new Set(['dam', 'avalanche_dam', 'mound', 'berm', 'wall', 'deflection', 'deflector', 'deflecting_dam', 'catching_dam', 'retarding', 'retaining_dam', 'braking_mound', 'earth_mound', 'wedge', 'splitting_wedge']);
const SHED = new Set(['shed', 'gallery', 'avalanche_gallery']);
/** Values that are not about avalanches (rockfall nets) or not a structure in the terrain (gas tanks of blasting systems). */
const NOT_AVALANCHE = new Set(['rockfall', 'gasex_storage', 'no']);

/** Classifies an OpenStreetMap element. Null = not an avalanche structure (or dismantled). */
/** Name or description says what a generically tagged object is for (barrier=fence "Lawinenverbauung", man_made=embankment
 *  "Lawinenschutzdamm", aerialway=goods "Lawinensprenglift", tunnel=yes "Lawinengalerie", Italian "paravalanghe"). */
const NAMED_SUPPORT = /lawinen(?:verbau|stütz|schutz(?:zaun|verbau)?\b)|schneebrücke|schneenetz|stützverbau|avalanche (?:protection|defen[cs]e)|paravalanghe/i;
const NAMED_DAM = /lawinen(?:schutz)?(?:damm|wall|mauer|hügel|keil)|(?:sperr|auffang|ablenk|brems)damm.*lawine|bremshöcker|avalanche (?:dam|wall)|vallo paravalanghe|digue pare-avalanche/i;
const NAMED_SHED = /lawinen(?:schutz)?galerie|lawinenschutz der|galleria paravalanghe|paravalanche/i;
const NAMED_BLAST = /lawinen.?spreng|sprengseilbahn|sprenglift/i;

export function classifyOsm(t: Record<string, string | undefined>): { k: AvKind; v: string } | null {
  if (t['demolished:man_made'] || t['removed:man_made'] || t['razed:man_made']) return null;
  const named = `${t.name ?? ''} ${t.description ?? ''}`;
  if (named.trim() && !t.man_made?.startsWith('avalanche') && !t.avalanche_protection && t.barrier !== 'avalanche_protection') {
    if (t.aerialway && NAMED_BLAST.test(named)) return { k: 'blast', v: 'cable' };
    if ((t.tunnel === 'yes' || t.tunnel === 'building_passage' || t.covered === 'yes') && NAMED_SHED.test(named)) return { k: 'shed', v: '' };
    if ((t.man_made === 'embankment' || t.man_made === 'dyke' || t.embankment === 'yes' || t.barrier === 'wall' || t.barrier === 'retaining_wall') && NAMED_DAM.test(named)) return { k: 'dam', v: '' };
    if (t.barrier === 'fence' && NAMED_SUPPORT.test(named)) return { k: 'support', v: /holz|wood/i.test(`${named} ${t.material ?? ''}`) ? 'wood' : '' };
  }
  const ap = (t.avalanche_protection ?? '').trim().toLowerCase();
  if (NOT_AVALANCHE.has(ap)) return null;
  if (t.tunnel === 'avalanche_protector' || SHED.has(ap) || t.man_made === 'avalanche_protector' || t.barrier === 'avalanche_protector') return { k: 'shed', v: '' };
  if (BLAST.has(ap) || t.man_made === 'gazex' || t.utility === 'snow_avalanche_control' || t['tower:type'] === 'avalanche_blasting_mast' || t.aerialway === 'avalanche') {
    return { k: 'blast', v: ap === 'gas_ignition' ? 'gazex' : ap && BLAST.has(ap) ? ap : t.aerialway === 'avalanche' ? 'cable' : 'gazex' };
  }
  // dams, walls and other barriers in the runout zone (various taggings in use)
  if (DAM.has(ap) || t.natural === 'avalanche_dam' || t.embankment === 'avalanche_dam' || t.dam === 'avalanche' || t.man_made === 'avalanche_dam'
    || ['avalanche_dam', 'avalanche_barrier', 'avalanche_stop'].includes(t.barrier ?? '') || t.man_made === 'avalanche_barrier' || /^avalanche_(barrier|protection)$/.test(t.wall ?? '')) return { k: 'dam', v: '' };
  // avalanche fences (common in Bavaria: barrier=fence + fence=avalanche) are supporting structures (snow rakes/bridges)
  const fence = t.fence === 'avalanche' || t['fence:function'] === 'avalanche' || t.fence_function === 'avalanche' || /^avalanche/.test(t.fence_type ?? '');
  const support = fence || t.man_made === 'avalanche_protection' || t.man_made === 'snow_net' || t.barrier === 'avalanche_protection' || t.barrier === 'avalanche_defence' || !!ap;
  if (support) {
    const mat = (t.material ?? '').toLowerCase();
    const v = ap === 'snow_net' || t.man_made === 'snow_net' ? 'net' : /wood|timber|holz/.test(mat) ? 'wood' : /steel|metal|iron|stahl/.test(mat) || ap === 'metal' ? 'steel' : '';
    return { k: 'support', v };
  }
  if (/(^|[;,]\s*)avalanche($|[;,])/.test(t.hazard ?? '')) return { k: 'hazard', v: '' };
  return null;
}

// ---------- Texts (UI) ----------

export const AV_LABEL: Record<AvKind, string> = {
  support: 'Lawinenverbauung',
  dam: 'Lawinendamm',
  shed: 'Lawinengalerie',
  blast: 'Lawinensprenganlage',
  hazard: 'Lawinengefahrenstelle',
  path: 'Bekannter Lawinenstrich',
  zone: 'Lawinen-Gefahrenzone',
  event: 'Dokumentierte Lawine',
};
export function avTitle(p: Pick<AvProps, 'k' | 'v'>): string {
  if (p.k === 'support') {
    switch (p.v) {
      case 'net': return 'Schneenetze (Lawinenverbauung)';
      case 'wood': return 'Stützverbau aus Holz (Lawinenverbauung)';
      case 'steel': return 'Stützverbau aus Stahl (Lawinenverbauung)';
      case 'drift': return 'Verwehungsverbau (Schneezäune)';
      case 'protect': return 'Schutzverbauung (Lawinen- oder Steinschlagschutz)';
      default: return 'Lawinenverbauung (Stützverbau)';
    }
  }
  if (p.k === 'zone') return p.v === 'red' ? 'Rote Lawinen-Gefahrenzone' : p.v === 'yellow' ? 'Gelbe Lawinen-Gefahrenzone' : p.v === 'blue' ? 'Blaue Lawinen-Gefahrenzone' : AV_LABEL.zone;
  if (p.k === 'blast' && p.v === 'cable') return 'Sprengseilbahn (Lawinensprengung)';
  if (p.k === 'blast') return p.v && p.v !== 'gazex' ? `Lawinensprenganlage (${p.v[0].toUpperCase()}${p.v.slice(1)})` : 'Lawinensprenganlage (Gazex o. ä.)';
  return AV_LABEL[p.k];
}
/** What the object means for someone on skis or snowshoes (variant-specific where it matters). */
export function avText(p: Pick<AvProps, 'k' | 'v'>): string {
  if (p.k === 'support' && p.v === 'drift') return 'Schneezäune, Kolktafeln und Düsen lenken den Triebschnee im Anrissgebiet einer bekannten Lawine. Sie zeigen: Hier bilden sich Triebschneeansammlungen, und der Hang darunter ist Lawinengelände.';
  if (p.k === 'support' && p.v === 'protect') return 'Schutzbauwerk gegen Lawinen oder Steinschlag (die Landesvermessung unterscheidet nicht). Beides heißt: gefährliches Gelände darüber. Liegt es hoch und in steilen Hängen, ist es meist Lawinenverbau. Dann gilt: Anrissgebiet einer bekannten Lawine, nicht betreten, nicht queren.';
  return AV_TEXT[p.k];
}
/** What the object means for someone on skis or snowshoes. */
export const AV_TEXT: Record<AvKind, string> = {
  support: 'Steht im Anrissgebiet einer bekannten Lawine und schützt Siedlungen oder Straßen darunter, nicht dich. Bei viel Schnee füllen sich die Werke, zwischen, neben und über ihnen kann es weiter anbrechen. Dazu Absturz- und Verletzungsgefahr an eingeschneiten Trägern und Netzen. Nicht betreten, nicht queren.',
  dam: 'Liegt in der Sturzbahn oder im Auslauf einer bekannten Lawine. Der Damm zeigt: Lawinen kommen bis hierher.',
  shed: 'Straße oder Bahn quert hier eine bekannte Lawinenbahn. Hang darüber und Bereich neben der Galerie sind Lawinengelände.',
  blast: 'Hier werden Lawinen gezielt künstlich ausgelöst (meist frühmorgens nach Neuschnee). Der Hang darunter ist ein bekanntes Anrissgebiet. Sperren und Warnleuchten beachten.',
  hazard: 'In OpenStreetMap als Lawinengefahrenstelle eingetragen.',
  path: 'Amtlich erfasstes Lawineneinzugsgebiet: Hier gehen erfahrungsgemäß Lawinen ab, die bis ins Tal reichen können.',
  zone: 'Amtliche Gefahrenzone: Hier können Lawinen Gebäude erreichen. Für Tourengeher heißt das: bekannte Lawinenbahn oder Auslauf.',
  event: 'Hier ist eine Lawine dokumentiert. Lawinen gehen oft immer wieder an denselben Stellen ab.',
};

// ---------- Geometry ----------

/** Local metric projection around a latitude (good to a few metres over a few km). */
export function metricScale(lat: number): { kx: number; ky: number } {
  return { kx: 111320 * Math.cos((lat * Math.PI) / 180), ky: 110570 };
}

function segDist2(px: number, py: number, ax: number, ay: number, bx: number, by: number): { d2: number; x: number; y: number } {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  const x = ax + t * dx, y = ay + t * dy;
  return { d2: (x - px) ** 2 + (y - py) ** 2, x, y };
}

function inRing(x: number, y: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance in metres from a point to a feature (0 inside polygons) and the closest point of the feature. */
export function distanceTo(lon: number, lat: number, g: AvGeometry): { d: number; lon: number; lat: number } {
  const { kx, ky } = metricScale(lat);
  const px = lon * kx, py = lat * ky;
  let best = { d2: Infinity, x: px, y: py };
  const line = (l: number[][]) => {
    if (l.length === 1) { const d2 = (l[0][0] * kx - px) ** 2 + (l[0][1] * ky - py) ** 2; if (d2 < best.d2) best = { d2, x: l[0][0] * kx, y: l[0][1] * ky }; return; }
    for (let i = 1; i < l.length; i++) {
      const r = segDist2(px, py, l[i - 1][0] * kx, l[i - 1][1] * ky, l[i][0] * kx, l[i][1] * ky);
      if (r.d2 < best.d2) best = r;
    }
  };
  const poly = (rings: number[][][]) => {
    if (rings.length && inRing(lon, lat, rings[0]) && !rings.slice(1).some((h) => inRing(lon, lat, h))) { best = { d2: 0, x: px, y: py }; return true; }
    rings.forEach(line);
    return false;
  };
  switch (g.type) {
    case 'Point': line([g.coordinates]); break;
    case 'LineString': line(g.coordinates); break;
    case 'MultiLineString': g.coordinates.forEach(line); break;
    case 'Polygon': poly(g.coordinates); break;
    case 'MultiPolygon': for (const p of g.coordinates) if (poly(p)) break; break;
  }
  return { d: Math.sqrt(best.d2), lon: best.x / kx, lat: best.y / ky };
}

/** Bounding box (west, south, east, north) of a geometry. */
export function bboxOf(g: AvGeometry): [number, number, number, number] {
  let w = 180, s = 90, e = -180, n = -90;
  const walk = (c: unknown): void => {
    if (typeof (c as number[])[0] === 'number') { const [x, y] = c as number[]; if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; return; }
    (c as unknown[]).forEach(walk);
  };
  walk(g.coordinates);
  return [w, s, e, n];
}

// ---------- Route check ----------

/** How close a kind counts as "on the route" and as "near the route" (metres). Polygons: inside = 0 m. */
export const AV_RADIUS: Record<AvKind, { on: number; near: number }> = {
  support: { on: 40, near: 250 },
  dam: { on: 30, near: 150 },
  shed: { on: 40, near: 150 },
  blast: { on: 150, near: 400 },
  hazard: { on: 40, near: 150 },
  path: { on: 0, near: 0 },
  zone: { on: 0, near: 0 },
  event: { on: 80, near: 250 },
};

export interface AvHit {
  k: AvKind;
  /** feature ids involved (for highlighting) */
  ids: string[];
  /** strongest variant / name / source of the involved features */
  v: string; n: string; s: string; x: string;
  /** route distance of the section (m) */
  from: number; to: number;
  /** smallest distance route ↔ feature (m) and where on the feature that is */
  dist: number; at: { lat: number; lon: number };
  /** route point closest to the feature */
  near: { lat: number; lon: number; d: number; ele: number | null };
  /** "on" = within AV_RADIUS.on, else "near" */
  on: boolean;
  path: { lat: number; lon: number }[];
}

/** Sections of a route near avalanche structures / known avalanche terrain. `samples` must be ordered by `d`
 *  (≈ every 25 m). Sections of the same kind closer than `gap` metres along the route are merged. */
export function avalancheAlong(samples: { lat: number; lon: number; d: number; ele?: number | null }[], feats: AvFeature[], gap = 100): AvHit[] {
  if (!samples.length || !feats.length) return [];
  let w = 180, s = 90, e = -180, n = -90;
  for (const q of samples) { if (q.lon < w) w = q.lon; if (q.lon > e) e = q.lon; if (q.lat < s) s = q.lat; if (q.lat > n) n = q.lat; }
  const { kx, ky } = metricScale((s + n) / 2);
  const maxNear = Math.max(...Object.values(AV_RADIUS).map((r) => r.near), 1);
  const padX = maxNear / kx, padY = maxNear / ky;
  // features whose bbox comes near the route at all
  const cand = feats.map((f) => ({ f, b: bboxOf(f.geometry) }))
    .filter(({ b }) => b[2] >= w - padX && b[0] <= e + padX && b[3] >= s - padY && b[1] <= n + padY);
  if (!cand.length) return [];
  const out: AvHit[] = [];
  const open = new Map<AvKind, AvHit>();
  for (const q of samples) {
    // closest feature per kind at this route point
    const best = new Map<AvKind, { f: AvFeature; d: number; lon: number; lat: number }>();
    for (const { f, b } of cand) {
      const r = AV_RADIUS[f.properties.k];
      const lim = r.near;
      if (q.lon < b[0] - lim / kx || q.lon > b[2] + lim / kx || q.lat < b[1] - lim / ky || q.lat > b[3] + lim / ky) continue;
      const hit = distanceTo(q.lon, q.lat, f.geometry);
      if (hit.d > lim) continue;
      const cur = best.get(f.properties.k);
      if (!cur || hit.d < cur.d) best.set(f.properties.k, { f, ...hit });
    }
    for (const [k, b] of best) {
      const on = b.d <= AV_RADIUS[k].on;
      const h = open.get(k);
      if (h && q.d - h.to <= gap) {
        h.to = q.d; h.path.push({ lat: q.lat, lon: q.lon });
        if (!h.ids.includes(b.f.properties.i)) h.ids.push(b.f.properties.i);
        if (!h.n && b.f.properties.n) h.n = b.f.properties.n;
        if (on) h.on = true;
        if (b.d < h.dist) { h.dist = b.d; h.at = { lat: b.lat, lon: b.lon }; h.near = { lat: q.lat, lon: q.lon, d: q.d, ele: q.ele ?? null }; h.v = b.f.properties.v ?? h.v; h.s = b.f.properties.s; h.x = b.f.properties.x ?? h.x; }
      } else {
        if (h) out.push(h);
        const p = b.f.properties;
        open.set(k, { k, ids: [p.i], v: p.v ?? '', n: p.n ?? '', s: p.s, x: p.x ?? '', from: q.d, to: q.d, dist: b.d, at: { lat: b.lat, lon: b.lon }, near: { lat: q.lat, lon: q.lon, d: q.d, ele: q.ele ?? null }, on, path: [{ lat: q.lat, lon: q.lon }] });
      }
    }
    // close sections of kinds that are no longer near (after the merge gap)
    for (const [k, h] of open) if (!best.has(k) && q.d - h.to > gap) { out.push(h); open.delete(k); }
  }
  out.push(...open.values());
  return out.sort((p, q) => p.from - q.from);
}

/** Where a structure lies relative to the route, from the elevation difference (structure minus route, metres). */
export function relativeHeight(dz: number | null): 'above' | 'level' | 'below' | null {
  if (dz == null || !Number.isFinite(dz)) return null;
  return dz >= 25 ? 'above' : dz <= -25 ? 'below' : 'level';
}

// ---------- Modelled runout vs. official avalanche paths ----------

/** Short source names for notes in the place info. */
export const AV_SOURCE_SHORT: Record<string, string> = { lfu: 'LfU Bayern', wlv: 'WLV', bz: 'Lawinenkataster Südtirol' };

/**
 * Where does the official avalanche path on the line release cell → spot end, if the spot itself lies outside it?
 * Walks the straight line from the modelled release cell to the spot and looks for an official path or hazard zone
 * (polygon) that the line enters in its first 40 % (i.e. the same avalanche track, not a neighbouring path that
 * merely crosses it). Returns how far before the spot the last such path ends, or null if the spot is inside one,
 * no path follows the line or the gap is under `minGap` metres. Pure context: absence of a mapped path never
 * means safe, so callers must not use this to lower a warning.
 */
export function officialPathEnd(src: { lat: number; lon: number }, spot: { lat: number; lon: number }, feats: AvFeature[], minGap = 100):
  { gap: number; n: string; s: string } | null {
  const polys = feats.filter((f) => (f.properties.k === 'path' || f.properties.k === 'zone') && (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon'));
  if (!polys.length) return null;
  const { kx, ky } = metricScale((src.lat + spot.lat) / 2);
  const len = Math.hypot((spot.lon - src.lon) * kx, (spot.lat - src.lat) * ky);
  if (len < minGap) return null;
  const steps = Math.max(2, Math.ceil(len / 20));
  let best: { gap: number; n: string; s: string } | null = null;
  for (const f of polys) {
    const b = bboxOf(f.geometry);
    let first = -1, last = -1;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps, lon = src.lon + (spot.lon - src.lon) * t, lat = src.lat + (spot.lat - src.lat) * t;
      if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) continue;
      if (distanceTo(lon, lat, f.geometry).d === 0) { if (first < 0) first = k; last = k; }
    }
    if (last === steps) return null; // the spot lies inside an official path or zone of this track
    if (first < 0 || first / steps > 0.4) continue;
    const gap = Math.round(len * (1 - last / steps));
    if (!best || gap < best.gap) best = { gap, n: f.properties.n ?? '', s: f.properties.s };
  }
  return best && best.gap >= minGap ? best : null;
}
