// Avalanche protection structures from OpenStreetMap for the whole area with avalanche bulletins in firno
// (Bavaria, Austria, Switzerland, South Tyrol/Trentino): supporting structures (snow bridges, rakes, nets), dams,
// galleries, fixed blasting installations (Gazex & co.) and mapped avalanche hazard spots.
// → public/data/avalanche/osm/{cx}_{cy}.json + index.json (see src/lib/avalancheData.ts)
// Usage: npm run data:avalanche-osm            (uses cached Overpass answers younger than 7 days)
//        npm run data:avalanche-osm -- --fresh (query everything again)

import { writeFileSync, mkdirSync, existsSync, readFileSync, statSync } from 'node:fs';
import { classifyOsm } from '../src/lib/avalancheData.ts';
import { writeSource, roundGeometry } from './lib/avalanche-store.mjs';

// Bounding box of public/data/avalanche-regions.geojson (5.95–16.37 E, 45.82–48.17 N), on whole degrees
const LON = [5, 17], LAT = [45, 49];
const CACHE = new URL('../node_modules/.cache/firno-avalanche-osm/', import.meta.url);
const FRESH = process.argv.includes('--fresh');
const MAX_AGE = 7 * 86400_000;

const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function overpassQ(query, maxTries = 60) {
  for (let i = 0; ; i++) {
    const url = SERVERS[i % SERVERS.length];
    const r = await fetch(url, { method: 'POST', headers: { 'User-Agent': 'firno-build/1.0 (data refresh script)' }, body: new URLSearchParams({ data: query }), signal: AbortSignal.timeout(240_000) }).catch((e) => ({ ok: false, status: e.message }));
    let why = `HTTP ${r.status}`;
    if (r.ok) {
      const txt = await r.text();
      if (txt.trimStart().startsWith('{')) {
        const j = JSON.parse(txt);
        // a remark with an error means the answer is incomplete – never accept that silently
        if (!j.remark || !/error|timed out|out of memory/i.test(j.remark)) return j;
        why = j.remark.slice(0, 120);
      } else why = (/<remark>([^<]*)/.exec(txt)?.[1] ?? txt.slice(0, 120)).replace(/\s+/g, ' ').trim();
    }
    // the public servers are often at capacity for long stretches – keep trying for up to ~3 h per chunk
    if (i + 1 >= maxTries) throw new Error(`Overpass → ${why}`);
    const wait = Math.min(180_000, 10_000 * 1.6 ** i);
    console.log(`  ${new URL(url).host}: ${why} – retry in ${Math.round(wait / 1000)} s`);
    await sleep(wait);
  }
}

const query = (s, w, n, e) => `[out:json][timeout:200];
(
  nwr["man_made"="avalanche_protection"](${s},${w},${n},${e});
  nwr["barrier"="avalanche_protection"](${s},${w},${n},${e});
  nwr["avalanche_protection"](${s},${w},${n},${e});
  nwr["man_made"="snow_net"](${s},${w},${n},${e});
  nwr["man_made"="gazex"](${s},${w},${n},${e});
  way["tunnel"="avalanche_protector"](${s},${w},${n},${e});
  nwr["hazard"="avalanche"](${s},${w},${n},${e});
);
out tags geom qt;`;

mkdirSync(CACHE, { recursive: true });
const elements = new Map(); // type/id → element (chunks overlap at their borders)
const add = (j) => { for (const el of j.elements ?? []) elements.set(`${el.type}/${el.id}`, el); };

/** One box from the cache or Overpass. Large boxes that keep failing (server load, timeouts) are split into quarters
 *  down to 0.25°; only the smallest boxes retry for hours. */
async function box(lat, lon, size, label) {
  const file = new URL(size === 1 ? `c_${lon}_${lat}.json` : `c_${lon}_${lat}_${size}.json`, CACHE);
  if (!FRESH && existsSync(file) && Date.now() - statSync(file).mtimeMs < MAX_AGE) return add(JSON.parse(readFileSync(file, 'utf8')));
  console.log(`${label} ${lat}–${lat + size} N, ${lon}–${lon + size} E …`);
  const small = size <= 0.25;
  try {
    const j = await overpassQ(query(lat, lon, lat + size, lon + size), small ? 60 : 4);
    writeFileSync(file, JSON.stringify(j));
    add(j);
    await sleep(3000); // be nice to the public Overpass servers
  } catch (e) {
    if (small) throw e;
    console.log(`  → splitting into quarters (${e.message})`);
    const h = size / 2;
    for (const [a, b] of [[0, 0], [0, h], [h, 0], [h, h]]) await box(lat + a, lon + b, h, `${label} ¼`);
  }
}

let chunk = 0;
const total = (LON[1] - LON[0]) * (LAT[1] - LAT[0]);
for (let lon = LON[0]; lon < LON[1]; lon++) {
  for (let lat = LAT[0]; lat < LAT[1]; lat++) await box(lat, lon, 1, `[${++chunk}/${total}]`);
}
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
