# Plan-derived building models (Davis, McLaughlin, Soda, Hesse, O'Brien) and the campus view

Davis Hall and McLaughlin Hall were published on 7 Dec 2026; Soda Hall, Hesse
Hall, O'Brien Hall and the campus view on 8 Dec 2026, by the owner's decision.

- One building: `plan-models/index.html?b=davis|mclaughlin|soda|hesse|obrien`
  (also opened from the campus map, "Open 3D plan model").
- Look inside: the main button fades the exterior and spreads the levels apart
  so the whole building can be looked through; "Tour" sweeps level by level.
  `&browse=1` or `&browse=<level>` opens it directly. First-person walking
  stays as the small per-level "walk" buttons.
- Floor-plan view: the "Plan" button, or `&plan=<level>` in the address, shows
  one level from above with room labels (north up, walls cut 1.2 m above the
  floor).
- Campus view: `plan-models/index.html?view=campus`. All five buildings and
  Grimes stand on the same ground; double-click a building to open it. Grimes
  opens the walkable 29 Nov 2026 scan with the BIM overlay (`doe2park.github.io/grimes-walk/`).

## What the models are

- **Source:** UC Berkeley space-management floor plans (DWG), converted to a
  3D model. Not a BIM export, not surveyed, no MEP, no ceilings.
- **Heights:** McLaughlin storey elevations from the 1930 section drawing;
  Hesse basement and level 1 from a 1930 drawing, level 2 an estimate; Davis,
  Soda and O'Brien floor-to-floor heights are estimates. Wall, door and
  glazing heights are assumed.
- **Exterior:** approximated from public photos; inferred parts are labelled.
- **Routes:** rule-based capture-route drafts, not checked on site.
- **Grimes in the campus view:** a simplified exterior copy of the BIM model,
  placed by a fit to four surveyed wall-top corners (RTK, 4 Dec 2026; fit 2 cm).
  The corner matches were read from photos and are not confirmed on site.

## Surroundings

- **Terrain:** USGS 3DEP 1 m bare-earth lidar (`terrain.json`, `terrain.bin`).
  The height of each model on the terrain is an estimate.
- **Ground, Map style (default):** drawn in the page from OpenStreetMap data
  (`ground.json`, `context.json`; © OpenStreetMap contributors).
- **Ground, Photo style:** Esri World Imagery tiles, loaded from Esri.
- **Neighbours:** other buildings in this folder are drawn as their exterior
  shell (`<id>-shell.glb`); everything else is a grey mass from OpenStreetMap.

## Energy layer (campus view)

Since 10 Dec 2026 the campus view is the campus hub; the ArcGIS map was retired to
`legacy/grimes-campus-map-arcgis.html`. `?layer=energy` (or the "Latest electricity
demand" switch) puts a pin on the roof of each building of the energy feed:

- **Data:** UC Berkeley BMO feed (legacy), read only from the `data` branch:
  `campus_energy.json`, `campus_energy_history.json`, `energy_baseline.json`, the same
  files the old map read. `campus-energy.js` takes its timestamp and LIVE / LATEST rules
  from `twin/element-cards.js`, as the energy dashboard does (`tests/reading-rules.test.cjs`).
- **Colours:** the old map legend: low < 100 kW, medium 100-300 kW, high > 300 kW; grey
  when there is no reading or it is older than 24 h ("No live reading"). Ring: the five
  largest users now.
- **Scope:** a building with a missing meter, or whose meters are only part of the load, is shown
  with that note and stays out of the campus total and the ring.
- **Card:** latest kW, reading time (Pacific), the hour-of-week "typical" comparison,
  the readings of the last 24 h, meters summed, and a link to the energy dashboard
  (`campus-energy-dashboard.html?b=<id>`).
- **Buildings:** `campus-energy-buildings.json`, the old map's list of 61 buildings with
  the 3D building each is drawn as (registry id or lidar OSM id; `no3d`: not drawn). Built
  by the private kit tool `campus_energy_links.mjs`. Pin positions are roofs of lidar or
  plan models. Feed buildings with coordinates and no linked model use hollow pins at
  approximate locations; places the energy feed does not report get no pin. Overlapping pins offer a building picker and the selected
  building takes priority. All pin locations are approximate.
- **Layer off:** a click on (or search for) a building of that list still opens its card;
  the three files are then read once. On phones an "Energy use" chip on the map turns
  the pins on and off.
- **Dashboard links:** the bar tab, the panel's "dashboard" link and the card's "Open in
  dashboard" all carry the building chosen last in 3D (`?b=<id>`). A building that is not
  on the list sends no `?b`; the dashboard then says that it shows its default building
  (Grimes), and the same when `?b` has no row in `campus_energy.json`.

## Gaussian test (opt-in)

`?view=campus&gs=grimes[&gsl=lite|mid|full]` (default lite) is a performance test, off unless the flag is set. Near Grimes
(130 m) the 29 Nov 2026 Gaussian model (from `/grimes-walk/`, GaussianSplats3D 0.4.7) replaces the Grimes exterior shell;
it hides beyond 190 m and is unloaded after 8 s. It is an interior capture, its placement is provisional, and it is not an
exterior model. Measured 12 Dec 2026 in the app browser: lite 27-42 fps near Grimes on desktop, mid 12-20 fps.

## Files

`buildings.json` is the registry: one entry per building, paths relative to
this folder. `campus.json` holds the per-building summary shown in the campus
view. Each building folder holds only what the viewer loads. The tools that
generate these files and the source plans stay in the private working folder
and are not published.

This folder is separate from `buildings/` (Grimes twin package) and does not
change any Grimes page or data.
