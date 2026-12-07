// Erzeugt public/data/trails/{z}/{x}/{y}.pbf (eigene Vektorkacheln): markierte Wanderwege (OSM-Routen route=hiking/foot) als Vektor.
// Statt der Waymarked-Trails-Rasterkacheln (256 px, unscharf auf Handy-Displays) → scharf auf jedem Zoom,
// passend zum Kartenstil gefärbt und mit Wegnummern beschriftet.
// Jeder Weg-Abschnitt kommt nur einmal vor; die Routen, zu denen er gehört, stehen in den Eigenschaften.
// Aufruf: npm run data:trails   (ab und zu ausführen)

import { writeFileSync, mkdirSync, rmSync, existsSync, readFileSync } from 'node:fs';
import GeoJSONVT from 'geojson-vt';
import vtpbf from 'vt-pbf';

const OUT = new URL('../public/data/', import.meta.url);
mkdirSync(OUT, { recursive: true });
const BBOX = '47.15,9.6,47.95,13.2'; // wie Pisten/Notfall: Allgäu, Bayerische Voralpen, Außerfern, Tiroler Unterland

// Mitgliedschaften (Relation → Ways) kommen nur mit „out body“; die Geometrie separat als „skel geom“.
const qMembers = `[out:json][timeout:240];rel["type"="route"]["route"~"^(hiking|foot)$"](${BBOX});out body;`;
// Overpass ist oft ausgelastet (429/502/504) → Spiegelserver reihum, mit Pause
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
    console.log(`${new URL(url).host}: ${why}, nächster Versuch …`);
    await new Promise((res) => setTimeout(res, 5000 + i * 5000));
  }
}

// TRAILS_CACHE=<datei.json> hebt die Overpass-Antworten auf (zum Ausprobieren der Kachel-Erzeugung)
const CACHE = process.env.TRAILS_CACHE;
let raw = CACHE && existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, 'utf8')) : null;
if (!raw) {
  raw = {
    rels: (await overpassQ(qMembers)).elements.filter((e) => e.type === 'relation'),
    geo: (await overpassQ(`[out:json][timeout:240];rel["type"="route"]["route"~"^(hiking|foot)$"](${BBOX});way(r)(${BBOX});out skel geom;`)).elements.filter((e) => e.type === 'way' && e.geometry),
  };
  if (CACHE) writeFileSync(CACHE, JSON.stringify(raw));
}
const { rels, geo } = raw;
console.log(`Routen: ${rels.length}`);
console.log(`Weg-Abschnitte: ${geo.length}`);

const round = (c) => [Math.round(c[0] * 1e5) / 1e5, Math.round(c[1] * 1e5) / 1e5];
// Douglas-Peucker (Grad, ~4 m – reicht bis Zoom 16)
function simplify(pts, tol = 0.00004) {
  if (pts.length < 3) return pts.map(round);
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    let max = 0, idx = -1;
    for (let i = a + 1; i < b; i++) {
      let t = len2 ? ((pts[i][0] - ax) * dx + (pts[i][1] - ay) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const px = ax + t * dx - pts[i][0], py = ay + t * dy - pts[i][1];
      const dd = px * px + py * py;
      if (dd > max) { max = dd; idx = i; }
    }
    if (idx >= 0 && max > tol * tol) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]).map(round);
}

// Netz: iwn/nwn = Fernwanderweg (2), rwn = regional (1), lwn/sonst = lokal (0)
const LEVEL = { iwn: 2, nwn: 2, rwn: 1, lwn: 0 };
const routes = new Map(); // wayId → { lv, refs:Set }
for (const r of rels) {
  const t = r.tags ?? {};
  if (t.state === 'proposed' || t['disused:route']) continue;
  const lv = LEVEL[t.network] ?? 0;
  const ref = (t.ref ?? '').trim().slice(0, 12);
  for (const m of r.members ?? []) {
    if (m.type !== 'way') continue;
    let w = routes.get(m.ref);
    if (!w) routes.set(m.ref, (w = { lv, refs: new Set() }));
    w.lv = Math.max(w.lv, lv);
    if (ref) w.refs.add(ref);
  }
}

const sortRefs = (a, b) => a.localeCompare(b, 'de', { numeric: true });

// 1) Abschnitte mit gleichen Eigenschaften zu langen Linien verbinden (weniger Objekte, durchgehende Beschriftung)
const groups = new Map();
for (const e of geo) {
  const w = routes.get(e.id);
  if (!w) continue;
  const pts = e.geometry.map((g) => [g.lon, g.lat]);
  if (pts.length < 2) continue;
  const r = [...w.refs].sort(sortRefs).slice(0, 4).join(' / ');
  const key = `${w.lv}|${r}`;
  if (!groups.has(key)) groups.set(key, { l: w.lv, r, lines: [] });
  groups.get(key).lines.push(pts);
}
const k = (c) => `${c[0].toFixed(7)},${c[1].toFixed(7)}`;
function mergeLines(lines) {
  const ends = new Map(); // Endpunkt → Liste von Linien-Indizes
  const add = (key, i) => { if (!ends.has(key)) ends.set(key, []); ends.get(key).push(i); };
  lines.forEach((l, i) => { add(k(l[0]), i); add(k(l.at(-1)), i); });
  const used = new Uint8Array(lines.length);
  const take = (key) => { const list = ends.get(key) ?? []; for (const i of list) if (!used[i]) { used[i] = 1; return i; } return -1; };
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    let chain = lines[i].slice();
    for (let dir = 0; dir < 2; dir++) { // erst nach hinten, dann nach vorne verlängern
      for (;;) {
        const endKey = k(chain.at(-1));
        const j = take(endKey);
        if (j < 0) break;
        const l = lines[j];
        chain = chain.concat((k(l[0]) === endKey ? l : l.slice().reverse()).slice(1));
      }
      chain.reverse();
    }
    out.push(chain);
  }
  return out;
}
const features = [];
for (const g of groups.values()) {
  for (const line of mergeLines(g.lines)) {
    const c = simplify(line, 0.00002);
    if (c.length < 2) continue;
    const p = { l: g.l };
    if (g.r) p.r = g.r;
    features.push({ type: 'Feature', properties: p, geometry: { type: 'LineString', coordinates: c } });
  }
}
features.sort((a, b) => a.properties.l - b.properties.l); // Wichtigste zuletzt zeichnen
console.log(`Zusammengefasst: ${features.length} Linien`);

// 2) Eigene Vektorkacheln (MVT) z8–z13 → public/data/trails/{z}/{x}/{y}.pbf; darüber vergrößert MapLibre scharf.
//    Kleine Maßstäbe nur mit den wichtigeren Routen, damit die Kacheln klein bleiben.
const DIR = new URL('trails/', OUT);
rmSync(DIR, { recursive: true, force: true });
const MINZ = 8, MAXZ = 13;
const sets = [
  { zooms: [8, 9], minLevel: 2 },
  { zooms: [10], minLevel: 1 },
  { zooms: [11, 12, 13], minLevel: 0 },
];
let files = 0, bytes = 0, biggest = 0;
for (const set of sets) {
  const fc = { type: 'FeatureCollection', features: features.filter((f) => f.properties.l >= set.minLevel) };
  const index = new GeoJSONVT(fc, { maxZoom: MAXZ, indexMaxZoom: MAXZ, indexMaxPoints: 0, tolerance: 2, extent: 4096, buffer: 64 });
  for (const { z, x, y } of index.tileCoords) {
    if (!set.zooms.includes(z)) continue;
    const tile = index.getTile(z, x, y);
    if (!tile || !tile.features.length) continue;
    const buf = Buffer.from(vtpbf.fromGeojsonVt({ trails: tile }, { version: 2 }));
    mkdirSync(new URL(`${z}/${x}/`, DIR), { recursive: true });
    writeFileSync(new URL(`${z}/${x}/${y}.pbf`, DIR), buf);
    files++; bytes += buf.length; biggest = Math.max(biggest, buf.length);
  }
}
const [s0, w0, n0, e0] = BBOX.split(',').map(Number);
// Lücken im Gebiet mit leeren Kacheln füllen – sonst liefert das Hosting (SPA-Rewrite) index.html statt 404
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
console.log(`Leere Kacheln ergänzt: ${empty}`);
writeFileSync(new URL('trails/meta.json', OUT), JSON.stringify({ generated: new Date().toISOString(), minzoom: MINZ, maxzoom: MAXZ, bounds: [w0, s0, e0, n0], routes: rels.length }));
const c = [0, 0, 0];
for (const f of features) c[f.properties.l]++;
console.log(`Kacheln: ${files} (${Math.round(bytes / 1024)} KB gesamt, größte ${Math.round(biggest / 1024)} KB) – Linien lokal ${c[0]}, regional ${c[1]}, Fernwanderweg ${c[2]}`);
