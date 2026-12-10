// Writes one source of the avalanche data set (src/lib/avalancheData.ts): features split into 0.25° cells under
// public/data/avalanche/{source}/{cx}_{cy}.json, and the shared index public/data/avalanche/index.json (other sources
// stay untouched). Features crossing a cell border are stored in every cell they touch; the app deduplicates by id.

import { writeFileSync, mkdirSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { cellsIn, cellKey, bboxOf, AV_CELL } from '../../src/lib/avalancheData.ts';

const ROOT = new URL('../../public/data/avalanche/', import.meta.url);

/** Rounds coordinates to `dp` decimals (5 ≈ 1 m) and drops repeated points. */
export function roundGeometry(g, dp = 5) {
  const f = 10 ** dp;
  const pt = (c) => [Math.round(c[0] * f) / f, Math.round(c[1] * f) / f];
  const line = (l) => { const o = []; for (const c of l) { const p = pt(c); const last = o[o.length - 1]; if (!last || last[0] !== p[0] || last[1] !== p[1]) o.push(p); } return o; };
  switch (g.type) {
    case 'Point': return { type: 'Point', coordinates: pt(g.coordinates) };
    case 'LineString': return { type: 'LineString', coordinates: line(g.coordinates) };
    case 'MultiLineString': return { type: 'MultiLineString', coordinates: g.coordinates.map(line) };
    case 'Polygon': return { type: 'Polygon', coordinates: g.coordinates.map(line) };
    case 'MultiPolygon': return { type: 'MultiPolygon', coordinates: g.coordinates.map((p) => p.map(line)) };
    default: throw new Error(`unsupported geometry ${g.type}`);
  }
}

/**
 * @param {string} source  short id, e.g. 'osm'
 * @param {{label:string, attribution:string, url:string, license:string}} meta
 * @param {Array<{type:'Feature', properties:object, geometry:object}>} features
 */
export function writeSource(source, meta, features) {
  const dir = new URL(`${source}/`, ROOT);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const cells = new Map();
  for (const f of features) {
    const [w, s, e, n] = bboxOf(f.geometry);
    for (const key of cellsIn(w, s, e, n)) {
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(f);
    }
  }
  let bytes = 0;
  for (const [key, list] of cells) {
    const txt = JSON.stringify({ type: 'FeatureCollection', features: list });
    writeFileSync(new URL(`${key}.json`, dir), txt);
    bytes += txt.length;
  }
  const idxFile = new URL('index.json', ROOT);
  const idx = existsSync(idxFile) ? JSON.parse(readFileSync(idxFile, 'utf8')) : { v: 1, cell: AV_CELL, generated: '', sources: {}, cells: {} };
  if (idx.cell !== AV_CELL) throw new Error(`index.json uses cell size ${idx.cell}, expected ${AV_CELL}`);
  for (const k of Object.keys(idx.cells)) { idx.cells[k] = idx.cells[k].filter((s) => s !== source); if (!idx.cells[k].length) delete idx.cells[k]; }
  for (const key of cells.keys()) (idx.cells[key] ??= []).push(source);
  const now = new Date().toISOString();
  idx.sources[source] = { ...meta, generated: now, count: features.length };
  idx.generated = now;
  // stable key order keeps diffs readable
  idx.cells = Object.fromEntries(Object.entries(idx.cells).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, [...new Set(v)].sort()]));
  writeFileSync(idxFile, JSON.stringify(idx, null, 1));
  console.log(`${source}: ${features.length} features in ${cells.size} cells (${Math.round(bytes / 1024)} KB)`);
}

export { cellKey };
