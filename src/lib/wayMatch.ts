// Way codes (lib/ways.ts) for routes that have none: recorded tracks and imported GPX files.
//
// The track is matched against the ways of the vector base map (OpenMapTiles `transportation`: class, subclass,
// surface paved/unpaved) and, where present, the bundled piste lines (piste:type). Each section takes the way whose
// line runs nearest to it in the same direction; sections farther than MAX_DIST from every way count as "off"
// (no way: open terrain or a GPS gap). Short flickers at junctions are smoothed away. No SAC scale in the base map,
// so paths stay "Wanderweg" without a difficulty.

import type { TrackPoint } from './geo';
import { code, Way, Surf, Piste, OFF, wayOf } from './ways';

/** A line in lon/lat with its way code (or piste type for piste lines). */
export interface MatchLine { c: number; coords: [number, number][] }

const MAX_DIST = 20; // m: GPS error plus the base map's generalisation
const PISTE_DIST = 15;
const TURN_PENALTY = 14; // m added for a way at right angles to the section
const MIN_RUN = 30; // m: shorter runs between two equal neighbours are junction noise

const MAJOR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);
const FOOT = new Set(['footway', 'cycleway', 'bridleway', 'corridor', 'platform']);

/** Way code from OpenMapTiles transportation properties; null for lines nobody walks on (rail, lifts, ferries). */
export function codeFromOmt(p: Record<string, unknown>): number | null {
  const cls = String(p.class ?? ''), sub = String(p.subclass ?? ''), sf = String(p.surface ?? '');
  let way: Way;
  if (MAJOR.has(cls)) way = Way.MajorRoad;
  else if (cls === 'minor' || cls === 'service' || cls === 'busway') way = Way.MinorRoad;
  else if (cls === 'track') way = Way.Track;
  else if (cls === 'path') {
    if (sub === 'steps') way = Way.Steps;
    else if (sub === 'pedestrian') way = Way.Pedestrian;
    else if (sub === 'via_ferrata') way = Way.ViaFerrata;
    else if (FOOT.has(sub)) way = Way.FootCycle;
    else way = Way.Path;
  } else return null;
  // OpenMapTiles only says paved/unpaved; the finer class follows the way type and is marked as derived
  let surf: Surf;
  let guess = true;
  if (sf === 'paved') { surf = Surf.Paved; guess = false; }
  else if (sf === 'unpaved') surf = way === Way.Track ? Surf.Gravel : Surf.Natural;
  else if (way === Way.MajorRoad || way === Way.MinorRoad || way === Way.Pedestrian) surf = Surf.Paved;
  else if (way === Way.Path) surf = Surf.Natural;
  else { surf = Surf.Unknown; guess = false; }
  return code(way, surf, Piste.None, guess);
}

const PISTES: Record<string, Piste> = { hike: Piste.Hike, hiking: Piste.Hike, sled: Piste.Sled, sleigh: Piste.Sleigh, nordic: Piste.Nordic, downhill: Piste.Downhill, skitour: Piste.Skitour };
export const pisteFromType = (t: unknown): Piste => PISTES[String(t)] ?? Piste.None;

// ---------- Geometry in a local metric frame ----------
type Seg = { ax: number; ay: number; bx: number; by: number; c: number };
const CELL = 40;

function index(lines: MatchLine[], toXY: (lon: number, lat: number) => [number, number]) {
  const cells = new Map<number, Seg[]>();
  const key = (cx: number, cy: number) => cx * 100003 + cy;
  for (const l of lines) {
    for (let i = 1; i < l.coords.length; i++) {
      const [ax, ay] = toXY(l.coords[i - 1][0], l.coords[i - 1][1]), [bx, by] = toXY(l.coords[i][0], l.coords[i][1]);
      const s: Seg = { ax, ay, bx, by, c: l.c };
      for (let cx = Math.floor(Math.min(ax, bx) / CELL); cx <= Math.floor(Math.max(ax, bx) / CELL); cx++)
        for (let cy = Math.floor(Math.min(ay, by) / CELL); cy <= Math.floor(Math.max(ay, by) / CELL); cy++) {
          const k = key(cx, cy); const a = cells.get(k); if (a) a.push(s); else cells.set(k, [s]);
        }
    }
  }
  /** Best line for a section from (x0,y0) to (x1,y1): nearest to its middle, penalised when crossing at an angle. */
  return (x0: number, y0: number, x1: number, y1: number, max: number): { c: number; d: number } | null => {
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    const len = Math.hypot(x1 - x0, y1 - y0);
    let best: { c: number; d: number } | null = null;
    const seen = new Set<Seg>();
    for (let cx = Math.floor((mx - max) / CELL); cx <= Math.floor((mx + max) / CELL); cx++)
      for (let cy = Math.floor((my - max) / CELL); cy <= Math.floor((my + max) / CELL); cy++) {
        for (const s of cells.get(key(cx, cy)) ?? []) {
          if (seen.has(s)) continue;
          seen.add(s);
          const dx = s.bx - s.ax, dy = s.by - s.ay, l2 = dx * dx + dy * dy;
          const t = l2 ? Math.max(0, Math.min(1, ((mx - s.ax) * dx + (my - s.ay) * dy) / l2)) : 0;
          const d = Math.hypot(s.ax + t * dx - mx, s.ay + t * dy - my);
          if (d > max) continue;
          // direction: a way crossing the section is a junction, not the way walked on (sections < 3 m have no reliable heading)
          const cos = len >= 3 && l2 ? Math.abs(((x1 - x0) * dx + (y1 - y0) * dy) / (len * Math.sqrt(l2))) : 1;
          const score = d + TURN_PENALTY * (1 - cos);
          if (!best || score < best.d) best = { c: s.c, d: score };
        }
      }
    return best && best.d <= max + TURN_PENALTY / 2 ? best : null;
  };
}

/**
 * Codes per point (code of the section ending there, the first repeats the second) for a track without codes.
 * `ways` carry codes from codeFromOmt, `pistes` carry a Piste value as `c`.
 */
export function matchCodes(pts: TrackPoint[], ways: MatchLine[], pistes: MatchLine[] = []): number[] {
  if (pts.length < 2) return pts.map(() => OFF);
  const lat0 = pts.reduce((a, p) => a + p.lat, 0) / pts.length, lon0 = pts[0].lon;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180), ky = 110570;
  const toXY = (lon: number, lat: number): [number, number] => [(lon - lon0) * kx, (lat - lat0) * ky];
  const nearWay = index(ways, toXY), nearPiste = index(pistes, toXY);
  const xy = pts.map((p) => toXY(p.lon, p.lat));
  const out = new Array<number>(pts.length);
  for (let k = 1; k < pts.length; k++) {
    const [x0, y0] = xy[k - 1], [x1, y1] = xy[k];
    const w = nearWay(x0, y0, x1, y1, MAX_DIST);
    const pi = pistes.length ? nearPiste(x0, y0, x1, y1, PISTE_DIST) : null;
    let c = w ? w.c : OFF;
    // Winter trails mostly lie on a road or track (same line). Pistes, cross-country tracks and sled runs often run
    // next to a road: they only count where the track is at least as close to them as to any way.
    if (pi && pi.c !== Piste.None && (pi.c === Piste.Hike || !w || pi.d <= w.d)) {
      // a piste without a way below it (e.g. a groomed winter trail over meadows) still is a way to walk on
      if (wayOf(c) === Way.Off) c = code(Way.Path, Surf.Unknown);
      c = (c & ~(7 << 7)) | (pi.c << 7);
    }
    out[k] = c;
  }
  out[0] = out[1];
  return smooth(out, xy);
}

/** Removes runs shorter than MIN_RUN between two runs of the same code (junctions, GPS jitter between parallel ways). */
function smooth(codes: number[], xy: [number, number][]): number[] {
  const runs: { c: number; from: number; to: number; len: number }[] = [];
  for (let k = 1; k < codes.length; k++) {
    const d = Math.hypot(xy[k][0] - xy[k - 1][0], xy[k][1] - xy[k - 1][1]);
    const last = runs[runs.length - 1];
    if (last && last.c === codes[k]) { last.to = k; last.len += d; } else runs.push({ c: codes[k], from: k, to: k, len: d });
  }
  const out = [...codes];
  for (let i = 1; i < runs.length - 1; i++) {
    const r = runs[i];
    if (r.len < MIN_RUN && runs[i - 1].c === runs[i + 1].c) for (let k = r.from; k <= r.to; k++) out[k] = runs[i - 1].c;
  }
  out[0] = out[1];
  return out;
}
