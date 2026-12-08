// "See what it looks like": links that open a spot in Google Earth (3D), Google Maps (satellite, Street View) or Mapillary.
// Only links – Google's terms don't allow showing its imagery next to a non-Google map, and links need no API key.

export interface LookTarget { lat: number; lon: number; ele?: number | null; heading?: number | null }

const norm = (h: number) => Math.round(((h % 360) + 360) % 360);

/** Google Earth Web: oblique 3D view looking at the spot in the given compass direction. */
export function earthUrl({ lat, lon, ele, heading }: LookTarget): string {
  return `https://earth.google.com/web/@${lat.toFixed(6)},${lon.toFixed(6)},${Math.round(ele ?? 0)}a,1200d,35y,${norm(heading ?? 0)}h,60t,0r`;
}

/** Google Maps URL (official, no key): satellite view of the spot. A direct Street View link would almost always end in
 *  "no Street View images" in the mountains (coverage only on roads and a few trails); from the map it is one click on
 *  the pegman, which also shows where images and photo spheres exist. */
export function googleMapsUrl({ lat, lon }: LookTarget): string {
  return `https://www.google.com/maps/@?api=1&map_action=map&center=${lat.toFixed(6)},${lon.toFixed(6)}&zoom=16&basemap=satellite`;
}

/** Mapillary web app: crowd-sourced street and trail photos around the spot. */
export function mapillaryUrl({ lat, lon }: LookTarget): string {
  return `https://www.mapillary.com/app/?lat=${lat.toFixed(6)}&lng=${lon.toFixed(6)}&z=15`;
}

/** Compass bearing from a to b in degrees (0 = north). */
export function bearing(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = Math.PI / 180, y = Math.sin((b.lon - a.lon) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lon - a.lon) * r);
  return norm(Math.atan2(y, x) / r);
}

/** Walking direction at point i of a route (looks ~50 m ahead). */
export function routeHeading(pts: { lat: number; lon: number }[], i: number): number {
  const j = Math.min(pts.length - 1, i + 5), k = j === i ? Math.max(0, i - 5) : i;
  return j === k ? 0 : bearing(pts[Math.min(k, j)], pts[Math.max(k, j)]);
}

/** Direction to look at a slope: against the direction it faces (its aspect = downhill direction). */
export const facing = (aspect: number) => norm(aspect + 180);

export const LOOK_LINKS: { label: string; title: string; url: (t: LookTarget) => string }[] = [
  { label: 'Google Earth 3D', title: 'Gelände in 3D ansehen (Google Earth, meist Sommerbilder)', url: earthUrl },
  { label: 'Google Maps', title: 'Satellitenbild in Google Maps – Street View und Fotos über das gelbe Männchen (im Gebirge selten)', url: googleMapsUrl },
  { label: 'Mapillary', title: 'Fotos von Wegen und Straßen, von Nutzern hochgeladen (Mapillary)', url: mapillaryUrl },
];
