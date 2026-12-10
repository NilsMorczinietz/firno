#!/usr/bin/env python3
"""Tag-filtered extract from an OSM PBF file, in the JSON shape of an Overpass answer ("out tags geom").

Used by the data scripts instead of the public Overpass servers (overpass-api.de banned this project's IP in 12/2026):
one download of a Geofabrik extract, filtered locally with pyosmium. Three passes keep memory small:
relations → ways (matching ones and relation members) → only the nodes those ways need; the C++ filters of
pyosmium do the scanning.

  python3 osm_extract.py <file.osm.pbf> <rules.json> <west,south,east,north> > out.json

rules.json: list of [key, value] – exact tag, or [key, "~regex"] (Python `re.search`; only for rare keys, since every
object with that key passes the C++ pre-filter). An object matches if any rule matches. Output: {"elements": [...]} with nodes (lat/lon), ways (geometry) and relations (members with
geometry of their ways), only objects touching the bbox.
"""
import json
import re
import sys

import osmium

pbf, rules_file, bbox = sys.argv[1], sys.argv[2], sys.argv[3]
raw = json.load(open(rules_file))
exact = [(k, v) for k, v in raw if not v.startswith('~')]
rx = [(k, re.compile(v[1:])) for k, v in raw if v.startswith('~')]
rx_keys = sorted({k for k, _ in rx})
W, S, E, N = map(float, bbox.split(','))


def match(tags):
    return any(tags.get(k) == v for k, v in exact) or any(k in tags and r.search(tags[k]) for k, r in rx)


def scan(kind):
    """Candidates of one OSM type: one pass per pre-filter (C++), deduplicated."""
    seen = set()
    filters = ([osmium.filter.TagFilter(*exact)] if exact else []) + ([osmium.filter.KeyFilter(*rx_keys)] if rx_keys else [])
    for f in filters:
        for o in osmium.FileProcessor(pbf, kind).with_filter(f):
            if o.id not in seen and match(dict(o.tags)):
                seen.add(o.id)
                yield o


def inside(lat, lon):
    return S <= lat <= N and W <= lon <= E


elements = []
rels, member_ways = [], set()
for r in scan(osmium.osm.RELATION):
    mem = [m.ref for m in r.members if m.type == 'w']
    rels.append({'type': 'relation', 'id': r.id, 'tags': dict(r.tags), 'mem': mem})
    member_ways.update(mem)
print(f'relations: {len(rels)}', file=sys.stderr)

ways, way_nodes, needed = {}, {}, set()


def take_way(w, matching):
    refs = [n.ref for n in w.nodes]
    way_nodes[w.id] = refs
    needed.update(refs)
    if matching:
        ways[w.id] = dict(w.tags)


# C++ filters (KeyFilter/IdFilter) – Python only sees candidates, not the hundreds of millions of other objects
for w in scan(osmium.osm.WAY):
    take_way(w, True)
missing = member_ways - way_nodes.keys()
if missing:
    for w in osmium.FileProcessor(pbf, osmium.osm.WAY).with_filter(osmium.filter.IdFilter(missing)):
        take_way(w, False)
print(f'ways: {len(ways)} (+ {len(way_nodes) - len(ways)} relation members), nodes needed: {len(needed)}', file=sys.stderr)

loc = {}
if needed:
    for n in osmium.FileProcessor(pbf, osmium.osm.NODE).with_filter(osmium.filter.IdFilter(needed)):
        loc[n.id] = (n.location.lat, n.location.lon)
for n in scan(osmium.osm.NODE):
    t = dict(n.tags)
    if n.location.valid() and inside(n.location.lat, n.location.lon):
        elements.append({'type': 'node', 'id': n.id, 'lat': round(n.location.lat, 7), 'lon': round(n.location.lon, 7), 'tags': t})


def geom(wid):
    return [{'lat': round(loc[r][0], 7), 'lon': round(loc[r][1], 7)} for r in way_nodes.get(wid, []) if r in loc]


for wid, t in ways.items():
    g = geom(wid)
    if len(g) >= 2 and any(inside(p['lat'], p['lon']) for p in g):
        elements.append({'type': 'way', 'id': wid, 'tags': t, 'geometry': g})
for r in rels:
    members = [{'type': 'way', 'ref': m, 'geometry': geom(m)} for m in r['mem']]
    if any(inside(p['lat'], p['lon']) for m in members for p in m['geometry']):
        elements.append({'type': 'relation', 'id': r['id'], 'tags': r['tags'], 'members': members})

print(f'elements in bbox: {len(elements)}', file=sys.stderr)
json.dump({'elements': elements}, sys.stdout)
