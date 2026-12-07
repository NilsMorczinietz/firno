// GPX lesen und GPX/KML/GeoJSON schreiben.

import type { TrackPoint } from './geo';

export interface ParsedWaypoint { lat: number; lon: number; ele: number | null; name: string; desc?: string }
export interface ParsedGpx {
  name: string;
  points: TrackPoint[];
  waypoints: ParsedWaypoint[];
  isRoute: boolean; // keine Zeitstempel → geplante Route
  creator?: string;
}

export class GpxError extends Error {}

// Namensraum-unabhängig (GPX 1.0/1.1, mit/ohne Präfix)
const byTag = (el: Element | Document, tag: string): Element[] => {
  const out: Element[] = [];
  const all = el.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) if (all[i].localName === tag) out.push(all[i]);
  return out;
};
const text = (el: Element, tag: string) => byTag(el, tag)[0]?.textContent?.trim() ?? '';

function readPoint(el: Element): TrackPoint | null {
  const lat = Number(el.getAttribute('lat'));
  const lon = Number(el.getAttribute('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  if (lat === 0 && lon === 0) return null;
  const eleS = text(el, 'ele');
  const timeS = text(el, 'time');
  const ele = eleS !== '' && Number.isFinite(Number(eleS)) ? Number(eleS) : null;
  const t = timeS ? Date.parse(timeS) : NaN;
  return { lat, lon, ele, t: Number.isFinite(t) ? t : null };
}

export function parseGpx(xml: string, fileName = 'Tour.gpx'): ParsedGpx {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new GpxError('Die Datei ist kein gültiges GPX (XML-Fehler).');
  const root = doc.documentElement;
  if (!root || root.localName !== 'gpx') throw new GpxError('Die Datei enthält kein GPX. Bitte eine .gpx-Datei wählen.');

  let points: TrackPoint[] = [];
  for (const seg of byTag(doc, 'trkseg')) for (const p of byTag(seg, 'trkpt')) { const pt = readPoint(p); if (pt) points.push(pt); }
  let isRouteEl = false;
  if (!points.length) {
    for (const p of byTag(doc, 'rtept')) { const pt = readPoint(p); if (pt) points.push(pt); }
    isRouteEl = points.length > 0;
  }
  const waypoints: ParsedWaypoint[] = byTag(doc, 'wpt').flatMap((w) => {
    const p = readPoint(w);
    return p ? [{ lat: p.lat, lon: p.lon, ele: p.ele, name: text(w, 'name') || 'Wegpunkt', desc: text(w, 'desc') || undefined }] : [];
  });
  if (points.length < 2) throw new GpxError('In der Datei wurden keine Trackpunkte gefunden.');

  // Zeit nur übernehmen, wenn sie monoton und plausibel ist.
  const timed = points.filter((p) => p.t != null).length;
  if (timed < points.length * 0.9) points = points.map((p) => ({ ...p, t: null }));
  else {
    let last = -Infinity;
    points = points.filter((p) => {
      if (p.t == null) return false;
      if (p.t < last) return false;
      last = p.t;
      return true;
    });
  }
  const hasTime = points.length > 1 && points[0].t != null && points[points.length - 1].t! - points[0].t! > 60_000;
  if (!hasTime) points = points.map((p) => ({ ...p, t: null }));

  const trkName = byTag(doc, 'trk')[0] ? text(byTag(doc, 'trk')[0], 'name') : '';
  const metaName = byTag(doc, 'metadata')[0] ? text(byTag(doc, 'metadata')[0], 'name') : '';
  const rteName = byTag(doc, 'rte')[0] ? text(byTag(doc, 'rte')[0], 'name') : '';
  const name = trkName || rteName || metaName || fileName.replace(/\.gpx$/i, '');
  return { name, points, waypoints, isRoute: isRouteEl || !hasTime, creator: root.getAttribute('creator') ?? undefined };
}

const esc = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!);

export interface ExportMarker { lat: number; lon: number; ele?: number | null; name: string; note?: string }

export function toGpx(name: string, points: TrackPoint[], markers: ExportMarker[] = [], asRoute = false): string {
  const pts = points.map((p) => {
    const ele = p.ele != null ? `<ele>${p.ele.toFixed(1)}</ele>` : '';
    const time = p.t != null ? `<time>${new Date(p.t).toISOString()}</time>` : '';
    const tag = asRoute ? 'rtept' : 'trkpt';
    return `      <${tag} lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">${ele}${time}</${tag}>`;
  }).join('\n');
  const wpts = markers.map((m) => `  <wpt lat="${m.lat.toFixed(6)}" lon="${m.lon.toFixed(6)}">${m.ele != null ? `<ele>${m.ele.toFixed(1)}</ele>` : ''}<name>${esc(m.name)}</name>${m.note ? `<desc>${esc(m.note)}</desc>` : ''}</wpt>`).join('\n');
  const body = asRoute
    ? `  <rte>\n    <name>${esc(name)}</name>\n${pts}\n  </rte>`
    : `  <trk>\n    <name>${esc(name)}</name>\n    <trkseg>\n${pts}\n    </trkseg>\n  </trk>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="firno – firno.de" xmlns="http://www.topografix.com/GPX/1/1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">
  <metadata><name>${esc(name)}</name><time>${new Date().toISOString()}</time></metadata>
${wpts}
${body}
</gpx>
`;
}

export function toKml(name: string, points: TrackPoint[], markers: ExportMarker[] = []): string {
  const coords = points.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)},${(p.ele ?? 0).toFixed(1)}`).join(' ');
  const pms = markers.map((m) => `    <Placemark><name>${esc(m.name)}</name>${m.note ? `<description>${esc(m.note)}</description>` : ''}<Point><coordinates>${m.lon.toFixed(6)},${m.lat.toFixed(6)}</coordinates></Point></Placemark>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${esc(name)}</name>
    <Style id="track"><LineStyle><color>ff2a5bff</color><width>4</width></LineStyle></Style>
    <Placemark><name>${esc(name)}</name><styleUrl>#track</styleUrl><LineString><tessellate>1</tessellate><altitudeMode>clampToGround</altitudeMode><coordinates>${coords}</coordinates></LineString></Placemark>
${pms}
  </Document>
</kml>
`;
}

export function toGeoJSON(name: string, points: TrackPoint[], markers: ExportMarker[] = []): string {
  const fc: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { name, times: points.some((p) => p.t != null) ? points.map((p) => (p.t != null ? new Date(p.t).toISOString() : null)) : undefined },
        geometry: { type: 'LineString', coordinates: points.map((p) => (p.ele != null ? [p.lon, p.lat, p.ele] : [p.lon, p.lat])) },
      },
      ...markers.map((m) => ({ type: 'Feature' as const, properties: { name: m.name, note: m.note ?? '' }, geometry: { type: 'Point' as const, coordinates: [m.lon, m.lat] } })),
    ],
  };
  return JSON.stringify(fc);
}

export function safeFileName(name: string): string {
  const de: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss' };
  return (name || 'tour').replace(/[äöüÄÖÜß]/g, (c) => de[c]).normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').replace(/[^\w\-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, 80) || 'tour';
}
