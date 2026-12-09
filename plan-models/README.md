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
  placed by a fit to the OpenStreetMap outline. The placement is approximate.

## Surroundings

- **Terrain:** USGS 3DEP 1 m bare-earth lidar (`terrain.json`, `terrain.bin`).
  The height of each model on the terrain is an estimate.
- **Ground, Map style (default):** drawn in the page from OpenStreetMap data
  (`ground.json`, `context.json`; © OpenStreetMap contributors).
- **Ground, Photo style:** Esri World Imagery tiles, loaded from Esri.
- **Neighbours:** other buildings in this folder are drawn as their exterior
  shell (`<id>-shell.glb`); everything else is a grey mass from OpenStreetMap.

## Files

`buildings.json` is the registry: one entry per building, paths relative to
this folder. `campus.json` holds the per-building summary shown in the campus
view. Each building folder holds only what the viewer loads. The tools that
generate these files and the source plans stay in the private working folder
and are not published.

This folder is separate from `buildings/` (Grimes twin package) and does not
change any Grimes page or data.
