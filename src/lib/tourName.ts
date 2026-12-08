// Automatic tour name: after the peak or hut the route leads to (as long as the user hasn't typed a name).

import { haversine, type LatLon } from './geo';

export type NameLookup = (lat: number, lon: number, maxDist: number) => string | null;

/** Highest point first (summit, hut on the way up), then the end point of a one-way route. */
export function autoTourName(points: (LatLon & { ele: number | null })[], lookup: NameLookup): string | null {
  if (points.length < 2) return null;
  let top = -1;
  points.forEach((q, i) => { if (q.ele != null && (top < 0 || q.ele > points[top].ele!)) top = i; });
  const start = points[0], end = points[points.length - 1];
  const loop = haversine(start, end) < 300;
  const atTop = top > 0 ? lookup(points[top].lat, points[top].lon, 300) : null;
  if (!atTop) return loop ? null : lookup(end.lat, end.lon, 250);
  if (loop) return atTop;
  const atEnd = lookup(end.lat, end.lon, 250);
  return atEnd && atEnd !== atTop ? `${atTop} – ${atEnd}` : atTop;
}
