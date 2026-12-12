// One download per elevation tile for the whole app.
//
// MapLibre (hillshade, 3D terrain), the slope/avalanche workers and point queries all need the same Mapterhorn tiles,
// often at the same moment: at startup three workers and two MapLibre sources asked for overlapping tiles in parallel,
// and the browser cache does not merge parallel requests, so 25 tiles were downloaded 63 times. Every consumer now
// goes through this main-thread broker: requests in flight are shared, recent tiles stay in memory, everything else
// falls back to the HTTP cache / service worker as before.

export const DEM_URL = 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp';

const inflight = new Map<string, Promise<ArrayBuffer | null>>();
const recent = new Map<string, ArrayBuffer>();
/** ≈ 130 kB per tile → ≈ 5 MB */
const RECENT_MAX = 40;

const urlOf = (z: number, x: number, y: number) => DEM_URL.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));

/** Raw WebP bytes of a tile (null = no data there). The buffer is shared: copy it before transferring it anywhere.
 *  `low`: background fetch (tiles only needed off screen), yields bandwidth to visible tiles. */
export function demBytes(z: number, x: number, y: number, low = false): Promise<ArrayBuffer | null> {
  const n = 2 ** z;
  if (y < 0 || y >= n) return Promise.resolve(null);
  x = ((x % n) + n) % n;
  const key = `${z}/${x}/${y}`;
  const hit = recent.get(key);
  if (hit) { recent.delete(key); recent.set(key, hit); return Promise.resolve(hit); }
  let p = inflight.get(key);
  if (p) return p;
  p = fetch(urlOf(z, x, y), low ? ({ priority: 'low' } as RequestInit) : undefined)
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .catch(() => null)
    .then((buf) => {
      inflight.delete(key);
      if (buf) {
        recent.set(key, buf);
        if (recent.size > RECENT_MAX) recent.delete(recent.keys().next().value!);
      }
      return buf;
    });
  inflight.set(key, p);
  return p;
}

/** For tests */
export function resetDemFetch() { inflight.clear(); recent.clear(); }
