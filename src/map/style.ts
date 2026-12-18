// Custom map style based on OpenFreeMap (OpenMapTiles schema) + Mapterhorn terrain.
import type { StyleSpecification, LayerSpecification, ExpressionSpecification, FilterSpecification } from 'maplibre-gl';
import type { Basemap } from '../store/app';

export type ThemeName = 'light' | 'dark';

export interface Palette {
  bg: string; wood: string; grass: string; rock: string; glacier: string; residential: string; winter: string;
  water: string; waterLine: string; roadMajor: string; roadMinor: string; roadCase: string; track: string; path: string;
  rail: string; aerial: string; label: string; labelSoft: string; halo: string; contour: string; contourIndex: string;
  peak: string; boundary: string; wildlife: string; nature: string; shadow: string; highlight: string; accent: string;
  myTracks: string; selected: string; plan: string; casing: string; sky: string; horizon: string; fog: string;
}

const LIGHT_WINTER: Palette = {
  bg: '#f6f7f8', wood: '#d9e3dc', grass: '#f0f2f0', rock: '#e9e7e3', glacier: '#ffffff', residential: '#ebeae7', winter: '#e3edf7',
  water: '#a8c9e2', waterLine: '#7aa9cf', roadMajor: '#ffffff', roadMinor: '#ffffff', roadCase: '#c2c6cb', track: '#8a7f73', path: '#7b4f2c',
  rail: '#8c8f94', aerial: '#1f2328', label: '#24292e', labelSoft: '#5b636b', halo: '#ffffff', contour: '#b39f8a', contourIndex: '#9a8268',
  peak: '#2d3136', boundary: '#8e6fb3', wildlife: '#d6336c', nature: '#2f9e44', shadow: '#4b5d70', highlight: '#ffffff', accent: '#2563eb',
  myTracks: '#64748b', selected: '#2563eb', plan: '#0d9488', casing: '#ffffff', sky: '#cfe0f0', horizon: '#eef3f8', fog: '#f4f6f8',
};
const LIGHT_SUMMER: Palette = {
  ...LIGHT_WINTER,
  bg: '#f2efe9', wood: '#c8deb8', grass: '#e2ecd2', rock: '#e2ddd4', residential: '#e9e5de', winter: '#e6eef5',
};
const DARK: Palette = {
  bg: '#14181c', wood: '#1b2620', grass: '#181d22', rock: '#22262b', glacier: '#2b3138', residential: '#1d2125', winter: '#1a2633',
  water: '#1d3a52', waterLine: '#2c5674', roadMajor: '#3b434b', roadMinor: '#30373e', roadCase: '#1c2024', track: '#7d7468', path: '#d1a171',
  rail: '#5d6369', aerial: '#e6e9ec', label: '#e4e8ec', labelSoft: '#a3acb5', halo: '#14181c', contour: '#4f4840', contourIndex: '#6a6054',
  peak: '#e4e8ec', boundary: '#a58bd0', wildlife: '#f06595', nature: '#51cf66', shadow: '#000000', highlight: '#56616c', accent: '#60a5fa',
  myTracks: '#94a3b8', selected: '#60a5fa', plan: '#2dd4bf', casing: '#0b0d10', sky: '#0d1520', horizon: '#1c2633', fog: '#14181c',
};

/** Base map "Grau": dark grey like the MapLibre dark styles; subtle relief, restrained lines. */
const GREY_DARK: Palette = {
  ...DARK,
  bg: '#1c1f23', wood: '#22272b', grass: '#1f2327', rock: '#272b30', glacier: '#30353b', residential: '#24282d', winter: '#222b35',
  water: '#22313f', waterLine: '#33495c', roadMajor: '#474e56', roadMinor: '#3a4047', roadCase: '#16191c', track: '#80786d', path: '#c99a6b',
  label: '#e6e9ec', labelSoft: '#a4acb5', halo: '#1c1f23', contour: '#3e3e3c', contourIndex: '#57534d', shadow: '#000000', highlight: '#7d8792',
  sky: '#14181d', horizon: '#2a3038', fog: '#1c1f23', casing: '#0e1012',
};

/** "Hell": minimalist light grey map (Positron-like, as in the reference control rooms). */
const GREY_LIGHT: Palette = {
  ...LIGHT_WINTER,
  bg: '#eef0f1', wood: '#e3e7e5', grass: '#eaecec', rock: '#e6e6e4', glacier: '#fafbfc', residential: '#e4e6e8', winter: '#e4ebf2',
  water: '#c9d6e0', waterLine: '#a7bccc', roadMajor: '#ffffff', roadMinor: '#fbfbfc', roadCase: '#d2d6da', track: '#9a9187', path: '#8a6a4c',
  rail: '#a3a7ab', label: '#3b4148', labelSoft: '#7a828a', halo: '#ffffff', contour: '#d3ccc4', contourIndex: '#bdb3a8',
  peak: '#3b4148', shadow: '#7d8995', highlight: '#ffffff', sky: '#dfe6ec', horizon: '#f1f4f6', fog: '#eef0f1',
};

export function palette(theme: ThemeName, basemap: Basemap, relief3d = false): Palette {
  if (basemap === 'dark') return GREY_DARK; // "Dunkel": dark grey map, independent of the app theme
  if (basemap === 'light') return GREY_LIGHT;
  void relief3d;
  if (theme === 'dark') return DARK;
  return basemap === 'standard' ? LIGHT_SUMMER : LIGHT_WINTER;
}

export const DEM_TILES = ['https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'];
/** Same tiles through the shared download broker (src/lib/demFetch.ts, protocol registered in controller.ts) */
const DEM_SHARED = ['demtile://{z}/{x}/{y}'];
const FONT = ['Noto Sans Regular'];
const FONT_B = ['Noto Sans Bold'];
const FONT_I = ['Noto Sans Italic'];
/** Core area with our own tiles (hiking trails: scripts/fetch-trails.mjs, contour lines: scripts/build-contours.mjs)
 *  – no tiles are requested outside it. */
/** Wildlife protection and refuge areas in the OpenFreeMap tiles (layer "park") – also used for the route check (controller.ts). */
export const WILDLIFE_FILTER: ['match', ['get', string], string[], boolean, boolean] = ['match', ['get', 'class'], ['wildlife_refuge', 'Schongebiet', 'Gebietsverbot', 'Wildschutzgebiet', 'Wild-Schongebiet'], true, false];

export const CORE_BOUNDS: [number, number, number, number] = [9.6, 47.15, 13.2, 47.95];
/** Up to this zoom (exclusive), contour lines in the core area come from precomputed tiles, above it from the device. */
export const CONTOUR_PRE_MAXZOOM = 14;
const NAME: ExpressionSpecification = ['coalesce', ['get', 'name:de'], ['get', 'name_de'], ['get', 'name']];

type L = LayerSpecification & { metadata?: { g?: string; b?: string } };
const g = (group: string) => ({ g: group });
/** Kinds of the avalanche data set shown by the „known avalanche paths“ layer (the rest are structures). */
const AV_PATH_KINDS = ['path', 'zone', 'event'];

/** 1×1 transparent PNG as a placeholder for image sources. */
export const BLANK_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

export interface StyleOpts { theme: ThemeName; basemap: Basemap; contourUrl: string | null; relief3d?: boolean; riskVersion?: number; sat?: { tiles: string[]; maxzoom: number; opacity: number } }

export function buildStyle({ theme: uiTheme, basemap, contourUrl, relief3d = false, riskVersion = 0, sat }: StyleOpts): StyleSpecification {
  const p = palette(uiTheme, basemap, relief3d);
  // The two greyscale maps have a fixed brightness – treat relief/labels accordingly.
  const theme: ThemeName = basemap === 'dark' ? 'dark' : basemap === 'light' ? 'light' : uiTheme;
  const raster = basemap === 'satellite' || basemap === 'aerial';
  const vis = (on: boolean) => (on ? 'visible' : 'none') as 'visible' | 'none';
  const roads = (classes: string[]): FilterSpecification => ['all', ['==', ['geometry-type'], 'LineString'], ['in', ['get', 'class'], ['literal', classes]]];
  const halo = { 'text-halo-color': p.halo, 'text-halo-width': 1.4, 'text-halo-blur': 0.3 };
  // Avalanche data: violet structures (distinct from the red/orange avalanche check), brown dams, grey galleries
  const dark = theme === 'dark';
  const avLine = ['match', ['get', 'k'], 'support', dark ? '#b197fc' : '#5f3dc4', 'dam', dark ? '#e0a96d' : '#8d5524', 'shed', dark ? '#ced4da' : '#495057', 'blast', dark ? '#f783ac' : '#c2255c', 'hazard', dark ? '#ffa94d' : '#d9480f', 'event', dark ? '#e599f7' : '#9c36b5', dark ? '#b197fc' : '#5f3dc4'] as unknown as string;
  const avFill = ['match', ['get', 'k'], 'zone', ['match', ['get', 'v'], 'red', '#e03131', 'yellow', '#f2b705', 'blue', '#1c7ed6', '#e03131'], 'event', dark ? '#e599f7' : '#9c36b5', 'hazard', dark ? '#ffa94d' : '#d9480f', dark ? '#b197fc' : '#7048e8'] as unknown as string;
  // Waymarked hiking trails: long-distance trails stronger (raspberry), regional and local routes violet
  const trailColor: ExpressionSpecification = ['match', ['get', 'l'], 2, theme === 'dark' ? '#f472b6' : '#be185d', theme === 'dark' ? '#c084fc' : '#8b2fc9'];
  // Piste colors (piste map convention); black turns light on dark maps
  const pc = theme === 'dark'
    ? { novice: '#51cf66', easy: '#4dabf7', intermediate: '#ff6b6b', advanced: '#f1f3f5', freeride: '#ffa94d', other: '#adb5bd', nordic: '#9775fa', hike: '#f06595', skitour: '#ff922b', sled: '#d8b47e' }
    : { novice: '#2f9e44', easy: '#1c7ed6', intermediate: '#e03131', advanced: '#212529', freeride: '#e8590c', other: '#868e96', nordic: '#6741d9', hike: '#c2255c', skitour: '#e8590c', sled: '#8d6e3f' };
  const pisteColor: ExpressionSpecification = ['match', ['coalesce', ['get', 'd'], ''], 'novice', pc.novice, 'easy', pc.easy, 'intermediate', pc.intermediate, ['advanced', 'expert'], pc.advanced, ['freeride', 'extreme'], pc.freeride, pc.other];
  const pisteLine = (t: string): ExpressionSpecification => ['all', ['==', ['get', 't'], t], ['!=', ['get', 'a'], 1]];

  const layers: L[] = [
    { id: 'bg', type: 'background', paint: { 'background-color': p.bg } },
    // Land cover as one layer (instead of four) – fewer draw calls per frame while panning
    {
      id: 'landcover', type: 'fill', source: 'ofm', 'source-layer': 'landcover', filter: ['in', ['get', 'class'], ['literal', ['ice', 'wood', 'grass', 'farmland', 'wetland', 'rock', 'sand']]],
      // Draw order as with the former separate layers: glacier, forest, meadow, rock
      layout: { 'fill-sort-key': ['match', ['get', 'class'], 'ice', 0, 'wood', 1, ['rock', 'sand'], 3, 2] },
      paint: {
        'fill-color': ['match', ['get', 'class'], 'ice', p.glacier, 'wood', p.wood, ['rock', 'sand'], p.rock, p.grass],
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 6, ['match', ['get', 'class'], 'wood', 0.6, ['ice', 'rock', 'sand'], 0.9, 0.7], 12, ['match', ['get', 'class'], 'wood', 1, ['ice', 'rock', 'sand'], 0.9, 0.7]],
      },
      metadata: { b: 'vector' },
    },
    { id: 'lu-residential', type: 'fill', source: 'ofm', 'source-layer': 'landuse', filter: ['in', ['get', 'class'], ['literal', ['residential', 'commercial', 'industrial', 'retail', 'neighbourhood', 'suburb', 'quarter']]], paint: { 'fill-color': p.residential, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0.5, 13, 0.9] }, metadata: { b: 'vector' } },
    { id: 'lu-winter', type: 'fill', source: 'ofm', 'source-layer': 'landuse', filter: ['==', ['get', 'class'], 'winter_sports'], paint: { 'fill-color': p.winter, 'fill-opacity': 0.55 }, metadata: { g: 'pistes', b: 'vector' } },
    { id: 'water', type: 'fill', source: 'ofm', 'source-layer': 'water', filter: ['!=', ['get', 'brunnel'], 'tunnel'], paint: { 'fill-color': p.water }, metadata: { b: 'vector' } },
    { id: 'waterway', type: 'line', source: 'ofm', 'source-layer': 'waterway', filter: ['!=', ['get', 'brunnel'], 'tunnel'], paint: { 'line-color': p.waterLine, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.4, 14, ['match', ['get', 'class'], 'river', 2.4, 1]] }, metadata: { b: 'vector' } },

    // Aerial imagery
    { id: 'sat', type: 'raster', source: 'sat', layout: { visibility: vis(basemap === 'satellite') }, paint: { 'raster-fade-duration': 150 }, metadata: { b: 'satellite' } },
    { id: 'aerial-base', type: 'raster', source: 'sat', layout: { visibility: vis(basemap === 'aerial') }, paint: { 'raster-fade-duration': 150 }, metadata: { b: 'aerial' } },
    // National aerial imagery stacked: Switzerland (SWISSIMAGE also covers the border areas) < Austria < Bavaria.
    // The ortho:// protocol makes white areas outside each country transparent (controller.ts).
    { id: 'aerial-ch', type: 'raster', source: 'aerial-ch', minzoom: 8, layout: { visibility: vis(basemap === 'aerial') }, paint: { 'raster-fade-duration': 150 }, metadata: { b: 'aerial' } },
    { id: 'aerial-at', type: 'raster', source: 'aerial-at', minzoom: 8, layout: { visibility: vis(basemap === 'aerial') }, paint: { 'raster-fade-duration': 150 }, metadata: { b: 'aerial' } },
    { id: 'aerial', type: 'raster', source: 'aerial', minzoom: 9, layout: { visibility: vis(basemap === 'aerial') }, paint: { 'raster-fade-duration': 150 }, metadata: { b: 'aerial' } },

    // Relief
    {
      id: 'hillshade', type: 'hillshade', source: 'hillshade',
      paint: {
        'hillshade-shadow-color': p.shadow, 'hillshade-highlight-color': p.highlight, 'hillshade-accent-color': p.shadow,
        'hillshade-exaggeration': raster ? 0.15 : basemap === 'light' ? 0.2 : theme === 'dark' ? 0.55 : 0.42, 'hillshade-illumination-direction': 315, 'hillshade-illumination-anchor': 'viewport',
      },
      metadata: g('hillshade'),
    },
    { id: 'satnow2', type: 'raster', source: 'satnow2', layout: { visibility: sat ? 'visible' : 'none' }, paint: { 'raster-opacity': sat?.opacity ?? 1, 'raster-fade-duration': 150 }, metadata: { g: 'satNow', b: 'sat2' } },
    { id: 'satnow', type: 'raster', source: 'satnow', layout: { visibility: sat ? 'visible' : 'none' }, paint: { 'raster-opacity': sat?.opacity ?? 1, 'raster-fade-duration': 150 }, metadata: g('satNow') },
    { id: 'slope', type: 'raster', source: 'slope', minzoom: 11, paint: { 'raster-opacity': 0.62, 'raster-resampling': 'nearest', 'raster-fade-duration': 100 }, metadata: g('slope') },
    { id: 'avterrain', type: 'raster', source: 'avterrain', minzoom: 11, paint: { 'raster-opacity': dark ? 0.75 : 0.6, 'raster-resampling': 'linear', 'raster-fade-duration': 100 }, metadata: g('avTerrain') },
    { id: 'risk', type: 'raster', source: 'risk', minzoom: 11, paint: { 'raster-opacity': 0.62, 'raster-resampling': 'nearest', 'raster-fade-duration': 100 }, metadata: g('risk') },
    // DWD: overview frame of the Alps (instant, from the wx function) and the sharp image of the viewport on top
    { id: 'snowfc', type: 'raster', source: 'snowfc', paint: { 'raster-opacity': 0.6, 'raster-fade-duration': 0, 'raster-resampling': 'linear' }, metadata: g('snowFc') },
    { id: 'snowfc-hi', type: 'raster', source: 'snowfc-hi', paint: { 'raster-opacity': 0.6, 'raster-fade-duration': 0, 'raster-resampling': 'linear' }, metadata: g('snowFc') },
    { id: 'radar', type: 'raster', source: 'radar', paint: { 'raster-opacity': 0.72, 'raster-fade-duration': 0, 'raster-resampling': 'nearest' }, metadata: g('radar') },
    { id: 'radar-hi', type: 'raster', source: 'radar-hi', paint: { 'raster-opacity': 0.72, 'raster-fade-duration': 0, 'raster-resampling': 'nearest' }, metadata: g('radar') },

    // Protected areas
    { id: 'wildlife-fill', type: 'fill', source: 'ofm', 'source-layer': 'park', minzoom: 10, filter: WILDLIFE_FILTER, paint: { 'fill-color': p.wildlife, 'fill-opacity': 0.07 }, metadata: g('wildlife') },
    { id: 'wildlife-line', type: 'line', source: 'ofm', 'source-layer': 'park', minzoom: 10, filter: WILDLIFE_FILTER, paint: { 'line-color': p.wildlife, 'line-width': 1.4, 'line-dasharray': [3, 2], 'line-opacity': 0.8 }, metadata: g('wildlife') },
    { id: 'nature-line', type: 'line', source: 'ofm', 'source-layer': 'park', minzoom: 9, filter: ['match', ['get', 'class'], ['nature_reserve', 'national_park', 'protected_area'], true, false], paint: { 'line-color': p.nature, 'line-width': 1.2, 'line-dasharray': [4, 2], 'line-opacity': 0.6 }, metadata: g('wildlife') },

    // Avalanche regions
    { id: 'aval-fill', type: 'fill', source: 'avalanche', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 7, 0.45, 12, 0.22] }, metadata: g('avalanche') },
    { id: 'aval-line', type: 'line', source: 'avalanche', paint: { 'line-color': theme === 'dark' ? '#e4e8ec' : '#2d3136', 'line-width': 1, 'line-opacity': 0.55 }, metadata: g('avalanche') },
  ];

  // Contour lines: precomputed up to z13 in the core area ("-pre"), otherwise computed on the device from the elevation model
  const contourLines = (src: string, sfx: string, maxzoom?: number): L[] => [
    { id: `contour${sfx}`, type: 'line', source: src, 'source-layer': 'contours', minzoom: 11, ...(maxzoom ? { maxzoom } : {}), filter: ['!=', ['get', 'level'], 1], paint: { 'line-color': p.contour, 'line-width': 0.6, 'line-opacity': raster ? 0.5 : 0.75 }, metadata: g('contours') },
    { id: `contour-index${sfx}`, type: 'line', source: src, 'source-layer': 'contours', minzoom: 10, ...(maxzoom ? { maxzoom } : {}), filter: ['==', ['get', 'level'], 1], paint: { 'line-color': p.contourIndex, 'line-width': 1.1, 'line-opacity': raster ? 0.6 : 0.9 }, metadata: g('contours') },
  ];
  const contourLabel = (src: string, sfx: string, maxzoom?: number): L => ({ id: `contour-label${sfx}`, type: 'symbol', source: src, 'source-layer': 'contours', minzoom: 12, ...(maxzoom ? { maxzoom } : {}), filter: ['==', ['get', 'level'], 1], layout: { 'symbol-placement': 'line', 'text-field': ['concat', ['number-format', ['get', 'ele'], {}], ''], 'text-font': FONT, 'text-size': 10, 'symbol-spacing': 320 }, paint: { 'text-color': p.contourIndex, ...halo }, metadata: g('contours') });
  layers.push(...contourLines('contours-pre', '-pre', CONTOUR_PRE_MAXZOOM));
  if (contourUrl) layers.push(...contourLines('contours', ''));

  layers.push(
    // Roads
    // Forest: OpenStreetMap wood/forest in the far overview, from zoom 9 the canopy height map (dense forest, open
    // forest, dwarf pine) – the same data the avalanche check uses (scripts/build-forest.mjs)
    { id: 'forest-fill', type: 'fill', source: 'ofm', 'source-layer': 'landcover', minzoom: 7, maxzoom: 9, filter: ['==', ['get', 'class'], 'wood'],
      paint: { 'fill-color': theme === 'dark' ? '#3f9a62' : '#2f7d4f', 'fill-opacity': raster ? 0.16 : 0.14 }, metadata: { g: 'forest' } },
    { id: 'forest-cover', type: 'raster', source: 'forestcov', minzoom: 9,
      paint: { 'raster-opacity': ['interpolate', ['linear'], ['zoom'], 9, raster ? 0.35 : 0.3, 13, raster ? 0.5 : 0.45], 'raster-resampling': 'linear', 'raster-fade-duration': 100, ...(theme === 'dark' ? { 'raster-brightness-min': 0.2 } : {}) }, metadata: { g: 'forest' } },
    { id: 'road-case', type: 'line', source: 'ofm', 'source-layer': 'transportation', minzoom: 8, filter: roads(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': p.roadCase, 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 8, 1.2, 12, 4, 16, 14] }, metadata: g('roads') },
    { id: 'road-minor', type: 'line', source: 'ofm', 'source-layer': 'transportation', minzoom: 12, filter: roads(['minor', 'service']), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': raster ? 'rgba(255,255,255,0.75)' : p.roadMinor, 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 12, 1, 16, 7] }, metadata: g('roads') },
    { id: 'road', type: 'line', source: 'ofm', 'source-layer': 'transportation', minzoom: 7, filter: roads(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['match', ['get', 'class'], ['motorway', 'trunk'], theme === 'dark' ? '#6b5a3a' : '#f7d58b', p.roadMajor], 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 7, 0.6, 12, 2.6, 16, 11] }, metadata: g('roads') },
    // Tracks & paths
    { id: 'trails-band', type: 'line', source: 'trails', 'source-layer': 'trails', minzoom: 12.5, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': trailColor, 'line-opacity': ['interpolate', ['linear'], ['zoom'], 12.5, 0, 14, theme === 'dark' ? 0.32 : 0.26], 'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 12.5, 3, 14, 7, 17, 22] }, metadata: g('trails') },
    { id: 'track', type: 'line', source: 'ofm', 'source-layer': 'transportation', minzoom: 12, filter: roads(['track']), paint: { 'line-color': raster ? '#f1e3c6' : p.track, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.7, 16, 2.2], 'line-dasharray': [4, 1.5] }, metadata: g('paths') },
    { id: 'path', type: 'line', source: 'ofm', 'source-layer': 'transportation', minzoom: 12, filter: roads(['path']), paint: { 'line-color': raster ? '#ffd8a8' : p.path, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.6, 16, 1.8], 'line-dasharray': [2, 1.4] }, metadata: g('paths') },
    { id: 'rail', type: 'line', source: 'ofm', 'source-layer': 'transportation', minzoom: 9, filter: roads(['rail', 'transit']), paint: { 'line-color': p.rail, 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.6, 15, 2], 'line-dasharray': [3, 2] }, metadata: g('transit') },
    { id: 'boundary', type: 'line', source: 'ofm', 'source-layer': 'boundary', filter: ['all', ['<=', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]], paint: { 'line-color': p.boundary, 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 1, 12, 2.5], 'line-dasharray': [5, 2, 1, 2], 'line-opacity': 0.85 } },

    // Winter sports
    // Pistes & cross-country tracks as vectors (OpenStreetMap, bundled) – sharp at every zoom, colors as on piste maps
    // outside the core area: OpenSnowMap raster tiles (the ext:// protocol skips the core area)
    { id: 'pistes-ext', type: 'raster', source: 'pistes-ext', minzoom: 9, paint: { 'raster-opacity': 0.9, 'raster-fade-duration': 150 }, metadata: { g: 'pistes' } },
    { id: 'pistes-area', type: 'fill', source: 'pistes', 'source-layer': 'pistes', minzoom: 11, filter: ['==', ['get', 'a'], 1], paint: { 'fill-color': pisteColor, 'fill-opacity': theme === 'dark' ? 0.16 : 0.12 }, metadata: g('pistes') },
    { id: 'pistes-down-case', type: 'line', source: 'pistes', 'source-layer': 'pistes', minzoom: 10, filter: pisteLine('downhill'), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': p.halo, 'line-opacity': 0.9, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2.4, 13, 3.8, 16, 6.5] }, metadata: g('pistes') },
    { id: 'pistes-down', type: 'line', source: 'pistes', 'source-layer': 'pistes', minzoom: 10, filter: ['all', pisteLine('downhill'), ['!', ['in', ['coalesce', ['get', 'd'], ''], ['literal', ['freeride', 'extreme']]]]], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': pisteColor, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.2, 13, 2.2, 16, 4] }, metadata: g('pistes') },
    { id: 'pistes-free', type: 'line', source: 'pistes', 'source-layer': 'pistes', minzoom: 11, filter: ['all', pisteLine('downhill'), ['in', ['coalesce', ['get', 'd'], ''], ['literal', ['freeride', 'extreme']]]], paint: { 'line-color': pisteColor, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.2, 16, 3], 'line-dasharray': [2.5, 1.5] }, metadata: g('pistes') },
    { id: 'pistes-nordic', type: 'line', source: 'pistes', 'source-layer': 'pistes', minzoom: 10, filter: pisteLine('nordic'), paint: { 'line-color': pc.nordic, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 13, 1.8, 16, 3], 'line-dasharray': [3, 1.6] }, metadata: g('pistes') },
    { id: 'pistes-hike', type: 'line', source: 'pistes', 'source-layer': 'pistes', minzoom: 11, filter: pisteLine('hike'), layout: { 'line-cap': 'round' }, paint: { 'line-color': pc.hike, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.6, 16, 3.4], 'line-dasharray': [0.1, 1.8] }, metadata: g('pistes') },
    { id: 'pistes-skitour', type: 'line', source: 'pistes', 'source-layer': 'pistes', minzoom: 11, filter: pisteLine('skitour'), paint: { 'line-color': pc.skitour, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.1, 16, 2.6], 'line-dasharray': [1.6, 1.6] }, metadata: g('pistes') },
    { id: 'pistes-sled', type: 'line', source: 'pistes', 'source-layer': 'pistes', minzoom: 11, filter: ['any', pisteLine('sled'), pisteLine('snow_park')], paint: { 'line-color': pc.sled, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.2, 16, 3], 'line-dasharray': [2, 1] }, metadata: g('pistes') },
    { id: 'pistes-label', type: 'symbol', source: 'pistes', 'source-layer': 'pistes', minzoom: 13.5, filter: ['all', ['has', 'n'], ['!=', ['get', 'a'], 1]], layout: { 'symbol-placement': 'line', 'symbol-spacing': 320, 'text-field': ['get', 'n'], 'text-font': FONT_B, 'text-size': 10.5, 'text-max-angle': 30 }, paint: { 'text-color': ['match', ['get', 't'], 'downhill', pisteColor, 'nordic', pc.nordic, 'hike', pc.hike, 'skitour', pc.skitour, pc.sled], ...halo }, metadata: g('pistes') },
    { id: 'aerialway-case', type: 'line', source: 'ofm', 'source-layer': 'transportation', minzoom: 10, filter: roads(['aerialway']), paint: { 'line-color': p.halo, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2.5, 16, 5] }, metadata: g('lifts') },
    { id: 'aerialway', type: 'line', source: 'ofm', 'source-layer': 'transportation', minzoom: 10, filter: roads(['aerialway']), paint: { 'line-color': p.aerial, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 16, 2], 'line-dasharray': ['match', ['get', 'subclass'], ['drag_lift', 't-bar', 'j-bar', 'platter', 'rope_tow', 'magic_carpet'], ['literal', [1, 1.5]], ['literal', [6, 1]]] }, metadata: g('lifts') },

    // Waymarked hiking trails (own vector tiles from OSM routes): line up to z14, then narrow on top of the colored band
    // outside the core area: Waymarked Trails raster tiles (the ext:// protocol skips the core area)
    { id: 'trails-ext', type: 'raster', source: 'trails-ext', minzoom: 8, paint: { 'raster-opacity': theme === 'dark' ? 0.75 : 0.85, 'raster-fade-duration': 150 }, metadata: { g: 'trails' } },
    { id: 'trails-case', type: 'line', source: 'trails', 'source-layer': 'trails', minzoom: 8, maxzoom: 15, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': p.halo, 'line-opacity': ['interpolate', ['linear'], ['zoom'], 13.5, theme === 'dark' ? 0.55 : 0.8, 14.5, 0], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, ['+', 1.6, ['*', 0.5, ['get', 'l']]], 13, ['+', 3.6, ['*', 0.5, ['get', 'l']]]] }, metadata: g('trails') },
    { id: 'trails-line', type: 'line', source: 'trails', 'source-layer': 'trails', minzoom: 8, layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['get', 'l'] }, paint: { 'line-color': trailColor, 'line-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0.85, 11, 0.95, 14, 0.95, 15.5, 0.75], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, ['+', 0.7, ['*', 0.35, ['get', 'l']]], 11, ['+', 1.2, ['*', 0.4, ['get', 'l']]], 13, ['+', 1.8, ['*', 0.4, ['get', 'l']]], 16, ['+', 1.8, ['*', 0.3, ['get', 'l']]]] }, metadata: g('trails') },

    // Via ferratas (black with crosses), secured paths (black with cross bars), alpine routes T4–T6 (blue dashed)
    { id: 'via-ferrata-case', type: 'line', source: 'via-ferrata', 'source-layer': 'via-ferrata', minzoom: 11, filter: ['!=', ['get', 'k'], 'alpine'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': p.halo, 'line-opacity': 0.85, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 2.6, 16, 5.5] }, metadata: g('viaFerrata') },
    { id: 'via-ferrata-alpine', type: 'line', source: 'via-ferrata', 'source-layer': 'via-ferrata', minzoom: 11, filter: ['==', ['get', 'k'], 'alpine'], layout: { 'line-join': 'round' }, paint: { 'line-color': theme === 'dark' ? '#74c0fc' : '#1971c2', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.1, 16, 2.6], 'line-dasharray': [2.2, 1.4] }, metadata: g('viaFerrata') },
    { id: 'via-ferrata-line', type: 'line', source: 'via-ferrata', 'source-layer': 'via-ferrata', minzoom: 11, filter: ['!=', ['get', 'k'], 'alpine'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': theme === 'dark' ? '#f1f3f5' : '#16191c', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.2, 16, 2.6] }, metadata: g('viaFerrata') },
    { id: 'via-ferrata-sym', type: 'symbol', source: 'via-ferrata', 'source-layer': 'via-ferrata', minzoom: 12.5, filter: ['!=', ['get', 'k'], 'alpine'], layout: { 'symbol-placement': 'line', 'symbol-spacing': ['interpolate', ['linear'], ['zoom'], 12.5, 14, 16, 22], 'icon-image': ['match', ['get', 'k'], 'vf', 'vf-cross', 'vf-rung'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 12.5, 0.6, 16, 0.95], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'map' }, metadata: g('viaFerrata') },
    { id: 'via-ferrata-label', type: 'symbol', source: 'via-ferrata', 'source-layer': 'via-ferrata', minzoom: 13.5, filter: ['!=', ['get', 'k'], 'alpine'], layout: { 'symbol-placement': 'line', 'symbol-spacing': 320, 'text-field': ['case', ['==', ['get', 'k'], 'vf'], ['concat', 'Klettersteig', ['case', ['has', 'g'], ['concat', ' ', ['get', 'g']], '']], 'gesichert'], 'text-font': FONT_B, 'text-size': 10.5, 'text-offset': [0, -0.9], 'text-optional': true }, paint: { 'text-color': theme === 'dark' ? '#f1f3f5' : '#16191c', ...halo }, metadata: g('viaFerrata') },
    { id: 'via-ferrata-hit', type: 'line', source: 'via-ferrata', 'source-layer': 'via-ferrata', minzoom: 12, paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 14 }, metadata: g('viaFerrata') },

    // Avalanche structures and known avalanche terrain (src/lib/avalancheData.ts, loaded per view by the controller):
    // official paths/zones as tinted areas, structures as violet lines (rows of snow bridges read as stripes),
    // dams brown, galleries grey dashed, blasting installations and documented events as dots.
    { id: 'av-zone-fill', type: 'fill', source: 'avdata', minzoom: 10, filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['in', ['get', 'k'], ['literal', AV_PATH_KINDS]]], paint: { 'fill-color': avFill, 'fill-opacity': ['match', ['get', 'k'], 'zone', 0.2, 'event', 0.18, 0.1] }, metadata: g('avPaths') },
    { id: 'av-zone-line', type: 'line', source: 'avdata', minzoom: 10, filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['in', ['get', 'k'], ['literal', AV_PATH_KINDS]]], paint: { 'line-color': avFill, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.8, 15, 1.8], 'line-opacity': 0.8, 'line-dasharray': [3, 2] }, metadata: g('avPaths') },
    { id: 'av-hazard-fill', type: 'fill', source: 'avdata', minzoom: 10, filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['!', ['in', ['get', 'k'], ['literal', AV_PATH_KINDS]]]], paint: { 'fill-color': avLine, 'fill-opacity': 0.12 }, metadata: g('avStructures') },
    { id: 'av-hazard-line', type: 'line', source: 'avdata', minzoom: 10, filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['!', ['in', ['get', 'k'], ['literal', AV_PATH_KINDS]]]], paint: { 'line-color': avLine, 'line-width': 1.4, 'line-dasharray': [2, 1.5] }, metadata: g('avStructures') },
    { id: 'av-case', type: 'line', source: 'avdata', minzoom: 12, filter: ['all', ['in', ['geometry-type'], ['literal', ['LineString', 'MultiLineString']]], ['in', ['get', 'k'], ['literal', ['support', 'dam', 'shed']]]], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': p.halo, 'line-opacity': 0.8, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 3, 16, 6.5] }, metadata: g('avStructures') },
    { id: 'av-line', type: 'line', source: 'avdata', minzoom: 10, filter: ['all', ['in', ['geometry-type'], ['literal', ['LineString', 'MultiLineString']]], ['!', ['in', ['get', 'k'], ['literal', ['shed', ...AV_PATH_KINDS]]]]], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': avLine, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, ['match', ['get', 'k'], 'dam', 1.6, 1], 13, ['match', ['get', 'k'], 'dam', 3, 1.8], 16, ['match', ['get', 'k'], 'dam', 5.5, 3.6]] }, metadata: g('avStructures') },
    { id: 'av-shed', type: 'line', source: 'avdata', minzoom: 10, filter: ['all', ['in', ['geometry-type'], ['literal', ['LineString', 'MultiLineString']]], ['==', ['get', 'k'], 'shed']], paint: { 'line-color': avLine, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.6, 16, 6], 'line-dasharray': [1.2, 0.6] }, metadata: g('avStructures') },
    { id: 'av-path-line', type: 'line', source: 'avdata', minzoom: 10, filter: ['all', ['in', ['geometry-type'], ['literal', ['LineString', 'MultiLineString']]], ['in', ['get', 'k'], ['literal', AV_PATH_KINDS]]], paint: { 'line-color': avFill, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.2, 16, 3], 'line-dasharray': [3, 2] }, metadata: g('avPaths') },
    { id: 'av-points', type: 'circle', source: 'avdata', minzoom: 10, filter: ['all', ['==', ['geometry-type'], 'Point'], ['!', ['in', ['get', 'k'], ['literal', AV_PATH_KINDS]]]], paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 3, 15, 6.5], 'circle-color': avLine, 'circle-stroke-color': p.halo, 'circle-stroke-width': 1.6 }, metadata: g('avStructures') },
    { id: 'av-events', type: 'circle', source: 'avdata', minzoom: 9, filter: ['all', ['==', ['geometry-type'], 'Point'], ['in', ['get', 'k'], ['literal', AV_PATH_KINDS]]], paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 2.5, 15, 6], 'circle-color': avFill, 'circle-stroke-color': p.halo, 'circle-stroke-width': 1.4, 'circle-opacity': 0.85 }, metadata: g('avPaths') },
    { id: 'av-label', type: 'symbol', source: 'avdata', minzoom: 14, filter: ['all', ['==', ['geometry-type'], 'Point'], ['==', ['get', 'k'], 'blast']], layout: { 'text-field': 'Sprenganlage', 'text-font': FONT_B, 'text-size': 10.5, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-optional': true }, paint: { 'text-color': avLine, ...halo }, metadata: g('avStructures') },
    { id: 'av-hit-s', type: 'line', source: 'avdata', minzoom: 11, filter: ['all', ['!=', ['geometry-type'], 'Point'], ['!', ['in', ['get', 'k'], ['literal', AV_PATH_KINDS]]]], paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 14 }, metadata: g('avStructures') },

    // Own tours & planning
    { id: 'mytracks', type: 'line', source: 'mytracks', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': p.myTracks, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.5, 14, 3], 'line-opacity': 0.85 }, metadata: g('myTracks') },
    { id: 'mytracks-hit', type: 'line', source: 'mytracks', paint: { 'line-color': '#000', 'line-width': 14, 'line-opacity': 0 }, metadata: g('myTracks') },
    { id: 'plan-case', type: 'line', source: 'plan', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': p.casing, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 5, 15, 9] } },
    // Runout zones: dashed (danger comes from above), steep sections of the route itself: solid
    { id: 'routerisk-run', type: 'line', source: 'routerisk', filter: ['==', ['get', 'kind'], 'run'], layout: { 'line-join': 'round' }, paint: { 'line-color': ['match', ['get', 'cls'], 2, '#d6203c', '#f5a623'], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 9, 15, 15], 'line-opacity': 0.8, 'line-dasharray': [0.6, 0.45] } },
    { id: 'routerisk', type: 'line', source: 'routerisk', filter: ['==', ['get', 'kind'], 'slope'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['match', ['get', 'cls'], 2, '#d6203c', '#f5a623'], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 9, 15, 15], 'line-opacity': 0.85, 'line-blur': 1 } },
    // Release area of a runout section: thin connector from the route to the slope above, and a dot on the slope
    { id: 'routerisk-link', type: 'line', source: 'routerisk', filter: ['==', ['get', 'kind'], 'link'], paint: { 'line-color': '#d6203c', 'line-width': 1.6, 'line-opacity': 0.8, 'line-dasharray': [2, 2] } },
    { id: 'routerisk-src', type: 'circle', source: 'routerisk', filter: ['==', ['get', 'kind'], 'src'], paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 4, 15, 8], 'circle-color': ['match', ['get', 'cls'], 2, '#d6203c', '#f5a623'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } },
    { id: 'plan-line', type: 'line', source: 'plan', filter: ['!=', ['get', 'straight'], true], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['case', ['==', ['get', 'straight'], true], p.labelSoft, p.plan], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 3, 15, 5.5] } },
    { id: 'plan-free', type: 'line', source: 'plan', filter: ['==', ['get', 'straight'], true], layout: { 'line-join': 'round' }, paint: { 'line-color': p.labelSoft, 'line-dasharray': [1.6, 1], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 3, 15, 5.5] } },
    // Way summary (planner): the whole route coloured by way type / surface / winter state, or only the focused sections
    { id: 'routeways-case', type: 'line', source: 'routeways', filter: ['==', ['get', 'f'], true], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': p.casing, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 9, 15, 14] } },
    { id: 'routeways', type: 'line', source: 'routeways', filter: ['!=', ['get', 'off'], true], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'c'], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, ['case', ['==', ['get', 'f'], true], 5, 3.5], 15, ['case', ['==', ['get', 'f'], true], 9, 6]] } },
    { id: 'routeways-off', type: 'line', source: 'routeways', filter: ['==', ['get', 'off'], true], layout: { 'line-join': 'round' }, paint: { 'line-color': ['get', 'c'], 'line-dasharray': [1.6, 1], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, ['case', ['==', ['get', 'f'], true], 5, 3.5], 15, ['case', ['==', ['get', 'f'], true], 9, 6]] } },
    { id: 'plan-hit', type: 'line', source: 'plan', paint: { 'line-color': '#000', 'line-width': 16, 'line-opacity': 0 } },
    { id: 'sel-case', type: 'line', source: 'selected', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': p.casing, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 5, 15, 9] } },
    { id: 'sel-line', type: 'line', source: 'selected', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': p.selected, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 3, 15, 5.5] } },
    { id: 'sel-arrows', type: 'symbol', source: 'selected', minzoom: 12, layout: { 'symbol-placement': 'line', 'symbol-spacing': 120, 'text-field': '›', 'text-font': FONT_B, 'text-size': 18, 'text-keep-upright': false, 'text-allow-overlap': true, 'text-offset': [0, -0.1] }, paint: { 'text-color': '#ffffff' } },

    // Labels
    { id: 'water-name', type: 'symbol', source: 'ofm', 'source-layer': 'water_name', minzoom: 11, layout: { 'text-field': NAME, 'text-font': FONT_I, 'text-size': 12, 'text-max-width': 8 }, paint: { 'text-color': theme === 'dark' ? '#8fb8d8' : '#2f6290', ...halo }, metadata: g('lakes') },
  );

  layers.push(contourLabel('contours-pre', '-pre', CONTOUR_PRE_MAXZOOM));
  if (contourUrl) layers.push(contourLabel('contours', ''));

  layers.push(
    { id: 'path-name', type: 'symbol', source: 'ofm', 'source-layer': 'transportation_name', minzoom: 14, filter: ['in', ['get', 'class'], ['literal', ['path', 'track']]], layout: { 'symbol-placement': 'line', 'text-field': NAME, 'text-font': FONT_I, 'text-size': 11 }, paint: { 'text-color': p.path, ...halo }, metadata: g('paths') },
    { id: 'road-name', type: 'symbol', source: 'ofm', 'source-layer': 'transportation_name', minzoom: 13, filter: ['in', ['get', 'class'], ['literal', ['primary', 'secondary', 'tertiary', 'minor']]], layout: { 'symbol-placement': 'line', 'text-field': NAME, 'text-font': FONT, 'text-size': 11 }, paint: { 'text-color': p.labelSoft, ...halo }, metadata: g('roads') },
    { id: 'aerialway-name', type: 'symbol', source: 'ofm', 'source-layer': 'transportation_name', minzoom: 13, filter: ['==', ['get', 'class'], 'aerialway'], layout: { 'symbol-placement': 'line', 'text-field': NAME, 'text-font': FONT_B, 'text-size': 11 }, paint: { 'text-color': p.aerial, ...halo }, metadata: g('lifts') },
    { id: 'lift-station', type: 'symbol', source: 'ofm', 'source-layer': 'poi', minzoom: 12, filter: ['all', ['==', ['get', 'class'], 'aerialway'], ['==', ['get', 'subclass'], 'station']], layout: { 'icon-image': 'station', 'icon-size': 0.8, 'text-field': ['step', ['zoom'], '', 14, NAME], 'text-font': FONT, 'text-size': 11, 'text-offset': [0, 1], 'text-anchor': 'top', 'text-optional': true }, paint: { 'icon-color': p.aerial, 'text-color': p.label, ...halo }, metadata: g('lifts') },
    { id: 'trails-ref', type: 'symbol', source: 'trails', 'source-layer': 'trails', minzoom: 12.5, filter: ['has', 'r'], layout: { 'symbol-placement': 'line', 'symbol-spacing': ['interpolate', ['linear'], ['zoom'], 12.5, 260, 16, 420], 'symbol-sort-key': ['-', 2, ['get', 'l']], 'text-field': ['get', 'r'], 'text-font': FONT_B, 'text-size': ['interpolate', ['linear'], ['zoom'], 12.5, 10, 16, 12], 'text-max-angle': 28, 'text-padding': 8, 'text-letter-spacing': 0.02 }, paint: { 'text-color': trailColor, 'text-halo-color': p.halo, 'text-halo-width': 1.8, 'text-halo-blur': 0.2 }, metadata: g('trails') },
    { id: 'guidepost', type: 'symbol', source: 'ofm', 'source-layer': 'poi', minzoom: 14, filter: ['==', ['get', 'subclass'], 'guidepost'], layout: { 'icon-image': 'guidepost', 'icon-size': 0.8, 'text-field': ['step', ['zoom'], '', 15, NAME], 'text-font': FONT, 'text-size': 10, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-optional': true }, paint: { 'text-color': p.labelSoft, ...halo }, metadata: g('trails') },
    { id: 'transit-stop', type: 'symbol', source: 'ofm', 'source-layer': 'poi', minzoom: 13, filter: ['match', ['get', 'subclass'], ['bus_stop', 'station', 'halt', 'tram_stop'], ['!=', ['get', 'class'], 'aerialway'], false], layout: { 'icon-image': 'bus', 'icon-size': 0.75, 'text-field': ['step', ['zoom'], '', 15, NAME], 'text-font': FONT, 'text-size': 10, 'text-offset': [0, 1], 'text-anchor': 'top', 'text-optional': true }, paint: { 'text-color': p.labelSoft, ...halo }, metadata: g('transit') },
    { id: 'parking', type: 'symbol', source: 'ofm', 'source-layer': 'poi', minzoom: 13, filter: ['==', ['get', 'class'], 'parking'], layout: { 'icon-image': 'parking', 'icon-size': 0.75 }, metadata: g('roads') },
    { id: 'viewpoint', type: 'symbol', source: 'ofm', 'source-layer': 'poi', minzoom: 13, filter: ['==', ['get', 'subclass'], 'viewpoint'], layout: { 'icon-image': 'viewpoint', 'icon-size': 0.75, 'text-field': ['step', ['zoom'], '', 15, NAME], 'text-font': FONT, 'text-size': 10, 'text-offset': [0, 1], 'text-anchor': 'top', 'text-optional': true }, paint: { 'icon-color': p.labelSoft, 'text-color': p.labelSoft, ...halo }, metadata: g('peaks') },
    { id: 'water-tap', type: 'symbol', source: 'ofm', 'source-layer': 'poi', minzoom: 13, filter: ['any', ['==', ['get', 'class'], 'drinking_water'], ['==', ['get', 'subclass'], 'drinking_water'], ['==', ['get', 'subclass'], 'spring']], layout: { 'icon-image': 'water-tap', 'icon-size': 0.75, 'icon-allow-overlap': ['step', ['zoom'], false, 15, true], 'text-field': ['step', ['zoom'], '', 15, NAME], 'text-font': FONT, 'text-size': 10, 'text-offset': [0, 1], 'text-anchor': 'top', 'text-optional': true }, paint: { 'text-color': p.labelSoft, ...halo }, metadata: g('water') },
    { id: 'hut', type: 'symbol', source: 'ofm', 'source-layer': 'poi', minzoom: 11, filter: ['match', ['get', 'subclass'], ['alpine_hut', 'wilderness_hut', 'shelter'], true, false], layout: { 'icon-image': 'hut', 'icon-size': ['interpolate', ['linear'], ['zoom'], 11, 0.6, 15, 0.9], 'text-field': ['step', ['zoom'], '', 13, NAME], 'text-font': FONT_B, 'text-size': 11, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 9 }, paint: { 'icon-color': theme === 'dark' ? '#e8a87c' : '#a0522d', 'text-color': theme === 'dark' ? '#e8a87c' : '#8a4422', ...halo }, metadata: g('huts') },
    { id: 'saddle', type: 'symbol', source: 'ofm', 'source-layer': 'mountain_peak', minzoom: 13, filter: ['==', ['get', 'class'], 'saddle'], layout: { 'text-field': ['concat', NAME, '\n', ['to-string', ['get', 'ele']], ' m'], 'text-font': FONT_I, 'text-size': 10, 'text-max-width': 8 }, paint: { 'text-color': p.labelSoft, ...halo }, metadata: g('peaks') },
    { id: 'peak', type: 'symbol', source: 'ofm', 'source-layer': 'mountain_peak', minzoom: 9, filter: ['all', ['match', ['get', 'class'], ['peak', 'volcano'], true, false], ['has', 'name']], layout: { 'icon-image': 'tri', 'icon-size': ['interpolate', ['linear'], ['zoom'], 9, 0.45, 14, 0.7], 'text-field': ['step', ['zoom'], NAME, 11, ['format', NAME, {}, '\n', {}, ['concat', ['to-string', ['get', 'ele']], ' m'], { 'font-scale': 0.85, 'text-font': ['literal', FONT] }]], 'text-font': FONT_B, 'text-size': ['interpolate', ['linear'], ['zoom'], 9, 10, 14, 12.5], 'text-offset': [0, 0.7], 'text-anchor': 'top', 'text-max-width': 8, 'symbol-sort-key': ['get', 'rank'], 'text-optional': true }, paint: { 'icon-color': p.peak, 'text-color': p.peak, ...halo }, metadata: g('peaks') },
    { id: 'place-village', type: 'symbol', source: 'ofm', 'source-layer': 'place', minzoom: 10, filter: ['match', ['get', 'class'], ['village', 'hamlet', 'suburb', 'isolated_dwelling'], true, false], layout: { 'text-field': NAME, 'text-font': FONT, 'text-size': ['match', ['get', 'class'], 'village', 12.5, 11], 'text-max-width': 8 }, paint: { 'text-color': p.labelSoft, ...halo }, metadata: g('places') },
    { id: 'place-town', type: 'symbol', source: 'ofm', 'source-layer': 'place', minzoom: 6, filter: ['match', ['get', 'class'], ['town', 'city'], true, false], layout: { 'text-field': NAME, 'text-font': FONT_B, 'text-size': ['interpolate', ['linear'], ['zoom'], 6, 11, 12, 16], 'text-max-width': 8 }, paint: { 'text-color': p.label, ...halo }, metadata: g('places') },

    // Rescue & emergency
    { id: 'emergency', type: 'symbol', source: 'emergency', minzoom: 8, filter: ['match', ['get', 'k'], ['bergwacht', 'klinik', 'heli', 'feuerwehr', 'polizei'], true, false], layout: { 'icon-image': ['concat', 'em-', ['get', 'k']], 'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.55, 14, 0.85], 'icon-allow-overlap': ['step', ['zoom'], false, 12, true], 'symbol-sort-key': ['match', ['get', 'k'], 'bergwacht', 0, 'klinik', 1, 'heli', 2, 3], 'text-field': ['step', ['zoom'], '', 13, ['coalesce', ['get', 'n'], '']], 'text-font': FONT_B, 'text-size': 10.5, 'text-offset': [0, 1.3], 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 10 }, paint: { 'text-color': p.label, ...halo }, metadata: g('emergency') },
    { id: 'aed', type: 'symbol', source: 'emergency', minzoom: 12, filter: ['==', ['get', 'k'], 'aed'], layout: { 'icon-image': 'em-aed', 'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.55, 16, 0.8], 'icon-allow-overlap': true }, metadata: g('aed') },
    { id: 'obs-incidents', type: 'symbol', source: 'incidents', minzoom: 7, layout: { 'icon-image': 'obs-aval', 'icon-size': ['interpolate', ['linear'], ['zoom'], 7, ['*', 0.5, ['get', 'sz']], 13, ['*', 0.8, ['get', 'sz']]], 'icon-allow-overlap': true, 'symbol-sort-key': ['get', 'age'], 'text-field': ['step', ['zoom'], '', 11, ['get', 'label']], 'text-font': FONT_B, 'text-size': 10.5, 'text-offset': [0, 1.35], 'text-anchor': 'top', 'text-optional': true }, paint: { 'icon-opacity': ['interpolate', ['linear'], ['get', 'age'], 0, 1, 7, 0.95, 30, 0.55, 120, 0.35], 'text-color': p.label, ...halo }, metadata: g('incidents') },
    { id: 'obs-profiles', type: 'symbol', source: 'profiles', minzoom: 7, layout: { 'icon-image': ['case', ['==', ['get', 'crit'], 1], 'obs-prof-crit', 'obs-prof'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 7, 0.6, 13, 0.9], 'icon-allow-overlap': true, 'symbol-sort-key': ['get', 'age'], 'text-field': ['step', ['zoom'], '', 11, ['get', 'label']], 'text-font': FONT_B, 'text-size': 10.5, 'text-offset': [0, 1.35], 'text-anchor': 'top', 'text-optional': true }, paint: { 'icon-opacity': ['interpolate', ['linear'], ['get', 'age'], 0, 1, 7, 0.95, 30, 0.55, 120, 0.35], 'text-color': p.label, ...halo }, metadata: g('profiles') },
    { id: 'webcam-cone', type: 'fill', source: 'webcamcone', paint: { 'fill-color': '#f59f00', 'fill-opacity': 0.22, 'fill-outline-color': '#f59f00' } },
    { id: 'webcams', type: 'symbol', source: 'webcams', minzoom: 8, layout: { 'icon-image': ['case', ['==', ['get', 'off'], 1], 'cam-off', 'cam'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 8, 0.55, 13, 0.85], 'icon-allow-overlap': ['step', ['zoom'], false, 11, true], 'text-field': ['step', ['zoom'], '', 12.5, ['get', 'n']], 'text-font': FONT_B, 'text-size': 10.5, 'text-offset': [0, 1.3], 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 10 }, paint: { 'text-color': p.label, ...halo }, metadata: g('webcams') },
    { id: 'stations', type: 'circle', source: 'stations', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, 4, 12, 6], 'circle-color': ['case', ['!', ['has', 'hs']], '#adb5bd', ['==', ['get', 'hs'], null], '#adb5bd', ['interpolate', ['linear'], ['to-number', ['get', 'hs'], 0], 0, '#ced4da', 1, '#a5d8ff', 30, '#4dabf7', 100, '#1c7ed6', 200, '#1864ab']], 'circle-stroke-color': p.halo, 'circle-stroke-width': 2 }, metadata: g('stations') },
    { id: 'stations-label', type: 'symbol', source: 'stations', minzoom: 9.5, filter: ['all', ['has', 'hs'], ['!=', ['get', 'hs'], null]], layout: { 'text-field': ['concat', ['to-string', ['round', ['to-number', ['get', 'hs'], 0]]], ' cm'], 'text-font': FONT_B, 'text-size': 10.5, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-optional': true }, paint: { 'text-color': p.label, ...halo }, metadata: g('stations') },

    // Markers & interaction
    { id: 'sel-markers', type: 'circle', source: 'markers', paint: { 'circle-radius': 8, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5 } },
    { id: 'sel-markers-label', type: 'symbol', source: 'markers', minzoom: 12, layout: { 'text-field': ['get', 'label'], 'text-font': FONT_B, 'text-size': 11, 'text-offset': [0, 1.3], 'text-anchor': 'top', 'text-max-width': 10, 'text-optional': true }, paint: { 'text-color': p.label, ...halo } },
    { id: 'timeticks', type: 'symbol', source: 'timeticks', layout: { 'text-field': ['get', 'label'], 'text-font': FONT_B, 'text-size': 11, 'text-anchor': 'left', 'text-offset': [0.9, 0], 'icon-image': 'tick', 'icon-allow-overlap': true, 'text-allow-overlap': false }, paint: { 'text-color': p.plan, ...halo } },
    { id: 'endpoints', type: 'circle', source: 'endpoints', paint: { 'circle-radius': 7, 'circle-color': ['match', ['get', 'k'], 'start', '#2f9e44', '#e03131'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5 } },
    { id: 'hover', type: 'circle', source: 'hover', paint: { 'circle-radius': 8, 'circle-color': p.accent, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 } },
    { id: 'inspect', type: 'circle', source: 'inspect', paint: { 'circle-radius': 7, 'circle-color': theme === 'dark' ? '#f8f9fa' : '#111418', 'circle-stroke-color': theme === 'dark' ? '#111418' : '#ffffff', 'circle-stroke-width': 3 } },
  );

  const empty = { type: 'geojson' as const, data: { type: 'FeatureCollection' as const, features: [] } };

  return {
    version: 8,
    name: `firno-${theme}-${basemap}`,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      ofm: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> Daten © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap-Mitwirkende</a>' },
      terrain: { type: 'raster-dem', tiles: DEM_SHARED, tileSize: 512, encoding: 'terrarium', maxzoom: 13, attribution: '<a href="https://mapterhorn.com/attribution" target="_blank" rel="noopener">© Mapterhorn</a>' },
      hillshade: { type: 'raster-dem', tiles: DEM_SHARED, tileSize: 512, encoding: 'terrarium', maxzoom: 14 },
      satnow: { type: 'raster', tiles: [sat?.tiles[0] ?? 'https://gibs.earthdata.nasa.gov/empty/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: sat?.maxzoom ?? 12, attribution: 'Satellit: NASA GIBS/ESDIS' },
      satnow2: { type: 'raster', tiles: [sat?.tiles[1] ?? sat?.tiles[0] ?? 'https://gibs.earthdata.nasa.gov/empty/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: sat?.maxzoom ?? 12 },
      radar: { type: 'image', url: BLANK_PNG, coordinates: [[0, 1], [1, 1], [1, 0], [0, 0]] },
      snowfc: { type: 'image', url: BLANK_PNG, coordinates: [[0, 1], [1, 1], [1, 0], [0, 0]] },
      'radar-hi': { type: 'image', url: BLANK_PNG, coordinates: [[0, 1], [1, 1], [1, 0], [0, 0]] },
      'snowfc-hi': { type: 'image', url: BLANK_PNG, coordinates: [[0, 1], [1, 1], [1, 0], [0, 0]] },
      slope: { type: 'raster', tiles: ['slope://{z}/{x}/{y}'], tileSize: 512, minzoom: 11, maxzoom: 14 },
      risk: { type: 'raster', tiles: [`risk://v${riskVersion}/{z}/{x}/{y}`], tileSize: 512, minzoom: 11, maxzoom: 14 },
      avterrain: { type: 'raster', tiles: ['avterrain://{z}/{x}/{y}'], tileSize: 512, minzoom: 11, maxzoom: 14 },
      forestcov: { type: 'raster', tiles: ['cover://{z}/{x}/{y}'], tileSize: 512, minzoom: 9, maxzoom: 15, attribution: 'Wald: <a href="https://registry.opendata.aws/dataforgood-fb-forests/" target="_blank" rel="noopener">Meta &amp; WRI Canopy Height</a> (CC BY 4.0)' },
      ...(contourUrl ? { contours: { type: 'vector' as const, tiles: [contourUrl], maxzoom: 15 } } : {}),
      sat: { type: 'raster', tiles: ['https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2023_3857/default/g/{z}/{y}/{x}.jpg'], tileSize: 256, maxzoom: 15, attribution: '<a href="https://s2maps.eu" target="_blank" rel="noopener">Sentinel-2 cloudless - s2maps.eu by EOX IT Services GmbH</a> (modified Copernicus Sentinel data 2023)' },
      aerial: { type: 'raster', tiles: ['ortho://geoservices.bayern.de/od/wms/dop/v1/dop40?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&LAYERS=by_dop40c&STYLES=&FORMAT=image/jpeg&SRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=512&HEIGHT=512'], tileSize: 512, minzoom: 9, maxzoom: 19, bounds: [8.9, 47.2, 13.9, 50.6], attribution: 'Luftbild © <a href="https://geodaten.bayern.de" target="_blank" rel="noopener">Bayerische Vermessungsverwaltung</a> (CC BY 4.0)' },
      'aerial-at': { type: 'raster', tiles: ['ortho://mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/{z}/{y}/{x}.jpeg'], tileSize: 256, minzoom: 8, maxzoom: 19, bounds: [9.5, 46.35, 17.2, 49.05], attribution: 'Luftbild Österreich © <a href="https://basemap.at" target="_blank" rel="noopener">basemap.at</a> (CC BY 4.0)' },
      'aerial-ch': { type: 'raster', tiles: ['https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg'], tileSize: 256, minzoom: 8, maxzoom: 19, bounds: [5.8, 45.75, 10.6, 47.9], attribution: 'Luftbild Schweiz © <a href="https://www.swisstopo.admin.ch" target="_blank" rel="noopener">swisstopo</a>' },
      trails: { type: 'vector', tiles: [`${location.origin}/data/trails/{z}/{x}/{y}.pbf`], minzoom: 8, maxzoom: 13, bounds: CORE_BOUNDS, attribution: 'Wanderwege: © OpenStreetMap-Mitwirkende' },
      avdata: { ...empty, attribution: 'Lawinendaten: © OpenStreetMap-Mitwirkende, WLV/BMLUK, LfU Bayern, Prov. Bozen, © swisstopo' },
      'via-ferrata': { type: 'vector', tiles: [`${location.origin}/data/via-ferrata/{z}/{x}/{y}.pbf`], minzoom: 11, maxzoom: 13, bounds: CORE_BOUNDS, attribution: 'Klettersteige: © OpenStreetMap-Mitwirkende' },
      'trails-ext': { type: 'raster', tiles: ['ext://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png'], tileSize: 256, minzoom: 8, maxzoom: 17, attribution: 'Wanderwege außerhalb des Allgäus: <a href="https://hiking.waymarkedtrails.org" target="_blank" rel="noopener">Waymarked Trails</a> (CC BY-SA)' },
      'pistes-ext': { type: 'raster', tiles: ['ext://tiles.opensnowmap.org/pistes/{z}/{x}/{y}.png'], tileSize: 256, minzoom: 9, maxzoom: 18, attribution: 'Pisten außerhalb des Allgäus: <a href="https://www.opensnowmap.org" target="_blank" rel="noopener">OpenSnowMap</a> (CC BY-SA)' },
      'contours-pre': { type: 'vector', tiles: [`${location.origin}/data/contours/{z}/{x}/{y}.pbf`], minzoom: 10, maxzoom: 13, bounds: CORE_BOUNDS },
      pistes: { type: 'vector', tiles: [`${location.origin}/data/pistes/{z}/{x}/{y}.pbf`], minzoom: 10, maxzoom: 13, bounds: CORE_BOUNDS, attribution: 'Pisten: © OpenStreetMap-Mitwirkende' },
      avalanche: { ...empty, attribution: 'Lawinenlage: <a href="https://lawinenwarndienst.bayern.de/" target="_blank" rel="noopener">Lawinenwarndienst Bayern</a>, LWD Tirol, <a href="https://warndienste.cnv.at/dibos/lawine/" target="_blank" rel="noopener">Lawinenwarndienst Vorarlberg</a> (EAWS), Copyright: Land Steiermark, <a href="https://www.slf.ch" target="_blank" rel="noopener">SLF</a> (CC BY 4.0)' },
      emergency: empty, stations: empty, incidents: empty, profiles: empty, webcams: empty, webcamcone: empty, mytracks: empty, plan: empty, selected: { ...empty, lineMetrics: true }, markers: empty, timeticks: empty, routerisk: empty, routeways: empty, endpoints: empty, hover: empty, inspect: empty,
    },
    sky: {
      'sky-color': p.sky, 'horizon-color': p.horizon, 'fog-color': p.fog,
      'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.85, 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 12, 0.6, 15, 0],
    },
    layers: layers.map((l) => (raster && l.metadata?.b === 'vector' ? { ...l, layout: { ...(l.layout ?? {}), visibility: 'none' } } as L : l)),
  };
}
