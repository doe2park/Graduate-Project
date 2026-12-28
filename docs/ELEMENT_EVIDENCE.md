# How do we know this? Evidence per BIM element

The element panel in the BIM view shows one line per aspect with its basis. `twin/element-evidence.mjs` builds the lines from files that already exist:

| Aspect | Read from | Possible basis |
|---|---|---|
| exists | `element-observations.json` | design model (nobody checked), photo, site, document |
| shape | sidecar, `element-quality.json` | design model, or no geometry |
| position | `as-built-adjustments.json` | design model, or manual (not surveyed) |
| level | sidecar `levelSource`, `element-quality.json` | design model, or computed |
| operation | `element-feeds.json` | sensor link recorded, or none |

A claim is never raised by itself. Being near a photo station, or having a neighbour that was checked, changes nothing. A photo shows that something is there, not that its position is right.

## Recording a check

Add an entry to `observations` in `buildings/grimes/element-observations.json`:

```json
{
  "element": {"id": "388369", "layer": "duct"},
  "date": "2027-01-15",
  "method": "photo",
  "finding": "present",
  "photo": {"captureDate": "2026-11-29", "stationIndex": 56}
}
```

- `id` and `layer`: shown in the panel ("dbId").
- `date`: the day of the check, not of the photo.
- `method`: `photo` (needs `photo`), `site`, or `document` (needs `document`, a title or number).
- `finding`: `present`, `absent`, `different`, `moved`.
- `stationIndex` counts from 0, as in `as-built-adjustments.json`; the panel shows station 57 for 56.
- No names of people: the repository is public.

The newest check is shown; older ones are counted. Of two checks on the same day the one further down the file wins, so append corrections at the end. An incomplete entry is ignored by the page and fails `tests/element-evidence.test.mjs`.
The example above is not a real check.

Not covered yet: the headset page, the BIM Explorer and Ask the Twin do not show these lines.
