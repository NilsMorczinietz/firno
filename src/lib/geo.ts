// Geometry helpers (WGS84, metres).

export interface LatLon { lat: number; lon: number }
export interface TrackPoint extends LatLon { ele: number | null; t: number | null; /** way/surface/winter code of the section ending here (src/lib/ways.ts) */ w?: number }
export type BBox = [number, number, number, number]; // [west, south, east, north]

const R = 6371008.8;
const rad = Math.PI / 180;

export function haversine(a: LatLon, b: LatLon): number {
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function bboxOf(points: LatLon[]): BBox {
  let w = 180, s = 90, e = -180, n = -90;
  for (const p of points) {
    if (p.lon < w) w = p.lon;
    if (p.lon > e) e = p.lon;
    if (p.lat < s) s = p.lat;
    if (p.lat > n) n = p.lat;
  }
  return [w, s, e, n];
}

export function cumulativeDistance(points: LatLon[]): number[] {
  const out = new Array<number>(points.length);
  let d = 0;
  for (let i = 0; i < points.length; i++) {
    if (i > 0) d += haversine(points[i - 1], points[i]);
    out[i] = d;
  }
  return out;
}

/** Douglas-Peucker in a local projection (tolerance in metres). Returns indices. */
export function simplifyIndices(points: LatLon[], tolerance: number): number[] {
  const n = points.length;
  if (n <= 2) return points.map((_, i) => i);
  const lat0 = points[0].lat * rad;
  const kx = R * rad * Math.cos(lat0);
  const ky = R * rad;
  const xs = points.map((p) => p.lon * kx);
  const ys = points.map((p) => p.lat * ky);
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  const tol2 = tolerance * tolerance;
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let maxD = 0, idx = -1;
    const dx = xs[b] - xs[a], dy = ys[b] - ys[a];
    const len2 = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      let t = len2 ? ((xs[i] - xs[a]) * dx + (ys[i] - ys[a]) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const px = xs[a] + t * dx - xs[i], py = ys[a] + t * dy - ys[i];
      const d = px * px + py * py;
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (idx >= 0 && maxD > tol2) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(i);
  return out;
}

export function simplify<T extends LatLon>(points: T[], tolerance: number): T[] {
  return simplifyIndices(points, tolerance).map((i) => points[i]);
}

/** Point in polygon (ring array in GeoJSON format, [lon, lat]). */
export function pointInRing(lon: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function pointInGeometry(lon: number, lat: number, geom: GeoJSON.Geometry): boolean {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
  for (const poly of polys) {
    if (!pointInRing(lon, lat, poly[0])) continue;
    let hole = false;
    for (let h = 1; h < poly.length; h++) if (pointInRing(lon, lat, poly[h])) { hole = true; break; }
    if (!hole) return true;
  }
  return false;
}

/** Point at distance d (metres) along a line with cumulative distances. */
export function pointAtDistance<T extends LatLon>(points: T[], cum: number[], d: number): { lat: number; lon: number; i: number } {
  if (!points.length) return { lat: 0, lon: 0, i: 0 };
  if (d <= 0) return { lat: points[0].lat, lon: points[0].lon, i: 0 };
  const last = points.length - 1;
  if (d >= cum[last]) return { lat: points[last].lat, lon: points[last].lon, i: last };
  let lo = 0, hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= d) lo = mid; else hi = mid;
  }
  const seg = cum[hi] - cum[lo] || 1;
  const t = (d - cum[lo]) / seg;
  return { lat: points[lo].lat + (points[hi].lat - points[lo].lat) * t, lon: points[lo].lon + (points[hi].lon - points[lo].lon) * t, i: lo };
}

/** Nearest point of a line to a coordinate → distance along the line. */
export function nearestAlong<T extends LatLon>(points: T[], cum: number[], q: LatLon): { d: number; dist: number; i: number } {
  let best = Infinity, bi = 0;
  for (let i = 0; i < points.length; i++) {
    const dd = haversine(points[i], q);
    if (dd < best) { best = dd; bi = i; }
  }
  return { d: cum[bi] ?? 0, dist: best, i: bi };
}

export function formatCoord(lat: number, lon: number): string {
  return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

/** Degrees-minutes-seconds for emergency calls. */
export function formatDMS(lat: number, lon: number): string {
  const f = (v: number, pos: string, neg: string) => {
    const a = Math.abs(v);
    const d = Math.floor(a);
    const m = Math.floor((a - d) * 60);
    const s = ((a - d - m / 60) * 3600).toFixed(1);
    return `${d}° ${m}′ ${s}″ ${v >= 0 ? pos : neg}`;
  };
  return `${f(lat, 'N', 'S')}, ${f(lon, 'O', 'W')}`;
}

/** UTM (zone chosen automatically) – the standard for mountain rescue/maps. */
export function toUTM(lat: number, lon: number): string {
  const zone = Math.floor((lon + 180) / 6) + 1;
  const a = 6378137, f = 1 / 298.257223563, k0 = 0.9996;
  const e2 = f * (2 - f), ep2 = e2 / (1 - e2);
  const phi = lat * rad, lam = lon * rad, lam0 = ((zone - 1) * 6 - 180 + 3) * rad;
  const N = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  const T = Math.tan(phi) ** 2, C = ep2 * Math.cos(phi) ** 2, A = Math.cos(phi) * (lam - lam0);
  const M = a * ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * phi
    - ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * phi)
    + ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * phi)
    - ((35 * e2 ** 3) / 3072) * Math.sin(6 * phi));
  const x = k0 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T ** 2 + 72 * C - 58 * ep2) * A ** 5) / 120) + 500000;
  let y = k0 * (M + N * Math.tan(phi) * (A ** 2 / 2 + ((5 - T + 9 * C + 4 * C ** 2) * A ** 4) / 24 + ((61 - 58 * T + T ** 2 + 600 * C - 330 * ep2) * A ** 6) / 720));
  if (lat < 0) y += 10000000;
  const band = 'CDEFGHJKLMNPQRSTUVWXX'[Math.floor((lat + 80) / 8)] ?? '';
  return `${zone}${band} ${Math.round(x)} ${Math.round(y)}`;
}
