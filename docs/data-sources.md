# Datenquellen

Alle Dienste wurden auf CORS und Erreichbarkeit geprüft (Stand 12/2026). Kein Dienst braucht einen API-Schlüssel.

Geprüft und verworfen: Copernicus Snow (cryo.land, Konto nötig/403), LWD Bayern API (`api-la-dok.bayern.de`, bewusst ohne CORS –
Stationen, Profile, Beobachtungen, Unfälle; Freigabe beim LWD anfragen), LAWIS (in avalanche.report aufgegangen),
Windy-Webcams und Mapillary (API-Schlüssel), Social-Media-Bilder (keine offenen Schnittstellen, Nutzungsbedingungen), MODIS Terra (eingestellt).

| Zweck | Dienst | Endpunkt | Lizenz / Hinweis |
|---|---|---|---|
| Vektorkarte | OpenFreeMap (OpenMapTiles-Schema) | `https://tiles.openfreemap.org/planet` | OSM ODbL, Schriften „Noto Sans“ |
| Höhenmodell | Mapterhorn (Terrarium, WebP 512 px) | `https://tiles.mapterhorn.com/{z}/{x}/{y}.webp` | Copernicus u. a.; für 3D, Schummerung, Höhenlinien, Hangneigung, Höhenabfragen |
| Satellit | EOX Sentinel-2 cloudless 2023 | `tiles.maps.eox.at/wmts/…/s2cloudless-2023_3857` | CC BY 4.0 |
| Luftbild Bayern | Bayerische Vermessungsverwaltung DOP40 (WMS) | `geoservices.bayern.de/od/wms/dop/v1/dop40` | CC BY 4.0; außerhalb Bayerns weiße Kacheln → Protokoll `ortho://` macht Weiß durchsichtig (`src/workers/ortho.worker.ts`) |
| Luftbild Österreich | basemap.at Orthofoto (WMTS) | `mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/{z}/{y}/{x}.jpeg` | CC BY 4.0; außerhalb Österreichs weiß → `ortho://` |
| Luftbild Schweiz | swisstopo SWISSIMAGE (WMTS) | `wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg` | frei (OGD), Quellenangabe; deckt auch Grenzgebiete ab → unterste Luftbildebene |
| Wanderwege | OpenStreetMap-Routen `route=hiking/foot` (Overpass) → eigene Vektorkacheln z8–13 | `public/data/trails/{z}/{x}/{y}.pbf`, erzeugt mit `npm run data:trails` | ODbL; nur Kerngebiet |
| Wanderwege außerhalb | Waymarked Trails (Raster) | `tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png` über Protokoll `ext://` (lässt Kacheln ganz im Kerngebiet aus) | CC BY-SA |
| Klettersteige & Alpinwege | OpenStreetMap via Overpass: `highway=via_ferrata`/`via_ferrata_scale`, `safety_rope`/`assisted_trail`, `sac_scale` T4–T6 → eigene Vektorkacheln z11–13 | `public/data/steige/{z}/{x}/{y}.pbf`, erzeugt mit `npm run data:steige` (scripts/fetch-steige.mjs); nur Kerngebiet | ODbL |
| Pisten & Loipen | OpenStreetMap via Overpass (gebündelt, Vektor) | `public/data/pistes.geojson`, Skript `scripts/fetch-pistes.mjs` | ODbL; nur Kerngebiet |
| Pisten außerhalb | OpenSnowMap (Raster) | `tiles.opensnowmap.org/pistes/{z}/{x}/{y}.png` über `ext://` | CC BY-SA |
| Wald | OpenMapTiles `landcover` class `wood` | aus den OpenFreeMap-Vektorkacheln (Ebene „Wald“) | ODbL |
| Wetter | Open-Meteo Forecast, Archiv | `api.open-meteo.com/v1/forecast`, `archive-api.open-meteo.com/v1/archive` | CC BY 4.0; `elevation`-Parameter für Gipfelwerte |
| Warnungen DE | Bright Sky (DWD) | `api.brightsky.dev/alerts` | DWD-Nutzungsbedingungen |
| Warnungen AT | GeoSphere Austria | `warnungen.zamg.at/wsapp/api/getWarningsForCoords?lon=…&lat=…&lang=de` | CORS offen; Stufen gelb/orange/rot → 1–3 |
| Warnungen CH | – | MeteoSchweiz/MeteoAlarm ohne CORS → App verlinkt nur auf MeteoSchweiz (keine falsche „keine Warnung“-Meldung) | Ausbau: kleine Cloud Function als Proxy |
| Lawinenberichte | avalanche.report (EAWS/CAAML JSON) | `static.avalanche.report/eaws_bulletins/{datum}/{datum}-{DE-BY,AT-02…AT-08,IT-32-BZ}.json` | CC BY 4.0; Bayern-Texte auf Englisch; ab ~17 Uhr für den Folgetag; 404 außerhalb der Saison (NÖ/OÖ oft) |
| Lawinenbulletin Schweiz | SLF (CAAML v6 JSON, deutsch) | `aws.slf.ch/api/bulletin/caaml/de/json` | CORS offen, ~70 KB (br); die CH-Datei bei avalanche.report ist 4,5 MB englisch mit Geometrien → nur Ersatz |
| Schneestationen | LWD (Euregio u. a.) | `static.avalanche.report/weather_stations/stations.geojson` | CC BY 4.0 |
| Schneestationen CH | MeteoSchweiz, automatische Schneehöhe (10 min) | `data.geo.admin.ch/ch.meteoschweiz.messwerte-schneehoehe-automatisch-10min/…_de.json` | OGD; Koordinaten LV95 → `src/lib/swiss.ts`. SLF-IMIS-API ohne CORS |
| Lawinenabgänge | avalanche.report Incidents (LWD Tirol, Kärnten) | `avalanche.report/api/incidents?region={AT-07,AT-02}&seasonYear={Saisonjahr}` | CC BY 4.0; andere Dienste liefern dort nichts; CORS spiegelt die Origin |
| Schneeprofile | avalanche.report Profiles (CAAML v6 im ZIP) | `avalanche.report/profiles-app/api/profiles/export?format=zip&regions=DE-BY,AT-02…AT-08,IT-32-BZ&dateFrom=…&dateTo=…` | CC BY 4.0; im Browser mit fflate + DOMParser gelesen |
| Messstationen AT | GeoSphere Austria Data Hub (TAWES 10 min) | `dataset.api.hub.geosphere.at/v1/station/current/tawes-v1-10min` (+ `/metadata`, `/historical` für 24-h-Änderung) | CC BY 4.0, Parameter `SCHNEE`, `TL` |
| Niederschlagsradar | DWD GeoServer WMS `Niederschlagsradar` | `maps.dwd.de/geoserver/dwd/wms` (Zeitachse aus `…/dwd/Niederschlagsradar/ows?request=GetCapabilities`) | DWD, Quellenangabe; 5 min, Analyse + 2 h Nowcast; als Bild für den Ausschnitt |
| Neuschnee-Vorhersage | DWD GeoServer WMS `Icon-eu_reg00625_fd_sl_TOTSNOW` | wie oben, `dim_reference_time` = Modelllauf | Summe fester Niederschlag (mm ≈ cm) bis +120 h |
| Satellit aktuell | NASA GIBS WMTS | `gibs.earthdata.nasa.gov/wmts/epsg3857/best/{HLS_S30…,HLS_L30…,VIIRS_NOAA20_CorrectedReflectance_TrueColor}/default/{Datum}/…/{z}/{y}/{x}` | frei; leere Tage = 334-Byte-PNG bzw. schwarzes JPEG → Verfügbarkeit per Probekachel |
| Webcams | foto-webcam.eu (Standorte gebündelt) | `public/data/webcams.geojson`, Skript `scripts/fetch-webcams.mjs`; Bild `…/current/400.jpg` erst beim Antippen | Rechte bei den Betreibern, Quelle verlinkt |
| Panoramakameras | Panomax (öffentliche Kameraliste, viele 360°) | `api.panomax.com/1.0/instances/lists/public` (CORS offen) → mit in `public/data/webcams.geojson` (`src: 'pmx'`); Bild `live-image.panomax.com/cams/{id}/recent_reduced.jpg` erst beim Antippen | Rechte bei Panomax/Kamerabetreibern; nur angezeigt und verlinkt |
| Trinkwasser | OpenMapTiles `poi` (class `drinking_water`) | aus den OpenFreeMap-Vektorkacheln | ODbL |
| Lawinenregionen | EAWS regions (gebündelt) | `public/data/avalanche-regions.geojson` (DE-BY, ganz AT, CH, IT-32-BZ; 332 Regionen) | CC0; Quelle ohne CORS → im Projekt abgelegt (`npm run data:emergency -- regions`) |
| Staatsgrenzen | Natural Earth 10m (vereinfacht) | `public/data/countries.geojson` (`… -- countries`) | gemeinfrei; Notrufnummern außerhalb der Lawinenregionen |
| Notfall-Standorte | OpenStreetMap via Overpass (gebündelt) | `public/data/emergency.geojson`, Skript `scripts/fetch-emergency.mjs` | ODbL; Bergrettung, Notaufnahmen, Landeplätze im ganzen Alpenraum DE/AT/CH; Feuerwehr, Polizei, AED nur im Kerngebiet |
| Ortssuche | Photon (Komoot) | `photon.komoot.io/api` | ODbL |
| Routing | BRouter | `brouter.de/brouter` (Profile `hiking-mountain`, `shortest`; Winter: eigenes Profil per POST `/brouter/profile`, erzeugt mit `scripts/make_winter_profile.py`) | MIT |

## Lokale Berechnungen

- **Hangneigung:** Web Worker, Horn-Verfahren auf Mapterhorn-Kacheln, Klassen 30/35/40/45°.
- **Lawinen-Check:** gleicher Worker (`risk://`), je Pixel Neigung, Exposition (8 Sektoren) und Höhe; Region je 8×8-Block per Punkt-in-Polygon.
  Grenzneigung nach Elementarer Reduktionsmethode (Stufe 2 → 40°, 3 → 35°, 4 → 30°, 5 → 25°), in Kernzonen der Probleme
  Neuschnee/Triebschnee/Altschnee/Nassschnee (Exposition + Höhenband aus dem Bericht) eine Stufe strenger; Vor-/Nachmittag = Maximum.
  „treeline“ ≈ 1700 m (Bayern) bzw. 1900 m (Österreich). Logik in `src/lib/risk.ts` (getestet), auch für die Routenprüfung.
- **Auslaufbereiche:** `src/lib/runout.ts` (getestet). Fenster = Kachel z12 (≈ 13 m) bzw. z11 + 2,5 km Rand aus 3×3 Höhenkacheln.
  Anrisszellen: 30–60°, mind. 3 steile Nachbarn, laut Bericht wirksame Stufe ≥ 3 und `judge().cls ≥ 1`. Ausbreitung der
  Energielinie (Pauschalgefälle) per Max-Heap: abwärts in alle Richtungen, eben/aufwärts nur ±45° zur Fließrichtung,
  Abbruch wenn die Linie das Gelände schneidet; < 15 m Fallhöhe ignoriert. α 28° → Klasse 2 (nur Quellen „meiden“),
  α 22° → Klasse 1. Karte: Schraffur in der `risk://`-Kachel; Route/Ortsinfo: Worker-Nachricht `runout-pts` (gleicher Cache,
  Anfragen je z12-Kachel an denselben Worker). Nicht berücksichtigt: Wald, Schneehöhe, Lawinengröße.
- **Höhenlinien:** im Kerngebiet (9,6–13,2° O, 47,15–47,95° N) bis Zoom 13 als vorberechnete Vektorkacheln
  (`public/data/contours`, erzeugt mit `npm run data:contours` → `scripts/build-contours.mjs`). Gleiche Berechnung wie
  in der App (maplibre-contour), aber aus feinerem Höhenmodell (z10–12 aus derselben Zoomstufe statt einer gröberen) und
  ohne Rechenzeit auf dem Gerät; je Bildschirm ~100–150 KB statt ~800 KB Höhendaten. Ab Zoom 14 und außerhalb des
  Gebiets rechnet die App die Linien weiterhin selbst aus dem Höhenmodell (maplibre-contour, im Worker).
  Das Skript lädt einmalig ~150 MB Höhenkacheln (Zwischenspeicher `node_modules/.cache/firno-dem`).
- **Sonnenzeiten/-stand:** SunCalc.
- **Gehzeit:** DIN 33466 (4 km/h, 300 Hm/h auf, 500 Hm/h ab) je 100-m-Abschnitt, persönliche Faktoren je Steigungsklasse.
