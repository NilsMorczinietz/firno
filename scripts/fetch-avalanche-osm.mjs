// Avalanche protection structures from OpenStreetMap for the whole area with avalanche bulletins in firno
// (Bavaria, Austria, Switzerland, South Tyrol/Trentino): supporting structures (snow bridges, rakes, nets), dams,
// galleries, fixed blasting installations (Gazex & co.) and mapped avalanche hazard spots.
// → public/data/avalanche/osm/{cx}_{cy}.json + index.json (see src/lib/avalancheData.ts)
//
// Source: the Geofabrik extract "alps" (download ~2.3 GB once into node_modules/.cache/firno-osm, refreshed after 7
// days), filtered locally with pyosmium (scripts/osm_extract.py, venv in node_modules/.cache/firno-py). The public
// Overpass servers are only used with --overpass: overpass-api.de has banned this project's IP (12/2026) and the mirrors
// are often down. The same tag rules drive both (RULES).
// Usage: npm run data:avalanche-osm                 (Geofabrik extract; cached if younger than 7 days)
//        npm run data:avalanche-osm -- --fresh      (download the extract again / query everything again)
//        npm run data:avalanche-osm -- --overpass   (public Overpass mirrors instead, see scripts/lib/overpass.mjs)

import { writeFileSync, mkdirSync, existsSync, readFileSync, statSync } from 'node:fs';
import { classifyOsm } from '../src/lib/avalancheData.ts';
import { writeSource, roundGeometry } from './lib/avalanche-store.mjs';
import { overpass, serverFault } from './lib/overpass.mjs';
import { execFileSync } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { createWriteStream, renameSync } from 'node:fs';

// Bounding box of public/data/avalanche-regions.geojson (5.95–16.37 E, 45.82–48.17 N), on whole degrees
const LON = [5, 17], LAT = [45, 49];
const CACHE = new URL('../node_modules/.cache/firno-avalanche-osm/', import.meta.url);
const FRESH = process.argv.includes('--fresh');
const MAX_AGE = 7 * 86400_000;

/** Tags of avalanche structures (all taggings in use, see classifyOsm): exact [key, value], or [key, '~regex']. */
const RULES = [
  ['man_made', 'avalanche_protection'], ['barrier', 'avalanche_protection'], ['avalanche_protection', '~.'], ['man_made', 'snow_net'],
  ['man_made', 'gazex'], ['tunnel', 'avalanche_protector'], ['hazard', '~(^|;)avalanche(;|$)'],
  ['fence', 'avalanche'], ['fence:function', 'avalanche'], ['fence_function', 'avalanche'], ['fence_type', '~^avalanche'],
  ...['avalanche_barrier', 'avalanche_dam', 'avalanche_stop', 'avalanche_protector', 'avalanche_defence'].map((v) => ['barrier', v]),
  ...['avalanche_barrier', 'avalanche_dam', 'avalanche_protector'].map((v) => ['man_made', v]),
  ['natural', 'avalanche_dam'], ['embankment', 'avalanche_dam'], ['dam', 'avalanche'], ['wall', 'avalanche_barrier'], ['wall', 'avalanche_protection'],
  ['utility', 'snow_avalanche_control'], ['tower:type', 'avalanche_blasting_mast'], ['aerialway', 'avalanche'],
  // generic tags with a telling name (classifyOsm decides; Geofabrik route only – too broad a query for Overpass)
  ['name', '~(?i)lawin|paravalan|avalanche'], ['description', '~(?i)lawin|paravalan|avalanche'],
];
const OVERPASS = process.argv.includes('--overpass');

const query = (s, w, n, e) => `[out:json][timeout:200];
(
  nwr["man_made"="avalanche_protection"](${s},${w},${n},${e});
  nwr["barrier"="avalanche_protection"](${s},${w},${n},${e});
  nwr["avalanche_protection"](${s},${w},${n},${e});
  nwr["man_made"="snow_net"](${s},${w},${n},${e});
  nwr["man_made"="gazex"](${s},${w},${n},${e});
  way["tunnel"="avalanche_protector"](${s},${w},${n},${e});
  nwr["hazard"~"(^|;)avalanche(;|$)"](${s},${w},${n},${e});
  way["fence"="avalanche"](${s},${w},${n},${e});
  way["fence:function"="avalanche"](${s},${w},${n},${e});
  way["fence_function"="avalanche"](${s},${w},${n},${e});
  way["fence_type"~"^avalanche"](${s},${w},${n},${e});
  nwr["barrier"~"^avalanche_(barrier|dam|stop|protector|defence)$"](${s},${w},${n},${e});
  nwr["man_made"~"^avalanche_(barrier|dam|protector)$"](${s},${w},${n},${e});
  nwr["natural"="avalanche_dam"](${s},${w},${n},${e});
  way["embankment"="avalanche_dam"](${s},${w},${n},${e});
  nwr["dam"="avalanche"](${s},${w},${n},${e});
  nwr["wall"~"^avalanche_(barrier|protection)$"](${s},${w},${n},${e});
  nwr["utility"="snow_avalanche_control"](${s},${w},${n},${e});
  nwr["tower:type"="avalanche_blasting_mast"](${s},${w},${n},${e});
  way["aerialway"="avalanche"](${s},${w},${n},${e});
);
out tags geom qt;`;

mkdirSync(CACHE, { recursive: true });
const elements = new Map(); // type/id → element (chunks overlap at their borders)
const add = (j) => { for (const el of j.elements ?? []) elements.set(`${el.type}/${el.id}`, el); };

/** One box from the cache or Overpass (scripts/lib/overpass.mjs: few retries, polite). A box that fails is split into
 *  quarters, down to 0.5°. */
async function box(lat, lon, size, label) {
  const file = new URL(`b_${lon}_${lat}_${size}.json`, CACHE);
  if (!FRESH && existsSync(file) && Date.now() - statSync(file).mtimeMs < MAX_AGE) return add(JSON.parse(readFileSync(file, 'utf8')));
  console.log(`${label} ${lat}–${lat + size} N, ${lon}–${lon + size} E …`);
  const small = size <= 0.5;
  try {
    const j = await overpass(query(lat, lon, lat + size, lon + size), { tries: 6 });
    writeFileSync(file, JSON.stringify(j));
    add(j);
  } catch (e) {
    // only a query that is too big (timeout, memory) gets smaller boxes; broken servers would just get more requests
    if (small || /no server left/.test(e.message) || serverFault(e.message)) throw e;
    console.log(`  → splitting into quarters (${e.message})`);
    const h = size / 2;
    for (const [a, b] of [[0, 0], [0, h], [h, 0], [h, h]]) await box(lat + a, lon + b, h, `${label} ¼`);
  }
}

/** Geofabrik extract → elements (pyosmium, scripts/osm_extract.py). */
async function fromExtract() {
  const dir = new URL('../node_modules/.cache/firno-osm/', import.meta.url);
  mkdirSync(dir, { recursive: true });
  const pbf = new URL('alps-latest.osm.pbf', dir);
  if (FRESH || !existsSync(pbf) || Date.now() - statSync(pbf).mtimeMs > MAX_AGE) {
    console.log('Downloading the Geofabrik extract "alps" (~2.3 GB) …');
    const res = await fetch('https://download.geofabrik.de/europe/alps-latest.osm.pbf', { headers: { 'User-Agent': 'firno-build/1.0 (data refresh script)' } });
    if (!res.ok) throw new Error(`Geofabrik HTTP ${res.status}`);
    const part = new URL('alps-latest.osm.pbf.part', dir);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(part));
    renameSync(part, pbf);
  }
  const py = new URL('../node_modules/.cache/firno-py/bin/python', import.meta.url);
  if (!existsSync(py)) {
    console.log('Setting up pyosmium (Python venv in node_modules/.cache/firno-py) …');
    execFileSync('python3', ['-m', 'venv', new URL('../node_modules/.cache/firno-py', import.meta.url).pathname], { stdio: 'inherit' });
    execFileSync(py.pathname, ['-m', 'pip', 'install', '-q', 'osmium>=4.0'], { stdio: 'inherit' });
  }
  const rules = new URL('rules.json', CACHE);
  writeFileSync(rules, JSON.stringify(RULES));
  console.log('Filtering the extract (pyosmium) …');
  const out = execFileSync(py.pathname, [new URL('osm_extract.py', import.meta.url).pathname, pbf.pathname, rules.pathname, `${LON[0]},${LAT[0]},${LON[1]},${LAT[1]}`],
    { maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'inherit'] });
  add(JSON.parse(out.toString()));
}

if (OVERPASS) {
  const STEP = 2;
  let chunk = 0;
  const total = ((LON[1] - LON[0]) / STEP) * ((LAT[1] - LAT[0]) / STEP);
  for (let lon = LON[0]; lon < LON[1]; lon += STEP) {
    for (let lat = LAT[0]; lat < LAT[1]; lat += STEP) await box(lat, lon, STEP, `[${++chunk}/${total}]`);
  }
} else await fromExtract();
console.log(`Elements: ${elements.size}`);

const closed = (g) => g.length >= 4 && g[0].lat === g[g.length - 1].lat && g[0].lon === g[g.length - 1].lon;
const features = [];
const count = {};
const skipped = { tags: 0, geometry: 0 };
for (const el of elements.values()) {
  const t = el.tags ?? {};
  const c = classifyOsm(t);
  if (!c) { skipped.tags++; continue; }
  let geometry = null;
  if (el.type === 'node' && el.lat != null) geometry = { type: 'Point', coordinates: [el.lon, el.lat] };
  else if (el.type === 'way' && el.geometry?.length >= 2) {
    const co = el.geometry.map((q) => [q.lon, q.lat]);
    // areas: hazard areas and explicitly flat objects; fences and rows of snow bridges stay lines
    geometry = closed(el.geometry) && (t.area === 'yes' || c.k === 'hazard') ? { type: 'Polygon', coordinates: [co] } : { type: 'LineString', coordinates: co };
  } else if (el.type === 'relation' && el.members?.length) {
    const lines = el.members.filter((m) => m.type === 'way' && m.geometry?.length >= 2).map((m) => m.geometry.map((q) => [q.lon, q.lat]));
    if (lines.length) geometry = { type: 'MultiLineString', coordinates: lines };
  }
  if (!geometry) { skipped.geometry++; continue; }
  const p = { i: `${el.type[0]}${el.id}`, k: c.k, s: 'osm' };
  if (c.v) p.v = c.v;
  const n = (t['name:de'] ?? t.name ?? '').trim();
  if (n) p.n = n.slice(0, 80);
  features.push({ type: 'Feature', properties: p, geometry: roundGeometry(geometry) });
  count[c.k] = (count[c.k] ?? 0) + 1;
}
console.log('By kind:', count, 'skipped:', skipped);
if (features.length < 1000) throw new Error(`Only ${features.length} features – Overpass answer incomplete? Nothing written.`);

writeSource('osm', {
  label: 'OpenStreetMap',
  attribution: 'Lawinenverbauungen: © OpenStreetMap-Mitwirkende',
  url: 'https://www.openstreetmap.org/copyright',
  license: 'ODbL',
}, features);
