// Helpers for the avalanche data scripts: read GeoPackages without GDAL (node:sqlite + own WKB parser), reproject
// official coordinate systems to WGS84 (proj4 with the official datum shifts) and simplify geometries.

import { DatabaseSync } from 'node:sqlite';
import proj4 from 'proj4';

/** Coordinate systems used by the official sources. The datum shifts matter (MGI/CH1903 are 100–600 m off WGS84). */
export const CRS = {
  // MGI / Austria Lambert, BEV 7-parameter shift (≈ 1 m)
  31287: '+proj=lcc +lat_0=47.5 +lon_0=13.3333333333333 +lat_1=49 +lat_2=46 +x_0=400000 +y_0=400000 +ellps=bessel +towgs84=577.326,90.129,463.919,5.137,1.474,5.297,2.4232 +units=m +no_defs',
  // ETRS89 / LAEA Europe
  3035: '+proj=laea +lat_0=52 +lon_0=10 +x_0=4321000 +y_0=3210000 +ellps=GRS80 +units=m +no_defs',
  // ETRS89 / UTM 32N
  25832: '+proj=utm +zone=32 +ellps=GRS80 +units=m +no_defs',
  // CH1903+ / LV95
  2056: '+proj=somerc +lat_0=46.9524055555556 +lon_0=7.43958333333333 +k_0=1 +x_0=2600000 +y_0=1200000 +ellps=bessel +towgs84=674.374,15.056,405.346,0,0,0,0 +units=m +no_defs',
  4326: '+proj=longlat +datum=WGS84 +no_defs',
};

export function projector(epsg) {
  if (epsg === 4326) return (c) => [c[0], c[1]];
  const def = CRS[epsg];
  if (!def) throw new Error(`EPSG:${epsg} not configured`);
  const p = proj4(def, CRS[4326]);
  return (c) => p.forward([c[0], c[1]]);
}

/** Applies a coordinate function to every position of a GeoJSON geometry. */
export function mapCoords(g, fn) {
  const line = (l) => l.map(fn);
  switch (g.type) {
    case 'Point': return { type: g.type, coordinates: fn(g.coordinates) };
    case 'LineString': case 'MultiPoint': return { type: g.type, coordinates: line(g.coordinates) };
    case 'Polygon': case 'MultiLineString': return { type: g.type, coordinates: g.coordinates.map(line) };
    case 'MultiPolygon': return { type: g.type, coordinates: g.coordinates.map((p) => p.map(line)) };
    default: throw new Error(`unsupported geometry ${g.type}`);
  }
}

// ---------- WKB / GeoPackage ----------

/** Parses (ISO or extended) WKB into GeoJSON geometry, dropping Z/M. Geometry collections → null. */
export function parseWkb(buf, offset = 0) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let o = offset;
  const read = () => {
    const le = dv.getUint8(o) === 1; o += 1;
    let type = dv.getUint32(o, le); o += 4;
    let dims = 2;
    // EWKB flags
    if (type & 0x80000000) dims++;
    if (type & 0x40000000) dims++;
    if (type & 0x20000000) o += 4; // SRID
    type &= 0x0fffffff;
    // ISO: 1000 Z, 2000 M, 3000 ZM
    if (type >= 1000) { const k = Math.floor(type / 1000); dims = k === 3 ? 4 : 3; type %= 1000; }
    const pt = () => { const c = [dv.getFloat64(o, le), dv.getFloat64(o + 8, le)]; o += 8 * dims; return c; };
    const pts = () => { const n = dv.getUint32(o, le); o += 4; const a = new Array(n); for (let i = 0; i < n; i++) a[i] = pt(); return a; };
    const rings = () => { const n = dv.getUint32(o, le); o += 4; const a = new Array(n); for (let i = 0; i < n; i++) a[i] = pts(); return a; };
    const many = () => { const n = dv.getUint32(o, le); o += 4; const a = []; for (let i = 0; i < n; i++) a.push(read()); return a; };
    switch (type) {
      case 1: return { type: 'Point', coordinates: pt() };
      case 2: return { type: 'LineString', coordinates: pts() };
      case 3: return { type: 'Polygon', coordinates: rings() };
      case 4: return { type: 'MultiPoint', coordinates: many().map((g) => g.coordinates) };
      case 5: return { type: 'MultiLineString', coordinates: many().map((g) => g.coordinates) };
      case 6: return { type: 'MultiPolygon', coordinates: many().map((g) => g.coordinates) };
      case 7: many(); return null;
      default: throw new Error(`WKB type ${type} not supported`);
    }
  };
  return read();
}

/** GeoPackage geometry blob → GeoJSON geometry (null for empty geometries). */
export function parseGpkgGeometry(blob) {
  const b = blob instanceof Uint8Array ? blob : new Uint8Array(blob);
  if (b[0] !== 0x47 || b[1] !== 0x50) throw new Error('not a GeoPackage geometry');
  const flags = b[3];
  if (flags & 0x10) return null; // empty
  const env = (flags >> 1) & 0x07;
  const envSize = [0, 32, 48, 48, 64][env];
  if (envSize == null) throw new Error(`bad envelope ${env}`);
  return parseWkb(b, 8 + envSize);
}

/** Iterates the features of a GeoPackage table: { props, geometry (WGS84), srs }. */
export function* readGpkg(file, table) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const t = table ?? db.prepare("select table_name from gpkg_contents where data_type = 'features'").get().table_name;
    const gc = db.prepare('select column_name, srs_id from gpkg_geometry_columns where table_name = ?').get(t);
    if (!gc) throw new Error(`${file}: no geometry column for ${t}`);
    const to84 = projector(Number(gc.srs_id));
    for (const row of db.prepare(`select * from "${t}"`).iterate()) {
      const blob = row[gc.column_name];
      delete row[gc.column_name];
      if (!blob) continue;
      const g = parseGpkgGeometry(blob);
      if (!g) continue;
      yield { props: row, geometry: mapCoords(g, to84), srs: Number(gc.srs_id) };
    }
  } finally {
    db.close();
  }
}

// ---------- Simplification ----------

/** Douglas–Peucker on lon/lat with a tolerance in metres. */
export function simplifyLine(pts, tolM) {
  if (pts.length <= 2 || tolM <= 0) return pts;
  const lat = pts[0][1] * Math.PI / 180;
  const kx = 111320 * Math.cos(lat), ky = 110570;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  const tol2 = tolM * tolM;
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = pts[a][0] * kx, ay = pts[a][1] * ky, bx = pts[b][0] * kx, by = pts[b][1] * ky;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    let best = -1, bd = tol2;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][0] * kx, py = pts[i][1] * ky;
      const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
      const d = (ax + t * dx - px) ** 2 + (ay + t * dy - py) ** 2;
      if (d > bd) { bd = d; best = i; }
    }
    if (best > 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Simplifies a geometry; polygon rings that collapse are dropped (null if nothing is left). */
export function simplifyGeometry(g, tolM) {
  const ring = (r) => { const s = simplifyLine(r, tolM); return s.length >= 4 ? s : null; };
  switch (g.type) {
    case 'Point': return g;
    case 'MultiPoint': return g.coordinates.length ? g : null;
    case 'LineString': return { type: g.type, coordinates: simplifyLine(g.coordinates, tolM) };
    case 'MultiLineString': return { type: g.type, coordinates: g.coordinates.map((l) => simplifyLine(l, tolM)).filter((l) => l.length >= 2) };
    case 'Polygon': {
      const outer = ring(g.coordinates[0]);
      if (!outer) return null;
      return { type: 'Polygon', coordinates: [outer, ...g.coordinates.slice(1).map(ring).filter(Boolean)] };
    }
    case 'MultiPolygon': {
      const polys = g.coordinates.map((p) => simplifyGeometry({ type: 'Polygon', coordinates: p }, tolM)).filter(Boolean).map((p) => p.coordinates);
      return polys.length ? (polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys }) : null;
    }
    default: return g;
  }
}

/** Splits MultiPoint into Points (the app's geometry set has no MultiPoint). */
export function explode(g) {
  if (g.type === 'MultiPoint') return g.coordinates.map((c) => ({ type: 'Point', coordinates: c }));
  return [g];
}
