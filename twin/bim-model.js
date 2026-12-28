/* twin/bim-model.js — what scan-bim.html and scan-xr.html share to load the Grimes element layers (2026-12-28).
   Files and sizes of the layers, the Draco loader, the placement of an export in the BIM viewer frame, the storey of an
   element, and the readings an element card needs. The placement numbers are not here: Placements.modelFrame reads them
   from buildings/grimes/placements.json, and a layer does not load without them.
   Not here, because the pages differ on purpose: batching (render-tier / xr-spatial-tier), storey pruning, download order,
   JSON caching, materials and labels. grimes-bim-viewer.html and registration-workbench.html still have their own copies.
   No DOM and no Three.js: the page passes its loader classes. Browser global BimModel; CommonJS for the tests. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.BimModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : self, function () {
'use strict';
const ROOT = 'buildings/grimes/';
/* All cut from the 2026-09-01 targeted SVF re-export (every element keeps its dbId), see scripts/extract_layer.py; the last four
   are MEP fabrication tiers (CAD entities, no Revit category), scripts/extract_mep_layer.py. mb = download size before
   compression. With a partsManifest the page loads the parts it names (one or more per storey) instead of the GLB; mb is their sum. */
const LAYERS = {
  equipment:  {glb: 'buildings/grimes/grimes-equipment.glb',     json: 'buildings/grimes/elements.json',               mb: 1.5},
  fixtures:   {glb: 'buildings/grimes/grimes-fixtures.glb',      json: 'buildings/grimes/fixtures.elements.json',      mb: 6.2},
  lighting:   {glb: 'buildings/grimes/grimes-lighting.glb',      json: 'buildings/grimes/lighting.elements.json',      mb: 2.3},
  lifesafety: {glb: 'buildings/grimes/grimes-lifesafety.glb',    json: 'buildings/grimes/lifesafety.elements.json',    mb: 0.5},
  structural: {glb: 'buildings/grimes/grimes-structural.glb',    json: 'buildings/grimes/structural.elements.json',    mb: 12.9},
  conduit:    {glb: 'buildings/grimes/grimes-conduit.glb',       json: 'buildings/grimes/conduit.elements.json',       mb: 11.0},
  duct:       {glb: 'buildings/grimes/grimes-duct-restored.glb', json: 'buildings/grimes/duct-restored.elements.json', mb: 24.5},
  hydronic:   {glb: 'buildings/grimes/grimes-hydronic.glb',      json: 'buildings/grimes/hydronic.elements.json',      mb: 20.4},
  plumbing:   {glb: 'buildings/grimes/grimes-plumbing.glb',      json: 'buildings/grimes/plumbing.elements.json',      mb: 20.9},
  fire:       {glb: 'buildings/grimes/grimes-fire.glb', partsManifest: 'buildings/grimes/grimes-fire.chunks.json', json: 'buildings/grimes/fire.elements.json', mb: 85.9},
};
/* Service layers drawn over a photo or the room (web Overlay and headset). scan-compare.html repeats the list; a test compares. */
const OVERLAY_LAYERS = ['equipment', 'lighting', 'conduit', 'duct', 'hydronic', 'plumbing', 'lifesafety', 'fire'];

/* The page's own layer table: the layers it labels, in that order. */
function layers(labels) {
  return Object.fromEntries(Object.entries(labels).map(([key, label]) => {
    if (!Object.prototype.hasOwnProperty.call(LAYERS, key)) throw new Error('Unknown BIM layer: ' + key);
    return [key, {...LAYERS[key], label}];
  }));
}
const partPath = file => ROOT + file;   // a partsManifest names files beside itself

const DRACO_DECODER = 'https://www.gstatic.com/draco/versioned/decoders/1.5.7/';
function createLoader({GLTFLoader, DRACOLoader}, workers) {
  const draco = new DRACOLoader();
  draco.setWorkerLimit(workers); draco.setDecoderPath(DRACO_DECODER);
  draco.preload();   // fetch and compile the decoder now, not when the first compressed mesh arrives
  const loader = new GLTFLoader(); loader.setDRACOLoader(draco);
  return {loader, draco};
}

/* Puts a loaded export (gltf.scene) into the BIM viewer frame. frame: await Placements.modelFrame(fetchJson). The half turn is
   DERIVED (2026-08-03, asymmetric-anchor proof): matching bounding boxes alone cannot detect it, sizes are preserved. */
function place(object, frame) {
  object.rotation.y = frame.rotationYDegrees * Math.PI / 180;
  object.position.set(...frame.translation);
  object.updateMatrixWorld(true);
  return object;
}

/* Storey key of an element: its levelKey, else read from the Revit level name, else null. */
function elementLevel(info) {
  if (info.levelKey && info.levelKey !== 'UNKNOWN') return info.levelKey;
  const name = String(info.level || '').toUpperCase();
  if (/MEZZ/.test(name)) return 'MEZZ';
  if (/LOWER|B1/.test(name)) return 'LOWER';
  if (/ROOF/.test(name)) return 'ROOF';
  const m = name.match(/^LEVEL 0?([1-4])$/);
  return m ? 'L' + m[1] : null;
}

/* Feeds and meter readings for the element cards: load() -> {feeds, meters, at}, kept for 60 s. A file that cannot be read
   leaves feeds null or meters empty, and the card then says that no feed is known. */
const FEEDS_PATH = ROOT + 'element-feeds.json';
const READINGS_URL = 'https://raw.githubusercontent.com/doe2park/Graduate-Project/data/data/building_data.json';
function cardData(getJson, now = Date.now) {
  let last = null, pending = null;
  const read = url => getJson(url).catch(() => null);
  return function load() {
    if (last && now() - last.at < 60000) return Promise.resolve(last);
    return pending = pending || Promise.all([read(FEEDS_PATH), read(READINGS_URL)])
      .then(([feeds, readings]) => { last = {feeds, meters: readings?.meters || {}, at: now()}; pending = null; return last; });
  };
}
return {LAYERS, OVERLAY_LAYERS, DRACO_DECODER, FEEDS_PATH, READINGS_URL, layers, partPath, createLoader, place, elementLevel, cardData};
});
