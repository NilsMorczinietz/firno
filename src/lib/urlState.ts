// App state in the URL, so a reload (or a copied link) shows the same thing:
//   path   /            map tab           /touren, /touren/<id>   tours tab (+ open tour)
//          /planen      plan tab          /planen/<id>            open plan (read-only view)
//   query  ebenen=slope,-forest           layers changed against the defaults (empty = defaults)
//          grundkarte=winter              base map
//          ort=47.63000,11.68000&ortname=Buchstein[&orthoehe=1600]   place info
//   hash   #14.20/47.63000/11.68000/30    map: zoom/lat/lon[/bearing] (always 2D after a reload)
// Share links (/s/…) and the pages (/hilfe, /konto, …) keep their own paths.

export type UrlTab = 'map' | 'tours' | 'plan';
export interface UrlView { center: [number, number]; zoom: number; bearing: number }
export interface UrlState {
  tab: UrlTab | null; // null = not an app route (page, share link)
  selectedId: string | null;
  view: UrlView | null;
  /** Layer changes against the defaults; null = not in the URL */
  layers: Record<string, boolean> | null;
  basemap: string | null;
  inspect: { lat: number; lon: number; name?: string; ele?: number } | null;
}

const TAB_PATH: Record<UrlTab, string> = { map: '/', tours: '/touren', plan: '/planen' };

export function isAppRoute(path: string): boolean {
  return path === '/' || /^\/(touren|planen)(\/[^/]+)?\/?$/.test(path);
}

export function routeFor(tab: UrlTab, selectedId: string | null): string {
  return tab !== 'map' && selectedId ? `${TAB_PATH[tab]}/${encodeURIComponent(selectedId)}` : TAB_PATH[tab];
}

export function parseUrl(loc: { pathname: string; search: string; hash: string }): UrlState {
  const out: UrlState = { tab: null, selectedId: null, view: null, layers: null, basemap: null, inspect: null };
  const m = /^\/(touren|planen)(?:\/([^/]+))?\/?$/.exec(loc.pathname);
  if (loc.pathname === '/') out.tab = 'map';
  else if (m) { out.tab = m[1] === 'touren' ? 'tours' : 'plan'; out.selectedId = m[2] ? decodeURIComponent(m[2]) : null; }
  const q = new URLSearchParams(loc.search);
  const ebenen = q.get('ebenen');
  if (ebenen != null) {
    out.layers = {};
    for (const raw of ebenen.split(',').map((x) => x.trim()).filter(Boolean)) {
      const off = raw.startsWith('-');
      const id = off ? raw.slice(1) : raw;
      if (/^[a-zA-Z0-9]+$/.test(id)) out.layers[id] = !off;
    }
  }
  const gk = q.get('grundkarte');
  if (gk && /^[a-z]+$/.test(gk)) out.basemap = gk;
  const ort = q.get('ort')?.split(',').map(Number);
  if (ort && ort.length === 2 && ort.every(Number.isFinite) && Math.abs(ort[0]) <= 90 && Math.abs(ort[1]) <= 180) {
    const h = Number(q.get('orthoehe'));
    out.inspect = { lat: ort[0], lon: ort[1], ...(q.get('ortname') ? { name: q.get('ortname')!.slice(0, 120) } : {}), ...(q.get('orthoehe') && Number.isFinite(h) && h > -500 && h < 9000 ? { ele: Math.round(h) } : {}) };
  }
  const h = loc.hash.replace(/^#/, '').split('/').map(Number);
  if (h.length >= 3 && h.slice(0, 3).every(Number.isFinite) && h[0] >= 0 && h[0] <= 22 && Math.abs(h[1]) <= 85 && Math.abs(h[2]) <= 180) {
    out.view = { zoom: h[0], center: [h[2], h[1]], bearing: Number.isFinite(h[3]) ? h[3] : 0 };
  }
  return out;
}

export function buildUrl(p: { tab: UrlTab; selectedId: string | null; view: UrlView | null; layers: Record<string, boolean>; defaults: Record<string, boolean>; basemap: string; inspect: UrlState['inspect'] }): string {
  const diff = Object.keys(p.layers).filter((k) => k !== 'terrain3d' && !!p.layers[k] !== !!p.defaults[k]).sort().map((k) => (p.layers[k] ? k : `-${k}`));
  const parts = [`ebenen=${diff.join(',')}`, `grundkarte=${p.basemap}`];
  if (p.inspect) {
    parts.push(`ort=${p.inspect.lat.toFixed(5)},${p.inspect.lon.toFixed(5)}`);
    if (p.inspect.name) parts.push(`ortname=${encodeURIComponent(p.inspect.name)}`);
    if (p.inspect.ele != null) parts.push(`orthoehe=${Math.round(p.inspect.ele)}`);
  }
  const v = p.view;
  const hash = v ? `#${v.zoom.toFixed(2)}/${v.center[1].toFixed(5)}/${v.center[0].toFixed(5)}${Math.round(v.bearing) ? `/${Math.round(v.bearing)}` : ''}` : '';
  return `${routeFor(p.tab, p.selectedId)}?${parts.join('&')}${hash}`;
}

/** The URL the page was opened with (read once at start-up). */
export const initialUrl: UrlState = typeof location === 'undefined' ? parseUrl({ pathname: '/', search: '', hash: '' }) : parseUrl(location);
