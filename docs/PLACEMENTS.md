# Placements: one definition

`buildings/grimes/placements.json` says where each capture sits on the BIM, how sure that is, and where the number came from.
Read by `twin/placements.js` (scan-compare, scan-xr, scan-bim, registration workbench) and `scripts/placements.py`.

| Part | What it holds |
| --- | --- |
| `captures` | One entry per capture: status, source, yaw + translation, and the registration files that repeat it. `sameAs` = borrowed from another entry (Sep 17 and Oct 18 borrow May 6). |
| `knownOffsets` | Differences we know of and do **not** correct: Nov 29 photos against the Gaussian (16–17 cm on Levels 2 and 3, 21 cm in the basement, 0.7° lean). |
| `displayOffsets` | Starting positions on the screen that are no registration (`scan-bim.html` on its own). |
| `modelFrame` | GLB layers to the BIM viewer frame. `scan-bim.html` and `scan-xr.html` read it (`Placements.modelFrame`, applied by `twin/bim-model.js`). The other viewers and scripts, named in `copies`, still carry the numbers; a test compares them. |
| `campus` | Points at `plan-models/grimes/context.json`, the surveyed link between the BIM and the campus map (RTK, 4 Dec 2026), and names two map pins that are not placements. |

## Rules

- A viewer keeps naming a capture's registration file, because drafts and evidence record that name. The numbers come from the definition.
- The published `registration.json` files are never rewritten to match. `python scripts/placements.py --fetch` compares them (numbers, status, SHA-256) and measures the known offsets again.
- If the definition cannot be read, the page says "Registration unavailable", and scan-bim / scan-xr do not load element layers. It does not use a published copy, which can be older.
- Files the definition does not list (local captures, workbench candidates) are read as before.

## After a survey

1. Fit the surveyed points (workbench or `scripts/registration_fit.py`) and keep the result as dated evidence.
2. Change the entry: numbers, `status`, `source`. Entries that borrow from it move with it; give a capture its own numbers instead of `sameAs` if it was fitted separately.
3. `tests/placements.test.cjs` and `scripts/placements.py` then report every older copy that differs, and each capture table whose "provisional" label is out of date.
   Decide per copy whether it is published again or dropped from `files`. A page finds a placement by the file it names, so change that name and `files` together.

One entry places the photos and the Gaussian of a capture together. Placing them separately needs a change in the viewers first, because the headset page switches between them under one BIM group.
