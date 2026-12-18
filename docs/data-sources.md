# Data sources

All services were checked for CORS and availability (as of 12/2026). No service needs an API key.

Checked and rejected: Copernicus Snow (cryo.land, account required/403), LWD Bayern API (`api-la-dok.bayern.de`, deliberately without CORS –
stations, profiles, observations, accidents; ask the LWD for access), LAWIS (merged into avalanche.report),
Windy Webcams and Mapillary (API key), social media images (no open interfaces, terms of use), MODIS Terra (discontinued).

| Purpose | Service | Endpoint | License / note |
|---|---|---|---|
| Vector map | OpenFreeMap (OpenMapTiles schema) | `https://tiles.openfreemap.org/planet` | OSM ODbL, fonts "Noto Sans" |
| Elevation model | Mapterhorn (Terrarium, WebP 512 px) | `https://tiles.mapterhorn.com/{z}/{x}/{y}.webp` | Copernicus and others; for 3D, hillshading, contour lines, slope angle, elevation queries |
| Satellite | EOX Sentinel-2 cloudless 2023 | `tiles.maps.eox.at/wmts/…/s2cloudless-2023_3857` | CC BY 4.0 |
| Aerial imagery Bavaria | Bavarian Surveying Administration DOP40 (WMS) | `geoservices.bayern.de/od/wms/dop/v1/dop40` | CC BY 4.0; white tiles outside Bavaria → protocol `ortho://` makes white transparent (`src/workers/ortho.worker.ts`) |
| Aerial imagery Austria | basemap.at orthophoto (WMTS) | `mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/{z}/{y}/{x}.jpeg` | CC BY 4.0; white outside Austria → `ortho://` |
| Aerial imagery Switzerland | swisstopo SWISSIMAGE (WMTS) | `wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg` | free (OGD), attribution required; also covers border areas → bottom aerial layer |
| Hiking trails | OpenStreetMap routes `route=hiking/foot` (Overpass) → custom vector tiles z8–13 | `public/data/trails/{z}/{x}/{y}.pbf`, generated with `npm run data:trails` | ODbL; core area only |
| Hiking trails outside | Waymarked Trails (raster) | `tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png` via protocol `ext://` (skips tiles fully inside the core area) | CC BY-SA |
| Via ferratas & alpine routes | OpenStreetMap via Overpass: `highway=via_ferrata`/`via_ferrata_scale`, `safety_rope`/`assisted_trail`, `sac_scale` T4–T6 → custom vector tiles z11–13 | `public/data/via-ferrata/{z}/{x}/{y}.pbf`, generated with `npm run data:via-ferrata` (scripts/fetch-via-ferrata.mjs); core area only | ODbL |
| Pistes & cross-country tracks | OpenStreetMap via Overpass (bundled, vector) | `public/data/pistes.geojson` (script `scripts/fetch-pistes.mjs`), served as vector tiles z10–13 `public/data/pistes/{z}/{x}/{y}.pbf` (layer `pistes`, `npm run data:pistes-tiles`, scripts/build-pistes-tiles.mjs) instead of the 5.7 MB file | ODbL; core area only |
| Winter hiking trails (route way summary) | derived from `pistes.geojson`: `piste:type=hike` lines | `public/data/winter-trails.json` (≈ 66 kB gzip), built with `npm run data:winter-trails` (scripts/build-winter-trails.mjs), loaded lazily by the planner | ODbL; core area only |
| Pistes outside | OpenSnowMap (raster) | `tiles.opensnowmap.org/pistes/{z}/{x}/{y}.png` via `ext://` | CC BY-SA |
| Forest density | Meta & WRI Global Canopy Height Map v2 (10 m, Web Mercator, quadkey-7 GeoTIFFs on `dataforgood-fb-data` S3) | `public/data/forest/{z}/{x}/{y}.png` (z11 1024 px + z9/z10 overviews), built with `npm run data:forest`; layer „Wald“ and avalanche check | CC BY 4.0 |
| Forest (fallback) / surface | OpenMapTiles `landcover` class/subclass (wood, grass/meadow, grass/scrub, rock/bare_rock, rock/scree, ice/glacier …) | from the OpenFreeMap vector tiles: forest outside the canopy tiles and in the far overview (z7–9); surface for gliding snow and location info | ODbL |
| Weather | Open-Meteo Forecast, Archive | `api.open-meteo.com/v1/forecast`, `archive-api.open-meteo.com/v1/archive` | CC BY 4.0; `elevation` parameter for summit values |
| Warnings DE | Bright Sky (DWD) | `api.brightsky.dev/alerts` | DWD terms of use |
| Warnings AT | GeoSphere Austria | `warnungen.zamg.at/wsapp/api/getWarningsForCoords?lon=…&lat=…&lang=de` | CORS open; levels yellow/orange/red → 1–3 |
| Warnings CH / LI | MeteoSwiss via EUMETNET – MeteoAlarm (`feeds.meteoalarm.org/api/v1/warnings/feeds-switzerland`, CAP with area polygons; Liechtenstein included) | Cloud Function `alertsCH` (`/api/alerts-ch?lat=&lon=`, hosting rewrite): feed (12 MB, ≈ 8 s) kept in memory and refreshed every 3 min during the day by the `keepWarm` schedule and on requests once 2 min old, so requests answer from memory; German texts of the warnings covering the point, CDN 60 s, app 60 s. MeteoAlarm terms § 5: name the service, time of issue, link to meteoalarm.org, texts unmodified, delay < 5 min on average / never > 10 min (function fails after 6 min without a fresh feed), their delay disclaimer on the sources page. MeteoSwiss itself has no warnings in its open data (12/2026). | CC BY 4.0-equivalent + MeteoAlarm terms |
| Avalanche bulletins | avalanche.report (EAWS/CAAML JSON) | `static.avalanche.report/eaws_bulletins/{datum}/{datum}-{DE-BY,AT-02…AT-08,IT-32-BZ}.json` | CC BY 4.0 for AT-07, IT-32-BZ, AT-02 (and Trentino) per avalanche.report/more/open-data and for AT-05 per lawine.salzburg.at/impressum (credit „Land Salzburg, Lawinenwarndienst Salzburg, CC BY 4.0“); AT-06 (Styria): consent of the Steiermärkische Landesregierung (FA Katastrophenschutz und Landesverteidigung, GZ LADKS-139/2026-82, 2026-12-15, revocable) on four conditions: credit „Copyright: Land Steiermark“; bulletin and content unmodified; firno's own figures and interpretations marked as such (avalanche check, critical spots, safety check say „eigene Auswertung von firno“); integration with firno's own means. AT-08 (Vorarlberg): the Lawinenwarndienst (Amt der Vorarlberger Landesregierung, 2026-12-17) calls its data freely usable by other providers under the Land's imprint (vorarlberg.at/impressum) on these points: credit „Lawinenwarndienst Vorarlberg“ with a clickable link (dialog source line, map attribution); publication time and end of validity at the top (dialog header); expired data marked as outdated, also when no update arrives (`isExpired`: dialog alert, grey on the map, no avalanche check, note in the layer panel); the official level unmodified in the EAWS colours (#ccff66, #ffff00, #ff9900, #ff0000; level 5 red/black chequered badge, #a30000 on the map) and not mixed with own figures; a note that firno replaces neither the bulletin nor one's own judgement on site. The service asked to be told when the app is live so it can review it. The other services' bulletins (AT-03, AT-04) are aggregated there without a licence (rights with the service; consent requested on 2026-12-12, answers pending). DE-BY: past days only (archive), see the next row; from ~5 pm for the following day; 404 out of season (often Lower/Upper Austria) |
| Avalanche bulletin Bavaria | Lawinenwarndienst Bayern (CAAML v6 JSON, German) | `static.de-by.lawinen-warnung.eu/bulletins/latest/DE-BY_de_CAAMLv6.json` (named on `lawinenwarndienst.bayern.de/presse/#caaml`) | Permission of the Lawinenwarnzentrale (Dr. Feistl, 2026-12-12) under its reuse notes on that page: credit „Lawinenwarndienst Bayern“ with a link to `https://lawinenwarndienst.bayern.de/`; show publication and validity time; never present outdated data as current and say clearly when data is missing or stale; mark format conversion and own additions, keep own evaluations (avalanche check) separate; poll at reasonable intervals (15 min memo). CORS open, 8.7 KB, same content as the avalanche.report copy; used when its validity day is a candidate day, otherwise avalanche.report |
| Avalanche bulletin Switzerland | SLF (CAAML v6 JSON, German) | `aws.slf.ch/api/bulletin/caaml/de/json` | CC BY 4.0 per the SLF data service terms (slf.ch/de/services-und-produkte/slf-datenservice, checked 2026-12-14): clearly visible credit „WSL-Institut für Schnee- und Lawinenforschung SLF“ with a link to www.slf.ch; the SLF asks data users to link its feedback tool (`pro.slf.ch/reply/public/`, shown in the bulletin dialog) and recommends joining the „Lawinenbulletin“ mailing list via data@slf.ch; its APIs are not sized to serve end-user systems directly (firno: 15 min memo per browser). CORS open, ~70 KB (br); the CH file on avalanche.report is 4.5 MB in English with geometries → fallback only |
| Snow stations | LWD (Euregio and others) | `static.avalanche.report/weather_stations/stations.geojson`; all station sources are collected by the Cloud Function `stations` (`/api/stations`, same code `src/lib/stations.ts`, refreshed every 3–4 min by `keepWarm`, CDN 5 min) into one compact document (≈ 19 kB gzip instead of five requests); the app asks the sources itself if it fails | CC BY 4.0 only for stations of the warning services; other operators' stations keep their rights |
| Snow stations CH | MeteoSwiss, automatic snow depth (10 min) | `data.geo.admin.ch/ch.meteoschweiz.messwerte-schneehoehe-automatisch-10min/…_de.json` | OGD; coordinates LV95 → `src/lib/swiss.ts`. SLF IMIS API without CORS |
| Avalanche incidents | avalanche.report incidents (LWD Tyrol, Carinthia) | `avalanche.report/api/incidents?region={AT-07,AT-02}&seasonYear={Saisonjahr}` | CC BY 4.0; other services return nothing there; CORS mirrors the origin |
| Snow profiles | avalanche.report profiles (CAAML v6 in a ZIP) | `avalanche.report/profiles-app/api/profiles/export?format=zip&regions=DE-BY,AT-02…AT-08,IT-32-BZ&dateFrom=…&dateTo=…` | CC BY 4.0 only when marked with the copyright of a licensing service (Tirol, Südtirol, Trentino, Kärnten). The CAAML has no copyright field; LWD Tirol confirmed on 2026-12-14 that the only marker is the source name in `srcRef` (e.g. "LWD Tirol") and that all other profiles are not licensed. firno keeps only those (`isOpenProfile`) and credits the source name; read in the browser with fflate + DOMParser |
| Weather stations AT | GeoSphere Austria Data Hub (TAWES 10 min) | `dataset.api.hub.geosphere.at/v1/station/current/tawes-v1-10min` (+ `/metadata`, `/historical` for 24 h change) | CC BY 4.0, parameters `SCHNEE`, `TL` |
| Precipitation radar | DWD GeoServer WMS `Niederschlagsradar` | `maps.dwd.de/geoserver/dwd/wms` (time axis from `…/dwd/Niederschlagsradar/ows?request=GetCapabilities`) | DWD, attribution required; 5 min, analysis + 2 h nowcast. Cloud Function `wx` (`/api/wx`, functions/src/wx.ts, shared code src/services/dwdmaps.ts) serves the time axis and overview frames of the Alps (5–17.5° E, 45–49° N; radar 2048 px, snow 4096 px) from memory and the CDN; keepWarm renders the latest frames and the radar analyses of the last 2 h ahead (≤ 8 new GetMaps per run). From zoom 8.5/9.5 the app adds the sharp image of the viewport straight from the DWD; if the function fails it uses only that |
| New snow forecast | DWD GeoServer WMS `Icon-eu_reg00625_fd_sl_TOTSNOW` | as above, `dim_reference_time` = model run | total solid precipitation (mm ≈ cm) up to +120 h |
| Current satellite | NASA GIBS WMTS | `gibs.earthdata.nasa.gov/wmts/epsg3857/best/{HLS_S30…,HLS_L30…,VIIRS_NOAA20_CorrectedReflectance_TrueColor}/default/{Datum}/…/{z}/{y}/{x}` | free; empty days = 334-byte PNG or black JPEG → availability checked with a probe tile |
| Webcams | foto-webcam.eu (locations bundled) | `public/data/webcams.geojson`, script `scripts/fetch-webcams.mjs`; image `…/current/400.jpg` only loaded on tap | rights belong to the operators, source linked |
| Panorama cameras | Panomax (public camera list, many 360°) | `api.panomax.com/1.0/instances/lists/public` (CORS open) → included in `public/data/webcams.geojson` (`src: 'pmx'`); image `live-image.panomax.com/cams/{id}/recent_reduced.jpg` only loaded on tap | rights belong to Panomax/camera operators; only displayed and linked |
| Drinking water | OpenMapTiles `poi` (class `drinking_water`) | from the OpenFreeMap vector tiles | ODbL |
| Avalanche regions | EAWS regions (bundled) | `public/data/avalanche-regions.geojson` (DE-BY, all of AT, CH, IT-32-BZ; 332 regions) | CC0; source without CORS → stored in the project (`npm run data:emergency -- regions`) |
| National borders | Natural Earth 10m (simplified) | `public/data/countries.geojson` (`… -- countries`) | public domain; emergency numbers outside the avalanche regions |
| Emergency locations | OpenStreetMap via Overpass (bundled) | `public/data/emergency.geojson`, script `scripts/fetch-emergency.mjs` | ODbL; mountain rescue, emergency departments, helipads across the Alps in DE/AT/CH; fire brigade, police, AED in the core area only |
| Avalanche structures | OpenStreetMap (Geofabrik extract `alps`, filtered locally with pyosmium – `scripts/osm_extract.py`): `man_made`/`barrier=avalanche_protection`, `avalanche_protection=*`, `man_made=snow_net`/`gazex`, `tunnel=avalanche_protector`, `hazard~avalanche`, and the other taggings in use: `fence=avalanche` / `fence:function=avalanche` / `fence_type=avalanche*` (most Bavarian snow rakes), `barrier`/`man_made=avalanche_barrier`, `natural=avalanche_dam`, `wall=avalanche_*`, `utility=snow_avalanche_control`, `tower:type=avalanche_blasting_mast`, `aerialway=avalanche`. Snow (drift) fences `man_made=snow_fence` are left out (mostly along roads – they would cause false warnings). | `public/data/avalanche/osm/`, `npm run data:avalanche-osm` (extract ~2.3 GB cached 7 days; `-- --overpass` for the public mirrors) | ODbL |
| Avalanche paths, hazard zones, events AT | WLV / BMLUK open data (GeoPackage): avalanche catchments (`EZG_LA`), hazard zone plans (`WLV_GZP_SZ_LA`, red/yellow), events (`^Lawine`) | `public/data/avalanche/wlv/`, `npm run data:avalanche-official -- wlv`; EPSG:31287 → WGS84 with BEV datum shift (proj4), checked against the WLV API (median 0 m) | data.gv.at, attribution |
| Avalanche cadastre Bavaria | LfU Bayern: monitored and unmonitored avalanche paths | `public/data/avalanche/lfu/` (`-- lfu`) | CC BY 4.0 (download service metadata); credit „Datenquelle: Bayerisches Landesamt für Umwelt, www.lfu.bayern.de“, changes marked („von firno vereinfacht“) |
| Avalanche structures & cadastre South Tyrol | Agentur für Bevölkerungsschutz Bozen (WFS): structures by type, avalanche areas, events | `public/data/avalanche/bz/` (`-- bz`) | CC0 |
| Protective structures Switzerland | swisstopo swissTLM3D `TLM_VERBAUUNG`, `OBJEKTART = Schutzverbauung` (avalanche **and** rockfall, not separable) | `public/data/avalanche/tlm/` (`-- tlm`); only the two layer files are range-read from the ZIP64 archive | OGD, attribution |
| Place search | Photon (Komoot) | `photon.komoot.io/api` | ODbL |
| Place search (fallback) | Nominatim (OSMF) | `nominatim.openstreetmap.org/search`, only if Photon has not answered after 3 s or fails; once per settled query (≥ 1.5 s pause, ≤ 1/s – no autocomplete, per the usage policy) | ODbL |
| Routing | BRouter | `brouter.de/brouter` (profiles `hiking-mountain`, `shortest`; winter: custom profile via POST `/brouter/profile`, generated with `scripts/make_winter_profile.py`) | MIT |

## Loading strategy

- **Elevation tiles:** one broker on the main thread (`src/lib/demFetch.ts`) fetches each Mapterhorn tile once; MapLibre
  (terrain, hillshade via the `demtile://` protocol), the slope workers (message `dem-req`) and elevation queries share it
  (before, the same tile was loaded up to three times).
- **Start warm-up** (`warmStart` in `src/map/controller.ts`, called from `src/main.tsx`): the start view is known as soon
  as the modules have run, about 2 s before MapLibre asks for its first tiles. The elevation tiles of the view (plus the
  neighbour ring the slope and avalanche workers read at z11–12, at low priority), the OpenFreeMap vector tiles, the
  precomputed contour tiles and the canopy class tiles are fetched right away into the DEM broker or the HTTP cache,
  where MapLibre's and the workers' own requests find them (no tile is downloaded twice). Skipped for opened plans,
  tracks and share links, which move the view elsewhere.
- **Intent prefetch** (`src/lib/intent.ts`): controls with `data-intent` start loading what they will need when the
  pointer enters them, they get focus or a finger touches them, or when the mouse is heading for them (the pointer path
  is extrapolated ≈ 120 and 280 ms ahead). Layer switches load the layer's data or tiles of the view, base map choices
  the view's raster tiles, the highlighted search result the elevation, forecast and tiles at the destination, the
  account button Firebase, export buttons jsPDF. All loaders are memoized, so the click reuses the running request.

## Local computations

- **Slope angle:** web worker, Horn's method on Mapterhorn tiles, classes 30/35/40/45°. Reference grid = z13 (≈ 13 m baseline,
  matching the "20 × 20 m" of the reduction method; `src/lib/slopeGrid.ts`), used by map (zoom 13–14) and route check alike.
  Display zoom 14 interpolates the z13 gradient bilinearly; the overview zooms 11–12 use their own grid plus a calibrated offset
  (z12 +1°, z11 +2°; calibrated against z13 at Nordkette, Buchstein, Arlberg, Davos). Windows read neighbour tiles, so tile
  edges have no seams. The DEM cache stores 0.1 m steps in a Uint16Array.
- **Avalanche check:** same worker (`risk://`), per pixel slope, aspect (8 sectors) and elevation; region per 8×8 block via point-in-polygon.
  Critical slope angle according to the elementary reduction method (level 2 → 40°, 3 → 35°, 4 → 30°, 5 → 25°). The published level
  applies in the core zones (aspect + elevation of the bulletin's avalanche problems); outside them one level lower (SLF GRM folder 2022,
  "Günstige Hanglagen"), but only in elevation bands for which the bulletin names problems at all; morning/afternoon = maximum.
  Level 1: no limit, but slopes > 40° (EAWS "extremely steep") are borderline, except inside dense forest.
- **Forest density:** `scripts/build-forest.mjs` reads the canopy height GeoTIFFs (geotiff.js, ~4.5 GB cache in
  `node_modules/.cache/firno-chm`). Their pixels coincide with the z13 slope grid (9.55 m Web Mercator). Per ≈ 13 m output
  pixel, canopy cover in a 4 × 4 canopy-pixel window (≈ 26 m): ≥ 50 % trees ≥ 5 m → dense forest (3, crown cover threshold of NaiS), ≥ 25 % → open forest (2),
  ≥ 50 % ≥ 2 m → dwarf pine / low woody plants (1), else open (0). 2-bit palette PNGs, colours = `COVER_PALETTE`
  (`src/lib/forest.ts`); all tiles within ≈ 5 km of a warning region are written (also all-open ones – a missing file would
  get index.html from the SPA rewrite), listed in `index.json`. Only class 3 counts as forest for the avalanche check;
  open forest, gaps, clearings and dwarf pine count as open terrain (the gullies through forest – often avalanche paths –
  are visible as such). The worker cuts the z11 tile to the display/runout grid (`cutCover`: shrinking takes the lower
  quartile, so a block is only dense if ≥ ¾ of it is). Outside the tiles: OpenStreetMap forest as before. Canopy pixels
  without data (255, rectangular gaps in the source) are filled with OpenStreetMap forest at build time, as are source
  artefacts: patches of constant 8–10 m (fill values; > 99 % of all constant 16 × 16 blocks with trees) and streaked strips
  (each column or row constant over 150 m), plus 0/8–10 m pixels in a two-block rim around them. OSM-filled forest is
  capped at the treeline itself (no OSM forest above it), so `data:treeline` stays a fixed point of the measured canopy;
  rebuild order: `data:forest`, then `data:treeline` (where a region moves up by one 50 m band, keep the lower value). The map layer
  uses the files up to z11; above that the worker magnifies the z11 tile (Catmull-Rom weight per class, largest wins) for
  crisp, smooth edges instead of blurred 13 m pixels.
- **Surface / gliding snow:** worker message `ground-pts` → `groundAt` (`src/lib/forest.ts`): OpenMapTiles landcover at z14,
  point-in-polygon, more specific surfaces win on overlaps (glacier > rock > scree > scrub > wetland > meadow). Route check:
  if a bulletin of the route names gliding snow, points ≥ 28° on meadow or bare rock without trees/dwarf pine (canopy map)
  in the problem's aspects/elevations raise an extra warning. Location info shows vegetation + surface.
  "treeline" = local treeline per warning region (`src/lib/treeline.json`, 1300–2300 m), generated with `npm run data:treeline`
  (`scripts/build-treeline.mjs`): forest of the canopy height map (classes 2–3, OpenStreetMap where missing) on the
  elevation model (z11), first 50 m band above the forest maximum with < 20 % forest cover. Order when rebuilding:
  `data:forest` (uses the current treeline for its elevation caps) → `data:treeline` → check that the values are stable. Logic in `src/lib/risk.ts` (tested), also used for route checks.
- **Avalanche terrain (bulletin-independent):** same worker (`avterrain://`), runout window at z12 with every open 30–60°
  cell as release (≥ 3 steep neighbours), α 28°/22°; steep dense forest is only drawn very faintly and does not feed runout.
  Runout windows (both modes) use a 4 km margin, so large faces are not cut off.
- **Runout zones:** `src/lib/runout.ts` (tested). Window = tile z12 (≈ 13 m px) or z11 + 4 km margin from 3×3 elevation tiles;
  the slope offset of the grid (`slopeBias`) is added before release cells are chosen.
  Release cells: 30–60°, at least 3 steep neighbors, effective level ≥ 3 according to the bulletin and `judge().cls ≥ 1`;
  blocks up to ≈ 2 km outside every warning region take the nearest region's bulletin (slopes across a border). Propagation
  of the energy line (alpha angle, height = release height − straight-line horizontal distance · tan α, so the reach does
  not depend on the grid direction) via max-heap: downhill in all directions, flat/uphill only ±45° to the flow direction,
  stops when the line intersects the terrain; < 15 m drop height ignored. α 28° → class 2 (only sources „meiden“ (avoid)),
  α 22° → class 1. Map: hatching in the `risk://` tile; route/location info: worker message `runout-pts` (same cache,
  requests per z12 tile go to the same worker). Dense forest brakes the α 28° spread (`FOREST_BRAKE` = tan 33° − tan 28°
  extra drop per metre, i.e. ≈ +5° α inside dense forest); large avalanches (α 22°) are not braked. Not taken into account:
  snow depth, avalanche size. Place info for α 22° hits: shows the travel angle to the spot (atan(drop / distance))
  and, via `officialPathEnd()` (src/lib/avalancheData.ts), how far before the spot the official path or hazard zone of
  the same track ends (line release cell → spot, the polygon must be entered in the first 40 % of the line). This is
  context only and never lowers the class: a missing mapped path does not mean safe.
- **Contour lines:** in the core area (9.6–13.2° E, 47.15–47.95° N) up to zoom 13 as precomputed vector tiles
  (`public/data/contours`, generated with `npm run data:contours` → `scripts/build-contours.mjs`). Same computation as
  in the app (maplibre-contour), but from a finer elevation model (z10–12 from the same zoom level instead of a coarser one) and
  without compute time on the device; ~100–150 KB per screen instead of ~800 KB of elevation data. From zoom 14 and outside the
  area the app still computes the lines itself from the elevation model (maplibre-contour, in the worker).
  The script downloads ~150 MB of elevation tiles once (cache `node_modules/.cache/firno-dem`).
- **Avalanche structures & paths:** static cells of 0.25° (`public/data/avalanche/{source}/{x}_{y}.json` + `index.json`; the client only
  requests listed cells because the SPA rewrite would answer missing files with index.html). Classification, distances and
  route matching in `src/lib/avalancheData.ts` (tested, also used by the scripts). Route check: structures within 40–400 m
  depending on kind, relative height from the elevation model (above/below/level); paths and zones by intersection.
  These data **only add warnings** – they never lower a slope's rating.
- **Alpha-beta runout (context only):** `alphaBeta()` in `src/lib/runout.ts` (tested). For the tapped spot the worker follows
  the flow directions of the energy-line spread back to the release cell, continues straight on beyond the spot until the
  terrain rises 10 m, and applies Lied & Bakkehøi with AvaFrame com2AB's Austrian standard set (α = 1.05 β − 3130 z'' − 2.38°,
  SD 1.25°; β point = first point below 10° followed by ≥ 30 m below 10°, searched below the release area; z'' from a
  quadratic fit of the profile; α point = first crossing of the line from the top). Shown in the place info only; the
  α 22°/28° zones and warnings are unchanged. Benched paths stop early in this model, which is one reason it stays context.
- **Way type, surface, winter state ("Wege & Untergrund"):** `src/lib/ways.ts` (tested). BRouter's GeoJSON `messages` give the
  OSM WayTags per way section; every track point gets a code `w` (way | surface << 4 | piste << 7 | surface-guessed bit) for the
  section ending at it. Surface falls back to OSM defaults (tracktype grade1 paved, grade2 gravel, grade3–5 natural; roads paved;
  paths natural) and is then marked as derived. `sac_scale` overrides the way class (T2–T3 mountain, T4–T6 alpine). BRouter's
  lookup table has no `piste:type=hike`, it reports `unknown`; that counts as a winter trail, and sections within 12 m of a
  line in `winter-trails.json` (both ends and the middle) are upgraded to "Winterwanderweg". The winter view is an expectation
  from the way class (roads usually cleared, tracks/footways uncertain, paths not cleared, winter trails groomed), never a
  condition report; no open data source has live clearing or grooming status. Freehand legs are "off", GPX imports have no
  codes: for them `src/lib/wayMatch.ts` + `src/services/wayMatch.ts` match the track to the base map's ways (OpenFreeMap
  z14 `transportation`: class/subclass, surface paved/unpaved, no SAC scale) and the piste tiles, nearest line in the same
  direction within 20 m, short junction flickers smoothed, pistes/cross-country tracks/sled runs only where nearer than
  any way. The result is not stored. Codes are stored run-length encoded in the geometry doc and in shares (`ways`); `reduceForStorage` keeps the points
  where the code changes. The custom winter profile accepts `piste:type=unknown` like `hiking`.
- **Sun times/position:** SunCalc.
- **Walking time:** DIN 33466 (4 km/h, 300 m/h ascent, 500 m/h descent) per 100 m segment, personal factors per gradient class.

### Overpass usage

overpass-api.de has permanently banned this project's IP (12/2026; the scripts used to retry failing queries for hours).
Their message asks not to contact the admins. All scripts now go through `scripts/lib/overpass.mjs`: no overpass-api.de,
one query at a time with ≥ 5 s between queries, at most 6 tries with long back-off, servers answering "banned"/429 are
dropped for the run, broken servers rest 10 min. The avalanche structures (the largest query) no longer use Overpass by
default but the Geofabrik extract. Bavaria has no open official dataset of avalanche structures (LfU publishes only the
avalanche cadastre; ATKIS Basis-DLM only has protective galleries, `bauwerksfunktion` 1880), so OSM is the only source there.
