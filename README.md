# Campus Digital Twin · Grimes Engineering Center

**Yoonsung Chung · UC Berkeley Civil & Environmental Engineering**

Advisor: Prof. Kenichi Soga · Research status updated November 18, 2026

A research prototype linking **captured site appearance, BIM objects and operational data**, with explicit labels for measured, modelled and inferred information.

> In existing buildings with incomplete drawings and sensor coverage, does connecting these sources and showing their evidence help people understand building conditions faster and more accurately?

**For research collaborators:** [Start here](docs/RESEARCH_COLLABORATION.md) · [Data and JSON guide](docs/DATA_SHARING.md) · [Reconstruction experiments](docs/RAW_VIDEO_RECONSTRUCTION.md) · [Claude handoff](docs/CLAUDE_HANDOFF.md)

## Explore the public demonstrations

No installation is required. Open a live page, rather than its HTML source on GitHub. Desktop is recommended for the full BIM demonstration; mobile layouts and reduced scan assets are provided, but large-model loading depends on device memory and WebGL support.

| Interface | Live demonstration | Source | Purpose |
|---|---|---|---|
| Campus model | [Open campus](https://doe2park.github.io/Graduate-Project/campus-twin/?layer=energy) | [Viewer](plan-models/), [building list](plan-models/campus-energy-buildings.json) | 3D campus with the latest electricity demand per metered building (energy layer); the old 2D ArcGIS map is kept at [legacy/](legacy/grimes-campus-map-arcgis.html) |
| Energy dashboard | [Open dashboard](https://doe2park.github.io/Graduate-Project/campus-energy-dashboard.html) | [HTML](campus-energy-dashboard.html) | Compare demand, building categories and reporting availability |
| Weekly history | [Open weekly report](https://doe2park.github.io/Graduate-Project/weekly-report.html) | [HTML](weekly-report.html) | Review archived observations, sample counts and seven-day windows |
| BIM explorer (latest) | [Open full Grimes model](https://doe2park.github.io/Graduate-Project/grimes-bim-explorer.html?model=full) | [HTML](grimes-bim-explorer.html) · [Editable source](viewer-src/bim-explorer/) | Inspect original materials, search object IDs, isolate/hide objects, and section the whole building |
| Element BIM viewer | [Open BIM](https://doe2park.github.io/Graduate-Project/grimes-bim-viewer.html) | [HTML](grimes-bim-viewer.html) | Select floors, layers and individual elements; inspect properties and data provenance |
| Scan ↔ BIM | [Open comparison](https://doe2park.github.io/Graduate-Project/scan-compare.html) | [HTML](scan-compare.html) | Compare captured panoramas or scan mesh with linked BIM views |
| Quest VR overlay | [Open VR](https://doe2park.github.io/Graduate-Project/vr/) · [Send to Quest](https://www.oculus.com/open_url/?url=https%3A%2F%2Fdoe2park.github.io%2FGraduate-Project%2Fvr%2F) | [HTML](scan-xr.html) · [Guide](docs/QUEST_XR_OVERLAY.md) | Stand inside a captured 360° photo in a Quest headset with Level 1 BIM services overlaid (controller lens, element cards, station jumps); desktop-tested, headset testing pending |
| Design vs actual | [Open performance](https://doe2park.github.io/Graduate-Project/grimes-performance.html) | [HTML](grimes-performance.html) | Examine LEED design context against available operating evidence |

**Latest BIM workspace:** [Grimes BIM Explorer](https://doe2park.github.io/Graduate-Project/grimes-bim-explorer.html) runs directly on GitHub Pages. No Python server or application installation is required. Desktop defaults to all ten source layers (69,564 identities); narrow screens start with a smaller regional package and can switch to the whole building. The explorer shows source BIM properties; use the existing element BIM viewer for labelled operating-data context. [Usage and development guide](docs/BIM_EXPLORER.md).

**Suggested tour:** campus map → energy dashboard / weekly history → BIM object selection → Scan ↔ BIM → performance. The scan comparison does not require a Cupix login.

## What is implemented—and what remains experimental

| Area | Current status | Evidence boundary |
|---|---|---|
| Element BIM | Ten layers, 69,564 source identities; 65,680 identities retained by the default visibility rules (243 lack drawable geometry) after known non-part objects are hidden ([quality overlay](docs/ELEMENT_QUALITY.md)); filtering, picking and runtime batching | Design properties do not prove installed condition or sensor coverage |
| Operating data | Scheduled BMO collection and archived observations | Not a direct BAS/BACnet connection or continuous verified meter history |
| Public scan comparison | October 18 capture is the default (Level 1, plus Level 2 and Level 3 photo packages); September 17 and the May 6 baseline remain selectable | September and October alignments are provisional; photo transitions are not measured parallax |
| Gaussian reconstruction | Two distinct research tracks: exported poses and independent raw-video SfM. Published scenes: May 6, and October 18 Level 1 zones A, C and D | Experimental appearance, not surveyed geometry; October 18 zone B and all other trained scenes remain local |
| Research evaluation | Task-based comparison proposed | No completed user study or demonstrated improvement in decision accuracy yet |

**November 18 source recovery:** 2,944 authentic Level 2 duct identities were recovered from a long MD02 filename alias that the old extraction rule skipped. Original GLBs and original sidecars remain unchanged; the viewers load a byte-preserving additive duct asset. Another 495 eligible IDs are absent from the archived deduplicated geometry, so this is partial source recovery, not complete as-built verification. [Recovery and verification](docs/DUCT_SOURCE_RECOVERY.md).

## Architecture and data honesty

```text
BMO utility observations → scheduled GitHub Actions → JSON on data branch
                                                        ↓
BIM GLBs + element-property JSON → static web interfaces ← scan photos / mesh
```

The collection workflow is scheduled every 15 minutes, but GitHub runs scheduled workflows only every few hours; an optional Cloudflare dispatcher (`worker/dispatch-cron/`) restores the 15-minute cadence, and each run backfills BMO interval rows. This does not guarantee that a meter is online or its reading is fresh. GitHub Pages serves the HTML and public assets; geometry and JSON are separate files, not embedded entirely in the HTML.

- **Measured:** three Grimes building electricity meters. A total shown beside a BIM element is meter context, not a measurement of that element.
- **Modelled:** uncalibrated design-weighted allocations—meter 77 by design VA; meter 3 by design CFM. These do not establish circuit membership or device consumption.
- **Meter 76 is not apportioned:** defensible allocation evidence is missing.
- **Inferred:** relationships such as some floor assignments; preserve the source and uncertainty.
- Missing/stale values must not become live zero readings. Panel schedules, reviewed equipment relationships and BAS point mappings are needed for verified asset-to-feed connections.

## Scan registration and reconstruction

The public comparison contains separate May 6, September 17 and October 18 Level 1 packages, each with 100 recovered panoramas, plus October 18 Level 2 and Level 3 photo packages. The May source inventory lists 217 positions; that is not 217 recovered images. The September package is not claimed to cover the entire building or all server imagery.

The May registration uses axis conversion, pose search and trimmed point-to-point ICP constrained to yaw and translation, with metric scale fixed. Its approximately 0.13 m internal median nearest-point residual is **not surveyed accuracy**. September uses a separately labelled provisional project-frame alignment; May's validation status must not be transferred to it.

Photo mode moves between recorded stations with blends. Mesh mode supports free translation within usable geometry. Linked cameras do not themselves prove registration accuracy.

The separate **Cupix-independent September raw-video pilot** uses Insta360 Studio → FFmpeg perspective images → COLMAP SfM → Brush Gaussian optimization. It registered 142 of 144 views and produced 7,565 sparse points and an 8,000-step Gaussian result. Metric scale and BIM alignment remain unvalidated; no dense mesh was generated in that pilot.

[Scan/BIM registration](docs/SCAN_BIM_REGISTRATION.md) · [September public capture](docs/CAPTURE_UPDATE_20260917.md) · [Raw-video pilot](docs/RAW_VIDEO_RECONSTRUCTION.md) · [Earlier posed-image Gaussian experiment](docs/GAUSSIAN_RECONSTRUCTION_METHODS.md)

## Repository guide

| Location | Contents |
|---|---|
| Root HTML files | Public interfaces; legacy pages may redirect |
| `viewer-src/bim-explorer/` | Modular source for the public BIM explorer; rebuild the committed root HTML after edits |
| `bim-explorer-assets/` | Source catalog, small examples and Draco decoders for the explorer |
| `buildings/grimes/` | BIM geometry and element-property sidecars |
| `scan-assets/` | Published scan meshes, photos and capture manifests. Not in git since 2026-12-10 (GitHub Pages 1 GB limit): served byte-identical from [grimes-scans](https://doe2park.github.io/grimes-scans/) (meshes, `captures/`, `mobile/`) and [grimes-scan-media](https://doe2park.github.io/grimes-scan-media/) (`gaussian/`, `panoramas/`); pages map `scan-assets/...` paths with `twin/scan-assets.js` (`?scans=local` on a dev host reads the local folder) |
| `alignment-analysis/accepted-registration.json` | May registration record |
| `scripts/` and `tests/` | Processing, provenance and validation tools |
| `docs/` | Methods, evidence, limitations and collaboration guidance |
| `.github/workflows/` | Automated collection |
| `worker/` | Optional Cloudflare chatbot |

`main` contains the website and static assets. The orphan **`data` branch is machine-written** and must not be edited manually. Raw INSV/E57 files, full private property exports, local training outputs and credentials are not included by this documentation update.

### Run locally

```bash
git clone https://github.com/doe2park/Graduate-Project.git
cd Graduate-Project
python3 -m http.server 8000
```

Open `http://localhost:8000/campus-twin/?layer=energy`. Internet access is needed for CDN libraries and online data. Cloning the repository also downloads its tracked public assets; local Gaussian training outputs are not included.

To train a Gaussian scene for a capture yourself (Mac or Windows with a GPU), follow the [Gaussian training guide](docs/GAUSSIAN_TRAINING_GUIDE.md).

### Ask the twin (local AI demo)

Click a BIM element in the viewer and ask a question; a small server on your laptop answers with Claude and read-only tools over the twin data, and highlights the elements the answer cites. The pages carry the Ask panel behind `?ask=1`, but answers need the server running on your own laptop: no AI service is deployed.

```bash
python3 scripts/ask_twin_server.py          # live: needs ANTHROPIC_API_KEY (env or ~/.config/ask-twin/env)
python3 scripts/ask_twin_server.py --mock   # no key: scripted answers built from the same tools
```

Open `http://127.0.0.1:8765/`. Setup, data limits and example questions: [docs/ASK_TWIN.md](docs/ASK_TWIN.md).

Headset prototype (not verified on a Quest yet): `python3 scripts/ask_twin_server.py --mock --lan` serves the MR page with the same questions inside the immersive view at the printed `https://<lan-ip>:8765/mr/?ask=1` (steps in [docs/ASK_TWIN.md](docs/ASK_TWIN.md#headset-webxr-on-quest-3)).

For implementation changes, read [AGENTS.md](AGENTS.md). Preserve GLB identity nodes and existing Draco bytes; sidecars bind to source-scoped element identifiers. See [MEP recovery](docs/MEP_RECOVERY.md) and [new capture onboarding](docs/CAPTURE_ONBOARDING.md).

## Copyright and reuse

© 2026 Yoonsung Chung. All rights reserved for author-owned contributions. Public viewing and sharing links are welcome; reuse requires permission unless an applicable exception or existing license permits it. Third-party models, captures, data and dependencies retain their respective rights. See [LICENSE.md](LICENSE.md). Public GitHub viewing/forking rights remain unaffected.
