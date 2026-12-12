// Before the build: pull shared files from the frontend (single source, no manual copying).
//  - Avalanche regions (GeoJSON) for the region lookup
//  - Track codec (src/lib/codec.ts) for share syncing
import { mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';

mkdirSync('lib', { recursive: true });
copyFileSync('../public/data/avalanche-regions.geojson', 'lib/avalanche-regions.geojson');
const codec = readFileSync('../src/lib/codec.ts', 'utf8').replace(
  "import type { TrackPoint } from './geo';",
  'export interface TrackPoint { lat: number; lon: number; ele: number | null; t: number | null }',
);
writeFileSync('src/codec.gen.ts', `// AUTO-GENERATED from src/lib/codec.ts – do not edit.\n${codec}`);
// Snow station collection (src/lib/stations.ts) for the stations function, with its LV95 helper
const swiss = readFileSync('../src/lib/swiss.ts', 'utf8');
writeFileSync('src/swiss.gen.ts', `// AUTO-GENERATED from src/lib/swiss.ts – do not edit.\n${swiss}`);
const stations = readFileSync('../src/lib/stations.ts', 'utf8').replace("from './swiss';", "from './swiss.gen.js';");
writeFileSync('src/stations.gen.ts', `// AUTO-GENERATED from src/lib/stations.ts – do not edit.\n${stations}`);
// DWD map layers (time axis, overview frames) for the wx function
writeFileSync('src/dwdmaps.gen.ts', `// AUTO-GENERATED from src/services/dwdmaps.ts – do not edit.\n${readFileSync('../src/services/dwdmaps.ts', 'utf8')}`);
// Logo data (wordmark) and fonts for the preview image of shared routes
const brand = readFileSync('../src/lib/brand.ts', 'utf8');
writeFileSync('src/brand.gen.ts', `// AUTO-GENERATED from src/lib/brand.ts – do not edit.\n${brand.replace(/^\/\/ (?:Generated|Erzeugt).*\n/, '')}`);
mkdirSync('lib/fonts', { recursive: true });
for (const f of ['Gabarito-ExtraBold.ttf', 'InterLatin-SemiBold.ttf', 'InterLatin-Medium.ttf', 'InterLatinExt-SemiBold.ttf', 'InterLatinExt-Medium.ttf']) {
  copyFileSync(`../scripts/fonts/${f}`, `lib/fonts/${f}`);
}
