// Vor dem Build: gemeinsame Dateien aus dem Frontend übernehmen (eine Quelle, kein Kopieren von Hand).
//  - Lawinenregionen (GeoJSON) für die Regionssuche
//  - Track-Codec (src/lib/codec.ts) für die Freigabe-Synchronisierung
import { mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';

mkdirSync('lib', { recursive: true });
copyFileSync('../public/data/avalanche-regions.geojson', 'lib/avalanche-regions.geojson');
const codec = readFileSync('../src/lib/codec.ts', 'utf8').replace(
  "import type { TrackPoint } from './geo';",
  'export interface TrackPoint { lat: number; lon: number; ele: number | null; t: number | null }',
);
writeFileSync('src/codec.gen.ts', `// AUTOMATISCH ERZEUGT aus src/lib/codec.ts – nicht bearbeiten.\n${codec}`);
// Logo-Daten (Schriftzug) und Schriften für das Vorschaubild geteilter Routen
const brand = readFileSync('../src/lib/brand.ts', 'utf8');
writeFileSync('src/brand.gen.ts', `// AUTOMATISCH ERZEUGT aus src/lib/brand.ts – nicht bearbeiten.\n${brand.replace(/^\/\/ Erzeugt.*\n/, '')}`);
mkdirSync('lib/fonts', { recursive: true });
for (const f of ['Gloock-Regular.ttf', 'InterLatin-SemiBold.ttf', 'InterLatin-Medium.ttf', 'InterLatinExt-SemiBold.ttf', 'InterLatinExt-Medium.ttf']) {
  copyFileSync(`../scripts/fonts/${f}`, `lib/fonts/${f}`);
}
