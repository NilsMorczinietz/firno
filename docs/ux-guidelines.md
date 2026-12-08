# Firno – UX/UI guidelines

> Binding design rules for the Firno web app (React + MapLibre GL, Firebase).
> Audience: development and design. As of: December 2026.
> Visual reference: `docs/reference/` (Sentinel.D, Düsseldorf fire brigade).
> The app UI is German; German terms in quotes („…“) are actual UI labels, with an English gloss on first use.

## 0. Vision

Firno is a **map with tools**, not a form with a map. Anyone opening the app should see within
5 seconds: Where am I, what is the avalanche situation, are there any warnings?

**Core principles**

1. **Map first.** The map always takes up most of the screen (desktop ≥ 70 %
   of the width, phone ≥ 60 % of the height with the sheet collapsed).
2. **Calm and factual**, in the style of a civic dashboard: black top bar (48–56 px), white
   left sidebar (320 px) with collapsible layer categories, light gray base map, white
   floating cards with leader lines, warning card top right.
3. **Safety before aesthetics.** Avalanche, weather and emergency information is never hidden behind
   a "?", never color-coded only and never shown without a date/source.
4. **Help on demand.** Explanations sit behind small "?" icons (toggletip, see 1.10).
5. **One codebase, three form factors, two color schemes.** Every feature must work on phone,
   tablet and desktop, light and dark, with mouse, touch and keyboard.

### Design tokens (starting values)

| Token | Light | Dark |
|---|---|---|
| `--bg-app` | `#F2F2F2` | `#121212` |
| `--surface-1` (sidebar, cards) | `#FFFFFF` | `#1E1E1E` |
| `--surface-2` (popover, sheet) | `#FFFFFF` + shadow | `#252525` |
| `--surface-3` (dialog) | `#FFFFFF` + stronger shadow | `#2C2C2C` |
| `--topbar` | `#000000` | `#1E1E1E` |
| `--text` | `#111111` | `#E6E6E6` |
| `--text-muted` | `#555555` (≥ 4.5:1 on white) | `#A8A8A8` (≥ 4.5:1 on `#1E1E1E`) |
| `--accent` | `#0B57D0` | `#A8C7FA` |
| `--danger` | `#B3261E` | `#F2B8B5` |
| `--focus` | `#0B57D0`, 2 px + 2 px offset | `#A8C7FA`, 2 px + 2 px offset |

Spacing on a 4 px grid (4/8/12/16/24/32). Font: system font stack, base 16 px, line height 1.5;
map cards at least 14 px, digits with `font-variant-numeric: tabular-nums`.

---

## 1. Usability heuristics (Nielsen) for Firno

| # | Heuristic | Concrete rule for Firno |
|---|---|---|
| 1 | Visibility of system status | Each layer shows its loading state in the counter badge (spinner → number). Timestamp „Stand: 07.12., 17:00“ (as of …) on every avalanche and weather card. GPX upload with a progress bar. |
| 2 | Match with the real world | Mountaineers' terms: „Gehzeit“ (walking time), „Hm“ (meters of elevation), „Hangneigung“ (slope angle), „Gefahrenstufe“ (danger level), „Hütte“ (hut). No technical terms („Layer“, „GeoJSON“, „Feature“). Walking time as a range („2:45–3:15 h“), not with false precision. |
| 3 | User control and freedom | Every route point can be undone (Undo, Ctrl+Z). Sheets and dialogs close with ✕, Esc and the back button. Deleting tracks uses a 5 s undo snackbar instead of a confirmation prompt. |
| 4 | Consistency and standards | Same component for all info cards; "?" always to the right of the heading; primary action always bottom right in the dialog. Map controls (zoom, compass, layers) always bottom right. |
| 5 | Error prevention | GPX file picker filters on `.gpx`; route planning snaps to trails; account deletion only after confirmation (see 7.4). |
| 6 | Recognition rather than recall | Active layers stay visible as checkmarks, even when collapsed („Wetter 2/4“ (weather 2/4)). The last view (extent, layers) is stored locally and restored on startup. |
| 7 | Flexibility and efficiency | Keyboard shortcuts for power users (see 2.5), sharing via link with the map extent in the URL. Beginners need none of these. |
| 8 | Aesthetic, minimalist design | On first open, light theme and only base layers (contour lines, trails, roads, lifts, wildlife protection, summits, huts, water, places, weather points) – no colorful overlays. At most 3 figures per info card; details only after tapping. |
| 9 | Recognize and recover from errors | Error messages state cause and solution in everyday language (chapter 6). |
| 10 | Help and documentation | Context help via "?" toggletip, at most 3 sentences plus an optional link „Mehr erfahren“ (learn more). |

### 1.10 The "?" help icon (toggletip)

- Implement as `<button aria-label="Hilfe zu Hangneigung" aria-expanded>`, not as a `<span>`.
- Visible 20–24 px, hit area ≥ 44 × 44 px (invisible padding).
- Opens on **click/tap**, not on hover (touch has no hover). Closes with Esc, another
  click or a click outside. Content in an `aria-live="polite"` region.
- Always in the same position relative to the heading (WCAG 3.2.6 "Consistent Help").

Source: [NN/g – 10 Usability Heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/)

---

## 2. Accessibility (WCAG 2.2 AA)

### 2.1 Contrast
- Body text ≥ **4.5:1**, large text (≥ 24 px or ≥ 18.66 px bold) ≥ **3:1** (SC 1.4.3).
- UI elements, icons, checkbox borders, meaningful map lines, focus ring ≥ **3:1** against
  adjacent colors (SC 1.4.11).
- Map labels get a halo (1.5–2 px, background color) so they stay legible on any
  background.

### 2.2 Target size (SC 2.5.8)
- AA minimum: **24 × 24 CSS px**, or 24 px circles around smaller targets must not overlap.
- Firno's standard is stricter: **44 × 44 px** for all touch targets (see chapter 3).

### 2.3 Focus
- Focus always visible (SC 2.4.7); never `outline: none` without a replacement. Use `:focus-visible`.
- Focused elements must not be fully hidden by the top bar, bottom sheet, cookie banner or
  warning card (SC 2.4.11) → set `scroll-padding`.
- When opening a dialog/sheet move focus into it, when closing return it to the trigger.

### 2.4 Motion
- Respect `prefers-reduced-motion: reduce`: replace `flyTo`/`easeTo` with `jumpTo`,
  turn off camera rotation and parallax, transitions ≤ 100 ms or no animation.
- No content flashes more than 3× per second (SC 2.3.1).

### 2.5 Keyboard
- The whole app is usable without a mouse; logical tab order: top bar → sidebar → map →
  map controls → warning card. „Zur Karte springen“ (skip to map) skip link as the first element.
- Map focusable (`tabindex="0"`, `aria-label="Karte"`), MapLibre keyboard controls active:
  arrow keys pan, `+`/`−` zoom, Shift+arrows rotate/tilt.
- Drag gestures (moving the route, dragging the sheet) need a non-drag alternative (SC 2.5.7):
  buttons „Punkt einfügen/entfernen“ (insert/remove point), the sheet handle is also a button.
- Map content (huts, summits, warnings) additionally as a searchable list in the
  sidebar – the canvas map is not readable by screen readers.

### 2.6 Colorblind-safe map colors
- **Never color alone**: every encoding also via number, text, symbol, pattern or line style.
- Categories (POI types) from the Okabe-Ito palette: `#E69F00` `#56B4E9` `#009E73` `#F0E442`
  `#0072B2` `#D55E00` `#CC79A7` `#000000`. No red-green pairs as the only distinction.
- Continuous values (elevation, snow depth) with perceptually uniform scales (viridis/cividis).
- Piste colors follow the convention (blue/red/black), plus the label „leicht/mittel/schwer“ (easy/intermediate/difficult).
- Check with a simulator (Chrome DevTools → Rendering → "Emulate vision deficiencies").

Sources: [W3C – What's New in WCAG 2.2](https://www.w3.org/WAI/standards-guidelines/wcag/new-in-22/) ·
[Understanding 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) ·
[MDN – Media queries for accessibility](https://developer.mozilla.org/en-US/docs/Web/CSS/Media_Queries/Using_media_queries_for_accessibility) ·
[Datawrapper – Color blindness](https://www.datawrapper.de/blog/colorblindness-part2)

---

## 3. Touch targets, mobile patterns and breakpoints

### 3.1 Target sizes
- Apple HIG: **44 × 44 pt**; Material 3: **48 × 48 dp**. Firno: **min. 44 × 44 px**, primary buttons
  48 px tall on phone, spacing between targets ≥ 8 px.
- Checkbox rows in the layer list: the whole row (≥ 44 px tall) is clickable, not just the box.
- Map markers: visible 24–32 px, hit area 44 px; cluster when overlapping.

### 3.2 Breakpoints (based on Material window size classes)

| Class | Width | Layout |
|---|---|---|
| Compact (phone) | < 600 px | Full-screen map, top bar 48 px, bottom sheet for layers and details |
| Medium (tablet portrait) | 600–839 px | Sidebar as a slide-in overlay (320 px), details in the sheet |
| Expanded (tablet landscape, laptop) | 840–1199 px | Fixed sidebar 320 px, details as a floating card |
| Large | ≥ 1200 px | Fixed sidebar, plus an optional detail panel on the right (360 px) |

Breakpoints as CSS container/media queries in `px`; don't base the layout on the device type (user agent).

### 3.3 Bottom sheet (phone)
- Three snap heights: **collapsed** (~ 96 px: handle + title + avalanche level), **half** (~ 50 %),
  **full** (~ 90 %, map stays visible at the top).
- Non-modal for layers and details (map stays usable); modal only for confirmations.
- Visible handle (32 × 4 px) with button semantics; swipe down, ✕ and
  browser back close or collapse it (push a history entry).
- The sheet must not cover the selected map point → offset the map with `padding`.
- Note: according to NN/g the middle of the screen is easiest to reach, not the bottom edge – the
  sheet is a space argument, not a thumb argument. Frequent map actions (location, layers) bottom
  right above the collapsed sheet, rarely used ones (export, account) in the menu.
- Respect safe areas: `env(safe-area-inset-bottom)` and `100dvh` instead of `100vh`.

### 3.4 Gestures
- One finger pans, two fingers zoom/rotate/tilt. When scrolling the page with
  embedded maps (share view), enable `cooperativeGestures`.
- Long press on the map = context action (set point) – always also reachable via a button.

Sources: [Apple – UI Design Tips](https://developer.apple.com/design/tips/) ·
[Google – Touch target size](https://support.google.com/accessibility/android/answer/7101858) ·
[NN/g – Bottom Sheets](https://www.nngroup.com/articles/bottom-sheet/) ·
[Android – Window Size Classes](https://developer.android.com/develop/ui/compose/layouts/adaptive/window-size-classes)

---

## 4. Map UI

### 4.1 Layer controls (sidebar)
- Categories as in the reference: **„Touren“** (tours: trails, my tracks, planned route),
  **„Winter“** (pistes, lifts, slope angle > 30°), **„Sicherheit“** (safety: avalanche danger, DWD warnings,
  rescue stations), **„Orte“** (places: summits, huts), **„Wetter“** (weather: weather maps).
- Category header: name in capitals, counter badge (active warnings/objects), link
  „Alle einblenden/ausblenden“ (show/hide all), chevron for collapsing. State is persisted.
- Each layer: checkbox + icon + name + optional counter + optional warning icon + "?".
- Layers not visible at the current zoom are grayed out with the hint
  „ab Zoom 12 sichtbar“ (visible from zoom 12) instead of silently showing nothing.
- Base map (light/dark/terrain/aerial) as a tile picker in the layers button bottom right.

### 4.2 Legends
- Legend directly below the enabled layer in the sidebar (progressive disclosure), not
  as a separate window. On the phone in the sheet below the layer toggle.
- At most 6 classes per legend; values with units („30–35°“, „Stufe 3 – erheblich“ (level 3 – considerable)).

### 4.3 Avoid clutter
- Default on first start: base map, trails, huts, summits, avalanche danger (in winter) and
  DWD warnings. Everything else off.
- `minzoom` per layer (e.g. lifts from 11, huts from 10, at most 8 weather maps at once).
- Cluster points, labels via MapLibre collision detection; no labels below 11 px.
- Slope angle (raster, 30–35° yellow, 35–40° orange, 40–45° red, > 45° purple) and avalanche regions
  (areas) not both fully filled: avalanche regions as outline + 25 % fill, slope angle
  at 50–60 % opacity. Explain via "?" that the color scales differ.

### 4.4 Popups, floating cards, side panels
- **Floating card with leader line** (reference Sentinel.D) for short info: icon,
  at most 3 values, "?", target ≤ 220 px wide. At most ~8 at once, otherwise a list.
- **Detail panel/sheet** for anything with actions or > 3 values (hut with opening hours,
  track with elevation profile, avalanche bulletin).
- **Warning card top right**: only the most important current warning (highest level), with level,
  time period, „Zuletzt aktualisiert“ (last updated), link to the source. Multiple warnings → „+2 weitere“ (+2 more).
- On the phone, marker + sheet replace the floating cards (too little room for leader lines).

### 4.5 Elevation profile and route planning
- Profile as a chart below the map (desktop) or in the sheet (phone), height 120–160 px.
- Hover/tap in the profile shows a synchronized marker on the map – and vice versa.
- Always show these figures: distance (km, 1 decimal place), ascent/descent (Hm), walking time range,
  max. slope angle along the route (with warning icon from 30°).
- Walking time forecast: explain the basis via "?" („aus 12 eigenen Touren“ (from 12 of your own tours)); without own tracks
  fall back to DIN 33466 with the hint „Noch keine eigenen Touren – Standardformel“ (no own tours yet – standard formula).

### 4.6 Attribution (mandatory)
- OSM data: „© OpenStreetMap-Mitwirkende“ (© OpenStreetMap contributors) linked to `openstreetmap.org/copyright`,
  **visible without interaction**, usually bottom right. Don't collapse the MapLibre attribution
  into an "i" icon on the phone.
- Name other sources as well: terrain data (e.g. GeoBasis-DE/BKG, CC BY 4.0), DWD
  („Datenbasis: Deutscher Wetterdienst“ (data basis: German Weather Service)), avalanche warning services (Bavaria, Tyrol, Vorarlberg).
- **Exports (PNG/PDF)**: burn the attribution into the image, for PDFs also add a note on the ODbL.
  GPX export includes attribution in the `<metadata>` block.

### 4.7 3D terrain and performance
- 3D is a toggle, not a requirement. Default: desktop 3D on (pitch 45°), phone 2D (battery).
- `maxPitch` ≤ 70°, exaggeration 1.0–1.5. No camera flights with `prefers-reduced-motion`.
- Large datasets as vector tiles (MVT), not as huge GeoJSON; simplify own tracks
  (Douglas-Peucker) and separate static/dynamic sources.
- Only load visible layers; don't fetch data for hidden layers.
- Goal: ≥ 30 fps while panning on a mid-range phone, first map render < 3 s on 4G.

Sources: [OSM – Attribution Guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines) ·
[OSM Wiki – Attribution](https://wiki.openstreetmap.org/wiki/Attribution) ·
[Mapbox – Working with large GeoJSON](https://docs.mapbox.com/help/troubleshooting/working-with-large-geojson-data/) ·
[MapLibre GL JS](https://maplibre.org/projects/gl-js/)

---

## 5. Dark mode

- Three options in the settings: **„System“** (default, `prefers-color-scheme`), **„Hell“** (light),
  **„Dunkel“** (dark). Store the choice locally; no flash of the light theme while loading (set the theme class
  via an inline script in `<head>`).
- **No pure black** for surfaces: background `#121212`, text not pure white but `#E6E6E6`.
- **Elevation through lighter surfaces** instead of shadows: `surface-1` < `surface-2` < `surface-3`
  (see tokens). Shadows have no effect in the dark.
- **Desaturate colors**: accent colors in light, less saturated tones (e.g. `#A8C7FA`
  instead of `#0B57D0`) so they don't shimmer and reach 4.5:1.
- **Top bar**: in the dark `#1E1E1E` with a 1 px divider `#333`, otherwise it blends in.
- **Dedicated dark map style** (not via CSS `invert()`): dark gray base, muted
  trails, light labels with a dark halo, reduced hillshading (opacity ~ 0.3).
- **Safety colors stay official** (EAWS, DWD): don't desaturate; add a dark
  outline and text label instead. Likewise light overlays on a dark map at ~ 60 % opacity.
- Exports (PNG/PDF) always in the light style (printing).
- Check both themes with all layer combinations via screenshot tests.

Sources: [Material Design – Dark theme](https://m2.material.io/design/color/dark-theme) ·
[Material – Tone-based surfaces in M3](https://material.io/blog/tone-based-surface-color-m3)

---

## 6. Error messages, empty and loading states

### 6.1 Error messages
- Structure: **What happened? – Why (if helpful)? – What can I do?** In everyday language,
  without error codes in the main text (code in small print below for support), without blaming the user.
- Show the error where it occurred (at the field, on the map, at the upload), not only as a toast.
- Presentation: icon + text + red border (not only color), `role="alert"` or `aria-live`.
- **Never clear** input on errors.

| Bad | Good |
|---|---|
| „Fehler 400“ (error 400) | „Die Datei „tour.gpx“ enthält keine Trackpunkte. Exportiere die Tour in deiner App erneut als GPX und lade sie hier hoch.“ (The file "tour.gpx" contains no track points. Export the tour from your app as GPX again and upload it here.) |
| „Ungültige Eingabe“ (invalid input) | „Bitte gib eine E-Mail-Adresse wie name@beispiel.de ein.“ (Please enter an email address like name@beispiel.de.) |
| „Netzwerkfehler“ (network error) | „Wetterdaten konnten nicht geladen werden. Wir versuchen es automatisch erneut. [Jetzt erneut versuchen]“ (Weather data could not be loaded. We'll retry automatically. [Retry now]) |

### 6.2 Inline validation
- Validate when leaving the field (`blur`) or on submit, **not while typing**.
- The error disappears as soon as the input is corrected.
- On submit with errors: focus the first invalid field, summary at the top.

### 6.3 Loading states
- < 1 s: no indicator (prevents flicker; only show an indicator after ~ 400 ms).
- 1–10 s: **skeleton** for structure (sidebar, info cards, lists), **spinner** for
  single actions (loading a layer → spinner in the counter badge).
- > 10 s: **progress bar with percentage** and remaining time (GPX upload, PDF export).
- The map shows the base map immediately; layers appear one by one. Skeletons have the
  dimensions of the final content (no layout shift, see CLS).

### 6.4 Empty states
- Explain + offer the next action, e.g. „Noch keine Touren. Lade eine GPX-Datei hoch, damit
  Firno deine persönliche Gehzeit lernt. [GPX hochladen]“ (No tours yet. Upload a GPX file so Firno learns your personal walking time. [Upload GPX]).
- „Keine Warnungen“ (no warnings) is a positive state: „Keine amtlichen Warnungen für diesen Ausschnitt.
  Stand: 07.12., 12:31“ (No official warnings for this area. As of …) (reference `sentinel-d-keine-warnungen.png`).

### 6.5 Offline and stale data
- Offline banner below the top bar: „Offline – Touren, Offline-Karten und zuletzt geladene Berichte bleiben verfügbar.“ (Offline – tours, offline maps and recently loaded bulletins remain available.)
- Areas saved for offline use: menu → „Offline-Karten“ (offline maps), map panel at the bottom, tour menu „Gebiet offline speichern“ (save area offline).
- Mark cached avalanche/weather data with its age; clearly gray out expired bulletins
  + „Abgelaufen – nicht für Tourenentscheidung verwenden“ (expired – do not use for tour decisions).
- Disable actions that need the network (sharing, upload) with the reason in a tooltip;
  queue uploads and retry once connected.

Sources: [NN/g – Error-Message Guidelines](https://www.nngroup.com/articles/error-message-guidelines/) ·
[NN/g – Hostile Error Messages](https://www.nngroup.com/articles/hostile-error-messages/) ·
[NN/g – Progress Indicators](https://www.nngroup.com/articles/progress-indicators/)

---

## 7. Forms, sign-in, account and legal

### 7.1 Sign-in
- Primarily **„Mit Google anmelden“** (sign in with Google; official button following Google's branding guidelines) and
  **email link** (passwordless) or passkey. Password only as a fallback.
- Map and avalanche situation usable **without an account**; only require sign-in when saving/uploading.
- WCAG 3.3.8 (AA): no memory or puzzle test. Allow pasting and password managers,
  correct `autocomplete` attributes (`email`, `current-password`, `new-password`,
  `one-time-code`), show-password toggle.
- Email link: hint „Öffne den Link auf diesem Gerät“ (open the link on this device), short validity (e.g. 1 h), and displayed.

### 7.2 Password reset
- One field (email), one action. Always the same response, regardless of whether an account exists:
  „Falls ein Konto zu dieser Adresse besteht, haben wir dir einen Link geschickt.“ (If an account exists for this address, we've sent you a link.)
- Link is time-limited; after resetting, redirect straight to a signed-in state.

### 7.3 Forms in general
- One field per row, label above the field (no placeholder as label), mark required fields.
- Don't ask again for data already known (WCAG 3.3.7).
- Matching keyboards: `inputmode="decimal"` for numbers, `type="email"`.

### 7.4 Pause, delete account, sign out
- Path: **menu → settings → account**, at most 2 clicks to „Konto löschen“ (delete account), not hidden.
- **Sign out**: one click, no confirmation.
- **Pause**: explains what happens (data is kept, shared links are disabled,
  reactivation by signing in).
- **Delete**: the confirmation dialog states the concrete consequences („12 Touren, 3 geteilte Links und deine
  Gehzeitprognose werden endgültig gelöscht“ (12 tours, 3 shared links and your walking time forecast will be permanently deleted)), offers **„Alle Touren als GPX exportieren“** (export all tours as GPX)
  beforehand (data portability, Art. 20 GDPR) and requires a deliberate action (typing
  „LÖSCHEN“ (DELETE) or signing in again – Firebase requires
  `requires-recent-login` for older sessions anyway, catch this event gracefully).
- Destructive button in red, labeled with the action („Konto endgültig löschen“ (permanently delete account)), not "OK".
- Carry out deletion **without undue delay** (Art. 17 GDPR; response deadline for requests at most 1 month,
  Art. 12(3)) – including Firestore documents, Storage files, Auth entry. Confirmation by email.
  Name any data that must be retained by law.

### 7.5 Legal pages (short)
- **Imprint** (§ 5 DDG): easily recognizable, directly reachable (at most 2 clicks), always
  available. Link „Impressum“ (named exactly that) at the bottom of the sidebar or in the phone menu.
- **Privacy policy** (Art. 13 GDPR): linked with equal prominence; names Firebase (Google),
  map tile servers (IP transfer), weather/avalanche APIs, retention period, data subject rights.
- **Consent** (§ 25 TDDDG): obtain consent beforehand for analytics (e.g. Firebase/Google Analytics) and other
  storage access that is not strictly necessary. „Ablehnen“ (reject) on equal footing with
  „Akzeptieren“ (accept) (same level, same size). Technically necessary things (auth session,
  theme, last map view) need no consent. Withdrawal possible at any time in the settings.
- The consent banner must not cover the avalanche warning or the focus (SC 2.4.11).

Sources: [NN/g – Passwordless Accounts](https://www.nngroup.com/articles/passwordless-accounts/) ·
[Apple – Account deletion](https://developer.apple.com/support/offering-account-deletion-in-your-app/) ·
[§ 25 TDDDG](https://www.gesetze-im-internet.de/ttdsg/__25.html) ·
[IHK – Imprint requirement](https://www.ihk.de/koeln/hauptnavigation/recht-steuern/impressum-pflichtangaben-auf-websites-5271690) ·
[DSK – Guidance on digital services](https://datenschutzkonferenz-online.de/media/oh/OH_Digitale_Dienste.pdf)

---

## 8. Performance UX (Core Web Vitals)

Target values (75th percentile, same for mobile and desktop):

| Metric | Good | Poor |
|---|---|---|
| LCP (Largest Contentful Paint) | ≤ 2.5 s | > 4.0 s |
| INP (Interaction to Next Paint) | ≤ 200 ms | > 500 ms |
| CLS (Cumulative Layout Shift) | ≤ 0.1 | > 0.25 |

**Rules for Firno**
- Render the app shell (top bar, sidebar, warning card placeholder) immediately; load MapLibre via
  dynamic `import()`. The canvas doesn't count as an LCP element – LCP is usually
  text in the sidebar or warning card, so prioritize those.
- Initial JS (without MapLibre) ≤ 200 KB gzip; legal pages, PDF export, elevation profile chart
  as separate chunks.
- **INP**: a checkbox changes its state immediately; the layer loads asynchronously afterwards.
  GPX parsing and walking time calculation in a web worker; debounce input in search/route (150–300 ms).
- **CLS**: fixed heights for top bar, warning card, banners, skeletons; offline/consent banners as
  overlays instead of pushing content; fonts with `font-display: swap` + matching fallback metrics.
- Tiles and static data with long cache lifetimes, service worker for the app shell.
- Measure with `web-vitals` in the field (only after consent) and Lighthouse in CI.

Source: [web.dev – Core Web Vitals Thresholds](https://web.dev/articles/defining-core-web-vitals-thresholds)

---

## 9. Safety-critical information

### 9.1 Avalanche danger (EAWS)

| Level | Name | Color | Text color on it |
|---|---|---|---|
| 1 | „gering“ (low) | `#CCFF66` | Black |
| 2 | „mäßig“ (moderate) | `#FFFF00` | Black |
| 3 | „erheblich“ (considerable) | `#FF9900` | Black |
| 4 | „groß“ (high) | `#FF0000` | Black (5.2:1; white only 4.0:1) |
| 5 | „sehr groß“ (very high) | red-black checkered (official pattern) | White on a black label |

- Always **number + name + color + official pictogram**, never color alone.
- Yellow/green areas have < 3:1 on a light gray map → dark outline (1–1.5 px, `#333`).
- Show elevation and aspect dependency („oberhalb 1800 m: 3, darunter: 2“ (above 1800 m: 3, below: 2)) and avalanche problems
  when the bulletin provides them.
- Always visible: validity period, publisher (Lawinenwarndienst Bayern, LWD Tirol,
  LWD Vorarlberg – Kleinwalsertal and Tannheimer Tal are in Austria!), link to the original bulletin.
- EAWS is revising the scale (rollout planned for winter 2027/28): keep colors and names
  centrally in one configuration file.

### 9.2 Emergency numbers
- „Notruf“ (emergency call) reachable from place info, track detail, plan panel and key N.
  No emergency button in the top bar and no entry in the account menu (owner decision 2026-12-08).
- Content: **112** (European emergency number, DE and AT; in Bavaria directly to the integrated control center including
  mountain rescue), **140** (alpine emergency/mountain rescue Austria), 144 (ambulance AT).
  Numbers as `tel:` links, at least 48 px tall.
- Show the current position as coordinates (decimal degrees and UTM) for reading out/copying
  if the user has granted location access.
- Note: 112 also works without a SIM/credit on any available network.

### 9.3 Disclaimer and limits of trust
- Short, visible notice on first start and in the route panel: „Firno ersetzt weder den
  amtlichen Lawinenlagebericht noch eigene Tourenplanung und Einschätzung vor Ort.“ (Firno replaces neither the official avalanche bulletin nor your own tour planning and assessment on site.)
- Slope angle, walking time forecast and routes are **planning aids**: explain the data basis and
  accuracy via "?" (e.g. resolution of the terrain model).
- Never present missing or stale safety data as „keine Gefahr“ (no danger):
  „Keine Daten“ (no data; gray hatched) ≠ „Stufe 1“ (level 1).
- DWD warnings with official wording, level (e.g. „Stufe 1 von 4“ (level 1 of 4)), time period and source.

Sources: [EAWS – Avalanche Danger Scale](https://www.avalanches.org/standards/avalanche-danger-scale/) ·
[EAWS – Downloads (color values)](https://www.avalanches.org/downloads/) ·
[oesterreich.gv.at – What to do in avalanche and mountain accidents](https://www.oesterreich.gv.at/themen/notfaelle_unfaelle_und_kriminalitaet/katastrophenfaelle/1/Seite.29500327.html) ·
[DAV – Emergency calls and rescue in the Alps](https://www.alpenverein.de/artikel/notruf-und-rettung-in-den-alpen_3802c636-0bd1-4f83-a33a-e9b266bd51d8)

---

## 10. Release checklist

**Basics**
- [ ] All pages checked at 360 px, 768 px, 1280 px and 1920 px width
- [ ] Light and dark mode checked with all layers, no flash while loading
- [ ] The map takes up most of the screen at every breakpoint

**Accessibility**
- [ ] Text contrast ≥ 4.5:1, UI/map elements ≥ 3:1 (automated with axe/Lighthouse)
- [ ] All touch targets ≥ 44 × 44 px, including "?" icons and map markers
- [ ] Fully operable by keyboard, focus always visible and not hidden
- [ ] `prefers-reduced-motion` turns off camera flights
- [ ] No information conveyed by color alone (colorblindness simulation done)
- [ ] Screen reader test (VoiceOver/TalkBack/NVDA) for layer list, dialogs, error messages

**Map**
- [ ] OSM and all source attributions visible without interaction, also on the phone
- [ ] PNG/PDF exports contain attribution and the ODbL note
- [ ] Default layers ≤ 6, layers outside their zoom range marked as such
- [ ] Bottom sheet: three snap heights, closes with the back button, doesn't cover the selection
- [ ] 3D runs at ≥ 30 fps on a mid-range phone or is off there by default

**States and copy**
- [ ] Every error message states cause and solution, no bare error codes
- [ ] Loading, empty and offline states exist for every list and every layer
- [ ] All UI text in German, correct umlauts, mountain sports terms instead of technical terms

**Safety**
- [ ] EAWS levels with number, name, official color and pictogram
- [ ] Bulletin shows validity, publisher and link; expired data clearly marked
- [ ] „Keine Daten“ (no data) is clearly distinguishable from „Stufe 1“ (level 1)
- [ ] Emergency call (112, 140) reachable with 1 tap, `tel:` links work
- [ ] Disclaimer visible on first start and in the route panel

**Account and legal**
- [ ] Map usable without an account
- [ ] Account deletion reachable in ≤ 2 clicks, with description of consequences, GPX export and confirmation
- [ ] Deletion fully removes Auth, Firestore and Storage; confirmation email arrives
- [ ] Imprint and privacy policy reachable from every view in ≤ 2 clicks
- [ ] Analytics only after consent; „Ablehnen“ (reject) on equal footing; withdrawal in settings

**Performance**
- [ ] LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1 (Lighthouse mobile + field data)
- [ ] MapLibre and rarely used features loaded via code splitting
- [ ] GPX parsing in a web worker, layer checkbox responds immediately

---

## Appendix: Ubilabs references (Düsseldorf fire brigade) and implemented decisions

Images and sources: `docs/reference/` and `docs/reference/ubilabs/QUELLEN.md` (internal reference only, do not publish).

Observations from the references:
- Jet-black header, white sidebar, light gray category headers (~#D9D9D9) with a round counter badge.
- Very light, neutral base map; areas outside the area of interest are grayed out.
- Each data type has its own marker shape (dark blue tiles with a large number + small unit, round measurement badges); leader lines black with a dot.
- Warning cards white, ring in the level color, large number („Stufe 1/4“ (level 1/4)), validity, link.
- Compact index cards with a ring („1/5“), equal width, stacked.

Implemented in Firno:
- 4 px corners (cards, buttons, fields); only counters, rings and markers are round.
- Default map „Grau“ (gray): light in 2D, dark gray relief model in 3D; colorful raster overlays off by default.
- Uniform status tiles: ring on the left (44 px), title, one line of context, meta line.
- Action bars as equal-width tiles with icon above text (pattern like Google/Apple Maps);
  destructive actions (delete) not in the main bar but as a red text link at the end.
- Emergency red fixed at #d6122a (also in dark mode), accent blue #2563eb (dark #60a5fa) only for own tours/selection,
  petrol #0d9488 for plans, sun #e8590c, EAWS colors exclusively for avalanche danger.
- Brand: name always lowercase – "firno". Wordmark in Gabarito Black (geometric sans with rounded bowls, SIL OFL 1.1, source `scripts/fonts/`) with one detail: the crossbar of the "f" is drawn as a small ridge; as outlines (no web font). Mark "Doppelgrat": a front ridge with a fore-summit and a thinner ridge behind it, round strokes. In the header mark + wordmark in white, no tile; the mark is sized so its front ridge matches the wordmark's stem width. App icon: paper white on fir green #17322b with fine grain. Browser tab (favicon): white on near-black grey #1c1f1e, in light and dark mode. Share image: paper white, real contour lines (Allgäu main ridge), wordmark. All files (favicon, app icons, share image, src/lib/brand.ts) are generated by `python3 scripts/brand_assets.py` – do not edit by hand.
