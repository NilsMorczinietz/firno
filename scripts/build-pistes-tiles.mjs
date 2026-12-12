// Vector tiles for the pistes layer from public/data/pistes.geojson (written by fetch-pistes.mjs).
// The map loads only the tiles in view instead of the whole 5.7 MB GeoJSON (parsing that took seconds on phones).
// The GeoJSON stays for the winter-trails build and as the source of truth.
// Usage: npm run data:pistes-tiles   (also part of npm run data:pistes)

import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import GeoJSONVT from 'geojson-vt';
import vtpbf from 'vt-pbf';

const OUT = new URL('../public/data/', import.meta.url);
const fc = JSON.parse(readFileSync(new URL('pistes.geojson', OUT), 'utf8'));
// same core area as the other bundled data (fetch-pistes.mjs BBOX)
const [s0, w0, n0, e0] = [47.15, 9.6, 47.95, 13.2];

// areas first, so lines are drawn above them within a tile
const features = [...fc.features].sort((a, b) => (b.properties.a ?? 0) - (a.properties.a ?? 0));

const DIR = new URL('pistes/', OUT);
rmSync(DIR, { recursive: true, force: true });
const MINZ = 10, MAXZ = 13;
const index = new GeoJSONVT({ type: 'FeatureCollection', features }, { maxZoom: MAXZ, indexMaxZoom: MAXZ, indexMaxPoints: 0, tolerance: 1.5, extent: 4096, buffer: 64 });
let files = 0, bytes = 0;
for (const { z, x, y } of index.tileCoords) {
  if (z < MINZ) continue;
  const tile = index.getTile(z, x, y);
  if (!tile || !tile.features.length) continue;
  const buf = Buffer.from(vtpbf.fromGeojsonVt({ pistes: tile }, { version: 2 }));
  mkdirSync(new URL(`${z}/${x}/`, DIR), { recursive: true });
  writeFileSync(new URL(`${z}/${x}/${y}.pbf`, DIR), buf);
  files++; bytes += buf.length;
}
// Fill gaps with empty tiles – otherwise hosting (SPA rewrite) serves index.html instead of 404
const tx = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const ty = (lat, z) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z); };
let empty = 0;
for (let z = MINZ; z <= MAXZ; z++) {
  for (let x = tx(w0, z); x <= tx(e0, z); x++) for (let y = ty(n0, z); y <= ty(s0, z); y++) {
    const f = new URL(`${z}/${x}/${y}.pbf`, DIR);
    if (existsSync(f)) continue;
    mkdirSync(new URL(`${z}/${x}/`, DIR), { recursive: true });
    writeFileSync(f, new Uint8Array(0));
    empty++;
  }
}
writeFileSync(new URL('pistes/meta.json', OUT), JSON.stringify({ generated: fc.generated ?? new Date().toISOString(), minzoom: MINZ, maxzoom: MAXZ, bounds: [w0, s0, e0, n0], features: features.length }));
console.log(`Pistes tiles: ${files} with data (${Math.round(bytes / 1024)} KB), ${empty} empty`);
