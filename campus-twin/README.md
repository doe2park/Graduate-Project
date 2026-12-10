# Campus model (public address)

`https://doe2park.github.io/Graduate-Project/campus-twin/` opens the 3D campus view.
`?b=davis`, `?b=mclaughlin`, `?b=soda`, `?b=hesse` or `?b=obrien` opens one building;
`&browse=1` opens it as a stack of storeys.
`?layer=energy` turns on the energy layer (latest electricity demand per metered building);
`?layer=energy&bldg=<id>` also opens that building's energy card (ids as in
[`../plan-models/campus-energy-buildings.json`](../plan-models/campus-energy-buildings.json)).
The old ArcGIS campus map address forwards here with `?layer=energy`; the old map itself is kept at
[`../legacy/grimes-campus-map-arcgis.html`](../legacy/grimes-campus-map-arcgis.html).

This folder only forwards to the viewer in [`../plan-models/`](../plan-models/), which holds
the viewer, the building models and the campus data. See that folder's README for sources
and for what is measured, drawn from plans, or estimated.
