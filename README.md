<p align="center">
  <a href="https://firno.de"><img src="docs/images/hero.webp" alt="firno – winter hike and ski tour planner with the avalanche bulletin built in" width="100%"></a>
</p>

<p align="center">
  <a href="https://firno.de"><b>firno.de</b></a> ·
  <a href="#features">Features</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="docs/data-sources.md">Data sources</a>
</p>

<p align="center">
  <a href="https://github.com/NilsMorczinietz/firno/actions/workflows/ci.yml"><img src="https://github.com/NilsMorczinietz/firno/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://firno.de"><img src="https://img.shields.io/website?url=https%3A%2F%2Ffirno.de&label=firno.de&up_message=live&color=1f6f5c" alt="Website"></a>
  <img src="https://img.shields.io/badge/PWA-offline%20ready-1f6f5c" alt="PWA">
  <img src="https://img.shields.io/badge/React-19-20232a?logo=react" alt="React 19">
  <img src="https://img.shields.io/badge/MapLibre%20GL-5-396cb2?logo=maplibre" alt="MapLibre GL 5">
  <img src="https://img.shields.io/badge/Firebase-Hosting%20%C2%B7%20Firestore%20%C2%B7%20Functions-ffca28?logo=firebase&logoColor=black" alt="Firebase">
</p>

**firno** is a web app for planning winter hikes, snowshoe walks and ski tours in the Alps – Bavaria, Austria,
Switzerland and South Tyrol, with extra detail in the Allgäu. It puts the daily avalanche bulletin, slope angles,
weather and daylight on one map and turns your own GPX recordings into a **personal walking-time forecast**.

> The app interface is in German. Everything runs in the browser and installs as a PWA on phones and desktops.

## Features

| | |
|---|---|
| 🗺️ **Map** | Calm greyscale base map in 2D, 3D terrain on demand; hillshade, forest, contour lines, slope angle classes (30/35/40/45°), sun exposure, marked trails, via ferratas / secured paths / alpine routes (T4–T6), pistes & cross-country tracks, lifts, wildlife reserves, summits, huts, drinking water. Satellite and high-resolution aerial imagery for Bavaria, Austria and Switzerland. |
| ⚠️ **Avalanche check** | Slopes rated with the *reduction method* (steepest slope within ~20 m of the track) against the bulletin, including core zones by elevation and aspect, and runout areas from danger level 3, plus a wind-drifted snow estimate (lee aspects) from model wind and new snow. Works on the map, for a single point and along a planned route. |
| 📅 **Tour-day conditions** | A plan is checked for its own day and start time: the bulletin valid that day (or today's as a marked estimate, 1–3 days ahead), critical new-snow amount and wind drift in the 72 h before the start, overnight refreeze, firn window and wet-snow timing per slope (solar geometry with the terrain horizon + simplified energy balance), wind, precipitation and wind chill during the tour. Further ahead: the danger level the route suits, how often that level occurred around the date in past winters (bulletin archive) and a weather look-back. |
| 📋 **Conditions** | Avalanche bulletins for Bavaria, all of Austria, Switzerland (SLF) and South Tyrol; weather warnings (DWD, GeoSphere Austria), snow stations, precipitation radar with nowcast, ICON-EU new-snow forecast, recent satellite images, webcams, avalanche incidents and snow profiles. |
| 🧭 **Route planning** | Draw a route that follows trails (BRouter) – or freehand per section across open terrain – with a dedicated *winter profile* that prefers winter and ski-touring paths and avoids pistes and difficult routes. Safety checks for darkness, danger level, steep slopes, runout zones, via ferratas and secured passages, reserves, warnings, gusts and new snow – critical spots can be routed around. |
| ⏱️ **Personal pace model** | Starts from DIN 33466 and learns personal factors per gradient and snow condition from your GPX tracks (pause and ascent detection, cross-validated 80 % range). Pauses: short stops as a learned or chosen share of the walking time, plus rests planned at a place (summit, marked hut or rest spot, kilometre) with a fixed duration. Every plan shows arrival times along the route. |
| 🥾 **Tours** | GPX import with duplicate detection, notes and markers, export to GPX/KML/GeoJSON, sharing by link (view-only or collaborative editing) with a rendered link preview per route. |
| 🖨️ **Map export** | PDF/PNG/JPG from A5 to A3 at 150–300 dpi, 1:25,000 or 1:50,000, with legend, elevation profile, km grid, north arrow and regional emergency numbers. |
| 📴 **Offline** | Service worker for the app shell, last loaded bulletins and a tile cache; download a map area (base map, terrain, trails, contours, labels) for use without signal. |
| 🆘 **Emergency** | Emergency numbers by country, GPS position as decimal degrees / DMS / UTM, nearest mountain rescue and hospitals. |

## Screenshots

<p align="center">
  <img src="docs/images/desktop-plan.webp" alt="Planning a winter route with walking-time forecast and elevation profile" width="100%">
  <br><sub>Route planning with winter routing, walking-time forecast and arrival times on the elevation profile</sub>
</p>

<table>
  <tr>
    <td width="50%"><img src="docs/images/desktop-avalanche.webp" alt="Avalanche bulletin with avalanche check layer"><br><sub>Avalanche bulletin and slope check for the current region</sub></td>
    <td width="50%"><img src="docs/images/desktop-3d.webp" alt="3D terrain view"><br><sub>3D terrain with slope angles</sub></td>
  </tr>
</table>

<p align="center">
  <img src="docs/images/phones.webp" alt="firno on a phone: map, planning, point info and avalanche bulletin" width="100%">
  <br><sub>On the phone: map with status cards, tour planning, point info and the full avalanche bulletin</sub>
</p>

## Tech stack

- **Frontend:** React 19, TypeScript, Vite, Zustand, MapLibre GL 5 (vector tiles, terrain, custom protocols)
- **Computation in the browser:** Web Workers for slope angle, avalanche check and runout rasters from the elevation model, contour lines, aerial imagery masking
- **Backend:** Firebase Auth, Firestore (security rules with emulator tests), Hosting, Cloud Functions (tour enrichment, share sync, server-rendered link previews with resvg)
- **Offline:** custom service worker generated at build time, offline areas in the Cache Storage API
- **Data:** OpenStreetMap, OpenFreeMap, Mapterhorn DEM, avalanche.report / EAWS, SLF, DWD, GeoSphere Austria, Open-Meteo, BRouter and more – see [docs/data-sources.md](docs/data-sources.md)

## Getting started

Requirements: Node.js 22+ (functions run on Node 22), Java 21 for the Firebase emulators.

```bash
npm install
npm --prefix functions install
npm run dev                 # http://localhost:5173 against the live Firebase project
```

Fully local, without any cloud resources:

```bash
npm --prefix functions run build
npm run emulators           # Auth, Firestore, Functions (UI on http://localhost:4000)
npm run dev:emu             # second terminal: app against the emulators
```

### Tests

| Command | What it checks |
|---|---|
| `npm test` | Unit tests – GPX parsing, codec, analysis, pace model, slope, avalanche check, runout, wind drift |
| `npm run test:e2e` | Browser smoke tests (Playwright, desktop + mobile) against the production build – run `npm run build` first |
| `npm run test:rules` | Firestore security rules in the emulator |
| `npm run test:functions` | Cloud Functions in the emulator |
| `npm run build` | Typecheck and production build |

All of these except the functions emulator test run in [CI](.github/workflows/ci.yml) on every push and pull request.

### Pre-computed data

Large static layers are generated once and served from `public/data`:

| Command | Output |
|---|---|
| `npm run data:contours` | Contour vector tiles z10–13 for the core area (~3 min) |
| `npm run data:trails` | Marked hiking routes as vector tiles z8–13 (Overpass) |
| `npm run data:via-ferrata` | Via ferratas, secured paths and alpine routes as vector tiles z11–13 (Overpass) |
| `npm run data:pistes` · `data:emergency` · `data:webcams` | Pistes, emergency locations, webcam index |
| `python3 scripts/make_winter_profile.py` | BRouter winter routing profile |
| `python3 scripts/brand_assets.py` | Logo, icons and social images |

## Project structure

```
src/
  components/   UI: sidebar panels, dialogs, pages, elevation profile
  map/          MapLibre style, controller, popups, print/export renderer
  lib/          pure logic: geo, GPX, pace model, slope, avalanche check, runout
  services/     data sources: avalanche, weather, planner, offline, Firebase
  workers/      slope/risk and aerial imagery workers
  store/        app state (Zustand)
functions/      Cloud Functions (Node 22)
scripts/        data pipelines, service worker template, brand assets
tests/          Firestore rules and functions emulator tests
docs/           data sources, UX guidelines, images
```

## Deployment

```bash
npm run deploy              # build + Hosting, Firestore rules/indexes, Functions
```

When a hosting rewrite points to a new function (e.g. `/s/**` → `sharePage`), deploy functions first.

## Data & attribution

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL), base map by
[OpenFreeMap](https://openfreemap.org), elevation by [Mapterhorn](https://mapterhorn.com), avalanche bulletins by the
European avalanche warning services via [avalanche.report](https://avalanche.report) and [SLF](https://www.slf.ch),
weather by [Open-Meteo](https://open-meteo.com), [DWD](https://www.dwd.de) and [GeoSphere Austria](https://geosphere.at),
routing by [BRouter](https://brouter.de). The full list with licences is in [docs/data-sources.md](docs/data-sources.md).

> **Safety note:** firno supports tour planning but does not replace training, the official avalanche bulletin or
> your own assessment on site.

## License

© 2026 Nils Morczinietz. All rights reserved – no open-source license has been chosen yet.
