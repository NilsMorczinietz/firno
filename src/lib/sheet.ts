// Geometrie des Bottom-Sheets auf dem Handy – gemeinsam für Sidebar (Ziehen) und Karte (Ausschnitt freihalten).

export type SheetState = 'peek' | 'half' | 'full';
export const SHEET_STATES: SheetState[] = ['full', 'half', 'peek'];
/** Anteil der Kartenhöhe, den das halb geöffnete Sheet einnimmt. */
export const HALF = 0.48;

let geo = { H: 0, peek: 66 };
export function setSheetGeometry(H: number, peek: number) { geo = { H, peek }; }

/** Sichtbare Höhe des Sheets in px für einen Zustand. */
export function sheetVisible(st: SheetState, g = geo): number {
  const H = g.H || (typeof window !== 'undefined' ? window.innerHeight - 52 : 700);
  return st === 'full' ? H : st === 'half' ? Math.round(H * HALF) : g.peek;
}
