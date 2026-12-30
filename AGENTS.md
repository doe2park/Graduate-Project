# AGENTS.md — orientation for AI agents working on this repo

> Written 2026-09-07 as a full handoff so any coding agent (Codex, Claude, etc.)
> can work here without prior conversation history. Deeper docs:
> `PROJECT_CONTEXT.md` (history), `TWIN_GENERALIZATION_DESIGN.md` (architecture
> rationale), `README.md` (public overview). The owner's research notes live in
> an Obsidian vault outside this repo.

## How to take on work here (2026-12-26)

Owner request: apply the working habits Boris Cherny (Claude Code's creator)
posted on 2026-12-23 to every session on this repo, cloud sessions included.
Cloud sessions do not read the owner's personal rule files, so the rules are
repeated here. The owner's direct instructions and the rest of this file win
over this section.

- **Goal in, steps yours.** Given a goal and a done condition, choose the steps
  yourself. Come back to the owner only when really blocked or when a decision
  is the owner's (see "Owner preferences" and the open decisions in
  `PROJECT_STATUS.md`).
- **Decide how you will check before you start.** The checks are in
  `AGENT_HANDOFF.md` ("검증") and in the `verify` skill
  (`.claude/skills/verify/SKILL.md`). A passing test run is not the same as a
  working page: open the page for anything visible.
- **Look for the same fault elsewhere.** Asked to fix one case, search for the
  others and fix or report them.
- **Split big work.** Hand independent parts to sub-agents in parallel, check
  what they return yourself, and keep one writer per checkout.
- **Missing context comes from the repo first.** The principles of this project
  are already written down: "Hard-won invariants" below (what must not break),
  `TWIN_GENERALIZATION_DESIGN.md` (design), `PROJECT_CONTEXT.md` (history),
  "Secrets" below and `docs/DATA_SHARING.md` (what may be published). Read the
  one that applies before guessing.
- **Speed and size.** When page load, frame time, download size or CI time can
  be improved, say so with a measurement. If asked to improve it: measure,
  change, measure again on the same machine.
- **Explain what you built.** After a complex change, consider whether a
  diagram or a short page would help the owner follow it, and offer it.
- **Do not shrink the task because it looks hard.** Try the whole thing; write
  down exactly what stopped you for the part you could not do.
- **Repeating chores** (flaky tests, stale documents, dead code): propose a
  scheduled cloud task. Register one only after the owner agrees.
- **Review before handing over.** Read your own diff once as a reviewer (in
  Claude Code: `/code-review low`; `node v2.mjs review staged` where that
  runner exists).
- **Leave the work where the next device can pick it up.** The owner also gives
  instructions from a phone (Claude Duet, cloud sessions). Before ending a
  task, push verified work to `codex/campus-twin-v2` and write in
  `PROJECT_STATUS.md` what is done, what is still running and where its result
  will appear (owner request, 2026-12-28).
- **Same state on every device, in every turn** (owner request, 2026-12-31).
  Start by fetching `codex/campus-twin-v2` and working from its newest commit; a
  cloud session's own `claude/...` branch does not reach the other devices.
  After a turn that changed files, once the change is verified: commit, fetch,
  merge if the branch moved, `git push origin HEAD:codex/campus-twin-v2`, and
  confirm that GitHub shows your commit. End the reply with one Korean line:
  saved with the short commit id, or not saved and why. Never force push. If the
  same lines conflict and the right version is unclear, or the push is refused,
  stop and say so. Main, the public site and `data` still need the owner's word.
- **What a cloud session cannot see.** Only pushed commits. Not the uncommitted
  files on the owner's PC or Mac, `capture-local/`, `scan-assets/`,
  `work/`, or anything that needs a GPU, a headset or a signed-in browser.
  Say so instead of judging those parts.

## What this project is

M.S. thesis project (Yoonsung Chung, UC Berkeley CEE, advisor Prof. Kenichi
Soga): a **campus-scale operational digital twin** at zero hosting cost.
Grimes (Bechtel) Engineering Center is the deep pilot — LEED v4 BD+C:NC
**Platinum, awarded 2026-07-23, 82/110** (see `data/leed_scorecard.json`).
End goal: every building element carries its own live information, eventually
viewed on-site through AR glasses.

**Stack:** UC Berkeley BMO utility meters → GitHub Actions (cron `*/15`, but GitHub fires it only every ~4-5 h; see below,
`.github/workflows/`) → JSON on the orphan **`data` branch** → GitHub Pages
(this repo, `main`) → static HTML interfaces. No servers, no build step —
every page is a self-contained HTML file.

## The four live interfaces (everything else redirects to them)

| Page | Role |
|---|---|
| `campus-twin/` → `plan-models/index.html?view=campus` | Hub (since 2026-12-10). 3D campus model; energy layer (`?layer=energy`, `?bldg=<id>`) reads the same data-branch files as the old map, buildings from `plan-models/campus-energy-buildings.json`. On V2 `plan-models/` itself is the source of the viewer (`viewer.js`, `index.html` and the modules beside them) and is edited directly. It began as a copy of a private kit (`work/new-building-kit/viewer/`); **never copy the kit over it**, that would undo the V2 changes. Port single changes by hand if the kit has something new |
| `legacy/grimes-campus-map-arcgis.html` | Retired ArcGIS map (Engineer panels, water/steam, LCA, chatbot), kept working; `grimes-campus-map-arcgis.html` is now a redirect to `campus-twin/?layer=energy` |
| `grimes-bim-viewer.html` | Grimes element-tier BIM viewer (Three.js + draco GLB, no external BIM service) |
| `campus-energy-dashboard.html` | Campus charts (Chart.js) |
| `grimes-performance.html` | LEED design-vs-actual M&V, live; Platinum scorecard section |

`campus-3d`, `grimes-xr`, `comfort-dashboard`, `vote`,
`leed-lca-preview`, `twin-viewer`, `grimes-bim-iot/protoys` are redirect
stubs (2026-09 consolidation) — do not resurrect them; old code is in git
history. A separate Cloudflare Worker chatbot lives in `worker/`.

## The viewer's data model (the heart of the project)

`grimes-bim-viewer.html` renders **ten element layers**, each a draco GLB +
identity sidecar under `buildings/grimes/`:

- Six **Revit-category layers** (equipment 1,143 · receptacles 4,927 ·
  lighting 1,735 · life safety 553 · structure 2,420 · conduit 11,063), cut by
  `scripts/extract_layer.py` from a targeted no-dedup APS SVF re-export —
  100% element identity. GLB **node name = Revit element dbId**; the sidecar
  (`*.elements.json`) maps dbId → name/category/level/type/design params.
- Four **MEP fabrication layers** (ductwork 16,704 · mech piping 11,102 ·
  plumbing 6,035 · fire piping 10,938), cut by `scripts/extract_mep_layer.py`
  from the original APS SVF with no-dedup recovery (2026-09-07). These are CAD entities (per-floor DWG models,
  no Revit category); identity = depth-3 entity node in the Navisworks tree
  (file → CAD layer → entity → geometry). All eligible entities now have geometry. Sidecar `survival` separates total,
  eligible, intentionally excluded and with_geometry counts; never count excluded
  clearance volumes as missing geometry. See `docs/MEP_RECOVERY.md`.

Viewer behaviour: the architectural Building Shell feature was removed at the owner's request on 2026-09-09, including its controls, loaders and Walk auto-load path. The lightweight MEP overview is initially visible on all devices. Ten element layers and their structural geometry remain available. Walk uses explicitly stepped heights without shell slab-following. The layer list has per-layer type-filter chips; clicking an element opens its dashboard. Rendering uses runtime-only bounded merges by level/material/type, keeping
strongly repeated geometry instanced. Triangle/line ranges resolve picks.
GLTFLoader uniquifies node names: `bindElementSourceIds` reads the exact original
`userData.name` before merging; parser associations alone are unsafe for clones.
Source parser caches are released after batching; scene rendering pauses while
a layer loads, to avoid rendering millions of triangles at every batching yield.

**Data honesty ladder (a thesis principle — preserve it):**
measured (3 building meters only) → **modelled** (meter 77 apportioned over
loads by Revit design VA; meter 3 over supply diffusers by design CFM;
meter 76 deliberately NOT split) → inferred (level via kNN). Every number in
the UI is labelled with its tier (LIVE / MODELLED / NO FEED). Never present
an apportionment as a measurement. The electrical model is **not circuited**
(no panel→circuit tree — verified against the full property dump); the
panel-schedule PDFs + BACnet read access are still needed. The owner confirmed
on 2026-09-07 that the email to the professor has not yet been sent; do not
claim that these materials/access have already been requested or received.
Current feeder associations are provisional: voltage/floor/system rules do not
prove circuit membership, and design VA/CFM allocations are uncalibrated scenarios.
A meter total shown in an element card is building/feeder context, not an
element measurement. No documentary feedEvidence is currently attached.

## Hard-won invariants — do not violate

1. **Never re-encode draco geometry** when subsetting GLBs. gltf-transform
   prune/optimize silently changes triangle counts. Copy bufferViews
   byte-verbatim (see `read_glb`/`subset_from_source` in
   `scripts/extract_layer.py`) and verify with md5/bounds checks.
2. **GLB node names are element identity.** The viewer resolves picks by node
   name → sidecar. Renaming nodes or flattening the node list breaks the twin.
3. **The `data` branch is machine-written** by Actions — never commit to it
   by hand; pages fetch it via `raw.githubusercontent.com/.../data/data/*.json`.
4. Keep pages self-contained single HTML files; CDN deps pinned
   (three@0.169.0, ArcGIS 4.29, Chart.js 4.4). Exceptions are small same-origin
   files for logic that several pages must share and tests can run: `twin/*.js`
   (for example `twin/element-cards.js`, `twin/meter-series.js` for summing
   meters by quarter-hour, `twin/context-loss.js` for a lost WebGL context) and
   the modules beside `plan-models/viewer.js` (`feed-refresh.js`, `viewer-ui.js`).
5. Labels stay honest (survival counts, MODELLED badges, caveats like
   "Apr–Aug only, heating source unverified").

## Secrets

**No credentials in this repo — it is public.** The GitHub PAT is embedded in
the local clone's remote URL (`~/Graduate-Project`); APS client id/secret and
the model URN live in the owner's Obsidian vault (`meta/secrets.md`). Never
paste them into committed files, and never commit `claude-inbox-*.patch` /
`*.lock` leftovers.

## Toolchain & workflows

- **Re-export pipeline (owner's Mac):** `node scripts/nwd_extract_subset.js
  <URN> <outdir> <wanted_dbids.json>` (per-fragment no-dedup subset from APS
  SVF); `python3 convert_nwd_to_glb.py x --skip-upload --skip-translate
  --props-only --urn <URN> --output out.glb` (full Revit property dump via
  Model Derivative); pack with `npx @gltf-transform/cli optimize in.gltf
  out.glb --compress draco --instance false --simplify false --palette false
  --join false --flatten false` (safe standard invocation for fresh raw exports; fire requires sequential
  Draco on byte-deduplicated raw glTF to retain degenerate faces, documented in
  `docs/MEP_RECOVERY.md`; never recompress an existing Draco GLB).
- **Enrichment:** `scripts/classify_elements.py` (type taxonomy, feed tiers,
  kNN level inference, meter apportionment pools).
- **Testing:** headless Playwright against `python3 -m http.server`; drive the
  viewer via `page.evaluate("toggleLayer('x')")` (clicks stall under software
  GL); serve `data/building_data.json` via route-fulfill.
- For Campus Digital Twin V2, use only `codex/campus-twin-v2`. Before each task,
  fetch the latest branch, inspect recent commits and read the remote
  [PROJECT_STATUS.md](PROJECT_STATUS.md) and [AGENT_HANDOFF.md](AGENT_HANDOFF.md).
  Preserve other agents' local changes in their own checkouts. Follow the
  handoff procedure to verify, record changes and next steps in both documents,
  push only to V2 and confirm the remote commit. Leave main, data and Pages alone.

## Current roadmap (agreed with the owner)

1. **Draw-call merge tier (implemented 2026-09-07; continue profiling)**: merge geometry per (level, material) with a
   triangle-range → element map so all ten layers render together without lag
   (historical ~100k draw calls; old fire-only geometry now 63 batches vs 49,104).
   Per-element picking, floor/type filters, material and primitive counts remain intact.
2. Targeted no-dedup recovery completed for all four MEP fabrication layers:
   44,779 eligible entities (19,513 recovered). Use `scripts/plan_mep_recovery.py`
   and `scripts/verify_mep_recovery.py` for future recovery.
3. Embodied-carbon scenario card implemented for structural volume × material.
   A material-matched EPD factor/source/lifecycle scope is still required; no
   project factor or avoided-carbon claim is fabricated. LEED MR 5/5 is context,
   not a substitute for an element EPD.
4. WebXR AR MVP (Quest 3) on the same GLB+JSON chain; QR-code anchors.
5. Campus M&V scale-out once more buildings' EAp2 submittals arrive.

## Owner preferences

English in code/docs, Korean in chat. Dense, terse, honest labelling;
programmatic over manual calibration; diagnose-then-fix with evidence; verify
against the live site before claiming something is deployed.

## Validation and provenance additions (2026-09-07)

- `node --test tests/viewer.test.cjs`; `node --test tests/render-tier.test.mjs`
  (three@0.169.0 installed, or THREE_MODULE points to its build/three.module.js).
- `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests`; recovery
  tests: `python3 -m unittest discover -s scripts -p test_mep_recovery.py`.
- `scripts/enrich_element_provenance.py buildings/grimes --properties <full-properties>`
  binds GUIDs, element tags, CAD handles and explicit fabrication Attributes.
  CAD floors derive from filenames. Legacy panel associations without attached
  `feedEvidence` are `legacy-unverified`, not panel-schedule evidence.
- BMO naive timestamps are America/Los_Angeles wall time; ambiguous DST readings
  show TIME UNKNOWN. Missing/partial/stale values never become LIVE zero.
- Selection epochs cover element, system and building async UI writes.

Fire streaming uses `grimes-fire.chunks.json` (five parts) to cap transient parser memory. The canonical `grimes-fire.glb` is preserved. Rebuild chunks with `scripts/split_element_glb.py`; never recompress the canonical geometry. Final validated runtime across all ten layers: 6,789 element batches, 66,620 identities.

## Public registered comparison (2026-09-10)

`scan-compare.html` is the registered 3D scan/BIM companion to the main viewer; `scan-bim.html` supplies the two panes. Both panes drive the same accepted rigid registration. Runtime scan and interior GLBs are copied byte-for-byte, with hashes in `scan-assets/provenance.json`; raw capture/account inventory is not published. The main viewer now links to this comparison instead of opening the legacy Cupix split. `Show all elements` / `Hide all elements` controls all ten layers independently of floor selection and loads missing layers sequentially; hiding during a load cancels the queue and keeps its late result hidden. The comparison also toggles its interior groups. See `docs/PUBLIC_SCAN_COMPARISON.md`.

Registration methodology and archived computation: `docs/SCAN_BIM_REGISTRATION.md`. The old Cupix -135-degree calibration is not the exported scan GLB registration. Internal nearest-point residuals (median ~0.13 m) are not surveyed accuracy.

## Captured panorama comparison (2026-09-11)

The scan comparison now defaults to `scan-photo.html`: 100 actual 4096×2048 E57 panoramas, with original image poses and 2K mobile derivatives under `scan-assets/panoramas`. Source inventory has 217 positions; do not claim all 217 images were recovered. The E57 includes Level 1 elevation, so do not add 4.572 twice. Photo mode walks between recorded stations over an inferred capture-adjacency graph, crossfading photos and synchronizing BIM; endpoints retain recorded positions and intermediate blends are not measured parallax; select 3D mesh for free translation. The accepted GLB-to-BIM registration is unchanged. Details and tests: `docs/CAPTURED_PANORAMA_VIEWER.md`. `Show electrical` reveals conduit, receptacles, lighting and equipment without interior occlusion, retaining the floor. Device policy uses the top-level window, not an iframe width.

## New capture intake (2026-09-12)

Use `scripts/capture_import.py prepare` for a new building/floor/capture; `capture-review.html?project=...` reviews its isolated package. `capture-local/` is ignored. Original E57 poses are converted once without a Grimes elevation offset; no registration or sensor feeds are inherited. The optional landmark fit remains provisional with independent checks. INSV requires reconstruction and NWD/IFC requires conversion before intake; do not claim direct upload-to-twin support. See `docs/CAPTURE_ONBOARDING.md`.

## Local Gaussian reconstruction (2026-09-13)

`scan-splat.html` renders actual optimized 3D Gaussians with pinned GaussianSplats3D 0.4.7 / three 0.169.0, continuous camera movement and the existing bidirectional scan/BIM transform. `scan-compare.html?mode=splat` selects the locally available experimental manifest under ignored `capture-local/gaussian/pilot/`; the ordinary entry keeps photo mode. A 1M-splat Brush 0.3.0 result is the local default after a 2M capacity experiment showed little final quality improvement. Desktop KSplat is 48.1 MB; mobile uses a reduced 350k SH0 model. Substantial blur remains; do not claim photograph-quality or surveyed geometry. No source GLB or data-branch changes, and no public Gaussian asset deployment.

**Update 2026-12-28:** with a cell index, desktops draw the cells near to far through `twin/front-composer.mjs`, smaller while moving, full size at rest; BIM layers are unpacked a few ms per frame in the Overlay (`twin/frame-queue.mjs`); at rest near the walked path two photos lend their detail (`twin/photo-detail.mjs`, needs `twin/photo-stations-<date>.json`). Switches, numbers and the photo/model placement difference: `docs/SCAN_WALK_AND_PHOTO_DETAIL.md`.

Reusable scripts: `prepare_gaussian_dataset.py`, `train_gaussian.py`, `encode_gaussian.mjs`, `package_gaussian.py`. Preserve original posed image/scan coordinates; never apply Grimes registration to another building by changing the manifest path. Raw INSV still needs pose/scale reconstruction. Actual methods, references, metrics and evidence: `docs/GAUSSIAN_RECONSTRUCTION_METHODS.md`. Future PPT additions are recorded in the owner's local `Grimes_360_Pilot/Presentation_Update_Backlog.md`; no PPT or deleted presenter notes were changed. Browser tests: `tests/splat-viewer.cjs`, `tests/splat-integration.cjs` (local optimized asset required), `tests/gaussian-codec.cjs`; Python camera/package tests use the isolated NumPy/SciPy/Pillow environment.

## Weekly history restored (2026-09-17)
At the owner’s explicit request, weekly-report.html is again maintained as a companion to Campus Energy Dashboard. It reads the automated data branch daily/index.json and up to seven daily snapshots per window, with cached back/forward navigation, zero-preserving sample statistics, missing-day gaps and CSV export. These are collector observations, not verified continuous meter histories. Archive date labels are UTC collector dates; extrapolated energy is sum(daily sample mean × 24 hours), not measured counter deltas. No manually written data branch reports.

UI updates must include mobile-width overflow, touch interaction and chart/legend checks, per owner request (2026-09-17). Dashboard building charts share category colors. Demand per floor is a rough comparison, not an energy-efficiency rating.

Walk loading exception (2026-09-17): while a layer loads, active Walk may render bounded preview frames (250 ms desktop / 400 ms narrow or touch) so camera motion remains visible. Ordinary orbit loading still pauses renders. This avoids the previous total visual freeze; large synchronous geometry work can still cause stalls.

## September capture update (2026-09-21)
The comparison now defaults to the September 17 Level 1 capture; a date picker preserves the May 6 baseline. `scan-assets/captures/2026-09-17/` contains 100 E57 posed photos, a byte-identical exported mesh and mobile derivatives. September uses a separately labeled **provisional project-frame alignment**, not the verified status of the May registration. Its 95 temporal route edges leave four sparse gaps. Gaussian remains the May-only local experiment. See `docs/CAPTURE_UPDATE_20260917.md` for provenance, coordinate checks and limits.

## Data cadence, honesty states and Walk info cards (2026-10-14)
GitHub's `schedule` trigger fires these workflows only every ~4-5 h (verified via the Actions API). `worker/dispatch-cron/` is a separate Cloudflare Worker that dispatches both workflows every 15 min once the owner sets its `GITHUB_TOKEN` secret and deploys it (see its README). Independently, `bmo_fetch_campus.py` backfills every BMO interval row since the last stored timestamp, so history no longer depends on run cadence. A BMO outage or zero online buildings aborts the run without overwriting published files. The hour-of-week baseline cache was rebuilt (version 2) because sparkline ingestion had phase-shifted it; TOWT fits resume after ~14 days of 15-min history.

Pacific-date history (2026-10-16): `bmo_fetch_campus.py` also merges every retained observation of configured buildings into `data/history/<Pacific date>.json` (`[[ts, kW], …]` per building, naive America/Los_Angeles wall time; `history/index.json` lists dates). `campus_energy_history.json` stays 24 h because the campus map loads it. The dashboard's 7/30/90-day periods start at Pacific midnight (24 h stays rolling), read these files, and say where 15-minute history begins; UTC-named `daily/` and `archive/` files are unchanged and labelled as UTC collector dates. Tests: `tests/test_pipeline_campus.py` (PacificDayFileTests), `tests/energy-dashboard.test.cjs`.

Placement (2026-12-28): `buildings/grimes/placements.json` is the one definition of where each capture sits on the BIM, with status and source per entry; it also records the known photo/Gaussian offsets, the GLB export offset and where the surveyed campus link is kept. Viewers read it through `twin/placements.js`, scripts through `scripts/placements.py`. Never type a capture transform into a page or script, never rewrite a published `registration.json` to match, and never remove a known offset without a survey. Rules and the steps after a survey: `docs/PLACEMENTS.md`. Check: `tests/placements.test.cjs`, `python scripts/placements.py --fetch`.
Element evidence (2026-12-28): `buildings/grimes/element-observations.json` is the one place for checks of single elements (photo, site, document); it is empty until someone has really checked, and no names of people go in. `twin/element-evidence.mjs` joins it with the quality, adjustment and feed files and never raises a claim by itself. Rules: `docs/ELEMENT_EVIDENCE.md`.

Energy scope and identity (2026-12-28; on main since that day): `data/meter_registry.json` (built by `scripts/build_meter_registry.py`) holds each building's logger and meters with validity dates; most loggers changed on 2026-10-23/24 and older rows must not be mixed in. A sum that lacks an expected meter is never stored or summed as the building: day files keep it under `partial`, the feed says `scope_complete: false`. Day files are one complete row per 15-minute slot from `index.json` `complete_rows_from` on; earlier files need `scripts/repair_history.py` (writes a copy, never in place). Rules shared by the Python scripts: `scripts/energy_rules.py`; by the pages: `twin/element-cards.js`. Baselines are recomputed from the day files on every run and judged on held-out days (`validation`), not in sample. `scripts/check_energy_health.py` / `bmo-health.yml` turn red on stale data, a lost meter, a flat line or a scope change; accepted problems go into `data/energy_known_issues.json` with a review date.

Shared UI vocabulary: LIVE only for finite readings ≤45 min old; older readings show a grey LATEST badge with "Last reading HH:MM · Nh ago" (Pacific); missing values show "—", never 0. Building meter totals are labelled as context, never as an element's or system's own sensor.

Walk mode has AR-style info cards (`I` toggles): dwell 400 ms on an element shows its tier — explicit element feed (`buildings/grimes/element-feeds.json`, ships empty) → MODELLED share → building-meter CONTEXT → NO FEED. See `docs/ELEMENT_FEEDS.md`. `?capture=1` exposes `window.walkCapture` for deterministic presentation recording only.

## Scan↔BIM overlay and public Gaussian layer (2026-10-14)
`scan-compare.html` has Compare / Overlay / Scan / BIM views (`?view=overlay&opacity=30`). Overlay stacks the synced BIM pane over the scan pane at the same rect, renders only service layers (equipment, lighting, conduit, duct, hydronic, plumbing, life safety, fire; fire skipped on phones) on a transparent background at 30% default opacity, and labels alignment honestly (Sep 17 provisional; May registered, internal residual ≈0.13 m, not surveyed). At the owner's request the May 6 Gaussian scene is now public in `scan-assets/gaussian/2026-05-06/` (`trained.ksplat` 48.1 MB desktop, `mobile.ply` 19.6 MB SH0 350k; SHA-256 match the manifest provenance; the mobile file was regenerated byte-identically from `export_50000.ply` with `scripts/package_gaussian.py` logic). It remains May-only, experimental appearance, not surveyed geometry.

**Overlay styles (`?view=overlay&style=lens|plain`, default lens).** Based on AR X-ray-vision work: LENS = cut-away / virtual excavation (Schall et al. 2009, handheld AR for underground utilities) with focus+context (Kalkofen et al. 2007): a soft circular hole, radius 22% of the shorter side, services ~85% inside and ~8% outside (CSS `mask-image` radial gradient on the BIM layer) with a thin ring; the lens follows the mouse via `grimes-pointer` postMessages from the photo/mesh/splat panes; on touch it starts centred in the usable band and is draggable by a ⠿ handle on the ring (pointer capture on the handle only, so photo rotation elsewhere is unaffected; centre clamped by `lensDragCenter`, 2026-10-18) (no easing under `prefers-reduced-motion`). The Ghost style (edge-based ghosting) was removed on 2026-10-19; old `?style=ghost` links load Plain. PLAIN = uniform opacity slider. Ordinal depth cues (real room in front, services behind) are preferred over absolute depth (Zollmann et al. 2014). All styles apply a screen-space outline pass (`saturate(.72)` plus dark `drop-shadow`) to the BIM layer; MEP-only. Alignment labels are unchanged. Logic and tests: `tests/scan-overlay.test.cjs`. Limitations: Ghost not implemented for mesh/Gaussian.

## Registration workbench and overlay diagnosis (2026-10-14)
Overlay misalignment was diagnosed before changing anything (`docs/REGISTRATION_WORKBENCH.md`, evidence in the owner's `Graduate-Project-media/review/registration/`). Photo headings match the textured mesh within 0.4° (the 100 identical E57 quaternions are world-aligned panoramas, not missing headings). Overlay projection is exact. May's accepted ICP is ~6 cm at walls and ~0 at floors. September's provisional (borrowed May) transform is off by ~0.7° yaw (median wall offset 0.28 m). A dated Sep ICP candidate `scan-assets/captures/2026-09-17/registration-candidates/2026-10-14-icp-arch.json` (0.13 m) is preview-only via `scan-compare.html?registration=<path>`. `registration-workbench.html` + `registration-core.js` (landmark pairs, RANSAC, leave-one-out, independent checks, per-photo heading) export new dated candidates. `scripts/registration_fit.py` reproduces fits and runs the archive ICP. Never write `accepted-registration.json` or a capture `registration.json` from these tools. Promotion is a separate reviewed commit. Residuals are not surveyed accuracy unless every check is surveyed. Overlay **Align…** (`scan-compare.html`) is a temporary whole-BIM nudge / element-pair match on an in-memory copy of the registration, labelled "Manual alignment preview · not saved · not surveyed"; it exports a dated `manual-nudge-unsurveyed` candidate only (`docs/REGISTRATION_WORKBENCH.md` §7). Tests: `tests/registration-core.test.cjs`, `tests/registration-preview.test.cjs`, `tests/align-nudge.test.cjs`, `tests/test_registration_fit.py`.

## Gaussian training zones (2026-10-14)
Large captures can be trained in zones so teammates each take an area: `scripts/gaussian_zones.json` (per capture date: building, floor L1/L2/L3/B1, zones with `stations`, `core`, `overlapMetres`, `owner`, `status`), proposed by `scripts/plan_gaussian_zones.py` (graph-connected, similar station counts, overlap ring; never overwrites owner/status). `run_gaussian_pipeline.py --list-zones | --zone <id> | --all-zones`; `prepare_gaussian_dataset.py --stations`. Published zones live under `scan-assets/gaussian/<capture>/zones/<zone>/` with `zones/index.json`; `scan-splat.html` swaps zones by camera position. Zone names are inferred from thumbnails and marked "(likely)". Workflow: `docs/GAUSSIAN_TRAINING_GUIDE.md` ("Splitting work by zone"). Tests: `tests/test_gaussian_zones.py`, `tests/splat-zones.test.cjs`.

## Gaussian floater clean-up (2026-10-28)
`scripts/clean_gaussian.py` (and `run_gaussian_pipeline.py --clean light|medium|strong`, default off so existing runs still resume) writes a separate cleaned PLY: whole Gaussians dropped by camera-aware rules (opacity, isolation, needle shape, oversize, outside the camera path), kept rows byte-identical, `clean-report.json` / `provenance.cleaning` with hashes and per-rule counts. Opt-in `--mesh` / `--clean-mesh` adds an off-surface rule against the run's seed scan mesh; mesh holes make it remove real content too, so it is off by default. It reduces streaks, but most remaining blur lies on the mesh (under-observed surfaces), so cleaning does not fix it; never describe it as an accuracy or geometry improvement. Details and measurements: `docs/GAUSSIAN_TRAINING_GUIDE.md` (Removing floaters). Tests: `tests/test_clean_gaussian.py` (SciPy; run with `.venv-gaussian`).

## Overlay Lens info cards and as-built adjustments (2026-10-14)
Shared pure helpers now live in `twin/element-cards.js`: reading freshness, feed tier, gaze dwell, card HTML and the lens pick message contract. **Exception to the single-file rule:** `grimes-bim-viewer.html`, `scan-bim.html` and `scan-compare.html` load this one same-origin classic script (like `twin/twin-resolver.js`) instead of keeping copies. The viewer binds the helpers with `var {…} = globalThis.ElementCards` inside its ELEMENT DATA HELPERS block. The vm-sandbox tests evaluate the shared file first. The Overlay Lens shows the viewer's gaze card for the element under the lens: the BIM pane picks, and the compare page positions the card (`docs/ELEMENT_FEEDS.md`). `twin/as-built.js` + `buildings/grimes/as-built-adjustments.json` (ships empty) record per-element manual as-built offsets. They are applied at render time only: instanced → per-instance matrix, merged → the element's own vertex range, snapshotted and restored bit-exactly. GLBs, node names and range maps are never changed. Labels say "manual, not surveyed" and there is a Design (BIM) / As-built adjusted toggle. `scripts/check_as_built.py` validates the file and reports design-vs-installed statistics. Owner steps: `docs/AS_BUILT_ADJUSTMENTS.md`. Tests: `tests/element-cards.test.cjs`, `tests/as-built.test.cjs`, `tests/as-built-ui.test.cjs`, `tests/test_check_as_built.py`.

## Quest WebXR overlay (2026-10-18)
`scan-xr.html` is a headset version of the Overlay: one captured 360° photo around the viewer (scan-photo orientation, head on the station), BIM services from the same GLBs/sidecars/placement as `scan-bim.html` `OVERLAY_LAYER_KEYS` under one group carrying the inverse capture registration (May 6 accepted default; Sep 17 labelled PROVISIONAL everywhere), an X-ray flashlight cone on the controller ray (shader uniform; Lens / All + opacity), trigger → world-space `ElementCards` card (Design BIM position, honest tier), neighbour-station jumps with fade, snap turn, no smooth locomotion. Runtime-only spatial tier `twin/xr-spatial-tier.mjs` keeps Level 1 only, 6 m cells, 12 m station radius; pure maths in `twin/xr-core.js`. Private-LAN HTTPS: `python3 scripts/serve_quest_https.py` (cert in ignored `work/quest-https/`, read-only allowlist, no tunnel). Desktop-verified only; no Quest session, frame rate or comfort claim. Docs and measurements: `docs/QUEST_XR_OVERLAY.md`. **Oct 18 Gaussian in XR (2026-11-07):** `?capture=2026-10-18&scene=gaussian` uses the published zone index (A, C, D; same `PUBLISHED_GAUSSIANS` contract as scan-compare `CAPTURE_GAUSSIAN`, every host). One zone is resident at a time (old `DropInViewer` disposed before the next loads); `X.gaussianZoneFor` picks the zone whose training stations include the station nearest the eye (core distance + 1.5 m hysteresis); at stations only trained by unpublished zone B the splats are hidden (zone kept loaded) and that station's 360 photo is shown, labelled *Gaussian not published for this area · showing the 360 photo*; outside teleport landings use the nearest station's photo. XR loads `mobile.ply` (19.6 MB, 350k, SH0), desktop the 48 MB KSplat. Desktop-verified only. Tests: `tests/scan-xr-core.test.cjs`, `tests/xr-spatial-tier.test.mjs`, `tests/test_serve_quest_https.py`, `tests/scan-xr-smoke.cjs`.

## October 18 capture (prepared 2026-10-19, uncommitted until owner review)
`scan-assets/captures/2026-10-18/` adds a third Level 1 date to `scan-compare.html` (picker; default unchanged) and `scan-xr.html` (menu cycles May → Sep → Oct; default May). Photos are privacy-blurred (`raw360_pipeline.py privacy`) before packaging; no mesh. Registration is the May transform under `project-frame-provisional`, like Sep. Builder `scripts/build_capture_update.py`, tests `tests/test_capture_update.py`, details `docs/CAPTURE_UPDATE_20261018.md`.

## Capture-aware Gaussian on the desktop comparison (2026-10-19, local, uncommitted until owner review)
`scan-compare.html` no longer forces May when Gaussian is chosen (supersedes "May-only" above). `CAPTURE_GAUSSIAN` lists each capture's own scene: May 6 = `scan-assets/gaussian/2026-05-06/viewer.json`; Oct 18 = zone index `scan-assets/gaussian/2026-10-18/zones/index.json` (only `l1-a` trained, packaged with `run_gaussian_pipeline.publish`, which now adds top-level `status` / `alignment` / `scope` honesty labels to zone indexes); Sep 17 = none (option disabled, "no Gaussian for this capture"; `?mode=splat&capture=2026-09-17` shows photos with a note). `?mode=splat` without a capture still means May. Mode and date switches keep the other choice and the `?at=` viewpoint; a requested Gaussian loads only after its manifest/index validates. Overlay Lens / Plain / cards / Align move work on the Gaussian (BIM pane picks; same registration); (Ghost was removed 2026-10-19). The Oct 18 Gaussian is experimental appearance with provisional (borrowed May) alignment, trained from the local capture (nadir masked) — check it for people before any publish. Tests: `tests/capture-selection.test.cjs`, `tests/scan-overlay.test.cjs`, `tests/splat-zones.test.cjs`, `tests/test_gaussian_zones.py` (ZoneIndexLabelTests), headless matrix `tests/scan-compare-matrix-smoke.cjs` (screenshots in ignored `work/web-matrix/`).

## Oct 18 upper floors and multi-floor photo walk (2026-10-20, local, uncommitted)
The Cupix "Ground Level" export holds two videos: the Level 1 walk and a second video (Level 3 -> atrium stairs -> Level 2) that Cupix placed at Level 1 height north of the building; the old L3 package/zones mixed 33 Level 1 frames into "L3". `scripts/multifloor_link.py` (photo matching to Level 1) + `scripts/multifloor_review.py` (ICP check vs BIM, figures, packages) place the second video (candidate `capture-local/grimes-L3-2026-10-18/registration-candidate-upper-walk-2026-10-20.json`, provisional, not surveyed). `scan-compare.html?capture=2026-10-18&floors=all` (localhost only) walks Level 1 -> stairs -> Level 2 -> Level 3 (PgUp/PgDn on stairs; BIM element floor follows). Details: `docs/MULTIFLOOR_OCT18.md`. Tests: `tests/test_multifloor.py`, `tests/multifloor-viewer.test.cjs`, `tests/multifloor-walk-smoke.cjs`. Per-floor BIM interior (2026-10-27): `interior/*-l2.*` / `*-l3.*` from `scripts/prepare_interior_levels.py` (byte-verbatim Draco; Level 1 files and legacy manifest fields unchanged; per-floor data under `manifest.levels`); scan-bim loads one floor's interior and wall occluder following the element floor. Tests `tests/test_interior_levels.py`, `tests/interior-levels.test.cjs`.

## Overlay realistic visibility (2026-10-20)
Owner feedback: far services should not show while walking in Overlay. `twin/overlay-visibility.js` (pure helpers + GLSL, loaded by `scan-bim.html` and `scan-compare.html` like `element-cards.js`) adds, only while the Overlay is on: (1) a per-fragment **distance fade** (Range `?range=near|room|all`, default `room` = full to 8 m, gone by 14 m (6→11 m left the lobby/atrium and auditorium nearly empty in testing); `near` 3→6 m; `all` = the old whole-floor X-ray, no fade, no occlusion); (2) **wall occlusion** from a depth-only pre-pass of the Level 1 BIM **Walls** (`interior/enclosure-l1.glb`, Walls category; doors, mullions and ceilings excluded so plenum services stay visible), in the BIM pane's own frame, so it needs no per-capture registration. A service more than 0.35 m behind the facing wall is hidden; wall fragments within 0.6 m of the camera are ignored (stations the provisional alignment places inside a wall). Inside the Lens occluded services show at 45% (the Lens is the see-through window; the compare page posts `grimes-overlay-lens` in the shared rect). The opacity slider still multiplies on top. Lens picks/info cards skip faded or hidden elements (`OV.isPickable`, raycast against the same wall mesh). Upper floors (multi-floor preview) have no wall geometry: fade only. The scan mesh / Gaussian depth were not used (scan in a different iframe/frame, Oct 18 has no mesh, depends on registration). Desktop web only; `scan-xr.html` unchanged (can adopt `patchShader` later). Tests: `tests/overlay-visibility.test.cjs`; screenshots `tests/overlay-visibility-smoke.cjs` → ignored `work/web-matrix/visibility/`.

**Distance culling (2026-10-21).** Near/Room also cut rendering work: elements whose bounding sphere is wholly beyond `fadeEnd + 0.55 m` are not submitted (they were faded to 0 and discarded anyway). Per element: merged batches draw a compacted copy of the kept index slices (shared attributes, original order), instanced batches a compacted instance buffer; both are swapped in only around `renderer.render` and the lens raycast (hits mapped back), so highlights, as-built and normal picks see the original batch. A batch with nothing in reach leaves camera layer 0 (`Object3D.layers`, separate from the level/type/layer `.visible` flags; renderer and raycaster both skip it). Recomputed only when the camera moved > 0.5 m (`OV.CULL.moveM`, the cut-off is padded by it), the Range changed, or a batch's visibility/geometry version changed; All = no culling. `?cull=0` or `overlayCulling(false)` turns it off; `overlayCullInspection()` reports it. The wall pre-pass stays one mesh (8 m tiles measured: no gain). Same-session A/B on this Mac (headless, `tests/overlay-culling-bench.cjs AB=1`): Room median frame 10-33% faster, Near 44-65%, triangles −63-96%; BIM canvas pixel-identical except 2 px ≤ 8/255 (MSAA edge). Lobby looking empty at Room is real wall occlusion (one 3.8 m wall in front of the camera), not the margin or fade; not changed. Evidence: ignored `work/web-matrix/culling/metrics.md`. XR adoption: `scan-xr.html` would need the shader patch/uniforms first, then the same typed-array helpers (`cullSpheres`, `compactRanges`, `compactInstances`, `createCullTracker`) with its own Three.js swap code.

## Public deploy without unreviewed captures (2026-10-21)
**Update 2026-10-28 (upper floors):** Oct 18 Level 2 and Level 3 photos are published as `scan-assets/captures/2026-10-18/floors/{L2,L3}/` (54 + 54 stations; `scripts/publish_upper_floors.py`, `--check` re-verifies). Images are byte copies of the approved `capture-local/grimes-UPPER-2026-10-18-raw477-manual` set (strict automatic blur, person score 0.15 / crop 1536, + 1,280 manual blur boxes after manual review of every image, 39 of them added after publishing for small distant people; owner approval 2026-10-28; not a claim of full anonymisation) plus 2048x1024 mobile copies; per-file sha256 in each `provenance.json`. Station positions come from the local v2 packages, whose placement is raw-video SfM fitted to the Cupix-placed stations of the same video (`placementCupixFree: false`; do not label it Cupix-free). The v2 packages still show the older auto-blur output: never publish those. `scan-compare.html` `?capture=2026-10-18&floors=L2|L3` works on every host (`FLOOR_MANIFESTS` -> published packages, also on localhost); a Floor picker (`#floorPicker`, Level 1 / Level 2 · provisional / Level 3 · provisional) appears next to the Oct 18 date, and the BIM pane follows the photo floor. `floors=all`, the Oct 18 Gaussian, meshes and the raw477 Gaussian stay local. Tests: `tests/capture-selection.test.cjs`, `tests/multifloor-viewer.test.cjs`, `tests/test_capture_update.py` (`Oct18UpperFloors`), headless `tests/public-site-smoke.cjs` (5b) and `tests/multifloor-floor-shots.cjs`.
**Update 2026-12-11 (29 Nov 2026 capture, published):** the Insta360 X5 walk is a hosted capture: `twin/hosted-captures.js` (loaded by `scan-compare.html` and `scan-xr.html`; also the one reader of the ignored local list) lists it with photos per floor on the sibling Pages sites `/grimes-photos-1129-a|b|c/` (L1 | L2+B1 | L3+HALL; built by the owner's `work/public-photos/build_photo_sites.py`, 4096x2048 + `mobile/` 2048x1024, quality 80) and the Gaussian cells index on `/grimes-walk/` (views on `/grimes-walk-views/`; `/grimes-walk/index.html` only redirects here). Hosted paths must start with those prefixes. Start without `?at=`: Level 1 lobby, station `002_f005016`, facing the main stair (owner: open space, not the lecture hall). Walking route in the published manifests (`work/public-photos/photo_routes.py`): consecutive stations of one clip = route/stairs; other passes <= 1.0 m apart on the same floor with no BIM wall between (`multifloor_review.bim_clear_test`) = link-bim-clear. Headset page: `?capture=2026-11-29[&floors=]` on every host, listed with `?captures=all` (provisional). Cells mode prefetches the next planned cells' bytes in parallel (desktop 3, phones 1; builds stay one at a time; `?cellprefetch=0` = off). Tests: `tests/local-captures.test.cjs`, `tests/xr-local-captures.test.cjs`, `tests/splat-cells.test.cjs`.

**Update 2026-10-28:** the Oct 18 Level 1 photo package `scan-assets/captures/2026-10-18/` is published (automatic blur + manual contact-sheet review of all 100 panoramas, owner approval 2026-10-28; recorded in the manifest `privacy` string and `provenance.json` `privacy.manualReview`; not a claim of full anonymisation). Its Gaussian zones (`scan-assets/gaussian/2026-10-18/`, zone B shows seated people) and the upper-floor packages stay local (`.git/info/exclude`). `captureForHost()` in `scan-compare.html` (CAPTURE SELECTION block, `LOCAL_ONLY_GAUSSIAN`) drops the Oct 18 Gaussian off localhost: the option reads "Gaussian · no Gaussian for this capture" (disabled) and `?mode=splat` falls back to photos with a note; localhost keeps the local zones. The default capture without `?capture=` stays Sep 17. Earlier text: the Oct 18 capture, its Gaussian zones and the upper-floor package stayed local (privacy review pending). Pages therefore offer a capture only when its photo manifest loads: `scan-compare.html` drops picker dates whose manifest HEAD fails and sends a stale `?capture=<unpublished>` link to the default capture with a "<date> capture not published" note; `scan-xr.html` probes the same manifests at boot (`availableCaptures`), removes missing dates from the select, falls back to May with a note, and the menu cycle uses `nextCapture(date, availableCaptures)`. Gaussian options were already gated by their manifest/index fetch; `floors=all` is localhost-only. Where every manifest exists (localhost) behaviour is unchanged. Public check: `tests/public-site-smoke.cjs` (live URL by default; a clean `git archive HEAD` export needs a non-localhost host name via `HOST_RULES`).
**Update 2026-12-10 (scan sites):** `scan-assets/` is no longer tracked in this repository (the Pages upload passed 1 GB). Its files are served byte-identical from two public Pages sites: `doe2park/grimes-scans` (root meshes, `mobile/`, `captures/`, JSONs) and `doe2park/grimes-scan-media` (`gaussian/`, `panoramas/`). Code and data keep `scan-assets/...` paths as identifiers; pages resolve them with `twin/scan-assets.js` (`scanAssetURL`, `ScanAssets.trusted`); `?scans=local` on a dev host reads the local folder, which stays on disk for scripts. Publishing new scan files means committing them to the matching site repo, not here.

## Cupix-free upper-floor capture (2026-10-27, local, uncommitted)
`scripts/capture_upper_floors.py --date <date> <INSV...>` turns raw X2 INSV into per-floor local packages in the BIM frame, with no Cupix. The chain is raw360_pipeline probe/frames/sfm → `scripts/raw360_bim.py` dump/anchor/place → privacy → package.
- Placement: photo links to registered Level 1 panoramas and between SfM submodels, then point-to-plane ICP to BIM, then camera-height / wall / visibility checks. Parts with no photo link are never accepted by default.
- Packages: `capture-local/grimes-L1|L2|L3-<date>/` with an identity `registration.json`. `scan-compare.html?capture=<unpublished date>&floors=L1|L2|L3` opens them on localhost only (`localFloorSelection`).
- Dry run on Oct 18 video 477: 79/144 keyframes placed, 0.09 m median from the Cupix-based placement; the Level 3 loop was unplaceable.
- Field protocol: `docs/FIELD_CAPTURE_L2_L3.md` (+ PDF, route sketches in `docs/field-capture/`).
- Details: `docs/RAW360_PIPELINE.md`. Tests: `tests/test_raw360_bim.py`, `tests/multifloor-viewer.test.cjs`.

## Quest MR passthrough prototype (2026-10-21, local, desktop-verified only)
`scan-xr.html?mode=ar` requests `immersive-ar` (`local-floor` required; hit-test, anchors, plane/mesh detection, dom-overlay optional) and draws only service layers (default fire, duct, plumbing) over the passthrough. No photo and no capture registration. It uses the `overlay-visibility.js` distance fade/culling (Room default) and the Lens as the X-ray window (faint outside). Placement comes from a **manual alignment**: the user touches 2-5 landmarks (`buildings/grimes/mr-landmarks.json`, BIM-derived by `scripts/derive_mr_landmarks.mjs`, read-only Draco decode, not verified on site), then a yaw + translation fit (`twin/mr-align.js`) reports RMS / worst / leave-one-out. Thumbstick nudges, `localStorage` record + optional XR anchor, and check points (sprinkler head, 24x24 diffuser offsets) are included. Labels everywhere: "manual alignment, not surveyed". Without immersive-ar the page is a desktop MR simulation (synthetic touches). Owner steps and the 10-minute L1 protocol: `docs/QUEST_XR_OVERLAY.md` "MR passthrough mode". Tests: `tests/mr-align.test.cjs`, MR pass in `tests/scan-xr-smoke.cjs`. No headset session has been run.
