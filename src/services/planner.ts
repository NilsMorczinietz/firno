// Route planning: waypoints → legs (BRouter on hiking trails or a straight line), elevations from the DEM.
import { useApp, toast } from '../store/app';
import { routeBetween, straightLine, ROUTING_MODES, type AvoidSpot, type RoutingMode } from './places';
import { elevationsFor } from '../lib/dem';
import { friendlyError, NetError } from '../lib/net';
import { haversine, type TrackPoint } from '../lib/geo';
import { loadGeometry, ownerOf, type TrackDoc } from './db';
import { flyToBounds } from '../map/controller';
import { reversePoints } from '../lib/ways';
import { withWinterTrails } from './winterTrails';

type WP = { lat: number; lon: number };
const history: { waypoints: WP[]; legs: TrackPoint[][]; free: boolean[]; avoid: AvoidSpot[] }[] = [];
let ctrl: AbortController | null = null;

export function planPoints(): TrackPoint[] {
  const p = useApp.getState().plan;
  if (p.imported) return p.imported;
  const out: TrackPoint[] = [];
  p.legs.forEach((leg, i) => out.push(...(i === 0 ? leg : leg.slice(1))));
  return out;
}

async function withEle(pts: TrackPoint[]): Promise<TrackPoint[]> {
  if (pts.every((p) => p.ele != null)) return pts;
  const e = await elevationsFor(pts);
  return pts.map((p, i) => ({ ...p, ele: p.ele ?? e[i] }));
}

async function computeLeg(a: WP, b: WP, free: boolean, signal: AbortSignal): Promise<TrackPoint[]> {
  const { routing: mode, avoid } = useApp.getState().plan;
  if (free || mode === 'straight') return withEle(straightLine(a, b));
  try {
    // Ignore avoid spots right at the start/end of the leg – otherwise the router can't find a connection
    const near = avoid.filter((s) => haversine(s, a) > s.r + 80 && haversine(s, b) > s.r + 80);
    return await withWinterTrails(await withEle(await routeBetween(a, b, mode, signal, near)));
  } catch (e) {
    if (e instanceof NetError && e.kind === 'aborted') throw e;
    toast({ kind: 'warn', text: `${friendlyError(e)} Abschnitt wird als gerade Linie gezeichnet.` });
    return withEle(straightLine(a, b));
  }
}

/** Straight placeholder lines shown while a leg is still being routed. They are never kept as a result: a leg
 *  that is still a placeholder when the next change comes (e.g. a quick second click) is routed again. */
const placeholders = new WeakSet<TrackPoint[]>();
const placeholder = (pts: TrackPoint[]) => { placeholders.add(pts); return pts; };
const real = (l: TrackPoint[] | null | undefined) => (l && !placeholders.has(l) ? l : null);

function snapshot() {
  const p = useApp.getState().plan;
  history.push({ waypoints: p.waypoints, legs: p.legs, free: p.free, avoid: p.avoid });
  if (history.length > 50) history.shift();
}

/** `free` defaults to the current per-leg flags (same length as `legs`). */
async function recompute(waypoints: WP[], legs: (TrackPoint[] | null)[], free: boolean[] = useApp.getState().plan.free) {
  const set = useApp.getState().setPlan;
  ctrl?.abort();
  ctrl = new AbortController();
  const signal = ctrl.signal;
  free = legs.map((_, i) => !!free[i]);
  legs = legs.map(real);
  set({ waypoints, free, legs: legs.map((l, i) => l ?? placeholder(straightLine(waypoints[i], waypoints[i + 1]))), busy: legs.some((l) => !l), error: null, dirty: true });
  try {
    const done = await Promise.all(legs.map((l, i) => (l ? Promise.resolve(l) : computeLeg(waypoints[i], waypoints[i + 1], free[i], signal))));
    if (signal.aborted) return;
    set({ legs: done, busy: false });
  } catch (e) {
    if (signal.aborted) return;
    set({ busy: false, error: friendlyError(e) });
  }
}

/** `freehand` overrides the snap setting for the new leg (e.g. Shift-click). */
export function addWaypoint(w: WP, freehand?: boolean) {
  const p = useApp.getState().plan;
  snapshot();
  const waypoints = [...p.waypoints, w];
  const legs: (TrackPoint[] | null)[] = [...p.legs];
  const free = [...p.free];
  if (waypoints.length > 1) { legs.push(null); free.push(freehand ?? !p.snap); }
  void recompute(waypoints, legs, free);
}

export function moveWaypoint(i: number, w: WP) {
  const p = useApp.getState().plan;
  if (i < 0 || i >= p.waypoints.length) return;
  snapshot();
  const waypoints = p.waypoints.map((x, k) => (k === i ? w : x));
  const legs: (TrackPoint[] | null)[] = p.legs.map((l, k) => (k === i - 1 || k === i ? null : l));
  void recompute(waypoints, legs);
}

export function removeWaypoint(i: number) {
  const p = useApp.getState().plan;
  if (i < 0 || i >= p.waypoints.length) return;
  snapshot();
  const waypoints = p.waypoints.filter((_, k) => k !== i);
  let legs: (TrackPoint[] | null)[] = [...p.legs];
  let free = [...p.free];
  if (i === 0) { legs = legs.slice(1); free = free.slice(1); }
  else if (i === p.waypoints.length - 1) { legs = legs.slice(0, -1); free = free.slice(0, -1); }
  else { legs.splice(i - 1, 2, null); free.splice(i - 1, 2, !!free[i - 1] && !!free[i]); }
  void recompute(waypoints, legs, free);
}

export function undo() {
  const h = history.pop();
  if (!h) return;
  ctrl?.abort();
  useApp.getState().setPlan({ waypoints: h.waypoints, legs: h.legs, free: h.free, avoid: h.avoid, busy: false, dirty: true });
  if (h.legs.some((l) => !real(l))) void recompute(h.waypoints, h.legs, h.free); // the state was taken while a leg was still routing
}
export const canUndo = () => history.length > 0;

export function reverseRoute() {
  const p = useApp.getState().plan;
  snapshot();
  if (p.imported) { useApp.getState().setPlan({ imported: reversePoints(p.imported), dirty: true }); return; }
  const legs = [...p.legs].reverse().map((l) => (real(l) ? reversePoints(l) : null));
  if (legs.some((l) => !l)) { void recompute([...p.waypoints].reverse(), legs, [...p.free].reverse()); return; }
  useApp.getState().setPlan({ waypoints: [...p.waypoints].reverse(), legs: legs as TrackPoint[][], free: [...p.free].reverse(), dirty: true });
}

/** Loop tour: back to the start */
export function closeLoop() {
  const p = useApp.getState().plan;
  if (p.waypoints.length < 2) return;
  addWaypoint(p.waypoints[0]);
}

export function setRouting(mode: RoutingMode) {
  const p = useApp.getState().plan;
  useApp.getState().setPlan({ routing: mode, dirty: p.dirty || p.waypoints.length > 1 });
  if (p.waypoints.length > 1) { snapshot(); void recompute(p.waypoints, p.waypoints.slice(1).map((_, i) => (p.free[i] ? p.legs[i] ?? null : null))); }
}

/** Insert an anchor point on leg i near `w`. The leg is split at the nearest point on its line, so nothing is re-routed until
 *  the new point is dragged (then only the two neighbouring legs are recomputed). Returns the new waypoint index. */
export function insertWaypoint(i: number, w: WP): number | null {
  const p = useApp.getState().plan;
  if (p.imported || i < 0 || i >= p.legs.length) return null;
  const leg = p.legs[i];
  if (leg.length < 2 || !real(leg)) return null; // still routing
  // Nearest point on the leg's polyline (local planar projection is accurate enough at this scale)
  const kx = Math.cos((w.lat * Math.PI) / 180);
  let seg = 0, f = 0, best = Infinity;
  for (let j = 0; j < leg.length - 1; j++) {
    const ax = leg[j].lon * kx, ay = leg[j].lat, dx = leg[j + 1].lon * kx - ax, dy = leg[j + 1].lat - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((w.lon * kx - ax) * dx + (w.lat - ay) * dy) / len2)) : 0;
    const d = (ax + t * dx - w.lon * kx) ** 2 + (ay + t * dy - w.lat) ** 2;
    if (d < best) { best = d; seg = j; f = t; }
  }
  const a = leg[seg], b = leg[seg + 1];
  const ele = a.ele != null && b.ele != null ? a.ele + (b.ele - a.ele) * f : a.ele ?? b.ele;
  const pt: TrackPoint = { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f, ele, t: null };
  // too close to the leg's ends: that's the existing waypoint, not a new one
  if (haversine(pt, leg[0]) < 3 || haversine(pt, leg[leg.length - 1]) < 3) return null;
  snapshot();
  const waypoints = [...p.waypoints]; waypoints.splice(i + 1, 0, { lat: pt.lat, lon: pt.lon });
  const legs = [...p.legs]; legs.splice(i, 1, [...leg.slice(0, seg + 1), pt], [pt, ...leg.slice(seg + 1)]);
  const free = [...p.free]; free.splice(i, 1, !!p.free[i], !!p.free[i]);
  useApp.getState().setPlan({ waypoints, legs, free, dirty: true, error: null });
  return i + 1;
}

/** Switch one leg between following paths and a freehand straight line. */
export function setLegFree(i: number, free: boolean) {
  const p = useApp.getState().plan;
  if (p.imported || i < 0 || i >= p.legs.length || !!p.free[i] === free) return;
  snapshot();
  void recompute(p.waypoints, p.legs.map((l, k) => (k === i ? null : l)), p.free.map((f, k) => (k === i ? free : f)));
}

/** Recompute the route, avoiding the given spots (steep/critical slopes, runout zones) where possible.
 *  The spots are remembered until they are reset – including when waypoints are moved. */
export async function rerouteAvoiding(spots: AvoidSpot[]) {
  const p = useApp.getState().plan;
  if (p.waypoints.length < 2 || p.routing === 'straight') return;
  const merged = [...p.avoid];
  for (const s of spots) if (!merged.some((m) => haversine(m, s) < Math.max(m.r, s.r) * 0.6)) merged.push(s);
  snapshot();
  useApp.getState().setPlan({ avoid: merged.slice(-30) });
  await recompute(p.waypoints, p.waypoints.slice(1).map((_, i) => (p.free[i] ? p.legs[i] ?? null : null)));
}

export function clearAvoid() {
  const p = useApp.getState().plan;
  if (!p.avoid.length) return;
  snapshot();
  useApp.getState().setPlan({ avoid: [] });
  void recompute(p.waypoints, p.waypoints.slice(1).map((_, i) => (p.free[i] ? p.legs[i] ?? null : null)));
}

export async function importRoute(points: TrackPoint[], name: string) {
  const set = useApp.getState().setPlan;
  history.length = 0;
  set({ imported: points, waypoints: [], legs: [], name, nameAuto: false, busy: true, drawing: false, error: null, savedId: null, savedOwner: null, dirty: true });
  try {
    const filled = await withEle(points);
    set({ imported: filled, busy: false });
  } catch (e) {
    set({ busy: false, error: friendlyError(e) });
  }
}

export function clearPlan() {
  ctrl?.abort();
  history.length = 0;
  useApp.getState().resetPlan();
}

/** Split a saved route into legs at the waypoints – this keeps the route intact while still making it editable. */
export function splitAtWaypoints(points: TrackPoint[], waypoints: WP[]): TrackPoint[][] | null {
  if (waypoints.length < 2 || points.length < 2) return null;
  const idx = [0];
  for (let k = 1; k < waypoints.length - 1; k++) {
    const from = idx[k - 1];
    let best = Infinity;
    const dist = points.map((q, i) => (i < from ? Infinity : haversine(q, waypoints[k])));
    for (const d of dist) best = Math.min(best, d);
    if (best > 500) return null; // waypoint is not on the route
    // first pass within range (on loop tours the route passes by several times)
    idx.push(dist.findIndex((d) => d <= best + 25));
  }
  idx.push(points.length - 1);
  const legs: TrackPoint[][] = [];
  for (let k = 0; k < idx.length - 1; k++) {
    const leg = points.slice(idx[k], idx[k + 1] + 1);
    legs.push(leg.length > 1 ? leg : [points[idx[k]], points[idx[k]]]);
  }
  return legs;
}

/** Load a saved plan into the planner for editing. "Speichern" then updates this plan. */
export async function openSavedPlan(t: TrackDoc, points: TrackPoint[]) {
  ctrl?.abort();
  history.length = 0;
  const s = useApp.getState();
  s.resetPlan();
  const routing = ROUTING_MODES.find((r) => r === t.plan?.profile) ?? 'hiking-mountain';
  const base = {
    name: t.name, nameAuto: false, date: t.date, condition: t.condition, activity: t.activity, routing, avoid: t.plan?.avoid ?? [],
    startTime: t.plan?.startTime ?? s.plan.startTime, buffer: t.plan?.buffer ?? 1, pauseRatio: t.plan?.pauseRatio ?? null, rests: t.plan?.rests ?? [],
    savedId: t.id, savedOwner: t.ownerUid && t.ownerUid !== s.user?.uid ? t.ownerUid : null, dirty: false, drawing: false, error: null,
  };
  const filled = await withEle(points).catch(() => points);
  const wps = t.plan?.waypoints ?? [];
  const legs = splitAtWaypoints(filled, wps);
  const free = legs ? legs.map((_, i) => !!t.plan?.free?.[i]) : [];
  useApp.getState().setPlan(legs ? { ...base, waypoints: wps, legs, free, imported: null, busy: false } : { ...base, waypoints: [], legs: [], imported: filled, busy: false });
}

/** Ask before replacing the current plan if there are unsaved changes. */
export function confirmReplacePlan(run: () => void, keepId?: string) {
  const s = useApp.getState();
  const p = s.plan;
  if (!p.dirty || (keepId && p.savedId === keepId) || planPoints().length < 2) { run(); return; }
  s.openDialog({
    type: 'confirm', title: 'Ungespeicherte Planung ersetzen?', confirmLabel: 'Ersetzen', danger: true,
    text: `„${p.name}“ hat Änderungen, die noch nicht gespeichert sind. Sie gehen verloren.`,
    onConfirm: run,
  });
}

/** "Route bearbeiten" on a saved plan: open it in the planner (if it is already being edited, just switch there). */
export function editSavedPlan(t: TrackDoc) {
  const s = useApp.getState();
  const go = () => { s.select(null); s.setTab('plan'); flyToBounds(t.bbox); };
  if (s.plan.savedId === t.id) { go(); return; }
  confirmReplacePlan(async () => {
    const uid = s.user?.uid;
    if (!uid) return;
    try {
      const pts = await loadGeometry(ownerOf(t, uid), t.id);
      await openSavedPlan(t, pts);
      go();
    } catch (e) {
      toast({ kind: 'error', text: friendlyError(e, 'Der Plan konnte nicht geladen werden.') });
    }
  });
}
