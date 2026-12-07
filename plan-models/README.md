# Plan-derived building models (Davis Hall, McLaughlin Hall)

Published 7 Dec 2026 by the owner's decision. Opened from the campus map
(`grimes-campus-map-arcgis.html`, "Open 3D plan model") or directly:
`plan-models/index.html?b=davis|mclaughlin`.

- **Source:** UC Berkeley space-management floor plans (DWG), converted to a
  3D model. Not a BIM export, not surveyed, no MEP, no ceilings.
- **Heights:** McLaughlin storey elevations from the 1930 section drawing;
  Davis floor-to-floor is an estimate. Wall, door and glazing heights assumed.
- **Exterior:** approximated from public photos; inferred parts are labelled.
- **Routes:** rule-based capture-route drafts, not checked on site.

`buildings.json` is the registry: one entry per building, paths relative to
this folder. Each building folder holds only what the viewer loads (GLB,
elements sidecar, model config, route). The tools that generate these files
and the source plans stay in the private working folder and are not published.

This folder is separate from `buildings/` (Grimes twin package) and does not
change any Grimes page or data.
