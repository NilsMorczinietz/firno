// Kompakte Text-Kodierung von Tracks (erweiterter Google-Polyline-Algorithmus).
// Format: "f1;<flags>;<t0>;<daten>"  flags: e = Höhe vorhanden, t = Zeit vorhanden
// Pro Punkt Deltas: lat·1e5, lon·1e5, [ele·10], [t in s]. ~10 Byte pro Punkt.

import type { TrackPoint } from './geo';

function encodeValue(v: number, out: string[]) {
  let n = v < 0 ? ~(v << 1) : v << 1;
  while (n >= 0x20) {
    out.push(String.fromCharCode((0x20 | (n & 0x1f)) + 63));
    n >>>= 5;
  }
  out.push(String.fromCharCode(n + 63));
}

export function encodeTrack(points: TrackPoint[]): string {
  const hasEle = points.some((p) => p.ele != null);
  const hasTime = points.length > 0 && points.every((p) => p.t != null);
  const t0 = hasTime ? Math.round(points[0].t! / 1000) : 0;
  const out: string[] = [];
  let pLat = 0, pLon = 0, pEle = 0, pT = t0;
  let lastEle = points.find((p) => p.ele != null)?.ele ?? 0;
  for (const p of points) {
    const lat = Math.round(p.lat * 1e5), lon = Math.round(p.lon * 1e5);
    encodeValue(lat - pLat, out); encodeValue(lon - pLon, out);
    pLat = lat; pLon = lon;
    if (hasEle) {
      if (p.ele != null) lastEle = p.ele;
      const e = Math.round(lastEle * 10);
      encodeValue(e - pEle, out); pEle = e;
    }
    if (hasTime) {
      const t = Math.round(p.t! / 1000);
      encodeValue(t - pT, out); pT = t;
    }
  }
  return `f1;${hasEle ? 'e' : ''}${hasTime ? 't' : ''};${t0};${out.join('')}`;
}

export function decodeTrack(s: string): TrackPoint[] {
  const parts = s.split(';');
  if (parts.length < 4 || parts[0] !== 'f1') throw new Error('Unbekanntes Track-Format');
  const flags = parts[1];
  const hasEle = flags.includes('e'), hasTime = flags.includes('t');
  const t0 = Number(parts[2]);
  const str = parts.slice(3).join(';');
  const pts: TrackPoint[] = [];
  let i = 0, lat = 0, lon = 0, ele = 0, t = t0;
  const next = () => {
    let result = 0, shift = 0, b: number;
    do {
      b = str.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < str.length) {
    lat += next(); lon += next();
    if (hasEle) ele += next();
    if (hasTime) t += next();
    pts.push({ lat: lat / 1e5, lon: lon / 1e5, ele: hasEle ? ele / 10 : null, t: hasTime ? t * 1000 : null });
  }
  return pts;
}
