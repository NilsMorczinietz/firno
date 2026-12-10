// Which elevation grid defines "the slope" in firno.
//
// The reduction methods judge the steepest part of a slope of about 20 × 20 m. Horn's method on the z13 grid of the
// Mapterhorn elevation model (~6.6 m pixels at 47° N, i.e. a ~13 m baseline; the sources are 0.5–2.5 m lidar models
// in DE/AT/CH/South Tyrol) matches that scale – finer grids pick up small steps and road cuts, coarser grids flatten
// steep terrain. The route check, the tapped-point info and the map (zoom 13–14) therefore all use z13.
//
// The map overview (zoom 11–12, a quarter of the elevation data) and the runout model (z12 windows, for speed) work on
// coarser grids; their slopes get a calibrated offset so that the area per slope class matches z13. Calibration (Dec 2026) on four z11 tiles
// (Nordkette, Buchstein/Tegernsee, Arlberg, Davos): area ≥ 30/35/40° of the z13 slope (mean-pooled) is reached by
// z12 slopes at −0.5…−1.5° and by z11 slopes at −0.75…−2.5°; overlap (IoU) 0.72–0.92 (z12) and 0.65–0.87 (z11).

/** Reference zoom of the slope grid. */
export const SLOPE_Z = 13;

/** Degrees to add to a Horn slope computed on zoom `z` to get the z13-equivalent slope. */
export function slopeBias(z: number): number {
  return z >= SLOPE_Z ? 0 : z === 12 ? 1 : 2;
}
