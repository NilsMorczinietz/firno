// Generates public/data/via-ferrata/{z}/{x}/{y}.pbf (custom vector tiles, layer "via-ferrata"): via ferratas, protected trails
// (steel cables, ladders, iron pegs) and alpine routes from SAC T4 from OpenStreetMap. The base map (OpenFreeMap) knows
// neither via ferratas nor the SAC scale – without this layer a via ferrata would look like an ordinary path.
// Properties: k = 'vf' (via ferrata) | 'rope' (protected trail) | 'alpine' (SAC T4–T6), g = grade (A–F or T4–T6), n = name
// Usage: npm run data:via-ferrata   (run now and then)

import { writeFileSync, mkdirSync, rmSync, existsSync, readFileSync } from 'node:fs';
import GeoJSONVT from 'geojson-vt';
import vtpbf from 'vt-pbf';

const OUT = new URL('../public/data/', import.meta.url);
const BBOX = '47.15,9.6,47.95,13.2'; // core area, same as hiking trails (CORE_BOUNDS in src/map/style.ts)

const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
async function overpassQ(query) {
  for (let i = 0; ; i++) {
    const url = SERVERS[i % SERVERS.length];
    const r = await fetch(url, { method: 'POST', headers: { 'User-Agent': 'firno-build/1.0 (data refresh script)' }, body: new URLSearchParams({ data: query }) }).catch((e) => ({ ok: false, status: e.message }));
    let why = `HTTP ${r.status}`;
    if (r.ok) {
      const txt = await r.text();
      if (txt.trimStart().startsWith('{')) {
        const j = JSON.parse(txt);
        if (!j.remark || !/error|timed out|out of memory/i.test(j.remark)) return j;
        why = j.remark.slice(0, 120);
      } else why = (/<remark>([^<]*)/.exec(txt)?.[1] ?? txt.slice(0, 120)).trim();
    }
    if (i >= 8) throw new Error(`Overpass → ${why}`);
    console.log(`${new URL(url).host}: ${why}, retrying …`);
    await new Promise((res) => setTimeout(res, 5000 + i * 5000));
  }
}

const ALPINE = 'demanding_alpine_hiking|alpine_hiking|difficult_alpine_hiking';
const query = `[out:json][timeout:240];
(
  way["highway"="via_ferrata"](${BBOX});
  way["via_ferrata_scale"](${BBOX});
  way["highway"~"^(path|footway|steps)$"]["safety_rope"~"^(yes|designated)$"](${BBOX});
  way["highway"~"^(path|footway|steps)$"]["assisted_trail"](${BBOX});
  way["highway"~"^(path|footway)$"]["sac_scale"~"^(${ALPINE})$"](${BBOX});
);
out tags geom;`;

const CACHE = process.env.VIA_FERRATA_CACHE;
const raw = CACHE && existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, 'utf8')) : await overpassQ(query);
if (CACHE && !existsSync(CACHE)) writeFileSync(CACHE, JSON.stringify(raw));
const ways = raw.elements.filter((e) => e.type === 'way' && e.geometry?.length > 1);
console.log(`Ways: ${ways.length}`);

// via_ferrata_scale: 0–6 (OSM) or A–F (Hüsler/Schall) → normalized to A–F
const VF = { 0: 'A', 1: 'A', 2: 'B', 3: 'C', 4: 'D', 5: 'E', 6: 'F' };
const vfGrade = (v) => {
  if (!v) return '';
  const s = String(v).trim().toUpperCase();
  if (/^[0-6]$/.test(s)) return VF[s];
  const m = /^([A-F])(?:\s*[/–-]\s*([A-F]))?/.exec(s);
  return m ? (m[2] ? `${m[1]}/${m[2]}` : m[1]) : '';
};
const SAC = { demanding_mountain_hiking: 'T3', alpine_hiking: 'T4', demanding_alpine_hiking: 'T5', difficult_alpine_hiking: 'T6' };
const round = (c) => [Math.round(c[0] * 1e5) / 1e5, Math.round(c[1] * 1e5) / 1e5];

const features = [];
const count = { vf: 0, rope: 0, alpine: 0 };
for (const w of ways) {
  const t = w.tags ?? {};
  if (t.access === 'no' || t['disused:highway'] || t.abandoned === 'yes') continue;
  const vf = t.highway === 'via_ferrata' || !!t.via_ferrata_scale;
  const rope = !vf && (t.safety_rope === 'yes' || t.safety_rope === 'designated' || !!t.assisted_trail);
  const k = vf ? 'vf' : rope ? 'rope' : 'alpine';
  const g = vf ? vfGrade(t.via_ferrata_scale) : SAC[t.sac_scale] ?? '';
  const p = { k };
  if (g) p.g = g;
  const n = (t.name ?? t['name:de'] ?? '').trim();
  if (n) p.n = n.slice(0, 60);
  count[k]++;
  features.push({ type: 'Feature', properties: p, geometry: { type: 'LineString', coordinates: w.geometry.map((q) => round([q.lon, q.lat])) } });
}
// draw the most important last
const ORDER = { alpine: 0, rope: 1, vf: 2 };
features.sort((a, b) => ORDER[a.properties.k] - ORDER[b.properties.k]);
console.log(`Via ferratas ${count.vf}, protected trails ${count.rope}, alpine routes (T4–T6) ${count.alpine}`);

const DIR = new URL('via-ferrata/', OUT);
rmSync(DIR, { recursive: true, force: true });
const MINZ = 11, MAXZ = 13;
const index = new GeoJSONVT({ type: 'FeatureCollection', features }, { maxZoom: MAXZ, indexMaxZoom: MAXZ, indexMaxPoints: 0, tolerance: 1.5, extent: 4096, buffer: 64 });
let files = 0, bytes = 0;
for (const { z, x, y } of index.tileCoords) {
  if (z < MINZ) continue;
  const tile = index.getTile(z, x, y);
  if (!tile || !tile.features.length) continue;
  const buf = Buffer.from(vtpbf.fromGeojsonVt({ 'via-ferrata': tile }, { version: 2 }));
  mkdirSync(new URL(`${z}/${x}/`, DIR), { recursive: true });
  writeFileSync(new URL(`${z}/${x}/${y}.pbf`, DIR), buf);
  files++; bytes += buf.length;
}
// Fill gaps with empty tiles – otherwise hosting (SPA rewrite) serves index.html instead of 404
const [s0, w0, n0, e0] = BBOX.split(',').map(Number);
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
writeFileSync(new URL('via-ferrata/meta.json', OUT), JSON.stringify({ generated: new Date().toISOString(), minzoom: MINZ, maxzoom: MAXZ, bounds: [w0, s0, e0, n0], ...count }));
console.log(`Tiles: ${files} with data (${Math.round(bytes / 1024)} KB), ${empty} empty`);
