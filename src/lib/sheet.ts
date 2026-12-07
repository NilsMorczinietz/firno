// Geometry of the mobile bottom sheet – shared by the sidebar (dragging) and the map (keeping the viewport clear).

export type SheetState = 'peek' | 'half' | 'full';
export const SHEET_STATES: SheetState[] = ['full', 'half', 'peek'];
/** Fraction of the map height taken up by the half-open sheet. */
export const HALF = 0.48;

let geo = { H: 0, peek: 66 };
export function setSheetGeometry(H: number, peek: number) { geo = { H, peek }; }

/** Visible height of the sheet in px for a given state. */
export function sheetVisible(st: SheetState, g = geo): number {
  const H = g.H || (typeof window !== 'undefined' ? window.innerHeight - 52 : 700);
  return st === 'full' ? H : st === 'half' ? Math.round(H * HALF) : g.peek;
}
