// Keeps the URL in step with the app (tab, open tour, place info, layers, base map, map view) and back/forward
// buttons in step with the app. See lib/urlState.ts for the format.

import { useApp, DEFAULT_LAYERS } from '../store/app';
import { buildUrl, parseUrl, isAppRoute, initialUrl, routeFor } from '../lib/urlState';
import { mapView } from '../map/controller';

let timer: ReturnType<typeof setTimeout> | undefined;
let lastRoute: string | null = null;

function write() {
  const s = useApp.getState();
  if (!isAppRoute(location.pathname) || !isAppRoute(s.path)) return; // pages and share links keep their URL
  const selectedId = s.tab !== 'map' ? s.selectedId : null;
  const url = buildUrl({ tab: s.tab, selectedId, view: mapView() ?? initialUrl.view, layers: s.layers, defaults: DEFAULT_LAYERS, basemap: s.basemap, inspect: s.inspect });
  const route = routeFor(s.tab, selectedId);
  if (url === location.pathname + location.search + location.hash) { lastRoute = route; return; }
  // A new history entry when the user moves within the app (tab, tour); otherwise just update the current one
  const push = lastRoute !== null && route !== lastRoute && location.pathname === lastRoute;
  if (push) history.pushState(null, '', url); else history.replaceState(null, '', url);
  lastRoute = route;
  if (s.path !== route) useApp.setState({ path: route });
}
const schedule = () => { clearTimeout(timer); timer = setTimeout(write, 200); };

export function startUrlSync() {
  useApp.subscribe((s, p) => {
    // A tour from the URL that isn't (or no longer) in the list – deleted, or someone else's: back to the list
    if (s.selectedId && s.tracksLoaded && !s.path.startsWith('/s/') && !s.tracks.some((t) => t.id === s.selectedId)) { s.select(null); return; }
    // State changes go into the URL at once (a quick reload must not lose them); map moves are debounced
    if (s.tab !== p.tab || s.selectedId !== p.selectedId || s.inspect !== p.inspect || s.layers !== p.layers || s.basemap !== p.basemap || s.path !== p.path) { clearTimeout(timer); write(); }
    else if (s.focus !== p.focus) schedule();
  });
  window.addEventListener('popstate', () => {
    const u = parseUrl(location);
    if (!u.tab) { useApp.setState({ path: location.pathname }); return; }
    lastRoute = location.pathname;
    useApp.setState({ path: location.pathname, tab: u.tab, selectedId: u.tab !== 'map' ? u.selectedId : null, selectedPoints: null, inspect: u.inspect });
  });
  schedule();
  window.addEventListener('pagehide', write);
}
