import { frames, timeline } from './time-lens.js';
import { feedPoller, fetchJsonOrNull } from './feed-refresh.js';
import { updateChildren, searchList, isInferred, inferredText, inferredTitle } from './viewer-ui.js';
// Single-page viewer for plan-derived building models (private, local).
// Data: GLB whose node names are element ids + <id>-plan-model.elements.json sidecar + model-config.json + route.json.
// Registry: buildings.json (paths relative to that file). Adding a building = adding a registry entry.
import '../twin/context-loss.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

const $ = id => document.getElementById(id);
window.__viewerStart?.started();  // the library and this file are here (index.html shows a failure screen otherwise)
// DOM helper; text always goes through textContent so data values are never parsed as HTML.
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const k of kids) if (k != null) e.append(k);
  return e;
}
// THREE.EdgesGeometry (r169) with numeric keys: the same edges in the same order (vertices welded by their position rounded to 1e-4,
// an edge drawn where its two faces meet at more than the threshold angle or where it has one face only), without building two strings
// per triangle edge; the crease lines of the lidar buildings, landmarks and shells are a large part of the campus page's load time
const _eA = new THREE.Vector3(), _eB = new THREE.Vector3(), _eC = new THREE.Vector3(), _eN = new THREE.Vector3();
function edgesGeometry(geometry, thresholdAngle = 1) {
  const precision = 1e4, thresholdDot = Math.cos(THREE.MathUtils.DEG2RAD * thresholdAngle);
  const ix = geometry.getIndex(), pos = geometry.getAttribute('position'), count = ix ? ix.count : pos.count, n = pos.count;
  // welding: hash of the three rounded coordinates, chained, compared exactly (what the string key "x,y,z" compares)
  const head = new Map(), idOf = new Int32Array(n).fill(-1), W = new Float64Array(3 * n), next = new Int32Array(n);
  const same = (a, b) => a === b || (a !== a && b !== b);  // NaN welds with NaN, as "NaN" === "NaN"
  let nW = 0;
  const keyOf = i => {
    let id = idOf[i];
    if (id >= 0) return id;
    const x = Math.round(pos.getX(i) * precision), y = Math.round(pos.getY(i) * precision), z = Math.round(pos.getZ(i) * precision);
    const h = (Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663) ^ Math.imul(z | 0, 83492791)) >>> 0;
    let c = head.get(h);
    for (id = c === undefined ? -1 : c; id >= 0; id = next[id]) if (same(W[3 * id], x) && same(W[3 * id + 1], y) && same(W[3 * id + 2], z)) break;
    if (id < 0) { id = nW++; W[3 * id] = x; W[3 * id + 1] = y; W[3 * id + 2] = z; next[id] = c === undefined ? -1 : c; head.set(h, id); }
    idOf[i] = id;
    return id;
  };
  const edges = new Map(), out = [], idx = [0, 0, 0], ids = [0, 0, 0], V = [_eA, _eB, _eC];
  for (let i = 0; i < count; i += 3) {
    for (let j = 0; j < 3; j++) idx[j] = ix ? ix.getX(i + j) : i + j;
    _eA.fromBufferAttribute(pos, idx[0]); _eB.fromBufferAttribute(pos, idx[1]); _eC.fromBufferAttribute(pos, idx[2]);
    THREE.Triangle.getNormal(_eA, _eB, _eC, _eN);
    for (let j = 0; j < 3; j++) ids[j] = keyOf(idx[j]);
    if (ids[0] === ids[1] || ids[1] === ids[2] || ids[2] === ids[0]) continue;
    for (let j = 0; j < 3; j++) {
      const jn = (j + 1) % 3, h = ids[j] * n + ids[jn], r = ids[jn] * n + ids[j], e = edges.get(r);
      if (e) {
        if (_eN.x * e.nx + _eN.y * e.ny + _eN.z * e.nz <= thresholdDot) { const v0 = V[j], v1 = V[jn]; out.push(v0.x, v0.y, v0.z, v1.x, v1.y, v1.z); }
        edges.set(r, null);
      } else if (!edges.has(h)) edges.set(h, { i0: idx[j], i1: idx[jn], nx: _eN.x, ny: _eN.y, nz: _eN.z });
    }
  }
  for (const e of edges.values()) if (e) { _eA.fromBufferAttribute(pos, e.i0); _eB.fromBufferAttribute(pos, e.i1); out.push(_eA.x, _eA.y, _eA.z, _eB.x, _eB.y, _eB.z); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  return g;
}
const fmtM = v => (v >= 0 ? '+' : '-') + Math.abs(v).toFixed(2) + ' m';
const fmtMB = b => (b / 1048576).toFixed(1);

// ---- class vocabulary -------------------------------------------------------------------------------------
const CLASS_LABEL = {
  room: 'Rooms', space: 'Spaces (unnumbered)', circulation: 'Circulation', wall: 'Walls', door: 'Doors',
  glazing: 'Glazing (plan lines)', column: 'Columns', stair: 'Stairs (markers)', elevator: 'Elevators (markers)',
  facade: 'Facade skin', 'facade-glass': 'Facade glass (at plan glazing)', 'facade-frame': 'Facade frames', 'facade-trim': 'Facade trim',
  roof: 'Roofs', 'roof-flat': 'Flat roof areas', 'roof-equipment': 'Roof equipment', 'roof-louvres': 'Roof louvres',
  'east-front': 'East front (columns, portico)', 'facade-glass-inferred': 'Facade glass', 'arcade-inferred': 'Arcade',
  'door-exterior-inferred': 'Exterior doors', 'site-inferred': 'Site features'
};
const INTERIOR_ORDER = ['room', 'space', 'circulation', 'wall', 'door', 'glazing', 'column', 'stair', 'elevator'];
// classes whose geometry is the exterior shell (same list as tools/preview.html, plus sidecar meta.exterior.classes)
const EXTERIOR_BASE = ['facade', 'facade-glass', 'facade-glass-inferred', 'facade-frame', 'facade-trim', 'roof', 'roof-flat',
  'roof-equipment', 'roof-louvres', 'east-front', 'arcade-inferred'];
const NON_GEOMETRY = new Set(['storey', 'building']);
const PROVENANCE_KEYS = ['appearanceSource', 'boundarySource', 'sourceDxf', 'drawingDate', 'layer', 'sourceHandle', 'geometry', 'method'];
const SKIP_KEYS = new Set(['class', 'floor', 'storeyElevationM', 'number', 'name', 'type', 'dept', 'areaM2', 'sqftDrawing', ...PROVENANCE_KEYS]);

const loadingEl = $('loading');
function loadError(msg) {
  window.__viewerStart?.fail(msg);
  $('statusChip').textContent = 'load failed';
}
const fetchJson = async (url, optional) => {
  const r = await fetch(url);
  if (!r.ok) { if (optional) return null; throw new Error(`${url}: HTTP ${r.status}`); }
  return r.json();
};

// ---- continuity between pages --------------------------------------------------------------------------------
// One building per page load (everything below is built around one entry), so switching building / campus is a page navigation
// that carries the camera in world terms (lat / lon / NAVD88 elevation of eye and target, `cam` URL parameter; the current
// camera is also kept in history.state for Back / Forward / reload). Before leaving, the current frame is stored as a JPEG in
// sessionStorage; the next page shows that picture over the canvas until its own scene (same view) is ready, then fades it out.
const SS = (() => { try { const s = sessionStorage; s.getItem('x'); return s; } catch (e) { return null; } })();
// Derived data that is slow to compute and the same on every load of a page (the lidar-tree clearance fit and its ground mask) is kept in
// IndexedDB, so a page shown again (back from a building, reload) skips the computation. Each entry carries the version of its inputs and
// is checked against the scene once everything is placed (see loadLidarTrees); a mismatch recomputes as before. The connection is opened
// per call and closed again (an open connection must not keep the page out of the back / forward cache). Unavailable storage: no cache.
const dcache = (() => {
  const open = () => new Promise(res => {
    try { const rq = indexedDB.open('nbk-derived', 1); rq.onupgradeneeded = () => rq.result.createObjectStore('kv'); rq.onsuccess = () => res(rq.result); rq.onerror = rq.onblocked = () => res(null); }
    catch (e) { res(null); }
  });
  const run = async (mode, fn) => {
    const db = await open();
    if (!db) return null;
    return new Promise(res => {
      try {
        const t = db.transaction('kv', mode), rq = fn(t.objectStore('kv'));
        t.oncomplete = () => { db.close(); res(rq ? rq.result : true); };
        t.onerror = t.onabort = () => { db.close(); res(null); };
      } catch (e) { db.close(); res(null); }
    });
  };
  return { get: k => run('readonly', s => s.get(k)), put: (k, v) => run('readwrite', s => s.put(v, k)), del: k => run('readwrite', s => s.delete(k)) };
})();
// 64-bit (two 32-bit lanes) running hash of strings and numbers; numbers are rounded to 1e-3 first
const hasher = () => {
  let a = 0x811c9dc5, b = 0x2545f491;
  const mix = v => { a = Math.imul(a ^ v, 0x01000193); b = Math.imul(b ^ v, 0x5bd1e995); b ^= b >>> 15; };
  const H = {
    s(str) { str = String(str); for (let i = 0; i < str.length; i++) mix(str.charCodeAt(i)); mix(0xff); return H; },
    n(x) { const r = Math.round(x * 1000); mix(r | 0); mix(Math.floor(r / 4294967296) | 0); return H; },
    out() { return (a >>> 0).toString(36) + '.' + (b >>> 0).toString(36); }
  };
  return H;
};
const handoff = (() => {  // set up by the inline script in index.html (it runs before this module has loaded)
  const ho = window.__nbkHandoff;
  if (!ho || !ho.from) return null;
  return { from: ho.from, t: ho.t, shown: !!ho.shown, el: $('handoffShot'), creep: ho.creep || null, fovDep: ho.fovDep ?? null, cam: ho.cam || null };
})();
// Back to the campus view from a building that was entered from it: that page leaves its last camera and picture here (nbk-back)
const backRec = (() => {
  if (!SS) return null;
  let b = null;
  try { b = JSON.parse(SS.getItem('nbk-back') || 'null'); } catch (e) { b = null; }
  return b && Array.isArray(b.cam) && b.cam.length === 7 && Date.now() - b.t < 8000 ? b : null;
})();

// ---- registry ---------------------------------------------------------------------------------------------
const registryUrl = new URL('buildings.json', import.meta.url);
let registry;
try { registry = await fetchJson(registryUrl); } catch (e) { loadError('Cannot read buildings.json: ' + e.message); throw e; }
const params = new URLSearchParams(location.search);
// external entries (Grimes: the BIM twin with its own viewer) are context only: a view-only exterior and a card that links out
const isPlan = b => !b.external;
const wantedB = params.get('b');
const extWanted = wantedB ? registry.buildings.find(b => b.id === wantedB && b.external) : null;
const campusMode = params.get('view') === 'campus' || !!extWanted;  // ?b=<external id> opens the campus view with its card
// Campus view: one plan building is the "anchor" (its frame, terrain and imagery centre are used); it is drawn by its shell GLB
// only, like the others. Default: the plan building nearest to all others (smallest largest distance), or registry.campusAnchor.
function campusAnchor() {
  const plans = registry.buildings.filter(isPlan);
  const named = plans.find(b => b.id === registry.campusAnchor);
  if (named) return named;
  const d = (a, b) => Math.hypot((a.lat - b.lat) * 111000, (a.lon - b.lon) * 88000);
  return plans.map(a => [Math.max(...registry.buildings.map(b => d(a, b))), a]).sort((x, y) => x[0] - y[0])[0][1];
}
const entry = campusMode ? campusAnchor()
  : registry.buildings.find(b => b.id === (wantedB || registry.defaultBuilding) && isPlan(b)) || registry.buildings.find(isPlan);
const rel = p => new URL(p, new URL(entry.base || '', registryUrl)).href;
const mainGlb = campusMode ? (entry.shell || `${entry.id}-shell.glb`) : entry.glb;  // campus: the anchor's exterior shell only

$('backLink').href = registry.campusMapUrl ? new URL(registry.campusMapUrl, registryUrl).href : '#';
if (!registry.campusMapUrl) $('backLink').hidden = true;
if (registry.campusMapLabel) $('backLink').textContent = '\u2190 ' + registry.campusMapLabel;
$('switcher').append(h('a', { class: 'tb-btn campus' + (campusMode ? ' active' : ''), href: '?view=campus', text: 'Campus', 'data-nav': '@campus', title: 'All buildings from above' }));
for (const b of registry.buildings) {
  $('switcher').append(h('a', { class: 'tb-btn' + (!campusMode && b.id === entry.id ? ' active' : ''), href: '?b=' + encodeURIComponent(b.id), text: b.name, 'data-nav': b.id,
    title: b.external ? 'BIM twin: opens its own viewer' : 'Open the plan-derived model' }));
}
if (campusMode) document.body.classList.add('campus');
$('title').textContent = campusMode ? 'Campus' : entry.name;
$('subtitle').textContent = campusMode ? registry.buildings.length + ' buildings' : 'plan-derived model';
document.title = campusMode ? 'Campus · building models' : entry.name + ' · plan-derived model';
$('panelToggle').addEventListener('click', () => document.body.classList.toggle('panel-open'));
const siteBar = window.SiteBar && window.SiteBar.active ? window.SiteBar : null;  // shared top bar (site-bar.js); null with ?bar=classic
if (siteBar) siteBar.setCampus(campusMode);

// ---- renderer / scene (render on demand) ------------------------------------------------------------------
// Render path follows grimes-bim-viewer.html (ACES filmic tone mapping, separate orbit / walk exposure, sRGB output, RoomEnvironment
// through PMREM, hemisphere + warm key + cool fill) and adds sun shadows fitted to the model, GTAO ambient occlusion through an
// EffectComposer (MSAA render target + OutputPass), merged edge lines and a daylight sky. AO is drawn only while the view rests:
// orbit / walk motion uses the plain single pass, so ~3,600 meshes stay interactive on an integrated GPU.
const pane = $('viewerPane');
const canvas = $('c');
const isPhone = innerWidth < 768 || matchMedia('(pointer: coarse)').matches;
const DPR_CAP = isPhone ? 1.25 : 2, DPR_CAP_AO = 1.5;
const EXPOSURE_ORBIT = 0.72, EXPOSURE_WALK = 1.05;  // orbit: lower, so pale stone and concrete keep their texture in full sun
const rs = { ao: !isPhone, edges: true, shadows: true };  // render options (api: setAO / setEdges; viewerState.render)
const pixelRatio = () => rs.eco ? 1 : Math.min(devicePixelRatio || 1, rs.ao ? DPR_CAP_AO : DPR_CAP);
const renderer = (() => {
  try { return new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); }
  catch (e) { loadError('This browser could not start 3D graphics (WebGL). Turn on hardware acceleration or try another browser.'); throw e; }
})();
globalThis.ContextLoss.watch(canvas, { host: pane, expected: () => released });
renderer.setPixelRatio(pixelRatio());
renderer.debug.checkShaderErrors = !!params.get('debug');  // the per-program error check reads the info logs synchronously (~150 ms per page load)
renderer.shadowMap.enabled = true;
renderer.localClippingEnabled = true;  // the section cut is set per material (own model only), so neighbour shells are never cut
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;  // static scene: the shadow map is redrawn only when visibility / sun / section changes
renderer.shadowMap.needsUpdate = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = EXPOSURE_ORBIT;
const scene = new THREE.Scene();
const BG_DARK = new THREE.Color(0x0a0f1a);
scene.background = BG_DARK;
const camera = new THREE.PerspectiveCamera(45, 1, 0.5, 4000);
const controls = new OrbitControls(camera, canvas);
controls.maxPolarAngle = Math.PI * 0.495;  // never below the ground
controls.maxDistance = 1500;
// Feel of the orbit camera: the view glides to a stop after a drag (damping), turns and zooms in smaller steps, zooms towards the
// pointer and pans along the ground like a map. Holding Alt / Option while dragging or scrolling moves at a third of the speed for fine
// adjustment. frame() keeps calling controls.update() while the glide lasts, then the render loop sleeps again.
const ORBIT_FEEL = { rotate: 0.55, zoom: 0.6, pan: 0.9, fine: 0.33 };
controls.enableDamping = true;
const DAMPING = 0.14;
controls.dampingFactor = DAMPING;
controls.rotateSpeed = ORBIT_FEEL.rotate;
controls.zoomSpeed = ORBIT_FEEL.zoom;
controls.panSpeed = ORBIT_FEEL.pan;
controls.zoomToCursor = true;
controls.screenSpacePanning = false;
function orbitFine(on) { const k = on ? ORBIT_FEEL.fine : 1; controls.rotateSpeed = ORBIT_FEEL.rotate * k; controls.zoomSpeed = ORBIT_FEEL.zoom * k; controls.panSpeed = ORBIT_FEEL.pan * k; }
addEventListener('keydown', e => { if (e.key === 'Alt') orbitFine(true); });
addEventListener('keyup', e => { if (e.key === 'Alt') orbitFine(false); });
addEventListener('blur', () => orbitFine(false));
const SUN_DIR = new THREE.Vector3(0.45, 1.0, 0.75).normalize();  // from the south-south-east, ~49 deg elevation
const pmrem = new THREE.PMREMGenerator(renderer);
const envRoom = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
let skyTex = null;  // daylight sky: Sky addon rendered once into a PMREM cube (used as background and as outdoor environment)
{
  const skyScene = new THREE.Scene();
  const sky = new Sky();
  sky.scale.setScalar(1000);
  const u = sky.material.uniforms;
  u.turbidity.value = 2.2; u.rayleigh.value = 2.4; u.mieCoefficient.value = 0.003; u.mieDirectionalG.value = 0.8;
  u.sunPosition.value.copy(SUN_DIR).multiplyScalar(1000);
  skyScene.add(sky);
  skyTex = pmrem.fromScene(skyScene, 0, 1, 3000).texture;  // outdoor lighting only (cube-map seams show when it is used as a background)
}
// Visible sky: a smooth vertical gradient (equirectangular), zenith blue to a pale horizon, haze below the horizon.
const skyBg = (() => {
  const c = document.createElement('canvas');
  c.width = 4; c.height = 512;
  const g = c.getContext('2d'), grad = g.createLinearGradient(0, 0, 0, 512);
  [[0, '#2f6fc4'], [0.22, '#5d9be0'], [0.40, '#9cc3ec'], [0.485, '#d3e2f2'], [0.5, '#d9e5f2'], [0.52, '#c4d2e2'], [1, '#aab8c8']].forEach(([t, col]) => grad.addColorStop(t, col));
  g.fillStyle = grad; g.fillRect(0, 0, 4, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.mapping = THREE.EquirectangularReflectionMapping;
  return t;
})();
scene.environment = envRoom;
scene.environmentIntensity = 0.55;
const hemi = new THREE.HemisphereLight(0xbfd8ff, 0x5a554c, 0.75);
scene.add(hemi);
scene.add(new THREE.AmbientLight(0xffffff, 0.12));
const sun = new THREE.DirectionalLight(0xfff1dc, 2.4);
sun.position.copy(SUN_DIR).multiplyScalar(300);
sun.castShadow = true;
sun.shadow.mapSize.set(isPhone ? 2048 : 4096, isPhone ? 2048 : 4096);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.05;
sun.shadow.radius = 3;
scene.add(sun, sun.target);
const fillLight = new THREE.DirectionalLight(0xc8d8ff, 0.4);
fillLight.position.set(-70, 60, -80);
scene.add(fillLight);

let gsTick = null, gsNoAO = false;  // set only by the opt-in Gaussian test (?view=campus&gs=grimes): after each drawn frame; AO off while splats show
let composer = null, gtao = null, aoFailed = false;
const noAO = [];  // translucent / helper objects that must not enter the AO normal-depth pass
let aoHide = null;  // optional hook: leaves objects out of the AO normal-depth pass (the lidar trees now stay out of it always, via noAO)
let aoExtra = null;  // (renderer, target): draws extra objects into the AO normal-depth target after the override pass (see getComposer)
let aoTrees = null;  // (renderer, target): the lidar trees, drawn into the same target with their own instanced normal materials
function getComposer() {
  if (composer) return composer;
  const w = Math.max(2, pane.clientWidth), hgt = Math.max(2, pane.clientHeight);
  const rt = new THREE.WebGLRenderTarget(w, hgt, { type: THREE.HalfFloatType, samples: 4 });  // MSAA survives the composer
  composer = new EffectComposer(renderer, rt);
  composer.setPixelRatio(pixelRatio());
  composer.setSize(w, hgt);
  composer.addPass(new RenderPass(scene, camera));
  gtao = new GTAOPass(scene, camera, w, hgt);
  gtao.output = GTAOPass.OUTPUT.Default;
  gtao.updateGtaoMaterial({ radius: 2.6, distanceExponent: 1.3, thickness: 2.0, scale: 1.5, samples: 16, distanceFallOff: 1, screenSpaceRadius: false });
  gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
  gtao.blendIntensity = 1.0;
  const ov = gtao.overrideVisibility.bind(gtao);
  const rv = gtao.restoreVisibility.bind(gtao);
  let bgSaved = null;  // the sky background must not be drawn with the normal override material
  gtao.overrideVisibility = () => { ov(); for (const o of noAO) o.visible = false; if (aoHide) aoHide(); if (aoExtra && aoExtra.hide) aoExtra.hide(); bgSaved = scene.background; scene.background = null; };
  gtao.restoreVisibility = () => { rv(); scene.background = bgSaved; };
  // the normal / depth pass draws every mesh with one override material, which has no clipping planes: objects that are clipped per mesh
  // (Look inside: the storey bands of the facade) are left out of it and drawn here afterwards, each with its own clipped normal material
  const ro = gtao.renderOverride.bind(gtao);
  gtao.renderOverride = (r, mat, rt, cc, ca) => { ro(r, mat, rt, cc, ca); if (mat === gtao.normalMaterial) { if (aoExtra) aoExtra(r, rt); if (aoTrees) aoTrees(r, rt); } };
  composer.addPass(gtao);
  composer.addPass(new OutputPass());
  return composer;
}
function aoActive() { return rs.ao && !isPhone && !aoFailed && !plan.on && !gsNoAO; }  // plan view: flat drawing, no ambient occlusion; gsNoAO: Gaussian test splats on screen
// Shader programs of a newly loaded group, compiled before the group is first drawn: compileAsync lets the driver compile them off the main
// thread (KHR_parallel_shader_compile) and resolves when they are ready, so the first frame that shows the group does not wait for them.
// Both variants: the plain frame (to the screen) and, where the view rests with ambient occlusion, the composer's render target.
async function precompile(obj) {
  try {
    await renderer.compileAsync(obj, camera, scene);
    if (aoActive()) {
      const c = getComposer(), prev = renderer.getRenderTarget();
      renderer.setRenderTarget(c.readBuffer);
      const p = renderer.compileAsync(obj, camera, scene);
      renderer.setRenderTarget(prev);
      await p;
    }
  } catch (e) { /* drawn anyway: the first frame compiles them */ }
}

let needsRender = true;
const requestRender = () => { needsRender = true; schedule(); };
let rafId = 0, lastMotion = 0, settleT = 0;
let imgUpdate = null;  // set by the surroundings code: refreshes the imagery shader's pixels-per-metre uniform before each frame
let afterRender = null;  // set by the building-label code: places the HTML labels after each drawn frame
let beforeRender = null;  // set by the lidar-tree code: distance LOD before each drawn frame
function schedule() { if (!rafId) rafId = requestAnimationFrame(frame); }
const shadowDirty = () => { renderer.shadowMap.needsUpdate = true; requestRender(); };
let tween = null;
// Walk-mode state lives up here because frame() can run (resize -> requestRender) while the data is still loading.
const walk = { active: false, floor: null, x: 0, y: 0, z: 0, surfY: 0, yaw: 0, pitch: 0, noclip: false, keys: new Set(), shift: false,
  glide: null, lastT: null, saved: null, room: null, roomT: 0, ptr: null, ceiling: true };
let walkBusy = false;
// Plan view (floor-plan drawing of one level): own orthographic camera, the perspective camera and OrbitControls stay untouched while it is on.
// Same reason as walk: frame() can run before the data has loaded, so the state lives up here.
const planCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 300);
const plan = { on: false, level: null, saved: null, cx: 0, cz: 0, half: 20, fitHalf: 20, cutY: 0, surfY: 0, ptrs: new Map(), pinch: null, labels: [], labelBox: null, drag: null };
const activeCam = () => plan.on ? planCam : camera;
// "Look inside" (whole-building view: the levels are spread apart vertically, see the section further down). Same reason again: frame()
// drives its animation, so the state is declared before the data has loaded. active = open or closing; on = open.
const browse = { on: false, active: false, closing: false, level: null, spread: 0, shell: 1, touring: false, paused: false, tour: null,
  saved: null, anim: null, resume: null, hold: 0, levels: null, frames: 0, lid: 0, lidDim: 0, bands: null, storeyH: 4 };
// Entering a building from the campus view: after the camera has flown in, the view keeps narrowing very slowly (field of view only,
// which on screen is an exact zoom about the centre) until the building page has drawn the same view; that page continues the same zoom on
// the carried picture and in its own camera, so the hand-over never stands still. null when not running.
let creep = null;  // { t0 (Date.now() ms), fov0, A, tau }
const creepScale = (c, now) => { const u = Math.max(0, now - c.t0) / c.tau; return 1 + c.A * u * u / (1 + u * u); };
const creepFov = (c, now) => 2 * Math.atan(Math.tan(c.fov0 * Math.PI / 360) / creepScale(c, now)) * 180 / Math.PI;
let frameCount = 0;  // drawn frames (viewerState.frames): lets automated checks see that the loop sleeps
const isolateFloors = params.get('isolate') === '1';
let preparingDetail = !!handoff?.shown && !campusMode && params.has('browse');
function frame(t) {
  rafId = 0;
  if (preparingDetail) return; // keep the carried campus frame until lighting and terrain are ready
  if (creep && !tween) { camera.fov = creepFov(creep, Date.now()); camera.updateProjectionMatrix(); lastMotion = performance.now(); needsRender = true; }
  if (tween) {
    const k = Math.min(1, (t - tween.t0) / tween.dur), e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    camera.position.lerpVectors(tween.p0, tween.p1, e);
    controls.target.lerpVectors(tween.c0, tween.c1, e);
    if (tween.f1 != null) { camera.fov = tween.f0 + (tween.f1 - tween.f0) * e; camera.updateProjectionMatrix(); }
    controls.update();
    lastMotion = performance.now();
    needsRender = true;
    if (k >= 1) tween = null;
  }
  else if (controls.enabled && !walk.active && !plan.on) controls.update();  // damping glide: fires 'change' (-> next frame) until it has settled
  walkBusy = walk.active && walkTick(t);
  if (walkBusy) { needsRender = true; lastMotion = performance.now(); }
  const browseBusy = browse.active && browseTick(t);
  if (browseBusy) { needsRender = true; lastMotion = performance.now(); }
  if (needsRender) {
    needsRender = false;
    frameCount++;
    if (imgUpdate) imgUpdate();
    if (beforeRender) beforeRender();
    if (browse.active && isolateFloors) browseFog();
    else if (campusMode && scene.fog) {
      // Keep a distant overview legible while retaining haze on the horizon.
      const offset = Math.max(0, camera.position.distanceTo(controls.target)-520);
      scene.fog.near = FOG0.near + offset;
      scene.fog.far = FOG0.far + offset;
    }
    const resting = !tween && !walkBusy && !browseBusy && !creep && performance.now() - lastMotion > 140;
    if (aoActive() && resting) {
      try { getComposer().render(); }
      catch (e) { aoFailed = true; console.warn('AO pass failed, falling back to the plain render:', e); renderer.render(scene, activeCam()); }
    } else {
      renderer.render(scene, activeCam());
      if (aoActive()) { clearTimeout(settleT); settleT = setTimeout(requestRender, 170); }  // draw the AO frame once the motion stops
    }
    if (afterRender) afterRender();
    if (gsTick) gsTick();
    if (plan.on) placePlanLabels();
    if (browse.active) placeBrowseLabels();
  }
  if (tween || walkBusy || browseBusy || creep) schedule();  // keep going only while an animation or a held key / glide runs; otherwise the loop sleeps
}
function updateNear() {  // orbit near plane follows the distance: keeps depth precision at 300 m and still allows close views
  if (walk.active) return;
  const n = Math.min(2, Math.max(0.1, camera.position.distanceTo(controls.target) * 0.01));
  if (Math.abs(n - camera.near) > 1e-3) { camera.near = n; camera.updateProjectionMatrix(); }
}
let groundClamp = null;  // set by the terrain code: keeps the orbit camera above the drawn ground
controls.addEventListener('change', () => { lastMotion = performance.now(); if (groundClamp) groundClamp(); updateNear(); requestRender(); });
let userMoved = false, refitFn = null;  // refitFn: re-frames the whole building on resize until the user moves the camera
controls.addEventListener('start', () => { userMoved = true; });
function resize() {
  const w = pane.clientWidth, hgt = pane.clientHeight;
  if (w < 2 || hgt < 2) return;  // zero-size guard (hidden pane, collapsed layout)
  renderer.setPixelRatio(pixelRatio());
  renderer.setSize(w, hgt, false);
  if (composer) { composer.setPixelRatio(pixelRatio()); composer.setSize(w, hgt); }
  camera.aspect = w / hgt;
  camera.updateProjectionMatrix();
  if (plan.on) planFrame(true);
  if (refitFn) refitFn();
  requestRender();
}
new ResizeObserver(resize).observe(pane);
addEventListener('resize', resize);
resize();

function flyTo(eye, target, fov, ms = 650) {
  if (walk.active || plan.on) return;  // the walk camera is driven by walkTick, the plan camera by its own pan / zoom; no orbit tweens
  tween = { t0: performance.now(), dur: ms, p0: camera.position.clone(), p1: eye.clone(), c0: controls.target.clone(), c1: target.clone(), f0: camera.fov, f1: fov ?? null };
  schedule();
}

// ---- data -------------------------------------------------------------------------------------------------
$('loading').querySelector('.msg').textContent = campusMode ? 'Loading campus...' : (handoff && handoff.shown ? 'Opening ' : 'Loading ') + entry.name + '...';
// geographic frame of this scene (context.json origin / rotation + terrain.json y0): converts cameras to and from lat/lon/elevation
const earlyCtxP = entry.context ? fetchJson(rel(entry.context), true).catch(() => null) : Promise.resolve(null);
// campus view: buildings.json "campusGround" / "campusTerrain" (tools/ground_fetch.py --campus, terrain_fetch.py --campus) cover the whole
// lidar campus in the campus_lidar.py frame; they replace the anchor's own ground.json and extend its terrain.json. Building pages keep theirs.
// "campusDetailGround" (tools/campus_detail.py: the same OSM keys plus barriers, labels, points, more area kinds, ±760 m) is preferred in the
// campus view and also on the building pages, which all lie well inside it (the same drawn ground before and after entering a building);
// fallbacks: campusGround (campus view), then the building's own ground.json.
const campusGroundUrl = campusMode && registry.campusGround ? new URL(registry.campusGround, registryUrl).href : null;
const detailGroundUrl = registry.campusDetailGround ? new URL(registry.campusDetailGround, registryUrl).href : null;
const ownGroundUrl = () => rel(typeof entry.ground === 'string' ? entry.ground : 'ground.json');
const groundP = entry.ground === false ? Promise.resolve(null) : (async () => {  // first usable file of the list
  for (const u of [detailGroundUrl, campusGroundUrl, 'own'].filter(Boolean)) {
    const g = await fetchJson(u === 'own' ? ownGroundUrl() : u, true).catch(() => null);  // tools/ground_fetch.py
    if (g && (g.areas || g.roads)) return g;
  }
  return null;
})();
const earlyTjP = entry.terrain === false ? Promise.resolve(null) : fetchJson(rel(typeof entry.terrain === 'string' ? entry.terrain : 'terrain.json'), true).catch(() => null);
const dracoLoader = new DRACOLoader().setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.169.0/examples/jsm/libs/draco/gltf/');
const shellLoader = () => new GLTFLoader().setDRACOLoader(dracoLoader);  // only Draco-compressed shells (Grimes) fetch the decoder
let glbBytes = 0, glbTotalBad = false;
const gltfP = new GLTFLoader().loadAsync(rel(mainGlb), ev => {  // started now: the GLB downloads while the JSON is parsed
  glbBytes = ev.loaded;
  // GitHub Pages gzips responses: ev.total is the compressed Content-Length while ev.loaded counts
  // decoded bytes, so loaded can pass total. Only show "x / y" while it is a true fraction.
  if (ev.total > 0 && ev.loaded > ev.total) glbTotalBad = true;  // once wrong, stay with the plain count
  const known = ev.total > 0 && !glbTotalBad;
  $('bar').style.width = known ? (100 * ev.loaded / ev.total).toFixed(1) + '%' : (ev.total ? '100%' : $('bar').style.width);
  $('loadSub').textContent = known ? `${fmtMB(ev.loaded)} / ${fmtMB(ev.total)} MB` : `${fmtMB(ev.loaded)} MB`;
});
gltfP.catch(() => {});  // handled below
let sidecar, config;
try {
  sidecar = await fetchJson(rel(entry.sidecar));
  config = (await fetchJson(rel(entry.config || 'model-config.json'), true)) || (sidecar.meta && sidecar.meta.config) || {};
} catch (e) { loadError('Cannot read model data: ' + e.message); throw e; }
const [earlyCtx, earlyTj] = await Promise.all([earlyCtxP, earlyTjP]);
const geo = earlyCtx && earlyCtx.origin ? { origin: earlyCtx.origin, rot: (earlyCtx.rotationDeg || 0) * Math.PI / 180, y0: y0Of(earlyTj) ?? 0, y0Known: y0Of(earlyTj) != null } : null;
const parseCam = s => { if (!s) return null; const v = String(s).split(',').map(Number); return v.length === 7 && v.every(Number.isFinite) ? v : null; };
const fmtCam = g => g.map((v, i) => (i === 2 || i === 5 || i === 6 ? v.toFixed(2) : v.toFixed(7))).join(',');
function geoToScene(lat, lon, elev) { const [x, z] = llToSceneOf(geo.origin, geo.rot, lat, lon); return new THREE.Vector3(x, elev - geo.y0, z); }
function sceneToGeo(v) { const [la, lo] = sceneToLLOf(geo.origin, geo.rot, v.x, v.z); return [la, lo, v.y + geo.y0]; }
function camToGeo() {  // [eyeLat, eyeLon, eyeElev, targetLat, targetLon, targetElev, fov]; the orbit camera (the one saved before walking)
  if (!geo) return null;
  const s = walk.active && walk.saved;
  return [...sceneToGeo(s ? s.pos : camera.position), ...sceneToGeo(s ? s.target : controls.target), s ? s.fov : camera.fov];
}
function applyGeoCam(g) {
  camera.position.copy(geoToScene(g[0], g[1], g[2]));
  controls.target.copy(geoToScene(g[3], g[4], g[5]));
  camera.fov = g[6]; camera.updateProjectionMatrix();
  controls.update();
  requestRender();
}
const stCam = history.state && Array.isArray(history.state.cam) && history.state.cam.length === 7 ? history.state.cam : null;
const urlCam = parseCam(params.get('cam'));
const flyBack = campusMode && history.state && Array.isArray(history.state.flyFrom) && history.state.flyFrom.length === 7 ? history.state.flyFrom : null;
const incomingCam = (flyBack && stCam && backRec ? backRec.cam : null) || stCam || urlCam;
const fitAfterArrival = !stCam && !!urlCam && params.get('fit') === '1';  // top-bar switch: same view first, then fly to the default framing
let camRestored = false;
if (incomingCam && geo) { applyGeoCam(incomingCam); camRestored = true; }
if (handoff && handoff.creep && camRestored && !campusMode) {  // entered from the campus view: continue its slow zoom until the hand-over
  creep = handoff.creep;
  camera.fov = creepFov(creep, Date.now()); camera.updateProjectionMatrix();
  controls.enabled = false;  // the view is under the carried picture until then
}
else if (incomingCam) console.info('camera in the URL ignored: this building has no context.json (no geographic frame)');
const elements = sidecar.elements, meta = sidecar.meta || {};
const extMeta = meta.exterior || {};
const EXTERIOR = new Set([...EXTERIOR_BASE, ...(extMeta.classes || [])]);

const gltf = await gltfP.catch(e => { loadError('Cannot load model: ' + e.message); throw e; });
$('loadSub').textContent = `${fmtMB(glbBytes)} MB loaded, building scene...`;
await new Promise(r => setTimeout(r, 0));  // let the status paint before the synchronous scene pass
scene.add(gltf.scene);

// GLTFLoader may rewrite node names (original in userData.name); a multi-primitive node becomes a Group whose
// child meshes carry derived names, so climb to the first ancestor whose original name is an element id.
const idOf = o => {
  for (let n = o; n; n = n.parent) {
    const name = (n.userData && n.userData.name) || n.name;
    if (elements[name]) return name;
  }
  return null;
};

const records = [];                 // {mesh, id, cls, floor, ext}
const elementMeshes = new Map();    // id -> meshes
let meshCount = 0, matched = 0;
const materials = new Set();
gltf.scene.traverse(o => {
  if (!o.isMesh) return;
  meshCount++;
  const id = idOf(o), el = id && elements[id];
  if (!el || NON_GEOMETRY.has(el.class)) return;  // a mesh that only resolves to a storey/building group counts as unmatched
  matched++;
  const ext = EXTERIOR.has(el.class);
  const rec = { mesh: o, id, cls: el.class, floor: el.floor ?? null, ext };
  records.push(rec);
  if (!elementMeshes.has(id)) elementMeshes.set(id, []);
  elementMeshes.get(id).push(o);
  (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => materials.add(m));
  o.receiveShadow = true;
  o.castShadow = ext;  // interior elements start casting only when the shell is off / a floor is soloed (see updateShadowCasters)
  if (ext) {
    // Materials come from the GLB and are kept as authored; only glass gets a stronger reflection by name.
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m || m.userData.tuned) continue;
      m.userData.tuned = true;
      if (m.map) m.map.anisotropy = renderer.capabilities.getMaxAnisotropy();
      if (/glass|glaz/i.test(m.name || '') || el.class === 'facade-glass' || el.class === 'facade-glass-inferred') {
        m.envMapIntensity = Math.max(m.envMapIntensity ?? 1, 1.6);
        if (m.roughness != null && m.roughness > 0.15) m.roughness = 0.1;
      }
    }
  }
});
gltf.scene.updateMatrixWorld(true);
gltf.scene.traverse(o => { o.matrixAutoUpdate = false; });  // static scene: no per-frame matrix work

for (const m of materials) { m.polygonOffset = true; m.polygonOffsetFactor = 1; m.polygonOffsetUnits = 1; }  // faces sit slightly behind the edge lines

const box = new THREE.Box3().setFromObject(gltf.scene), bbox0 = box;
const size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
const groundY = extMeta.groundYM != null ? extMeta.groundYM : box.min.y;
const ground = new THREE.Mesh(new THREE.CircleGeometry(400, 64), new THREE.MeshStandardMaterial({ color: 0x1c2533, roughness: 1 }));
ground.rotation.x = -Math.PI / 2;
ground.position.set(0, groundY - 0.03, 0);
ground.receiveShadow = true;
scene.add(ground);

let terrainLow = null;  // set by the terrain code: ground height lookup while terrain is on (lets the shadow box reach the lowest ground nearby)
// Sun shadow camera fitted to the model bounds (plus a margin so close neighbours still shade the building): an orthographic box
// in light space around the eight corners, so the whole building gets the full shadow-map resolution.
let shadowFocus = null;  // campus view: a box around all buildings instead of the anchor's own bounds
function fitShadow(pad = 35) {
  const box = shadowFocus || bbox0, centre = box.getCenter(new THREE.Vector3());
  sun.target.position.copy(centre);
  sun.position.copy(centre).addScaledVector(SUN_DIR, 400);
  sun.target.updateMatrixWorld(); sun.updateMatrixWorld();
  const cam = sun.shadow.camera;
  cam.position.copy(sun.position); cam.lookAt(centre); cam.updateMatrixWorld();
  const inv = cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
  const lo = new THREE.Vector3(Infinity, Infinity, Infinity), hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity), v = new THREE.Vector3();
  let yLo = groundY - 2;  // with terrain on, the lowest ground within the margin sets the bottom of the shadow box
  if (terrainLow) for (let x = box.min.x - pad; x <= box.max.x + pad; x += 4) for (let z = box.min.z - pad; z <= box.max.z + pad; z += 4) yLo = Math.min(yLo, terrainLow(x, z) - 1);
  for (let i = 0; i < 8; i++) {
    v.set(i & 1 ? box.max.x + pad : box.min.x - pad, i & 2 ? box.max.y + 5 : yLo, i & 4 ? box.max.z + pad : box.min.z - pad).applyMatrix4(inv);
    lo.min(v); hi.max(v);
  }
  Object.assign(cam, { left: lo.x, right: hi.x, bottom: lo.y, top: hi.y, near: Math.max(0.5, -hi.z - 20), far: -lo.z + 20 });
  cam.updateProjectionMatrix();
  shadowDirty();
}
fitShadow();

// ---- surroundings: terrain, satellite ground, sky, neighbouring buildings ----------------------------------------
// Keyless version. Imagery: Esri World Imagery tiles are fetched at runtime and each tile is placed from its own corner coordinates
// through work/<id>/model/context.json (origin lat/lon of model (0,0) + rotation, from tools/context_fetch.py). Layers z17 / z18 / z19
// (Vantor, 0.34 m, 2026) and z21 near the building (UC Berkeley 2016 orthophoto, 6 cm; z20 is skipped: it is another Vantor capture at
// 0.31 m with no extra detail, and z22 is z21 upsampled; checked against the service's own resolution metadata layers).
// Terrain: work/<id>/model/terrain.json + terrain.bin (tools/terrain_fetch.py, USGS 3DEP lidar bare earth, 1 m, NAVD88). When present,
// every imagery tile is a grid mesh that follows the terrain, neighbour masses stand on it, and the terrain is cut under the building's
// own footprint; the elevation of model y = 0 is an estimate stored in terrain.json (placement.y0M, or manualOverrideM when set).
// Without terrain.json the ground is the old flat plane. Neighbours are OSM footprints extruded to OSM height / levels (3.5 m per level)
// or 10 m, drawn as light masses with a roof tone and a faint storey-band hint.
//
// FUTURE HOOK (not active): Google Photorealistic 3D Tiles. When buildings.json gets a `tilesKey` for a building, the 3DTilesRendererJS
// library (NASA-AMMOS/3DTilesRendererJS, GoogleCloudAuth + GLTF plugins, root https://tile.googleapis.com/v1/3dtiles/root.json?key=...)
// would be placed with the same origin / rotation as below, the Esri tiles, terrain and neighbour masses would be hidden, and the
// attribution text would switch to Google's. Not implemented and no dependency is loaded; with a key present we only log a note.
// What the owner would have to do (none of it is done here, no key exists):
//   1. In Google Cloud Console create (or pick) a project with billing enabled and enable the "Map Tiles API"
//      (Maps Platform > APIs & Services > Library > Map Tiles API). That one API serves the Photorealistic 3D Tiles root.json.
//   2. Create an API key (APIs & Services > Credentials). Restrict it: "API restrictions" = Map Tiles API only, and "Application
//      restrictions" = HTTP referrers (web sites) listing only the sites that host this viewer (for local use
//      http://localhost:8796/* and the published origin). An unrestricted key in a static page can be copied and billed.
//   3. Put it in buildings.json as "tilesKey" for that building, and show Google's attribution (the tiles' copyright strings from the
//      glTF asset, plus the Google logo) whenever the tiles are drawn; Google's terms forbid caching or removing it.
//   4. Add the loader (3DTilesRendererJS) and hide the Esri tiles / terrain / masses while the Google tiles are on.
// Ground style: 'map' (default) or 'photo'. Two tile sources, chosen with the left-panel switch, ?ground=map|photo, remembered in localStorage.
// Map: the CARTO basemaps (voyager_nolabels, keyless before) now answer every tile with a 256 px "API KEY REQUIRED" placeholder, so the map
// ground is Esri's own keyless street tiles: World_Topo_Map (pale lilac ground, grey building footprints, green parks) from z18 to z19, the
// last zoom it really serves here (z20+ returns a "map data not yet available" tile), and Canvas/World_Light_Gray_Base (no labels at all, but
// only up to z16) for the wide ring. The labelled Topo / Street tiles at z17 and below print street names on the ground, so they are not used.
// Photo: Esri World Imagery as before.
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
const esriUrl = svc => (z, x, y) => `${ESRI}${svc}/MapServer/tile/${z}/${y}/${x}`;
const GROUND_STYLES = {
  photo: { label: 'Photo', fineZ: 21, gain: 1.12, calm: true, base: 0x7e8776, apronTint: [0.50, 0.53, 0.46], far: 0x7e8776,
    layers: isPhone ? [{ z: 17, r: 330 }, { z: 18, r: 170 }, { z: 19, r: 85 }, { z: 21, r: 45 }] : [{ z: 17, r: 450 }, { z: 18, r: 230 }, { z: 19, r: 115 }, { z: 21, r: 100 }],
    url: esriUrl('World_Imagery') },
  map: { label: 'Map', fineZ: 99, gain: 1.0, calm: false, base: 0xe3dfd6, apronTint: [0.89, 0.875, 0.84], far: 0xe3dfd6,
    layers: params.get('mapdetail') === '1' ? [{ z: 16, r: isPhone ? 700 : 1000, u: 'gray' }, { z: 19, r: isPhone ? 140 : 230, u: 'topo' }]  // &mapdetail=1: sharp Topo near, but street names are baked in
      : [{ z: 16, r: isPhone ? 700 : 1000, u: 'gray' }],
    urls: { gray: esriUrl('Canvas/World_Light_Gray_Base'), topo: esriUrl('World_Topo_Map') } }
};
const groundKey = 'viewer.groundStyle';
const normGround = v => (v === 'photo' || v === 'map' ? v : null);
function initialGround() {
  const q = normGround(params.get('ground'));
  let saved = null;
  try { saved = normGround(localStorage.getItem(groundKey)); if (q) localStorage.setItem(groundKey, q); } catch (e) { /* storage blocked */ }
  return q || saved || 'map';
}
let TILE_LAYERS = [], TILE_URL = null, FINE_Z = 21, TILE_GAIN = 1.12, GROUND = GROUND_STYLES.map;
function applyGroundConfig(style) {
  GROUND = GROUND_STYLES[style];
  TILE_LAYERS = GROUND.layers.map(L => ({ ...L }));
  if (campusMode) for (const L of TILE_LAYERS) if (L.z >= 19 && L.r < 400) L.r = Math.round(L.r * 1.6);  // the campus spans ~250 m: finer layers reach every building
  if (campusMode && registry.campusTerrain) {  // the coarse rings cover the campus terrain (about 1.4 km square) to its corners
    for (const L of TILE_LAYERS) if (L.z <= 17) L.r = Math.max(L.r, isPhone ? 560 : 660);
    if (!TILE_LAYERS.some(L => L.z <= 16)) TILE_LAYERS.unshift({ z: 16, r: 1000, u: TILE_LAYERS[0].u });
  }
  TILE_URL = (z, x, y, L) => (GROUND.url || GROUND.urls[L.u])(z, x, y);
  FINE_Z = GROUND.fineZ; TILE_GAIN = GROUND.gain;
}
const TILE_SPACING = { 16: 14, 17: 8, 18: 5, 19: 3, 20: 2.5, 21: 1.5 };  // terrain mesh spacing per tile layer, metres (x1.8 on phones)
const TILE_LIFT = { 16: 0, 17: 0, 18: 0.015, 19: 0.03, 20: 0.045, 21: 0.06 };  // finer layers ride a few cm higher so the polygon offset never loses a tie on slopes
const FEATHER_START = 0.78;  // the finest layer fades out over the last 22 % of its radius onto the layer below
const FOG = new THREE.Fog(0xc9d8e8, 350, 2200), FOG0 = { near: FOG.near, far: FOG.far };
const ctx = { available: false, data: null, on: true, autoOff: false, prev: true, started: false, tilesTotal: 0, tilesLoaded: 0, tilesFailed: 0,
  neighbours: 0, group: new THREE.Group(), tileGroup: new THREE.Group(), dyn: new THREE.Group(), centre: new THREE.Vector2(), rot: 0, loaded: [], groundStyle: 'map', gen: 0 };
ctx.groundStyle = initialGround();
applyGroundConfig(ctx.groundStyle);
ctx.group.add(ctx.tileGroup, ctx.dyn);
ctx.group.visible = false;
scene.add(ctx.group);
// construction zones (OpenStreetMap, refreshed after the page has opened; see czStart): declared here because the ground drawing and the
// hover code read it
const cz = { on: true, status: 'not started', source: null, checkedAt: null, zones: [], lines: [], buildings: new Set(), tinted: 0, req: null, group: new THREE.Group(), labels: [] };
cz.group.name = 'construction-outlines';
ctx.group.add(cz.group);
// terrain state: h = scene-y heights (elevation - y0) on the file's grid, row-major, rows z increasing
const terr = { available: false, on: false, data: null, nx: 0, nz: 0, x0: 0, z0: 0, sp: 1, h: null, y0: 0, y0src: '', footprint: null, fpBox: null,
  cutY: 0, minY: 0, maxY: 0, sitePrev: null };
const imgU = { uPx: { value: 900 }, uStyle: { value: 1 } };  // shared uniforms of the imagery shader (pixels per metre at distance 1, calm-ground blend on/off)
imgUpdate = () => { imgU.uPx.value = renderer.domElement.height / (2 * Math.tan(camera.fov * Math.PI / 360)); };
function mdeg(lat) { const r = lat * Math.PI / 180; return [111132.92 - 559.82 * Math.cos(2 * r) + 1.175 * Math.cos(4 * r), 111412.84 * Math.cos(r) - 93.5 * Math.cos(3 * r)]; }
function llToSceneOf(o, th, lat, lon) {  // same transform as context_fetch.py (model x = east of the survey grid, scene z = -north)
  const [mlat, mlon] = mdeg(o.lat), e = (lon - o.lon) * mlon, n = (lat - o.lat) * mlat;
  const x = e * Math.cos(th) + n * Math.sin(th), y = -e * Math.sin(th) + n * Math.cos(th);
  return [x, -y];
}
function sceneToLLOf(o, th, x, z) {
  const [mlat, mlon] = mdeg(o.lat), y = -z;
  const e = x * Math.cos(th) - y * Math.sin(th), n = x * Math.sin(th) + y * Math.cos(th);
  return [o.lat + n / mlat, o.lon + e / mlon];
}
const llToScene = (lat, lon) => llToSceneOf(ctx.data.origin, ctx.rot, lat, lon);
const sceneToLL = (x, z) => sceneToLLOf(ctx.data.origin, ctx.rot, x, z);
const tileLon = (x, z) => x / 2 ** z * 360 - 180;
const tileLat = (y, z) => { const n = Math.PI - 2 * Math.PI * y / 2 ** z; return 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))); };
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---- terrain model: height lookups -------------------------------------------------------------------------
function terrRaw(x, z) {  // bare-earth height (scene y), bilinear; clamps at the grid edge
  const n = terr.nx, fx = (x - terr.x0) / terr.sp, fz = (z - terr.z0) / terr.sp;
  const i0 = Math.max(0, Math.min(n - 2, Math.floor(fx))), j0 = Math.max(0, Math.min(terr.nz - 2, Math.floor(fz)));
  const tx = Math.min(1, Math.max(0, fx - i0)), tz = Math.min(1, Math.max(0, fz - j0)), H = terr.h, a = j0 * n + i0;
  return H[a] * (1 - tx) * (1 - tz) + H[a + 1] * tx * (1 - tz) + H[a + n] * (1 - tx) * tz + H[a + n + 1] * tx * tz;
}
function inRing(x, z, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c;
  }
  return c;
}
const terrSurf = terrRaw;  // ground surface as drawn. The building's own footprint is not lowered here: it is cut out per pixel (holeCut)
// Footprint hole: the ground meshes (imagery tiles, plain base, shadow receiver) discard the pixels that lie inside the building's own
// footprint, read from a small mask texture. A per-vertex cut followed the mesh grid and left a sawtooth edge along the walls.
const HOLE_INSET = 0.3;  // metres the hole stays inside the footprint, so the ground runs into the wall instead of stopping short of it
const holeU = { uHole: { value: null }, uHoleBox: { value: new THREE.Vector4(0, 0, 0, 0) } };
function buildHoleMask() {
  const fp = terr.footprint, b = terr.fpBox;
  if (!fp || !b) return;
  const pad = 2, x0 = b[0] - pad, z0 = b[2] - pad, w = b[1] - b[0] + 2 * pad, h = b[3] - b[2] + 2 * pad;
  const ppm = Math.min(10, 2048 / Math.max(w, h));  // 10 px per metre, fewer for a footprint longer than 205 m
  const cv = document.createElement('canvas');
  cv.width = Math.ceil(w * ppm); cv.height = Math.ceil(h * ppm);
  const c = cv.getContext('2d');
  c.fillStyle = '#000'; c.fillRect(0, 0, cv.width, cv.height);
  c.beginPath();
  fp.forEach(([x, z], i) => { const px = (x - x0) * ppm, py = (z - z0) * ppm; if (i) c.lineTo(px, py); else c.moveTo(px, py); });
  c.closePath();
  c.fillStyle = '#fff'; c.fill();
  c.strokeStyle = '#000'; c.lineWidth = 2 * HOLE_INSET * ppm; c.lineJoin = 'miter'; c.stroke();  // black outline = inset
  const tex = new THREE.CanvasTexture(cv);
  tex.flipY = false; tex.generateMipmaps = false; tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.colorSpace = THREE.NoColorSpace;
  holeU.uHole.value = tex;
  holeU.uHoleBox.value.set(x0, z0, 1 / (cv.width / ppm), 1 / (cv.height / ppm));
}
const holeActive = () => terr.on && !!holeU.uHole.value;
function holeCut(sh) {  // call inside onBeforeCompile of a ground material whose mesh has an identity matrix (position = scene metres)
  if (!holeActive()) return;
  sh.uniforms.uHole = holeU.uHole; sh.uniforms.uHoleBox = holeU.uHoleBox;
  sh.vertexShader = 'varying vec2 vHoleXZ;\n' + sh.vertexShader.replace('void main() {', 'void main() {\n  vHoleXZ = position.xz;');
  sh.fragmentShader = 'varying vec2 vHoleXZ;\nuniform sampler2D uHole;\nuniform vec4 uHoleBox;\n' + sh.fragmentShader.replace('void main() {',
    'void main() {\n  vec2 hUv = (vHoleXZ - uHoleBox.xy) * uHoleBox.zw;\n  if (hUv.x > 0.0 && hUv.x < 1.0 && hUv.y > 0.0 && hUv.y < 1.0 && texture2D(uHole, hUv).r > 0.5) discard;');
}
function holeMaterial(mat, key) {  // a stock material with the footprint hole
  mat.onBeforeCompile = holeCut;
  mat.customProgramCacheKey = () => key + (holeActive() ? '-hole' : '');
  return mat;
}
terrainLow = (x, z) => (terr.on ? terrRaw(x, z) : Infinity);
groundClamp = () => {
  if (!terr.on || !ctx.available || !ctx.on || walk.active) return;
  const y = terrSurf(camera.position.x, camera.position.z) + 0.6;
  if (camera.position.y < y) camera.position.y = y;
};
const nearFootprint = (xs, zs, m) => terr.fpBox && Math.max(...xs) > terr.fpBox[0] - m && Math.min(...xs) < terr.fpBox[1] + m && Math.max(...zs) > terr.fpBox[2] - m && Math.min(...zs) < terr.fpBox[3] + m;
const groundAt = (x, z) => (terr.on ? terrSurf(x, z) : groundY);
function groundToScene(g, cd) {  // campus-ground.json (campus_lidar.py frame) -> this scene, in place; affine at this scale
  const th0 = (g.rotationDeg || 0) * Math.PI / 180, th = (cd.rotationDeg || 0) * Math.PI / 180;
  const f = (x, z) => { const [la, lo] = sceneToLLOf(g.origin, th0, x, z); return llToSceneOf(cd.origin, th, la, lo); };
  const o = f(0, 0), ex = f(100, 0), ez = f(0, 100), a = (ex[0] - o[0]) / 100, b = (ez[0] - o[0]) / 100, c = (ex[1] - o[1]) / 100, d = (ez[1] - o[1]) / 100;
  const m = p => { const x = p[0], z = p[1]; p[0] = a * x + b * z + o[0]; p[1] = c * x + d * z + o[1]; };
  for (const e of [...(g.roads || []), ...(g.paths || []), ...(g.waterways || []), ...(g.barriers || [])]) e.p.forEach(m);
  for (const ar of g.areas || []) for (const r of ar.r) r.forEach(m);
  for (const t of g.trees || []) m(t);
  const q = [0, 0];
  for (const L of g.labels || []) { q[0] = L.x; q[1] = L.z; m(q); L.x = q[0]; L.z = q[1]; }
  for (const arr of Object.values(g.points || {})) for (let i = 0; i + 1 < arr.length; i += 2) { q[0] = arr[i]; q[1] = arr[i + 1]; m(q); arr[i] = q[0]; arr[i + 1] = q[1]; }
  g.inScene = true;
}
const isCampusGround = g => !!(g && g.origin && (g.building === 'campus' || /^campus/.test(g.kind || '')));  // campus_lidar.py frame: needs groundToScene
const CAMPUS_BLEND_M = 40;  // the anchor's 1 m grid fades into the campus grid over this many metres inside its edge
async function campusTerrain(A, HA, y0) {  // one grid in the anchor's scene frame at the anchor spacing: anchor heights inside, campus outside
  const url = new URL(registry.campusTerrain, registryUrl).href, cj = await fetchJson(url, true);
  if (!cj || !cj.grid || !cj.origin) return null;
  const cg = cj.grid, cS = cg.spacingM, r = await fetch(new URL(cg.file || 'campus-terrain.bin', url).href);
  if (!r.ok) return null;
  const dv = new DataView(await r.arrayBuffer()), cn = cg.nx * cg.nz;
  if (dv.byteLength !== cn * 2) { console.warn('campus-terrain.bin has the wrong size'); return null; }
  const CH = new Float32Array(cn), k = (cg.zMax - cg.zMin) / 65535;
  for (let i = 0; i < cn; i++) CH[i] = cg.zMin + dv.getUint16(i * 2, true) * k - y0;
  // campus frame <-> anchor scene: affine at this scale (as for the lidar buildings)
  const th = (earlyCtx.rotationDeg || 0) * Math.PI / 180, toScene = (x, z) => { const [la, lo] = sceneToLLOf(cj.origin, (cj.rotationDeg || 0) * Math.PI / 180, x, z); return llToSceneOf(earlyCtx.origin, th, la, lo); };
  const toCampus = (x, z) => { const [la, lo] = sceneToLLOf(earlyCtx.origin, th, x, z); return llToSceneOf(cj.origin, (cj.rotationDeg || 0) * Math.PI / 180, la, lo); };
  const o = toCampus(0, 0), ex = toCampus(100, 0), ez = toCampus(0, 100);
  const a = (ex[0] - o[0]) / 100, b = (ez[0] - o[0]) / 100, c = (ex[1] - o[1]) / 100, d = (ez[1] - o[1]) / 100;
  // the largest axis-aligned box of the anchor frame inside the campus square (the frames differ by the anchor's rotation)
  const cx1 = cg.x0 + (cg.nx - 1) * cS, cz1 = cg.z0 + (cg.nz - 1) * cS, cs = [[cg.x0, cg.z0], [cx1, cg.z0], [cg.x0, cz1], [cx1, cz1]].map(([x, z]) => toScene(x, z));
  const sx = [cs[0][0], cs[2][0]], ex1 = [cs[1][0], cs[3][0]], sz = [cs[0][1], cs[1][1]], ez1 = [cs[2][1], cs[3][1]];
  const sp = A.sp, X0 = Math.ceil(Math.max(...sx) / sp) * sp, X1 = Math.floor(Math.min(...ex1) / sp) * sp, Z0 = Math.ceil(Math.max(...sz) / sp) * sp, Z1 = Math.floor(Math.min(...ez1) / sp) * sp;
  const nx = Math.round((X1 - X0) / sp) + 1, nz = Math.round((Z1 - Z0) / sp) + 1, H = new Float32Array(nx * nz);
  const ax1 = A.x0 + (A.nx - 1) * A.sp, az1 = A.z0 + (A.nz - 1) * A.sp;
  let lo = Infinity, hi = -Infinity;
  for (let j = 0; j < nz; j++) {
    const z = Z0 + j * sp;
    for (let i = 0; i < nx; i++) {
      const x = X0 + i * sp, u = a * x + b * z + o[0], w = c * x + d * z + o[1];
      const fx = (u - cg.x0) / cS, fz = (w - cg.z0) / cS, i0 = Math.max(0, Math.min(cg.nx - 2, Math.floor(fx))), j0 = Math.max(0, Math.min(cg.nz - 2, Math.floor(fz)));
      const tx = Math.min(1, Math.max(0, fx - i0)), tz = Math.min(1, Math.max(0, fz - j0)), q = j0 * cg.nx + i0;
      let v = CH[q] * (1 - tx) * (1 - tz) + CH[q + 1] * tx * (1 - tz) + CH[q + cg.nx] * (1 - tx) * tz + CH[q + cg.nx + 1] * tx * tz;
      const e = Math.min(x - A.x0, ax1 - x, z - A.z0, az1 - z);  // distance inside the anchor grid edge
      if (e > 0) {
        const ai = Math.min(A.nx - 1, Math.round((x - A.x0) / A.sp)), aj = Math.min(A.nz - 1, Math.round((z - A.z0) / A.sp)), t = sstep(0, CAMPUS_BLEND_M, e);
        v = v + (HA[aj * A.nx + ai] - v) * t;
      }
      H[j * nx + i] = v; if (v < lo) lo = v; if (v > hi) hi = v;
    }
  }
  terr.campus = { url, nx, nz, sp, box: [X0, X1, Z0, Z1], blendM: CAMPUS_BLEND_M, source: cj.source && cj.source.dataset };
  return { G: { nx, nz, x0: X0, z0: Z0, sp }, H, lo, hi };
}
async function loadTerrain() {  // terrain.json + terrain.bin from tools/terrain_fetch.py; the viewer works without them (flat ground)
  if (entry.terrain === false) return;
  const url = rel(typeof entry.terrain === 'string' ? entry.terrain : 'terrain.json');
  const tj = await fetchJson(url, true);
  if (!tj || !tj.grid || !tj.grid.nx) return;
  const g = tj.grid, p = tj.placement || {};
  const y0 = Number.isFinite(p.manualOverrideM) ? p.manualOverrideM : p.y0M;
  if (!Number.isFinite(y0)) { console.warn('terrain.json has no placement.y0M; terrain not used'); return; }
  const r = await fetch(new URL(g.file || 'terrain.bin', url).href);
  if (!r.ok) { console.warn('terrain.bin not found; terrain not used'); return; }
  const dv = new DataView(await r.arrayBuffer());
  const n = g.nx * g.nz;
  if (dv.byteLength !== n * 2) { console.warn('terrain.bin has the wrong size; terrain not used'); return; }
  const H = new Float32Array(n), k = (g.zMax - g.zMin) / 65535;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) { const v = g.zMin + dv.getUint16(i * 2, true) * k - y0; H[i] = v; if (v < lo) lo = v; if (v > hi) hi = v; }
  let G = { nx: g.nx, nz: g.nz, x0: g.x0, z0: g.z0, sp: g.spacingM }, Hc = H;
  if (campusMode && registry.campusTerrain && earlyCtx) {  // campus view: the anchor's grid inside, the coarser campus grid around it
    try { const c = await campusTerrain(G, H, y0); if (c) { G = c.G; Hc = c.H; lo = Math.min(lo, c.lo); hi = Math.max(hi, c.hi); } }
    catch (e) { console.warn('campus terrain not usable:', e); }
  }
  {  // lidar bare earth is lumpy by a few decimetres on paving; one gentle [1 2 1] pass each way calms the drawn surface (placement used the raw grid)
    const H = Hc, n = G.nx * G.nz, T = new Float32Array(n), nx = G.nx, nz = G.nz;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const a = j * nx + i; T[a] = (H[j * nx + Math.max(0, i - 1)] + 2 * H[a] + H[j * nx + Math.min(nx - 1, i + 1)]) / 4; }
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const a = j * nx + i; H[a] = (T[Math.max(0, j - 1) * nx + i] + 2 * T[a] + T[Math.min(nz - 1, j + 1) * nx + i]) / 4; }
  }
  Object.assign(terr, { available: true, data: tj, nx: G.nx, nz: G.nz, x0: G.x0, z0: G.z0, sp: G.sp, h: Hc, y0, minY: lo, maxY: hi,
    y0src: Number.isFinite(p.manualOverrideM) ? 'manual override' : 'estimate (' + (p.status || 'not surveyed') + ')' });
  const fp = tj.footprint;
  if (Array.isArray(fp) && fp.length > 2) {
    terr.footprint = fp;
    terr.fpBox = [Math.min(...fp.map(q => q[0])), Math.max(...fp.map(q => q[0])), Math.min(...fp.map(q => q[1])), Math.max(...fp.map(q => q[1]))];
  }
  terr.on = true;
  buildHoleMask();
}

// ---- imagery tiles -----------------------------------------------------------------------------------------
function tilesToLoad() {  // coarse tiles are skipped where finer tiles already cover them
  if (drawing()) { groundPrepare(); return patchesToLoad(); }
  const [clat, clon] = sceneToLL(ctx.centre.x, ctx.centre.y);
  const out = [];
  let finer = new Set();
  for (const L of [...TILE_LAYERS].sort((a, b) => b.z - a.z)) {
    const n = 2 ** L.z, [mlat, mlon] = mdeg(clat);
    const x0 = Math.floor((clon - L.r / mlon + 180) / 360 * n), x1 = Math.floor((clon + L.r / mlon + 180) / 360 * n);
    const ty = lat => Math.floor((1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * n);
    const y0 = ty(clat + L.r / mlat), y1 = ty(clat - L.r / mlat);
    const here = new Set();
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const cx = (tileLon(x, L.z) + tileLon(x + 1, L.z)) / 2, cy = (tileLat(y, L.z) + tileLat(y + 1, L.z)) / 2;
      const d = Math.hypot((cx - clon) * mlon, (cy - clat) * mlat), half = 156543.03 * Math.cos(clat * Math.PI / 180) / n * 128;
      if (d > L.r + half * 0.4) continue;
      const covered = finer.has(`${2 * x},${2 * y}`) && finer.has(`${2 * x + 1},${2 * y}`) && finer.has(`${2 * x},${2 * y + 1}`) && finer.has(`${2 * x + 1},${2 * y + 1}`);
      here.add(`${x},${y}`);
      if (!covered) out.push({ z: L.z, x, y, d, layer: L.z, r: L.r, u: L.u });
    }
    finer = here;
  }
  return out.sort((a, b) => a.d - b.d);
}
function tileGeometry(t) {  // one imagery tile as a grid draped on the terrain (a single quad on the flat ground)
  const P = t.patch;  // a self-drawn ground patch: scene-metre square, canvas with pad metres around it
  const corner = P ? [[P.x0, P.z0], [P.x0 + P.s, P.z0], [P.x0, P.z0 + P.s], [P.x0 + P.s, P.z0 + P.s]]
    : [[t.x, t.y], [t.x + 1, t.y], [t.x, t.y + 1], [t.x + 1, t.y + 1]].map(([tx, ty]) => llToScene(tileLat(ty, t.z), tileLon(tx, t.z)));  // NW NE SW SE
  const sizeM = Math.hypot(corner[1][0] - corner[0][0], corner[1][1] - corner[0][1]);
  const pu = P ? P.pad / (P.s + 2 * P.pad) : 0;
  const fine = t.z >= FINE_Z;
  let seg = 1;
  if (terr.on) {
    let sp = (terr.campus && t.z <= 16 ? 8 : TILE_SPACING[t.z] || 6) * (isPhone ? 1.8 : 1);  // campus: z16 reaches the hills, where 14 m facets dip under the base
    if ((fine || (!GROUND.calm && t.z >= 19)) && nearFootprint(corner.map(c => c[0]), corner.map(c => c[1]), 12)) sp = isPhone ? 1 : 0.5;  // fine mesh where the footprint cut meets the ground
    seg = Math.max(2, Math.min(64, Math.ceil(sizeM / sp)));
  }
  if (fine) seg = Math.max(seg, 8);  // vertex alpha needs vertices to fade over
  const n = seg + 1, pos = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2), nor = new Float32Array(n * n * 3);
  const col = fine ? new Float32Array(n * n * 4) : null, lift = terr.on ? (TILE_LIFT[t.z] || 0) : 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = i / seg, v = j / seg, k = j * n + i;
    let x = (1 - v) * ((1 - u) * corner[0][0] + u * corner[1][0]) + v * ((1 - u) * corner[2][0] + u * corner[3][0]);
    let z = (1 - v) * ((1 - u) * corner[0][1] + u * corner[1][1]) + v * ((1 - u) * corner[2][1] + u * corner[3][1]);
    if (terr.campus) { x = Math.min(terr.campus.box[1], Math.max(terr.campus.box[0], x)); z = Math.min(terr.campus.box[3], Math.max(terr.campus.box[2], z)); }  // campus view: ground stops at the grid edge (the apron goes on)
    pos[k * 3] = x; pos[k * 3 + 1] = groundAt(x, z) + lift; pos[k * 3 + 2] = z;
    uv[k * 2] = pu + (1 - 2 * pu) * u; uv[k * 2 + 1] = 1 - (pu + (1 - 2 * pu) * v);
    if (terr.on) {
      const dx = terrSurf(x + 1, z) - terrSurf(x - 1, z), dz = terrSurf(x, z + 1) - terrSurf(x, z - 1), l = Math.hypot(dx / 2, 1, dz / 2);
      nor[k * 3] = -dx / 2 / l; nor[k * 3 + 1] = 1 / l; nor[k * 3 + 2] = -dz / 2 / l;
    } else nor[k * 3 + 1] = 1;
    if (col) {
      col[k * 4] = col[k * 4 + 1] = col[k * 4 + 2] = 1;
      col[k * 4 + 3] = 1 - sstep(FEATHER_START * t.r, t.r, Math.hypot(x - ctx.centre.x, z - ctx.centre.y));
    }
  }
  const idx = new Uint32Array(seg * seg * 6);
  let q = 0;
  for (let j = 0; j < seg; j++) for (let i = 0; i < seg; i++) { const a = j * n + i, b = a + 1, c = a + n, d = c + 1; idx.set([a, c, b, b, c, d], q); q += 6; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));  // needed by the AO normal pass
  if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 4));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return { geometry: g, sizeM };
}
// ---- self-drawn map ground (map style, needs ground.json from tools/ground_fetch.py) --------------------------------------------
// OSM roads, paths, parking, lawns, wood, water and the building footprints (from context.json) are drawn onto canvas textures in scene
// metres, with a text-free calm palette, and draped on the terrain like the photo tiles. Three nested levels of square patches:
//   near  64 m patches, 3 x 3 around the building (5 x 5 in the campus view), 12 px/m (8 px/m campus): sharp at eye level
//   mid  192 m patches, 3 x 3, 3.5 px/m
//   far  one 1040 m patch, 1 px/m
// Phones render at 0.6 x the resolution. Patches carry a few metres of padding so mip levels and edges show no seams, and a coarser
// patch is skipped where the finer level covers it completely. Fixed around the building: no re-rendering while the camera moves.
const GP = { base: '#e6e1d8', paving: '#ece7dd', parking: '#c2bfba', grass: '#cfdcb8', garden: '#c8dab2', pitch: '#c0d8ac', wood: '#a8c398', scrub: '#bccfa4',
  sand: '#eadfc6', water: '#a9c4d9', building: '#d6d0c6', buildingEdge: '#c3bcb0', road: '#b6b5b3', roadEdge: '#aba79f', curb: '#e6e3dc', path: '#f3efe6', pathEdge: '#ddd7cb',
  steps: '#e6dfd2', cycleway: '#eadfce', track: '#e1d7c3', waterway: '#a9c4d9' };
// campus_detail.py ground: the same calm palette, extended to its kinds (file order is the drawing order). Lawns and woods stay soft greens,
// hard surfaces warm greys, water a muted blue; sports surfaces a shade stronger so pitches and courts read, the running track a dull clay.
const GPD = { landuse: '#e3ded5', campus: '#e8e4db', sports: '#dcdad0', park: '#d3dec2', construction: '#ddd6ca', apron: '#ebe6dd', court: '#aec4b3',
  track: '#c9a490', bridge: '#e3ddd3', pool: '#a2c6dc', fountain: '#a9c4d9', pitch: '#bdd5a7', lineSports: '#f3f2ec', waterEdge: '#8fb0c6', creek: '#9bbdd5',
  culvert: '#b3c6d3', treads: '#d2c9b9', unpaved: '#e2d7c0', brick: '#e6d6ca', wood_s: '#dbc8ad' };
const BARRIER_STYLE = { wall: ['#a49c90', 0.45], retaining_wall: ['#9a9286', 0.6], city_wall: ['#a49c90', 0.6], fence: ['#8f8b83', 0.14], hedge: ['#8eaa7c', 0.9],
  guard_rail: ['#9c9c9a', 0.12], handrail: ['#9c9c9a', 0.08], kerb: ['#c8c4bc', 0.14] };
const POINT_STYLE = [['bench', '#a39480', 0.32], ['bicycle_parking', '#959ca4', 0.4], ['fountain', '#88b4d4', 0.9], ['drinking_water', '#88b4d4', 0.22]];
const ROAD_ORDER = ['service', 'living_street', 'unclassified', 'residential', 'road', 'tertiary', 'secondary', 'primary', 'trunk', 'motorway'];
const AREA_ORDER = ['paving', 'parking', 'sand', 'grass', 'garden', 'pitch', 'scrub', 'wood', 'water'];
const DRAW_LEVELS = [
  { name: 'far', z: 16, s: campusMode && registry.campusTerrain ? 1360 : 1040, n: 1, ppm: 1, pad: 4 },
  { name: 'mid', z: 18, s: 192, n: 3, ppm: 3.5, pad: 3 },
  { name: 'near', z: 20, s: 64, n: campusMode ? 5 : 3, ppm: campusMode ? 8 : 12, pad: 2 }
];
const drawing = () => GROUND === GROUND_STYLES.map && !!ctx.groundData;
function groundPrepare() {  // bounding boxes, once
  const g = ctx.groundData;
  if (g.prepared) return;
  const bb = pts => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const q of pts) { if (q[0] < a) a = q[0]; if (q[0] > c) c = q[0]; if (q[1] < b) b = q[1]; if (q[1] > d) d = q[1]; } return [a, b, c, d]; };
  for (const e of [...(g.roads || []), ...(g.paths || []), ...(g.waterways || []), ...(g.barriers || [])]) e.bb = bb(e.p);
  for (const a of g.areas || []) a.bb = bb(a.r[0]);
  g.detail = !!g.barriers || /detail/.test(g.kind || '');  // campus_detail.py: areas in file (drawing) order, more kinds, barriers, points
  g.prepared = true;
}
function patchesToLoad() {
  const out = [], sc = isPhone ? 0.6 : 1;
  let finer = null;  // rect covered by the finer level
  for (const L of [...DRAW_LEVELS].reverse()) {
    const half = L.n * L.s / 2, x0 = ctx.centre.x - half, z0 = ctx.centre.y - half;
    const rect = [x0, z0, x0 + L.n * L.s, z0 + L.n * L.s];
    for (let i = 0; i < L.n; i++) for (let j = 0; j < L.n; j++) {
      const px = x0 + i * L.s, pz = z0 + j * L.s;
      if (finer && px >= finer[0] - 1e-6 && pz >= finer[1] - 1e-6 && px + L.s <= finer[2] + 1e-6 && pz + L.s <= finer[3] + 1e-6) continue;
      const d = Math.hypot(px + L.s / 2 - ctx.centre.x, pz + L.s / 2 - ctx.centre.y);
      out.push({ z: L.z, x: i, y: j, d, layer: L.z, r: half, cut: finer && [finer[0] + 0.4, finer[1] + 0.4, finer[2] - 0.4, finer[3] - 0.4], patch: { x0: px, z0: pz, s: L.s, pad: L.pad, ppm: L.ppm * sc } });
    }
    finer = rect;
  }
  return out.sort((a, b) => a.d - b.d);
}
function renderPatch(P) {
  const g = ctx.groundData, w = Math.ceil((P.s + 2 * P.pad) * P.ppm);
  const cv = document.createElement('canvas');
  cv.width = cv.height = w;
  const c = cv.getContext('2d'), k = w / (P.s + 2 * P.pad);
  c.setTransform(k, 0, 0, k, -(P.x0 - P.pad) * k, -(P.z0 - P.pad) * k);
  const lo = [P.x0 - P.pad - 3, P.z0 - P.pad - 3, P.x0 + P.s + P.pad + 3, P.z0 + P.s + P.pad + 3];
  const hit = bb => bb[2] >= lo[0] && bb[0] <= lo[2] && bb[3] >= lo[1] && bb[1] <= lo[3];
  c.fillStyle = GP.base; c.fillRect(lo[0] - 10, lo[1] - 10, lo[2] - lo[0] + 20, lo[3] - lo[1] + 20);
  const trace = pts => { c.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]); };
  const fillRings = (rings, col) => { c.beginPath(); for (const r of rings) { trace(r); c.closePath(); } c.fillStyle = col; c.fill('evenodd'); };
  if (g.detail) {  // file order = drawing order; sports surfaces get a faint line, water a soft edge
    for (const a of g.areas || []) {
      if (!hit(a.bb)) continue;
      fillRings(a.r, GPD[a.k] || GP[a.k] || GP.base);
      const ln = a.k === 'pitch' || a.k === 'court' || a.k === 'track' ? [GPD.lineSports, 0.22] : a.k === 'water' || a.k === 'pool' || a.k === 'fountain' ? [GPD.waterEdge, 0.3] : null;
      if (ln) { c.lineWidth = ln[1]; c.strokeStyle = ln[0]; c.stroke(); }
    }
  } else for (const kind of AREA_ORDER) for (const a of g.areas || []) if (a.k === kind && hit(a.bb)) fillRings(a.r, GP[kind] || GP.base);
  // building footprints (target + neighbours of context.json): a shade darker than paving, under the 3D masses
  const bd = ctx.data;
  const rings = [];
  if (bd.target && bd.target.ring) rings.push(bd.target.ring);
  for (const n of bd.neighbours || []) if (n.ring) rings.push(n.ring);
  c.lineJoin = 'round';
  for (const r of rings) {
    let a = 1e9, b = 1e9, cc = -1e9, d = -1e9;
    for (const q of r) { a = Math.min(a, q[0]); cc = Math.max(cc, q[0]); b = Math.min(b, q[1]); d = Math.max(d, q[1]); }
    if (!hit([a, b, cc, d])) continue;
    c.beginPath(); trace(r); c.closePath(); c.fillStyle = GP.building; c.fill(); c.lineWidth = 0.35; c.strokeStyle = GP.buildingEdge; c.stroke();
  }
  c.lineCap = 'round';
  if (g.detail) { renderDetailLines(c, g, hit, trace); czDrawPatch(c, hit, trace, k); return cv; }
  // water lines
  for (const e of g.waterways || []) if (hit(e.bb)) { c.beginPath(); trace(e.p); c.lineWidth = e.w; c.strokeStyle = GP.waterway; c.stroke(); }
  // paths: edge first then fill, narrow ones sharpened to at least ~1 px
  const pathLayer = (cls, fill, edge) => {
    const list = (g.paths || []).filter(e => e.c === cls && hit(e.bb));
    if (!list.length) return;
    for (const pass of [0, 1]) { c.beginPath(); let w = 0; for (const e of list) { trace(e.p); w = e.w; }
      c.lineWidth = pass ? w : w + 0.3; c.strokeStyle = pass ? fill : edge;
      // widths differ per way: stroke each separately when they do
      if (list.some(e => e.w !== w)) { for (const e of list) { c.beginPath(); trace(e.p); c.lineWidth = pass ? e.w : e.w + 0.3; c.stroke(); } } else c.stroke(); }
  };
  for (const cls of ['track', 'cycleway', 'path', 'steps', 'footway', 'pedestrian']) pathLayer(cls, GP[cls] || GP.path, GP.pathEdge);
  // roads: all casings (subtle edge line), then all fills, by class so the bigger road wins at junctions; bridges last
  const roads = (g.roads || []).filter(e => hit(e.bb)).sort((x, y) => (x.b || 0) - (y.b || 0) || ROAD_ORDER.indexOf(x.c) - ROAD_ORDER.indexOf(y.c));
  for (const pass of [0, 1, 2]) for (const e of roads) {  // gutter line, light curb, asphalt (all casings first: junctions merge)
    c.beginPath(); trace(e.p); c.lineWidth = pass === 2 ? e.w : pass === 1 ? e.w + 0.5 : e.w + 0.8; c.strokeStyle = pass === 2 ? GP.road : pass === 1 ? GP.curb : GP.roadEdge; c.stroke();
  }
  czDrawPatch(c, hit, trace, k);
  return cv;
}
function renderDetailLines(c, g, hit, trace) {  // campus_detail.py lines over the areas and footprints: creek, paths (+ step treads), roads, barriers, points
  c.lineJoin = 'round';
  for (const e of g.waterways || []) if (hit(e.bb)) {  // culverted parts (u: 1) only as a faint dashed trace
    c.beginPath(); trace(e.p);
    if (e.u) { c.setLineDash([1.6, 1.6]); c.lineWidth = 0.5; c.strokeStyle = GPD.culvert; } else { c.setLineDash([]); c.lineWidth = Math.max(1.2, e.w); c.strokeStyle = GPD.creek; }
    c.stroke(); c.setLineDash([]);
  }
  const paths = (g.paths || []).filter(e => hit(e.bb));
  for (const pass of [0, 1]) for (const e of paths) {  // all casings, then all fills: junctions merge
    c.beginPath(); trace(e.p); c.lineWidth = pass ? e.w : e.w + 0.3;
    c.strokeStyle = pass ? (e.s === 'unpaved' ? GPD.unpaved : e.s === 'brick' ? GPD.brick : e.s === 'wood' ? GPD.wood_s : GP[e.c] || GP.path) : GP.pathEdge; c.stroke();
  }
  c.lineCap = 'butt';
  for (const e of paths) if (e.c === 'steps') { c.setLineDash([0.12, 0.33]); c.beginPath(); trace(e.p); c.lineWidth = e.w * 0.86; c.strokeStyle = GPD.treads; c.stroke(); }
  c.setLineDash([]); c.lineCap = 'round';
  const roads = (g.roads || []).filter(e => hit(e.bb)).sort((x, y) => (x.b || 0) - (y.b || 0) || ROAD_ORDER.indexOf(x.c) - ROAD_ORDER.indexOf(y.c));
  for (const pass of [0, 1, 2]) for (const e of roads) {  // gutter line, light curb, asphalt (all casings first: junctions merge)
    c.beginPath(); trace(e.p); c.lineWidth = pass === 2 ? e.w : pass === 1 ? e.w + 0.5 : e.w + 0.8; c.strokeStyle = pass === 2 ? GP.road : pass === 1 ? GP.curb : GP.roadEdge; c.stroke();
  }
  for (const e of g.barriers || []) if (hit(e.bb)) { const [col, wd] = BARRIER_STYLE[e.c] || ['#9a968f', 0.15]; c.beginPath(); trace(e.p); c.lineWidth = wd; c.strokeStyle = col; c.stroke(); }
  const T = c.getTransform(), x0 = -T.e / T.a, z0 = -T.f / T.d, x1 = x0 + c.canvas.width / T.a, z1 = z0 + c.canvas.height / T.d;
  for (const [kind, col, r] of POINT_STYLE) {
    const a = (g.points || {})[kind] || [];
    c.fillStyle = col; c.beginPath();
    for (let i = 0; i + 1 < a.length; i += 2) if (a[i] > x0 - 1 && a[i] < x1 + 1 && a[i + 1] > z0 - 1 && a[i + 1] < z1 + 1) { c.moveTo(a[i] + r, a[i + 1]); c.arc(a[i], a[i + 1], r, 0, 6.2832); }
    c.fill();
  }
}
// hillshade: the draped terrain normal against a fixed soft light, mild strength; flat ground stays exactly the palette colour
const SHADE_L = [-0.45, 0.78, -0.4];
// ---- ground shading masks ---------------------------------------------------------------------------------------------------------
// Read by the ground materials (Map patches, Photo tiles) in world x / z. uHill: hillshade on the terrain grid, from the 3DEP bare earth
// smoothed over ~3 m (hills read; lidar bumps do not blotch the paving). uGM: 2048 px (phones 1024) over the terrain square, built with
// the trees' clearance raster: R = contact shade beside the buildings as drawn (cells standing > 1.2 m above the ground, blurred narrow +
// wide), G = soil / shade under the fitted tree crowns. Until they exist (and with terrain off) the shader sees neutral values.
const gmU = { uGM: { value: null }, uGMBox: { value: new THREE.Vector4(0, 0, 1, 1) }, uHill: { value: null }, uHillBox: { value: new THREE.Vector4(0, 0, 1, 1) }, uGMOn: { value: new THREE.Vector3(0, 0, 0) } };
let gmSoilOn = () => false;  // the lidar trees are shown (set by the tree code)
const gm = { hill: false, mask: false, gen: 0, ms: {} };
{
  const a = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); a.needsUpdate = true; gmU.uGM.value = a;
  const b = new THREE.DataTexture(new Uint8Array([153, 0, 0, 255]), 1, 1); b.needsUpdate = true; gmU.uHill.value = b;
}
const GM_GLSL = `uniform sampler2D uGM, uHill; uniform vec4 uGMBox, uHillBox; uniform vec3 uGMOn; varying vec3 vGW;
vec3 gmSample() {  // x: contact shade, y: soil under crowns, z: hillshade factor (1 = flat)
  vec2 a = (vGW.xz - uGMBox.xy) * uGMBox.zw, h = (vGW.xz - uHillBox.xy) * uHillBox.zw;
  vec2 m = texture2D(uGM, clamp(a, 0.0, 1.0)).rg * step(0.0, a.x) * step(a.x, 1.0) * step(0.0, a.y) * step(a.y, 1.0);
  return vec3(m.x * uGMOn.x, m.y * uGMOn.y, mix(1.0, 0.4 + texture2D(uHill, clamp(h, 0.0, 1.0)).r, uGMOn.z));
}
float gmHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float gmNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gmHash(i), gmHash(i + vec2(1.0, 0.0)), f.x), mix(gmHash(i + vec2(0.0, 1.0)), gmHash(i + vec2(1.0, 1.0)), f.x), f.y); }`;
function gmSync() {
  gmU.uGMOn.value.set(terr.on && gm.mask ? 1 : 0, terr.on && gm.mask && gmSoilOn() ? 1 : 0, terr.on && gm.hill ? 1 : 0);
}
function gmHill() {  // once, when the first ground material is made with the terrain loaded
  if (gm.hill || !terr.available || !terr.h) return;
  const t0 = performance.now(), nx = terr.nx, nz = terr.nz, sp = terr.sp;
  let a = Float32Array.from(terr.h), b = new Float32Array(nx * nz);
  const K = [1, 4, 6, 4, 1];
  for (let pass = 0; pass < 2; pass++) for (const horiz of [true, false]) {  // binomial 5-tap, twice per axis (sigma ~1.4 cells)
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      let s = 0, w = 0;
      for (let k = -2; k <= 2; k++) { const ii = horiz ? i + k : i, jj = horiz ? j : j + k; if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue; s += a[jj * nx + ii] * K[k + 2]; w += K[k + 2]; }
      b[j * nx + i] = s / w;
    }
    [a, b] = [b, a];
  }
  const L = new THREE.Vector3(...SHADE_L).normalize(), d = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const dx = (a[j * nx + Math.min(nx - 1, i + 1)] - a[j * nx + Math.max(0, i - 1)]) / (2 * sp), dz = (a[Math.min(nz - 1, j + 1) * nx + i] - a[Math.max(0, j - 1) * nx + i]) / (2 * sp);
    const l = Math.hypot(dx, 1, dz), shade = (-dx * L.x + L.y - dz * L.z) / l / L.y;
    d[j * nx + i] = Math.round(255 * Math.max(0, Math.min(1, shade - 0.4)));
  }
  const tex = new THREE.DataTexture(d, nx, nz, THREE.RedFormat, THREE.UnsignedByteType);
  tex.unpackAlignment = 1; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.needsUpdate = true;
  gmU.uHill.value = tex;
  gmU.uHillBox.value.set(terr.x0 - sp / 2, terr.z0 - sp / 2, 1 / (nx * sp), 1 / (nz * sp));
  gm.hill = true; gm.ms.hill = Math.round(performance.now() - t0);
  gmSync();
}
// contact shade + soil mask from the trees' clearance raster R and the fitted trees (ltFit); a newer fit drops an older build
async function gmTrees(R, keep) {
  const gen = ++gm.gen, t0 = performance.now(), N = isPhone ? 1024 : 2048, x0 = terr.x0, z0 = terr.z0;
  const ext = Math.max(terr.nx - 1, terr.nz - 1) * terr.sp, ts = ext / N;
  let tsl = performance.now();
  const breathe = async () => { if (performance.now() - tsl > 12) { await new Promise(r => setTimeout(r, 0)); tsl = performance.now(); } return gen !== gm.gen; };
  const occ = new Float32Array(N * N);
  for (const [k, a] of R.tiles) {
    const ti = k % R.nTx, tj = Math.floor(k / R.nTx);
    for (let q = 0; q < 1024; q++) {
      const y = a[q]; if (y === -Infinity) continue;
      const x = R.box[0] + (ti * 32 + (q & 31) + 0.5) * LT_CELL, z = R.box[2] + (tj * 32 + (q >> 5) + 0.5) * LT_CELL;
      const u = Math.floor((x - x0) / ts), v = Math.floor((z - z0) / ts);
      if (u < 0 || v < 0 || u >= N || v >= N || occ[v * N + u]) continue;
      if (y > terrSurf(x, z) + 1.2) occ[v * N + u] = 1;
    }
    if (await breathe()) return;
  }
  const tmp = new Float32Array(N * N);
  const blur = async (src, dst, r) => {  // box blur, horizontal then vertical, running sums (edges clamp)
    const w = 2 * r + 1;
    for (let j = 0; j < N; j++) { const o = j * N; let s = 0; for (let k = -r; k <= r; k++) s += src[o + Math.min(N - 1, Math.max(0, k))];
      for (let i = 0; i < N; i++) { tmp[o + i] = s / w; s += src[o + Math.min(N - 1, i + r + 1)] - src[o + Math.max(0, i - r)]; } if ((j & 63) === 0 && await breathe()) return false; }
    for (let i = 0; i < N; i++) { let s = 0; for (let k = -r; k <= r; k++) s += tmp[Math.min(N - 1, Math.max(0, k)) * N + i];
      for (let j = 0; j < N; j++) { dst[j * N + i] = s / w; s += tmp[Math.min(N - 1, j + r + 1) * N + i] - tmp[Math.max(0, j - r) * N + i]; } if ((i & 63) === 0 && await breathe()) return false; }
    return true;
  };
  const A = new Float32Array(N * N), B = new Float32Array(N * N), rn = Math.max(1, Math.round(0.7 / ts)), rw = Math.max(2, Math.round(2.4 / ts));
  if (!await blur(occ, A, rn) || !await blur(A, A, rn) || !await blur(occ, B, rw) || !await blur(B, B, rw)) return;
  const data = new Uint8Array(N * N * 2);
  for (let i = 0; i < N * N; i++) data[2 * i] = Math.round(255 * Math.min(1, 0.55 * A[i] + 0.75 * B[i]));
  // soil / shade under the crowns: soft discs (screen-blended where crowns overlap)
  const S = occ; S.fill(0);
  for (const k of keep) {
    const rs = Math.max(0.8, k.r * 0.95), u0 = Math.floor((k.cx - rs - x0) / ts), u1 = Math.floor((k.cx + rs - x0) / ts), v0 = Math.floor((k.cz - rs - z0) / ts), v1 = Math.floor((k.cz + rs - z0) / ts);
    for (let v = Math.max(0, v0); v <= Math.min(N - 1, v1); v++) for (let u = Math.max(0, u0); u <= Math.min(N - 1, u1); u++) {
      const dx = x0 + (u + 0.5) * ts - k.cx, dz = z0 + (v + 0.5) * ts - k.cz, q = (dx * dx + dz * dz) / (rs * rs);
      if (q >= 1) continue;
      const val = 0.7 * Math.pow(1 - q, 1.4), i = v * N + u; S[i] = 1 - (1 - S[i]) * (1 - val);
    }
  }
  if (await breathe() || !await blur(S, A, 1)) return;
  for (let i = 0; i < N * N; i++) data[2 * i + 1] = Math.round(255 * Math.min(1, A[i]));
  gmApply(data, N);
  gm.ms.mask = Math.round(performance.now() - t0);
  return data;
}
// the mask (gmTrees, or the same bytes from the derived-data cache) as the ground's texture
function gmApply(data, N) {
  const ext = Math.max(terr.nx - 1, terr.nz - 1) * terr.sp;
  const tex = new THREE.DataTexture(data, N, N, THREE.RGFormat, THREE.UnsignedByteType);
  tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy()); tex.needsUpdate = true;
  const old = gmU.uGM.value; gmU.uGM.value = tex; if (old) old.dispose();
  gmU.uGMBox.value.set(terr.x0, terr.z0, 1 / ext, 1 / ext);
  gm.mask = true; gm.size = N;
  gmSync(); requestRender();
}
function drawMaterial(tex, t) {
  const k = 19 - t.z - 4;
  gmHill();
  const m = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: k, polygonOffsetUnits: k });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, gmU);
    if (t.cut) sh.uniforms.uCut = { value: new THREE.Vector4(...t.cut) };  // a coarser level does not draw under the finer one: no depth fights between differently tessellated meshes
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vGW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vGW = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + GM_GLSL + (t.cut ? '\nuniform vec4 uCut;' : ''))
      .replace('#include <map_fragment>', (t.cut ? 'if (vGW.x > uCut.x && vGW.x < uCut.z && vGW.z > uCut.y && vGW.z < uCut.w) discard;\n' : '') + `#include <map_fragment>
{ // surfaces by their palette colour: lawn (green), water (blue), asphalt (darker neutral), paving (light neutral); world-space detail
  // that fades with distance (no shimmer), soil under the tree crowns, contact shade at the walls, hillshade
  vec3 gm = gmSample(), c = diffuseColor.rgb;
  float dist = length(vGW - cameraPosition), lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float grass = smoothstep(0.03, 0.08, c.g - max(c.r, c.b)), water = smoothstep(0.04, 0.09, c.b - c.g) * smoothstep(0.1, 0.2, c.b - c.r);
  float hard = (1.0 - grass) * (1.0 - water), asph = hard * (1.0 - smoothstep(0.5, 0.6, lum)) * (1.0 - smoothstep(0.04, 0.09, c.r - c.b)), pav = hard - asph;
  float kN = 1.0 - smoothstep(35.0, 150.0, dist), kF = 1.0 - smoothstep(150.0, 700.0, dist);
  vec2 p = vGW.xz;
  float n1 = gmNoise(p * 0.11), n2 = gmNoise(p * 0.6 + 3.1), n3 = gmNoise(p * 3.3 + 9.7), n4 = gmNoise(p * 13.0 + 1.3);
  c *= mix(vec3(1.0), mix(vec3(0.9, 0.97, 0.84), vec3(1.07, 1.04, 0.9), n1), grass * kF);  // drier / lusher patches
  c *= 1.0 + grass * ((n2 - 0.5) * 0.18 * kF + (n3 - 0.5) * 0.12 * kN + (n4 - 0.5) * 0.10 * kN);  // mown grain close up
  float soil = clamp(gm.y * (0.7 + 0.6 * n2), 0.0, 1.0);
  c = mix(c, vec3(0.2, 0.155, 0.1) * (0.8 + 0.4 * n3), soil * grass * 0.75);  // leaf litter / mulch under the crowns
  c *= mix(vec3(1.0), vec3(0.74, 0.72, 0.68), soil * (1.0 - grass) * (1.0 - water));  // shade / planting beds under crowns on paved and open ground
  c *= 1.0 + asph * ((n2 - 0.5) * 0.12 * kF + (n4 - 0.5) * 0.16 * kN);  // asphalt patches and grit
  c *= mix(vec3(1.0), vec3(0.93, 0.95, 1.0), asph);
  c *= 1.0 + pav * ((n1 - 0.5) * 0.06 * kF + (n3 - 0.5) * 0.05 * kN + (n4 - 0.5) * 0.05 * kN);  // paving stains and grain
  if (water > 0.0) {  // darker body, sky at grazing angles, faint static ripples
    vec3 V = normalize(vGW - cameraPosition);
    vec2 rp = (vec2(gmNoise(p * 1.7), gmNoise(p * 1.7 + 5.2)) - 0.5) * 0.35 * kN;
    float fr = pow(1.0 - abs(dot(V, normalize(vec3(rp.x, 1.0, rp.y)))), 3.0);
    c = mix(c, mix(c * vec3(0.55, 0.72, 0.85), vec3(0.62, 0.74, 0.88), 0.15 + 0.7 * fr), water);
  }
  c *= 1.0 - 0.46 * smoothstep(0.0, 0.85, gm.x);
  c *= clamp(mix(1.0, gm.z, 0.6 + 0.4 * smoothstep(15.0, 120.0, dist)), 0.68, 1.12);  // relief: full strength away from the camera
  diffuseColor.rgb = c;
}`);
    holeCut(sh);
  };
  m.customProgramCacheKey = () => 'imagery-draw-v3' + (t.cut ? '-cut' : '') + (holeActive() ? '-hole' : '');
  return m;
}
// ---- trees (map style only): OSM natural=tree points and tree rows, simple low-poly instanced trees ----------------------------------------------
function buildTrees() {
  const g = ctx.groundData;
  if (!g || !g.trees || !g.trees.length || GROUND.calm) { ctx.trees = 0; return; }  // photo style: the photograph already shows the real trees; OSM points would float beside them
  const rings = [];
  if (ctx.data.target && ctx.data.target.ring) rings.push(ctx.data.target.ring);
  for (const n of ctx.data.neighbours || []) if (n.ring) rings.push(n.ring);
  const boxes = rings.map(r => [Math.min(...r.map(q => q[0])), Math.max(...r.map(q => q[0])), Math.min(...r.map(q => q[1])), Math.max(...r.map(q => q[1]))]);
  const inBuilding = (x, z) => rings.some((r, i) => x > boxes[i][0] && x < boxes[i][1] && z > boxes[i][2] && z < boxes[i][3] && inRing(x, z, r));
  const list = g.trees.filter(t => !inBuilding(t[0], t[1]) && !(lt.inSquare && lt.inSquare(t[0], t[1])));  // lidar trees cover their square
  ctx.trees = list.length;
  if (!list.length) return;
  const col = (r, gr, b) => new THREE.Color().setRGB(r, gr, b, THREE.SRGBColorSpace);
  const parts = [];
  const paint = (geo, c) => { const n = geo.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; } geo.setAttribute('color', new THREE.BufferAttribute(a, 3)); geo.deleteAttribute('uv'); return geo; };
  const trunk = new THREE.CylinderGeometry(0.025, 0.04, 0.4, 5); trunk.translate(0, 0.2, 0);
  const c1 = new THREE.IcosahedronGeometry(1, 1); c1.scale(0.36, 0.30, 0.36); c1.translate(0, 0.62, 0);
  const c2 = new THREE.IcosahedronGeometry(1, 1); c2.scale(0.24, 0.20, 0.24); c2.translate(0.1, 0.86, 0.04);
  const geo = mergeGeometries([paint(trunk.toNonIndexed(), col(0.36, 0.29, 0.23)), paint(c1, col(0.44, 0.56, 0.40)), paint(c2, col(0.49, 0.60, 0.43))], false);
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, flatShading: true, envMapIntensity: 0.8 });
  const mesh = new THREE.InstancedMesh(geo, mat, list.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), sc = new THREE.Vector3(), pos = new THREE.Vector3(), tint = new THREE.Color();
  list.forEach((t, i) => {
    const sd = t[2] / 255, h = t[3] > 2 ? t[3] : 6.5 + sd * 6.5;
    q.setFromAxisAngle(up, sd * 12.9898 % 6.283);
    sc.set(h * (0.9 + 0.25 * ((t[2] * 7) % 13) / 13), h, h * (0.9 + 0.25 * ((t[2] * 11) % 17) / 17));
    pos.set(t[0], groundAt(t[0], t[1]) - 0.1, t[1]);
    mesh.setMatrixAt(i, m4.compose(pos, q, sc));
    tint.setRGB(0.86 + 0.24 * sd, 0.88 + 0.2 * ((t[2] * 5) % 11) / 11, 0.86 + 0.2 * ((t[2] * 3) % 7) / 7);
    mesh.setColorAt(i, tint);
  });
  mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = true; mesh.receiveShadow = false; mesh.frustumCulled = false;
  mesh.userData.trees = true;
  noAO.push(mesh);
  ctx.dyn.add(mesh);
}
// Imagery is a photograph: sharp where it is minified, blurry where one texel covers several screen pixels (eye level, close orbit).
// The shader turns the magnification into a calm ground instead of mush: a mip bias keeps only the colour blobs, then the colour is
// pulled toward a soft desaturated, slightly darker tone; a mild distance haze does the same for far ground.
function imageryMaterial(tex, t, sizeM) {
  if (!GROUND.calm) return t.patch ? drawMaterial(tex, t) : mapMaterial(tex, t);
  const k = 19 - t.z - 4;  // finer layers win the depth tie: polygon offset instead of heights, stable at any distance
  const fine = t.z >= FINE_Z;
  const m = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(TILE_GAIN, TILE_GAIN, TILE_GAIN), side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: k, polygonOffsetUnits: k,
    vertexColors: fine, transparent: fine, depthWrite: !fine });
  const texel = sizeM / 256;
  gmHill();
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, gmU);
    sh.uniforms.uPx = imgU.uPx; sh.uniforms.uStyle = imgU.uStyle; sh.uniforms.uTexel = { value: texel };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vDist, vSteep;\nvarying vec2 vXZ;\nvarying vec3 vGW;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvGW = position; vXZ = position.xz; vDist = length(mvPosition.xyz); vSteep = 1.0 - clamp(normal.y, 0.0, 1.0);')
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + GM_GLSL + '\nvarying float vDist, vSteep;\nvarying vec2 vXZ;\nuniform float uPx, uStyle, uTexel;\nfloat h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }\nfloat vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y); }')
      .replace('#include <map_fragment>', `
#ifdef USE_MAP
  float ppt = uPx * uTexel / max(vDist, 0.1);
  float mag = smoothstep(2.0, 9.0, ppt) * uStyle;
  float haze = smoothstep(260.0, 900.0, vDist) * 0.5 * uStyle;
  float steep = smoothstep(0.30, 0.65, vSteep) * uStyle;  // a top-down photo smears on steep ground: calm it there too
  vec4 sampledDiffuseColor = texture2D(map, vMapUv, max(mag, steep) * 3.5);
  float lum = dot(sampledDiffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  vec3 calm = mix(vec3(lum), sampledDiffuseColor.rgb, 0.45) * vec3(0.93, 0.95, 0.92);
  sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, calm, clamp(max(max(mag, haze), steep), 0.0, 1.0));
  float grain = vnoise(vXZ * 7.0) * 0.6 + vnoise(vXZ * 23.0) * 0.4 - 0.5;  // fine grain where a texel spans several pixels: reads as paving / ground texture, not blur
  sampledDiffuseColor.rgb *= 1.0 + grain * 0.30 * mag * (1.0 - steep);
  diffuseColor *= sampledDiffuseColor;
  { vec3 gm = gmSample(); diffuseColor.rgb *= (1.0 - 0.28 * smoothstep(0.0, 0.8, gm.x)) * clamp(mix(1.0, gm.z, 0.45), 0.8, 1.08); }  // contact shade, gentle relief
#endif`);
    holeCut(sh);
  };
  m.customProgramCacheKey = () => 'imagery-calm-v5' + (holeActive() ? '-hole' : '');
  return m;
}
// Map tiles: flat cartographic colour. No calming, grain or mip bias (they exist to hide photo blur); the palette is eased slightly toward a
// light neutral so the models stay the subject. sRGB in, linear blending, same footprint hole and depth ordering as the photo tiles.
function mapMaterial(tex, t) {
  const k = 19 - t.z - 4;
  const m = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(TILE_GAIN, TILE_GAIN, TILE_GAIN), side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: k, polygonOffsetUnits: k });
  m.onBeforeCompile = sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `
#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D(map, vMapUv);
  float lum = dot(sampledDiffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  sampledDiffuseColor.rgb = mix(vec3(lum), sampledDiffuseColor.rgb, 0.78);
  sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, vec3(0.74, 0.73, 0.74), 0.10);
  diffuseColor *= sampledDiffuseColor;
#endif`);
    holeCut(sh);
  };
  m.customProgramCacheKey = () => 'imagery-map-v1' + (holeActive() ? '-hole' : '');
  return m;
}
function addTile(t, tex) {
  const { geometry, sizeM } = tileGeometry(t);
  const mesh = new THREE.Mesh(geometry, imageryMaterial(tex, t, sizeM));
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = t.z >= FINE_Z ? 2 : 0;
  mesh.userData.tile = `${t.z}/${t.x}/${t.y}`;
  ctx.tileGroup.add(mesh);
}
function rebuildTiles() {  // terrain switched on / off: new geometry for the textures that are already loaded
  for (const m of [...ctx.tileGroup.children]) { ctx.tileGroup.remove(m); m.geometry.dispose(); m.material.dispose(); }
  for (const L of ctx.loaded) addTile(L.t, L.tex);
}
function startTiles() {
  if (ctx.started || !ctx.available) return;
  ctx.started = true;
  const list = tilesToLoad();
  ctx.tilesTotal = list.length;
  if (list.length && list[0].patch) {  // self-drawn ground: render one canvas patch per tick (nearest first)
    const gen = ctx.gen, aniso = renderer.capabilities.getMaxAnisotropy();
    let i = 0;
    const step = () => {  // as many patches per task as fit in ~10 ms (one per task queued behind every other loader's slices: ~2 s)
      if (gen !== ctx.gen) return;
      const ts = performance.now();
      do {
        const t = list[i++], tex = new THREE.CanvasTexture(renderPatch(t.patch));
        tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = aniso;
        ctx.loaded.push({ t, tex }); addTile(t, tex); ctx.tilesLoaded++;
      } while (i < list.length && performance.now() - ts < 10);
      requestRender();
      if (i < list.length) setTimeout(step, 0); else onTilesDone();
    };
    step();
    return;
  }
  const gen = ctx.gen;  // a switch of ground style while tiles are still loading: late arrivals are dropped
  const loader = new THREE.TextureLoader();
  loader.setCrossOrigin('anonymous');
  const aniso = renderer.capabilities.getMaxAnisotropy();
  let next = 0, active = 0;
  const done = () => { active--; pump(); if (!active && next >= list.length) onTilesDone(); };
  function pump() {
    while (active < 8 && next < list.length) {
      const t = list[next++];
      active++;
      loader.load(TILE_URL(t.z, t.x, t.y, t), tex => {
        if (gen !== ctx.gen) { tex.dispose(); return; }
        tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = aniso;  // mipmaps stay on (default); sRGB so blending and haze happen in linear light
        ctx.loaded.push({ t, tex });
        addTile(t, tex); ctx.tilesLoaded++; requestRender(); done();
      }, undefined, () => { if (gen !== ctx.gen) return; ctx.tilesFailed++; done(); });
    }
  }
  pump();
  if (!list.length) onTilesDone();
}
function onTilesDone() {
  syncAttribution();
  requestRender();
  if (!ctx.tilesLoaded && !drawing()) console.warn((GROUND === GROUND_STYLES.map ? 'Map' : 'Satellite') + ' tiles could not be loaded; showing the plain ground.');
}
function setGroundStyle(style) {  // 'map' | 'photo': drop the old tiles and textures, load the other source, repaint base / apron / far plane
  style = normGround(style);
  if (!style || style === ctx.groundStyle) return;
  try { localStorage.setItem(groundKey, style); } catch (e) { /* storage blocked */ }
  ctx.groundStyle = style;
  applyGroundConfig(style);
  ctx.gen++;
  for (const m of [...ctx.tileGroup.children]) { ctx.tileGroup.remove(m); m.geometry.dispose(); m.material.dispose(); }
  for (const L of ctx.loaded) L.tex.dispose();
  ctx.loaded = []; ctx.started = false; ctx.tilesTotal = ctx.tilesLoaded = ctx.tilesFailed = 0;
  if (ctx.available) rebuildDynamic();  // base and apron colours
  if (ctx.available && ctx.group.visible) startTiles();
  lidarRoofStyle();
  applyVisibility();
  syncAttribution();
  requestRender();
}

// ---- neighbouring buildings ----------------------------------------------------------------------------------
const MASS_WALL = [0.69, 0.65, 0.59], MASS_ROOF = [0.47, 0.46, 0.44];  // sRGB; roofs a little darker and cooler than the walls
// Look inside: neighbour masses close to the building sink to low plinths (whole buildings, by their distance to this building's
// footprint), so the opened stack is not hidden behind them; far ones keep their height. k follows the calm-down of the surroundings.
const massSink = { uSinkK: { value: 0 }, uSinkR: { value: new THREE.Vector2(28, 60) }, uSinkH: { value: 1.6 } };
const massSinkVertex = sh => {
  Object.assign(sh.uniforms, massSink);
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aB;\nattribute float aD;\nuniform float uSinkK;\nuniform vec2 uSinkR;\nuniform float uSinkH;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\n{ float sk = uSinkK * (1.0 - smoothstep(uSinkR.x, uSinkR.y, aD)); float hh = transformed.y - aB; transformed.y = aB + mix(hh, min(hh, uSinkH), sk); }');
};
let massNormalMat = null, lidarNormalMat = null;  // the same sink in the AO normal / depth pass (lidar roofs: normals turned up as they sink)
const rectDist = (x, z) => Math.hypot(Math.max(0, bbox0.min.x - x, x - bbox0.max.x), Math.max(0, bbox0.min.z - z, z - bbox0.max.z));
function ringDist(ring) {  // distance from a footprint to this building's plan rectangle (edges sampled every 2 m; 0 if they overlap)
  let d = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i], [x1, z1] = ring[(i + 1) % ring.length], st = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 2));
    for (let j = 0; j < st; j++) d = Math.min(d, rectDist(x0 + (x1 - x0) * j / st, z0 + (z1 - z0) * j / st));
  }
  if (inRing((bbox0.min.x + bbox0.max.x) / 2, (bbox0.min.z + bbox0.max.z) / 2, ring)) d = 0;
  return d;
}
function buildMasses() {
  const geos = [], tmp = new THREE.Color(), edgeParts = [], edgeB = [], edgeD = [];
  for (const n of ctx.data.neighbours || []) {
    if (!n.ring || n.ring.length < 3 || nbShells.hides.has(n.id)) continue;  // drawn as a modelled shell instead (loadNeighbourShells)
    if (lidarOn() && lidar.hides.has(n.id)) continue;  // drawn from lidar instead (loadLidarBuildings)
    let baseY = groundY, hgt = Math.max(2, n.heightM);
    if (terr.on) {  // stand on the lowest terrain point under the footprint, so no box floats; the high side is simply buried
      let lo = Infinity;
      for (const [x, z] of n.ring) lo = Math.min(lo, terrRaw(x, z));
      const xs = n.ring.map(p => p[0]), zs = n.ring.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
      const st = Math.max(3, Math.sqrt((x1 - x0) * (z1 - z0)) / 12);
      for (let x = x0; x <= x1; x += st) for (let z = z0; z <= z1; z += st) if (inRing(x, z, n.ring)) lo = Math.min(lo, terrRaw(x, z));
      baseY = lo - 0.4; hgt += 0.4;
    }
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(n.ring.map(p => new THREE.Vector2(p[0], -p[1]))), { depth: hgt, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    g.translate(0, baseY, 0);
    const ea = edgesGeometry(g, 30).attributes.position.array, dist = ringDist(n.ring);
    edgeParts.push(ea); edgeB.push([ea.length / 3, baseY]); edgeD.push(dist);
    let hsh = 0; for (const ch of String(n.id)) hsh = (hsh * 31 + ch.charCodeAt(0)) >>> 0;
    const v = 1 + ((hsh % 9) - 4) * 0.012;  // faint per-building variation, still clearly secondary
    const pos = g.attributes.position, nrm = g.attributes.normal;
    const col = new Float32Array(pos.count * 3), hAttr = new Float32Array(pos.count), bands = hgt >= 6.5;
    g.setAttribute('aB', new THREE.BufferAttribute(new Float32Array(pos.count).fill(baseY), 1));
    g.setAttribute('aD', new THREE.BufferAttribute(new Float32Array(pos.count).fill(dist), 1));
    for (let i = 0; i < pos.count; i++) {
      const roof = nrm.getY(i) > 0.5, side = Math.abs(nrm.getY(i)) < 0.5, c = roof ? MASS_ROOF : MASS_WALL;
      tmp.setRGB(c[0] * v, c[1] * v, c[2] * v, THREE.SRGBColorSpace);  // vertex colours are linear: convert from sRGB
      col[i * 3] = tmp.r; col[i * 3 + 1] = tmp.g; col[i * 3 + 2] = tmp.b;
      hAttr[i] = bands && side ? pos.getY(i) - baseY - 0.4 : -1;  // height above the building base, only on walls of buildings tall enough for storeys
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aH', new THREE.BufferAttribute(hAttr, 1));
    g.deleteAttribute('uv');
    geos.push(g);
  }
  ctx.neighbours = geos.length;
  if (!geos.length) return;
  const merged = mergeGeometries(geos, false);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.92, metalness: 0, envMapIntensity: 1.0 });
  mat.onBeforeCompile = sh => {  // faint horizontal window band per 3.5 m storey on the walls (hint only)
    massSinkVertex(sh);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aH;\nvarying float vH;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvH = aH;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vH;')
      .replace('#include <color_fragment>', `#include <color_fragment>
  if (vH > 0.0) { float f = fract(vH / 3.5); float win = smoothstep(0.30, 0.36, f) - smoothstep(0.68, 0.74, f); diffuseColor.rgb *= 1.0 - 0.17 * win; }`);
  };
  mat.customProgramCacheKey = () => 'mass-bands-v2';
  const mesh = new THREE.Mesh(merged, mat);
  mesh.castShadow = true; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
  mesh.userData.masses = true;
  ctx.dyn.add(mesh);
  const eb = new Float32Array(edgeParts.reduce((a, p) => a + p.length, 0));
  let o = 0; for (const p of edgeParts) { eb.set(p, o); o += p.length; }
  const eg = new THREE.BufferGeometry(); eg.setAttribute('position', new THREE.BufferAttribute(eb, 3));
  const nE = eb.length / 3, eB = new Float32Array(nE), eD = new Float32Array(nE);  // the edges sink with their masses (Look inside)
  o = 0; edgeB.forEach(([cnt, y], i) => { eB.fill(y, o, o + cnt); eD.fill(edgeD[i], o, o + cnt); o += cnt; });
  eg.setAttribute('aB', new THREE.BufferAttribute(eB, 1)); eg.setAttribute('aD', new THREE.BufferAttribute(eD, 1));
  const elm = new THREE.LineBasicMaterial({ color: 0x4b5563, transparent: true, opacity: 0.3, depthWrite: false });
  elm.onBeforeCompile = massSinkVertex; elm.customProgramCacheKey = () => 'mass-edges-sink-v1';
  const el = new THREE.LineSegments(eg, elm);
  el.matrixAutoUpdate = false; el.frustumCulled = false;
  el.userData.masses = true;
  ctx.dyn.add(el);
}
function rebuildMasses() {  // masses only (the terrain base and shadow receiver do not change when a mass is swapped for a shell)
  for (const o of [...ctx.dyn.children]) {
    if (!o.userData.masses) continue;
    ctx.dyn.remove(o); o.geometry.dispose(); o.material.dispose();
  }
  buildMasses();
}

// ---- modelled neighbours: exterior shells of the other registry buildings ---------------------------------------------
// For every other buildings.json entry within context.json radiusM, <id>-shell.glb (tools/shell_extract.py: the exterior shell
// nodes of that building's plan model, nothing else) is loaded after the first frame and placed through both context.json files:
// neighbour model (x, z) -> lat/lon (its origin + rotation) -> this scene (llToScene); vertically by the difference of the two
// terrain.json placements (y0 of the neighbour minus y0 of this building, manualOverrideM wins). Positions are not adjusted per
// building: both footprint fits carry their own error (0.3-3.7 m RMS against OSM), so adjoining shells may overlap or leave a gap.
// The grey OSM mass a shell replaces is found by footprint overlap: the neighbour's target ring (its OSM footprint), carried into
// this scene the same way, against each ring in this building's neighbours list. Shells are context only: they live in ctx.group
// (hidden with the surroundings: walk mode, one level soloed, shell off), are not in records (no picking, lists, counts or walk
// collision) and cast / receive shadows. A missing shell file leaves the grey mass in place (console.info only).
const nbShells = { group: new THREE.Group(), list: [], hides: new Set(), started: false, done: false };
let onShellLoaded = null;  // set by the building-selection code (labels, pending selection)
let energyPickAt = null, energyPlace = null, energyOfLidar = null, energyBlockFor = null;  // set by the campus energy layer (campus view)
let noteBuilding = null;  // set by the energy section: the building chosen last, which the dashboard links carry
const prefetched = new Map();  // building id -> background download of its page's files (prefetchSoon)
nbShells.group.name = 'neighbour-shells';
ctx.group.add(nbShells.group);
const NB_MASS_OVERLAP = 0.5;  // a mass is replaced when at least this share of its footprint lies inside the shell's footprint
const ringArea = r => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
// Picking on very large meshes (the Grimes BIM exterior is ~630k triangles in one mesh: a hover ray that crossed it tested every triangle,
// up to ~60 ms every 50 ms of mouse movement). A picking copy of the index with the triangles in spatial (Morton) order, cut into runs of
// PICK_RUN triangles with a box each; the ray is tested by three's own Mesh.raycast on the runs whose box it crosses (draw range of the
// copy, which shares the vertex attributes), and the hits are handed back as hits on the mesh itself (same object, face, point, uv).
// Built in idle time after the shell is placed (mouse pointers only; until then picking is the plain full test).
const PICK_RUN = 2048, PICK_MIN_TRIS = 50000;
const _pkInv = new THREE.Matrix4(), _pkRay = new THREE.Ray(), _pkV = new THREE.Vector3();
function pickRuns(mesh) {
  const g = mesh.geometry, ix = g.index, pos = g.attributes.position, n = ix ? ix.count : pos.count, nt = Math.floor(n / 3);
  if (nt < PICK_MIN_TRIS || g.groups.length || g.morphAttributes.position || mesh.isSkinnedMesh || mesh.isInstancedMesh || g.drawRange.start !== 0 || g.drawRange.count !== Infinity) return false;
  if (!g.boundingBox) g.computeBoundingBox();
  if (!g.boundingSphere) g.computeBoundingSphere();
  const bb = g.boundingBox, sx = 1023 / Math.max(1e-6, bb.max.x - bb.min.x), sy = 1023 / Math.max(1e-6, bb.max.y - bb.min.y), sz = 1023 / Math.max(1e-6, bb.max.z - bb.min.z);
  const vi = t => (ix ? ix.getX(t) : t);
  const spread = v => { v &= 1023; v = (v | (v << 16)) & 0x030000ff; v = (v | (v << 8)) & 0x0300f00f; v = (v | (v << 4)) & 0x030c30c3; return (v | (v << 2)) & 0x09249249; };
  const keys = new Float64Array(nt);
  for (let t = 0; t < nt; t++) {
    let cx = 0, cy = 0, cz = 0;
    for (let k = 0; k < 3; k++) { const v = vi(3 * t + k); cx += pos.getX(v); cy += pos.getY(v); cz += pos.getZ(v); }
    const code = (spread(Math.round((cx / 3 - bb.min.x) * sx)) | (spread(Math.round((cy / 3 - bb.min.y) * sy)) << 1) | (spread(Math.round((cz / 3 - bb.min.z) * sz)) << 2)) >>> 0;
    keys[t] = code * 1048576 * 4 + t;  // code < 2^30, t < 2^22: exact in a double
  }
  keys.sort();
  const order = new Uint32Array(nt), idx = new Uint32Array(3 * nt);
  for (let j = 0; j < nt; j++) { const t = keys[j] % 4194304; order[j] = t; idx[3 * j] = vi(3 * t); idx[3 * j + 1] = vi(3 * t + 1); idx[3 * j + 2] = vi(3 * t + 2); }
  const pg = new THREE.BufferGeometry();
  for (const [k, a] of Object.entries(g.attributes)) pg.setAttribute(k, a);  // shared, not copied
  pg.setIndex(new THREE.BufferAttribute(idx, 1));
  pg.boundingBox = g.boundingBox; pg.boundingSphere = g.boundingSphere;
  const runs = [];
  for (let s = 0; s < 3 * nt; s += 3 * PICK_RUN) {
    const e = Math.min(3 * nt, s + 3 * PICK_RUN), b = new THREE.Box3();
    for (let i = s; i < e; i++) b.expandByPoint(_pkV.fromBufferAttribute(pos, idx[i]));
    runs.push([s, e - s, b]);
  }
  const proxy = new THREE.Mesh(pg, mesh.material), hits = [];
  mesh.raycast = function (raycaster, out) {
    proxy.matrixWorld.copy(this.matrixWorld); proxy.material = this.material;
    _pkInv.copy(this.matrixWorld).invert();
    _pkRay.copy(raycaster.ray).applyMatrix4(_pkInv);
    hits.length = 0;
    for (const [s, c, b] of runs) {
      if (!_pkRay.intersectsBox(b)) continue;
      pg.drawRange.start = s; pg.drawRange.count = c;
      THREE.Mesh.prototype.raycast.call(proxy, raycaster, hits);
    }
    for (const hh of hits) { hh.object = this; if (hh.faceIndex != null) hh.faceIndex = order[hh.faceIndex]; out.push(hh); }
  };
  return true;
}
function pickRunsLater(meshes) {
  if (!canHover) return;
  const todo = meshes.filter(m => (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) >= 3 * PICK_MIN_TRIS);
  const next = () => { const m = todo.shift(); if (!m) return; pickRuns(m); later(); };
  const later = () => { if (todo.length) (window.requestIdleCallback ? requestIdleCallback(next, { timeout: 4000 }) : setTimeout(next, 500)); };
  later();
}
function ringOverlap(mass, shell) {  // share of the mass footprint inside the shell footprint, by point sampling (rings are non-convex)
  const xs = mass.map(p => p[0]), zs = mass.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  let sx0 = Infinity, sx1 = -Infinity, sz0 = Infinity, sz1 = -Infinity;  // boxes apart: no sample can be inside the shell (same result, no sampling)
  for (const p of shell) { sx0 = Math.min(sx0, p[0]); sx1 = Math.max(sx1, p[0]); sz0 = Math.min(sz0, p[1]); sz1 = Math.max(sz1, p[1]); }
  if (sx0 > x1 || sx1 < x0 || sz0 > z1 || sz1 < z0) return 0;
  const st = Math.max(0.25, Math.sqrt(Math.max(1, ringArea(mass))) / 40);
  let n = 0, both = 0;
  for (let x = x0 + st / 2; x < x1; x += st) for (let z = z0 + st / 2; z < z1; z += st) if (inRing(x, z, mass)) { n++; if (inRing(x, z, shell)) both++; }
  return n ? both / n : 0;
}
function y0Of(tj) { const p = (tj && tj.placement) || {}; return Number.isFinite(p.manualOverrideM) ? p.manualOverrideM : Number.isFinite(p.y0M) ? p.y0M : null; }
// Wall feet of the plan buildings (own exterior and neighbour shells): a foot left above the drawn ground (the model's footM is one level
// for the whole building, the drawn terrain is smoothed and the neighbours' placements differ by centimetres) shows as a slit of sky
// under the wall. Like the lidar buildings' walls, every exterior vertex that is the lowest of the shell around it (lowest point of any
// triangle edge in 0.5 m cells, 3 x 3: a sill or trim in the middle of a wall sees the wall's own foot edge below it) and
// within FOOT_REACH_M above the ground is moved down to FOOT_SINK_M under the lowest ground within 0.6 m. Only downward, only the
// lowest vertices, door meshes left alone: doors and sills keep their heights, nothing is raised.
const FOOT_SINK_M = 0.3, FOOT_REACH_M = 3.0;
function clampFeet(meshes, toScene) {  // toScene(x, z) -> [x, z] of the scene (identity for the own model); y offsets via dy
  if (!terr.on) return null;
  const C = 0.5, cells = new Map(), key = (x, z) => Math.floor(x / C) * 1e6 + Math.floor(z / C), v = new THREE.Vector3();  // numeric keys: |cell| < 1e5
  const put = (x, y, z) => { const k = key(x, z), q = cells.get(k); if (q === undefined || y < q) cells.set(k, y); };
  const uses = new Map();
  for (const m of meshes) uses.set(m.geometry, (uses.get(m.geometry) || 0) + 1);
  const list = [];
  for (const m of meshes) {
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    if (mats.some(t => /door/i.test((t && t.name) || '')) || uses.get(m.geometry) > 1) continue;
    m.updateWorldMatrix(true, false);
    const e = m.matrixWorld.elements;
    if (Math.abs(e[1]) > 1e-6 || Math.abs(e[9]) > 1e-6 || Math.abs(e[5] - 1) > 1e-6) continue;  // y must stay a plain offset
    const p = m.geometry.attributes.position, W = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld);
      const [x, z] = toScene.map(v.x, v.z);
      W[3 * i] = x; W[3 * i + 1] = v.y + toScene.dy; W[3 * i + 2] = z;
    }
    const ix = m.geometry.index, nt = ix ? ix.count / 3 : p.count / 3;
    for (let t = 0; t < nt; t++) for (let e = 0; e < 3; e++) {  // every triangle edge, sampled every C / 2
      const a = ix ? ix.getX(3 * t + e) : 3 * t + e, b = ix ? ix.getX(3 * t + (e + 1) % 3) : 3 * t + (e + 1) % 3;
      const L = Math.hypot(W[3 * b] - W[3 * a], W[3 * b + 2] - W[3 * a + 2]), n = Math.max(1, Math.ceil(L / (C / 2)));
      for (let k = 0; k <= n; k++) { const f = k / n; put(W[3 * a] + (W[3 * b] - W[3 * a]) * f, W[3 * a + 1] + (W[3 * b + 1] - W[3 * a + 1]) * f, W[3 * a + 2] + (W[3 * b + 2] - W[3 * a + 2]) * f); }
    }
    list.push([m, W]);
  }
  const low = (x, z) => { let y = Infinity; const i = Math.floor(x / C), j = Math.floor(z / C); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const q = cells.get((i + a) * 1e6 + (j + b)); if (q !== undefined && q < y) y = q; } return y; };
  const g = (x, z) => Math.min(terrSurf(x, z), terrSurf(x + 0.6, z), terrSurf(x - 0.6, z), terrSurf(x, z + 0.6), terrSurf(x, z - 0.6));
  let moved = 0, maxDrop = 0;
  for (const [m, W] of list) {
    const p = m.geometry.attributes.position;
    let ch = false;
    for (let i = 0; i < p.count; i++) {
      const x = W[3 * i], y = W[3 * i + 1], z = W[3 * i + 2];
      if (y > low(x, z) + 0.05) continue;
      const t = g(x, z) - FOOT_SINK_M;
      if (y <= t || y > t + FOOT_REACH_M) continue;
      p.setY(i, p.getY(i) - (y - t)); moved++; maxDrop = Math.max(maxDrop, y - t); ch = true;
    }
    if (ch) { p.needsUpdate = true; m.geometry.computeBoundingBox(); m.geometry.computeBoundingSphere(); }
  }
  return { moved, maxDropM: +maxDrop.toFixed(3) };
}
async function loadNeighbourShells() {
  if (nbShells.started || !ctx.available || !ctx.data) return;
  nbShells.started = true;
  const radius = ctx.data.radiusM || 250;
  let myY0 = terr.available ? terr.y0 : null;
  if (myY0 == null && entry.terrain !== false) myY0 = y0Of(await fetchJson(rel(typeof entry.terrain === 'string' ? entry.terrain : 'terrain.json'), true).catch(() => null));
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const one = async b => {
    const t0 = performance.now();
    const base = new URL(b.base || '', registryUrl), at = p => new URL(p, base).href;
    const rec = { id: b.id, name: b.name, external: !!b.external, status: 'pending', hides: [] };
    nbShells.list.push(rec);
    const nd = b.context && await fetchJson(at(b.context), true).catch(() => null);
    if (!nd || !nd.origin || !nd.target || !Array.isArray(nd.target.ring) || nd.target.ring.length < 3) { rec.status = 'no context.json'; return; }
    const nth = (nd.rotationDeg || 0) * Math.PI / 180;
    const map = (x, z) => { const [la, lo] = sceneToLLOf(nd.origin, nth, x, z); return llToScene(la, lo); };
    const ring = nd.target.ring.map(p => map(p[0], p[1]));
    const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length, cz = ring.reduce((s, p) => s + p[1], 0) / ring.length;
    rec.distM = +Math.hypot(cx - ctx.centre.x, cz - ctx.centre.y).toFixed(1);
    rec.ring = ring; rec.ringCentre = [cx, cz];
    if (rec.distM > radius) { rec.status = 'out of range'; return; }
    const shellUrl = at(b.shell || `${b.id}-shell.glb`);
    let g;
    try { g = await shellLoader().loadAsync(shellUrl); } catch (e) {
      rec.status = 'no shell file';
      console.info(`neighbour shell for ${b.id} not loaded (${shellUrl}); keeping the grey mass. Run tools/shell_extract.py --building ${b.id}.`);
      return;
    }
    const nbY0 = b.terrain === false ? null : y0Of(await fetchJson(at(typeof b.terrain === 'string' ? b.terrain : 'terrain.json'), true).catch(() => null));
    rec.dyM = myY0 != null && nbY0 != null ? +(nbY0 - myY0).toFixed(3) : 0;
    if (myY0 == null || nbY0 == null) console.info(`neighbour shell ${b.id}: no terrain placement for one of the two buildings; placed at the same L1 height`);
    const o = map(0, 0), ex = map(100, 0), ez = map(0, 100);
    const wrap = new THREE.Group();
    wrap.name = 'neighbour:' + b.id;
    wrap.userData.neighbourShell = b.id;
    wrap.add(g.scene);
    wrap.updateMatrixWorld(true);  // identity: edge lines below are taken in the wrapper's own frame
    let meshes = 0;
    const edgeParts = [], tmp = new THREE.Vector3();
    let ts = performance.now();
    const meshList = [];
    g.scene.traverse(m => { if (m.isMesh) meshList.push(m); });
    if (!b.external) {  // before the edge lines are taken
      const A = (ex[0] - o[0]) / 100, B = (ez[0] - o[0]) / 100, C = (ex[1] - o[1]) / 100, D = (ez[1] - o[1]) / 100;
      rec.feet = clampFeet(meshList, { map: (x, z) => [A * x + B * z + o[0], C * x + D * z + o[1]], dy: rec.dyM });
    }
    for (const m of meshList) {
      meshes++;
      m.castShadow = true; m.receiveShadow = true;
      m.userData.neighbourShell = b.id;
      for (const mt of Array.isArray(m.material) ? m.material : [m.material]) {
        if (!mt || mt.userData.tuned) continue;
        mt.userData.tuned = true;
        mt.polygonOffset = true; mt.polygonOffsetFactor = 1; mt.polygonOffsetUnits = 1;
        if (mt.map) mt.map.anisotropy = aniso;
        if (/glass|glaz/i.test(mt.name || '')) {
          mt.envMapIntensity = Math.max(mt.envMapIntensity ?? 1, 1.6);
          if (mt.roughness != null && mt.roughness > 0.15) mt.roughness = 0.1;
        }
      }
      if (b.external) continue;  // BIM detail (Grimes): crease lines of ~1M triangles would read as a wireframe and cost seconds
      const eg = edgesGeometry(m.geometry, 35), p = eg.attributes.position, arr = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) { tmp.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); arr[3 * i] = tmp.x; arr[3 * i + 1] = tmp.y; arr[3 * i + 2] = tmp.z; }
      eg.dispose();
      edgeParts.push(arr);
      if (performance.now() - ts > 12) { await new Promise(res => setTimeout(res, 0)); ts = performance.now(); }
    }
    const eb = new Float32Array(edgeParts.reduce((a, q) => a + q.length, 0));
    let k = 0; for (const q of edgeParts) { eb.set(q, k); k += q.length; }
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(eb, 3));
    const lines = new THREE.LineSegments(lg, nbEdgeMat);
    lines.frustumCulled = false; lines.renderOrder = 2; lines.visible = rs.edges;
    wrap.add(lines);
    // model -> scene: columns are the images of the neighbour's +x and +z axes (an affine map; scale differs from 1 by < 1e-5)
    wrap.matrix.set((ex[0] - o[0]) / 100, 0, (ez[0] - o[0]) / 100, o[0], 0, 1, 0, rec.dyM, (ex[1] - o[1]) / 100, 0, (ez[1] - o[1]) / 100, o[1], 0, 0, 0, 1);
    wrap.matrixAutoUpdate = false;
    wrap.updateMatrixWorld(true);
    wrap.traverse(c => { c.matrixAutoUpdate = false; });
    await precompile(wrap);
    nbShells.group.add(wrap);
    if (/footprint/.test(params.get('debug') || '')) {  // debug: the neighbour's own OSM outline as placed here (green), shell hidden with debug=footprint-noshell
      const pts = ring.concat([ring[0]]).map(q => new THREE.Vector3(q[0], groundAt(q[0], q[1]) + 0.4, q[1]));
      const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x00ff66, depthTest: false }));
      ln.renderOrder = 10; ln.matrixAutoUpdate = false; ctx.group.add(ln);
      if (/noshell/.test(params.get('debug'))) wrap.visible = false;
    }
    rec.meshList = meshList;
    pickRunsLater(meshList);
    rec.bbox = new THREE.Box3();
    for (const m of meshList) rec.bbox.expandByObject(m);
    Object.assign(rec, { status: 'loaded', meshes, edges: lines, wrap, rotDeg: +(Math.atan2(-(ex[1] - o[1]), ex[0] - o[0]) * 180 / Math.PI).toFixed(4), offset: [+o[0].toFixed(2), +o[1].toFixed(2)] });
    for (const n of ctx.data.neighbours || []) {
      if (!n.ring || n.ring.length < 3) continue;
      const ov = ringOverlap(n.ring, ring);
      if (ov >= NB_MASS_OVERLAP) { nbShells.hides.add(n.id); rec.hides.push({ id: n.id, name: n.name || null, overlap: +ov.toFixed(3), sameOsmWay: n.id === nd.target.osmId }); }
    }
    rebuildMasses();
    if (onShellLoaded) onShellLoaded(rec);
    rec.ms = Math.round(performance.now() - t0); rec.atMs = Math.round(performance.now());  // own load time; time since page start
    shadowDirty();
    requestRender();
  };
  await Promise.all(registry.buildings.filter(b => b.id !== entry.id && b.shell !== false).map(b => one(b).catch(e => {
    console.info('neighbour shell for', b.id, 'not used:', e && e.message);
  })));
  nbShells.done = true;
  ltRefit();  // trees fitted before the shells were all placed: fit again
}

// ---- other campus buildings: roof shapes from airborne lidar (tools/campus_lidar.py, work/campus-lidar/) ---------------------------
// buildings.json "campusBuildings" names campus-buildings.json; its "glb" (Draco) holds one node per OSM footprint (ids as in context.json)
// with a roof TIN from USGS 3DEP lidar (2021) and walls down to the lidar ground. Frame: x east / z south of info.origin in metres (mdeg
// rule), y absolute NAVD88. Placed like the modelled neighbours: frame (x, z) -> lat/lon -> this scene, as one affine map baked into the
// vertices, and y - y0 of this page's terrain placement. Shown: on a building page the ones that are context.json neighbours or whose
// centre lies within context radiusM; in the campus view all of them; in both only buildings whose whole footprint lies on this page's
// terrain grid (outside it nothing would stand on ground). The grey masses listed in replacesOsmIds are hidden for the buildings shown
// (and for footprints recorded as covered by one); masses without a lidar building stay. Without terrain (or with terrain switched off)
// the heights have nothing to stand on: the lidar buildings are not drawn and the grey masses return.
// Drawing: buildings are merged into spatial chunks (LIDAR_CHUNK_M squares, frustum-culled), one mesh per chunk for walls (vertex colour:
// calm neutral, OSM building:colour pulled in a third) and one for roofs (Map ground: one plain roof tone, the data have no roof:colour;
// Photo ground: the same Esri World Imagery drawn into one canvas texture over the shown roofs, z18 / z17 on phones). Soft crease lines,
// merged into one LineSegments, built time-sliced after the meshes. Context only, like the grey masses: in ctx.group (hidden with the
// surroundings), not in records (no picking, lists or walk collision), sink to plinths near the building while Look inside is open
// (massSinkVertex with per-vertex base / distance), cast and receive sun shadows (receive only on phones). Hover (desktop) names a
// building when OSM has a name; no selection.
const LIDAR_WALL = [0.80, 0.78, 0.74], LIDAR_ROOF = [0.69, 0.655, 0.60];  // sRGB; a touch lighter than the grey masses; roofs a little darker (the sky would turn a light grey roof blue)
const LIDAR_NOTE = 'Other buildings: roof shapes from USGS 3DEP lidar (2021), footprints from OpenStreetMap; not surveyed, no interiors';
const NUM_WORD = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen',
  'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
function lidarNote() {  // the one-line note: only the facts that hold on this page right now
  const n = lm.placed, trees = ltOn();  // lm / lt are declared further down; this runs only after the module has loaded
  const parts = ['Other buildings: roof shapes from USGS 3DEP lidar (2021), footprints from OpenStreetMap'];
  if (lidar.fac) parts.push(`window patterns are schematic (by building type; ${lidar.fac.photos} from photos)`);
  if (n) parts.push(`${NUM_WORD[n] || n} landmark exterior${n > 1 ? 's' : ''} approximated from photos`);
  if (trees) parts.push('trees from lidar');
  if (lidar.names) parts.push('building names from the UC Berkeley campus map, OpenStreetMap and Wikidata');
  parts.push('not surveyed, no interiors');
  return parts.length > 2 ? parts.join('; ') : LIDAR_NOTE;
}
// Building names (campus-building-names.json, keyed by OSM id = lidar node name): public names only for campus / UC / college /
// institution buildings; houses and unnamed buildings (private / unknown) are never named here. The review-only candidates are not read.
const PUBLIC_CAMPUS = new Set(['campus-park', 'uc', 'college', 'institution']);
const nameOf = id => { const r = lidar.names && lidar.names[id]; return r && r.name && PUBLIC_CAMPUS.has(r.campus) ? r : null; };
const shortUse = u => { if (!u) return null; if (u.length <= 64) return u; const c = u.lastIndexOf(',', 62); return u.slice(0, c > 24 ? c : 62) + ' …'; };
const nameLine = (r, tail) => [shortUse(r && r.use), r && r.yearBuilt ? 'built ' + r.yearBuilt : null, tail].filter(Boolean).join(' · ');
// Facades on the lidar walls (campus-building-facades.json): ONE patched wall material for every chunk. Per wall vertex: aFW = (metres
// along the wall re-cut into whole bays per straight wall run, so a window never wraps round a corner; metres above the wall foot) and
// aFid = row of the facade table (-1: plain wall); the table is a 4 x N float texture (texelFetch). Storeys from world y and the
// building's floor level, bays from aFW.x, windows by pattern (punched, ribbon, curtain, classical, blank, residential), base and top
// bands. Calm: dark glass with a faint frame, no emissive. Where a bay or a storey covers only a few pixels (and beyond uFacFar) the
// pattern gives way to its average tone, so the far campus does not shimmer. Sinks to the plain wall tone in Look inside.
const FAC_FAR = isPhone ? 320 : 1400;
function facadeUv(uv, idx, n, bay) {  // -> Float32Array(2n): u in bays per straight wall run (connected triangles), v = metres above the foot
  const par = new Int32Array(n);
  for (let i = 0; i < n; i++) par[i] = i;
  const find = i => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  for (let t = 0; t < idx.length; t += 3) { const a = find(idx[t]); par[find(idx[t + 1])] = a; par[find(idx[t + 2])] = a; }
  const lo = new Float32Array(n).fill(Infinity), hi = new Float32Array(n).fill(-Infinity);
  for (let i = 0; i < n; i++) { const r = find(i), u = uv.getX(i); if (u < lo[r]) lo[r] = u; if (u > hi[r]) hi[r] = u; }
  const W = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const r = find(i), L = hi[r] - lo[r], nb = Math.round(L / bay);
    W[2 * i] = nb >= 1 ? (uv.getX(i) - lo[r]) / L * nb : 0;  // runs shorter than half a bay: no windows
    W[2 * i + 1] = uv.getY(i);
  }
  return W;
}
const facadeCompile = facU => sh => {
  massSinkVertex(sh);
  sh.uniforms.uFacTab = facU.uFacTab; sh.uniforms.uFacFar = facU.uFacFar;
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aFW;\nattribute float aFid;\nvarying vec2 vFW;\nflat varying float vFid;\nvarying float vFY;\nvarying float vFSk;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFW = aFW; vFid = aFid; vFY = position.y; vFSk = uSinkK * (1.0 - smoothstep(uSinkR.x, uSinkR.y, aD));');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
uniform highp sampler2D uFacTab; uniform float uFacFar; varying vec2 vFW; flat varying float vFid; varying float vFY; varying float vFSk; float facGlass = 0.0;
float facH(float n) { return fract(sin(n * 12.9898) * 43758.5453); }`)
    .replace('#include <color_fragment>', `#include <color_fragment>
if (vFid > -0.5) {
  int r = int(vFid + 0.5);
  vec4 A = texelFetch(uFacTab, ivec2(0, r), 0), B = texelFetch(uFacTab, ivec2(1, r), 0), C = texelFetch(uFacTab, ivec2(2, r), 0), D = texelFetch(uFacTab, ivec2(3, r), 0);
  float sH = A.x, gfh = A.y, ww = A.w, wh = B.x, baseM = B.z, topM = B.w, g0 = C.w, eave = D.w;
  int pat = int(B.y + 0.5);
  vec3 wall = C.rgb, acc = D.rgb, body = wall;
  float hy = vFY - g0;
  float fl = hy < gfh ? 0.0 : 1.0 + floor((hy - gfh) / sH);
  float fy = hy < gfh ? hy / gfh : fract((hy - gfh) / sH);
  float bi = floor(vFW.x), bx = fract(vFW.x);
  // bands (kept at every distance): rusticated base, slab lines, plinth, cornice / parapet
  if (pat == 3 && hy < baseM) body = wall * (fract(hy / 0.55) < 0.06 ? 0.8 : 0.93);
  else if ((pat == 0 || pat == 1) && fy < 0.035) body = wall * 0.9;
  if (pat == 5 && hy < 0.6) body = wall * 0.8;
  if (vFY > eave - topM) body = mix(wall, acc, pat == 3 ? 0.22 : 0.1) * (vFY < eave - topM + 0.18 ? 0.78 : 1.0);
  // windows
  float sill = pat == 3 ? 0.22 : (1.0 - wh) * 0.55;
  bool canWin = vFW.y > 1.2 && hy > 0.4 && vFY < eave - topM - 0.2;
  bool win = false, frame = false;
  if (pat == 0 || pat == 3) {
    float wx = abs(bx - 0.5), hh = pat == 3 && fl == 0.0 ? wh * 0.9 : wh;
    win = wx < ww * 0.5 && fy > sill && fy < sill + hh;
    frame = win && (wx > ww * 0.5 - 0.03 || wx < 0.01 || fy < sill + 0.03);
  } else if (pat == 1) {
    win = fy > sill && fy < sill + wh;
    frame = win && bx < 0.04;
  } else if (pat == 2) {
    win = fy > 0.07 && fy < 0.93;
    frame = win && bx < 0.03;
  } else if (pat == 5) {
    float wx = abs(bx - 0.5);
    win = facH(bi * 7.0 + fl * 13.0 + vFid) > 0.28 && wx < ww * 0.5 && fy > 0.3 && fy < 0.3 + wh;
    frame = win && (wx > ww * 0.5 - 0.05 || fy < 0.33);
  }
  vec3 glass = mix(vec3(0.045, 0.055, 0.065), vec3(0.15, 0.18, 0.21), 0.35 + 0.3 * facH(bi + fl * 3.1 + vFid));
  vec3 near = body;
  if (win && canWin) { near = frame ? mix(wall, acc, 0.4) * 0.92 : glass; facGlass = frame ? 0.0 : 1.0; }
  // anti-aliasing: bays / storeys per pixel; the pattern fades to its average tone before it can alias, and beyond uFacFar
  float px = max(fwidth(vFW.x), fwidth(vFY) / sH);
  float k = (1.0 - smoothstep(0.09, 0.22, px)) * (1.0 - smoothstep(uFacFar * 0.6, uFacFar, length(vViewPosition)));
  float cov = canWin ? (pat == 1 ? wh : pat == 2 ? 0.8 : pat == 4 ? 0.0 : ww * wh * (pat == 5 ? 0.72 : 1.0)) : 0.0;
  vec3 far = mix(body, vec3(0.1, 0.12, 0.14), cov * 0.55);
  vec3 col = mix(mix(far, near, k), wall, vFSk);
  facGlass *= k * (1.0 - vFSk);
  diffuseColor.rgb *= col;
}`)
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.32, facGlass);');
};
const LIDAR_CHUNK_M = 300, LIDAR_EDGE_DEG = 40, LIDAR_EDGE_OPACITY = 0.26;
const lidar = { group: new THREE.Group(), status: 'not started', hides: new Set(), shown: [], meshes: [], edges: null, mats: null, photo: null, info: null,
  ms: {}, counts: {}, gen: 0, hidden: new Set(), edgeRanges: null, colourSource: null };
lidar.group.name = 'lidar-buildings';
lidar.group.visible = false;
ctx.group.add(lidar.group);
const lidarOn = () => lidar.status === 'loaded' && terr.on;
// Look inside: a lidar roof squashed to a plinth would keep its steep facets' normals and crease lines (dark streaks): roof normals turn
// up and the lines fade out as a building sinks
const lidarSinkNormal = sh => sh.vertexShader.replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n{ float skN = uSinkK * (1.0 - smoothstep(uSinkR.x, uSinkR.y, aD)); objectNormal = normalize(mix(objectNormal, vec3(0.0, 1.0, 0.0), skN)); }');
const lidarRoofSink = sh => { massSinkVertex(sh); sh.vertexShader = lidarSinkNormal(sh); };
// Map roofs: the roofs of OSM fallback boxes (aF = 1, no lidar roof: built after the 2021 flight) are hatched, fading out where the hatch
// would alias
const lidarRoofMap = sh => {
  lidarRoofSink(sh);
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aF;\nvarying float vF;\nvarying vec2 vHX;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvF = aF; vHX = position.xz;');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vF;\nvarying vec2 vHX;')
    .replace('#include <color_fragment>', `#include <color_fragment>
  if (vF > 0.5) { float u = (vHX.x + vHX.y) * 0.36, w = fwidth(u), f = abs(fract(u) - 0.5); diffuseColor.rgb *= 1.0 - 0.26 * (1.0 - smoothstep(0.2 - w, 0.2 + w, f)) * (1.0 - smoothstep(0.25, 0.5, w)); }`);
};
function lidarMaterials(facU) {
  const sinkMat = (m, key, fn) => { m.onBeforeCompile = fn || massSinkVertex; m.customProgramCacheKey = () => key; m.polygonOffset = true; m.polygonOffsetFactor = 1; m.polygonOffsetUnits = 1; return m; };
  const edge = new THREE.LineBasicMaterial({ color: 0x4b5563, transparent: true, opacity: LIDAR_EDGE_OPACITY, depthWrite: false });
  edge.onBeforeCompile = sh => {
    massSinkVertex(sh);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vSkE;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkE = uSinkK * (1.0 - smoothstep(uSinkR.x, uSinkR.y, aD));');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vSkE;').replace('#include <opaque_fragment>', 'diffuseColor.a *= 1.0 - vSkE;\n#include <opaque_fragment>');
  };
  edge.customProgramCacheKey = () => 'lidar-edges-v2';
  return {
    wall: facU ? sinkMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, name: 'lidar-wall' }), 'lidar-wall-facade-v1', facadeCompile(facU))
      : sinkMat(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, name: 'lidar-wall' }), 'lidar-wall-v1'),
    roof: sinkMat(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.95, metalness: 0, envMapIntensity: 0.55, name: 'lidar-roof' }), 'lidar-roof-v4', lidarRoofMap),
    edge, sinkMat
  };
}
function lidarCalm(k) {  // Look inside: the same calm-down as the grey masses (lighter, flatter, fainter lines)
  if (!lidar.mats) return;
  for (const m of [lidar.mats.wall, lidar.mats.roof, lidar.photo && lidar.photo.mat, ...lm.mats]) if (m && m.emissive) { m.emissive.setHex(0x8a8c90).multiplyScalar(k); m.emissiveIntensity = 1 - 0.5 * k; }
  lidar.mats.edge.opacity = LIDAR_EDGE_OPACITY - 0.14 * k;
}
async function loadLidarBuildings() {
  if (lidar.status !== 'not started') return;
  if (!registry.campusBuildings) { lidar.status = 'not configured'; return; }
  if (!ctx.available || !ctx.data) { lidar.status = 'no context'; return; }
  if (!terr.available) { lidar.status = 'no terrain'; console.info('campus lidar buildings need terrain.json (their heights are absolute); keeping the grey masses'); return; }
  lidar.status = 'loading';
  const t0 = performance.now();
  const coloursP = registry.campusBuildingColours ? fetchJson(new URL(registry.campusBuildingColours, registryUrl).href, true).catch(() => null) : Promise.resolve(null);
  const opt = k => registry[k] ? fetchJson(new URL(registry[k], registryUrl).href, true).catch(() => null) : Promise.resolve(null);
  const namesP = opt('campusBuildingNames'), facP = renderer.capabilities.isWebGL2 ? opt('campusBuildingFacades') : Promise.resolve(null);  // float table needs WebGL2: else plain walls
  const jUrl = new URL(registry.campusBuildings, registryUrl).href;
  const info = await fetchJson(jUrl, true).catch(() => null);
  let g = null;
  if (info && info.origin) g = await shellLoader().loadAsync(new URL(info.glb || 'campus-buildings.glb', jUrl).href).catch(() => null);
  if (!g) { lidar.status = 'no file'; console.info(`campus buildings not loaded (${jUrl}); keeping the grey masses. Run tools/campus_lidar.py.`); return; }
  lidar.info = info;
  lidar.ms.fetchDecode = Math.round(performance.now() - t0);
  let ts = performance.now();
  const breathe = async () => { if (performance.now() - ts > 12) { await new Promise(r => setTimeout(r, 0)); ts = performance.now(); } };
  // frame -> scene: images of (0,0), (100,0), (0,100); the map is affine at this scale (scale differs from 1 by < 1e-5)
  const map = (x, z) => { const [la, lo] = sceneToLLOf(info.origin, 0, x, z); return llToScene(la, lo); };
  const o = map(0, 0), ex = map(100, 0), ez = map(0, 100);
  const A = (ex[0] - o[0]) / 100, B = (ez[0] - o[0]) / 100, C = (ex[1] - o[1]) / 100, D = (ez[1] - o[1]) / 100, y0 = terr.y0;
  const gx0 = terr.x0 + 1, gx1 = terr.x0 + (terr.nx - 1) * terr.sp - 1, gz0 = terr.z0 + 1, gz1 = terr.z0 + (terr.nz - 1) * terr.sp - 1;
  const radius = ctx.data.radiusM || 250, ctxIds = new Set((ctx.data.neighbours || []).map(n => n.id));
  const root = g.scene.getObjectByName('campus-buildings') || g.scene;
  const tmpC = new THREE.Color(), skip = { offTerrain: 0, outOfRange: 0 };
  const shown = [];
  const [namesJ, facJ] = await Promise.all([namesP, facP]);
  const FB = facJ && facJ.buildings ? facJ.buildings : null;
  if (namesJ && namesJ.buildings) lidar.names = namesJ.buildings;
  for (const node of root.children) {
    const ud = node.userData || {}, id = ud.osmId || node.name;
    const fac = FB && !ud.canopy && FB[id] && FB[id].storeyH > 0 ? FB[id] : null;
    const parts = [];
    node.traverse(m => { if (m.isMesh) parts.push(m); });
    if (!parts.length) continue;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, baseY = Infinity, topY = -Infinity, sx = 0, sz = 0, nv = 0;
    const conv = parts.map(m => {
      const roof = /roof/.test(m.material.name || ''), pos = m.geometry.attributes.position, nor = m.geometry.attributes.normal, n = pos.count;
      const P = new Float32Array(n * 3), N = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const x = pos.getX(i), z = pos.getZ(i), X = A * x + B * z + o[0], Z = C * x + D * z + o[1], Y = pos.getY(i) - y0;
        P[3 * i] = X; P[3 * i + 1] = Y; P[3 * i + 2] = Z;
        if (X < x0) x0 = X; if (X > x1) x1 = X; if (Z < z0) z0 = Z; if (Z > z1) z1 = Z; if (Y < baseY) baseY = Y; if (Y > topY) topY = Y;
        sx += X; sz += Z; nv++;
        if (nor) { const a = nor.getX(i), c = nor.getZ(i), u = A * a + B * c, w = C * a + D * c, l = Math.hypot(u, nor.getY(i), w) || 1; N[3 * i] = u / l; N[3 * i + 1] = nor.getY(i) / l; N[3 * i + 2] = w / l; }
      }
      if (!roof && !ud.canopy) {  // wall feet: never above the ground as drawn here (the drawn terrain is smoothed; the data's walls end 0.5 m under the raw lidar ground)
        const low = new Map(), key = i => Math.round(P[3 * i] * 50) + ':' + Math.round(P[3 * i + 2] * 50);
        for (let i = 0; i < n; i++) { const k = key(i), y = low.get(k); if (y === undefined || P[3 * i + 1] < y) low.set(k, P[3 * i + 1]); }
        for (let i = 0; i < n; i++) {  // every vertex at the foot of its wall column (corners repeat in adjacent quads)
          if (P[3 * i + 1] > low.get(key(i)) + 1e-3) continue;
          const t = terrSurf(P[3 * i], P[3 * i + 2]) - 0.3;
          if (P[3 * i + 1] > t) { P[3 * i + 1] = t; if (t < baseY) baseY = t; }
        }
      }
      const idx = m.geometry.index ? Uint32Array.from(m.geometry.index.array) : Uint32Array.from({ length: n }, (_, i) => i);
      const hex = ((m.material.name || '').match(/-([0-9a-f]{6})$/i) || [])[1] || (ud.wallColour ? ud.wallColour.replace('#', '') : null);
      const W = !roof && fac && m.geometry.attributes.uv ? facadeUv(m.geometry.attributes.uv, idx, n, fac.bayW || 3.2) : null;
      return { roof, P, N, idx, n, hex, W };
    });
    const cx = sx / nv, cz = sz / nv;
    if (x0 < gx0 || x1 > gx1 || z0 < gz0 || z1 > gz1) { skip.offTerrain++; continue; }
    if (!campusMode && !ctxIds.has(id) && Math.hypot(cx - ctx.centre.x, cz - ctx.centre.y) > radius) { skip.outOfRange++; continue; }
    let dist = Infinity;  // to this building's plan rectangle, for the Look-inside sink
    for (const c of conv) for (let i = 0; i < c.n; i += 2) dist = Math.min(dist, rectDist(c.P[3 * i], c.P[3 * i + 2]));
    shown.push({ id, name: ud.name || null, quality: ud.quality || null, canopy: !!ud.canopy, conv, box: [x0, x1, z0, z1], baseY, topY, dist, centre: [cx, cz], wallHex: ud.wallColour || null,
      fac: fac && conv.some(c => c.W) ? fac : null });
    await breathe();
  }
  // grey masses to hide: replacesOsmIds of the buildings shown, and footprints recorded as covered by one of them
  const shownIds = new Set(shown.map(b => b.id)), rep = new Set(info.replacesOsmIds || []);
  lidar.hides = new Set([...shownIds].filter(i => rep.has(i)));
  for (const f of info.coveredFootprints || []) if (shownIds.has(f.coveredBy) && rep.has(f.id)) lidar.hides.add(f.id);
  // per-building colours (campus-building-colours.json): the viewer's own palette by roof class / pitch / building type, not the sampled colours
  const colours = await coloursP;
  lidar.colourSource = colours && colours.buildings ? 'campus-building-colours.json (roof class, pitch, type; own palette)' : 'none (plain tones)';
  for (const b of shown) Object.assign(b, lidarColours(b, colours && colours.buildings ? colours.buildings[b.id] : null));
  // facade table: one row of 4 RGBA float texels per building with a facade (walls take its colours; parapets the same wall tone)
  const facRows = shown.filter(b => b.fac);
  let facU = null;
  if (facRows.length) {
    const tab = new Float32Array(facRows.length * 16), lin = new THREE.Color();
    facRows.forEach((b, k) => {
      const f = b.fac, o = k * 16;
      b.fid = k;
      lin.set(f.wall); const w = [lin.r, lin.g, lin.b]; lin.set(f.accent); const a = [lin.r, lin.g, lin.b];  // hex -> linear
      tab.set([f.storeyH, f.groundFloorH || f.storeyH, f.bayW, f.winW, f.winH, f.patternId, f.baseM || 0, f.topM || 0, w[0], w[1], w[2], f.groundM - y0, a[0], a[1], a[2], f.eaveM - y0], o);
      const s = parseInt(f.wall.slice(1), 16); b.wallRGB = [(s >> 16 & 255) / 255, (s >> 8 & 255) / 255, (s & 255) / 255];  // sRGB, for the parapets
      b.facMul = 1 + ((idHash(b.id) % 5) - 2) * 0.012;  // subtle per-building variation on top of the file's colour
    });
    const tex = new THREE.DataTexture(tab, 4, facRows.length, THREE.RGBAFormat, THREE.FloatType);
    tex.needsUpdate = true;
    facU = { uFacTab: { value: tex }, uFacFar: { value: FAC_FAR } };
    lidar.fac = { rows: facRows.length, photos: facRows.filter(b => b.fac.src === 'photos').length, tex, u: facU };
  }
  lidarRoofDetail(shown, colours && colours.buildings, info, y0);
  // chunks: one wall mesh and one roof mesh each
  const mats = lidar.mats = lidarMaterials(facU);
  const chunks = new Map();
  shown.forEach((b, bi) => {
    const k = Math.floor(b.centre[0] / LIDAR_CHUNK_M) + ',' + Math.floor(b.centre[1] / LIDAR_CHUNK_M);
    if (!chunks.has(k)) chunks.set(k, { wall: [], roof: [] });
    for (const c of b.conv) chunks.get(k)[c.roof ? 'roof' : 'wall'].push([bi, c]);
  });
  let tris = 0;
  const build = (list, kind) => {
    let nV = 0, nI = 0;
    for (const [, c] of list) { nV += c.n; nI += c.idx.length; }
    const P = new Float32Array(nV * 3), N = new Float32Array(nV * 3), aB = new Float32Array(nV), aD = new Float32Array(nV), I = new Uint32Array(nI);
    const col = new Float32Array(nV * 3), starts = [], bids = [], aF = kind === 'roof' ? new Float32Array(nV) : null;  // aF: 1 = roof of an OSM fallback box (hatched)
    const fW = kind === 'wall' && facU ? new Float32Array(nV * 2) : null, fId = fW ? new Float32Array(nV).fill(-1) : null;  // facade uv / table row
    let v = 0, q = 0;
    for (const [bi, c] of list) {
      const b = shown[bi];
      starts.push(v); bids.push(bi);
      P.set(c.P, v * 3); N.set(c.N, v * 3); aB.fill(b.baseY, v, v + c.n); aD.fill(b.dist, v, v + c.n);
      for (let i = 0; i < c.idx.length; i++) I[q + i] = c.idx[i] + v;
      if (fW && c.W && b.fid != null) {
        fW.set(c.W, v * 2); fId.fill(b.fid, v, v + c.n);
        col.fill(b.facMul, v * 3, (v + c.n) * 3);  // the facade shader brings the colour; the vertex colour is only the variation
        v += c.n; q += c.idx.length;
        continue;
      }
      if (c.C) for (let i = 0; i < c.n; i++) { tmpC.setRGB(c.C[3 * i], c.C[3 * i + 1], c.C[3 * i + 2], THREE.SRGBColorSpace); col[3 * (v + i)] = tmpC.r; col[3 * (v + i) + 1] = tmpC.g; col[3 * (v + i) + 2] = tmpC.b; }  // per-vertex roof tones (lidarRoofDetail)
      else {
        const s3 = kind === 'wall' ? b.wallRGB : b.roofRGB;  // sRGB 0-1
        tmpC.setRGB(s3[0], s3[1], s3[2], THREE.SRGBColorSpace);
        if (kind === 'wall' && !b.coloured && c.hex) tmpC.lerp(new THREE.Color('#' + c.hex), 0.33);  // no colours file: OSM building:colour pulled in a third (as before)
        for (let i = 0; i < c.n; i++) { col[3 * (v + i)] = tmpC.r; col[3 * (v + i) + 1] = tmpC.g; col[3 * (v + i) + 2] = tmpC.b; }
      }
      if (aF) aF.fill(b.quality === 'osm-fallback' ? 1 : 0, v, v + c.n);
      v += c.n; q += c.idx.length;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    geo.setAttribute('aB', new THREE.BufferAttribute(aB, 1)); geo.setAttribute('aD', new THREE.BufferAttribute(aD, 1));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    if (aF) geo.setAttribute('aF', new THREE.BufferAttribute(aF, 1));
    if (fW) { geo.setAttribute('aFW', new THREE.BufferAttribute(fW, 2)); geo.setAttribute('aFid', new THREE.BufferAttribute(fId, 1)); }
    geo.setIndex(new THREE.BufferAttribute(I, 1));
    geo.computeBoundingBox(); geo.computeBoundingSphere();
    tris += nI / 3;
    const mesh = new THREE.Mesh(geo, kind === 'wall' ? mats.wall : mats.roof);
    mesh.castShadow = !isPhone; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
    mesh.userData.lidar = kind; mesh.userData.starts = starts; mesh.userData.bids = bids;
    lidar.group.add(mesh); lidar.meshes.push(mesh);
  };
  for (const ch of chunks.values()) { if (ch.wall.length) build(ch.wall, 'wall'); if (ch.roof.length) build(ch.roof, 'roof'); await breathe(); }
  lidar.shown = shown;
  lidar.counts = { inFile: root.children.length, shown: shown.length, hiddenMasses: [...lidar.hides].filter(i => ctxIds.has(i)).length,
    additions: shown.filter(b => !ctxIds.has(b.id)).length, fallback: shown.filter(b => b.quality === 'osm-fallback').length, chunks: chunks.size, meshes: lidar.meshes.length, triangles: tris, ...skip };
  g.scene.traverse(m => { if (m.isMesh) m.geometry.dispose(); });  // the merged copies are what is drawn
  await precompile(lidar.group);
  lidar.status = 'loaded';
  lidar.ms.build = Math.round(performance.now() - t0 - lidar.ms.fetchDecode);
  if (ctx.groundStyle === 'photo') lidarRoofStyle();
  if (calmK > 0) lidarCalm(calmK);
  rebuildMasses();  // the replaced grey masses go in the same frame as the lidar buildings appear
  czTint();  // construction check finished first: its buildings take the scaffold tone now
  buildPlaceNames();  // building names (the landmark names follow when the models are placed)
  updateContext();
  syncControls();
  shadowDirty();
  lidar.ms.shown = Math.round(performance.now() - t0);
  lidar.atMs = Math.round(performance.now());
  loadLandmarks().catch(e => { lm.status = 'failed'; console.info('campus landmarks not loaded:', e && e.message); });  // in parallel with the crease lines
  // crease lines: one LineSegments for everything, built time-sliced after the meshes are up
  const parts = [], tmpE = [];
  for (const b of shown) {
    let n = 0;
    if (lidar.hidden.has(b.id)) { parts.push(new Float32Array(0)); tmpE.push([0, b.baseY, b.dist]); b.conv = null; continue; }  // replaced by a landmark model already
    for (const c of b.conv) n += c.idx.length;
    const pos = new Float32Array(n * 3);
    let k = 0;
    for (const c of b.conv) for (let i = 0; i < c.idx.length; i++, k++) { const j = c.idx[i] * 3; pos[3 * k] = c.P[j]; pos[3 * k + 1] = c.P[j + 1]; pos[3 * k + 2] = c.P[j + 2]; }
    const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const eg = edgesGeometry(tg, LIDAR_EDGE_DEG), ea = eg.attributes.position.array;
    tg.dispose(); eg.dispose();
    parts.push(ea); tmpE.push([ea.length / 3, b.baseY, b.dist]);
    b.conv = null;  // vertex copies no longer needed (the merged buffers hold them)
    await breathe();
  }
  const eb = new Float32Array(parts.reduce((s, p) => s + p.length, 0)), nE = eb.length / 3, eB = new Float32Array(nE), eD = new Float32Array(nE);
  let off = 0, vo = 0;
  lidar.edgeRanges = new Map();
  parts.forEach((p, i) => { eb.set(p, off); off += p.length; const [cnt, by, bd] = tmpE[i]; eB.fill(by, vo, vo + cnt); eD.fill(bd, vo, vo + cnt); lidar.edgeRanges.set(shown[i].id, [vo, cnt]); vo += cnt; });
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.BufferAttribute(eb, 3)); lg.setAttribute('aB', new THREE.BufferAttribute(eB, 1)); lg.setAttribute('aD', new THREE.BufferAttribute(eD, 1));
  const lines = new THREE.LineSegments(lg, mats.edge);
  lines.matrixAutoUpdate = false; lines.frustumCulled = false; lines.renderOrder = 2; lines.visible = rs.edges;
  lines.userData.lidar = 'edges';
  lidar.group.add(lines); lidar.edges = lines;
  lidar.counts.edgeSegments = nE / 2;
  lidar.ms.edges = Math.round(performance.now() - t0 - lidar.ms.shown);
  if (lidar.hidden.size) lidarHide([...lidar.hidden]);  // a landmark placed while the lines were being built
  requestRender();
}
// Photo ground: the roofs take the same Esri World Imagery as the ground, from one canvas over the shown roofs (z18; z17 on phones or when
// z18 would need more than 12 x 12 tiles). Map ground: one plain roof tone (the canvas and its texture are dropped).
function lidarRoofStyle() {
  if (lidar.status !== 'loaded') return;
  const roofs = lidar.meshes.filter(m => m.userData.lidar === 'roof');
  if (ctx.groundStyle !== 'photo') {
    lidar.gen++;
    for (const m of roofs) m.material = lidar.mats.roof;
    if (lidar.photo) { lidar.photo.tex.dispose(); lidar.photo.mat.dispose(); lidar.photo = null; }
    requestRender();
    return;
  }
  if (!lidar.photo) {
    let la0 = Infinity, la1 = -Infinity, lo0 = Infinity, lo1 = -Infinity;
    for (const b of lidar.shown) for (const [x, z] of [[b.box[0], b.box[2]], [b.box[1], b.box[2]], [b.box[0], b.box[3]], [b.box[1], b.box[3]]]) {
      const [la, lo] = sceneToLL(x, z); la0 = Math.min(la0, la); la1 = Math.max(la1, la); lo0 = Math.min(lo0, lo); lo1 = Math.max(lo1, lo);
    }
    let Z = isPhone ? 17 : 18, tx, ty, X0, X1, Y0, Y1;
    for (;;) {
      const N = 2 ** Z;
      tx = lon => (lon + 180) / 360 * N; ty = lat => (1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * N;
      X0 = Math.floor(tx(lo0)); X1 = Math.floor(tx(lo1)); Y0 = Math.floor(ty(la1)); Y1 = Math.floor(ty(la0));
      if ((X1 - X0 + 1) * (Y1 - Y0 + 1) <= 144 || Z <= 16) break;
      Z--;
    }
    const nx = X1 - X0 + 1, ny = Y1 - Y0 + 1, cv = document.createElement('canvas');
    cv.width = nx * 256; cv.height = ny * 256;
    const c2 = cv.getContext('2d');
    c2.fillStyle = '#8d8c88'; c2.fillRect(0, 0, cv.width, cv.height);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace; tex.flipY = false; tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const mat = lidar.mats.sinkMat(new THREE.MeshStandardMaterial({ map: tex, color: new THREE.Color(0.97, 0.97, 0.97), roughness: 0.95, metalness: 0, envMapIntensity: 0.45, name: 'lidar-roof-photo' }), 'lidar-roof-photo-v3');
    const texel = 156543.03 * Math.cos(ctx.data.origin.lat * Math.PI / 180) / 2 ** Z;  // metres per canvas pixel
    mat.onBeforeCompile = sh => {  // like the photo ground: where one texel covers several pixels (close views) keep only the colour, calmed
      lidarRoofSink(sh);
      sh.uniforms.uPx = imgU.uPx; sh.uniforms.uStyle = imgU.uStyle; sh.uniforms.uTexel = { value: texel };
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vRDist;').replace('#include <project_vertex>', '#include <project_vertex>\nvRDist = length(mvPosition.xyz);');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vRDist;\nuniform float uPx, uStyle, uTexel;')
        .replace('#include <map_fragment>', `
#ifdef USE_MAP
  float mag = smoothstep(2.0, 9.0, uPx * uTexel / max(vRDist, 0.1)) * uStyle;
  vec4 sampledDiffuseColor = texture2D(map, vMapUv, mag * 3.5);
  float lum = dot(sampledDiffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, mix(vec3(lum), sampledDiffuseColor.rgb, 0.5) * vec3(0.95, 0.95, 0.93), mag);
  diffuseColor *= sampledDiffuseColor;
#endif`);
    };
    lidar.photo = { tex, mat, z: Z, tiles: nx * ny, loaded: 0, failed: 0, px: [cv.width, cv.height] };
    for (const m of roofs) {  // uv from each vertex's lat/lon into the canvas
      const p = m.geometry.attributes.position, uv = new Float32Array(p.count * 2);
      for (let i = 0; i < p.count; i++) { const [la, lo] = sceneToLL(p.getX(i), p.getZ(i)); uv[2 * i] = (tx(lo) - X0) / nx; uv[2 * i + 1] = (ty(la) - Y0) / ny; }
      m.geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    }
    const gen = ++lidar.gen, ph = lidar.photo;
    let pend = false;
    const upd = () => { if (pend) return; pend = true; setTimeout(() => { pend = false; if (gen === lidar.gen) { tex.needsUpdate = true; requestRender(); } }, 120); };
    for (let x = X0; x <= X1; x++) for (let y = Y0; y <= Y1; y++) {
      const im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = () => { if (gen !== lidar.gen) return; c2.drawImage(im, (x - X0) * 256, (y - Y0) * 256); ph.loaded++; upd(); };
      im.onerror = () => { if (gen === lidar.gen) ph.failed++; };
      im.src = GROUND_STYLES.photo.url(Z, x, y);
    }
  }
  for (const m of roofs) m.material = lidar.photo.mat;
  if (calmK > 0) lidarCalm(calmK);
  requestRender();
}
function lidarBuildingAt(hit) {  // building of a ray hit on a merged chunk mesh (vertex index -> building by the start offsets)
  const st = hit.object.userData.starts, v = hit.face ? hit.face.a : -1;
  if (!st || v < 0) return null;
  let lo = 0, hi = st.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (st[mid] <= v) lo = mid; else hi = mid - 1; }
  return lidar.shown[hit.object.userData.bids[lo]] || null;
}
// Per-building colours. LICENCE CHOICE: the imagery-sampled roof colours in campus-building-colours.json (roof / roofRaw / roofLab) are not
// drawn. Only the roof class and the lidar pitch pick a tone from this fixed palette, and walls use the file's wall colour only where it comes
// from an OSM tag (wallSrc osm); otherwise a rule by roof class / building type, varied per building by a stable hash of its id. sRGB 0-1.
const LIDAR_PAL = {
  roof: { tile: [0.64, 0.38, 0.29], light: [0.76, 0.73, 0.67], lightPitched: [0.71, 0.67, 0.61], dark: [0.57, 0.55, 0.51], darkPitched: [0.57, 0.52, 0.47],
    vegetated: [0.56, 0.61, 0.50], solar: [0.34, 0.38, 0.43], metal: [0.56, 0.61, 0.57] },  // tile = the plan buildings' clay tile, muted
  stone: [0.85, 0.82, 0.76],  // classical tile-roofed campus buildings: light warm granite / stone
  concrete: [0.79, 0.78, 0.75],  // mid-century and later campus buildings
  neutral: [0.81, 0.79, 0.75],  // other non-residential buildings
  house: [[0.84, 0.79, 0.70], [0.78, 0.73, 0.64], [0.71, 0.67, 0.60], [0.81, 0.79, 0.74], [0.68, 0.63, 0.56], [0.82, 0.76, 0.66], [0.75, 0.74, 0.70]]  // stucco / painted wood, muted
};
const HOUSE_TYPES = new Set(['house', 'detached', 'semidetached_house', 'terrace', 'bungalow', 'residential', 'apartments', 'cabin', 'garage', 'garages', 'shed', 'carport']);
const idHash = id => { let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };
function lidarColours(b, c) {  // -> { wallRGB, roofRGB, coloured, roofClass }
  const hsh = idHash(b.id), vv = 1 + ((hsh % 9) - 4) * 0.01, vr = 1 + (((hsh >>> 4) % 7) - 3) * 0.012, mul = (a, k) => a.map(x => Math.min(1, x * k));
  if (!c) return { wallRGB: mul(LIDAR_WALL, vv), roofRGB: LIDAR_ROOF, coloured: false, roofClass: null };
  const P = LIDAR_PAL, cls = P.roof[c.roofClass] ? c.roofClass : 'light', pitched = c.pitch === 'pitched';
  const roof = cls === 'light' && pitched ? P.roof.lightPitched : cls === 'dark' && pitched ? P.roof.darkPitched : P.roof[cls];
  let wall;
  if (c.wallSrc === 'osm' && /^#[0-9a-f]{6}$/i.test(c.wall || '')) { const q = new THREE.Color(c.wall); wall = [q.r, q.g, q.b]; }  // Color(hex) holds linear values here: back to sRGB below
  const house = HOUSE_TYPES.has(c.building) && !(c.onCampus && /apartments|residential/.test(c.building));
  if (wall) { const q = new THREE.Color().setRGB(wall[0], wall[1], wall[2]).convertLinearToSRGB(); wall = [q.r, q.g, q.b]; }
  else if (house || (cls === 'tile' && !c.onCampus)) wall = P.house[hsh % P.house.length];
  else if (cls === 'tile') wall = mul(P.stone, vv);
  else if (c.onCampus) wall = mul(P.concrete, vv);
  else wall = mul(P.neutral, vv);
  return { wallRGB: wall, roofRGB: mul(roof, vr), coloured: true, roofClass: cls };
}
// Flat roofs that read as roofs (Map ground; vertex colours and a few triangles in the same roof chunk meshes): flat lidar roofs get a
// tone clearly apart from the walls (by roof class), a low parapet with a light coping along the roof outline (boundary edges of
// near-level roof triangles; also on the flat parts of complex roofs), and roof parts more than 1.5 m above the main roof level (plant,
// penthouses, as the lidar shows them) a cool mechanical grey. Pitched roofs keep their tone. OSM fallback boxes (no lidar roof) get a
// light neutral top that the roof shader hatches (aF).
const ROOF_FLAT = { light: [0.59, 0.57, 0.53], dark: [0.47, 0.455, 0.43], vegetated: [0.55, 0.60, 0.49], solar: [0.34, 0.38, 0.43], metal: [0.56, 0.61, 0.57], tile: [0.64, 0.38, 0.29] };
const ROOF_MECH = [0.72, 0.73, 0.75], ROOF_FALLBACK = [0.86, 0.85, 0.82], PARAPET_H = 0.6, PARAPET_W = 0.35;
function lidarRoofDetail(shown, cb, info, y0) {
  const byId = new Map((info.buildings || []).map(r => [r.osmId, r]));
  const stats = { flat: 0, parapetEdges: 0, mechVerts: 0, fallback: 0 };
  for (const b of shown) {
    const c = cb ? cb[b.id] : null, rec = byId.get(b.id) || {}, pitch = c ? c.pitch : null;
    b.pitch = pitch;
    const roofs = b.conv.filter(q => q.roof);
    if (b.quality === 'osm-fallback') {
      stats.fallback++;
      b.roofRGB = ROOF_FALLBACK;
      continue;
    }
    if (!roofs.length || !(pitch === 'flat' || pitch === 'complex')) continue;
    const flat = pitch === 'flat', main = Number.isFinite(rec.mainRoofM) ? rec.mainRoofM - y0 : null;
    if (flat || b.roofClass === 'light' || b.roofClass === 'dark') { if (flat) stats.flat++; else stats.complex = (stats.complex || 0) + 1; b.roofRGB = (ROOF_FLAT[b.roofClass] || ROOF_FLAT.light).map(x => x * (b.roofRGB[0] / ((LIDAR_PAL.roof[b.roofClass] || LIDAR_PAL.roof.light)[0] || 1))); }  // keep the per-building variation
    const roofC = b.roofRGB, cope = b.wallRGB.map(x => Math.min(1, x * 1.05)), inner = roofC.map(x => x * 0.82);
    for (const q of roofs) {
      // boundary edges: used by one triangle only
      const P = q.P, idx = q.idx, key = (i, j) => { const a = i < j ? i : j, bb = i < j ? j : i; return a * 1048576 + bb; };
      const vk = i => Math.round(P[3 * i] * 20) + ':' + Math.round(P[3 * i + 1] * 20) + ':' + Math.round(P[3 * i + 2] * 20);  // weld repeated corners
      const weld = new Map(), wid = new Int32Array(q.n);
      for (let i = 0; i < q.n; i++) { const k = vk(i); if (!weld.has(k)) weld.set(k, i); wid[i] = weld.get(k); }
      const cnt = new Map();
      for (let t = 0; t < idx.length; t += 3) for (let e = 0; e < 3; e++) { const k = key(wid[idx[t + e]], wid[idx[t + (e + 1) % 3]]); cnt.set(k, (cnt.get(k) || 0) + 1); }
      const C = new Float32Array(q.n * 3);
      for (let i = 0; i < q.n; i++) {
        const mech = flat && main != null && P[3 * i + 1] > main + 1.5;
        if (mech) stats.mechVerts++;
        const s3 = mech ? ROOF_MECH : roofC;
        C[3 * i] = s3[0]; C[3 * i + 1] = s3[1]; C[3 * i + 2] = s3[2];
      }
      const addP = [], addN = [], addC = [], addI = [];
      let nv = q.n;
      const vert = (x, y, z, nx, ny, nz, s3) => { addP.push(x, y, z); addN.push(nx, ny, nz); addC.push(s3[0], s3[1], s3[2]); return nv++; };
      for (let t = 0; t < idx.length; t += 3) {
        const ia = idx[t], ib = idx[t + 1], ic = idx[t + 2];
        // near-level triangle only (face normal)
        const ux = P[3 * ib] - P[3 * ia], uy = P[3 * ib + 1] - P[3 * ia + 1], uz = P[3 * ib + 2] - P[3 * ia + 2];
        const wx = P[3 * ic] - P[3 * ia], wy = P[3 * ic + 1] - P[3 * ia + 1], wz = P[3 * ic + 2] - P[3 * ia + 2];
        const fx = uy * wz - uz * wy, fy = uz * wx - ux * wz, fz = ux * wy - uy * wx, fl = Math.hypot(fx, fy, fz) || 1;
        if (Math.abs(fy / fl) < 0.97) continue;
        for (let e = 0; e < 3; e++) {
          const a = idx[t + e], bq = idx[t + (e + 1) % 3], o = idx[t + (e + 2) % 3];
          if (cnt.get(key(wid[a], wid[bq])) !== 1) continue;
          const ax = P[3 * a], ay = P[3 * a + 1], az = P[3 * a + 2], bx = P[3 * bq], by = P[3 * bq + 1], bz = P[3 * bq + 2];
          const ex = bx - ax, ez = bz - az, el = Math.hypot(ex, ez);
          if (el < 0.05) continue;
          let nx = -ez / el, nz = ex / el;  // inward = towards the opposite vertex
          if ((P[3 * o] - ax) * nx + (P[3 * o + 2] - az) * nz < 0) { nx = -nx; nz = -nz; }
          const w = PARAPET_W, H = PARAPET_H;
          // outer face (wall plane, outward normal), coping (up), inner face (inward)
          const o0 = vert(ax, ay, az, -nx, 0, -nz, b.wallRGB), o1 = vert(bx, by, bz, -nx, 0, -nz, b.wallRGB), o2 = vert(bx, by + H, bz, -nx, 0, -nz, cope), o3 = vert(ax, ay + H, az, -nx, 0, -nz, cope);
          const c0 = vert(ax, ay + H, az, 0, 1, 0, cope), c1 = vert(bx, by + H, bz, 0, 1, 0, cope), c2 = vert(bx + nx * w, by + H, bz + nz * w, 0, 1, 0, cope), c3 = vert(ax + nx * w, ay + H, az + nz * w, 0, 1, 0, cope);
          const i0 = vert(ax + nx * w, ay + H, az + nz * w, nx, 0, nz, inner), i1 = vert(bx + nx * w, by + H, bz + nz * w, nx, 0, nz, inner), i2 = vert(bx + nx * w, by - 0.05, bz + nz * w, nx, 0, nz, inner), i3 = vert(ax + nx * w, ay - 0.05, az + nz * w, nx, 0, nz, inner);
          // winding: front faces look along the stored normal
          const quad = (p0, p1, p2, p3, nxx, nyy, nzz) => {
            const q0 = 3 * (p0 - q.n), q1 = 3 * (p1 - q.n), q2 = 3 * (p2 - q.n);
            const ux2 = addP[q1] - addP[q0], uy2 = addP[q1 + 1] - addP[q0 + 1], uz2 = addP[q1 + 2] - addP[q0 + 2], wx2 = addP[q2] - addP[q0], wy2 = addP[q2 + 1] - addP[q0 + 1], wz2 = addP[q2 + 2] - addP[q0 + 2];
            const d = (uy2 * wz2 - uz2 * wy2) * nxx + (uz2 * wx2 - ux2 * wz2) * nyy + (ux2 * wy2 - uy2 * wx2) * nzz;
            if (d >= 0) addI.push(p0, p1, p2, p0, p2, p3); else addI.push(p0, p2, p1, p0, p3, p2);
          };
          quad(o0, o1, o2, o3, -nx, 0, -nz); quad(c0, c1, c2, c3, 0, 1, 0); quad(i0, i1, i2, i3, nx, 0, nz);
          stats.parapetEdges++;
        }
      }
      if (addP.length) {
        const n2 = nv, P2 = new Float32Array(n2 * 3), N2 = new Float32Array(n2 * 3), C2 = new Float32Array(n2 * 3), I2 = new Uint32Array(idx.length + addI.length);
        P2.set(P); P2.set(addP, q.n * 3); N2.set(q.N); N2.set(addN, q.n * 3); C2.set(C); C2.set(addC, q.n * 3); I2.set(idx); I2.set(addI, idx.length);
        Object.assign(q, { P: P2, N: N2, C: C2, idx: I2, n: n2 });
      } else q.C = C;
    }
  }
  lidar.roofStats = stats;
}
// A lidar building replaced by a landmark model: its vertices in the merged chunk (and its crease lines) collapse to one point.
function lidarHide(ids) {
  const set = new Set(ids);
  for (const id of ids) lidar.hidden.add(id);
  for (const m of lidar.meshes) {
    const { starts, bids } = m.userData, p = m.geometry.attributes.position;
    let ch = false;
    for (let k = 0; k < bids.length; k++) {
      if (!set.has(lidar.shown[bids[k]].id)) continue;
      const s = starts[k], e = k + 1 < starts.length ? starts[k + 1] : p.count;
      for (let i = s + 1; i < e; i++) p.setXYZ(i, p.getX(s), p.getY(s), p.getZ(s));
      ch = true;
    }
    if (ch) { p.needsUpdate = true; m.geometry.computeBoundingSphere(); }
  }
  if (lidar.edges && lidar.edgeRanges) {
    const p = lidar.edges.geometry.attributes.position;
    for (const id of ids) { const r = lidar.edgeRanges.get(id); if (!r) continue; for (let i = r[0]; i < r[0] + r[1]; i++) p.setXYZ(i, 0, -1e4, 0); }
    p.needsUpdate = true;
  }
  shadowDirty();
}

// ---- landmark exteriors (tools/campus_landmarks.py: landmarks/landmarks.json + one Draco GLB each) -----------------------------------
// Photo-informed exterior models (fifteen in landmarks.json; the note counts what is placed) in the campus_lidar frame, placed exactly like the lidar
// buildings (frame -> lat/lon -> scene, y - y0) through the wrapper's matrix. Each replaces the lidar building(s) in replacesOsmIds, and is
// only drawn where those are drawn (same range rules). Same behaviour as the lidar buildings: in lidar.group (hidden with the surroundings and
// without terrain), wall feet clamped to the drawn ground, sink to plinths / calm in Look inside, sun shadows (cast on desktop), faint crease
// lines (desktop), hover names them. Not registry buildings: no selection, card, label button or walk.
const lm = { group: new THREE.Group(), status: 'not started', list: [], meshes: [], mats: new Set(), edges: [], ms: {}, placed: 0 };
lm.group.name = 'landmarks';
lidar.group.add(lm.group);
async function loadLandmarks() {
  if (lm.status !== 'not started') return;
  if (!registry.campusLandmarks || lidar.status !== 'loaded') { lm.status = 'not configured'; return; }
  lm.status = 'loading';
  const t0 = performance.now(), url = new URL(registry.campusLandmarks, registryUrl).href;
  const L = await fetchJson(url, true).catch(() => null);
  if (!L || !L.origin || !Array.isArray(L.landmarks)) { lm.status = 'no file'; return; }
  const map = (x, z) => { const [la, lo] = sceneToLLOf(L.origin, 0, x, z); return llToScene(la, lo); };
  const o = map(0, 0), ex = map(100, 0), ez = map(0, 100);
  const A = (ex[0] - o[0]) / 100, B = (ez[0] - o[0]) / 100, C = (ex[1] - o[1]) / 100, D = (ez[1] - o[1]) / 100, y0 = terr.y0;
  const shownIds = new Set(lidar.shown.map(b => b.id)), tmp = new THREE.Vector3();
  const sinkFn = sh => { lidarRoofSink(sh); };
  // a model that replaces no lidar building (Sather Gate: placed at its OSM gate node, GLB in the same frame) is drawn where its anchor
  // falls inside the drawn terrain and, on building pages, within the surroundings radius
  const R = ctx.data.radiusM || 250, inRange = d => {
    const a = d.axisOriginFrame || (d.placement ? [(d.placement.lon - L.origin.lon) * mdeg(L.origin.lat)[1], -(d.placement.lat - L.origin.lat) * mdeg(L.origin.lat)[0]] : null);
    if (!a) return false;
    const X = A * a[0] + B * a[1] + o[0], Z = C * a[0] + D * a[1] + o[1];
    return X > terr.x0 + 1 && X < terr.x0 + (terr.nx - 1) * terr.sp - 1 && Z > terr.z0 + 1 && Z < terr.z0 + (terr.nz - 1) * terr.sp - 1 && (campusMode || Math.hypot(X - ctx.centre.x, Z - ctx.centre.y) <= R);
  };
  await Promise.all(L.landmarks.map(async d => {
    const rec = { slug: d.slug, name: d.name, status: 'pending', replaces: d.replacesOsmIds || [] };
    rec.nm = rec.replaces.length ? nameOf(rec.replaces[0]) : null;  // names file first (Sather Gate has no building entry)
    if (rec.nm) rec.name = rec.nm.name;
    rec.short = rec.nm && rec.nm.shortName || rec.name;
    lm.list.push(rec);
    if (rec.replaces.length ? !rec.replaces.every(id => shownIds.has(id)) : !inRange(d)) { rec.status = 'not in range'; return; }
    const g = await shellLoader().loadAsync(new URL(d.glb, url).href).catch(() => null);
    if (!g) { rec.status = 'no file'; return; }
    if (lidar.status !== 'loaded') { rec.status = 'dropped'; return; }
    const meshes = [];
    g.scene.traverse(m => { if (m.isMesh) meshes.push(m); });
    g.scene.updateMatrixWorld(true);
    await new Promise(r => setTimeout(r, 0));  // one landmark per task: the frame loop keeps running
    rec.feet = clampFeet(meshes, { map: (x, z) => [A * x + B * z + o[0], C * x + D * z + o[1]], dy: -y0 });
    await new Promise(r => setTimeout(r, 0));
    // sink attributes (object space: y is NAVD88) and the distance to this building's plan rectangle
    let yMin = Infinity, yMax = -Infinity, dist = Infinity, x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, tris = 0;
    for (const m of meshes) {
      const p = m.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) {
        tmp.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld);
        yMin = Math.min(yMin, tmp.y); yMax = Math.max(yMax, tmp.y);
        const X = A * tmp.x + B * tmp.z + o[0], Z = C * tmp.x + D * tmp.z + o[1];
        x0 = Math.min(x0, X); x1 = Math.max(x1, X); z0 = Math.min(z0, Z); z1 = Math.max(z1, Z);
        if (!(i % 5)) dist = Math.min(dist, rectDist(X, Z));
      }
      tris += m.geometry.index ? m.geometry.index.count / 3 : p.count / 3;
    }
    const edgeParts = [];
    let tsL = performance.now();
    for (const m of meshes) {
      const n = m.geometry.attributes.position.count;
      m.geometry.setAttribute('aB', new THREE.BufferAttribute(new Float32Array(n).fill(yMin), 1));
      m.geometry.setAttribute('aD', new THREE.BufferAttribute(new Float32Array(n).fill(campusMode ? 1e4 : dist), 1));
      m.castShadow = !isPhone; m.receiveShadow = true;
      m.userData.landmark = rec.slug;
      for (const mt of Array.isArray(m.material) ? m.material : [m.material]) {
        if (!mt || lm.mats.has(mt)) continue;
        lm.mats.add(mt);
        mt.onBeforeCompile = sinkFn; mt.customProgramCacheKey = () => 'landmark-sink-v1';
        mt.polygonOffset = true; mt.polygonOffsetFactor = 1; mt.polygonOffsetUnits = 1;
        mt.side = THREE.FrontSide;
        if (/glass|skylight/i.test(mt.name || '')) mt.envMapIntensity = 1.4;
      }
      if (performance.now() - tsL > 12) { await new Promise(r => setTimeout(r, 0)); tsL = performance.now(); }
      if (!isPhone) {  // crease lines in the model's own frame (they sink with it)
        const eg = edgesGeometry(m.geometry, 35), ep = eg.attributes.position, arr = new Float32Array(ep.count * 3);
        for (let i = 0; i < ep.count; i++) { tmp.fromBufferAttribute(ep, i).applyMatrix4(m.matrixWorld); arr[3 * i] = tmp.x; arr[3 * i + 1] = tmp.y; arr[3 * i + 2] = tmp.z; }
        eg.dispose(); edgeParts.push(arr);
      }
      lm.meshes.push(m);
    }
    const wrap = new THREE.Group();
    wrap.name = 'landmark:' + rec.slug;
    wrap.add(g.scene);
    if (edgeParts.length) {
      const eb = new Float32Array(edgeParts.reduce((a, q) => a + q.length, 0));
      let k = 0; for (const q of edgeParts) { eb.set(q, k); k += q.length; }
      const lg = new THREE.BufferGeometry(), nE = eb.length / 3;
      lg.setAttribute('position', new THREE.BufferAttribute(eb, 3));
      lg.setAttribute('aB', new THREE.BufferAttribute(new Float32Array(nE).fill(yMin), 1)); lg.setAttribute('aD', new THREE.BufferAttribute(new Float32Array(nE).fill(campusMode ? 1e4 : dist), 1));
      const lines = new THREE.LineSegments(lg, lidar.mats.edge);
      lines.frustumCulled = false; lines.renderOrder = 2; lines.visible = rs.edges;
      wrap.add(lines); lm.edges.push(lines);
    }
    wrap.matrix.set(A, 0, B, o[0], 0, 1, 0, -y0, C, 0, D, o[1], 0, 0, 0, 1);
    wrap.matrixAutoUpdate = false;
    wrap.traverse(c => { c.matrixAutoUpdate = false; });
    wrap.updateMatrixWorld(true);
    await precompile(wrap);
    if (lidar.status !== 'loaded') { rec.status = 'dropped'; return; }
    lm.group.add(wrap);
    lidarHide(rec.replaces);
    Object.assign(rec, { status: 'loaded', triangles: tris, box: [x0, x1, z0, z1], topY: yMax - y0, baseY: yMin - y0, dist: +dist.toFixed(1), meshes: meshes.length, wrap,
      centre: [(x0 + x1) / 2, (z0 + z1) / 2] });
    lm.placed++;
    requestRender();
  }));
  if (calmK > 0) lidarCalm(calmK);
  ltRefit();  // trees fitted before this landmark was placed: fit again
  lm.status = 'loaded';
  lm.ms.total = Math.round(performance.now() - t0);
  lm.atMs = Math.round(performance.now());
  buildPlaceNames();
  syncAttribution(); syncControls(); shadowDirty();
}

// ---- lidar trees (tools/campus_detail.py: campus-trees.json) --------------------------------------------------------------------
// 6441 trees of the 2021 lidar flight (±600 m square). Heights are the lidar's (the 60 m eucalyptus and 40 m redwoods are real); the
// crown radius is the lidar's, capped against the height by type (merged canopies run wide) and never enlarged.
// Clearance against the buildings as drawn: once the lidar buildings, landmarks and modelled shells are placed, every building triangle
// is rasterised into a 0.5 m top-height grid (ltRaster). Per tree (ltFitTree): a trunk inside a building or within LT_WALL_M of a wall is
// dropped; a crown that would reach into a wall is moved a little away from it (at most a quarter of its radius, the trunk stays under it) and
// shrunk to the free space (LT_GAP_M short of the wall), its base raised so the top keeps the lidar height; crowns may spread over a roof
// that is lower than the crown base, never into a wall. Too little room left: dropped. Late buildings (a landmark or shell placed after
// the trees) re-run the fit. Building parts within LT_DECK_M of the tree's ground (decks, plinths, steps) do not count as walls.
// Procedural forms, built once and shared; species looks picked by type and a hash of the position: coast live oak (wide, dense, olive),
// London plane / deciduous (rounder, fresher), redwood and cedar spires, umbrella pines, eucalyptus (sparse high crown, pale trunk).
// Three levels of detail per LT_CHUNK_M chunk: within LT_CLOSE_M a crown hull with alpha-tested leaf-card clusters (procedural leaf
// atlas, coverage kept in the mip levels so far cards do not thin out or sparkle) and a branching trunk; within LT_NEAR_M the hull alone;
// beyond it one-clump / three-tier forms. Crowns: baked shade (underside, crevices), a world-space leaf mottle that fades with distance,
// a soft sun backlight (looking towards the sun through a crown). Phones: shorter distances, fewer cards, no shadows. The shade on the
// ground under the crowns is drawn by the ground itself (ground mask, soil channel). Shown with the Map ground only (Photo shows the real
// trees), hidden with the surroundings. Only ?isolate=1 shrinks trees during Look inside.
// The OSM tree points inside the square are not drawn while these are.
const LT_SPECIES = {  // sRGB tints (instance colour x baked shade x leaf texture) and bark
  oak: { tints: [[0.30, 0.37, 0.22], [0.33, 0.40, 0.24], [0.28, 0.35, 0.21], [0.35, 0.41, 0.25]], bark: [0.31, 0.28, 0.25] },
  plane: { tints: [[0.37, 0.46, 0.25], [0.40, 0.48, 0.27], [0.35, 0.44, 0.24]], bark: [0.56, 0.54, 0.47] },
  warm: { tints: [[0.46, 0.45, 0.26], [0.43, 0.46, 0.27], [0.49, 0.43, 0.25]], bark: [0.33, 0.29, 0.25] },
  redwood: { tints: [[0.20, 0.28, 0.18], [0.22, 0.30, 0.19], [0.19, 0.26, 0.18]], bark: [0.46, 0.27, 0.19] },
  cedar: { tints: [[0.27, 0.34, 0.29], [0.30, 0.37, 0.32], [0.26, 0.33, 0.27]], bark: [0.40, 0.31, 0.25] },
  pine: { tints: [[0.24, 0.32, 0.20], [0.27, 0.34, 0.21]], bark: [0.36, 0.29, 0.24] },
  euc: { tints: [[0.41, 0.46, 0.38], [0.37, 0.43, 0.36], [0.44, 0.47, 0.37]], bark: [0.74, 0.70, 0.62] },
  small: { tints: [[0.36, 0.44, 0.27], [0.40, 0.46, 0.30], [0.33, 0.40, 0.27]], bark: [0.33, 0.29, 0.25] } };
const LT_CHUNK_M = 200, LT_CLOSE_M = isPhone ? 70 : 130, LT_NEAR_M = isPhone ? 200 : 320, LT_TRUNK_FAR_M = isPhone ? 260 : 560;
const LT_WALL_M = 0.5, LT_GAP_M = 0.15, LT_DECK_M = 1.0, LT_CARDS = isPhone ? 0.45 : 1;
const LT_CELL = 0.5, LT_CELL_R = LT_CELL * Math.SQRT1_2 + 0.005;  // raster cell; a marked cell holds geometry within LT_CELL_R of its centre
const lt = { group: new THREE.Group(), status: 'not started', inFile: 0, shown: 0, dropped: {}, meshes: [], inSquare: null, ms: {}, chunks: 0, triangles: 0, tris: {}, faded: 0, lodHidden: 0, lodNear: 0,
  fit: null, fits: 0 };
lt.group.name = 'lidar-trees';
lt.group.visible = false;
ctx.group.add(lt.group);
// the trees stay out of the screen-space AO: thin stems and limbs and loose clumps against the sky came out near-black there; the
// crowns carry their own baked occlusion and the ground mask gives the contact shade
noAO.push(lt.group);
const ltOn = () => lt.status === 'loaded' && terr.on && !GROUND.calm;
gmSoilOn = ltOn;
// leaf atlas: 2 x 2 cells of 256 px drawn once on a canvas (0 broad leaves, 1 small dense oak leaves, 2 needle sprays, 3 hanging
// eucalyptus leaves); near-white leaves (the instance tint brings the colour), colour bled into the transparent pixels so the mip levels
// keep no dark fringe
const ltLeafU = { uLeaf: { value: null }, uSunDir: { value: SUN_DIR } };
function ltLeafAtlas() {
  const S = 512, H = 256, cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const c = cv.getContext('2d');
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const leaf = (x, y, len, wid, ang, v) => {  // a pointed ellipse leaf with a lighter tip and a faint midrib
    c.save(); c.translate(x, y); c.rotate(ang);
    const g = c.createLinearGradient(0, 0, len, 0); g.addColorStop(0, `rgb(${v * 0.86 | 0},${v * 0.9 | 0},${v * 0.82 | 0})`); g.addColorStop(1, `rgb(${v | 0},${v | 0},${v * 0.92 | 0})`);
    c.fillStyle = g; c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(len * 0.45, -wid, len, 0); c.quadraticCurveTo(len * 0.45, wid, 0, 0); c.fill();
    c.restore();
  };
  const twig = (pts, w, v) => { c.strokeStyle = `rgb(${v},${v * 0.92 | 0},${v * 0.82 | 0})`; c.lineWidth = w; c.lineCap = 'round'; c.beginPath(); c.moveTo(pts[0][0], pts[0][1]); for (const p of pts.slice(1)) c.lineTo(p[0], p[1]); c.stroke(); };
  // 0: broad leaves (plane / maple): overlapping rosettes of large leaves filling a rounded cluster
  for (let k = 0; k < 11; k++) {
    const a0 = rnd() * 6.283, d0 = Math.sqrt(rnd()) * H * 0.26, cx = H / 2 + Math.cos(a0) * d0, cy = H / 2 + Math.sin(a0) * d0;
    for (let i = 0; i < 8; i++) { const a = rnd() * 6.283, L = 30 + 22 * rnd(); leaf(cx, cy, L, L * 0.46, a, 160 + 95 * rnd() * (1 - 0.3 * d0 / (H * 0.26))); }
  }
  // 1: small dense leaves (coast live oak): many short rounded leaves in a rounded cluster
  for (let i = 0; i < 260; i++) {
    const a = rnd() * 6.283, d = Math.sqrt(rnd()) * H * 0.42, x = H + H / 2 + Math.cos(a) * d, y = H / 2 + Math.sin(a) * d * 0.9;
    leaf(x, y, 14 + 10 * rnd(), 6 + 3 * rnd(), rnd() * 6.283, 140 + 110 * rnd() * (1 - 0.35 * d / (H * 0.42)));
  }
  // 2: needle sprays (redwood / cedar / pine): curved stems with short needles both sides, fanned
  for (let k = 0; k < 7; k++) {
    const a0 = -2.4 + k * 0.55 + (rnd() - 0.5) * 0.3, L = 70 + 40 * rnd(), ox = H / 2 + (rnd() - 0.5) * 30, oy = H + H * 0.62 + (rnd() - 0.5) * 20;
    const pts = []; for (let t = 0; t <= 8; t++) { const f = t / 8, aa = a0 + 0.25 * f; pts.push([ox + Math.cos(aa) * L * f, oy + Math.sin(aa) * L * f + 10 * f * f]); }
    twig(pts, 2, 150);
    for (let t = 1; t < pts.length; t++) for (const sd of [-1, 1]) {
      const [x, y] = pts[t], aa = a0 + 0.25 * t / 8 + sd * (0.9 + 0.3 * rnd()), n = 18 - t;
      c.strokeStyle = `rgb(${160 + 80 * rnd() | 0},${170 + 80 * rnd() | 0},${150 + 70 * rnd() | 0})`; c.lineWidth = 2.6; c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(aa) * n, y + Math.sin(aa) * n); c.stroke();
    }
  }
  // 3: eucalyptus: long sickle leaves hanging from a twig across the top
  twig([[H + 20, H + 30], [H + 120, H + 18], [H + 236, H + 36]], 2.5, 175);
  for (let i = 0; i < 16; i++) {
    const x = H + 26 + i * 13 + (rnd() - 0.5) * 8, y = H + 26 + 8 * Math.sin(i), L = 110 + 70 * rnd();
    leaf(x, y, L, 9 + 5 * rnd(), Math.PI / 2 + (rnd() - 0.5) * 0.55, 170 + 80 * rnd());
  }
  // bleed: transparent pixels take the colour of the nearest opaque ones (a few dilation passes), alpha untouched
  const img = c.getImageData(0, 0, S, S), d = img.data, A = new Uint8Array(S * S);
  for (let i = 0; i < S * S; i++) A[i] = d[4 * i + 3];
  const has = new Uint8Array(S * S); for (let i = 0; i < S * S; i++) has[i] = A[i] > 8 ? 1 : 0;
  for (let pass = 0; pass < 12; pass++) {
    const nh = has.slice();
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const i = y * S + x; if (has[i]) continue;
      let r = 0, g = 0, b = 0, n = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= S || Y >= S) continue; const j = Y * S + X; if (has[j]) { r += d[4 * j]; g += d[4 * j + 1]; b += d[4 * j + 2]; n++; } }
      if (n) { d[4 * i] = r / n; d[4 * i + 1] = g / n; d[4 * i + 2] = b / n; nh[i] = 1; }
    }
    has.set(nh);
  }
  for (let i = 0; i < S * S; i++) { if (!has[i]) { d[4 * i] = 190; d[4 * i + 1] = 196; d[4 * i + 2] = 176; } d[4 * i + 3] = A[i]; }
  const tex = new THREE.DataTexture(new Uint8Array(d.buffer.slice(0)), S, S, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.SRGBColorSpace; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy()); tex.flipY = false; tex.needsUpdate = true;
  return tex;
}
// instanced crowns / trunks with the Look-inside shrink (about the tree's foot, so nothing floats); crowns also get the mottle and the
// backlight; card crowns (the close level) sample the leaf atlas and discard outside the leaves (the shadow pass too)
function ltMaterial(depth, opt = {}) {
  const cards = !!opt.cards, nrm = !!opt.normal, crown = !depth && !nrm && !opt.trunk;
  const m = depth ? new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking })
    : nrm ? new THREE.MeshNormalMaterial({ side: cards ? THREE.DoubleSide : THREE.FrontSide, blending: THREE.NoBlending })
    : new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: opt.trunk ? 0.95 : 0.9, metalness: 0, envMapIntensity: 0.55, vertexColors: true, side: cards ? THREE.DoubleSide : THREE.FrontSide });
  const LEAF_A = `float ltLeafA(vec2 uv) { float a = texture2D(uLeaf, uv).a; vec2 d1 = dFdx(uv) * 512.0, d2 = dFdy(uv) * 512.0;
  return a * (1.0 + 0.32 * max(0.0, 0.5 * log2(max(max(dot(d1, d1), dot(d2, d2)), 1e-8)))); }`;  // coverage kept in the mip levels
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, massSink);
    if (cards) sh.uniforms.uLeaf = ltLeafU.uLeaf;
    if (crown) sh.uniforms.uSunDir = ltLeafU.uSunDir;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aG;\nattribute float aD;\nuniform float uSinkK;\nuniform vec2 uSinkR;\nuniform float uSinkH;'
      + (crown ? '\nvarying vec3 vLtW;' : '') + (cards ? '\nattribute vec2 aLeafUv;\nattribute float aCard;\nvarying vec2 vLeafUv;\nvarying float vCard;' : ''))
      .replace('#include <project_vertex>', `vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
  { float sk = uSinkK * (1.0 - smoothstep(uSinkR.y - 3.0, uSinkR.y, aD)); vec3 f = vec3(instanceMatrix[3].x, aG, instanceMatrix[3].z); mvPosition.xyz = f + (mvPosition.xyz - f) * (1.0 - sk); }
#endif
${crown ? 'vLtW = mvPosition.xyz;' : ''}${cards ? 'vLeafUv = aLeafUv; vCard = aCard;' : ''}
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;`);
    if ((depth || nrm) && cards) sh.fragmentShader = sh.fragmentShader  // (the normal material's fragment shader has no <common> chunk)
      .replace('void main() {', `uniform sampler2D uLeaf;\nvarying vec2 vLeafUv;\nvarying float vCard;\n${LEAF_A}\nvoid main() {\n  if (vCard > 0.5 && ltLeafA(vLeafUv) < 0.5) discard;`);
    if (crown) sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vLtW;
uniform vec3 uSunDir;
${cards ? `uniform sampler2D uLeaf;\nvarying vec2 vLeafUv;\nvarying float vCard;\n${LEAF_A}` : ''}
float ltH(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float ltN(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(ltH(i), ltH(i + vec3(1.0, 0.0, 0.0)), f.x), mix(ltH(i + vec3(0.0, 1.0, 0.0)), ltH(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
             mix(mix(ltH(i + vec3(0.0, 0.0, 1.0)), ltH(i + vec3(1.0, 0.0, 1.0)), f.x), mix(ltH(i + vec3(0.0, 1.0, 1.0)), ltH(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{ // leaf clusters: two octaves of world-space value noise (about 1 m and 0.4 m), gone by 300 m so far crowns do not sparkle
  float dv = length(vViewPosition), n1 = ltN(vLtW * 0.95), n2 = ltN(vLtW * 2.4 + 7.3);
  float k = (1.0 - smoothstep(90.0, 300.0, dv)), k2 = (1.0 - smoothstep(30.0, 110.0, dv));
  diffuseColor.rgb *= 1.0 + (n1 - 0.5) * 0.46 * k + (n2 - 0.5) * 0.30 * k2;
}
${cards ? `if (vCard > 0.5) { if (ltLeafA(vLeafUv) < 0.5) discard; diffuseColor.rgb *= texture2D(uLeaf, vLeafUv).rgb; }
else { float h1 = ltN(vLtW * 3.1 + 2.0), h2 = ltN(vLtW * 7.3); diffuseColor.rgb *= 0.75 + 0.5 * h1 * h2 + 0.25 * h2; }  // the hull between the cards: a dark leaf mass` : ''}`)
      .replace('#include <opaque_fragment>', `{ // sun through the leaves: looking towards the sun, the crown edges glow a little (yellow-green)
  vec3 V = normalize(vLtW - cameraPosition); float bl = pow(max(dot(V, uSunDir), 0.0), 3.0);
  outgoingLight += diffuseColor.rgb * vec3(1.05, 1.0, 0.7) * bl * 1.3;
}
#include <opaque_fragment>`);
    if (cards && !depth) sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n  normal = normalize(vNormal);  // both card faces lit like the crown surface');
  };
  m.customProgramCacheKey = () => 'lidar-trees-v4' + (depth ? '-depth' : nrm ? '-normal' : crown ? '-crown' : '-trunk') + (cards ? '-cards' : '');
  return m;
}
// shared unit forms. Crowns span x, z within radius 1 and y in [-1, 1] (scaled by radius and half the crown height about the crown
// centre), the conifers y in [-0.5, 0.5] (scaled by the crown height); colour attribute = baked shade (grey), multiplied by the instance
// tint. Card forms (*X) add aLeafUv / aCard (1 on cards, 0 on the hull inside them).
function ltForms() {
  const rng = seed => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const noise = rnd => {  // smooth low-frequency noise: five plane waves in random directions, about [-1, 1]
    const w = [];
    for (let k = 0; k < 5; k++) { const a = rnd() * 6.283, c = 2 * rnd() - 1, s = Math.sqrt(1 - c * c); w.push([s * Math.cos(a), c, s * Math.sin(a), 1.4 + 1.8 * rnd(), rnd() * 6.283, 1 / (1 + 0.6 * k)]); }
    const tot = w.reduce((q, v) => q + v[5], 0) * 0.55;
    return (x, y, z) => { let v = 0; for (const [dx, dy, dz, f, p, a] of w) v += a * Math.sin((dx * x + dy * y + dz * z) * f + p); return Math.max(-1, Math.min(1, v / tot)); };
  };
  const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const norm3 = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  // one leaf card: centre p, normal n, image-down axis dn (or random), width w, height h, atlas cell -> raw arrays
  const card = (out, rnd, p, n, dn, w, hgt, cell, v) => {
    n = norm3(n);
    let b = dn ? dn.slice() : norm3([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]);
    const dp = b[0] * n[0] + b[1] * n[1] + b[2] * n[2]; b = norm3([b[0] - dp * n[0], b[1] - dp * n[1], b[2] - dp * n[2]]);
    const t = cross(b, n), u0 = (cell % 2) * 0.5 + 0.004, v0 = Math.floor(cell / 2) * 0.5 + 0.004, us = 0.492;
    const base = out.P.length / 3;
    for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      out.P.push(p[0] + t[0] * su * w / 2 + b[0] * sv * hgt / 2, p[1] + t[1] * su * w / 2 + b[1] * sv * hgt / 2, p[2] + t[2] * su * w / 2 + b[2] * sv * hgt / 2);
      out.Nc.push(n[0], n[1], n[2]); out.UV.push(u0 + (su + 1) / 2 * us, v0 + (sv + 1) / 2 * us); out.V.push(v);
    }
    out.I.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  // clump crown: [cx, cy, cz, size] specs -> one indexed geometry, normalised to x / z radius 1, y half-extent yHalf.
  // cards: { n, size, cell, hang, ys, shrink } adds leaf cards over the clump surfaces (the hull shrinks inside them and darkens)
  const crown = (seed, specs, detail, amp, yHalf = 1, squash = 0.92, cards = null) => {
    const rnd = rng(seed), nz = noise(rnd), parts = [];
    const shrink = cards ? cards.shrink || 0.86 : 1;
    for (const [cx, cy, cz, s] of specs) {
      let g = new THREE.IcosahedronGeometry(1, detail); g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = mergeVertices(g);
      const p = g.attributes.position, d = new Float32Array(p.count), o = rnd() * 20;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i), n = nz(x + o, y * 1.3 - o * 0.5, z - o);
        const k = s * shrink * (1 + amp * n) * (y < 0 ? 1 - 0.12 * -y : 1);  // a slightly flatter underside
        d[i] = n; p.setXYZ(i, cx + x * k, cy + y * k * squash, cz + z * k);
      }
      parts.push({ g, d, c: [cx, cy, cz], s });
    }
    const C = { P: [], Nc: [], UV: [], V: [], I: [] };
    if (cards) {
      const s2 = specs.reduce((a, q) => a + q[3] * q[3], 0), crnd = rng(seed * 7 + 3);
      for (const [cx, cy, cz, s] of specs) {
        const nj = Math.max(4, Math.round(cards.n * s * s / s2));
        for (let k = 0; k < nj; k++) {
          const yy = 1 - 2 * (k + 0.5) / nj, rr = Math.sqrt(1 - yy * yy), ph = k * 2.39996 + crnd() * 0.6, dir = [Math.cos(ph) * rr, yy, Math.sin(ph) * rr];
          if (dir[1] < -0.5 && crnd() < 0.55) continue;  // fewer underneath
          const f = 0.9 + 0.2 * crnd(), p = [cx + dir[0] * s * f, cy + dir[1] * s * f * squash, cz + dir[2] * s * f];
          if (specs.some(q => q[0] !== cx || q[1] !== cy || q[2] !== cz ? Math.hypot(p[0] - q[0], (p[1] - q[1]) / squash, p[2] - q[2]) < 0.8 * q[3] : false)) continue;  // buried in a neighbouring clump
          const w = cards.size * (0.75 + 0.5 * crnd()), hgt = w * (cards.ys || 1) * (cards.hang ? 1.25 : 1);
          const n = cards.hang ? [dir[0], 0.15 * dir[1], dir[2]] : [dir[0] + (crnd() - 0.5) * 0.7, dir[1] + (crnd() - 0.5) * 0.7, dir[2] + (crnd() - 0.5) * 0.7];
          card(C, crnd, p, n, cards.hang ? [0, -1, 0] : null, w, hgt, cards.cell, 0.86 + 0.24 * crnd());
        }
      }
    }
    // normalise hull + cards together: bounding-box centre, radius 1 in x / z, y half-extent yHalf
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    const grow = (x, y, z) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; };
    for (const { g } of parts) { const p = g.attributes.position; for (let i = 0; i < p.count; i++) grow(p.getX(i), p.getY(i), p.getZ(i)); }
    for (let i = 0; i < C.P.length; i += 3) grow(C.P[i], C.P[i + 1], C.P[i + 2]);
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, mz = (z0 + z1) / 2;
    let rr = 0;
    for (const { g } of parts) { const p = g.attributes.position; for (let i = 0; i < p.count; i++) rr = Math.max(rr, Math.hypot(p.getX(i) - mx, p.getZ(i) - mz)); }
    for (let i = 0; i < C.P.length; i += 3) rr = Math.max(rr, Math.hypot(C.P[i] - mx, C.P[i + 2] - mz));
    const sy = yHalf / ((y1 - y0) / 2), cs = parts.map(q => [(q.c[0] - mx) / rr, (q.c[1] - my) * sy, (q.c[2] - mz) / rr, q.s / rr]);
    const outP = [], outN = [], outC = [], outI = [], outUV = [], outK = [];
    const shadeAt = (x, y, z, k) => {  // underside and inner core darker, crevices between clumps darker, sunny top a little lighter
      const t = Math.max(0, Math.min(1, (y + yHalf) / (2 * yHalf)));
      let occ = 0;
      cs.forEach(([cx, cy, cz, s], j) => { if (j !== k) { const q = Math.hypot((x - cx) / s, (y - cy) / (s * sy * rr), (z - cz) / s); occ += sm(1.45, 0.95, q) * 0.5; } });
      const core = 1 - Math.hypot(x, z);
      return (0.66 + 0.42 * Math.pow(t, 0.85)) * (1 - Math.min(0.3, occ * 0.3)) * (1 - 0.12 * Math.max(0, core) * (1 - t));
    };
    const ctrN = (x, y, z) => { const ox = x, oy = (y + 0.35 * yHalf) / yHalf, oz = z, l = Math.hypot(ox, oy, oz) || 1; return [ox / l, oy / l, oz / l]; };
    parts.forEach(({ g, d }, k) => {
      g.translate(-mx, -my, -mz); g.scale(1 / rr, sy, 1 / rr); g.computeVertexNormals();
      const p = g.attributes.position, nn = g.attributes.normal, base = outP.length / 3;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i), cn = ctrN(x, y, z);
        // normal: half the facet's own, half from the crown centre (a little below the middle, so the top faces the sky)
        const nv = norm3([0.45 * nn.getX(i) + 0.55 * cn[0], 0.45 * nn.getY(i) + 0.55 * cn[1], 0.45 * nn.getZ(i) + 0.55 * cn[2]]);
        outP.push(x, y, z); outN.push(nv[0], nv[1], nv[2]);
        const v = shadeAt(x, y, z, k) * (0.9 + 0.12 * (d[i] * 0.5 + 0.5)) * (cards ? 0.55 : 1);
        outC.push(v, v, v); outUV.push(0, 0); outK.push(0);
      }
      const idx = g.index.array; for (let i = 0; i < idx.length; i++) outI.push(base + idx[i]);
    });
    if (cards) {
      const base = outP.length / 3;
      for (let i = 0, j = 0; i < C.P.length; i += 3, j++) {
        const x = (C.P[i] - mx) / rr, y = (C.P[i + 1] - my) * sy, z = (C.P[i + 2] - mz) / rr, cn = ctrN(x, y, z);
        const nv = norm3([0.7 * cn[0] + 0.3 * C.Nc[i], 0.7 * cn[1] + 0.3 * C.Nc[i + 1], 0.7 * cn[2] + 0.3 * C.Nc[i + 2]]);
        outP.push(x, y, z); outN.push(nv[0], nv[1], nv[2]);
        const v = shadeAt(x, y, z, -1) * C.V[j] * (0.85 + 0.2 * Math.min(1, Math.hypot(x, z)));
        outC.push(v, v, v); outUV.push(C.UV[2 * j], C.UV[2 * j + 1]); outK.push(1);
      }
      for (const q of C.I) outI.push(base + q);
    }
    const G = new THREE.BufferGeometry();
    G.setAttribute('position', new THREE.Float32BufferAttribute(outP, 3)); G.setAttribute('normal', new THREE.Float32BufferAttribute(outN, 3));
    G.setAttribute('color', new THREE.Float32BufferAttribute(outC, 3)); G.setIndex(outI);
    if (cards) { G.setAttribute('aLeafUv', new THREE.Float32BufferAttribute(outUV, 2)); G.setAttribute('aCard', new THREE.Float32BufferAttribute(outK, 1)); }
    return G;
  };
  // conifer: tiers [rim height, apex height, radius] in y [0, 1]; n spokes; mid ring -> concave drooping skirt; dark underside.
  // cards: needle sprays along the skirts, drooping outwards (squeezed in y: the form is stretched by the crown height)
  const conifer = (seed, tiers, n, mid, cards = null) => {
    const rnd = rng(seed), P = [], N = [], C = [], I = [], UV = [], K = [];
    const shrink = cards ? 0.86 : 1;
    const vtx = (x, y, z, nx, ny, nz, v, uv = null) => { P.push(x, y, z); const l = Math.hypot(nx, ny, nz) || 1; N.push(nx / l, ny / l, nz / l); C.push(v, v, v); UV.push(uv ? uv[0] : 0, uv ? uv[1] : 0); K.push(uv ? 1 : 0); return P.length / 3 - 1; };
    tiers.forEach(([ya, yb, r0]) => {
      const r = r0 * shrink, rot = rnd() * 6.283, ax = (rnd() - 0.5) * 0.06 * r, az = (rnd() - 0.5) * 0.06 * r, light = (0.84 + 0.22 * yb) * (cards ? 0.62 : 1);
      const apex = vtx(ax, yb, az, 0, 1, 0, light * 1.06), rim = [], ring = [], und = [];
      for (let i = 0; i < n; i++) {
        const a = rot + (i + (rnd() - 0.5) * 0.5) / n * 6.283, rr = r * (0.8 + 0.4 * rnd()), ca = Math.cos(a), sa = Math.sin(a);
        const yr = ya - 0.05 * rr * (0.6 + 0.8 * rnd());  // drooping tips
        rim.push(vtx(ca * rr, yr, sa * rr, ca, 0.55, sa, light));
        if (mid) { const f = 0.45, ym = ya + (yb - ya) * f; ring.push(vtx(ca * rr * 0.47 + ax * f, ym, sa * rr * 0.47 + az * f, ca, 0.9, sa, light * 0.93)); }
        und.push(vtx(ca * rr, yr, sa * rr, ca * 0.3, -1, sa * 0.3, (0.5 + 0.1 * yb) * (cards ? 0.7 : 1)));
      }
      const hub = vtx(0, ya + (yb - ya) * 0.12, 0, 0, -1, 0, 0.36);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        if (mid) { I.push(apex, ring[j], ring[i], ring[i], ring[j], rim[i], ring[j], rim[j], rim[i]); }
        else I.push(apex, rim[j], rim[i]);
        I.push(hub, und[i], und[j]);
      }
      if (cards) {
        const crnd = rng(seed * 13 + Math.round(ya * 100)), nc = Math.max(6, Math.round(cards.n * r0 / tiers.reduce((a, q) => a + q[2], 0)));
        for (let k = 0; k < nc; k++) {
          const a = crnd() * 6.283, f = 0.35 + 0.7 * crnd(), ca = Math.cos(a), sa = Math.sin(a);
          const y = yb + (ya - yb) * Math.min(1, f) - 0.03 * r0 * f * f, rad = r0 * f;
          const w = cards.size * (0.7 + 0.6 * crnd()) * (0.6 + 0.5 * r0);
          const slope = [ca * r0, ya - yb, sa * r0];  // down the skirt
          const nrm = [ca * (yb - ya), r0, sa * (yb - ya)];
          const dn = norm3([slope[0], slope[1] * 0.25, slope[2]]);
          const pts = { P: [], Nc: [], UV: [], V: [], I: [] };
          card(pts, crnd, [ca * rad, y, sa * rad], [nrm[0] + (crnd() - 0.5) * 0.5, nrm[1], nrm[2] + (crnd() - 0.5) * 0.5], dn, w, w * 1.1, cards.cell, 0.85 + 0.25 * crnd());
          const base = P.length / 3;
          for (let q = 0; q < 4; q++) {
            const px = pts.P[3 * q], py = y + (pts.P[3 * q + 1] - y) * (cards.ys || 0.3), pz = pts.P[3 * q + 2];
            const v = pts.V[q] * (0.8 + 0.25 * yb) * (0.85 + 0.25 * f);
            vtx(px, py, pz, ca * 0.8 + pts.Nc[3 * q] * 0.3, 0.6, sa * 0.8 + pts.Nc[3 * q + 2] * 0.3, v, [pts.UV[2 * q], pts.UV[2 * q + 1]]);
          }
          I.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
      }
    });
    const G = new THREE.BufferGeometry();
    G.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); G.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    G.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); G.setIndex(I);
    if (cards) { G.setAttribute('aLeafUv', new THREE.Float32BufferAttribute(UV, 2)); G.setAttribute('aCard', new THREE.Float32BufferAttribute(K, 1)); }
    G.computeBoundingBox();
    const b = G.boundingBox; let rr = 0; const p = G.attributes.position;
    for (let i = 0; i < p.count; i++) rr = Math.max(rr, Math.hypot(p.getX(i), p.getZ(i)));
    G.translate(0, -(b.min.y + b.max.y) / 2, 0); G.scale(1 / rr, 1 / (b.max.y - b.min.y), 1 / rr);
    return G;
  };
  const coniferTiers = k => Array.from({ length: k }, (_, i) => { const f = i / k; return [f * 0.86, Math.min(1, f * 0.86 + 0.34 + 0.05 * (k - i) / k), 1 - 0.8 * Math.pow(f, 0.95)]; });
  const tube = (parts, a, b, r0, r1, sides) => {  // a tapered open cylinder from point a to point b
    const up = new THREE.Vector3(0, 1, 0), s = new THREE.Vector3(...a), dv = new THREE.Vector3(...b).sub(s), L = dv.length();
    const g = new THREE.CylinderGeometry(r1, r0, L, sides, 1, true); g.translate(0, L / 2, 0);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dv.normalize())); g.translate(s.x, s.y, s.z); g.deleteAttribute('uv'); parts.push(g);
  };
  const barkShade = (G, f) => { const p = G.attributes.position, c = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) { const v = f(p.getX(i), p.getY(i), p.getZ(i)); c[3 * i] = c[3 * i + 1] = c[3 * i + 2] = v; } G.setAttribute('color', new THREE.BufferAttribute(c, 3)); return G; };
  // trunk (hull levels): tapered stem (y 0..1, radius 1 at the foot) and three limbs that fork into the crown from about 0.62 of its height
  const trunk = (() => {
    const parts = [], stem = new THREE.CylinderGeometry(0.62, 1, 1, 6, 1, true); stem.translate(0, 0.5, 0); stem.deleteAttribute('uv'); parts.push(stem);
    [[0.6, 0.3, 2.2, 0.98], [0.68, 2.4, 2.0, 1.0], [0.64, 4.4, 1.9, 0.97]].forEach(([y0, a, reach, y1]) => tube(parts, [0, y0, 0], [Math.cos(a) * reach, y1, Math.sin(a) * reach], 0.36, 0.2, 4));
    return barkShade(mergeGeometries(parts, false), (x, y) => 0.78 + 0.25 * Math.min(1, y));
  })();
  // trunk (card level): x / z in crown radii, y in crown-centre heights: a flared stem to 0.62, five limbs forking up and out to about
  // 0.55 of the crown radius, two side branches each, a short leader; seen between the leaf cards
  const trunkX = (() => {
    const rnd = rng(97), parts = [];
    tube(parts, [0, -0.02, 0], [0, 0.05, 0], 0.1, 0.066, 8);
    tube(parts, [0, 0.05, 0], [0.01, 0.62, 0.005], 0.066, 0.05, 8);
    tube(parts, [0.01, 0.6, 0.005], [0.03, 1.08, 0.02], 0.034, 0.012, 5);
    for (let k = 0; k < 5; k++) {
      const a = k * 1.2566 + (rnd() - 0.5) * 0.6, y0 = 0.52 + 0.1 * rnd(), reach = 0.42 + 0.14 * rnd(), y1 = 0.92 + 0.12 * rnd();
      const s = [0.01, y0, 0.005], e = [Math.cos(a) * reach, y1, Math.sin(a) * reach];
      tube(parts, s, e, 0.034, 0.014, 5);
      for (const sd of [-1, 1]) {
        const f = 0.45 + 0.2 * rnd(), m = [s[0] + (e[0] - s[0]) * f, s[1] + (e[1] - s[1]) * f, s[2] + (e[2] - s[2]) * f], aa = a + sd * (0.5 + 0.3 * rnd()), rr = reach * (0.95 + 0.25 * rnd());
        tube(parts, m, [Math.cos(aa) * rr, Math.min(1.12, m[1] + 0.18 + 0.1 * rnd()), Math.sin(aa) * rr], 0.016, 0.006, 4);
      }
    }
    return barkShade(mergeGeometries(parts, false), (x, y) => 0.7 + 0.3 * Math.min(1, y));
  })();
  // conifer trunk: one straight tapered stem to the top (y 0..1, radius 1 at the foot), a little root flare
  const trunkC = (() => {
    const parts = [];
    tube(parts, [0, 0, 0], [0, 0.03, 0], 1.45, 1, 7);
    tube(parts, [0, 0.03, 0], [0, 1, 0], 1, 0.12, 7);
    return barkShade(mergeGeometries(parts, false), (x, y) => 0.8 + 0.2 * Math.min(1, y));
  })();
  // clump layouts [x, y, z, size]; A: coast live oak (wide, flatter, irregular), B: plane / deciduous (rounder, taller), pine: umbrella
  const BA = [[0, 0.3, 0, 0.5], [0.5, 0.02, 0.18, 0.44], [-0.46, 0.06, -0.24, 0.44], [0.1, -0.14, -0.5, 0.4], [-0.3, -0.16, 0.44, 0.4], [0.62, 0.14, -0.34, 0.34]];
  const BB = [[-0.06, 0.34, 0.06, 0.52], [0.42, 0.1, -0.3, 0.4], [0.04, -0.12, 0.5, 0.4], [-0.48, -0.06, -0.08, 0.38], [0.34, -0.22, 0.3, 0.34]];
  const PI = [[0, 0.32, 0, 0.42], [0.5, 0.22, 0.12, 0.36], [-0.46, 0.26, -0.22, 0.36], [0.12, 0.18, 0.52, 0.34], [-0.22, 0.12, -0.52, 0.33], [0.02, -0.2, 0.04, 0.3]];
  const EU = [[0.05, 0.62, 0, 0.27], [0.55, 0.3, 0.2, 0.22], [-0.45, 0.1, -0.32, 0.23], [0.15, -0.35, 0.55, 0.2], [-0.4, 0.42, 0.4, 0.2], [0.42, -0.2, -0.45, 0.19], [-0.2, -0.55, -0.05, 0.18]];
  const nc = k => Math.round(k * LT_CARDS);
  return {
    broadAX: crown(11, BA, 1, 0.3, 1, 0.86, { n: nc(330), size: 0.34, cell: 1, shrink: 0.8 }),
    broadBX: crown(23, BB, 1, 0.3, 1, 0.92, { n: nc(290), size: 0.4, cell: 0, shrink: 0.8 }),
    pineX: crown(31, PI, 1, 0.32, 1, 0.62, { n: nc(240), size: 0.36, cell: 2, ys: 0.8, shrink: 0.8 }),
    eucX: crown(53, EU, 1, 0.36, 1, 0.8, { n: nc(200), size: 0.32, cell: 3, hang: true, ys: 0.6, shrink: 0.78 }),
    coniferX: conifer(41, coniferTiers(6), 8, true, { n: nc(240), size: 0.36, cell: 2, ys: 0.42 }),
    broadA: crown(11, BA, 1, 0.3, 1, 0.86),
    broadB: crown(23, BB, 1, 0.3),
    pine: crown(31, PI, 1, 0.32, 1, 0.62),
    broadLo: crown(37, [[0, 0, 0, 1]], 1, 0.2),
    conifer: conifer(41, coniferTiers(5), 8, true),
    coniferLo: conifer(43, coniferTiers(3), 6, false),
    euc: crown(53, EU, 1, 0.36, 1, 0.8),
    eucLo: crown(59, [[0.05, 0.4, 0, 0.42], [0.42, -0.15, 0.2, 0.34], [-0.38, -0.25, -0.24, 0.34]], 1, 0.28, 1, 0.85),
    trunk, trunkX, trunkC };
}
// one tree -> its form, species, crown inputs and tints (stable: everything from the data and a hash of the position); before the fit
function ltTree(T, i) {
  const h = Math.max(2, T.h[i] / 10), t = T.t[i], hs = (((T.x[i] * 73856093) ^ (T.z[i] * 19349663)) >>> 0);
  const rnd = k => { let q = Math.imul(hs ^ Math.imul(k + 1, 0x9e3779b1), 0x85ebca6b); q ^= q >>> 13; q = Math.imul(q, 0xc2b2ae35); q ^= q >>> 16; return (q >>> 0) / 4294967296; };
  let b = T.b[i] / 10, r = Math.max(0.5, T.r[i] / 10), kind = 0, sp, form;
  if (t === 1) {
    kind = 1; r = Math.min(r, 0.22 * h);
    if (r > 0.19 * h && h < 30) { sp = 'pine'; form = 'pine'; b = Math.max(b, 0.35 * h); }  // a wide crown on a pointed tree: umbrella pine
    else { sp = rnd(8) < 0.6 ? 'redwood' : 'cedar'; form = 'conifer'; b = Math.max(0.06 * h, Math.min(b, 0.2 * h)); }
  } else if (t === 2 && h >= 40) { kind = 2; sp = 'euc'; form = 'euc'; r = Math.max(0.1 * h, Math.min(r, 0.2 * h)); b = Math.max(b, 0.5 * h); }  // eucalyptus: narrow high crown
  else if (t === 3) { kind = 3; sp = 'small'; form = rnd(6) < 0.5 ? 'broadA' : 'broadB'; r = Math.min(r, 0.42 * h); b = Math.min(Math.max(b, 0.12 * h), 0.3 * h); }
  else { const q = rnd(6); sp = t === 2 ? (q < 0.5 ? 'oak' : 'plane') : q < 0.5 ? 'oak' : q < 0.85 ? 'plane' : 'warm'; form = sp === 'oak' ? 'broadA' : 'broadB';
    r = Math.min(r, (t === 2 ? 0.32 : 0.38) * h); b = Math.min(Math.max(b, Math.min(2.2, 0.22 * h)), 0.5 * h); }
  r *= 0.94;  // a touch under the lidar crown radius: segments include the outer leaf fringe
  if (form === 'broadA' || form === 'broadB') b = Math.max(b, h - 2.1 * r);  // the lidar crown base runs low (lowest returns): a rounded crown, no taller than ~1.1 x its width
  b = Math.min(b, h - 1);
  const S = LT_SPECIES[sp], tint = S.tints[Math.floor(rnd(1) * S.tints.length)], v = 0.92 + 0.16 * rnd(2), hue = (rnd(7) - 0.5) * 0.06;
  const lo = form === 'conifer' ? 'coniferLo' : form === 'euc' ? 'eucLo' : 'broadLo';
  const trunkForm = form === 'conifer' ? 'trunkC' : 'trunk';
  const rad = Math.max(0.09, Math.min(0.7, [0.013, 0.014, 0.015, 0.013][kind] * h + 0.05));  // stem radius: ~0.35 m diameter at 10 m, 1 m at 40 m
  return { h, b, r, ch: h - b, form, lo, kind, sp, trunkForm, rad, yaw: rnd(0) * 6.283, jx: 0.88 + 0.24 * rnd(3), jz: 0.88 + 0.24 * rnd(4), jy: 0.92 + 0.16 * rnd(5),
    tint: [tint[0] * v * (1 + hue), tint[1] * v, tint[2] * v * (1 - hue)], bark: S.bark };
}
const lmSettled = () => lm.status !== 'loading' && !(lm.status === 'not started' && ['loading', 'not started'].includes(lidar.status));  // landmarks placed, failed or not wanted
const until = (fn, ms) => new Promise(res => { const t0 = performance.now(); const k = () => (fn() || performance.now() - t0 > ms ? res() : setTimeout(k, 60)); k(); });
// the buildings as drawn, for the clearance: lidar chunks (replaced ones are collapsed to a point), landmark models, modelled shells
// (plan buildings and the Grimes BIM exterior), grey masses, the own exterior (campus view: the anchor)
function ltSolids() {
  const out = [];
  for (const m of lidar.meshes) if (m.isMesh) out.push(m);
  for (const m of lm.meshes) out.push(m);
  for (const rec of nbShells.list) if (rec.status === 'loaded' && rec.meshList) out.push(...rec.meshList);
  for (const o of ctx.dyn.children) if (o.isMesh && o.userData.masses) out.push(o);
  for (const r of records) if (r.ext || campusMode) out.push(r.mesh);
  return out;
}
// top-height raster of the solids (0.5 m cells in 16 m tiles, only where there is geometry): every triangle marks the cells whose centre
// lies within LT_CELL_R of it with its height there (walls: their top; sloped roofs: the plane height plus the slope over LT_CELL_R)
async function ltRaster(solids, box) {
  const TS = 32, TM = TS * LT_CELL, nTx = Math.ceil((box[1] - box[0]) / TM) + 1, tiles = new Map(), v = new THREE.Vector3();
  const nI = nTx * TS, nJ = (Math.ceil((box[3] - box[2]) / TM) + 1) * TS;
  const mark = (i, j, y) => {
    if (i < 0 || j < 0 || i >= nI || j >= nJ) return;
    const k = (i >> 5) + (j >> 5) * nTx; let a = tiles.get(k);
    if (!a) { a = new Float32Array(TS * TS).fill(-Infinity); tiles.set(k, a); }
    const q = (i & 31) + (j & 31) * TS; if (y > a[q]) a[q] = y;
  };
  let ts = performance.now(), nTri = 0;
  for (const m of solids) {
    m.updateWorldMatrix(true, false);
    const p = m.geometry.attributes.position, ix = m.geometry.index, n = ix ? ix.count : p.count, W = new Float32Array(p.count * 3), id = m.matrixWorld.equals(new THREE.Matrix4());
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); if (!id) v.applyMatrix4(m.matrixWorld); W[3 * i] = v.x - box[0]; W[3 * i + 1] = v.y; W[3 * i + 2] = v.z - box[2]; }
    for (let t = 0; t < n; t += 3) {
      const a = 3 * (ix ? ix.getX(t) : t), b = 3 * (ix ? ix.getX(t + 1) : t + 1), c = 3 * (ix ? ix.getX(t + 2) : t + 2);
      const ax = W[a], ay = W[a + 1], az = W[a + 2], bx = W[b], by = W[b + 1], bz = W[b + 2], cx = W[c], cy = W[c + 1], cz = W[c + 2];
      if (ax === bx && ax === cx && az === bz && az === cz && ay === by && ay === cy) continue;
      nTri++;
      const yMax = Math.max(ay, by, cy), yMin = Math.min(ay, by, cy);
      const i0 = Math.floor((Math.min(ax, bx, cx) - LT_CELL_R) / LT_CELL), i1 = Math.floor((Math.max(ax, bx, cx) + LT_CELL_R) / LT_CELL);
      const j0 = Math.floor((Math.min(az, bz, cz) - LT_CELL_R) / LT_CELL), j1 = Math.floor((Math.max(az, bz, cz) + LT_CELL_R) / LT_CELL);
      if ((i1 - i0 + 1) * (j1 - j0 + 1) <= 9) { for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) mark(i, j, yMax); continue; }
      // larger triangle: per cell, the 2D distance from the cell centre; height from the plane where it is not a wall
      const ux = bx - ax, uz = bz - az, wx = cx - ax, wz = cz - az, den = ux * wz - uz * wx;
      const flat = Math.abs(den) > 1e-6 && Math.abs(den) / Math.max(1e-9, Math.hypot((by - ay) * wz - uz * (cy - ay), (cy - ay) * ux - wx * (by - ay), den)) > 0.3;
      const segD = (px, pz, x1, z1, x2, z2) => { const dx = x2 - x1, dz = z2 - z1, L = dx * dx + dz * dz, s = L > 0 ? Math.max(0, Math.min(1, ((px - x1) * dx + (pz - z1) * dz) / L)) : 0; return Math.hypot(px - x1 - s * dx, pz - z1 - s * dz); };
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const px = (i + 0.5) * LT_CELL, pz = (j + 0.5) * LT_CELL;
        let inside = false, l1 = 0, l2 = 0;
        if (Math.abs(den) > 1e-9) { l1 = ((px - ax) * wz - (pz - az) * wx) / den; l2 = ((pz - az) * ux - (px - ax) * uz) / den; inside = l1 >= 0 && l2 >= 0 && l1 + l2 <= 1; }
        if (!inside && Math.min(segD(px, pz, ax, az, bx, bz), segD(px, pz, bx, bz, cx, cz), segD(px, pz, cx, cz, ax, az)) > LT_CELL_R) continue;
        let y = yMax;
        if (flat) {
          const gx = ((by - ay) * wz - (cy - ay) * uz) / den, gz = ((cy - ay) * ux - (by - ay) * wx) / den;  // plane slope
          const L1 = Math.max(0, l1), L2 = Math.max(0, l2), sc = L1 + L2 > 1 ? 1 / (L1 + L2) : 1;
          y = Math.min(yMax, Math.max(yMin, ay + (by - ay) * L1 * sc + (cy - ay) * L2 * sc) + Math.hypot(gx, gz) * LT_CELL_R * 2);
        }
        mark(i, j, y);
      }
      if ((t & 4095) === 0 && performance.now() - ts > 12) { await new Promise(r => setTimeout(r, 0)); ts = performance.now(); }
    }
    if (performance.now() - ts > 12) { await new Promise(r => setTimeout(r, 0)); ts = performance.now(); }  // on the time budget, not per solid
  }
  const R = { box, tiles, nTx, nI, nJ, triangles: nTri };
  R.top = (i, j) => { if (i < 0 || j < 0 || i >= nI || j >= nJ) return -Infinity; const a = tiles.get((i >> 5) + (j >> 5) * nTx); return a ? a[(i & 31) + (j & 31) * TS] : -Infinity; };
  // marked cells within reach of (x, z): [dx, dz, top] triples into out (reused), returns the count
  R.near = (x, z, reach, out) => {
    let n = 0;
    const fx = (x - box[0]) / LT_CELL, fz = (z - box[2]) / LT_CELL, rc = reach / LT_CELL;
    for (let j = Math.floor(fz - rc); j <= Math.floor(fz + rc); j++) {
      if (j < 0 || j >= nJ) continue;
      for (let i = Math.floor(fx - rc); i <= Math.floor(fx + rc); i++) {
        const y = R.top(i, j); if (y === -Infinity) continue;
        const dx = (i + 0.5) * LT_CELL + box[0] - x, dz = (j + 0.5) * LT_CELL + box[2] - z;
        if (dx * dx + dz * dz > reach * reach) continue;
        out[3 * n] = dx; out[3 * n + 1] = dz; out[3 * n + 2] = y; n++;
      }
    }
    return n;
  };
  return R;
}
// the clearance fit of one tree (see the section head) -> null (dropped; why counts the reason) or the placed tree. The lidar position is
// the tree top: the crown may move up to 0.45 of its radius from it into free space, the trunk up to LT_MOVE_M (and stays within a
// quarter of the crown radius of the crown centre). Crown candidates on three rings; each takes the largest radius that clears every
// wall above its base (LT_GAP_M); a trunk position nearest the top that clears the walls by LT_WALL_M; best = largest crown, least moved.
const LT_MOVE_M = 2.5;
const LT_OFFS = (() => { const o = [[0, 0]]; for (const m of [0.15, 0.3, 0.45]) for (let k = 0; k < 12; k++) o.push([Math.cos(k * Math.PI / 6) * m, Math.sin(k * Math.PI / 6) * m]); return o; })();
let ltNear = new Float32Array(3 * 4096), ltObs = new Float32Array(2 * 4096), ltStem = new Float32Array(3 * 4096);
function ltFitTree(tr, x, z, g, R, why) {
  const rFull = tr.r * Math.max(tr.jx, tr.jz), H = tr.b + 0.5 * tr.ch, mv = Math.min(LT_MOVE_M, 0.4 * rFull);
  const yBot = g + tr.b + tr.ch / 2 * (1 - tr.jy), yObst = Math.min(yBot, g + 0.5 * H) - 0.25;
  const reach = rFull * 1.45 + mv + 1.5, cap = Math.ceil(Math.PI * (reach / LT_CELL + 1) ** 2) * 3;
  if (ltNear.length < cap) { ltNear = new Float32Array(cap); ltObs = new Float32Array(cap); ltStem = new Float32Array(cap); }
  const n = R.near(x, z, reach, ltNear), gLo = g - 2;
  let no = 0, ns = 0;
  for (let k = 0; k < n; k++) {
    const dx = ltNear[3 * k], dz = ltNear[3 * k + 1], top = ltNear[3 * k + 2];
    if (top > yObst) { ltObs[2 * no] = dx; ltObs[2 * no + 1] = dz; no++; }
    if (top > gLo + LT_DECK_M && Math.hypot(dx, dz) < mv + rFull * 0.15 + LT_WALL_M + 3) { ltStem[3 * ns] = dx; ltStem[3 * ns + 1] = dz; ltStem[3 * ns + 2] = top; ns++; }
  }
  const stemClear = (tx, tz) => {  // distance from a trunk position (offset from the top) to the nearest wall standing above its ground
    const gT = terrSurf(x + tx, z + tz);
    let d = Infinity;
    for (let k = 0; k < ns; k++) if (ltStem[3 * k + 2] > gT + LT_DECK_M) { const q = Math.hypot(ltStem[3 * k] - tx, ltStem[3 * k + 1] - tz); if (q < d) d = q; }
    return [d - LT_CELL_R, gT];
  };
  const minR = Math.max(0.9, 0.3 * rFull);
  let best = null, sawCrown = false;
  for (const [fx, fz] of LT_OFFS) {
    const ox = fx * rFull, oz = fz * rFull, om = Math.hypot(ox, oz);
    let C = Infinity;
    for (let k = 0; k < no; k++) { const d = Math.hypot(ltObs[2 * k] - ox, ltObs[2 * k + 1] - oz); if (d < C) C = d; }
    const Rc = Math.min(rFull, C - LT_CELL_R - LT_GAP_M);
    if (Rc < minR) continue;
    sawCrown = true;
    if (best && Rc - 0.3 * om < best.score) continue;  // cannot win even with the trunk at the top
    // trunk: the point of the disc |T - crown| <= Rc / 4 nearest the top, else turned towards free space or at the crown centre
    const lim = 0.25 * Rc, toTop = om > lim ? lim / om : 1, cand = [[ox * (1 - toTop), oz * (1 - toTop)]];
    if (om > 1e-6) { const a0 = Math.atan2(-oz, -ox); for (const da of [0.8, -0.8, 1.6, -1.6]) cand.push([ox + Math.cos(a0 + da) * lim, oz + Math.sin(a0 + da) * lim]); cand.push([ox, oz]); }
    else for (let q = 0; q < 6; q++) cand.push([Math.cos(q * 1.047) * lim, Math.sin(q * 1.047) * lim]);
    for (const [tx, tz] of cand) {
      const tm = Math.hypot(tx, tz); if (tm > mv + 1e-6) continue;
      const stemR = Math.max(tr.rad, 0.1 * Rc), [sd, gT] = stemClear(tx, tz);
      if (sd < stemR + LT_WALL_M) continue;
      const score = Rc - 0.3 * om - 0.3 * tm;
      if (!best || score > best.score + 1e-6) best = { score, Rc, ox, oz, om, tx, tz, tm, sd, gT };
      break;  // candidates are ordered nearest-to-top first
    }
    if (best && best.Rc >= rFull - 1e-6 && best.om === 0 && best.tm === 0) break;  // untouched: nothing better exists
  }
  if (!best) { if (sawCrown) why.wall++; else why.noRoom++; return null; }
  const s = Math.min(1, best.Rc / rFull), ch = s < 0.999 ? tr.ch * (0.55 + 0.45 * s) : tr.ch, dTC = Math.hypot(best.ox - best.tx, best.oz - best.tz);
  return { x: x + best.tx, z: z + best.tz, g, gT: best.gT, cx: x + best.ox, cz: z + best.oz, r: tr.r * s, b: tr.h - ch, ch, s, o: best.om, t: best.tm,
    rad: Math.max(0.06, Math.min(tr.rad, best.sd / 2.75, (best.Rc - dTC) / 2.7)) };
}
async function loadLidarTrees() {
  if (lt.status !== 'not started') return;
  if (!registry.campusTrees) { lt.status = 'not configured'; return; }
  if (!ctx.available || !terr.available) { lt.status = 'no terrain'; return; }
  lt.status = 'loading';
  const t0 = performance.now(), T = await fetchJson(new URL(registry.campusTrees, registryUrl).href, true).catch(() => null);
  if (!T || !T.origin || !Array.isArray(T.x)) { lt.status = 'no file'; return; }
  lt.ms.fetch = Math.round(performance.now() - t0);
  const map = (x, z) => { const [la, lo] = sceneToLLOf(T.origin, 0, x, z); return llToScene(la, lo); };
  const o = map(0, 0), ex = map(100, 0), ez = map(0, 100);
  const A = (ex[0] - o[0]) / 100, B = (ez[0] - o[0]) / 100, C = (ex[1] - o[1]) / 100, D = (ez[1] - o[1]) / 100, det = A * D - B * C;
  const area = T.area || { frameX: [-600, 600], frameZ: [-600, 600] };
  lt.inSquare = (x, z) => { const u = x - o[0], w = z - o[1], fx = (D * u - B * w) / det, fz = (-C * u + A * w) / det; return fx > area.frameX[0] && fx < area.frameX[1] && fz > area.frameZ[0] && fz < area.frameZ[1]; };
  const gx0 = terr.x0 + 1, gx1 = terr.x0 + (terr.nx - 1) * terr.sp - 1, gz0 = terr.z0 + 1, gz1 = terr.z0 + (terr.nz - 1) * terr.sp - 1;
  const n = T.count || T.x.length, cand = [];
  let offTerrain = 0;
  for (let i = 0; i < n; i++) {
    const fx = T.x[i] / 10, fz = T.z[i] / 10, x = A * fx + B * fz + o[0], z = C * fx + D * fz + o[1];
    if (x < gx0 || x > gx1 || z < gz0 || z > gz1) { offTerrain++; continue; }
    cand.push([i, x, z, terrSurf(x, z)]);
  }
  lt.T = T; lt.cand = cand; lt.offTerrain = offTerrain; lt.inFile = n;
  lt.tree = i => ltTree(T, i);
  lt.forms = ltForms();
  ltLeafU.uLeaf.value = ltLeafAtlas();
  lt.mats = { crown: ltMaterial(false), cards: ltMaterial(false, { cards: true }), trunk: ltMaterial(false, { trunk: true }), depth: ltMaterial(true), depthCards: ltMaterial(true, { cards: true }) };
  // ambient occlusion: the trees stay out of the override pass (it cannot cut the leaf cards) and are drawn here with their own normal
  // materials, so the AO pass sees the crowns rather than the wall edge behind them (which used to print a dark line across the foliage)
  lt.nmats = { solid: ltMaterial(false, { normal: true }), cards: ltMaterial(false, { normal: true, cards: true }) };
  aoTrees = (rr, rt) => {
    if (!lt.group.parent || !ltOn()) return;
    const ac = rr.autoClear; rr.autoClear = false; rr.setRenderTarget(rt);
    for (const m of lt.meshes) { m.userData.mat = m.material; m.material = m.material === lt.mats.cards ? lt.nmats.cards : lt.nmats.solid; }
    lt.group.visible = true; rr.render(lt.group, camera); lt.group.visible = false;  // restored with the scene by restoreVisibility
    for (const m of lt.meshes) { m.material = m.userData.mat; m.userData.mat = null; }
    rr.autoClear = ac;
  };
  // a fit of this page kept from an earlier load (same inputs): shown now, before the buildings it was fitted against have arrived;
  // checked against the buildings as drawn below and fitted again when they differ
  lt.ver = ltVersion(T, cand);
  const hit = await ltCacheGet(lt.ver);
  const shown = () => {
    lt.status = 'loaded';
    lt.ms.total = Math.round(performance.now() - t0); lt.atMs = Math.round(performance.now());
    rebuildOsmTrees();
    updateContext(); syncControls(); syncAttribution(); shadowDirty();
    lt.shellsCulled = true;  // (name kept: the arrival hand-off waits for it)
  };
  if (hit) {
    const t2 = performance.now();
    await ltBuild(hit.keep, hit.fit, hit.dropped);
    await precompile(lt.group);
    gmApply(hit.mask, hit.N);
    lt.cache = 'shown'; lt.ms.fromCache = Math.round(performance.now() - t2);
    shown();
  }
  // the fit needs the buildings as drawn: wait for the lidar buildings, the landmarks and the modelled shells (late ones re-run it)
  await until(ltInputsSettled, 20000);
  lt.ms.waited = Math.round(performance.now() - t0);
  lt.fitStarted = true;
  if (hit && ltSig(ltSolids()) === hit.sig) lt.cache = 'hit';
  else {
    if (hit) lt.cache = 'stale';  // the buildings differ from the ones the kept fit saw: fit again (the trees are replaced in place)
    await ltFit();
    if (!hit) { await precompile(lt.group); shown(); } else requestRender();
  }
  lt.fitDone = true;
  if (lt.again) { lt.again = false; ltRefit(); }
}
const ltInputsSettled = () => !['loading', 'not started'].includes(lidar.status) && lmSettled() && nbShells.done;
// ---- the fit in the derived-data cache: one entry per page; the campus view's is always kept, of the building pages the most recent few
const LT_CACHE_V = 1, LT_CACHE_KEEP = 3, LT_KF = ['i', 'x', 'z', 'g', 'gT', 'cx', 'cz', 'r', 'b', 'ch', 's', 'o', 't', 'rad'];
const ltCacheKey = () => 'lt:' + (campusMode ? '@campus' : entry.id);
// everything the fit depends on apart from the buildings: the fit code itself, its constants, the tree file, the terrain grid
function ltVersion(T, cand) {
  const H = hasher().s(LT_CACHE_V).s(ltCacheKey()).s(isPhone ? 'phone' : 'desk');
  for (const f of [ltFit, ltRaster, ltFitTree, ltTree, ltSolids, gmTrees, gmApply, ltBuild, ltMesh]) H.s(f.toString());
  for (const v of [LT_CELL, LT_CELL_R, LT_WALL_M, LT_GAP_M, LT_DECK_M, LT_MOVE_M, LT_CHUNK_M, terr.x0, terr.z0, terr.nx, terr.nz, terr.sp, T.count || T.x.length, cand.length]) H.n(v);
  H.s(JSON.stringify(T.origin || null)).s(JSON.stringify(T.area || null));
  for (const k of ['x', 'z', 'h', 'r', 'b', 't']) { const a = T[k] || []; for (let i = 0; i < a.length; i += 7) H.n(a[i]); }
  for (const c of cand) H.n(c[3]);  // the terrain heights under the trees
  if (terr.h) for (let i = 0; i < terr.h.length; i += 13) H.n(terr.h[i]);  // and a sample of the whole grid (trunk positions read it nearby)
  return H.out();
}
// the buildings as drawn (what the raster sees): count, index and a sample of the positions of every solid, its world matrix, the hidden lidar buildings
// (order-free: the landmarks and shells arrive in a different order on every load)
function ltSig(solids) {
  const each = solids.map(m => {
    m.updateWorldMatrix(true, false);
    const p = m.geometry.attributes.position, a = p.array, ix = m.geometry.index, H = hasher();
    let sum = 0;
    for (let i = 0; i < a.length; i += 11) sum += a[i] * (1 + (i % 7));
    H.n(p.count).n(ix ? ix.count : -1).n(sum);
    for (const e of m.matrixWorld.elements) H.n(e);
    return H.out();
  }).sort();
  return hasher().n(solids.length).s([...lidar.hidden].sort().join(',')).s(each.join(',')).out();
}
async function ltCacheGet(ver) {
  const t0 = performance.now(), e = await dcache.get(ltCacheKey()).catch(() => null);
  lt.ms.cacheRead = Math.round(performance.now() - t0);
  if (!e || e.v !== ver || !(e.keep instanceof Float64Array) || !(e.mask instanceof Uint8Array) || e.keep.length !== e.n * LT_KF.length) { lt.cache = e ? 'outdated' : 'none'; return null; }
  const keep = [];
  for (let j = 0; j < e.n; j++) { const k = {}; LT_KF.forEach((f, q) => { k[f] = e.keep[j * LT_KF.length + q]; }); keep.push(k); }
  return { keep, fit: e.fit, dropped: e.dropped, mask: e.mask, N: e.N, sig: e.sig };
}
async function ltCachePut(sig, keep, fit, dropped, mask, N) {
  if (!lt.ver) return;
  const flat = new Float64Array(keep.length * LT_KF.length);
  keep.forEach((k, j) => LT_KF.forEach((f, q) => { flat[j * LT_KF.length + q] = k[f]; }));
  const key = ltCacheKey();
  await dcache.put(key, { v: lt.ver, sig, n: keep.length, keep: flat, fit, dropped, mask, N, t: Date.now() });
  lt.cacheStored = (lt.cacheStored || 0) + 1;
  if (campusMode) return;
  const idx = ((await dcache.get('lt:index')) || []).filter(k => k !== key);
  idx.push(key);
  while (idx.length > LT_CACHE_KEEP) await dcache.del(idx.shift());
  await dcache.put('lt:index', idx);
}
// raster the drawn buildings, fit every candidate, (re)build the chunk meshes and the ground mask
async function ltFit() {
  const t1 = performance.now(), solids = ltSolids(), settled = ltInputsSettled(), sig = settled ? ltSig(solids) : null;
  const R = await ltRaster(solids, [terr.x0, terr.x0 + (terr.nx - 1) * terr.sp, terr.z0, terr.z0 + (terr.nz - 1) * terr.sp]);
  lt.ms.raster = Math.round(performance.now() - t1);
  const why = { wall: 0, noRoom: 0 }, keep = [], stat = { untouched: 0, shrunk: 0, moved: 0 };
  let ts = performance.now();
  for (const [i, x, z, g] of lt.cand) {
    const f = ltFitTree(ltTree(lt.T, i), x, z, g, R, why);
    if (f) { f.i = i; keep.push(f); if (f.s < 0.999) stat.shrunk++; else if (f.o > 0 || f.t > 0) stat.moved++; else stat.untouched++; }
    if (performance.now() - ts > 12) { await new Promise(r => setTimeout(r, 0)); ts = performance.now(); }
  }
  lt.ms.fit = Math.round(performance.now() - t1 - lt.ms.raster);
  const fit = { ...stat, dropped: why.wall + why.noRoom, droppedWall: why.wall, droppedNoRoom: why.noRoom, rasterTriangles: R.triangles, solids: solids.length };
  const dropped = { offTerrain: lt.offTerrain, inBuilding: why.wall, noRoom: why.noRoom };
  await ltBuild(keep, fit, dropped);
  lt.ms.build = Math.round(performance.now() - t1);
  // ground mask: contact shade at the walls, soil under the crowns; kept with the fit when every building was in place for it
  gmTrees(R, keep).then(mask => { if (mask && sig) ltCachePut(sig, keep, fit, dropped, mask, gm.size).catch(() => {}); });
  shadowDirty();
}
// the fitted trees -> the chunk meshes (replacing the previous ones) and the fit statistics
async function ltBuild(keep, fit, dropped) {
  let ts = performance.now();
  for (const m of lt.meshes) { lt.group.remove(m); m.geometry.dispose(); }
  lt.meshes = [];
  const F = lt.forms, chunks = new Map(), key = (x, z) => Math.floor(x / LT_CHUNK_M) + ',' + Math.floor(z / LT_CHUNK_M);
  for (const k of keep) { const c = key(k.x, k.z); if (!chunks.has(c)) chunks.set(c, []); chunks.get(c).push(k); }
  const tris = { x: 0, hi: 0, lo: 0, trunk: 0 };
  for (const [ck, list] of chunks) {
    const byForm = new Map(), add = (f, k) => { if (!byForm.has(f)) byForm.set(f, []); byForm.get(f).push(k); };
    for (const k of list) { const tr = ltTree(lt.T, k.i); add(tr.form, k); add(tr.lo, k); add(tr.form + 'X', k); add(tr.trunkForm, k); if (tr.trunkForm === 'trunk') add('trunkX', k); }
    const [cx, cz] = ck.split(',').map(v => (+v + 0.5) * LT_CHUNK_M), cy = list.reduce((a, k) => a + k.g, 0) / list.length;
    const hasX = byForm.has('trunkX');
    for (const [form, items] of byForm) {
      const m = ltMesh(form, items), lod = form === 'trunk' || form === 'trunkC' ? 'trunk' : form === 'trunkX' || form.endsWith('X') ? 'x' : form.endsWith('Lo') ? 'lo' : 'hi';
      m.userData.chunkC = [cx, cz, cy]; m.userData.lod = lod; m.userData.form = form; m.userData.hasX = (lod === 'hi' && !!F[form + 'X']) || (form === 'trunk' && hasX);
      tris[lod === 'trunk' || form === 'trunkX' ? 'trunk' : lod] += m.userData.tris;
      if (lod !== 'lo') m.visible = false;  // the LOD check before the first frame decides
    }
    if (performance.now() - ts > 12) { await new Promise(r => setTimeout(r, 0)); ts = performance.now(); }
  }
  lt.keep = new Map(keep.map(k => [k.i, k]));
  lt.fit = fit;
  lt.fits++;
  Object.assign(lt, { shown: keep.length, dropped, chunks: chunks.size,
    triangles: Math.round(tris.x + tris.hi + tris.lo + tris.trunk), tris: Object.fromEntries(Object.entries(tris).map(([k, v]) => [k, Math.round(v)])) });
}
// a landmark or shell placed after the fit: fit again against everything drawn now (one at a time; a request during a fit queues one more)
async function ltRefit() {
  if (!lt.fitStarted) return;  // the first fit has not started yet: it sees everything placed by then
  if (!lt.fitDone || lt.fitting) { lt.again = true; return; }
  lt.fitting = true; lt.again = false;
  try { await ltFit(); } finally { lt.fitting = false; }
  requestRender();
  if (lt.again) ltRefit();
}
// one InstancedMesh of a form for the given placed trees
function ltMesh(form, items) {
  const F = lt.forms, geo = F[form], trunk = form.startsWith('trunk'), cards = !trunk && form.endsWith('X');
  const mesh = new THREE.InstancedMesh(geo, trunk ? lt.mats.trunk : cards ? lt.mats.cards : lt.mats.crown, items.length);
  const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), V = new THREE.Vector3(), col = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);
  const aG = new Float32Array(items.length), aD = new Float32Array(items.length);
  items.forEach((k, j) => {
    const tr = lt.tree(k.i);
    Q.setFromAxisAngle(up, tr.yaw);
    if (form === 'trunkX') {  // crown-radius branches up to the crown centre
      V.set(k.x, k.gT - 0.15, k.z); S.set(k.r, k.g - k.gT + k.b + 0.5 * k.ch + 0.15, k.r); col.setRGB(tr.bark[0], tr.bark[1], tr.bark[2], THREE.SRGBColorSpace);
    } else if (form === 'trunkC') {
      V.set(k.x, k.gT - 0.3, k.z); S.set(k.rad, k.g - k.gT + 0.3 + k.b + 0.85 * k.ch, k.rad); col.setRGB(tr.bark[0], tr.bark[1], tr.bark[2], THREE.SRGBColorSpace);
    } else if (trunk) {
      V.set(k.x, k.gT - 0.3, k.z); S.set(k.rad, k.g - k.gT + k.b + 0.3 + k.ch * (tr.kind === 2 ? 0.42 : 0.3), k.rad); col.setRGB(tr.bark[0], tr.bark[1], tr.bark[2], THREE.SRGBColorSpace);
    } else {
      V.set(k.cx, k.g + k.b + k.ch / 2, k.cz);
      S.set(k.r * tr.jx, (form.startsWith('conifer') ? k.ch : k.ch / 2) * tr.jy, k.r * tr.jz);
      col.setRGB(tr.tint[0], tr.tint[1], tr.tint[2], THREE.SRGBColorSpace);
    }
    M4.compose(V, Q, S);
    mesh.setMatrixAt(j, M4); mesh.setColorAt(j, col);
    aG[j] = trunk ? k.gT : k.g; aD[j] = campusMode ? 1e4 : rectDist(k.x, k.z);
  });
  mesh.geometry = geo.clone();  // the unit shapes are small; per-chunk instanced attributes need a geometry of their own
  mesh.geometry.setAttribute('aG', new THREE.InstancedBufferAttribute(aG, 1));
  mesh.geometry.setAttribute('aD', new THREE.InstancedBufferAttribute(aD, 1));
  mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere(); mesh.computeBoundingBox();
  mesh.castShadow = !isPhone; mesh.receiveShadow = false; mesh.customDepthMaterial = cards ? lt.mats.depthCards : lt.mats.depth;
  mesh.matrixAutoUpdate = false; mesh.userData.lidarTrees = trunk ? 'trunks' : 'crowns';
  mesh.userData.trees = items.map(k => k.i);
  mesh.userData.tris = (geo.index ? geo.index.count : geo.attributes.position.count) / 3 * items.length;
  lt.group.add(mesh); lt.meshes.push(mesh);
  return mesh;
}
// LOD by chunk, from the camera's distance to the chunk box (3D: a high camera is far from everything): card crowns and branching
// trunks close, hull crowns near, light crowns far, trunks only within LT_TRUNK_FAR_M; checked before each drawn frame (a few dozen meshes)
beforeRender = () => {
  if (!lt.group.visible) return;
  let hid = 0, near = 0, ch = false;
  const P = camera.position, hw = LT_CHUNK_M / 2;
  for (const m of lt.meshes) {
    const L = m.userData.lod, c = m.userData.chunkC;
    if (!c) continue;
    const d = Math.hypot(Math.max(0, Math.abs(P.x - c[0]) - hw), Math.max(0, Math.abs(P.z - c[1]) - hw), P.y - c[2]);
    const close = m.userData.hasX && d < LT_CLOSE_M;
    const vis = L === 'trunk' ? d < LT_TRUNK_FAR_M && !close : L === 'x' ? d < LT_CLOSE_M : L === 'hi' ? d < LT_NEAR_M && !close : d >= LT_NEAR_M;
    if (m.visible !== vis) { m.visible = vis; ch = true; }
    if (L === 'trunk' && !vis) hid++;
    if (L !== 'lo' && L !== 'trunk' && vis) near++;
  }
  lt.lodHidden = hid; lt.lodNear = near;
  // a LOD switch changes the tree shadows: while the camera moves the shadow map is redrawn once the view rests (200 ms after the last
  // switch), not on the frame of every switch, so zooming through the LOD distances does not stall on a full shadow pass each time
  // (a phone GPU redraws the whole 2048 px map for it). Until then the switched chunks keep their previous shadow.
  if (ch && (tween || performance.now() - lastMotion < 140)) {
    clearTimeout(lt.shadowT);
    lt.shadowT = setTimeout(() => { renderer.shadowMap.needsUpdate = true; requestRender(); }, 200);
  } else if (ch) renderer.shadowMap.needsUpdate = true;
};
function rebuildOsmTrees() {  // the OSM tree points again, now without those inside the lidar tree square
  for (const o of [...ctx.dyn.children]) if (o.userData.trees) {
    ctx.dyn.remove(o); const i = noAO.indexOf(o); if (i >= 0) noAO.splice(i, 1); o.geometry.dispose(); o.material.dispose();
  }
  buildTrees();
  requestRender();
}

// ---- construction zones (OpenStreetMap, checked when the page opens) ----------------------------------------------------------------
// After the first frame and without blocking anything, one Overpass API request for this page's ground square (the far map patch) asks for
// landuse=construction, building=construction, buildings with a construction=* tag and highway=construction. The request carries only the
// bounding box and these tags (POST body; no referrer, no credentials); timeout 8 s, one retry on a second public endpoint (12 s: it is
// slower, about 8-13 s in tests on 9 Dec 2026); the
// answer is kept in sessionStorage for CZ_CACHE_MS (a failure for CZ_FAIL_CACHE_MS), so reloads do not ask again. If the check fails, the construction areas of the stored
// campus ground file (OpenStreetMap as of 9 Dec 2026) are used instead, without names or dates. Drawn: Map ground, a hatched orange-grey
// zone with a thin outline in the ground patches and a short label (campus view); Photo ground, the outline only (a draped line);
// highway=construction ways as dashed bands; lidar buildings tagged as under construction get a light scaffold tint. Only what OpenStreetMap
// mappers have entered: sites nobody mapped, or mapped late, are missing; finished sites stay until someone retags them.
const CZ_ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const CZ_TIMEOUT_MS = [8000, 12000], CZ_CACHE_MS = 6 * 3600 * 1000, CZ_FAIL_CACHE_MS = 15 * 60 * 1000, CZ_STORED = '9 Dec 2026';
const CZ_SCAFFOLD = [0.89, 0.84, 0.74];  // sRGB: a light ochre-grey for buildings under construction
const czDate = iso => { const d = new Date(iso); return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null; };
function czBBox() {  // [south, west, north, east] of the far ground square, rounded outwards to 1e-4 degrees
  const half = (campusMode && registry.campusTerrain ? 1360 : 1040) / 2, la = [], lo = [];
  for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const [a, b] = sceneToLL(ctx.centre.x + dx * half, ctx.centre.y + dz * half); la.push(a); lo.push(b); }
  const f = v => Math.floor(v * 1e4) / 1e4, c = v => Math.ceil(v * 1e4) / 1e4;
  return [f(Math.min(...la)), f(Math.min(...lo)), c(Math.max(...la)), c(Math.max(...lo))];
}
async function czFetch(url, body, ms) {
  const ac = new AbortController(), tm = setTimeout(() => ac.abort(), ms), t0 = performance.now();
  try {
    const r = await fetch(url, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, referrerPolicy: 'no-referrer', credentials: 'omit', cache: 'no-store', signal: ac.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const txt = await r.text(), j = JSON.parse(txt);
    if (!Array.isArray(j.elements)) throw new Error('no elements' + (j.remark || j.error ? ': ' + String(j.remark || j.error).slice(0, 80) : ''));
    return { elements: j.elements, bytes: txt.length, ms: Math.round(performance.now() - t0) };
  } finally { clearTimeout(tm); }
}
async function czStart() {
  if (cz.status !== 'not started' || !ctx.available || !ctx.data) return;
  cz.status = 'checking';
  const bb = czBBox(), key = 'cz-v1:' + bb.join(',');
  let hit = null;
  try { const v = JSON.parse(sessionStorage.getItem(key) || 'null'); if (v && (v.fail ? Date.now() - v.t < CZ_FAIL_CACHE_MS : Date.now() - v.t < CZ_CACHE_MS && Array.isArray(v.e))) hit = v; } catch (e) { /* storage blocked */ }
  if (hit && hit.fail) {  // failed a few minutes ago in this tab: the stored map, no new request
    cz.req = { cached: true, failedAt: new Date(hit.t).toISOString() };
    czApply(null, 'stored', null);
    return;
  }
  if (hit) {
    cz.req = { cached: true, checkedAt: new Date(hit.t).toISOString(), results: hit.e.length };
    czApply(hit.e, 'live', new Date(hit.t));
    return;
  }
  const B = `(${bb.join(',')})`;
  const q = `[out:json][timeout:8];(way["landuse"="construction"]${B};relation["landuse"="construction"]${B};way["building"="construction"]${B};way["building"]["construction"]${B};way["highway"="construction"]${B};);out meta geom;`;
  const body = 'data=' + encodeURIComponent(q), tries = [];
  for (const [n, url] of CZ_ENDPOINTS.entries()) {
    try {
      const r = await czFetch(url, body, CZ_TIMEOUT_MS[n]);
      const keep = ['landuse', 'building', 'construction', 'highway', 'name'];
      const e = r.elements.map(x => {
        const tags = {}; for (const k of keep) if (x.tags && x.tags[k] != null) tags[k] = String(x.tags[k]).slice(0, 120);
        const geomOf = gg => (gg || []).map(p => [p.lat, p.lon]);
        return { type: x.type, id: x.id, ts: x.timestamp || null, tags, g: x.type === 'way' ? geomOf(x.geometry) : null,
          m: x.type === 'relation' ? (x.members || []).filter(mm => mm.type === 'way' && mm.role !== 'inner').map(mm => geomOf(mm.geometry)) : null };
      });
      tries.push({ endpoint: new URL(url).host, ok: true, ms: r.ms });
      cz.req = { cached: false, bbox: bb, bytesSent: body.length, bytesReceived: r.bytes, ms: r.ms, results: e.length, tries };
      try { sessionStorage.setItem(key, JSON.stringify({ t: Date.now(), e })); } catch (err) { /* storage full or blocked */ }
      czApply(e, 'live', new Date());
      return;
    } catch (err) { tries.push({ endpoint: new URL(url).host, ok: false, error: String(err && (err.name === 'AbortError' ? 'timeout' : err.message)).slice(0, 100) }); }
  }
  cz.req = { cached: false, bbox: bb, bytesSent: body.length, tries };
  try { sessionStorage.setItem(key, JSON.stringify({ t: Date.now(), fail: true })); } catch (err) { /* storage blocked */ }
  czApply(null, 'stored', null);
}
function czApply(elements, source, when) {
  cz.zones = []; cz.lines = []; cz.buildings = new Set();
  const bbOf = r => { let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const q of r) { a = Math.min(a, q[0]); c = Math.max(c, q[0]); b = Math.min(b, q[1]); d = Math.max(d, q[1]); } return [a, b, c, d]; };
  const area = r => { let s2 = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s2 += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return Math.abs(s2) / 2; };
  if (elements) {
    for (const e of elements) {
      const t = e.tags || {}, date = e.ts ? czDate(e.ts) : null, toS = g => g.map(([la, lo]) => llToScene(la, lo));
      const isB = !!t.building && (t.building === 'construction' || t.construction != null);
      if (isB) cz.buildings.add((e.type === 'relation' ? 'r' : 'w') + e.id);
      if (t.highway === 'construction' && e.g && e.g.length > 1) {
        const p = toS(e.g); cz.lines.push({ p, bb: bbOf(p), w: /footway|path|cycleway|steps|pedestrian/.test(t.construction || '') ? 2 : 5 });
        continue;
      }
      const rings = (e.g ? [e.g] : e.m || []).filter(g => g.length > 3 && g[0][0] === g[g.length - 1][0] && g[0][1] === g[g.length - 1][1]).map(toS);
      for (const r of rings) cz.zones.push({ r, bb: bbOf(r), name: t.name || null, date, building: isB, a: area(r), id: e.type + '/' + e.id });
    }
  } else if (ctx.groundData) {
    for (const a of ctx.groundData.areas || []) if (a.k === 'construction' && a.r && a.r[0]) cz.zones.push({ r: a.r[0], bb: bbOf(a.r[0]), name: null, date: null, building: false, a: area(a.r[0]), stored: true });
  }
  cz.source = source; cz.checkedAt = when; cz.status = 'done';
  czOutlines(); czRepaint(); czTint(); czLabels();
  syncControls();
}
function czDrawPatch(c, hit, trace, ppm) {  // into a Map ground patch (renderPatch): hatched zone, thin outline; dashed construction roads
  if (!cz.on || (!cz.zones.length && !cz.lines.length)) return;
  c.save();
  c.lineJoin = 'round'; c.lineCap = 'butt';
  for (const z of cz.zones) {
    if (!hit(z.bb)) continue;
    c.beginPath(); trace(z.r); c.closePath();
    c.fillStyle = 'rgba(214,160,112,0.26)'; c.fill();
    {  // hatch: 45-degree lines clipped to the zone (every 3 m; coarser on the low-resolution patches so it still reads)
      const fine = ppm >= 2, step = fine ? 3 : 6;
      c.save(); c.clip();
      c.beginPath();
      const [x0, z0, x1, z1] = z.bb, span = (x1 - x0) + (z1 - z0);
      for (let d = -span; d <= span; d += step) { c.moveTo(x0 + d, z0); c.lineTo(x0 + d + (z1 - z0), z1); }
      c.lineWidth = fine ? 0.45 : 1.4; c.strokeStyle = fine ? 'rgba(176,108,58,0.5)' : 'rgba(176,108,58,0.4)'; c.stroke();
      c.restore();
    }
    c.beginPath(); trace(z.r); c.closePath();
    c.lineWidth = Math.max(0.4, 1.3 / ppm); c.strokeStyle = 'rgba(170,98,48,0.85)'; c.stroke();
  }
  c.setLineDash([2.4, 1.6]);
  for (const l of cz.lines) { if (!hit(l.bb)) continue; c.beginPath(); trace(l.p); c.lineWidth = l.w; c.strokeStyle = 'rgba(200,128,70,0.55)'; c.stroke(); }
  c.restore();
}
function czRepaint() {  // the Map patches that a zone or construction road touches are drawn again, one per tick
  if (!drawing()) return;
  const items = [...cz.zones, ...cz.lines].map(z => z.bb);
  const gen = ctx.gen, todo = ctx.loaded.filter(L => L.t.patch && items.some(b => { const P = L.t.patch; return b[2] >= P.x0 - P.pad && b[0] <= P.x0 + P.s + P.pad && b[3] >= P.z0 - P.pad && b[1] <= P.z0 + P.s + P.pad; }));
  cz.repainted = todo.length;
  const step = () => {
    if (gen !== ctx.gen || !todo.length) return;
    const L = todo.shift();
    L.tex.image = renderPatch(L.t.patch); L.tex.needsUpdate = true; requestRender();
    setTimeout(step, 0);
  };
  step();
}
function czOutlines() {  // draped outline (both ground styles): a 1 m band riding over the ground mesh plus a 1 px line for far views; rebuilt when terrain is switched
  for (const o of [...cz.group.children]) { cz.group.remove(o); o.geometry.dispose(); o.material.dispose(); }
  if (!cz.zones.length && !cz.lines.length) return;
  const pts = [], band = [];
  const seg = (a, b) => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / 3)), px = -(b[1] - a[1]) / (L || 1) * 0.5, pz = (b[0] - a[0]) / (L || 1) * 0.5;
    for (let i = 0; i < n; i++) {
      const u = i / n, v = (i + 1) / n, x1 = a[0] + (b[0] - a[0]) * u, z1 = a[1] + (b[1] - a[1]) * u, x2 = a[0] + (b[0] - a[0]) * v, z2 = a[1] + (b[1] - a[1]) * v;
      const y1 = groundAt(x1, z1), y2 = groundAt(x2, z2);
      pts.push(x1, y1 + 0.6, z1, x2, y2 + 0.6, z2);
      band.push(x1 - px, y1 + 0.3, z1 - pz, x2 - px, y2 + 0.3, z2 - pz, x2 + px, y2 + 0.3, z2 + pz, x1 - px, y1 + 0.3, z1 - pz, x2 + px, y2 + 0.3, z2 + pz, x1 + px, y1 + 0.3, z1 + pz);
    }
  };
  for (const z of cz.zones) for (let i = 0; i < z.r.length; i++) seg(z.r[i], z.r[(i + 1) % z.r.length]);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const ln = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xb4662c, transparent: true, opacity: 0.9, depthWrite: false }));
  ln.renderOrder = 3; ln.matrixAutoUpdate = false; ln.frustumCulled = false;
  const gb = new THREE.BufferGeometry(); gb.setAttribute('position', new THREE.Float32BufferAttribute(band, 3));
  const bm = new THREE.Mesh(gb, new THREE.MeshBasicMaterial({ color: 0xc8783a, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }));
  bm.renderOrder = 3; bm.matrixAutoUpdate = false; bm.frustumCulled = false;
  cz.group.add(bm, ln);
  cz.group.visible = cz.on;
  if (!noAO.includes(cz.group)) noAO.push(cz.group);
  requestRender();
}
function czTint() {  // lidar buildings that OSM tags as under construction: a light scaffold tone instead of the finished look
  if (cz.status !== 'done' || lidar.status !== 'loaded') return;
  let n = 0;
  for (const m of lidar.meshes) {
    const { starts, bids } = m.userData, col = m.geometry.attributes.color, fid = m.geometry.attributes.aFid;
    if (!starts || !col) continue;
    let ch = false;
    for (let k = 0; k < bids.length; k++) {
      const b = lidar.shown[bids[k]];
      if (!cz.buildings.has(b.id)) continue;
      const s0 = starts[k], e = k + 1 < starts.length ? starts[k + 1] : col.count, t = new THREE.Color().setRGB(CZ_SCAFFOLD[0], CZ_SCAFFOLD[1], CZ_SCAFFOLD[2], THREE.SRGBColorSpace);
      for (let i = s0; i < e; i++) col.setXYZ(i, t.r, t.g, t.b);
      if (fid) fid.array.fill(-1, s0, e);  // scaffold: no facade pattern
      ch = true; if (m.userData.lidar === 'wall') n++;
    }
    if (ch) { col.needsUpdate = true; if (fid) fid.needsUpdate = true; }
  }
  cz.tinted = n;
  requestRender();
}
function czLabels() {  // campus view: one small label per construction area (largest first; place-name rules for reach and clashes)
  for (const it of cz.labels) { it.el.remove(); const i = pn.items.indexOf(it); if (i >= 0) pn.items.splice(i, 1); }
  cz.labels = [];
  if (!campusMode) return;
  const tail = cz.source === 'live' ? null : `OpenStreetMap, stored map of ${CZ_STORED}`;
  for (const z of cz.zones) {
    if (z.building && cz.zones.some(o => o !== z && !o.building && o.a > z.a && inRing(z.r[0][0], z.r[0][1], o.r))) continue;  // the site's own label covers it
    if (z.a < 250) continue;
    const cx = z.r.reduce((s2, q) => s2 + q[0], 0) / z.r.length, czz = z.r.reduce((s2, q) => s2 + q[1], 0) / z.r.length;
    const txt = `${z.name ? z.name + ' · ' : ''}Construction (${tail || 'OpenStreetMap, ' + (z.date || 'checked today')})`;
    const el = h('div', { class: 'pname cz', text: txt });
    el.style.display = 'none';
    labelBox.append(el);
    const it = { el, k: 'constr', reach: (isPhone ? 0.6 : 1) * Math.max(320, Math.min(900, 300 + Math.sqrt(z.a) * 4)), size: Math.sqrt(z.a), p: new THREE.Vector3(cx, groundAt(cx, czz) + 2, czz), w: 0, shown: false, cz: true };
    pn.items.push(it); cz.labels.push(it);
  }
  requestRender();
}
function setConstruction(on) {
  cz.on = !!on;
  cz.group.visible = cz.on;
  czRepaint();
  requestRender();
}

// ---- place names (campus view): glades, plazas, the creek, gates, groves, fields, landmark names -------------------------------------
// HTML labels from campus-detail-ground.json "labels" (OpenStreetMap names; roads and artworks are left out, and point landmarks only when
// they name a place such as a hill, rock or theatre), plus the names of the landmark models. Restrained: small text with a light halo, no
// box; each name has a reach (larger places further) and fades out towards it; at most PN_CAP names at a time, nearest / largest first,
// never over another name or a building label. Switch: Surroundings panel "Place names" (campus view only).
const PN_CAP = isPhone ? 6 : 12;
const pn = { on: true, items: [], built: false };
const PN_REACH = { glade: 1300, plaza: 330, creek: 1200, gate: 420, grove: 480, park: 650, pitch: 900, water: 260, garden: 320, place: 600, landmark: 420, model: 1500 };
// Building names (second switch "Building names"): the short names of the named campus-park / UC buildings, on the roof, in the same
// label system (own cap BN_CAP, reach by footprint size, never over a registry building label or another name); the landmark models'
// names go with them. A building found with the search box is shown first (bn.focus).
const BN_CAP = isPhone ? 5 : 12;
const bn = { on: true, focus: null };
const normName = s => String(s || '').toLowerCase().replace(/[’']/g, '').replace(/\s+/g, ' ').trim();
function buildPlaceNames() {
  if (!campusMode || !ctx.groundData && !lidar.names) return;
  for (const it of pn.items) it.el.remove();
  pn.items = [];
  const seen = new Map();
  for (const L of (ctx.groundData && ctx.groundData.labels) || []) {
    const k = L.k;
    if (!PN_REACH[k] || k === 'model') continue;
    if (k === 'landmark' && !(L.a || L.len || /\b(Hill|Rock|Oak|Theatre|Village)\b/.test(L.n))) continue;  // plaques, busts, memorial points: not place names
    if (k === 'landmark' && /Campanile|Sather Tower/.test(L.n)) continue;  // the landmark model carries the name
    if (k === 'pitch' && !(L.a >= 5000)) continue;
    const size = L.a ? Math.sqrt(L.a) : L.len ? L.len / 3 : 0;
    const reach = Math.max(220, Math.min(1200, PN_REACH[k] + size * (k === 'plaza' || k === 'grove' || k === 'landmark' ? 5 : 2)));
    const prev = seen.get(L.n);
    if (prev && prev.reach >= reach) continue;
    seen.set(L.n, { L, k, reach, size });
  }
  for (const r of lm.list) if (r.status === 'loaded') seen.set(r.short, { L: { n: r.short, x: r.centre[0], z: r.centre[1] }, k: 'model', reach: PN_REACH.model, size: 100, y: r.topY + 3, id: r.replaces[0] || 'landmark:' + r.slug });
  const regNames = new Set(registry.buildings.map(b => normName(b.name)));
  if (lidar.names && lidar.status === 'loaded') for (const b of lidar.shown) {
    const nm = lidar.names[b.id];
    if (!nm || !nm.shortName || !(nm.campus === 'campus-park' || nm.campus === 'uc') || lidar.hidden.has(b.id) || regNames.has(normName(nm.shortName)) || seen.has(nm.shortName)) continue;
    const size = Math.sqrt(Math.max(1, (b.box[1] - b.box[0]) * (b.box[3] - b.box[2])));
    seen.set(nm.shortName, { L: { n: nm.shortName, x: b.centre[0], z: b.centre[1] }, k: 'bldg', reach: Math.max(260, Math.min(1000, 160 + size * 9)), size, y: b.topY + 2, id: b.id });
  }
  for (const { L, k, reach, size, y, id } of seen.values()) {
    if (!terr.on && y == null) continue;
    const el = h('div', { class: 'pname' + (k === 'creek' || k === 'water' ? ' w' : k === 'model' ? ' lm' : k === 'bldg' ? ' b' : ''), text: L.n });
    el.style.display = 'none';
    labelBox.append(el);
    pn.items.push({ el, k, id, bn: k === 'model' || k === 'bldg', reach: reach * (isPhone ? 0.6 : 1), size, p: new THREE.Vector3(L.x, y != null ? y : groundAt(L.x, L.z) + 1.2, L.z), w: 0, shown: false });
  }
  pn.built = true;
  if (cz.status === 'done') czLabels();  // the construction labels live in the same list
  requestRender();
}
const _pp = new THREE.Vector3();
function placePlaceNames(taken) {
  if (!pn.items.length) return;
  const base = ctx.group.visible && !plan.on && !walk.active, on = pn.on && base, onB = bn.on && base;
  const w = pane.clientWidth, hh = pane.clientHeight, cand = [];
  for (const it of pn.items) {
    if (!(it.cz ? base && cz.on : it.bn ? onB : on)) { if (it.shown) { it.el.style.display = 'none'; it.shown = false; } continue; }
    const d = camera.position.distanceTo(it.p), dep = (camera.position.y - it.p.y) / Math.max(1, d);  // sine of the look-down angle
    const foc = bn.focus && it.id === bn.focus;
    const a = foc ? 1 : (1 - sstep(0.65 * it.reach, it.reach, d)) * (it.bn ? 1 : sstep(0.07, 0.16, dep));  // ground names fade out at grazing angles
    _pp.copy(it.p).project(camera);
    if (a < 0.05 || _pp.z > 1 || Math.abs(_pp.x) > 0.97 || _pp.y > 0.97 || _pp.y < -0.88) { if (it.shown) { it.el.style.display = 'none'; it.shown = false; } continue; }
    cand.push({ it, a, x: (_pp.x + 1) / 2 * w, y: (1 - _pp.y) / 2 * hh, score: (foc ? 1e3 : 1) * a * (1 + it.size / 60) * (it.k === 'model' ? 4.5 : it.k === 'bldg' ? 1.3 : it.k === 'glade' || it.k === 'creek' ? 1.6 : 1) / (1 + d / 400) });
  }
  cand.sort((p, q) => q.score - p.score);
  const placed = taken ? taken.slice() : [];
  let n = 0, nB = 0;
  for (const c of cand) {
    const it = c.it;
    if (!it.shown) { it.el.style.display = ''; it.shown = true; }
    if (!it.w) { it.w = it.el.offsetWidth || 80; it.hgt = it.el.offsetHeight || 14; }
    const r = [c.x - it.w / 2 - 3, c.y - it.hgt / 2 - 2, c.x + it.w / 2 + 3, c.y + it.hgt / 2 + 2];
    const clash = (it.bn ? nB >= BN_CAP : n >= PN_CAP) || placed.some(q => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]);
    if (clash) { it.el.style.display = 'none'; it.shown = false; continue; }
    placed.push(r); if (it.bn) nB++; else n++;
    it.el.style.opacity = c.a.toFixed(2);
    it.el.style.transform = `translate(${(c.x - it.w / 2).toFixed(1)}px, ${(c.y - it.hgt / 2).toFixed(1)}px)`;
  }
  pn.shown = n;
  return placed;
}

// ---- terrain helpers: base under the imagery, far apron, shadow receiver ---------------------------------------------
function gridMesh(x0, x1, z0, z1, step, yFn, mat) {
  const nx = Math.max(2, Math.round((x1 - x0) / step) + 1), nz = Math.max(2, Math.round((z1 - z0) / step) + 1);
  const pos = new Float32Array(nx * nz * 3), nor = new Float32Array(nx * nz * 3), idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = x0 + (x1 - x0) * i / (nx - 1), z = z0 + (z1 - z0) * j / (nz - 1), k = j * nx + i;
    pos[k * 3] = x; pos[k * 3 + 1] = yFn(x, z); pos[k * 3 + 2] = z; nor[k * 3 + 1] = 1;
  }
  let q = 0;
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i, c = a + nx; idx.set([a, c, a + 1, a + 1, c, c + 1], q); q += 6; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1));
  const m = new THREE.Mesh(g, mat);
  m.matrixAutoUpdate = false;
  return m;
}
function buildTerrainBase() {  // plain ground under the imagery (shows where tiles are missing) + a hazy apron that closes the grid edge
  const xe = terr.x0 + (terr.nx - 1) * terr.sp, ze = terr.z0 + (terr.nz - 1) * terr.sp, step = isPhone ? 16 : 8;
  const base = gridMesh(terr.x0, xe, terr.z0, ze, step, (x, z) => terrSurf(x, z) - 0.6, holeMaterial(new THREE.MeshStandardMaterial({ color: GROUND.base, roughness: 1, side: THREE.DoubleSide }), 'terrain-base'));
  base.receiveShadow = true;
  ctx.dyn.add(base);
  // apron: concentric square rings beyond the grid edge; height = edge height blending to the edge mean, colour fading into the fog
  const cx = (terr.x0 + xe) / 2, cz = (terr.z0 + ze) / 2, h0 = (xe - terr.x0) / 2, ds = [0, 60, 250, 700, 1500, 2600], per = 36 * (terr.campus ? 16 : 4);  // ~10 m apron segments
  let mean = 0, cnt = 0;
  for (let i = 0; i < terr.nx; i += 10) { mean += terr.h[i] + terr.h[(terr.nz - 1) * terr.nx + i] + terr.h[i * terr.nx] + terr.h[i * terr.nx + terr.nx - 1]; cnt += 4; }
  mean /= cnt;
  const ringPt = (d, t) => {  // t in [0, per): walk the square perimeter
    const s = (t / per) * 4, side = Math.floor(s) % 4, u = (s - Math.floor(s)) * 2 - 1, h = h0 + d;
    return side === 0 ? [cx + u * h, cz - h] : side === 1 ? [cx + h, cz + u * h] : side === 2 ? [cx - u * h, cz + h] : [cx - h, cz - u * h];
  };
  const pos = [], col = [], idx = [], tint = new THREE.Color().setRGB(GROUND.apronTint[0], GROUND.apronTint[1], GROUND.apronTint[2], THREE.SRGBColorSpace), fog = FOG.color.clone(), c = new THREE.Color();
  ds.forEach((d, r) => {
    for (let t = 0; t < per; t++) {
      const [x, z] = ringPt(d, t), e = terrRaw(x, z), y = e + (mean - e) * sstep(0, 1500, d) - 0.6;
      pos.push(x, y, z);
      c.copy(tint).lerp(fog, sstep(0, 1800, d)); col.push(c.r, c.g, c.b);
    }
    if (r) for (let t = 0; t < per; t++) { const a = (r - 1) * per + t, b = (r - 1) * per + (t + 1) % per, a2 = r * per + t, b2 = r * per + (t + 1) % per; idx.push(a, a2, b, b, a2, b2); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length / 3).fill(0).flatMap(() => [0, 1, 0]), 3));
  g.setIndex(idx);
  const apron = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  apron.matrixAutoUpdate = false;
  apron.userData.apron = true;
  ctx.dyn.add(apron);
}
function buildShadowPlane() {  // imagery is unlit, so building shadows are drawn on a transparent shadow-only surface over it
  const mat = holeMaterial(new THREE.ShadowMaterial({ opacity: 0.4, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8 }), 'ground-shadow');
  let p;
  if (terr.on) {  // follows the terrain a hand above it
    const R = campusMode ? 240 : 130;
    p = gridMesh(centre.x - R, centre.x + R, centre.z - R, centre.z + R, isPhone ? 4 : 2, (x, z) => terrSurf(x, z) + 0.15, mat);
  } else {
    const R = 260;
    p = new THREE.Mesh(new THREE.PlaneGeometry(2 * R, 2 * R), mat);
    p.rotation.x = -Math.PI / 2;
    p.position.set(centre.x, groundY + 0.01, centre.z);
    p.updateMatrix(); p.matrixAutoUpdate = false;
  }
  p.receiveShadow = true;
  noAO.push(p);
  p.userData.shadowPlane = true;
  ctx.dyn.add(p);
}
function rebuildDynamic() {  // masses, shadow receiver and terrain base depend on whether terrain is on
  for (const o of [...ctx.dyn.children]) {
    ctx.dyn.remove(o);
    const i = noAO.indexOf(o); if (i >= 0) noAO.splice(i, 1);
    o.traverse(c => { if (c.geometry) c.geometry.dispose(); if (c.material) c.material.dispose(); });
  }
  buildMasses();
  buildTrees();
  czOutlines();
  buildShadowPlane();
  if (terr.on) buildTerrainBase();
}
function syncAttribution() {
  const el = $('attrib');
  const vis = ctx.available && ctx.on && !walk.active;
  el.hidden = !vis;
  if (!vis) return;
  const mapStyle = GROUND === GROUND_STYLES.map, drawn = drawing();
  const img = drawn ? 'Map data © OpenStreetMap contributors' : !ctx.tilesLoaded ? (ctx.started && ctx.tilesLoaded + ctx.tilesFailed < ctx.tilesTotal ? 'Loading ground…' : (mapStyle ? 'Map tiles not available (offline?)' : 'Satellite imagery not available (offline?)'))
    : mapStyle ? (GROUND.layers.some(L => L.u === 'topo') ? 'Map: Esri, TomTom, HERE, Garmin, FAO, NOAA, USGS, © OpenStreetMap contributors, and the GIS User Community' : 'Map: Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS User Community')
    : 'Imagery: Esri, Vantor, Earthstar Geographics, UC Berkeley 2016, and the GIS User Community';
  const tail = terr.on || lidarOn() || ltOn() ? ' · USGS 3DEP lidar' : '';
  const lid = lidarOn() && lidar.names ? ' · names: UC Berkeley campus map, OSM, Wikidata' : '';
  el.textContent = drawn ? `${img}${tail}${lid}` : `${img} · Footprints © OpenStreetMap contributors${tail}${lid}`;
}
function initContext(data) {
  ctx.data = data;
  ctx.rot = (data.rotationDeg || 0) * Math.PI / 180;
  const ring = data.target && data.target.ring;
  if (ring && ring.length) ctx.centre.set(ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length);
  else ctx.centre.set(centre.x, centre.z);
  ctx.available = true;
  rebuildDynamic();
  if (new URLSearchParams(location.search).get('debug') === 'footprint' && ring) {  // cyan OSM footprint of the target, for checking the fit by eye
    const outline = (r, col) => {
      const pts = r.concat([r[0]]).map(p => new THREE.Vector3(p[0], groundAt(p[0], p[1]) + 0.3, p[1]));
      const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: col, depthTest: false }));
      ln.renderOrder = 10; ln.matrixAutoUpdate = false; ln.userData.debug = true; ctx.group.add(ln);
    };
    outline(ring, 0xff00ff);  // magenta: OSM footprint of the target building; yellow: neighbours
    for (const n of data.neighbours) outline(n.ring, 0xffee00);
  }
  if (!data.target || !ctx.groundData) console.info('ground.json not available for', entry.id, '- map style uses the Esri grey base tiles; no OSM trees');
  if (entry.tilesKey) console.info('tilesKey is set for', entry.id, '- Google Photorealistic 3D Tiles are not implemented yet; using Esri imagery.');
}
// Terrain on / off. On: the grey inferred grade slabs (class site-inferred) are hidden because the terrain replaces them; off: they
// return with the setting they had before. A manual toggle of that class always wins.
function applyTerrainState() {
  if (terr.on) { if (terr.sitePrev == null && classOn.has('site-inferred')) { terr.sitePrev = classOn.get('site-inferred'); classOn.set('site-inferred', false); } }
  else if (terr.sitePrev != null) { classOn.set('site-inferred', terr.sitePrev); terr.sitePrev = null; }
}
function setTerrain(on) {
  const want = !!on && terr.available;
  if (want !== terr.on) {
    terr.on = want;
    applyTerrainState();
    rebuildTiles();
    if (ctx.available) rebuildDynamic();
    fitShadow();
  }
  applyVisibility();
}
// Surroundings on/off: automatic off in walk mode, with a single level soloed and with the shell hidden (exterior view only);
// the previous setting returns afterwards. A manual toggle always wins.
function updateContext() {
  const want = walk.active || plan.on || (!browse.active && (soloNow || !shellOn));  // look inside: the building keeps standing on the campus
  if (want && !ctx.autoOff) { ctx.autoOff = true; ctx.prev = ctx.on; ctx.on = false; }
  else if (!want && ctx.autoOff) { ctx.autoOff = false; ctx.on = ctx.prev; }
  const vis = ctx.available && ctx.on && !plan.on;  // plan view: never any surroundings, whatever the manual toggle says
  ctx.group.visible = vis;
  lidar.group.visible = lidarOn();
  lt.group.visible = ltOn();
  gmSync();
  if (vis) startTiles();
  if (vis) {  // far ground plane under everything: below the lowest terrain when terrain is on
    ground.material.color.setHex(GROUND.far); ground.scale.setScalar(7.5); ground.visible = true;
    ground.position.y = terr.on ? terr.minY - 1 : groundY - 0.03;
  } else { ground.material.color.setHex(0x1c2533); ground.scale.setScalar(1); ground.position.y = groundY - 0.03; ground.visible = shellOn && !plan.on; }
  syncAttribution();
}
function setContext(on) {
  ctx.on = !!on;
  if (ctx.autoOff) ctx.prev = ctx.on;
  applyVisibility();
}
function applyEnvironment() {
  if (plan.on) { scene.background = PLAN_PAPER; scene.fog = null; renderer.toneMapping = THREE.NoToneMapping; return; }  // flat paper, unlit materials, no tone curve
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const outdoor = ctx.available && ctx.on && !walk.active;
  scene.background = outdoor ? skyBg : BG_DARK;
  scene.fog = outdoor ? FOG : null;
  if (walk.active) { scene.environment = envRoom; scene.environmentIntensity = 0.45; sun.intensity = 0.5; hemi.intensity = 0.35; }
  else if (outdoor) { scene.environment = skyTex; scene.environmentIntensity = 0.6; sun.intensity = 1.8; hemi.intensity = 0.5; }
  else { scene.environment = envRoom; scene.environmentIntensity = 0.55; sun.intensity = 1.8; hemi.intensity = 0.6; }
  renderer.toneMappingExposure = walk.active ? EXPOSURE_WALK : EXPOSURE_ORBIT;
}

// ---- levels -----------------------------------------------------------------------------------------------
const floorElev = new Map();
for (const el of Object.values(elements)) if (el.floor != null && el.storeyElevationM != null && !floorElev.has(el.floor)) floorElev.set(el.floor, el.storeyElevationM);
const floors = [...floorElev.keys()].sort((a, b) => floorElev.get(a) - floorElev.get(b));
const floorOn = new Map(floors.map(f => [f, true]));
const floorCount = new Map();
for (const r of records) floorCount.set(r.floor, (floorCount.get(r.floor) || 0) + 1);

// ---- classes ----------------------------------------------------------------------------------------------
const classCount = new Map();
for (const el of Object.values(elements)) if (!NON_GEOMETRY.has(el.class)) classCount.set(el.class, (classCount.get(el.class) || 0) + 1);
const classOn = new Map([...classCount.keys()].map(c => [c, true]));
let shellOn = true;
const interiorClasses = [...classCount.keys()].filter(c => !EXTERIOR.has(c))
  .sort((a, b) => (INTERIOR_ORDER.indexOf(a) + 100 * (INTERIOR_ORDER.indexOf(a) < 0)) - (INTERIOR_ORDER.indexOf(b) + 100 * (INTERIOR_ORDER.indexOf(b) < 0)) || a.localeCompare(b));
const exteriorClasses = [...classCount.keys()].filter(c => EXTERIOR.has(c)).sort((a, b) => (isInferred(a) - isInferred(b)) || a.localeCompare(b));

// ---- section clip -----------------------------------------------------------------------------------------
const clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);  // keeps y <= constant
const sectionPlanes = [];  // the one array all clipped materials point at (filled while the section is on)
const clipped = m => { if (m) m.clippingPlanes = sectionPlanes; return m; };
for (const m of materials) clipped(m);
let sectionOn = false;
const origSide = new Map();
function setSection() {
  const on = $('sectionOn').checked;
  sectionOn = on;
  $('sectionY').disabled = !on;
  clipPlane.constant = parseFloat($('sectionY').value);
  sectionPlanes.length = 0;
  if (on) sectionPlanes.push(clipPlane);  // shared by every material of this building (and its edge lines / routes), not by neighbours
  // cut walls would look hollow with back-face culling, so show both sides while the section is active
  for (const m of materials) {
    if (on) { if (!origSide.has(m)) origSide.set(m, m.side); m.side = THREE.DoubleSide; }
    else if (origSide.has(m)) m.side = origSide.get(m);
    m.needsUpdate = true;
  }
  const y = clipPlane.constant;
  let near = null;
  for (const f of floors) if (floorElev.get(f) <= y + 1e-6) near = f;
  $('sectionVal').textContent = on ? `y ${y.toFixed(2)} m${near ? ' · above ' + near : ''}` : '';
  shadowDirty();
}
const sy = $('sectionY');
sy.min = box.min.y.toFixed(2); sy.max = (box.max.y + 0.1).toFixed(2); sy.step = '0.05';
sy.value = Math.min(box.max.y, (floorElev.get(floors[floors.length - 1]) ?? box.max.y) + 1.5).toFixed(2);
$('sectionOn').addEventListener('change', setSection);
sy.addEventListener('input', setSection);

// ---- visibility -------------------------------------------------------------------------------------------
// Stair / elevator markers are abstract boxes that poke out of the shell: hidden in the exterior view (shell on, no single level soloed).
const MARKER_CLASSES = new Set(['stair', 'elevator']);
// Interior elements the sidecar lists as lying outside the exterior shell (areaway walls, porch markers): hidden on the same rule.
const OUTSIDE_SHELL = new Set(extMeta.outsideShell || []);
let soloNow = false;
const isSolo = () => floors.length > 1 && floors.filter(f => floorOn.get(f)).length === 1;
function visibleRec(r) {
  if (plan.on) return planVisible(r);
  if (browse.active) return browseVisible(r);
  if (!((r.floor == null || floorOn.get(r.floor) !== false) && classOn.get(r.cls) !== false && (!r.ext || shellOn))) return false;
  return !((MARKER_CLASSES.has(r.cls) || OUTSIDE_SHELL.has(r.id)) && shellOn && !soloNow && !walk.active);
}
let routeGroup = null;
function updateShadowCasters() {  // interior elements only cast when they can be seen lit: shell off, a level soloed, or walking
  const interior = !shellOn || soloNow || walk.active;
  for (const r of records) if (!r.ext) r.mesh.castShadow = interior && r.cls !== 'door';
}
function applyVisibility() {
  soloNow = isSolo();
  for (const r of records) r.mesh.visible = visibleRec(r);
  updateContext();
  applyEnvironment();
  updateShadowCasters();
  if (routeGroup) for (const ln of routeGroup.children) ln.visible = routeGroup.userData.on && floorOn.get(ln.userData.floor) !== false;
  rebuildEdges();
  if (browse.active && !edgesReady) browseApply(true);  // otherwise rebuildEdges does it (band visibility follows the level ticks)
  syncControls();
  shadowDirty();
}
const floorRows = new Map();
const classBoxes = new Map();
let shellBox;
function syncControls() {
  for (const f of floors) {
    const row = floorRows.get(f);
    row.box.checked = floorOn.get(f);
    row.row.classList.toggle('solo', floorOn.get(f) && floors.every(g => g === f || !floorOn.get(g)));
  }
  for (const [c, b] of classBoxes) b.checked = classOn.get(c) !== false;
  if (shellBox) shellBox.checked = shellOn;
  $('ctxOn').checked = ctx.available && ctx.on;
  $('ctxOn').disabled = !ctx.available;
  $('terrOn').checked = terr.available && terr.on;
  $('groundStyle').value = ctx.groundStyle;
  $('groundStyle').disabled = !ctx.available;
  $('terrOn').disabled = !terr.available || !ctx.available;
  $('terrOn').title = terr.available ? 'Bare-earth terrain (USGS 3DEP lidar) under the imagery; model y = 0 is placed on it by an estimate (' + terr.y0src + ')' : 'No terrain.json for this building (run tools/terrain_fetch.py): flat ground';
  $('ctxNote').textContent = 'Surroundings switch off automatically in walk mode, with one level soloed and with the shell hidden. ' + (terr.on
    ? `Terrain is bare earth from USGS 3DEP; the building's height on it (model y = 0 at ${(terr.y0).toFixed(1)} m NAVD88) is an ${terr.y0src}.` : 'Ground is flat; terrain not modelled.');
  $('lidarNote').hidden = !lidarOn();
  $('lidarNote').textContent = lidarNote();
  $('placeNamesOn').checked = pn.on;
  $('placeNamesOn').disabled = !pn.items.some(it => !it.cz && !it.bn);
  $('bldgNamesOn').checked = bn.on;
  $('bldgNamesOn').disabled = !pn.items.some(it => it.bn);
  $('czOn').checked = cz.on;
  $('czOn').disabled = !ctx.available || cz.status !== 'done';
  $('czRow').hidden = !ctx.available;
  $('czNote').hidden = !ctx.available || cz.status !== 'done';
  $('czNote').textContent = cz.source === 'live'
    ? `Construction zones: OpenStreetMap, checked ${cz.checkedAt.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })} (as mapped there: ${cz.zones.length} area${cz.zones.length === 1 ? '' : 's'})`
    : `Construction zones: OpenStreetMap (from the stored map of ${CZ_STORED}; the live check failed)`;
  $('edgesOn').checked = rs.edges;
  $('aoOn').checked = rs.ao;
  $('shadowsOn').checked = rs.shadows;
}
function soloFloor(f) {
  if (plan.on) return setPlanLevel(f);  // in plan view the level switch is the solo
  if (browse.on) return focusLevel(f);  // look inside: the level comes into focus instead
  for (const g of floors) floorOn.set(g, g === f);
  applyVisibility();
}
function showAllFloors() { if (plan.on) return; if (browse.on) { focusLevel(null); return; } for (const g of floors) floorOn.set(g, true); applyVisibility(); }

// ---- left panel: levels / layers --------------------------------------------------------------------------
for (const f of [...floors].reverse()) {
  const box = h('input', { type: 'checkbox', checked: true, title: 'Show / hide this level' });
  box.addEventListener('change', () => { floorOn.set(f, box.checked); applyVisibility(); });
  const lbl = h('span', { class: 'lbl', text: f, title: 'Solo this level', style: 'cursor:pointer' });
  lbl.addEventListener('click', () => soloFloor(f));
  const solo = h('button', { class: 'mini', type: 'button', text: 'solo', onclick: () => soloFloor(f) });
  const walkBtn = h('button', { class: 'mini walkrow', type: 'button', text: 'walk', title: 'Walk inside this level', onclick: () => enterWalk(f) });
  const planBtn = h('button', { class: 'mini walkrow', type: 'button', text: 'plan', title: 'Floor-plan drawing of this level', onclick: () => enterPlan(f) });
  const row = h('div', { class: 'row floor' }, box, lbl, h('span', { class: 'lv' }, h('span', { class: 'elev', text: fmtM(floorElev.get(f)), title: 'Storey elevation relative to L1' }),
    h('span', { class: 'n', text: String(floorCount.get(f) || 0) + ' el.', title: 'Elements on this level' })), solo, walkBtn, planBtn);
  $('floors').append(row);
  floorRows.set(f, { row, box });
}
$('allFloors').addEventListener('click', showAllFloors);

function classRow(c, parent) {
  const box = h('input', { type: 'checkbox', checked: true });
  box.addEventListener('change', () => { classOn.set(c, box.checked); applyVisibility(); });
  classBoxes.set(c, box);
  const label = h('label', {}, box, h('span', { class: 't', text: CLASS_LABEL[c] || c }));
  if (isInferred(c)) label.append(h('span', { class: 'tag', text: inferredText(c), title: inferredTitle(c) }));
  parent.append(h('div', { class: 'row' }, label, h('span', { class: 'n', text: String(classCount.get(c)) })));
}
for (const c of interiorClasses) classRow(c, $('layers'));
{
  const total = exteriorClasses.reduce((s, c) => s + classCount.get(c), 0);
  shellBox = h('input', { type: 'checkbox', checked: true });
  shellBox.addEventListener('change', () => { shellOn = shellBox.checked; applyVisibility(); });
  $('shellLayers').append(h('div', { class: 'row' }, h('label', {}, shellBox, h('span', { class: 't', text: 'Exterior shell (all)' })), h('span', { class: 'n', text: String(total) })));
  const sub = h('div', { class: 'subgrp' });
  $('shellLayers').append(sub);
  for (const c of exteriorClasses) classRow(c, sub);
  $('shellLayers').append(h('div', { class: 'note inf' }, 'Approximated from photos and the plan outline, not measured.'));
}

// ---- left panel while Look inside is open -----------------------------------------------------------------
// Desktop: the panel steps aside for a 44 px rail (the 3D view gets the width); the rail's button brings it back over the view.
// Its sections fold shut (headers only); each "i" opens that section's notes. Fold, note and open state last for the browser session.
// Rules live in CSS under body.inside-rail (set while Look inside is open, at every width; the rail itself is desktop-only), so the normal building view and the campus keep today's panel.
const PANEL_KEY = 'planModels.insidePanel';
const insidePanel = (() => { try { return JSON.parse(sessionStorage.getItem(PANEL_KEY)) || {}; } catch { return {}; } })();
insidePanel.folds ||= {}; insidePanel.info ||= {};
const savePanel = () => { try { sessionStorage.setItem(PANEL_KEY, JSON.stringify(insidePanel)); } catch { /* private mode */ } };
for (const sec of document.querySelectorAll('#left .fold')) {
  const k = sec.dataset.fold, hdr = sec.querySelector(':scope>.hdr'), info = hdr.querySelector('.fold-i');
  sec.classList.toggle('open', !!insidePanel.folds[k]);
  sec.classList.toggle('info-open', !!insidePanel.info[k]);
  hdr.addEventListener('click', e => {
    if (!document.body.classList.contains('inside-rail')) return;
    if (info && e.target.closest('.fold-i')) {
      insidePanel.info[k] = sec.classList.toggle('info-open'); savePanel(); return;
    }
    if (e.target.closest('button,a,input,select')) return;
    insidePanel.folds[k] = sec.classList.toggle('open'); savePanel();
  });
}
const desktopPanel = () => innerWidth > 820;
function setInsidePanel(open, opts = {}) {
  document.body.classList.toggle('inside-panel', open);
  $('railPanel').classList.toggle('on', open); $('railPanel').setAttribute('aria-expanded', String(open));
  if (!opts.keep) { insidePanel.open = open; savePanel(); }
}
function insideRail(on) {  // called as Look inside opens / starts closing; re-measures the pane at once so the camera fits the new width
  const was = document.body.classList.contains('inside-rail');
  if (on) {
    if (!was) panelScroll = $('left').scrollTop;
    document.body.classList.add('inside-rail');
    setInsidePanel(desktopPanel() && !!insidePanel.open, { keep: true });
  } else {
    document.body.classList.remove('inside-rail', 'inside-panel');
    if (was) $('left').scrollTop = panelScroll;
  }
  if (was !== on) resize();
}
let panelScroll = 0;
$('railPanel').addEventListener('click', () => setInsidePanel(!document.body.classList.contains('inside-panel')));
$('railFind').addEventListener('click', () => { setInsidePanel(true); $('left').scrollTop = 0; $('q').focus(); $('q').select(); });

// ---- edge lines -------------------------------------------------------------------------------------------
// Dark crease lines (EdgesGeometry, 35 deg) of walls, columns and the exterior shell, merged per level into one LineSegments each,
// so interior walls read as architecture and not as clay. Computed in small time slices after the first frame; follows visibility.
const edgeMat = clipped(new THREE.LineBasicMaterial({ color: 0x131a26, transparent: true, opacity: 0.5, depthWrite: false }));
const nbEdgeMat = new THREE.LineBasicMaterial({ color: 0x131a26, transparent: true, opacity: 0.5, depthWrite: false });  // neighbours: never cut
const edgeLines = new Map();
let edgesReady = false;
async function buildEdges() {
  const tmp = new THREE.Vector3();
  let t0 = performance.now();
  for (const r of records) {
    if (!r.ext && r.cls !== 'wall' && r.cls !== 'column') continue;
    const eg = edgesGeometry(r.mesh.geometry, 35), p = eg.attributes.position, arr = new Float32Array(p.count * 3);
    const dy = levelDy(r.floor);  // Look inside may already have moved the level: edges are kept in the unmoved frame
    for (let i = 0; i < p.count; i++) { tmp.fromBufferAttribute(p, i).applyMatrix4(r.mesh.matrixWorld); arr[3 * i] = tmp.x; arr[3 * i + 1] = tmp.y - dy; arr[3 * i + 2] = tmp.z; }
    eg.dispose();
    r.edge = arr;
    if (performance.now() - t0 > 12) { await new Promise(res => setTimeout(res, 0)); t0 = performance.now(); }
  }
  edgesReady = true;
  rebuildEdges();
}
function rebuildEdges() {
  if (!edgesReady) return;
  const groups = new Map();
  for (const r of records) {
    // look inside: the shell is drawn as storey bands (the shell meshes themselves are hidden); its edges are kept apart and fade out
    if (!r.edge || !(r.mesh.visible || (browse.active && r.ext && bandShown(r)))) continue;
    const k = (browse.active && r.ext ? 'x:' : '') + (r.floor ?? '_');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r.edge);
  }
  for (const [k, ln] of edgeLines) if (!groups.has(k)) ln.visible = false;
  for (const [k, arrs] of groups) {
    const buf = new Float32Array(arrs.reduce((n, a) => n + a.length, 0));
    let o = 0;
    for (const a of arrs) { buf.set(a, o); o += a.length; }
    let ln = edgeLines.get(k);
    if (!ln) {
      ln = new THREE.LineSegments(new THREE.BufferGeometry(), edgeMat);
      ln.frustumCulled = false; ln.matrixAutoUpdate = false; ln.renderOrder = 2;
      scene.add(ln); edgeLines.set(k, ln);
    }
    ln.geometry.dispose();
    ln.geometry = new THREE.BufferGeometry();
    ln.geometry.setAttribute('position', new THREE.BufferAttribute(buf, 3));
    ln.visible = rs.edges;
  }
  if (browse.active) browseApply(true);
  requestRender();
}
function setEdges(on) {
  rs.edges = !!on;
  for (const ln of edgeLines.values()) ln.visible = rs.edges && groupHasMeshes(ln);
  for (const s of nbShells.list) if (s.edges) s.edges.visible = rs.edges;
  if (lidar.edges) lidar.edges.visible = rs.edges;
  for (const ln of lm.edges) ln.visible = rs.edges;
  syncControls(); requestRender();
}
const groupHasMeshes = ln => ln.geometry.attributes.position && ln.geometry.attributes.position.count > 0;
function setAO(on) {
  if (isPhone) return false;  // phones: AO stays off
  rs.ao = !!on;
  resize();
  syncControls();
  requestRender();
  return rs.ao;
}
function setShadows(on) { rs.shadows = !!on; sun.castShadow = rs.shadows && !plan.on; shadowDirty(); syncControls(); }

// ---- camera presets ---------------------------------------------------------------------------------------
const presets = {};
for (const [k, p] of Object.entries(extMeta.cameraPresets || {})) presets[k] = { label: p.label || k, eye: p.eye, target: p.target, fov: p.fov || 50 };
const span = Math.max(size.x, size.z);
// Aerial and top views are fitted to the pane: the eye is moved along the preset's view direction until all eight corners of the model
// bounds are inside the frame, so a narrow pane / phone shows the whole building (the first view is the fitted aerial).
const aerialDir = presets['photo-2'] ? new THREE.Vector3().fromArray(presets['photo-2'].eye).sub(new THREE.Vector3().fromArray(presets['photo-2'].target)).normalize()
  : new THREE.Vector3(-0.5, 0.9, 1.0).normalize();
aerialDir.y = Math.max(aerialDir.y, 1.15 * Math.hypot(aerialDir.x, aerialDir.z));  // at least ~49 deg elevation: looks over the neighbours
aerialDir.normalize();
presets['photo-2'] = { label: 'aerial (whole building)', fitDir: aerialDir, fov: (presets['photo-2'] && presets['photo-2'].fov) || 45 };
presets.top = { label: 'top view (roof)', fitDir: new THREE.Vector3(0, 1, 0.01).normalize(), fov: 40 };
const presetName = { 'photo-1': 'photo view', 'photo-2': 'aerial', top: 'top' };
const _fc = new THREE.PerspectiveCamera(), _fv = new THREE.Vector3();
// points that must be inside the frame: a sample of the shell's real vertices (the axis-aligned box of a rotated building is much bigger)
const fitPts = (() => {
  const pts = [], v = new THREE.Vector3();
  const pool = records.some(r => r.ext) ? records.filter(r => r.ext) : records;
  const total = pool.reduce((n, r) => n + r.mesh.geometry.attributes.position.count, 0), step = Math.max(1, Math.floor(total / 6000));
  let k = 0;
  for (const r of pool) {
    const p = r.mesh.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) if (k++ % step === 0) pts.push(v.fromBufferAttribute(p, i).applyMatrix4(r.mesh.matrixWorld).clone());
  }
  return pts.length ? pts : [box.min.clone(), box.max.clone()];
})();
function fitEye(dir, fov, aspect, margin = 0.92, pts = fitPts, centre = bbox0.getCenter(new THREE.Vector3())) {
  _fc.fov = fov; _fc.aspect = aspect; _fc.near = 0.5; _fc.far = 6000; _fc.updateProjectionMatrix();
  const fits = d => {
    _fc.position.copy(centre).addScaledVector(dir, d); _fc.lookAt(centre); _fc.updateMatrixWorld();
    _fc.matrixWorldInverse.copy(_fc.matrixWorld).invert();
    for (const c of pts) {
      if (_fv.copy(c).applyMatrix4(_fc.matrixWorldInverse).z > -0.5) return false;
      _fv.copy(c).project(_fc);
      if (Math.abs(_fv.x) > margin || Math.abs(_fv.y) > margin) return false;
    }
    return true;
  };
  let lo = 2, hi = 4000;
  for (let i = 0; i < 28; i++) { const mid = (lo + hi) / 2; if (fits(mid)) hi = mid; else lo = mid; }
  return centre.clone().addScaledVector(dir, hi);
}
let fitName = null;
function applyPreset(name, instant) {
  const p = presets[name];
  if (!p || plan.on) return false;
  let eye, tgt;
  if (p.fitDir) { eye = fitEye(p.fitDir, p.fov, camera.aspect); tgt = centre.clone(); fitName = name; userMoved = false; }
  else { eye = new THREE.Vector3().fromArray(p.eye); tgt = new THREE.Vector3().fromArray(p.target); fitName = null; }
  if (terr.on && ctx.available && ctx.on) eye.y = Math.max(eye.y, terrSurf(eye.x, eye.z) + 1.6);  // presets were placed over flat ground: never start inside the terrain
  if (instant) { camera.fov = p.fov; camera.updateProjectionMatrix(); camera.position.copy(eye); controls.target.copy(tgt); controls.update(); requestRender(); }
  else flyTo(eye, tgt, p.fov);
  return true;
}
refitFn = () => { if (fitName && !userMoved && !walk.active && !plan.on && !browse.active && !tween) { if (fitName === '@campus') campusFit(true); else applyPreset(fitName, true); } };
for (const k of Object.keys(presets)) $('presets').append(h('button', { class: 'tb-btn', type: 'button', text: presetName[k] || k, title: presets[k].label, onclick: () => applyPreset(k) }));
if (!camRestored) {
  camera.position.copy(centre).add(new THREE.Vector3(-0.7, 0.9, 0.9).multiplyScalar(span));
  controls.target.copy(centre);
  controls.update();
}

// ---- routes -----------------------------------------------------------------------------------------------
let routeLines = 0;
const routePts = new Map();  // floor label -> building-local route points [[x, north], ...] (walk-mode start position)
async function loadRoutes() {
  const files = entry.routes || [];
  const group = new THREE.Group();
  group.userData.on = false;
  const palette = [0xFDB515, 0x22d3ee, 0x34d399, 0xf87171, 0xa78bfa, 0xfb923c, 0x60a5fa];
  const rows = [];
  for (const f of files) {
    let rj = null;
    try { rj = await fetchJson(rel(f), true); } catch (e) { rj = null; }
    if (!rj || !Array.isArray(rj.floors)) continue;
    for (const fl of rj.floors) {
      const label = fl.label || fl.floor;
      if (!floorElev.has(label) || !Array.isArray(fl.route) || fl.route.length < 2) continue;
      routePts.set(label, fl.route);
      const y = floorElev.get(label) + 0.35;
      // route points are building-local (x = east, y = north); GLB is X east, Z = -north
      const pts = fl.route.map(p => new THREE.Vector3(p[0], y, -p[1]));
      const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), clipped(new THREE.LineBasicMaterial({ color: palette[floors.indexOf(label) % palette.length] })));
      ln.userData.floor = label;
      ln.visible = false;
      ln.matrixAutoUpdate = false;
      group.add(ln);
      rows.push({ label, len: fl.routeLengthM, min: fl.walkTimeMin, unreached: (fl.unreachedWalkableParts || []).length, color: palette[floors.indexOf(label) % palette.length] });
    }
  }
  routeLines = group.children.length;
  if (!routeLines) return;
  scene.add(group);
  routeGroup = group;
  $('routeSec').hidden = false;
  $('routeN').textContent = routeLines + ' floors';
  rows.sort((a, b) => floorElev.get(a.label) - floorElev.get(b.label));
  for (const r of rows) {
    $('routeList').append(h('div', { class: 'kv' }, h('span', {}, h('i', { style: `display:inline-block;width:8px;height:3px;margin-right:6px;vertical-align:2px;background:#${r.color.toString(16).padStart(6, '0')}` }), r.label),
      h('span', { class: 'v', text: [r.len != null ? r.len.toFixed(0) + ' m' : null, r.min != null ? r.min.toFixed(1) + ' min' : null, r.unreached ? r.unreached + ' part(s) unreached' : null].filter(Boolean).join(' · ') })));
  }
  $('routesOn').addEventListener('change', () => { group.userData.on = $('routesOn').checked; applyVisibility(); });
}
if (!campusMode) await loadRoutes();
if (entry.context) {  // georeference + neighbour footprints from tools/context_fetch.py; the viewer works without it (old plain ground)
  try {
    const cd = earlyCtx || await fetchJson(rel(entry.context), true);
    if (cd && cd.origin && Array.isArray(cd.neighbours)) {
      ctx.groundData = await groundP;
      if (ctx.groundData && !(ctx.groundData.areas || ctx.groundData.roads)) ctx.groundData = null;
      if (isCampusGround(ctx.groundData)) groundToScene(ctx.groundData, cd);
      try { await loadTerrain(); } catch (e) { console.warn('terrain not usable:', e); terr.available = false; terr.on = false; }
      initContext(cd);
      applyTerrainState();
      if (terr.on) fitShadow();
      if (terr.on) {  // own exterior (campus view: the anchor's shell) before the edge lines are built
        const own = [];
        gltf.scene.traverse(m => { if (m.isMesh && (campusMode || (Array.isArray(m.material) ? m.material : [m.material]).some(t => /^ext-/.test((t && t.name) || '')))) own.push(m); });
        terr.feet = clampFeet(own, { map: (x, z) => [x, z], dy: 0 });
      }
    }
  } catch (e) { console.warn('context.json not usable:', e); }
}

// ---- status chip (built from the data) --------------------------------------------------------------------
function heightsText() {  // same rules as tools/campus_summary.py heights_text
  const src = meta.heightsSource || config.heightsSource || '';
  if (/^\s*(assumed|estimate|inferred)/i.test(src)) return 'heights: estimated';  // e.g. Soda, O'Brien: listed elevations that are estimates
  const lid = src.match(/(\d{4}) airborne lidar/i);  // Davis, Soda: fitted to lidar roof levels, not a drawing
  if (lid) return 'heights: fitted to ' + lid[1] + ' airborne lidar' + (/ESTIMATE/.test(src) ? ', partly estimated' : '');
  if (config.storeyElevationsM || /section drawing/i.test(src)) {
    const yr = (src.match(/(\d{4})[^.;]{0,40}?(section|drawing)/i) || [])[1];
    if (/ESTIMATE/.test(src)) return 'heights: partly from ' + (yr ? yr + ' ' : '') + 'section drawing, partly estimated';
    return 'heights: storey elevations from ' + (yr ? yr + ' ' : '') + 'section drawing';
  }
  if (/^assumed/i.test(src) || /estimat|assum/i.test(src)) return 'heights: estimated';
  return src ? 'heights: see model notes' : 'heights: source not stated';
}
const chipParts = ['Plan-derived model', heightsText()];
const ex = config.exterior;
if (ex && ex.enabled !== false) chipParts.push('exterior approximated from photos');
else chipParts.push('no exterior shell');
const provText = (meta.provenance || []).join(' ') + ' ' + (meta.status || '');
if (/no MEP/i.test(provText)) chipParts.push('no MEP');
if (/not surveyed/i.test(provText)) chipParts.push('not surveyed');
const years = [...new Set(Object.values(meta.drawingDates || {}).map(d => String(d).slice(0, 4)))].sort();
$('statusChip').textContent = chipParts.join(' · ');
$('statusChip').title = [
  'Heights: ' + (meta.heightsSource || config.heightsSource || 'n/a'),
  ex && ex.appearanceSource ? 'Exterior: ' + ex.appearanceSource : null,
  (meta.provenance || []).join(' '),
  years.length ? 'Drawing dates: ' + years.join(', ') : null,
  meta.status ? 'Status: ' + meta.status : null
].filter(Boolean).join('\n\n');

// about panel
$('about').append(
  h('div', { class: 'kv' }, h('span', { text: 'Elements' }), h('span', { class: 'v', text: `${Object.values(elements).filter(e => !NON_GEOMETRY.has(e.class)).length}` })),
  h('div', { class: 'kv' }, h('span', { text: 'Meshes (matched)' }), h('span', { class: 'v', text: `${meshCount} (${matched})` })),
  h('div', { class: 'kv' }, h('span', { text: 'Size X/Y/Z' }), h('span', { class: 'v', text: `${size.x.toFixed(0)} / ${size.y.toFixed(1)} / ${size.z.toFixed(0)} m` })),
  h('div', { class: 'kv' }, h('span', { text: 'GLB' }), h('span', { class: 'v', text: fmtMB(glbBytes) + ' MB' })),
  h('div', { class: 'kv' }, h('span', { text: 'Drawings' }), h('span', { class: 'v', text: years.join(', ') || 'n/a' })),
  h('div', { class: 'kv' }, h('span', { text: 'Lat, lon' }), h('span', { class: 'v', text: entry.lat != null ? `${entry.lat}, ${entry.lon}` : 'n/a' })),
  h('div', { class: 'tiny', text: (meta.heightsSource || config.heightsSource || '') })
);

// ---- selection --------------------------------------------------------------------------------------------
let selectedId = null, hlBox = null;
const bsel = { id: null, hover: null };  // selected / hovered building (campus view or a modelled neighbour)
const hlMats = new Map();  // original material -> highlighted clone
const saved = new Map();   // mesh -> original material
function highlightMaterial(m) {
  if (!hlMats.has(m)) { const c = clipped(m.clone()); if (c.emissive) { c.emissive = new THREE.Color(0xFDB515); c.emissiveIntensity = 0.7; } else c.color = new THREE.Color(0xFDB515); hlMats.set(m, c); }
  return hlMats.get(m);
}
function clearSelection() {
  if (bsel.id) clearBuilding();
  for (const [mesh, m] of saved) mesh.material = m;
  saved.clear();
  if (hlBox) { scene.remove(hlBox); hlBox.dispose(); hlBox = null; }
  selectedId = null;
  $('right').classList.remove('show');
  for (const r of document.querySelectorAll('#results .res.sel')) r.classList.remove('sel');
  requestRender();
}
function pt(k, v, long) {
  if (v == null || v === '') return null;
  const val = Array.isArray(v) ? v.join(', ') : (typeof v === 'object' ? JSON.stringify(v) : String(v));
  return h('div', { class: 'pt' + (long ? ' long' : '') }, h('span', { class: 'k', text: k }), h('span', { class: 'v', text: val }));
}
function showCard(id) {
  const el = elements[id], card = $('right');
  card.replaceChildren();
  const isRoom = el.number != null || el.name != null;
  const head = h('div', { class: 'chdr' }, h('div', { class: 'id', text: id }), h('button', { type: 'button', title: 'Clear (Esc)', text: '✕', onclick: clearSelection }));
  card.append(head);
  if (isRoom) {
    card.append(h('div', { class: 'big', text: [el.number != null ? 'Room ' + el.number : null, el.name].filter(Boolean).join(' · ') || 'Unnumbered' }));
    if (el.type || el.dept) card.append(h('div', { class: 'bigsub', text: [el.type, el.dept].filter(Boolean).join(' · ') }));
  }
  const badges = h('div', {});
  badges.append(h('span', { class: 'badge', text: el.class }));
  if (isInferred(el.class)) badges.append(h('span', { class: 'badge inf', text: inferredText(el.class), title: inferredTitle(el.class) }));
  else if (EXTERIOR.has(el.class)) badges.append(h('span', { class: 'badge inf', text: 'approximated exterior' }));
  card.append(badges, h('div', { class: 'sub', text: 'Properties' }));
  const props = [
    pt('class', el.class), pt('floor', el.floor), pt('storey elevation', el.storeyElevationM != null ? fmtM(el.storeyElevationM) : null),
    pt('number', el.number), pt('name', el.name), pt('type', el.type), pt('dept', el.dept),
    pt('area (model)', el.areaM2 != null ? el.areaM2 + ' m²' : null), pt('area (drawing)', el.sqftDrawing != null ? el.sqftDrawing + ' sq ft' : null)
  ];
  for (const [k, v] of Object.entries(el)) if (!SKIP_KEYS.has(k)) props.push(pt(k, v));
  props.forEach(p => p && card.append(p));
  card.append(h('div', { class: 'sub', text: 'Provenance' }));
  let any = false;
  for (const k of PROVENANCE_KEYS) { const p = pt(k, el[k], true); if (p) { card.append(p); any = true; } }
  if (!any) card.append(h('div', { class: 'note', text: 'No provenance fields on this element.' }));
  card.append(pt('heights (model)', heightsText().replace('heights: ', ''), true));
  card.classList.add('show');
}
function select(id, opts = {}) {
  if (!elements[id] || !elementMeshes.has(id)) return false;
  clearSelection();
  const el = elements[id];
  if (browse.active && !plan.on && (opts.reveal || opts.fly)) {  // look inside: bring its level into focus; the stack stays as it is
    if (browse.on && el.floor != null && el.floor !== browse.level) focusLevel(el.floor);
    opts = {};
  }
  if (opts.reveal && plan.on) { if (el.floor != null && el.floor !== plan.level) setPlanLevel(el.floor); }  // plan view: switch level only; the view keeps its own state
  else if (opts.reveal) {  // search / API: make sure the element is actually visible
    if (el.floor != null) soloFloor(el.floor);
    classOn.set(el.class, true);
    if (EXTERIOR.has(el.class)) shellOn = true; else shellOn = false;
    applyVisibility();
  }
  selectedId = id;
  const meshes = elementMeshes.get(id);
  for (const m of meshes) {
    saved.set(m, m.material);
    m.material = Array.isArray(m.material) ? m.material.map(highlightMaterial) : highlightMaterial(m.material);
  }
  const bb = new THREE.Box3();
  for (const m of meshes) bb.expandByObject(m);
  hlBox = new THREE.Box3Helper(bb, 0xFDB515);
  hlBox.visible = !plan.on;  // a 3D box makes no sense on a drawing: the room itself is tinted
  scene.add(hlBox);
  showCard(id);
  if (opts.fly && plan.on) planPanTo(bb);
  else if (opts.fly) {
    const c = bb.getCenter(new THREE.Vector3()), s = bb.getSize(new THREE.Vector3());
    const dist = Math.max(16, Math.max(s.x, s.y, s.z) * 2.5);
    const dir = camera.position.clone().sub(controls.target);
    // Look down at least ~60 degrees so the walls of the soloed floor do not hide a small room.
    dir.y = Math.max(dir.y, 1.7 * Math.hypot(dir.x, dir.z));
    dir.normalize();
    flyTo(c.clone().addScalar(0).add(dir.multiplyScalar(dist)), c, 45);
  }
  requestRender();
  return true;
}

// ---- picking ----------------------------------------------------------------------------------------------
const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
let down = null;
canvas.addEventListener('pointerdown', e => { if (!walk.active) down = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', e => {
  if (walk.active) return;  // walk mode has its own tap / drag handling
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
  down = null;
  pickAt(e.clientX, e.clientY);
});
function pickAt(cx, cy) {
  if (energyPickAt && !plan.on && !browse.active) { const ep = energyPickAt(cx, cy); if (ep) return ep; }  // campus energy pin / metered lidar building
  const r = canvas.getBoundingClientRect();
  mouse.set((cx - r.left) / r.width * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(mouse, activeCam());
  const pool = records.filter(x => x.mesh.visible).map(x => x.mesh);
  if (ctx.group.visible) nbShells.group.traverse(o => { if (o.isMesh) pool.push(o); });  // modelled neighbours only block the ray
  const hits = ray.intersectObjects(pool, false);
  let hit = hits.find(hh => plan.on ? hh.point.y <= plan.cutY : browse.active ? !browseCutAway(hh) : (!sectionOn || hh.object.userData.neighbourShell || hh.point.y <= clipPlane.constant));
  if (browse.active && !plan.on) hit = preferRoom(hits.filter(hh => !browseCutAway(hh)), hit);
  const bid = hit && buildingOfHit(hit);
  if (bid) { selectBuilding(bid); return '@' + bid; }  // a modelled neighbour (or, in the campus view, any building): building card
  if (!hit) { clearSelection(); return null; }
  const id = idOf(hit.object);
  if (id && browse.on && !plan.on) {  // look inside: the first click on another level brings it into focus, the next one picks
    const fl = elements[id].floor;
    if (fl != null && fl !== browse.level) { focusLevel(fl); return '@level:' + fl; }
  }
  if (id) select(id);
  return id;
}
addEventListener('keydown', e => { if (e.key === 'Escape') { clearSelection(); if (document.activeElement === $('q')) $('q').blur(); } });

// ---- search -----------------------------------------------------------------------------------------------
const roomIndex = [];
for (const [id, el] of Object.entries(elements)) {
  if (NON_GEOMETRY.has(el.class) || !elementMeshes.has(id)) continue;
  if (el.number == null && el.name == null) continue;
  roomIndex.push({ id, num: String(el.number ?? '').toLowerCase(), name: String(el.name ?? '').toLowerCase(), type: String(el.type ?? '').toLowerCase(), dept: String(el.dept ?? '').toLowerCase(), el });
}
function search(qraw) {
  const q = qraw.trim().toLowerCase();
  if (!q) return [];
  const scored = [];
  for (const r of roomIndex) {
    let s = 0;
    if (r.num === q) s = 100; else if (r.num.startsWith(q)) s = 80; else if (r.num.includes(q)) s = 60;
    else if (r.name.startsWith(q)) s = 55; else if (r.name.includes(q)) s = 45;
    else if (r.type.includes(q)) s = 25; else if (r.dept.includes(q)) s = 15;
    if (s) scored.push([s, r]);
  }
  scored.sort((a, b) => b[0] - a[0] || (floorElev.get(a[1].el.floor) - floorElev.get(b[1].el.floor)) || a[1].id.localeCompare(b[1].id));
  return scored.slice(0, 60).map(x => x[1]);
}
function pickResult(id) {
  if (browse.on) { select(id, { reveal: true }); $('q').blur(); if (innerWidth <= 820) document.body.classList.remove('panel-open'); return; }
  if (walk.active) { walkToElement(id); $('q').blur(); if (innerWidth <= 820) document.body.classList.remove('panel-open'); return; }
  select(id, { reveal: true, fly: true });  // plan view: switches level and pans there (see select)
  $('q').blur();
  if (innerWidth <= 820) document.body.classList.remove('panel-open');
}
searchList($('q'), $('results'), {
  find: search, pick: r => pickResult(r.id), empty: q => q.trim() ? 'No room matches "' + q.trim() + '"' : null,
  row: ({ id, el }) => h('div', { class: 'res' }, h('b', { text: [el.number, el.name || el.type].filter(Boolean).join(' · ') || id }),
    h('small', { text: [el.floor, el.areaM2 != null ? el.areaM2.toFixed(0) + ' m²' : null].filter(Boolean).join(' · ') }))
});

// ---- walk inside (first-person) ---------------------------------------------------------------------------
// Eye = walking surface (top of the room / circulation slabs of the floor, read from the meshes) + 1.6 m. No physics:
// the eye stays at that height, collision is a horizontal ray test, doors are passable.
const WALK_EYE = 1.6, WALK_SPEED = 1.4, WALK_FAST = 3, WALK_CLEAR = 0.35, WALK_RAY_DROP = 0.6, DOOR_PASS = 0.6, TAP_PX = 5, WALK_FOV = 70, WALK_GLIDE_MS = 600;
const SLAB_CLASSES = new Set(['room', 'space', 'circulation']);
// wall / column / exterior skin / glazing panes block; doors never do. Skin counts even while the shell is hidden.
const SOLID_CLASSES = new Set(['wall', 'column', 'glazing', 'facade', 'facade-glass', 'facade-glass-inferred', 'facade-frame', 'facade-trim']);
const WALK_KEYS = { KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r' };
const wray = new THREE.Raycaster();
const DOWN = new THREE.Vector3(0, -1, 0), _o = new THREE.Vector3(), _d = new THREE.Vector3(), _m = new THREE.Vector2();
const walkFill = new THREE.HemisphereLight(0xffffff, 0xaab2c2, 0.2);  // extra ambient while walking (no ceilings, dark interiors)
const walkCache = new Map();
function wc(f) {  // per-floor walk data: slab meshes, collider meshes, door boxes, walking surface height
  let c = walkCache.get(f);
  if (c) return c;
  const slabs = records.filter(r => r.floor === f && SLAB_CLASSES.has(r.cls)).map(r => r.mesh);
  const solids = records.filter(r => r.floor === f && SOLID_CLASSES.has(r.cls)).map(r => r.mesh);
  const doors = records.filter(r => r.floor === f && r.cls === 'door').map(r => new THREE.Box3().setFromObject(r.mesh));
  const tops = slabs.map(m => new THREE.Box3().setFromObject(m).max.y).sort((a, b) => a - b);
  c = { slabs, solids, doors, surfY: tops.length ? tops[tops.length >> 1] : floorElev.get(f) };
  walkCache.set(f, c);
  return c;
}
function nearDoor(c, p) {
  for (const b of c.doors) if (p.x >= b.min.x - DOOR_PASS && p.x <= b.max.x + DOOR_PASS && p.z >= b.min.z - DOOR_PASS && p.z <= b.max.z + DOOR_PASS) return true;
  return false;
}
// nearest blocking hit along (ux,uz) within dist + clearance; three parallel rays (centre, +-0.15 m) from eye - 0.6 m
function wallHit(c, x, z, ux, uz, dist) {
  const y = c.surfY + WALK_EYE - WALK_RAY_DROP;
  let best = null;
  _d.set(ux, 0, uz);
  for (const off of [0, 0.15, -0.15]) {
    wray.set(_o.set(x - uz * off, y, z + ux * off), _d);
    wray.near = 0; wray.far = dist + WALK_CLEAR;
    for (const hit of wray.intersectObjects(c.solids, false)) {
      if (nearDoor(c, hit.point)) continue;  // wall drawn across a door opening: treat as passable
      if (!best || hit.distance < best.distance) best = hit;
      break;
    }
  }
  return best;
}
function walkMove(dx, dz, noSlide) {
  const L = Math.hypot(dx, dz);
  if (L < 1e-9) return { moved: false, blockedBy: null };
  const ux = dx / L, uz = dz / L;
  if (walk.noclip) { walk.x += dx; walk.z += dz; return { moved: true, blockedBy: null }; }
  const hit = wallHit(wc(walk.floor), walk.x, walk.z, ux, uz, L);
  if (!hit || hit.distance - WALK_CLEAR >= L) { walk.x += dx; walk.z += dz; return { moved: true, blockedBy: null }; }
  const allow = Math.max(0, hit.distance - WALK_CLEAR);
  walk.x += ux * allow; walk.z += uz * allow;
  let moved = allow > 0.001, slid = false;
  if (!noSlide) {  // slide along the wall: drop the component of the remaining step that goes into it
    const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    n.y = 0;
    if (n.lengthSq() > 1e-6) {
      n.normalize();
      if (n.x * ux + n.z * uz > 0) n.negate();
      const rem = L - allow, rx = ux * rem, rz = uz * rem, k = rx * n.x + rz * n.z;
      const sx = rx - k * n.x, sz = rz - k * n.z;
      if (Math.hypot(sx, sz) > 0.001 && walkMove(sx, sz, true).moved) { slid = true; moved = true; }
    }
  }
  return { moved, blockedBy: idOf(hit.object), slid };
}
function applyWalkCamera() {
  camera.position.set(walk.x, walk.y, walk.z);
  camera.rotation.set(walk.pitch, walk.yaw, 0, 'YXZ');
  needsRender = true;
}
function hasSlab(c, x, z) {
  wray.set(_o.set(x, c.surfY + 1, z), DOWN); wray.near = 0; wray.far = 3;
  return wray.intersectObjects(c.slabs, false).length > 0;
}
function insideSolid(c, x, z) {  // a downward ray from above the wall tops hits wall / column tops when (x,z) is inside their footprint
  wray.set(_o.set(x, c.surfY + 4.5, z), DOWN); wray.near = 0; wray.far = 4.5;
  return wray.intersectObjects(c.solids, false).length > 0;
}
function interiorPoint(mesh, c) {  // point on this slab mesh nearest its bounding-box centre that is not inside a wall
  const bb = new THREE.Box3().setFromObject(mesh), cc = bb.getCenter(new THREE.Vector3());
  const cand = [[cc.x, cc.z]];
  for (let i = 0; i < 15; i++) for (let j = 0; j < 15; j++) cand.push([bb.min.x + (i + 0.5) / 15 * (bb.max.x - bb.min.x), bb.min.z + (j + 0.5) / 15 * (bb.max.z - bb.min.z)]);
  const d2 = p => (p[0] - cc.x) ** 2 + (p[1] - cc.z) ** 2;
  cand.sort((a, b) => d2(a) - d2(b));
  for (const [x, z] of cand) {
    wray.set(_o.set(x, bb.max.y + 1, z), DOWN); wray.near = 0; wray.far = 3;
    if (!wray.intersectObject(mesh, false).length) continue;
    if (c && insideSolid(c, x, z)) continue;
    return { x, z, sx: bb.max.x - bb.min.x, sz: bb.max.z - bb.min.z };
  }
  return null;
}
function startFor(f) {
  const c = wc(f), rp = routePts.get(f);
  if (rp && rp.length > 1) {  // 1. first point of the floor's draft route; look along the first >= 2.5 m of it
    const x0 = rp[0][0], z0 = -rp[0][1];
    if (hasSlab(c, x0, z0) && !insideSolid(c, x0, z0)) {
      let k = 1;
      while (k < rp.length - 1 && Math.hypot(rp[k][0] - rp[0][0], rp[k][1] - rp[0][1]) < 2.5) k++;
      return { x: x0, z: z0, yaw: Math.atan2(-(rp[k][0] - rp[0][0]), -(-(rp[k][1] - rp[0][1]))), src: 'route' };
    }
  }
  for (const cls of ['circulation', 'room', 'space']) {  // 2. centre of the largest circulation element, 3. of the largest room
    const cand = records.filter(r => r.floor === f && r.cls === cls).sort((a, b) => (elements[b.id].areaM2 || 0) - (elements[a.id].areaM2 || 0)).slice(0, 6);
    for (const r of cand) {
      const p = interiorPoint(r.mesh, c);
      if (p) return { x: p.x, z: p.z, yaw: p.sx >= p.sz ? -Math.PI / 2 : 0, src: cls };  // long axis of the space
    }
  }
  const bb = new THREE.Box3();
  for (const m of c.slabs) bb.expandByObject(m);
  const cc = bb.isEmpty() ? centre : bb.getCenter(new THREE.Vector3());
  return { x: cc.x, z: cc.z, yaw: 0, src: 'centre' };
}

function roomLabel(el) {
  const nm = el.name || el.type;
  if (el.number != null && nm) return `Room ${el.number} · ${nm}`;
  if (el.number != null) return 'Room ' + el.number;
  return nm || null;
}
function updateRoom(force) {
  const now = performance.now();
  if (!force && now - walk.roomT < 90) return;
  walk.roomT = now;
  wray.set(_o.set(walk.x, walk.y, walk.z), DOWN); wray.near = 0; wray.far = WALK_EYE + 1;
  let pick = null;
  for (const hit of wray.intersectObjects(wc(walk.floor).slabs, false)) {
    const id = idOf(hit.object), el = id && elements[id];
    if (!el) continue;
    if (!pick || (el.class === 'room' && pick.el.class !== 'room')) pick = { id, el };
  }
  const label = pick ? roomLabel(pick.el) : null;
  const room = pick && label ? { id: pick.id, number: pick.el.number ?? null, name: pick.el.name ?? null, type: pick.el.type ?? null, label } : null;
  const changed = (room && room.id) !== (walk.room && walk.room.id);
  walk.room = room;
  if (changed || force) $('whRoom').textContent = room ? room.label : 'corridor / unnumbered';
}
function updateHud() {
  $('whFloor').textContent = walk.floor + ' · ' + fmtM(floorElev.get(walk.floor));
  const i = floors.indexOf(walk.floor);
  $('whDown').disabled = i <= 0;
  $('whUp').disabled = i >= floors.length - 1;
  $('whRoom').textContent = walk.room ? walk.room.label : 'corridor / unnumbered';
  $('whNoclip').checked = walk.noclip;
  $('whCeil').checked = walk.ceiling;
}

// ---- walk-mode interior look ------------------------------------------------------------------------------
// While walking, interior surfaces are restyled so rooms are legible: off-white walls with a little variation per element, a light
// baseboard band, darker floors, light see-through doors. Originals are restored on exit. An optional translucent ceiling plane at wall
// height is added per level; ceilings are NOT in the data (the plans have none).
const WALL_TINTS = [0xeae7e0, 0xe5e2da, 0xeeece6, 0xdfdcd4, 0xe8e5de, 0xe2dfd8];
const FLOOR_TINT = { room: [0x44464b, 0x4b4d52, 0x40434a], space: [0x4a4c51, 0x505257], circulation: [0x55575c, 0x5c5e63] };
const hashId = id => { let n = 0; for (let i = 0; i < id.length; i++) n = (n * 31 + id.charCodeAt(i)) >>> 0; return n; };
const styleCache = new Map();
function withBaseboard(m, baseY) {  // lighter band + thin darker rule at the top of it, from the level's walking surface up to 0.10 m
  m.userData.bbY = { value: baseY };
  m.onBeforeCompile = sh => {
    sh.uniforms.bbY = m.userData.bbY;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vBBy;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBBy = (modelMatrix * vec4(transformed, 1.0)).y;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vBBy;\nuniform float bbY;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float bbH = vBBy - bbY;
        float inBB = 1.0 - smoothstep(0.095, 0.105, bbH);
        float bbRule = smoothstep(0.088, 0.098, bbH) * (1.0 - smoothstep(0.104, 0.114, bbH));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95, 0.94, 0.91), inBB * 0.85);
        diffuseColor.rgb *= 1.0 - 0.22 * bbRule;`);
  };
  m.customProgramCacheKey = () => 'baseboard';
}
function restyled(orig, key, build) {
  if (Array.isArray(orig)) return orig;
  if (!styleCache.has(key)) { const m = clipped(orig.clone()); m.map = null; m.vertexColors = false; m.metalness = 0; build(m); styleCache.set(key, m); }
  return styleCache.get(key);
}
function styleFloor(f) {
  const st = walk.saved && walk.saved.styled;
  if (!st || st.has(f)) return;
  st.add(f);
  const base = wc(f).surfY, mats = walk.saved.mats;
  for (const r of records) {
    if (r.floor !== f || mats.has(r.mesh)) continue;
    const hsh = hashId(r.id);
    let m = null;
    if (r.cls === 'wall') m = restyled(r.mesh.material, `w|${f}|${hsh % WALL_TINTS.length}`, x => { x.color.setHex(WALL_TINTS[hsh % WALL_TINTS.length]); x.roughness = 0.92; withBaseboard(x, base); });
    else if (r.cls === 'column') m = restyled(r.mesh.material, 'col', x => { x.color.setHex(0xd2d0ca); x.roughness = 0.9; });
    else if (FLOOR_TINT[r.cls]) { const t = FLOOR_TINT[r.cls]; m = restyled(r.mesh.material, `f|${r.cls}|${hsh % t.length}`, x => { x.color.setHex(t[hsh % t.length]); x.roughness = 0.85; }); }
    if (m && m !== r.mesh.material) { mats.set(r.mesh, r.mesh.material); r.mesh.material = m; }
  }
}
const ceilCache = new Map();
let ceilMesh = null;
function ceilingFor(f) {
  if (ceilCache.has(f)) return ceilCache.get(f);
  const c = wc(f), pos = [], a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), n = new THREE.Vector3();
  const tops = records.filter(r => r.floor === f && r.cls === 'wall').map(r => new THREE.Box3().setFromObject(r.mesh).max.y).sort((x, y) => x - y);
  const y = (tops.length ? tops[tops.length >> 1] : c.surfY + (config.wallHeightM || 2.85)) - 0.02;
  for (const m of c.slabs) {
    const g = m.geometry, p = g.attributes.position, idx = g.index, cnt = idx ? idx.count : p.count;
    for (let i = 0; i < cnt; i += 3) {
      const i0 = idx ? idx.getX(i) : i, i1 = idx ? idx.getX(i + 1) : i + 1, i2 = idx ? idx.getX(i + 2) : i + 2;
      a.fromBufferAttribute(p, i0).applyMatrix4(m.matrixWorld); b.fromBufferAttribute(p, i1).applyMatrix4(m.matrixWorld); d.fromBufferAttribute(p, i2).applyMatrix4(m.matrixWorld);
      n.subVectors(d, b).cross(a.clone().sub(b));
      if (n.y > 0.9 * n.length()) pos.push(a.x, y, a.z, b.x, y, b.z, d.x, y, d.z);
    }
  }
  let mesh = null;
  if (pos.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.computeVertexNormals();
    mesh = new THREE.Mesh(g, clipped(new THREE.MeshStandardMaterial({ color: 0xf2f0ea, roughness: 1, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false })));
    mesh.renderOrder = 3; mesh.matrixAutoUpdate = false; mesh.name = 'ceiling-not-in-data';
    noAO.push(mesh);
  }
  ceilCache.set(f, mesh);
  return mesh;
}
function updateCeiling() {
  if (ceilMesh) { scene.remove(ceilMesh); ceilMesh = null; }
  if (walk.active && walk.ceiling && walk.floor) { ceilMesh = ceilingFor(walk.floor); if (ceilMesh) scene.add(ceilMesh); }
  requestRender();
}
function walkNote() {
  const ht = heightsText();
  return 'Walk view of a plan-derived model: no ceilings (the translucent ceiling plane is added by the viewer, not in the data), furniture or MEP; ' + ht + (/section drawing/.test(ht) ? '; wall and door heights assumed' : '');
}

function walkTick(t) {  // returns true while something keeps moving (held key, glide)
  const dt = walk.lastT == null ? 0 : Math.min(0.25, (t - walk.lastT) / 1000);
  walk.lastT = t;
  let busy = false;
  const k = walk.keys;
  const fwd = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
  const rgt = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
  if (fwd || rgt) walk.glide = null;
  if (walk.glide) {
    const g = walk.glide, p = Math.min(1, (t - g.t0) / g.dur), e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    walk.x = g.x0 + (g.x1 - g.x0) * e; walk.z = g.z0 + (g.z1 - g.z0) * e;
    applyWalkCamera();
    if (p >= 1) { walk.glide = null; updateRoom(true); } else { busy = true; updateRoom(); }
  } else if (fwd || rgt) {
    busy = true;
    const step = WALK_SPEED * (walk.shift ? WALK_FAST : 1) * dt / Math.hypot(fwd, rgt);
    const sy = Math.sin(walk.yaw), cy = Math.cos(walk.yaw);
    walkMove((-sy * fwd + cy * rgt) * step, (-cy * fwd - sy * rgt) * step);
    applyWalkCamera();
    updateRoom();
  }
  if (!busy) walk.lastT = null;
  return busy;
}
function glideTo(x, z) {
  walk.glide = { t0: performance.now(), dur: WALK_GLIDE_MS, x0: walk.x, z0: walk.z, x1: x, z1: z };
  schedule();
}
function walkTap(cx, cy) {  // click / tap on a floor surface of the current floor -> glide there
  const r = canvas.getBoundingClientRect();
  _m.set((cx - r.left) / r.width * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
  wray.setFromCamera(_m, camera); wray.near = 0; wray.far = Infinity;
  for (const hit of wray.intersectObjects(wc(walk.floor).slabs, false)) {
    if (hit.face.normal.clone().transformDirection(hit.object.matrixWorld).y < 0.5) continue;
    glideTo(hit.point.x, hit.point.z);
    return { x: hit.point.x, z: hit.point.z };
  }
  return null;
}
function setWalkFloor(f) {
  walk.floor = f;
  shellOn = false;
  soloFloor(f);
  const c = wc(f);
  walk.surfY = c.surfY; walk.y = c.surfY + WALK_EYE;
  styleFloor(f); updateCeiling();
  applyWalkCamera(); updateRoom(true); updateHud(); requestRender();
}
function walkFloor(dir) {
  if (!walk.active) return false;
  const f = floors[floors.indexOf(walk.floor) + dir];
  if (f == null) return false;
  walk.glide = null;
  setWalkFloor(f);
  return true;
}
function walkToElement(id) {
  const el = elements[id], ms = elementMeshes.get(id);
  if (!el || !ms || el.floor == null || !SLAB_CLASSES.has(el.class)) return false;
  if (el.floor !== walk.floor) { walk.glide = null; setWalkFloor(el.floor); }
  const p = interiorPoint(ms[0], wc(el.floor));
  if (!p) return false;
  glideTo(p.x, p.z);
  return true;
}
function defaultWalkFloor() {
  const on = floors.filter(f => floorOn.get(f));
  return on.length === 1 ? on[0] : (floors.find(f => floorElev.get(f) === 0) ?? floors[0]);
}
function enterWalk(f) {
  if (browse.active) { if (f == null) f = browse.level ?? undefined; browseDetour(f); }  // Look inside -> Walk: the stack closes instantly, reopens after
  if (plan.on) { if (f == null) f = plan.level; browse.hold++; exitPlan(); browse.hold--; }  // Plan -> Walk: the plan view is closed (state restored) before the walk saves its own
  if (f == null) f = defaultWalkFloor();
  if (!floorElev.has(f)) return false;
  if (!walk.active) {
    clearSelection();
    tween = null;
    const doors = [], clones = new Map(), mats = new Map();
    for (const r of records) {  // doors are drawn closed in their openings: show them light and see-through while walking
      if (r.cls !== 'door') continue;
      doors.push([r.mesh, r.mesh.material]);
      mats.set(r.mesh, r.mesh.material);
      const ghost = m => { if (!clones.has(m)) { const g = clipped(m.clone()); g.map = null; g.color.setHex(0xd6c7a6); g.roughness = 0.7; g.transparent = true; g.opacity = 0.35; g.depthWrite = false; clones.set(m, g); } return clones.get(m); };
      r.mesh.material = Array.isArray(r.mesh.material) ? r.mesh.material.map(ghost) : ghost(r.mesh.material);
    }
    walk.saved = { pos: camera.position.clone(), target: controls.target.clone(), fov: camera.fov, near: camera.near, order: camera.rotation.order,
      floorOn: new Map(floorOn), shellOn, controlsOn: controls.enabled, doors, mats, styled: new Set() };
    controls.enabled = false;
    scene.add(walkFill);
    camera.rotation.order = 'YXZ'; camera.near = 0.1; camera.fov = WALK_FOV; camera.updateProjectionMatrix();
    walk.active = true;
    walk.keys.clear(); walk.glide = null; walk.lastT = null;
    document.body.classList.add('walking');
    document.body.classList.remove('panel-open');
    $('walkHud').hidden = false;
    $('whNote').textContent = walkNote();
  }
  walk.floor = f;
  const st = startFor(f);
  walk.x = st.x; walk.z = st.z; walk.yaw = st.yaw; walk.pitch = 0; walk.glide = null;
  setWalkFloor(f);
  return { floor: f, start: st.src };
}
function exitWalk() {
  if (!walk.active) return false;
  const s = walk.saved;
  walk.active = false; walk.glide = null; walk.ptr = null; walk.keys.clear(); walk.lastT = null; walk.saved = null; walk.room = null;
  for (const [mesh, mat] of s.mats) mesh.material = mat;
  scene.remove(walkFill);
  if (ceilMesh) { scene.remove(ceilMesh); ceilMesh = null; }
  camera.rotation.order = s.order; camera.near = s.near; camera.fov = s.fov; camera.updateProjectionMatrix();
  camera.position.copy(s.pos);
  controls.target.copy(s.target);
  controls.enabled = s.controlsOn;
  for (const [g, on] of s.floorOn) floorOn.set(g, on);
  shellOn = s.shellOn;
  applyVisibility();
  controls.update();
  document.body.classList.remove('walking');
  $('walkHud').hidden = true;
  requestRender();
  browseResume();
  return true;
}
function walkStep(forwardM, rightM) {  // one collision-checked step (for automated checks)
  if (!walk.active) return { moved: false, blockedBy: 'not-walking' };
  const sy = Math.sin(walk.yaw), cy = Math.cos(walk.yaw);
  walk.glide = null;
  const res = walkMove(-sy * forwardM + cy * rightM, -cy * forwardM - sy * rightM);
  applyWalkCamera(); updateRoom(true); requestRender();
  return res;
}
function walkTo(x, z) {
  if (!walk.active) return false;
  walk.glide = null; walk.x = x; walk.z = z; walk.y = walk.surfY + WALK_EYE;
  applyWalkCamera(); updateRoom(true); requestRender();
  return true;
}

// walk UI: pointer (drag = look, tap = glide), keyboard, HUD buttons
const typing = el => el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(search|text|number)$/.test(el.type)));
canvas.addEventListener('pointerdown', e => {
  if (!walk.active || walk.ptr || (e.pointerType === 'mouse' && e.button !== 0)) return;
  walk.ptr = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false };
  try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer ids cannot be captured */ }
});
canvas.addEventListener('pointermove', e => {
  const p = walk.ptr;
  if (!walk.active || !p || p.id !== e.pointerId) return;
  if (!p.moved && Math.hypot(e.clientX - p.x0, e.clientY - p.y0) > TAP_PX) p.moved = true;
  if (!p.moved) return;
  walk.yaw += (e.clientX - p.x) * 0.005;  // grab-style: the scene follows the finger
  walk.pitch = Math.max(-1.35, Math.min(1.35, walk.pitch + (e.clientY - p.y) * 0.005));
  p.x = e.clientX; p.y = e.clientY;
  applyWalkCamera(); requestRender();
});
const endPtr = (e, tap) => {
  const p = walk.ptr;
  if (!p || p.id !== e.pointerId) return;
  walk.ptr = null;
  if (walk.active && tap && !p.moved) walkTap(e.clientX, e.clientY);
};
canvas.addEventListener('pointerup', e => endPtr(e, true));
canvas.addEventListener('pointercancel', e => endPtr(e, false));
addEventListener('keydown', e => {
  if (!walk.active) return;
  if (e.key === 'Escape') { exitWalk(); return; }
  if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
  walk.shift = e.shiftKey;
  if (WALK_KEYS[e.code]) { walk.keys.add(e.code); e.preventDefault(); schedule(); }
  else if (e.code === 'PageUp') { e.preventDefault(); walkFloor(1); }
  else if (e.code === 'PageDown') { e.preventDefault(); walkFloor(-1); }
});
addEventListener('keyup', e => { walk.shift = e.shiftKey; walk.keys.delete(e.code); });
addEventListener('blur', () => { walk.keys.clear(); walk.shift = false; });
$('whUp').addEventListener('click', () => walkFloor(1));
$('whDown').addEventListener('click', () => walkFloor(-1));
$('whExit').addEventListener('click', exitWalk);
$('whNoclip').addEventListener('change', () => { walk.noclip = $('whNoclip').checked; });
$('whCeil').addEventListener('change', () => { walk.ceiling = $('whCeil').checked; updateCeiling(); });

// ---- plan view (floor-plan drawing of one level) ----------------------------------------------------------------
// One level at a time, seen like a drawing: orthographic camera straight down (model +x to the right, model +y = scene -z up the
// screen), walls cut horizontally PLAN_CUT_M above the level's walking surface (same clipping-plane mechanism as the section cut: the
// shared sectionPlanes array holds the cut while the view is on), flat unlit colours on paper, no tone curve, no AO, no shadows.
// Everything outside the level (shell, roofs, other levels, surroundings, sky) is hidden through the usual visibility path. Interior
// meshes are re-skinned with a handful of shared plan materials (originals put back on exit); crisp outlines for doors, glazing and
// markers and fine room boundaries are small merged line sets built once per level from the same geometry; wall / column edges are the
// existing edge lines. The perspective camera, OrbitControls and the walk cache are never touched, so leaving restores the view exactly.
const PLAN_CUT_M = 1.2, PLAN_PAPER = new THREE.Color(0xf2eee3);
const PLAN_CLASSES = new Set(INTERIOR_ORDER);  // room space circulation wall door glazing column stair elevator
const PLAN_SLAB = new Set(['room', 'space', 'circulation']);
const PLAN_OUTLINED = new Set(['door', 'glazing', 'stair', 'elevator']);
const planPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);  // keeps y <= cut height (same convention as the section cut)
const planMat = (() => {
  const mk = (color, off) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, clippingPlanes: sectionPlanes, polygonOffset: true, polygonOffsetFactor: off, polygonOffsetUnits: off });
  // negative offsets pull a cut solid in front of the floor it stands on (its bottom cap lies in the floor plane); floors keep a tie-break order
  return { wall: mk(0x1a1d25, -3), column: mk(0x1a1d25, -3), door: mk(0xe3cf9c, -2), glazing: mk(0x8fb6cf, -2), stair: mk(0xd5dbe6, -2), elevator: mk(0xe2d8c0, -2),
    room: mk(0xfdfcf9, 2), space: mk(0xf8f6f0, 3), circulation: mk(0xf6f4ed, 3) };
})();
const planLineMat = new THREE.LineBasicMaterial({ color: 0x20242d, clippingPlanes: sectionPlanes });
const planRoomLineMat = new THREE.LineBasicMaterial({ color: 0xb4afa1, clippingPlanes: sectionPlanes });
const planGroup = new THREE.Group();
planGroup.name = 'plan-lines';
const planCache = new Map();  // level -> { box, surfY, cutY, rooms, lines }
const planVisible = r => !r.ext && r.floor === plan.level && PLAN_CLASSES.has(r.cls) && classOn.get(r.cls) !== false;
const normLevel = f => (f == null || f === true || f === '' ? null : floors.includes(f) ? f : floors.includes('L' + f) ? 'L' + f : null);
const defaultPlanLevel = () => (isSolo() ? floors.find(f => floorOn.get(f)) : floors.includes('L1') ? 'L1' : floors[0]);  // soloed level, else main entrance level
const _pa = new THREE.Vector3(), _pb = new THREE.Vector3(), _pc = new THREE.Vector3();
function slabInfo(mesh) {  // label anchor, extent and area of a floor slab from its upward-facing triangles (world metres, x / z)
  const g = mesh.geometry, p = g.attributes.position, idx = g.index, cnt = idx ? idx.count : p.count, tris = [];
  let A = 0, cx = 0, cz = 0;
  for (let i = 0; i < cnt; i += 3) {
    _pa.fromBufferAttribute(p, idx ? idx.getX(i) : i).applyMatrix4(mesh.matrixWorld);
    _pb.fromBufferAttribute(p, idx ? idx.getX(i + 1) : i + 1).applyMatrix4(mesh.matrixWorld);
    _pc.fromBufferAttribute(p, idx ? idx.getX(i + 2) : i + 2).applyMatrix4(mesh.matrixWorld);
    const cr = (_pb.x - _pa.x) * (_pc.z - _pa.z) - (_pb.z - _pa.z) * (_pc.x - _pa.x);  // y component of the face normal (x2 area)
    if (Math.abs(cr) < 1e-9) continue;
    const up = (_pb.z - _pa.z) * (_pc.x - _pa.x) - (_pb.x - _pa.x) * (_pc.z - _pa.z);
    if (up <= 0) continue;  // keep the face that looks up (the other orientation is the slab bottom)
    const a = Math.abs(cr) / 2, tx = (_pa.x + _pb.x + _pc.x) / 3, tz = (_pa.z + _pb.z + _pc.z) / 3;
    tris.push([_pa.x, _pa.z, _pb.x, _pb.z, _pc.x, _pc.z, a, tx, tz]);
    A += a; cx += a * tx; cz += a * tz;
  }
  if (!tris.length) return null;
  cx /= A; cz /= A;
  const inside = ([ax, az, bx, bz, qx, qz]) => {
    const d1 = (cx - bx) * (az - bz) - (ax - bx) * (cz - bz), d2 = (cx - qx) * (bz - qz) - (bx - qx) * (cz - qz), d3 = (cx - ax) * (qz - az) - (qx - ax) * (cz - az);
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
  };
  if (!tris.some(inside)) {  // concave room: the centroid fell outside it, use the nearest triangle centre
    let best = null, bd = Infinity;
    for (const t of tris) { const d = Math.hypot(t[7] - cx, t[8] - cz); if (d < bd) { bd = d; best = t; } }
    cx = best[7]; cz = best[8];
  }
  const bb = new THREE.Box3().setFromObject(mesh);
  return { x: cx, z: cz, w: bb.max.x - bb.min.x, d: bb.max.z - bb.min.z, area: A };
}
function planInfo(f) {
  let c = planCache.get(f);
  if (c) return c;
  const box = new THREE.Box3(), rooms = [];
  for (const r of records) {
    if (r.floor !== f || r.ext || !PLAN_CLASSES.has(r.cls)) continue;
    box.expandByObject(r.mesh);
    const el = elements[r.id];
    if (PLAN_SLAB.has(r.cls) && el && (el.number != null || el.name != null)) {
      const si = slabInfo(r.mesh);
      if (si) rooms.push({ id: r.id, num: el.number != null ? String(el.number) : null, text: el.name || el.type || null, ...si });
    }
  }
  rooms.sort((a, b) => b.area - a.area);  // big rooms claim their label first
  const surfY = wc(f).surfY;
  c = { box, surfY, cutY: surfY + PLAN_CUT_M, rooms, lines: null };
  planCache.set(f, c);
  return c;
}
function planLines(f) {  // outlines (doors, glazing, markers) and fine room boundaries of one level: merged segments from the same meshes
  const info = planInfo(f);
  if (info.lines) return info.lines;
  const dark = [], light = [], tmp = new THREE.Vector3();
  for (const r of records) {
    if (r.floor !== f || r.ext) continue;
    const out = PLAN_OUTLINED.has(r.cls), slab = PLAN_SLAB.has(r.cls);
    if (!out && !slab) continue;
    const eg = edgesGeometry(r.mesh.geometry, 35), p = eg.attributes.position;
    let top = -Infinity;
    for (let i = 0; i < p.count; i++) top = Math.max(top, tmp.fromBufferAttribute(p, i).applyMatrix4(r.mesh.matrixWorld).y);
    for (let i = 0; i + 1 < p.count; i += 2) {
      const a = tmp.fromBufferAttribute(p, i).applyMatrix4(r.mesh.matrixWorld).toArray(), b = tmp.fromBufferAttribute(p, i + 1).applyMatrix4(r.mesh.matrixWorld).toArray();
      if (slab) { if (a[1] > top - 1e-3 && b[1] > top - 1e-3) light.push(...a, ...b); }  // top outline only
      else if (r.cls === 'door' || !(a[1] === b[1] && a[1] > top - 1e-3)) dark.push(...a, ...b);
    }
    eg.dispose();
  }
  const mk = (arr, mat, order) => { const ln = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(arr), 3)), mat); ln.frustumCulled = false; ln.matrixAutoUpdate = false; ln.renderOrder = order; ln.visible = false; planGroup.add(ln); return ln; };
  info.lines = [mk(light, planRoomLineMat, 1), mk(dark, planLineMat, 3)];
  return info.lines;
}

// camera: centre (cx, cz) and half height in metres; the drawing is axis-aligned, screen up = scene -z = model +y
function planFrame() {
  const w = pane.clientWidth, hgt = pane.clientHeight;
  if (w < 2 || hgt < 2) return;
  const asp = w / hgt;
  planCam.left = -plan.half * asp; planCam.right = plan.half * asp; planCam.top = plan.half; planCam.bottom = -plan.half;
  planCam.near = 0.1; planCam.far = 200;
  planCam.up.set(0, 0, -1);
  planCam.position.set(plan.cx, plan.surfY + 80, plan.cz);
  planCam.lookAt(plan.cx, plan.surfY, plan.cz);
  planCam.updateProjectionMatrix(); planCam.updateMatrixWorld();
  requestRender();
}
function planClamp() {  // keep the drawing in reach: the centre stays within the level's extent plus a margin
  const b = planInfo(plan.level).box, m = 0.3 * Math.max(b.max.x - b.min.x, b.max.z - b.min.z);
  plan.cx = Math.min(b.max.x + m, Math.max(b.min.x - m, plan.cx)); plan.cz = Math.min(b.max.z + m, Math.max(b.min.z - m, plan.cz));
  plan.half = Math.min(plan.fitHalf * 1.6, Math.max(1.5, plan.half));
}
function planFit() {  // whole level in the part of the pane the level switcher does not cover (bottom bar on desktop, top bar on phones)
  const b = planInfo(plan.level).box, w = pane.clientWidth || 1000, hgt = pane.clientHeight || 700;
  const hud = $('planHud').hidden ? 0 : $('planHud').offsetHeight + 16, top = hud && matchMedia('(max-width:820px)').matches ? hud : 0, availH = Math.max(120, hgt - hud);
  const mpp = Math.max((b.max.z - b.min.z) / (availH * 0.94), (b.max.x - b.min.x) / (w * 0.94));
  plan.half = plan.fitHalf = mpp * hgt / 2;
  plan.cx = (b.min.x + b.max.x) / 2;
  plan.cz = (b.min.z + b.max.z) / 2 - (top + availH / 2 - hgt / 2) * mpp;  // the level's centre sits in the middle of the free band
  plan.surfY = planInfo(plan.level).surfY;
  planFrame();
}
function planPanTo(bb) {  // bring an element into view: recentre when it is not well inside the frame
  const c = bb.getCenter(new THREE.Vector3()), s = bb.getSize(new THREE.Vector3()), asp = pane.clientWidth / Math.max(1, pane.clientHeight);
  if (Math.abs(c.x - plan.cx) > 0.7 * plan.half * asp || Math.abs(c.z - plan.cz) > 0.7 * plan.half) { plan.cx = c.x; plan.cz = c.z; }
  plan.half = Math.max(Math.min(plan.half, plan.fitHalf), Math.max(s.z, s.x / asp) * 0.8);
  planClamp(); planFrame();
}
function planZoomAt(factor, px, py) {  // zoom around a pane pixel: the point under it stays put
  const w = pane.clientWidth, hgt = pane.clientHeight, mpp = 2 * plan.half / hgt, wx = plan.cx + (px - w / 2) * mpp, wz = plan.cz + (py - hgt / 2) * mpp;
  plan.half *= factor;
  planClamp();
  const m2 = 2 * plan.half / hgt;
  plan.cx = wx - (px - w / 2) * m2; plan.cz = wz - (py - hgt / 2) * m2;
  planClamp(); planFrame();
}
function planPanBy(dx, dy) {  // drag by pixels: the drawing follows the pointer
  const mpp = 2 * plan.half / pane.clientHeight;
  plan.cx -= dx * mpp; plan.cz -= dy * mpp;
  planClamp(); planFrame();
}

// room labels: number and name (or type) at the room's anchor; shown only where they fit the room and do not overlap a bigger room's label
const planFont = '600 10.5px Inter, system-ui, sans-serif';
const planMeasure = (() => { const g = document.createElement('canvas').getContext('2d'); return t => { g.font = planFont; return g.measureText(t).width; }; })();
function buildPlanLabels() {
  const box = plan.labelBox;
  box.replaceChildren();
  plan.labels = [];
  for (const r of planInfo(plan.level).rooms) {
    const l1 = r.num || r.text || '', l2 = r.num && r.text ? r.text : '';
    const el = h('div', { class: 'plabel' }, h('b', { text: l1 }), l2 ? h('span', { text: l2 }) : null);
    el.style.display = 'none';
    box.append(el);
    plan.labels.push({ el, r, w1: planMeasure(l1) + 4, w2: Math.max(planMeasure(l1), l2 ? planMeasure(l2) : 0) + 4, two: !!l2, shown: 0, key: '' });
  }
}
const PLABEL_H1 = 14, PLABEL_H2 = 26;
function placePlanLabels() {
  const w = pane.clientWidth, hgt = pane.clientHeight, mpp = 2 * plan.half / hgt, placed = [];
  let shown = 0;
  for (const L of plan.labels) {
    const r = L.r, x = w / 2 + (r.x - plan.cx) / mpp, y = hgt / 2 + (r.z - plan.cz) / mpp, rw = r.w / mpp, rd = r.d / mpp;
    let tier = 0;
    if (x > -20 && x < w + 20 && y > -20 && y < hgt + 20) {
      const free = (tw, th) => { const x0 = x - tw / 2 - 1, y0 = y - th / 2 - 1; return !placed.some(p => x0 < p.x1 && x0 + tw + 2 > p.x0 && y0 < p.y1 && y0 + th + 2 > p.y0); };
      if (L.two && rw >= L.w2 * 0.9 && rd >= PLABEL_H2 && free(L.w2, PLABEL_H2)) tier = 2;
      else if (rw >= L.w1 * 0.9 && rd >= PLABEL_H1 + 2 && free(L.w1, PLABEL_H1)) tier = 1;
    }
    if (tier) { const tw = tier === 2 ? L.w2 : L.w1, th = tier === 2 ? PLABEL_H2 : PLABEL_H1; placed.push({ x0: x - tw / 2 - 1, x1: x + tw / 2 + 1, y0: y - th / 2 - 1, y1: y + th / 2 + 1 }); shown++; }
    const key = tier + ':' + x.toFixed(0) + ',' + y.toFixed(0);
    if (key === L.key) continue;
    L.key = key; L.shown = tier;
    L.el.style.display = tier ? '' : 'none';
    if (tier) { L.el.style.transform = `translate(${(x - 0).toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`; L.el.classList.toggle('one', tier === 1); }
  }
  plan.labelsShown = shown;
}

// level switch, enter, exit
function planSync() {
  const i = floors.indexOf(plan.level);
  $('phLevel').value = plan.level;
  $('phDown').disabled = i <= 0; $('phUp').disabled = i >= floors.length - 1;
  $('planNote').textContent = 'Walls cut ' + PLAN_CUT_M + ' m above the floor · ' + heightsText();
  $('planBtn').textContent = plan.on ? 'Exit plan' : 'Plan';
  $('planBtn').classList.toggle('on', plan.on);
}
function setPlanLevel(f) {
  f = normLevel(f);
  if (!plan.on || f == null) return false;
  clearSelection();
  plan.level = f;
  for (const g of floors) floorOn.set(g, g === f);  // the panel shows the level as soloed; the saved state comes back on exit
  const info = planInfo(f);
  plan.cutY = info.cutY; planPlane.constant = info.cutY;
  for (const ln of planGroup.children) ln.visible = false;
  for (const ln of planLines(f)) ln.visible = true;
  buildPlanLabels();
  planFit();
  applyVisibility();
  planSync();
  placePlanLabels();
  return true;
}
function enterPlan(f) {
  if (campusMode) return false;
  f = normLevel(f);
  if (browse.active) { if (f == null) f = browse.level; browseDetour(f); }  // Look inside -> Plan: the stack closes instantly, reopens on exit
  if (walk.active) { if (f == null) f = walk.floor; browse.hold++; exitWalk(); browse.hold--; }  // Walk -> Plan: walk state is put back first, then the plan starts from it
  if (f == null) f = plan.on ? plan.level : defaultPlanLevel();
  if (f == null || !floorElev.has(f)) return false;
  if (!plan.on) {
    clearSelection();
    tween = null;
    const mats = new Map();
    for (const r of records) {
      if (r.ext || !PLAN_CLASSES.has(r.cls)) continue;
      mats.set(r.mesh, r.mesh.material);
      r.mesh.material = planMat[r.cls];
    }
    plan.saved = { floorOn: new Map(floorOn), shellOn, sections: sectionPlanes.slice(), controlsOn: controls.enabled, mats };
    for (const m of Object.values(planMat)) m.needsUpdate = true;
    sectionPlanes.length = 0; sectionPlanes.push(planPlane);
    shellOn = false;
    controls.enabled = false;
    sun.castShadow = false;
    scene.add(planGroup);
    plan.on = true;
    $('sectionOn').disabled = true; $('sectionY').disabled = true;
    document.body.classList.add('planning');
    document.body.classList.remove('panel-open');
    $('planHud').hidden = false; plan.labelBox.hidden = false;
  }
  setPlanLevel(f);
  return { level: f, cutY: plan.cutY };
}
function exitPlan() {
  if (!plan.on) return false;
  const s = plan.saved;
  clearSelection();
  plan.on = false; plan.saved = null; plan.ptrs.clear(); plan.pinch = null; plan.drag = null; plan.labels = []; plan.labelBox.replaceChildren();
  for (const [mesh, mat] of s.mats) mesh.material = mat;
  sectionPlanes.length = 0; sectionPlanes.push(...s.sections);
  for (const [g, on] of s.floorOn) floorOn.set(g, on);
  shellOn = s.shellOn;
  controls.enabled = s.controlsOn;
  sun.castShadow = rs.shadows;
  scene.remove(planGroup);
  $('sectionOn').disabled = false; $('sectionY').disabled = !sectionOn;
  document.body.classList.remove('planning');
  $('planHud').hidden = true; plan.labelBox.hidden = true;
  applyVisibility();  // surroundings, environment, edges, shadows and the panel controls follow the restored state
  planSync();
  requestRender();
  browseResume();
  return true;
}

// plan UI: pointer (drag = pan, two fingers = pan + zoom, wheel = zoom), keyboard, HUD buttons
plan.labelBox = h('div', { id: 'planLabels', hidden: true });
pane.append(plan.labelBox);
for (const f of floors) $('phLevel').append(h('option', { value: f, text: f + ' · ' + fmtM(floorElev.get(f)) }));
canvas.addEventListener('pointerdown', e => {
  if (!plan.on || (e.pointerType === 'mouse' && e.button !== 0)) return;
  plan.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer ids cannot be captured */ }
  if (plan.ptrs.size >= 2) { down = null; const [a, b] = [...plan.ptrs.values()]; plan.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }; }
});
canvas.addEventListener('pointermove', e => {
  const p = plan.ptrs.get(e.pointerId);
  if (!plan.on || !p) return;
  const r = canvas.getBoundingClientRect();
  if (plan.ptrs.size >= 2 && plan.pinch) {
    p.x = e.clientX; p.y = e.clientY;
    const [a, b] = [...plan.ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    planPanBy(mx - plan.pinch.mx, my - plan.pinch.my);
    if (d > 4 && plan.pinch.d > 4) planZoomAt(plan.pinch.d / d, mx - r.left, my - r.top);
    plan.pinch.d = d; plan.pinch.mx = mx; plan.pinch.my = my;
    return;
  }
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX; p.y = e.clientY;
  if (dx || dy) planPanBy(dx, dy);  // a click (no move) is left to the picking handler
});
const planEnd = e => { plan.ptrs.delete(e.pointerId); if (plan.ptrs.size < 2) plan.pinch = null; };
canvas.addEventListener('pointerup', planEnd);
canvas.addEventListener('pointercancel', planEnd);
canvas.addEventListener('wheel', e => {
  if (!plan.on) return;
  e.preventDefault();
  const r = canvas.getBoundingClientRect(), dy = e.deltaY * (e.deltaMode === 1 ? 16 : 1);
  planZoomAt(Math.exp(dy * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
}, { passive: false });
addEventListener('keydown', e => {
  if (!plan.on) return;
  if (e.key === 'Escape') { if (!typing(e.target)) exitPlan(); return; }
  if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === 'PageUp') { e.preventDefault(); setPlanLevel(floors[floors.indexOf(plan.level) + 1]); }
  else if (e.code === 'PageDown') { e.preventDefault(); setPlanLevel(floors[floors.indexOf(plan.level) - 1]); }
});
$('planBtn').addEventListener('click', () => { if (plan.on) exitPlan(); else enterPlan(walk.active ? walk.floor : undefined); });
$('phUp').addEventListener('click', () => setPlanLevel(floors[floors.indexOf(plan.level) + 1]));
$('phDown').addEventListener('click', () => setPlanLevel(floors[floors.indexOf(plan.level) - 1]));
$('phLevel').addEventListener('change', () => setPlanLevel($('phLevel').value));
$('phExit').addEventListener('click', exitPlan);

// ---- look inside (whole-building view) -----------------------------------------------------------------------------
// The main way into a building: instead of walking one level at a time through empty plan-derived rooms, the building opens like a
// sliced section model: every level is cut a little above its floor (walls and facade alike) and the levels move apart by a fraction
// of a storey, so the whole building still reads as one. One level can be brought into focus (the levels above it lift out of the
// picture, the others are drawn calmer), and a tour
// steps through all levels with a slow orbit. The GLB already groups elements per level (one storey node per level, no transforms),
// so a level moves by giving its storey node a vertical translation: no geometry is copied, picking follows the moved matrices, and
// the per-level edge lines get the same translation. Materials are swapped for per-level copies (model-like tones, darker cut wall
// tops, used to draw the other levels calmer) and put back on close.
// The exterior travels with the levels: while the stack is open the shell meshes are hidden and drawn instead as storey bands, extra
// Mesh objects that share the shell's geometry (nothing is copied) and are cut by two horizontal clipping planes each: from the slab
// under a level up to the top of its walls (the cut of a physical section model; the top of the walls is below the next slab, so the
// facade between them is left out), the roof and everything above the top level's walls form a lid. Closed (offsets 0, cut at the next
// slab) the bands add up to the whole shell, so the swap does not show. Bands are not pickable: clicks go through them to the rooms.
// While the stack is open: sun shadows off (they would lag behind the moving levels), section cut off, surroundings stay on.
// Plan and walk work on the closed building: the stack closes instantly and opens again when they end.
const BROWSE = { openMs: 2100, closeMs: 1500, focusMs: 1150, resumeMs: 900, elevOverview: 0.7, elevFocus: 0.64, fitFocus: 1.0, outlineStep: 2, blockedMax: 0.05, turnOver: 0.25, dimMix: 0.5,
  driftRate: 0.045, driftMs: 22000, damping: 0.075, diveElev: 0.95, diveMs: 950, edgeOpacity: isPhone ? 0.05 : 0.07,
  cutMin: 2.1, cutK: 0.55, dimColor: new THREE.Color(0xb9b6b0), tourMoveMs: 1500, tourDwellMs: 2600, tourOrbit: 0.075, ghost: 0, slabT: 0.2, slabVis: 0.12,
  cap: new THREE.Color(0x77777a), bandCap: new THREE.Color(0x86868a), slab: new THREE.Color(0x8f8b85), bandDim: new THREE.Color(0xa09d98), bandDimMix: 0.5 };
const easeIO = k => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
function browseInit() {
  if (browse.levels) return;
  const L = new Map();
  for (const f of floors) L.set(f, { f, movers: new Set(), box: new THREE.Box3(), rooms: 0, spaces: 0, stairs: 0, lifts: 0, off: 0, dim: 0, appOff: 0, appDim: 0, mats: new Map(), edgeMat: null, label: null, chip: null, wallTop: -Infinity });
  const storeyOf = o => {
    for (let n = o.parent; n && n !== gltf.scene; n = n.parent) { const nm = (n.userData && n.userData.name) || n.name; if (elements[nm] && elements[nm].class === 'storey') return n; }
    return null;
  };
  const bb = new THREE.Box3();
  for (const r of records) {
    const lv = r.floor != null && L.get(r.floor);
    if (!lv) continue;
    lv.movers.add(storeyOf(r.mesh) || r.mesh);  // the storey node; a mesh outside any storey node moves on its own
    if (!r.ext) lv.box.expandByObject(r.mesh);
    if (r.cls === 'wall') lv.wallTop = Math.max(lv.wallTop, bb.setFromObject(r.mesh).max.y);
  }
  // per level: slab underside, top of the walls (the cut), the empty height between the walls and the next slab
  floors.forEach((f, i) => {
    const lv = L.get(f), e = floorElev.get(f), nx = floors[i + 1] != null ? floorElev.get(floors[i + 1]) : null;
    lv.movers = [...lv.movers].map(o => ({ o, base: o.matrix.clone() }));
    if (lv.box.isEmpty()) lv.box.set(new THREE.Vector3(bbox0.min.x, e, bbox0.min.z), new THREE.Vector3(bbox0.max.x, e + 3, bbox0.max.z));
    lv.e = e; lv.slabLo = e - BROWSE.slabT;
    if (!Number.isFinite(lv.wallTop) || lv.wallTop <= e + 0.5) lv.wallTop = nx != null ? Math.max(e + 0.5, nx - BROWSE.slabT) : e + 3;
    if (nx != null) lv.wallTop = Math.min(lv.wallTop, nx - BROWSE.slabT);
    lv.h = nx != null ? nx - e : lv.wallTop - e + BROWSE.slabT;
    // the section cut: walls (and the facade band) end here while the stack is open; tall walls are cut lower, as in a section model
    lv.cut = e + Math.min(lv.wallTop - e, Math.max(BROWSE.cutMin, BROWSE.cutK * lv.h));
    lv.hiClosed = nx != null ? nx - BROWSE.slabT : lv.wallTop;  // closed: nothing is cut (the walls end below the next slab)
    lv.void = nx != null ? Math.max(0, nx - BROWSE.slabT - lv.cut) : 0;
    lv.cutPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), lv.hiClosed);
    lv.nmat = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide, clippingPlanes: [lv.cutPlane] }); lv.nmat.blending = THREE.NoBlending;
    lv.recs = records.filter(r => !r.ext && r.floor === f);
    // footprint outline (convex hull of the elements' boxes, closed state): the camera frames the level by it, not by its axis-aligned
    // box, whose corners are empty ground when the plan is turned against the map
    const xz = [];
    for (const r of lv.recs) { bb.setFromObject(r.mesh); if (!bb.isEmpty()) xz.push([bb.min.x, bb.min.z], [bb.max.x, bb.min.z], [bb.min.x, bb.max.z], [bb.max.x, bb.max.z]); }
    lv.hull = hull2(xz);
    lv.outline = lv.hull.flatMap((a, i) => {  // the hull at even spacing: its corners alone say little about a long side (browseBlocked)
      const b = lv.hull[(i + 1) % lv.hull.length], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / BROWSE.outlineStep));
      return Array.from({ length: n }, (_, k) => [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
    });
  });
  const hs = floors.map(f => L.get(f).h).sort((a, b) => a - b);
  browse.storeyH = hs[Math.floor(hs.length / 2)] || 4;
  for (const el of Object.values(elements)) {
    const lv = el.floor != null && L.get(el.floor);
    if (!lv) continue;
    if (el.class === 'room') lv.rooms++; else if (el.class === 'space') lv.spaces++; else if (el.class === 'stair') lv.stairs++; else if (el.class === 'elevator') lv.lifts++;
  }
  browse.levels = L;
  browseBuildUi();
}
function hull2(p) {  // convex hull of [x, z] points (monotone chain)
  p = p.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
function browseCutAway(hit) {  // a ray hit on the part of an interior element above its level's section cut (not drawn)
  const r = hit.object.userData.neighbourShell ? null : records.find(x => x.mesh === hit.object), lv = r && r.floor != null && browse.levels && browse.levels.get(r.floor);
  return !!lv && hit.point.y > lv.cutPlane.constant + 1e-3;
}
function levelDy(f) {  // vertical offset currently applied to a level's storey node (0 when the stack is closed)
  const lv = browse.levels && f != null && browse.levels.get(f), m = lv && lv.movers[0];
  return m ? m.o.matrix.elements[13] - m.base.elements[13] : 0;
}
function browseVisible(r) {  // look inside: every level (unless unticked), every interior class (markers too); the shell is drawn as bands
  if ((r.floor != null && floorOn.get(r.floor) === false) || classOn.get(r.cls) === false) return false;
  return !r.ext;
}
const bandShown = r => classOn.get(r.cls) !== false;  // a band of a shell element: shown with its class (its level's tick is checked per band)
// Look inside palette: a physical model's tones instead of the white plan colours. Floors by room type when the sidecar gives one
// (offices warm, labs green-grey, teaching blue-grey, service grey), circulation lighter so corridors read; walls a light warm grey
// with dark cut tops; columns a little darker.
const BPAL = { wall: [0xc4beb3, true], 'door-header': [0xc4beb3, true], column: [0xa29d95, true], circulation: [0xf0e8d4], space: [0xb7b2a8], room: [0xd4c6ab] };
function roomTone(r) {
  if (r.cls !== 'room') return null;
  const t = String(elements[r.id].type || '').toUpperCase();
  if (!t) return null;
  if (/LAB|RESEARCH|RSCH|SHOP/.test(t) && !/OFF\b/.test(t)) return 0xa9bc9e;
  if (/OFF|SCHOLAR/.test(t)) return 0xd8bf94;
  if (/CLASS|CONFERENCE|STUDY|SEMINAR|LECTURE/.test(t)) return 0xa9b9c9;
  if (/STOR|SVC|SRV|REST|CUSTOD|STACK|MECH|ELEC|JANIT/.test(t)) return 0xbdb8ae;
  return null;
}
const wallCapCompile = sh => {  // cut wall tops: faces pointing up take the dark section tone (unlit), like the cut of a physical model
  sh.uniforms.uCap = { value: BROWSE.cap };
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uCap;')
    .replace('#include <opaque_fragment>', 'outgoingLight = gl_FrontFacing ? mix(outgoingLight, uCap, smoothstep(0.55, 0.85, inverseTransformDirection(normal, viewMatrix).y)) : uCap;\n#include <opaque_fragment>');
};
function levelMat(lv, m, r) {
  const tone = r ? roomTone(r) : null, key = tone != null ? m.uuid + '|' + tone : m;
  let c = lv.mats.get(key);
  if (!c) {
    const pal = BPAL[m.name];
    c = m.clone(); c.clippingPlanes = [lv.cutPlane];  // the section cut of this level (the section slider is off while the stack is open)
    c.envMapIntensity = 0.3;  // the outdoor sky environment would turn every floor blue-white; sun and hemisphere still light them
    c.userData = { base: new THREE.Color(tone ?? (pal ? pal[0] : null) ?? (m.color ? m.color.getHex() : 0xffffff)) };
    if (pal && pal[1]) c.onBeforeCompile = wallCapCompile;
    lv.mats.set(key, c);
  }
  return c;
}
// surroundings stay, but calm: modelled neighbours are drawn as pale massing (their dark glass and roofs read like part of the stack
// otherwise), OSM masses get lighter, their edge lines fainter
// The change is gradual (k = 0..1, driven by the shell fade) so opening the stack does not pop the whole scene at once.
const CALM = new THREE.Color(0xd5d8dc), calmClones = new Map();
const shellEdgeMat = edgeMat.clone(); shellEdgeMat.clippingPlanes = sectionPlanes;
const calmEdgeMat = new THREE.LineBasicMaterial({ color: 0x5b6472, transparent: true, opacity: 0.18, depthWrite: false });
let calmK = 0;
function calmClone(m) {
  let c = calmClones.get(m);
  if (!c) { c = m.clone(); c.userData = { ...m.userData, calm: { color: m.color ? m.color.clone() : null, rough: m.roughness, metal: m.metalness, emis: m.emissive ? m.emissive.clone() : null, ei: m.emissiveIntensity } }; calmClones.set(m, c); setCalmMat(c, calmK); }
  return c;
}
function setCalmMat(c, k) {
  const o = c.userData.calm;
  if (o.color) c.color.copy(o.color).lerp(CALM, 0.8 * k);
  if (o.rough != null) c.roughness = o.rough + (0.95 - o.rough) * k;
  if (o.metal != null) c.metalness = o.metal * (1 - k);
  if (o.emis) { c.emissive.copy(o.emis).lerp(CALM, k); c.emissiveIntensity = (o.ei ?? 1) * (1 - k) + 0.75 * k; }  // emissive washes out textures (a texture cannot be faded away)
}
function calmShell(rec, on) {
  for (const m of rec.meshList || []) {
    if (on && !m.userData.calmOrig) { m.userData.calmOrig = m.material; m.material = Array.isArray(m.material) ? m.material.map(calmClone) : calmClone(m.material); }
    else if (!on && m.userData.calmOrig) { m.material = m.userData.calmOrig; delete m.userData.calmOrig; }
  }
  if (rec.edges) rec.edges.material = on ? calmEdgeMat : nbEdgeMat;
}
function calmSurroundings(k) {  // k: 0 = as usual, 1 = fully calm (true / false accepted)
  k = k === true ? 1 : k === false ? 0 : Math.max(0, Math.min(1, k));
  const on = k > 0, was = calmK > 0;
  if (on && !was && (bsel.hover || bsel.id)) { bsel.hover = null; if (bsel.id) clearBuilding(); else applyTints(); }  // tints keep material references: clear them first
  calmK = k;
  for (const c of calmClones.values()) setCalmMat(c, k);
  for (const rec of nbShells.list) if (rec.status === 'loaded') calmShell(rec, on);
  calmEdgeMat.opacity = nbEdgeMat.opacity + (0.18 - nbEdgeMat.opacity) * k;
  for (const o of ctx.dyn.children) if (o.userData.masses) {
    if (o.isMesh) { o.material.emissive.setHex(0x8a8c90).multiplyScalar(k); o.material.emissiveIntensity = 1 - 0.5 * k; }
    else if (o.material) o.material.opacity = 0.3 - 0.16 * k;
  }
  lidarCalm(k);
  massSink.uSinkK.value = k;
  requestRender();
}
function browseSwapIn() {
  for (const r of records) {
    const lv = r.floor != null ? browse.levels.get(r.floor) : null;
    if (r.ext || !lv) continue;
    r.bmat = r.mesh.material;
    const sw = m => levelMat(lv, m, r);
    r.mesh.material = Array.isArray(r.bmat) ? r.bmat.map(sw) : sw(r.bmat);
  }
}
function browseSwapOut() {
  for (const r of records) if (r.bmat) { r.mesh.material = r.bmat; r.bmat = null; }
}
// Storey bands of the shell (see the section comment). One slot per level plus the lid; each slot has its two clipping planes, a
// material copy per shell material (colour for the calmer look of unfocused levels, the planes, the cut / slab-edge shading) and a
// clipped normal material for the AO pass. Built on open, disposed on close.
const bandCompile = sh => {
  sh.uniforms.uCap = { value: BROWSE.bandCap }; sh.uniforms.uSlabCol = { value: BROWSE.slab }; sh.uniforms.uSlabTop = sh.slabTop;
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vBandY;')
    .replace('#include <project_vertex>', '#include <project_vertex>\nvBandY = (modelMatrix * vec4(transformed, 1.0)).y;');
  // the strip just above the slab underside is the slab edge (concrete tone); faces seen from behind through the cut are the cut itself
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uCap;\nuniform vec3 uSlabCol;\nuniform float uSlabTop;\nvarying float vBandY;')
    .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, uSlabCol, step(vBandY, uSlabTop));')
    .replace('#include <opaque_fragment>', 'if (!gl_FrontFacing) outgoingLight = uCap;\n#include <opaque_fragment>');
};
function makeBands() {
  const L = browse.levels, n = floors.length, BIG = 1e5;
  const root = new THREE.Group();
  root.name = 'browse-bands'; root.matrixAutoUpdate = false;
  const slots = floors.map((f, i) => {
    const lv = L.get(f), nx = i < n - 1 ? L.get(floors[i + 1]) : null;
    return { f, lv, lo: i === 0 ? -BIG : lv.slabLo, hiClosed: lv.hiClosed, hiOpen: lv.cut, slabTop: lv.e - BROWSE.slabT + BROWSE.slabVis };
  });
  const top = L.get(floors[n - 1]);
  slots.push({ f: null, lv: null, lid: true, lo: top.cut, hiClosed: BIG, hiOpen: BIG, slabTop: -BIG });
  const box = new THREE.Box3();
  for (const s of slots) {
    s.planes = [new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Plane(new THREE.Vector3(0, -1, 0), 0)];
    s.uSlab = { value: 0 }; s.mats = new Map(); s.meshes = []; s.appOff = null; s.appDim = -1;
    s.nmat = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide, clippingPlanes: s.planes });
    s.nmat.blending = THREE.NoBlending;
  }
  const matFor = (s, m) => {
    let c = s.mats.get(m);
    if (!c) {
      c = m.clone(); c.clippingPlanes = s.planes; c.clipShadows = true; c.side = THREE.DoubleSide;
      c.userData = { base: m.color ? m.color.clone() : new THREE.Color(1, 1, 1) };
      c.onBeforeCompile = sh => { sh.slabTop = s.uSlab; bandCompile(sh); };
      s.mats.set(m, c);
    }
    return c;
  };
  for (const r of records) {
    if (!r.ext) continue;
    const base = r.mesh.matrixWorld.clone();  // the stack is closed when this runs: storey nodes are at their original matrices
    if (!r.mesh.geometry.boundingBox) r.mesh.geometry.computeBoundingBox();
    box.copy(r.mesh.geometry.boundingBox).applyMatrix4(base);
    for (const s of slots) {
      if (box.max.y <= s.lo + 1e-3 || box.min.y >= s.hiClosed - 1e-3) continue;
      const m = new THREE.Mesh(r.mesh.geometry, Array.isArray(r.mesh.material) ? r.mesh.material.map(x => matFor(s, x)) : matFor(s, r.mesh.material));
      m.matrixAutoUpdate = false; m.matrix.copy(base); m.matrixWorld.copy(base);
      m.receiveShadow = true; m.castShadow = true;
      m.userData = { base, rec: r, slot: s };
      s.meshes.push(m); root.add(m);
    }
  }
  return { root, slots };
}
let preparedBands = null;
function bandsBuild() {
  browse.bands = preparedBands || makeBands();
  preparedBands = null;
  const { root, slots } = browse.bands, L = browse.levels;
  scene.add(root);
  noAO.push(root);
  // the bands (and the sunk neighbour masses) into the AO normal / depth target, each with its own clipped / sunk normal material
  let massAO = [];  // grey masses and lidar buildings: drawn sunk (Look inside) with their own normal material
  aoExtra = (rr, rt) => {
    if (!root.parent) return;
    const ac = rr.autoClear;
    rr.autoClear = false; rr.setRenderTarget(rt);
    const keep = [];
    for (const s of slots) for (const m of s.meshes) { keep.push(m.material); m.material = s.nmat; }
    root.visible = true;
    rr.render(root, camera);
    root.visible = false;  // restored with the rest of the scene by restoreVisibility
    let i = 0;
    for (const s of slots) for (const m of s.meshes) m.material = keep[i++];
    for (const lv of L.values()) {  // the levels, cut at their section (the override pass would draw the walls whole)
      if (!lv.aoHidden) continue;
      const km = lv.recs.map(r => r.mesh.material);
      for (const r of lv.recs) r.mesh.material = lv.nmat;
      for (const m of lv.movers) { m.o.visible = true; rr.render(m.o, camera); m.o.visible = false; }
      lv.recs.forEach((r, j) => { r.mesh.material = km[j]; });
      lv.aoHidden = false;
    }
    if (massAO.length) {
      if (!massNormalMat) { massNormalMat = new THREE.MeshNormalMaterial(); massNormalMat.blending = THREE.NoBlending; massNormalMat.onBeforeCompile = massSinkVertex; }
      if (!lidarNormalMat) { lidarNormalMat = new THREE.MeshNormalMaterial(); lidarNormalMat.blending = THREE.NoBlending; lidarNormalMat.onBeforeCompile = lidarRoofSink; lidarNormalMat.customProgramCacheKey = () => 'lidar-roof-normal-v1'; }
      for (const o of massAO) {
        const km = o.material; o.material = o.userData.lidar === 'roof' ? lidarNormalMat : massNormalMat; o.visible = true;
        rr.render(o, camera);
        o.material = km; o.visible = false;
      }
      massAO = [];
    }
    rr.autoClear = ac;
  };
  aoExtra.hide = () => {
    for (const lv of L.values()) { lv.aoHidden = lv.movers.some(m => m.o.visible); for (const m of lv.movers) m.o.visible = false; }
    massAO = [];
    if (!isolateFloors) return; // full-height neighbours already participate in the normal pass
    for (const o of ctx.dyn.children) if (o.isMesh && o.userData.masses && o.visible) { o.visible = false; massAO.push(o); }
    if (lidar.group.visible && ctx.group.visible) for (const o of lidar.meshes) if (o.visible) { o.visible = false; massAO.push(o); } };
}
function bandsDispose() {
  const B = browse.bands;
  if (!B) return;
  scene.remove(B.root);
  const i = noAO.indexOf(B.root); if (i >= 0) noAO.splice(i, 1);
  for (const s of B.slots) { for (const c of s.mats.values()) c.dispose(); s.nmat.dispose(); }
  B.root.clear();
  aoExtra = null; browse.bands = null;
}
// level offsets (metres up) and paleness for the open stack. focus: a level id, or null for the whole building
// The gap (top of one level's walls to the underside of the next slab) is a fraction of the typical storey height: one building gently
// opened, not floating trays. Fewer levels open a little wider; a narrow (portrait) pane has room for a taller stack. The empty height
// a level already has above its walls counts towards its gap.
function browseGap() {
  const n = floors.length, k = n <= 3 ? 0.85 : n <= 5 ? 0.72 : n <= 7 ? 0.62 : 0.52;
  return browse.storeyH * k * ((camera.aspect || 1.4) < 0.8 ? 1.2 : 1);
}
// An exploded stack must clear the actual sloping site, not just elevation 0.
// Nothing in the surveyed terrain or the closed building is moved.
function stackClearance() {
  if (!terr.on || !terr.fpBox || isolateFloors) return 0;
  if (browse.siteTop == null) {
    const [x0, x1, z0, z1] = terr.fpBox;
    let top = -Infinity;
    // Include all grid vertices bracketing the footprint, even on coarse grids.
    const { x0: ox, z0: oz, sp } = terr;
    for (let j = Math.floor((z0 - oz - 1) / sp); j <= Math.ceil((z1 - oz + 1) / sp); j++)
      for (let i = Math.floor((x0 - ox - 1) / sp); i <= Math.ceil((x1 - ox + 1) / sp); i++)
        top = Math.max(top, terrSurf(ox + i * sp, oz + j * sp));
    browse.siteTop = top;
  }
  return Math.max(0, browse.siteTop + 0.25 - browse.levels.get(floors[0]).slabLo);
}
function browseLayout(focus) {
  const n = floors.length, L = browse.levels, G0 = n > 1 ? browseGap() : 0;
  const e0 = floorElev.get(floors[0]), lift0 = e0 < -1 ? -e0 : 0;  // a basement comes up to ground level, so it is not hidden in the ground
  const k = focus == null ? -1 : floors.indexOf(focus);
  let G = 0;
  if (k >= 0) {  // focus: the levels above (and the roof) lift clear of the line of sight into the focused level; the rest stays compact
    const d = browseDir(focusElev(), browse.yaw || 0), lv = L.get(focus), b = lv.box, hz = Math.hypot(d.x, d.z) || 1;
    const depth = Math.abs(d.x / hz) * (b.max.x - b.min.x) + Math.abs(d.z / hz) * (b.max.z - b.min.z);
    G = Math.max(0, 0.8 * depth * Math.tan(focusElev()) - (lv.cut - lv.e) - lv.void - G0);
  }
  const off = new Map(), dim = new Map();
  let acc = Math.max(lift0, stackClearance());
  floors.forEach((f, i) => {
    off.set(f, acc + (k >= 0 && i > k ? G : 0)); dim.set(f, k >= 0 && i !== k ? 1 : 0);
    acc += Math.max(0, G0 - L.get(f).void);
  });
  const top = floors[n - 1];
  const lay = { off, dim, lid: off.get(top) + G0 + (k >= 0 ? (k === n - 1 ? G : 0) : 0), lidDim: k >= 0 ? 1 : 0 };
  if (k >= 0) {  // the levels above and the roof go on up until they are out of the picture (a floating building over the focused level reads badly)
    const p = browsePose(focus, lay);
    _fc.fov = p.fov; _fc.aspect = camera.aspect || 1.4; _fc.near = 0.5; _fc.far = 6000; _fc.updateProjectionMatrix();
    _fc.position.copy(p.eye); _fc.lookAt(p.target); _fc.updateMatrixWorld(); _fc.matrixWorldInverse.copy(_fc.matrixWorld).invert();
    const y0 = k < n - 1 ? L.get(floors[k + 1]).slabLo + off.get(floors[k + 1]) : L.get(top).cut + lay.lid;
    const clear = dy => {
      for (const x of [bbox0.min.x, bbox0.max.x]) for (const z of [bbox0.min.z, bbox0.max.z]) {
        _fv.set(x, y0 + dy, z);
        if (_fv.clone().applyMatrix4(_fc.matrixWorldInverse).z > -0.5) {  // behind the camera: the slab reaches over the camera, so it is out of
          if (y0 + dy < _fc.position.y + 0.5) return false;                    // the picture only once it is above the eye (seen edge-on or from below it fills the view)
          continue;
        }
        if (_fv.project(_fc).y < 1.04) return false;
      }
      return true;
    };
    let lo = 0, hi = 2;
    while (!clear(hi) && hi < 600) hi *= 2;
    for (let i = 0; i < 14; i++) { const mid = (lo + hi) / 2; if (clear(mid)) hi = mid; else lo = mid; }
    if (clear(0)) hi = 0;
    floors.forEach((f, i) => { if (i > k) off.set(f, off.get(f) + hi); });
    lay.lid += hi;
  }
  return lay;
}
// The level in focus is looked at fairly low (BROWSE.elevFocus) so the rooms read as rooms; when a modelled neighbour would stand in the
// line of sight from there, the view rises in steps, then turns (smallest turn first), until most of the level is in clear view.
const focusElev = () => browse.elev ?? BROWSE.elevFocus;
const _br = new THREE.Ray(), _bq = new THREE.Vector3(), _bh = new THREE.Vector3();
function browseBlocked(focus, lay) {  // share of the level's outline points hidden behind a neighbour's box, seen from the pose
  const boxes = ctx.group.visible ? nbShells.list.filter(r => r.status === 'loaded' && r.bbox && !r.bbox.isEmpty()).map(r => r.bbox) : [];
  if (!isolateFloors && ctx.group.visible && lidar.group.visible) {
    for (const b of lidar.shown) {
      if (b.dist > 60 || lidar.hidden.has(b.id)) continue;
      const [x0, x1, z0, z1] = b.box;
      boxes.push(new THREE.Box3(new THREE.Vector3(x0, b.baseY, z0), new THREE.Vector3(x1, b.topY, z1)));
    }
  }
  const lv = browse.levels.get(focus);
  if (!boxes.length || !lv.outline || !lv.outline.length) return 0;
  const p = browsePose(focus, lay), y = lv.e + lay.off.get(focus) + 0.5;
  let n = 0;
  for (const [x, z] of lv.outline) {
    _bq.set(x, y, z);
    const d = _bq.distanceTo(p.eye);
    _br.origin.copy(p.eye); _br.direction.copy(_bq).sub(p.eye).normalize();
    if (boxes.some(b => !b.containsPoint(_bq) && _br.intersectBox(b, _bh) && _bh.distanceTo(p.eye) < d - 1)) n++;
  }
  return n / lv.outline.length;
}
function browseFocusLayout(focus) {
  browse.elev = null; browse.yaw = 0;
  if (focus == null) return browseLayout(null);
  let best = null;
  // Low floors can be behind tree crowns, which are absent from the building
  // boxes. Direct links can also arrive before the neighbours are indexed.
  const highView = floorElev.get(focus) <= 1 || !nbShells.done || lidar.status === 'loading';
  const elevations = !isolateFloors && highView
    ? [1.08, 1.23, 1.35] : [BROWSE.elevFocus, 0.76, 0.9, 1.08, 1.23];
  search: for (const yaw of [0, 0.7, -0.7, 1.4, -1.4, Math.PI]) {
    for (const e of elevations) {
      browse.elev = e; browse.yaw = yaw;
      const lay = browseLayout(focus), b = browseBlocked(focus, lay), clear = b <= BROWSE.blockedMax;
      if (!best || clear || b < best.b - 0.05) best = { e, yaw, lay, b };
      if (clear) break search;
    }
    if (best.b <= BROWSE.turnOver) break;  // rising is enough: turn only when a good part stays hidden (the boxes overstate it)
  }
  browse.elev = best.e; browse.yaw = best.yaw;
  return best.lay;
}
function browseGaps(lay) {  // metres between the top of each level's walls and the next slab (or the roof), for checks
  const L = browse.levels, o = {};
  floors.forEach((f, i) => {
    const lv = L.get(f), nx = floors[i + 1];
    o[f] = +(nx != null ? L.get(nx).slabLo + lay.off.get(nx) - lv.cut - lay.off.get(f) : lay.lid - lay.off.get(f)).toFixed(2);
  });
  return o;
}
function browseDir(elev, yaw = 0) {  // view direction from the target: the current compass direction of the camera (turned by yaw) at the given elevation
  const d = camera.position.clone().sub(controls.target);
  let hx = d.x, hz = d.z;
  if (hx * hx + hz * hz < 1e-6) { hx = aerialDir.x; hz = aerialDir.z; }
  const l = Math.hypot(hx, hz) || 1, c = Math.cos(yaw), sn = Math.sin(yaw), x = (hx * c - hz * sn) / l, z = (hx * sn + hz * c) / l;
  return new THREE.Vector3(x * Math.cos(elev), Math.sin(elev), z * Math.cos(elev));
}
function browsePose(focus, lay) {
  const pts = [], L = browse.levels;
  const add = f => {
    const b = L.get(f).box, o = lay.off.get(f);
    for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y + o, b.max.y + o]) for (const z of [b.min.z, b.max.z]) pts.push(new THREE.Vector3(x, y, z));
  };
  const addHull = f => {  // the level in focus: its footprint outline from the slab to the cut
    const lv = L.get(f), o = lay.off.get(f);
    if (!lv.hull || lv.hull.length < 3) return add(f);
    for (const [x, z] of lv.hull) for (const y of [lv.slabLo + o, lv.cut + o]) pts.push(new THREE.Vector3(x, y, z));
  };
  if (focus != null) addHull(focus); else for (const f of floors) if (floorOn.get(f) !== false) add(f);
  if (!pts.length) for (const f of floors) add(f);
  if (focus == null && lay.lid != null) {  // the whole stack with its facade bands and the lifted roof
    const y0 = L.get(floors[0]).slabLo + lay.off.get(floors[0]), y1 = Math.max(bbox0.max.y - L.get(floors[floors.length - 1]).wallTop, 0) + L.get(floors[floors.length - 1]).wallTop + lay.lid;
    for (const x of [bbox0.min.x, bbox0.max.x]) for (const y of [Math.max(y0, bbox0.min.y), y1]) for (const z of [bbox0.min.z, bbox0.max.z]) pts.push(new THREE.Vector3(x, y, z));
  }
  const bb = new THREE.Box3().setFromPoints(pts), c = bb.getCenter(new THREE.Vector3());
  if (focus != null) c.y = floorElev.get(focus) + lay.off.get(focus) + 1;
  const dir = focus == null ? browseDir(BROWSE.elevOverview) : browseDir(focusElev(), browse.yaw || 0), fov = 45;
  // fit into the part of the pane the bar does not cover (bottom; top on phones), then shift the view so it sits in that part
  const hud = $('browseHud'), ph = pane.clientHeight, pw = pane.clientWidth;
  let barPx = 0, atTop = false;
  if (hud && !hud.hidden && ph > 0) { const r = hud.getBoundingClientRect(), pr = pane.getBoundingClientRect(); atTop = r.top - pr.top < ph / 2; barPx = Math.min(r.height + 12, ph * 0.35); }
  // a level in focus also stays clear of the level list at the side (the whole stack may run behind it: it is seen from further away)
  const rail = $('browseRail');
  let railPx = 0, railLeft = false;
  if (focus != null && rail && !rail.hidden && pw > 0) {
    const r = rail.getBoundingClientRect(), pr = pane.getBoundingClientRect();
    railLeft = r.left - pr.left < pw / 2;
    railPx = Math.min((railLeft ? r.right - pr.left : pr.right - r.left) + 6, pw * 0.25);
  }
  const fh = ph > 0 ? (ph - barPx) / ph : 1, fovFit = 2 * Math.atan(Math.tan(fov * Math.PI / 360) * fh) * 180 / Math.PI;
  const eye = fitEye(dir, fovFit, pw > 0 && ph > barPx ? (pw - railPx) / (ph - barPx) : camera.aspect, focus == null ? 0.95 : BROWSE.fitFocus, pts, c);
  if (barPx || railPx) {
    const k = eye.distanceTo(c) * Math.tan(fov * Math.PI / 360) / Math.max(1, ph), wy = (atTop ? -1 : 1) * barPx * k, wx = (railLeft ? -1 : 1) * railPx * k;
    const fwd = c.clone().sub(eye).normalize(), right = fwd.clone().cross(new THREE.Vector3(0, 1, 0)).normalize(), up = right.clone().cross(fwd);
    eye.addScaledVector(up, -wy).addScaledVector(right, wx); c.addScaledVector(up, -wy).addScaledVector(right, wx);
  }
  return { eye, target: c, fov };
}
function browseAnimate(to, ms, done) {
  const L = browse.levels;
  const from = { off: new Map([...L].map(([f, lv]) => [f, lv.off])), dim: new Map([...L].map(([f, lv]) => [f, lv.dim])), shell: browse.shell, spread: browse.spread, lid: browse.lid, lidDim: browse.lidDim };
  browse.anim = { t0: performance.now(), ms: Math.max(0, ms || 0), from, to, done };
  if (!ms) browseTick(performance.now());
  schedule();
}
function browseTick() {
  let busy = false;
  const a = browse.anim;
  if (a) {
    const k = a.ms ? Math.min(1, (performance.now() - a.t0) / a.ms) : 1, e = easeIO(k), lerp = (x, y) => x + (y - x) * e;
    for (const [f, lv] of browse.levels) { lv.off = lerp(a.from.off.get(f), a.to.off.get(f)); lv.dim = lerp(a.from.dim.get(f), a.to.dim.get(f)); }
    if (a.to.shell != null) browse.shell = lerp(a.from.shell, a.to.shell);
    if (a.to.spread != null) browse.spread = lerp(a.from.spread, a.to.spread);
    if (a.to.lid != null) browse.lid = lerp(a.from.lid, a.to.lid);
    if (a.to.lidDim != null) browse.lidDim = lerp(a.from.lidDim, a.to.lidDim);
    browseApply();
    if (k >= 1) { browse.anim = null; if (a.done) a.done(); } else busy = true;
  }
  if (browse.touring && !browse.paused && tourTick()) busy = true;
  else if (browse.drift && browse.on && driftTick()) busy = true;
  return busy;
}
const _bT = new THREE.Matrix4();
function browseApply(force) {
  const L = browse.levels;
  if (!L) return;
  // Once the lowest slab clears the terrain, restore the ground under
  // partial storeys. The exterior footprint cut is restored on descent.
  if (browse.holeBox) {
    const bottom = L.get(floors[0]);
    if (bottom.slabLo + bottom.off > browse.siteTop) holeU.uHoleBox.value.set(0, 0, 0, 0);
    else holeU.uHoleBox.value.copy(browse.holeBox);
  }
  for (const [f, lv] of L) {
    lv.cutPlane.constant = lv.hiClosed + (lv.cut - lv.hiClosed) * browse.spread + lv.off;
    if (force || lv.appOff !== lv.off) {
      _bT.makeTranslation(0, lv.off, 0);
      for (const m of lv.movers) { m.o.matrix.multiplyMatrices(_bT, m.base); m.o.updateMatrixWorld(true); }
      if (routeGroup) for (const ln of routeGroup.children) if (ln.userData.floor === f) { ln.matrix.copy(_bT); ln.updateMatrixWorld(true); }
      lv.appOff = lv.off;
    }
    const ln = edgeLines.get(f);
    if (ln) {
      if (!lv.edgeMat) { lv.edgeMat = edgeMat.clone(); lv.edgeMat.clippingPlanes = [lv.cutPlane]; }  // fainter than usual (see browseApply): seen from further away, dense wall edges read as hatching
      ln.material = lv.edgeMat;
      ln.matrix.makeTranslation(0, lv.off, 0); ln.updateMatrixWorld(true);
    }
    const lx = edgeLines.get('x:' + f);
    if (lx) { lx.material = shellEdgeMat; lx.matrix.makeTranslation(0, lv.off, 0); lx.updateMatrixWorld(true); }
    if (force || lv.appDim !== lv.dim) {
      const k = lv.dim * BROWSE.dimMix;
      for (const c of lv.mats.values()) if (c.color) c.color.copy(c.userData.base).lerp(BROWSE.dimColor, k);
      lv.appDim = lv.dim;
    }
  }
  // storey bands: planes (the cut comes down from the next slab to the top of the walls as the stack opens), position, calmer colour
  const B = browse.bands;
  if (B) {
    B.root.visible = true;
    for (const s of B.slots) {
      const off = s.lid ? browse.lid : s.lv.off, dm = s.lid ? browse.lidDim : s.lv.dim;
      s.planes[0].constant = -(s.lo + off);
      s.planes[1].constant = s.hiClosed + (s.hiOpen - s.hiClosed) * browse.spread + off;
      s.uSlab.value = s.slabTop + off;
      if (force || s.appOff !== off) {
        _bT.makeTranslation(0, off, 0);
        for (const m of s.meshes) { m.matrix.multiplyMatrices(_bT, m.userData.base); m.matrixWorld.copy(m.matrix); }
        s.appOff = off;
      }
      if (force) { const on = s.lid || floorOn.get(s.f) !== false; for (const m of s.meshes) m.visible = on && bandShown(m.userData.rec); }
      if (force || s.appDim !== dm) {
        for (const c of s.mats.values()) if (c.color) c.color.copy(c.userData.base).lerp(BROWSE.bandDim, dm * BROWSE.bandDimMix);
        s.appDim = dm;
      }
    }
  }
  // surroundings calm down and sun shadows fade out over the first part of the opening (and back on close)
  const sh = browse.shell, OP = 0.85, solid = sh >= OP;
  if (gtao) gtao.blendIntensity = 1;
  const ck = 1 - sh;
  if (isolateFloors && (Math.abs(ck - calmK) > 1e-4 || force)) calmSurroundings(ck);
  for (const [f, lv] of L) if (lv.edgeMat) lv.edgeMat.opacity = BROWSE.edgeOpacity * (1 - 0.5 * lv.dim) * Math.min(1, ck / (1 - OP));
  // sun shadows fade out at the start (the open stack has none: levels move, the map would need a redraw every frame).
  // castShadow itself is left alone: toggling it recompiles every material (a visible hitch mid-animation)
  sun.shadow.intensity = solid ? (sh - OP) / (1 - OP) : 0;
  if (solid && sun.castShadow && browse.anim) shadowDirty();
  // the shell's own edge lines (drawn at their element's level) fade out early, while the bands are still nearly in place
  const ek = Math.max(0, Math.min(1, (sh - 0.55) / 0.45));
  shellEdgeMat.opacity = edgeMat.opacity * ek;
  for (const [k, ln] of edgeLines) if (typeof k === 'string' && k.startsWith('x:')) { ln.material = shellEdgeMat; ln.visible = rs.edges && ek > 0.004 && groupHasMeshes(ln); }
  if (hlBox && selectedId && elementMeshes.has(selectedId)) { hlBox.box.makeEmpty(); for (const m of elementMeshes.get(selectedId)) hlBox.box.expandByObject(m); }
}
function browseResetPlaced() {  // exact original matrices (no float residue from the last animation step)
  for (const lv of browse.levels.values()) {
    for (const m of lv.movers) { m.o.matrix.copy(m.base); m.o.updateMatrixWorld(true); }
    lv.off = lv.dim = lv.appOff = lv.appDim = 0;
    for (const c of lv.mats.values()) if (c.color) c.color.copy(c.userData.base);
  }
  for (const ln of edgeLines.values()) { ln.material = edgeMat; ln.matrix.identity(); ln.updateMatrixWorld(true); }
  if (routeGroup) for (const ln of routeGroup.children) { ln.matrix.identity(); ln.updateMatrixWorld(true); }
}
function setCamPose(p) {
  tween = null;
  camera.position.copy(p.eye ?? p.pos); controls.target.copy(p.target); camera.fov = p.fov; camera.updateProjectionMatrix(); controls.update(); requestRender();
}
function enterBrowse(opts = {}) {
  if (campusMode || !floors.length) return false;
  if (browse.on) { if (opts.level !== undefined) focusLevel(opts.level); return { level: browse.level }; }
  if (browse.closing) browseFinish(true);
  const rs0 = browse.resume; browse.resume = null;
  const saved0 = opts.saved || (rs0 && rs0.saved) || null;
  if (walk.active || plan.on) { browse.hold++; if (walk.active) exitWalk(); if (plan.on) exitPlan(); browse.hold--; }
  browseInit();
  browse.holeBox = !isolateFloors && holeActive() ? holeU.uHoleBox.value.clone() : null;
  const home = browseHome();
  clearSelection();
  if (browse.touring) stopTour();
  creep = null; tween = null;
  browse.saved = saved0 || { pos: camera.position.clone(), target: controls.target.clone(), fov: camera.fov, floorOn: new Map(floorOn), shellOn,
    section: $('sectionOn').checked, fitName, userMoved };
  for (const g of floors) floorOn.set(g, true);
  if ($('sectionOn').checked) { $('sectionOn').checked = false; setSection(); }
  $('sectionOn').disabled = true; $('sectionY').disabled = true; if (shellBox) shellBox.disabled = true;
  browse.on = true; browse.active = true; browse.closing = false; browse.camTaken = false; browse.shell = 1; browse.spread = 0; browse.lid = 0; browse.lidDim = 0;
  for (const lv of browse.levels.values()) { lv.off = lv.dim = 0; lv.appOff = lv.appDim = -1; }
  browseSwapIn();
  bandsBuild();
  document.body.classList.add('browsing'); document.body.classList.remove('panel-open', 'browse-closing');
  insideRail(true);  // before the pose below: it fits the pane as it will be
  $('browseHud').hidden = false; $('browseRail').hidden = false; $('browseLabels').hidden = false;
  applyVisibility();  // all levels, stairs / lifts, surroundings; the shell as bands; edges (offsets follow in rebuildEdges)
  browseApply(true);
  const lvl = opts.level === undefined ? home : opts.level == null || opts.level === true ? null : normLevel(opts.level);
  browse.level = lvl; browse.handMoved = false;
  controls.dampingFactor = BROWSE.damping;  // a longer, gentler glide after a drag
  browse.drift = opts.instant || opts.noDrift || reducedMotion() ? null : { t0: performance.now(), last: null };
  browseHint(true);
  const lay = browseFocusLayout(lvl), ms = opts.instant ? 0 : (opts.ms ?? BROWSE.openMs);
  const pose = browsePose(lvl, lay);
  browseAnimate({ ...lay, shell: BROWSE.ghost, spread: 1 }, ms, () => { applyVisibility(); syncBrowseUi(); });
  browse.gaps = browseGaps(lay);
  if (ms) flyTo(pose.eye, pose.target, pose.fov, ms); else setCamPose(pose);
  syncBrowseUi();
  return { level: lvl, ms };
}
function exitBrowse(opts = {}) {
  if (!browse.active) return false;
  if (browse.touring) stopTour();
  if (opts.instant) { browseFinish(!!opts.keepCamera); if (opts.then) opts.then(); return true; }
  if (browse.closing) return true;
  clearSelection();
  browse.on = false; browse.closing = true; browse.camTaken = false; browse.drift = null;
  browsePop(null);
  insideRail(false);  // the panel comes back as the view closes, so the camera returns to the pose saved at today's width
  document.body.classList.add('browse-closing');  // bar, level list and labels fade at once; the stack closes under them
  const ms = opts.ms ?? BROWSE.closeMs, zero = new Map(floors.map(f => [f, 0]));
  browse.anim = null;
  browseAnimate({ off: zero, dim: zero, shell: 1, spread: 0, lid: 0, lidDim: 0 }, ms, () => { browseFinish(browse.camTaken); if (opts.then) opts.then(); });
  const s = browse.saved;
  flyTo(s.pos, s.target, s.fov, ms);
  syncBrowseUi();
  return true;
}
function browseFinish(keepCamera) {
  const s = browse.saved;
  browse.anim = null;
  clearSelection();
  browseResetPlaced();
  if (browse.holeBox) { holeU.uHoleBox.value.copy(browse.holeBox); browse.holeBox = null; }
  browseSwapOut();
  bandsDispose();
  calmSurroundings(false);
  browse.on = false; browse.active = false; browse.closing = false; browse.level = null; browse.saved = null; browse.shell = 1; browse.spread = 0;
  browse.drift = null; controls.dampingFactor = DAMPING; FOG.near = FOG0.near; FOG.far = FOG0.far;
  browseHint(false, true); browsePop(null);
  if (s) {
    for (const [g, on] of s.floorOn) floorOn.set(g, on);
    shellOn = s.shellOn;
  }
  $('sectionOn').disabled = false; if (shellBox) shellBox.disabled = false;
  if (s && s.section) { $('sectionOn').checked = true; setSection(); }
  sun.castShadow = rs.shadows && !plan.on; sun.shadow.intensity = 1; shadowDirty(); if (gtao) gtao.blendIntensity = 1;
  document.body.classList.remove('browsing', 'browse-closing');
  insideRail(false);
  $('browseHud').hidden = true; $('browseRail').hidden = true; $('browseLabels').hidden = true;
  applyVisibility();
  if (s && !keepCamera) { setCamPose(s); fitName = s.fitName; userMoved = s.userMoved; }
  syncBrowseUi();
  requestRender();
}
function focusLevel(f, opts = {}) {
  if (!browse.on) return false;
  const lvl = f == null || f === 'all' ? null : normLevel(f);
  if (f != null && f !== 'all' && lvl == null) return false;
  if (!opts.fromTour && browse.touring) stopTour();
  browse.level = lvl;
  const ms = opts.instant ? 0 : (opts.ms ?? BROWSE.focusMs);
  const lay = browseFocusLayout(lvl), pose = browsePose(lvl, lay);
  browse.gaps = browseGaps(lay);
  browseAnimate({ ...lay, shell: browse.anim && browse.anim.to.shell != null ? browse.anim.to.shell : browse.shell, spread: 1 }, ms);
  if (ms) flyTo(pose.eye, pose.target, pose.fov, ms); else setCamPose(pose);
  syncBrowseUi();
  return { level: lvl };
}
function stepLevel(dir) {
  if (!browse.on) return false;
  const vis = floors.filter(f => floorOn.get(f) !== false);
  if (!vis.length) return false;
  const i = vis.indexOf(browse.level);
  const next = i < 0 ? (dir > 0 ? vis[0] : vis[vis.length - 1]) : vis[i + dir];
  if (next == null) return false;
  return focusLevel(next);
}
function browseDetour(f) {  // plan / walk asked for while the stack is open: close it at once (camera stays), open it again when they end
  if (!browse.active) return;
  const r = { level: f != null ? normLevel(f) : browse.level, saved: browse.saved };
  if (browse.touring) stopTour();
  browseFinish(true);
  browse.resume = r;
}
function browseResume() {
  if (browse.hold || !browse.resume || walk.active || plan.on) return;
  const r = browse.resume;
  browse.resume = null;
  enterBrowse({ saved: r.saved, level: r.level, ms: BROWSE.resumeMs });
}
function browseHome() {  // the level Look inside opens on: the soloed level, else the entrance level (nearest to ground level)
  const on = floors.filter(f => floorOn.get(f) !== false);
  if (on.length === 1) return on[0];
  let best = null;
  for (const f of floors) if (best == null || Math.abs(floorElev.get(f)) < Math.abs(floorElev.get(best))) best = f;
  return best;
}
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function driftTick() {  // a slow orbit after opening, until the first input (or after BROWSE.driftMs); paused while a flight runs
  const D = browse.drift, now = performance.now();
  if (now - D.t0 > BROWSE.driftMs) { browse.drift = null; return false; }
  const dt = D.last == null ? 0 : Math.min(100, now - D.last);
  D.last = now;
  if (tween || browse.anim) return true;
  const ease = Math.min(1, (now - D.t0) / 4000);  // starts from rest
  _tv.copy(camera.position).sub(controls.target).applyAxisAngle(_up, BROWSE.driftRate * ease * dt / 1000);
  camera.position.copy(controls.target).add(_tv);
  controls.update();
  return true;
}
function stopDrift() { browse.drift = null; }
// Only the optional isolated view fades the surroundings.
const _fogBox = new THREE.Box3();
function browseFog() {
  if (scene.fog !== FOG) return;
  const k = Math.max(0, Math.min(1, 1 - browse.shell)), lv = browse.level != null && browse.levels && browse.levels.get(browse.level);
  _fogBox.copy(lv ? lv.box : bbox0);
  const R = 0.5 * Math.hypot(_fogBox.max.x - _fogBox.min.x, _fogBox.max.z - _fogBox.min.z), d = camera.position.distanceTo(controls.target);
  const near = d + 0.6 * R, far = near + Math.max(50, R + 0.5 * d);
  FOG.near = FOG0.near + (near - FOG0.near) * k; FOG.far = FOG0.far + (far - FOG0.far) * k;
}
const coarse = matchMedia('(pointer: coarse)').matches;
function browseHint(show, now) {  // one line shown on the first opening of the page, gone after the first drag (also under "?")
  const el = $('browseHint');
  clearTimeout(browse.hintT);
  if (show) {
    if (browse.hintShown) return;
    browse.hintShown = true;
    el.textContent = coarse ? 'Drag to look around · pinch to zoom · double-tap a room' : 'Drag to look around · scroll to zoom · double-click a room to go close';
    el.hidden = false; el.classList.remove('gone');
    browse.hintT = setTimeout(() => browseHint(false), 12000);
    return;
  }
  if (el.hidden) return;
  if (now) { el.hidden = true; return; }
  el.classList.add('gone');
  browse.hintT = setTimeout(() => { el.hidden = true; }, 750);
}
function browsePop(id) {  // the "i" (how the view is drawn, model provenance) and "?" (controls) pop-ups; one at a time
  for (const [pop, btn] of [['bhInfoPop', 'bhInfo'], ['bhHelpPop', 'bhHelp']]) {
    const open = pop === id && $(pop).hidden;
    $(pop).hidden = !open; $(btn).classList.toggle('on', open); $(btn).setAttribute('aria-expanded', String(open));
  }
}
// double-click / double-tap: fly in close to the room under the pointer (it is selected by the first click), looking down into it
function browseRoomAt(cx, cy) {  // id of the interior element under the pointer (cut-away parts and modelled neighbours block nothing / everything)
  const r = canvas.getBoundingClientRect();
  mouse.set((cx - r.left) / r.width * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const pool = records.filter(x => x.mesh.visible && !x.ext).map(x => x.mesh);
  if (ctx.group.visible) nbShells.group.traverse(o => { if (o.isMesh) pool.push(o); });
  const hits = ray.intersectObjects(pool, false).filter(hh => !browseCutAway(hh)), hit = preferRoom(hits, hits[0]);
  if (!hit || hit.object.userData.neighbourShell || buildingOfHit(hit)) return null;
  return idOf(hit.object) || null;
}
function preferRoom(hits, hit) {  // look inside: a room slab lying (almost) on a larger unnumbered space or corridor slab wins over it
  if (!browse.active || !hit) return hit;
  const el = elements[idOf(hit.object)];
  if (!el || (el.class !== 'space' && el.class !== 'circulation')) return hit;
  const r = hits.find(hh => hh.distance - hit.distance < 0.35 && hh.object !== hit.object && (elements[idOf(hh.object)] || {}).class === 'room');
  return r || hit;
}
function browseDive(cx, cy) {
  if (!browse.on || plan.on || walk.active) return false;
  const id = browseRoomAt(cx, cy) || (selectedId && elements[selectedId] && elements[selectedId].floor === browse.level ? selectedId : null);
  if (!id || !elementMeshes.has(id)) return false;
  const bb = new THREE.Box3();
  for (const m of elementMeshes.get(id)) bb.expandByObject(m);
  const c = bb.getCenter(new THREE.Vector3()), sz = bb.getSize(new THREE.Vector3());
  c.y = bb.min.y + 0.4;
  const narrow = Math.max(1, 0.9 / (camera.aspect || 1)), dist = Math.min(90, Math.max(14, Math.hypot(sz.x, sz.z) * 2.1) * narrow), dir = browseDir(BROWSE.diveElev);  // a tall phone view needs more distance for the same width
  stopDrift();
  flyTo(c.clone().addScaledVector(dir, dist), c, camera.fov, BROWSE.diveMs);
  return true;
}

// tour: every level in turn, bottom to top, with a slow orbit; ends on the whole building. Any input stops it.
function startTour() {
  if (campusMode) return false;
  if (!browse.on) enterBrowse({ ms: 1400, level: null, noDrift: true });
  browse.touring = true; browse.paused = false; browse.drift = null;
  browse.tour = { i: -1, clock: 0, last: null, until: 0, end: false };
  tourNext();
  syncBrowseUi();
  schedule();
  return true;
}
function tourNext() {
  const T = browse.tour, ms = BROWSE.tourMoveMs;
  T.i++;
  const vis = floors.filter(f => floorOn.get(f) !== false);
  if (T.i >= vis.length) { T.end = true; focusLevel(null, { fromTour: true, ms }); T.until = T.clock + ms + 300; return; }
  focusLevel(vis[T.i], { fromTour: true, ms });
  T.until = T.clock + ms + BROWSE.tourDwellMs;
}
const _tv = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
function tourTick() {
  const T = browse.tour;
  if (!T) return false;
  const now = performance.now(), dt = T.last == null ? 0 : Math.min(100, now - T.last);
  T.last = now;
  T.clock += dt;
  if (!tween && dt) {  // slow orbit around the target
    _tv.copy(camera.position).sub(controls.target).applyAxisAngle(_up, BROWSE.tourOrbit * dt / 1000);
    camera.position.copy(controls.target).add(_tv);
    controls.update();
  }
  if (T.clock >= T.until) { if (T.end) { stopTour(); return false; } tourNext(); }
  syncTourText();
  return true;
}
function stopTour() {
  if (!browse.touring) return false;
  browse.touring = false; browse.paused = false; browse.tour = null;
  syncBrowseUi();
  return true;
}
function pauseTour(p) {
  if (!browse.touring) return false;
  browse.paused = p ?? !browse.paused;
  if (!browse.paused && browse.tour) { browse.tour.last = null; schedule(); }
  syncBrowseUi();
  return browse.paused;
}

// UI: one slim bar (level, room count, icon buttons; "i" and "?" pop-ups), a level strip on the right edge of the pane (tap, drag along it,
// wheel), level names next to the plates in the whole-building view, a room's name on hover
const levelSummary = f => {
  const lv = browse.levels && browse.levels.get(f);
  if (!lv) return '';
  return [`${lv.rooms} room${lv.rooms === 1 ? '' : 's'}`, lv.spaces ? `${lv.spaces} other space${lv.spaces === 1 ? '' : 's'}` : null,
    lv.stairs ? `${lv.stairs} stair${lv.stairs === 1 ? '' : 's'}` : null, lv.lifts ? `${lv.lifts} lift${lv.lifts === 1 ? '' : 's'}` : null,
    'floor ' + fmtM(floorElev.get(f))].filter(Boolean).join(' · ');
};
function browseBuildUi() {
  const rail = $('browseRail'), box = $('browseLabels');
  rail.replaceChildren(h('button', { class: 'rl all', type: 'button', 'data-level': '', text: 'All', title: 'All levels (Home)', 'aria-label': 'All levels' }));
  for (const f of [...floors].reverse()) {
    const lv = browse.levels.get(f);
    lv.chip = h('button', { class: 'rl', type: 'button', 'data-level': f, text: f, title: levelName(f) + ' · ' + levelSummary(f), 'aria-label': levelName(f) });
    rail.append(lv.chip);
    lv.label = h('div', { class: 'lvlabel', 'data-level': f, title: 'Bring ' + levelName(f) + ' into focus' }, h('b', { text: f }));
    lv.label.addEventListener('click', ev => { ev.stopPropagation(); focusLevel(f); });
    box.append(lv.label);
  }
  // the list: click = focus; drag along it = sweep through the levels; wheel over it = one level per notch
  let drag = null, acc = 0;
  const levelAt = (x, y) => { const el = document.elementFromPoint(x, y); const c = el && el.closest && el.closest('.rl'); return c ? (c.dataset.level || null) : undefined; };
  rail.addEventListener('pointerdown', e => {
    const lv = levelAt(e.clientX, e.clientY);
    if (lv === undefined) return;
    drag = { id: e.pointerId, lv };
    try { rail.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer */ }
    e.preventDefault();
    stopDrift(); browsePop(null);
    if (lv !== browse.level) focusLevel(lv);
  });
  rail.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId) return;
    const lv = levelAt(e.clientX, e.clientY);
    if (lv !== undefined && lv !== drag.lv) { drag.lv = lv; focusLevel(lv); }
  });
  const endDrag = e => { if (drag && drag.id === e.pointerId) drag = null; };
  rail.addEventListener('pointerup', endDrag); rail.addEventListener('pointercancel', endDrag);
  rail.addEventListener('wheel', e => {
    e.preventDefault();
    acc += (e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 16 : 1);
    if (Math.abs(acc) >= 40) { stepLevel(acc < 0 ? 1 : -1); acc = 0; }
  }, { passive: false });
}
const levelName = f => 'Level ' + (/^L\d+$/.test(f) ? f.slice(1) : f);
function syncTourText() {
  const lvl = browse.level, L = browse.levels || new Map(), lv = lvl != null && L.get(lvl);
  const total = [...L.values()].reduce((s, x) => s + x.rooms, 0);
  $('bhLevel').textContent = lv ? levelName(lvl) : 'All levels';
  $('bhSum').textContent = lv ? `${lv.rooms} room${lv.rooms === 1 ? '' : 's'}` : `${total} rooms`;
  $('bhFacts').textContent = lv ? levelName(lvl) + ' · ' + levelSummary(lvl) : `${entry.name} · ${floors.length} levels · ${total} rooms`;
  $('browseHud').querySelector('.bh-title').title = $('bhFacts').textContent;
}
function browseHelp() {  // the "?" list: every control of the view
  const t = coarse;
  const rows = [
    [t ? 'One finger' : 'Drag', 'look around (the view glides on)'],
    [t ? 'Two fingers' : 'Scroll', t ? 'pinch to zoom, drag to move' : 'zoom towards the pointer · right-drag or two fingers: move'],
    [t ? 'Tap a room' : 'Click a room', 'details · on another level: bring it into focus'],
    [t ? 'Double-tap' : 'Double-click', 'fly in close to the room'],
    ['Level strip', 'tap or drag along it · All: whole building'],
  ];
  if (!t) rows.push(['Keys', '↑ ↓ or PgUp / PgDn: level · Shift + scroll: level · Home: all levels · Alt: fine · Esc: close']);
  $('bhHelpList').replaceChildren(...rows.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })]));
}
function syncBrowseUi() {
  const b = $('browseBtn');
  if (b) { b.textContent = browse.on ? 'Close look inside' : 'Look inside'; b.classList.toggle('on', browse.on); }
  if (!browse.levels) return;
  syncTourText();
  const tb = $('bhTour');
  tb.classList.toggle('on', browse.touring); tb.setAttribute('aria-pressed', String(browse.touring));
  tb.querySelector('.t').textContent = browse.touring ? 'Stop' : 'Tour';
  tb.setAttribute('aria-label', browse.touring ? 'Stop tour' : 'Tour'); tb.title = browse.touring ? 'Stop the tour' : 'Tour: every level in turn with a slow orbit; any input stops it';
  const pb = $('bhPause');
  pb.hidden = !browse.touring; pb.classList.toggle('paused', browse.paused);
  pb.setAttribute('aria-label', browse.paused ? 'Resume tour' : 'Pause tour'); pb.title = browse.paused ? 'Resume tour' : 'Pause tour';
  // honesty: how the view is drawn and where the model comes from, always one tap away under "i" (the top status chip carries it too)
  $('bhNote').textContent = 'Levels spread apart and cut for viewing, nearby buildings lowered · plan-derived model, not surveyed · ' + heightsText();
  for (const [f, lv] of browse.levels) {
    lv.chip.classList.toggle('on', f === browse.level);
    lv.label.classList.toggle('on', f === browse.level);
    lv.chip.disabled = floorOn.get(f) === false;
  }
  $('browseRail').querySelector('.rl.all').classList.toggle('on', browse.level == null);
  requestRender();
}
const _bl = new THREE.Vector3();
function placeBrowseLabels() {
  const L = browse.levels;
  if (!L) return;
  const w = pane.clientWidth, hh = pane.clientHeight, items = [];
  // keep clear of the level list: on its right when it sits at the left (desktop), on its left when it sits at the right (phones)
  let minL = 4, maxR = w - 4;
  if (!$('browseRail').hidden) {
    const rr = $('browseRail').getBoundingClientRect(), pl = pane.getBoundingClientRect().left;
    if (rr.left - pl < w / 2) minL = rr.right - pl + 6; else maxR = rr.left - pl - 6;
  }
  const show = browse.spread > 0.45 && !plan.on && !walk.active && browse.level == null;  // with a level in focus the bar names it
  for (const [f, lv] of L) {
    const el = lv.label;
    if (!show || floorOn.get(f) === false) { el.style.display = 'none'; continue; }
    const b = lv.box, y = floorElev.get(f) + lv.off + 0.3;
    let best = null;
    for (const x of [b.min.x, b.max.x]) for (const z of [b.min.z, b.max.z]) {
      _bl.set(x, y, z).project(camera);
      if (_bl.z >= 1) continue;
      const sx = (_bl.x + 1) / 2 * w, sy = (1 - _bl.y) / 2 * hh;
      if (!best || sx < best[0]) best = [sx, sy];
    }
    if (!best || best[1] < -20 || best[1] > hh + 20) { el.style.display = 'none'; continue; }
    el.style.display = '';
    items.push({ el, x: best[0], y: best[1], bw: el.offsetWidth || 60, bh: el.offsetHeight || 18, i: floors.indexOf(f) });
  }
  items.sort((a, b) => a.i - b.i);  // lowest level first; a label that would overlap the one below moves up (so they stay in level order)
  let lastTop = Infinity;
  for (const it of items) {
    let top = Math.min(it.y - it.bh / 2, lastTop - it.bh - 3);
    lastTop = top;
    const left = Math.max(minL, Math.min(maxR - it.bw, it.x - it.bw - 8));
    it.el.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
    it.el.style.visibility = top < 2 ? 'hidden' : '';
  }
}
$('browseBtn').addEventListener('click', () => { if (browse.on) exitBrowse(); else enterBrowse(); });
browseHelp();
$('bhInfo').addEventListener('click', () => browsePop('bhInfoPop'));
$('bhHelp').addEventListener('click', () => browsePop('bhHelpPop'));
$('bhTour').addEventListener('click', () => { if (browse.touring) stopTour(); else startTour(); });
$('bhPause').addEventListener('click', () => pauseTour());
$('bhPlan').addEventListener('click', () => enterPlan(browse.level ?? undefined));
$('bhWalk').addEventListener('click', () => enterWalk(browse.level ?? undefined));
$('bhExit').addEventListener('click', () => exitBrowse());
// keys (capture, so Escape is seen before the selection handler): arrows / PgUp / PgDn step levels, Home = whole building, Esc stops the
// tour, else clears a selection (the usual handler), else closes the view
addEventListener('keydown', e => {
  if (!browse.active || plan.on || walk.active) return;
  if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key !== 'Shift') stopDrift();
  if (e.key === 'Escape') {
    if (browse.touring) { stopTour(); e.stopImmediatePropagation(); return; }
    if (!$('bhInfoPop').hidden || !$('bhHelpPop').hidden) { browsePop(null); e.stopImmediatePropagation(); return; }
    if (document.body.classList.contains('inside-panel') && !selectedId) { setInsidePanel(false); e.stopImmediatePropagation(); return; }
    if (!selectedId && browse.on) exitBrowse();
    return;
  }
  if (!browse.on) return;
  const up = e.code === 'ArrowUp' || e.code === 'PageUp', dn = e.code === 'ArrowDown' || e.code === 'PageDown';
  if (up || dn) { e.preventDefault(); stepLevel(up ? 1 : -1); }
  else if (e.code === 'Home') { e.preventDefault(); focusLevel(null); }
  else if (browse.touring && e.key !== 'Shift') stopTour();
}, true);
// input on the view stops the tour and takes the camera from a running flight; Shift + wheel over the view steps levels
pane.addEventListener('pointerdown', e => {
  if (!browse.active) return;
  if (!e.target.closest('#browseHud')) { if (browse.touring) stopTour(); browsePop(null); }
  stopDrift();
}, true);
pane.addEventListener('wheel', e => {
  if (!browse.on || plan.on || walk.active) return;
  stopDrift();
  if (browse.touring && e.target === canvas) stopTour();
  if (e.shiftKey && e.target === canvas) {
    e.preventDefault(); e.stopPropagation();
    const d = (e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 16 : 1);
    browse.wheelAcc = (browse.wheelAcc || 0) + d;
    if (Math.abs(browse.wheelAcc) >= 40) { stepLevel(browse.wheelAcc < 0 ? 1 : -1); browse.wheelAcc = 0; }
  }
}, { capture: true, passive: false });
controls.addEventListener('start', () => {
  if (!browse.active) return;
  stopDrift(); browseHint(false); browse.handMoved = true;
  if (tween) tween = null;
  if (browse.closing) browse.camTaken = true;
  if (browse.touring) stopTour();
});

let bTap = null, bLastTap = null;
canvas.addEventListener('pointerdown', e => { bTap = e.isPrimary ? { x: e.clientX, y: e.clientY, t: performance.now() } : null; });
canvas.addEventListener('pointerup', e => {
  const d = bTap; bTap = null;
  if (!browse.on || plan.on || walk.active || !d || !e.isPrimary) return;
  const now = performance.now();
  if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 || now - d.t > 450) { bLastTap = null; return; }
  if (bLastTap && now - bLastTap.t < 420 && Math.hypot(e.clientX - bLastTap.x, e.clientY - bLastTap.y) < 30) { bLastTap = null; if (browseDive(e.clientX, e.clientY)) browse.diveT = now; }
  else bLastTap = { t: now, x: e.clientX, y: e.clientY };
});

// ---- buildings as objects: campus view, modelled neighbours, switching ------------------------------------------
// Every registry building other than this page's own model is a view-only shell (loadNeighbourShells). Clicking / tapping one
// selects it as a building (tint + card with "Open this building"); hover (desktop only) tints it lightly and names it. In the
// campus view (?view=campus) the anchor's own shell is treated the same way and each building carries a name label.
const canHover = matchMedia('(hover: hover) and (pointer: fine)').matches;
const regById = new Map(registry.buildings.map(b => [b.id, b]));
let campusInfo = null;  // campus.json (tools/campus_summary.py): floors, rooms, heights wording per plan building
const campusInfoP = fetchJson(new URL('campus.json', registryUrl), true).then(d => { campusInfo = d; refreshCards(); return d; }).catch(() => null);
const infoOf = id => (campusInfo && campusInfo.buildings || []).find(b => b.id === id) || null;
const shellRec = id => nbShells.list.find(s => s.id === id && s.status === 'loaded');
function buildingOfHit(hit) {
  for (let o = hit.object; o; o = o.parent) if (o.userData && o.userData.neighbourShell) return o.userData.neighbourShell;
  return campusMode ? entry.id : null;
}
function buildingMeshes(id) {
  if (campusMode && id === entry.id) return records.map(r => r.mesh);
  const r = shellRec(id);
  return r ? r.meshList : [];
}
function buildingBox(id) {  // world box of a building as drawn here (null when it is not in the scene)
  if (campusMode && id === entry.id) return bbox0.clone();
  if (!campusMode && id === entry.id) return bbox0.clone();
  const r = shellRec(id);
  return r ? r.bbox.clone() : null;
}
// tint: hover = faint cyan, selected = warm gold (emissive on a per-material clone; originals restored on clear)
const TINT = { hover: [0x22d3ee, 0.16], sel: [0xfdb515, 0.32] };
const tintClones = new Map(), tintOrig = new Map();
function tintMat(m, kind) {
  const key = m.uuid + kind;
  if (!tintClones.has(key)) {
    const c = m.clone();
    if (c.emissive) { c.emissive = new THREE.Color(TINT[kind][0]); c.emissiveIntensity = TINT[kind][1]; } else c.color = c.color.clone().lerp(new THREE.Color(TINT[kind][0]), 0.3);
    tintClones.set(key, c);
  }
  return tintClones.get(key);
}
function applyTints() {
  for (const [mesh, m] of tintOrig) mesh.material = m;
  tintOrig.clear();
  const want = [];
  if (bsel.hover && bsel.hover !== bsel.id) want.push([bsel.hover, 'hover']);
  if (bsel.id) want.push([bsel.id, 'sel']);
  for (const [id, kind] of want) for (const mesh of buildingMeshes(id)) {
    tintOrig.set(mesh, mesh.material);
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(x => tintMat(x, kind)) : tintMat(mesh.material, kind);
  }
  for (const el of document.querySelectorAll('.blabel')) { el.classList.toggle('sel', el.dataset.id === bsel.id); el.classList.toggle('hover', el.dataset.id === bsel.hover); }
  for (const el of document.querySelectorAll('.campus-row')) el.classList.toggle('sel', el.dataset.id === bsel.id);
  requestRender();
}
function cardFacts(id) {  // [summary line, provenance notes]: the line is always shown, the notes sit behind "About this model"
  const b = regById.get(id), inf = infoOf(id), notes = [];
  let line;
  if (b.external) {
    line = b.kind || 'BIM twin';
    if (b.note) notes.push(b.note);
    const r = nbShells.list.find(s => s.id === id);
    notes.push('Exterior here: ' + (b.placementNote || 'placement approximate') + (r && r.status !== 'loaded' ? ' (not loaded: ' + r.status + ')' : ''));
  } else {
    line = inf ? `${inf.floorCount} floors · ${inf.rooms} rooms` : 'plan-derived model';
    if(inf) {
      line+=' · '+inf.elements.toLocaleString('en-US')+' elements';
      notes.push('Drawings: '+inf.drawingYears.join(', '));
    }
    notes.push(inf ? `${inf.status}; ${inf.heights}` : 'plan-derived model, not surveyed');
  }
  return [line, notes];
}
// A card that already shows the same thing is updated in place (viewer-ui.js): its folds, focus and running clicks stay.
function setCard(kind, id, nodes) {
  const card = $('right'), same = card.classList.contains('show') && card.dataset[kind] === id;
  if (same) updateChildren(card, nodes); else card.replaceChildren(...nodes.filter(Boolean));
  delete card.dataset.building; delete card.dataset.energy;
  card.dataset[kind] = id;
  card.classList.add('show');
}
function openButtons(b) {  // what the building opens: its own page here; Grimes has two (the scan walk and the element viewer), each named for what it is
  const btn = (text, onclick) => h('button', { class: 'open-btn', type: 'button', text, onclick });
  if (!b.external) return [btn('Open', () => openBuilding(b.id))];
  return [b.viewerUrl ? btn(b.viewerLabel || 'Open its viewer', () => openBuilding(b.id)) : null,
    b.elementViewerUrl ? btn(b.elementViewerLabel || 'Open the element viewer', () => go(new URL(b.elementViewerUrl, registryUrl).href)) : null].filter(Boolean);
}
function showBuildingCard(id) {
  const b = regById.get(id), [line, notes] = cardFacts(id);
  const source = b.external ? b.placementNote : infoOf(id)?.heights || 'Plan-derived · heights unverified';
  const energy = energyBlockFor && energyBlockFor(id);
  if (noteBuilding) noteBuilding({ reg: id });
  const more = h('details', { class: 'bcard-more' }, h('summary', { text: 'About this model' }));
  for (const t of notes) more.append(h('div', { class: 'bcard-note', text: t }));
  setCard('building', id, [
    h('div', { class: 'chdr' }, h('div', { class: 'bcard-name', text: b.name }), h('button', { type: 'button', title: 'Close (Esc)', 'aria-label': 'Close', text: '✕', onclick: () => clearBuilding() })),
    h('div', { class: 'bcard-line', text: line }), ...openButtons(b),
    source ? h('div', { class: 'v2source', text: source }) : null, energy, more]);
}
function refreshCards() {
  if (bsel.id && $('right').dataset.building === bsel.id) showBuildingCard(bsel.id);
  for (const [id, L] of labels) { const inf = infoOf(id), sm = L.el.querySelector('small'); if (inf && sm && !regById.get(id).external) sm.textContent = inf.floorCount + ' floors'; }
  renderCampusList();
}
function selectBuilding(id, opts = {}) {
  if (!regById.has(id)) return false;
  if (selectedId) clearSelection();
  bsel.id = id;
  applyTints();
  showBuildingCard(id);
  if (opts.fly) flyToBuilding(id);
  prefetchSoon(id);
  return true;
}
// Campus view, desktop: a plan building whose card stays open for a moment is likely to be opened next, so its files go into the HTTP
// cache in the background (as the Grimes walk fetches the next cells while one builds): one building at a time, not on phones or with
// Save-Data, not while the lidar buildings still load. Opening it then reuses that download (enterFromCampus). (prefetched: declared above)
function prefetchSoon(id) {
  const b = regById.get(id);
  if (!campusMode || isPhone || !b || b.external || prefetched.has(id) || (navigator.connection && navigator.connection.saveData)) return;
  setTimeout(() => {
    if (bsel.id !== id || prefetched.has(id) || entering.id || [...prefetched.values()].some(st => !st.done)) return;
    if (['loading', 'not started'].includes(lidar.status)) return;
    prefetched.set(id, prefetchBuilding(b));
  }, 1200);
}
function clearBuilding() {
  bsel.id = null;
  delete $('right').dataset.building;
  $('right').classList.remove('show');
  applyTints();
}
function flyToBuilding(id) {
  const bb = buildingBox(id);
  if (!bb) return false;
  const c = bb.getCenter(new THREE.Vector3()), s = bb.getSize(new THREE.Vector3());
  const dir = camera.position.clone().sub(controls.target);
  dir.y = Math.max(dir.y, 0.9 * Math.hypot(dir.x, dir.z));
  dir.normalize();
  flyTo(c.clone().addScaledVector(dir, Math.max(60, 1.9 * Math.max(s.x, s.z))), c);
  return true;
}
// hover (desktop): throttled ray against the shells (and the own building, which can hide a shell behind it)
const tip = $('hoverTip');
let hoverPending = null, lidarHover = null, roomHover = null;  // roomHover: room named in the tip while looking inside
// lidarHover: OSM id of the lidar building named in the tip (no tint, no selection)
function hoverAt(cx, cy) {
  if (walk.active || plan.on) return null;
  const r = canvas.getBoundingClientRect();
  mouse.set((cx - r.left) / r.width * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  if (browse.on) {  // look inside: a room under the pointer is named (labels are not drawn on the plates)
    const id = browseRoomAt(cx, cy), el = id && elements[id], txt = el && roomLabel(el);
    if (txt) {
      setHover(null);
      tip.replaceChildren(txt, h('small', { text: levelName(el.floor) }));
      tip.style.left = (cx - r.left + 14) + 'px'; tip.style.top = (cy - r.top + 12) + 'px';
      tip.hidden = false; canvas.style.cursor = 'pointer';
      lidarHover = null; roomHover = id;
      return null;
    }
  }
  roomHover = null;
  const pool = [];
  if (ctx.group.visible) nbShells.group.traverse(o => { if (o.isMesh) pool.push(o); });
  for (const rr of records) if (rr.mesh.visible && (rr.ext || campusMode)) pool.push(rr.mesh);
  if (ctx.group.visible && lidar.group.visible && !browse.active) for (const m of [...lidar.meshes, ...lm.meshes]) pool.push(m);  // lidar buildings, landmarks: name only, and they hide what is behind them
  const hit = ray.intersectObjects(pool, false).find(hh => !sectionOn || hh.object.userData.neighbourShell || hh.object.userData.lidar || hh.object.userData.landmark || hh.point.y <= clipPlane.constant);
  if (hit && hit.object.userData.landmark) {
    const rec = lm.list.find(x => x.slug === hit.object.userData.landmark);
    setHover(null);
    tip.replaceChildren(rec ? rec.name : 'Landmark', h('small', { text: nameLine(rec && rec.nm, 'exterior from lidar and photos · not surveyed') }));
    tip.style.left = (cx - r.left + 14) + 'px'; tip.style.top = (cy - r.top + 12) + 'px';
    tip.hidden = false;
    lidarHover = 'landmark:' + hit.object.userData.landmark;
    return null;
  }
  if (hit && hit.object.userData.lidar) {
    const b = lidarBuildingAt(hit);
    setHover(null);
    const fb = b && b.quality === 'osm-fallback', uc = b && cz.buildings.has(b.id);
    // with the names file: public names only (houses / unnamed: nothing, or a plain "Building" for the estimated / construction cases)
    const nm = b && lidar.names ? nameOf(b.id) : null, title = lidar.names ? nm && nm.name : b && b.name;
    if (b && (title || fb || uc)) {
      const st = uc ? 'under construction (OpenStreetMap) · ' + (fb ? 'height estimated' : 'lidar shape of 2021') : fb ? 'built after the 2021 lidar · height estimated' : 'lidar roof shape · not surveyed';
      tip.replaceChildren(title || (uc ? 'Building under construction' : 'Building'), h('small', { text: nm ? nameLine(nm, st) : st }));
      tip.style.left = (cx - r.left + 14) + 'px'; tip.style.top = (cy - r.top + 12) + 'px';
      tip.hidden = false;
    }
    lidarHover = b && (title || fb || uc) ? b.id : null;
    return null;
  }
  lidarHover = null;
  const id = hit ? buildingOfHit(hit) : null;
  setHover(id, cx - r.left, cy - r.top);
  return id;
}
function setHover(id, x, y) {
  if (id !== bsel.hover) { bsel.hover = id; applyTints(); }
  canvas.style.cursor = id ? 'pointer' : '';
  if (id && x != null) {
    const b = regById.get(id);
    tip.replaceChildren(b.name, h('small', { text: b.external ? 'BIM twin · click' : 'click to select' }));
    tip.style.left = (x + 14) + 'px'; tip.style.top = (y + 12) + 'px';
    tip.hidden = false;
  } else tip.hidden = true;
}
if (canHover) {
  canvas.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || e.buttons || walk.active || plan.on) { if (bsel.hover || lidarHover || roomHover) { lidarHover = roomHover = null; setHover(null); } return; }
    const first = !hoverPending;
    hoverPending = [e.clientX, e.clientY];
    if (first) setTimeout(() => { const p = hoverPending; hoverPending = null; if (p) hoverAt(p[0], p[1]); }, 50);
  });
  canvas.addEventListener('pointerleave', () => { hoverPending = null; lidarHover = roomHover = null; setHover(null); });
}
canvas.addEventListener('dblclick', e => {
  if (walk.active || plan.on) return;
  if (browse.active && performance.now() - (browse.diveT || 0) < 600) return;  // look inside: the double-click flew into a room
  const id = hoverAt(e.clientX, e.clientY);
  if (id && id !== (campusMode ? null : entry.id)) openBuilding(id);
});

// campus labels: one per building, above its roof, nudged apart when they overlap; they live inside the viewer pane, so the top
// bar is never covered
const labelBox = $('labels');
const labels = new Map();  // id -> {el, stalk, anchor: Vector3}
function ensureLabel(id, anchor) {
  if (!campusMode) return;
  let L = labels.get(id);
  if (!L) {
    const b = regById.get(id), inf = infoOf(id);
    const el = h('div', { class: 'blabel', 'data-id': id, role: 'button', tabindex: '0', title: b.external ? 'BIM twin: click to select, double-click to open the scan walk' : 'Click to select, double-click to open' },
      b.name, h('small', { text: b.external ? 'BIM twin' : inf ? inf.floorCount + ' floors' : 'plan model' }));
    const stalk = h('div', { class: 'stalk' });
    el.append(stalk);
    el.addEventListener('click', ev => { ev.stopPropagation(); selectBuilding(id); });
    el.addEventListener('dblclick', ev => { ev.stopPropagation(); openBuilding(id); });
    el.addEventListener('keydown', ev => { if (ev.key === 'Enter') openBuilding(id); });
    if (canHover) { el.addEventListener('pointerenter', () => setHover(id)); el.addEventListener('pointerleave', () => setHover(null)); }
    labelBox.append(el);
    L = { el, stalk, anchor: new THREE.Vector3() };
    labels.set(id, L);
  }
  L.anchor.copy(anchor);
  requestRender();
}
function labelAnchorOf(id) {
  const bb = buildingBox(id);
  if (bb) { const c = bb.getCenter(new THREE.Vector3()); c.y = bb.max.y + 1; return c; }
  const r = nbShells.list.find(s => s.id === id);
  if (r && r.ringCentre) return new THREE.Vector3(r.ringCentre[0], groundAt(r.ringCentre[0], r.ringCentre[1]) + 15, r.ringCentre[1]);
  return null;
}
const _lp = new THREE.Vector3();
function placeLabels() {
  const rects = [];
  if (!labels.size) return rects;
  const w = pane.clientWidth, hh = pane.clientHeight, placed = [];
  const items = [];
  for (const [id, L] of labels) {
    if (campusMode && camera.position.distanceTo(controls.target)>770 && id!==bsel.id) {
      L.el.style.display='none'; continue;
    }
    _lp.copy(L.anchor).project(camera);
    const vis = _lp.z < 1 && Math.abs(_lp.x) < 1.05 && Math.abs(_lp.y) < 1.05;
    if (!vis) { L.el.style.display = 'none'; continue; }
    L.el.style.display = '';
    items.push({ L, x: (_lp.x + 1) / 2 * w, y: (1 - _lp.y) / 2 * hh, bw: L.el.offsetWidth || 100, bh: L.el.offsetHeight || 30 });
  }
  items.sort((a, b) => b.y - a.y);  // lowest on screen first; labels above it move up when they collide
  for (const it of items) {
    let top = it.y - 8 - it.bh;
    for (let k = 0; k < 8; k++) {
      const c = placed.find(p => Math.abs(p.x - it.x) < (p.bw + it.bw) / 2 + 4 && top < p.top + p.bh + 3 && top + it.bh > p.top - 3);
      if (!c) break;
      top = c.top - it.bh - 4;
    }
    top = Math.max(4, top);
    placed.push({ x: it.x, top, bw: it.bw, bh: it.bh });
    rects.push([it.x - it.bw / 2 - 2, top - 2, it.x + it.bw / 2 + 2, it.y]);
    it.L.el.style.transform = `translate(${(it.x - it.bw / 2).toFixed(1)}px, ${top.toFixed(1)}px)`;
    it.L.stalk.style.height = Math.max(0, it.y - top - it.bh).toFixed(1) + 'px';
  }
  return rects;
}
if (campusMode) afterRender = () => { const r = placeLabels(), taken = placePlaceNames(r) || r; if (energyPlace) energyPlace(taken); };
onShellLoaded = rec => {
  if (browse.active) calmSurroundings(calmK);
  if (browse.on && !browse.handMoved && !browse.touring && browse.level != null) focusLevel(browse.level, { ms: 900 });
  if (campusMode) ensureLabel(rec.id, labelAnchorOf(rec.id));
  if (pendingSelect === rec.id) { pendingSelect = null; selectBuilding(rec.id, { fly: true }); }
  if (bsel.id === rec.id || bsel.hover === rec.id) applyTints();
  renderCampusList();
};
let pendingSelect = campusMode && extWanted ? extWanted.id : (params.get('sel') && regById.has(params.get('sel')) ? params.get('sel') : null);

// campus side panel: a short list of the buildings (floors, rooms, one-line data status)
function renderCampusList() {
  if (!campusMode) return;
  updateChildren($('campusList'), registry.buildings.map(b => {
    const inf = infoOf(b.id), r = nbShells.list.find(s => s.id === b.id);
    const inScene = b.id === entry.id || (r && r.status === 'loaded');
    return h('div', { class: 'campus-row' + (bsel.id === b.id ? ' sel' : ''), 'data-id': b.id, 'data-key': b.id, onclick: () => { selectBuilding(b.id, { fly: true }); if (innerWidth <= 820) document.body.classList.remove('panel-open'); } },
      h('div', { class: 'cr-top' }, h('button', { class: 'cr-name', type: 'button', text: b.name, title: 'Show on the map' }),  // its click is the row's
        h('button', { class: 'mini', type: 'button', text: b.external ? 'walk' : 'open', 'aria-label': (b.external ? 'Walk the scan of ' : 'Open ') + b.name, title: b.external ? b.viewerLabel || 'Open its viewer' : 'Open this building', onclick: ev => { ev.stopPropagation(); openBuilding(b.id); } })),
      h('div', { class: 'cr-line', text: b.external ? (b.kind || 'BIM twin') : inf ? `${inf.floorCount} floors · ${inf.rooms} rooms` : 'plan-derived model' }),
      !inScene && r && r.status !== 'pending' ? h('div', { class: 'cr-note', text: 'not in the scene: ' + r.status }) : null);
  }));
  $('campusNoteText').textContent = 'Each building is placed from its own OpenStreetMap footprint fit (Davis and Grimes corrected against the 2021 airborne lidar) and terrain estimate: adjoining models may still overlap or leave a small gap. Exteriors are approximated; none is surveyed.';
}

// ---- switching pages ----------------------------------------------------------------------------------------
function snapshotJpeg() {  // the current view without tints / labels, downscaled, as a data URL (null when it fails)
  if (renderer.getContext().isContextLost()) return null;  // nothing but black
  if (plan.on) return null;  // a plan drawing is not the orbit view the next page continues from
  try {
    const keep = [bsel.hover, bsel.id];
    bsel.hover = null; bsel.id = null; applyTints();
    if (aoActive() && !creep) { try { getComposer().render(); } catch (e) { renderer.render(scene, camera); } } else renderer.render(scene, camera);  // moving view: plain frame, like the frames around it
    const src = renderer.domElement, k = Math.min(1, 1400 / src.width);
    const c = document.createElement('canvas');
    c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    [bsel.hover, bsel.id] = keep; applyTints();
    return c.toDataURL('image/jpeg', 0.82);
  } catch (e) { console.info('snapshot failed:', e && e.message); return null; }
}
function storeSnap(id, img) {
  if (!SS || !img) return false;
  let list = [];
  try { list = JSON.parse(SS.getItem('nbk-snaps') || '[]'); } catch (e) { list = []; }
  list = list.filter(x => x !== id);
  for (let k = 0; k < 6; k++) {
    try { SS.setItem('nbk-snap:' + id, img); list.push(id); break; } catch (e) { const old = list.shift(); if (!old) return false; SS.removeItem('nbk-snap:' + old); }
  }
  while (list.length > 6) SS.removeItem('nbk-snap:' + list.shift());
  SS.setItem('nbk-snaps', JSON.stringify(list));
  return true;
}
let leaving = false;
function rememberHere() {  // camera (and its picture) into this history entry, for Back / Forward
  const g = camToGeo();
  const id = (history.state && history.state.snap) || Math.random().toString(36).slice(2, 10);
  const ok = !!g && storeSnap(id, snapshotJpeg());
  try { history.replaceState({ ...(history.state || {}), cam: g || undefined, snap: ok ? id : undefined }, ''); } catch (e) { /* rate limited */ }
  return ok ? id : null;
}
function targetUrl(id, opts = {}) {
  const b = id === '@campus' ? null : regById.get(id);
  if (b && b.external) return b.viewerUrl ? new URL(b.viewerUrl, registryUrl).href : null;
  const u = new URL(location.pathname, location.href);
  if (b) u.searchParams.set('b', id); else u.searchParams.set('view', 'campus');
  const g = camToGeo();
  if (g) u.searchParams.set('cam', fmtCam(g));
  if (opts.fit && g) u.searchParams.set('fit', '1');
  if (opts.browse) u.searchParams.set('browse', '1');
  if (params.get('debug')) u.searchParams.set('debug', params.get('debug'));
  return u.href;
}
const switchLog = [];
function go(url, carry, extra) {
  if (!url || leaving) return false;
  leaving = true;
  const t = Date.now();
  const snap = rememberHere();
  noteBack(snap);
  if (carry && snap && SS) SS.setItem('nbk-handoff', JSON.stringify({ to: url, snap, t, ...(extra || {}) }));
  switchLog.push({ to: url, t });
  location.assign(url);
  return url;
}
function openBuilding(id) {
  const b = regById.get(id);
  if (!b) return false;
  if (!b.external && !campusMode && id === entry.id) { clearBuilding(); return false; }
  if (b.external && !b.viewerUrl) { console.warn('no viewerUrl for', id); return false; }
  if (campusMode) return enterFromCampus(id);
  return go(targetUrl(id), !b.external);
}
// top bar: same view first (camera carried), then a short flight to that page's default framing
$('switcher').addEventListener('click', e => {
  const a = e.target.closest('a[data-nav]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;  // new-tab clicks keep the plain link
  const id = a.dataset.nav;
  e.preventDefault();
  if (id === '@campus') { if (!campusMode) leaveToCampus(); else campusFit(false); return; }
  const b = regById.get(id);
  if (b.external) { if (shellRec(id)) selectBuilding(id, { fly: true }); else go(targetUrl('@campus') + '&sel=' + encodeURIComponent(id), true); return; }
  if (!campusMode && id === entry.id) { if (!walk.active && !plan.on) applyPreset(presets['photo-2'] ? 'photo-2' : 'top'); return; }
  go(targetUrl(id, { fit: true }), true);
});
let saveT = 0;
function saveSoon() { clearTimeout(saveT); saveT = setTimeout(() => { if (leaving || walk.active || tween) return; const g = camToGeo(); if (g) try { history.replaceState({ ...(history.state || {}), cam: g }, ''); } catch (e) { /* rate limited */ } }, 400); }
controls.addEventListener('change', saveSoon);
addEventListener('pagehide', () => { if (!leaving) noteBack(rememberHere()); });
addEventListener('pageshow', e => {
  if (!e.persisted) return;
  leaving = false;
  const s = $('handoffShot'); if (s) s.remove();
  if (released) { location.reload(); return; }  // phone: this page gave its GPU memory back when it was left
  if (campusMode) campusReturn();
  else if (browse.closing) browseFinish(false);
});
// Phones: a page kept for Back / Forward holds all its GPU buffers and textures while the next page builds its own scene. On a phone the
// WebGL context of the page being left is released (the page reloads from its history entry when it is shown again).
let released = false;
addEventListener('pagehide', e => { if (isPhone && e.persisted) { try { renderer.forceContextLoss(); released = true; } catch (err) { /* no extension */ } } });

// ---- entering a building from the campus view --------------------------------------------------------------------
// One continuous move instead of a cut: the camera flies to a view of the building (its shell fitted in the frame, compass direction
// kept, about 35 degrees down) while the building's files are fetched into the HTTP cache; then the view narrows slowly (creep, above)
// until the files are there, and the page is switched with that exact camera (cam parameter) and its last frame (sessionStorage). The
// building page shows that frame, keeps narrowing it at the same rate, draws its own scene from the identical camera underneath, fades
// the picture out and goes straight into Look inside. Back (or the Campus button there) plays the reverse: the stack closes, the camera
// returns to the arrival view, and this page flies back to where it was before (history.state.flyFrom).
const ENTRY = { A: 0.14, tau: 2600, maxWaitMs: 6000, elev: 0.62, margin: 0.74 };
const entering = { id: null, phase: null, pre: null, t0: 0, flightMs: 0, flownMs: null, waitedMs: null, depart: null };
function prefetchBuilding(b) {  // every file the building page asks for first; bodies are read and dropped (only the HTTP cache keeps them)
  const base = new URL(b.base || '', registryUrl), at = p => new URL(p, base).href;
  const st = { files: 0, bytes: 0, done: false, ms: null, t0: performance.now() };
  const one = async u => {
    const r = await fetch(u);
    if (!r.ok || !r.body) return;
    const rd = r.body.getReader();
    for (;;) { const { done, value } = await rd.read(); if (done) break; st.bytes += value.length; }
    st.files++;
  };
  const tjUrl = b.terrain === false ? null : at(typeof b.terrain === 'string' ? b.terrain : 'terrain.json');
  const terrain = tjUrl ? fetch(tjUrl).then(r => (r.ok ? r.json() : null)).then(j => { st.files++; return j && j.grid ? one(new URL(j.grid.file || 'terrain.bin', tjUrl).href) : null; }) : null;
  const urls = [b.glb, b.sidecar, b.config || 'model-config.json', b.context, b.ground === false || detailGroundUrl ? null : (typeof b.ground === 'string' ? b.ground : 'ground.json'), ...(b.routes || [])].filter(Boolean).map(at);
  st.p = Promise.all([...urls.map(u => one(u).catch(() => {})), terrain && terrain.catch(() => {})]).then(() => { st.done = true; st.ms = Math.round(performance.now() - st.t0); });
  return st;
}
function shellSample(id) {  // a sample of the building's shell vertices as placed in this scene (for fitting it in the frame)
  const meshes = buildingMeshes(id), pts = [], v = new THREE.Vector3();
  let total = 0;
  for (const m of meshes) total += m.geometry.attributes.position.count;
  const step = Math.max(1, Math.floor(total / 4000));
  let k = 0;
  for (const m of meshes) {
    const p = m.geometry.attributes.position;
    m.updateWorldMatrix(true, false);
    for (let i = 0; i < p.count; i++) if (k++ % step === 0) pts.push(v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld).clone());
  }
  return pts;
}
function entryPose(id) {
  const bb = buildingBox(id), pts = bb ? shellSample(id) : [];
  if (!bb || !pts.length) return null;
  const c = bb.getCenter(new THREE.Vector3());
  const d = camera.position.clone().sub(controls.target), hz = Math.hypot(d.x, d.z) || 1;
  const dir = new THREE.Vector3(d.x / hz * Math.cos(ENTRY.elev), Math.sin(ENTRY.elev), d.z / hz * Math.cos(ENTRY.elev));
  if (hz < 1e-3) dir.set(0, Math.sin(ENTRY.elev), Math.cos(ENTRY.elev));
  const eye = fitEye(dir, 45, camera.aspect, ENTRY.margin, pts, c);
  if (terr.on) eye.y = Math.max(eye.y, terrSurf(eye.x, eye.z) + 3);
  return { eye, target: c, fov: 45 };
}
function enterFromCampus(id) {
  const b = regById.get(id);
  if (!b || leaving || entering.id) return false;
  const pose = entryPose(id);
  if (!pose || !geo) return go(b.external ? targetUrl(id) : targetUrl(id, { browse: true }), !b.external);  // not drawn here: plain switch
  if (walk.active || plan.on) return false;
  const from = camToGeo();
  try { history.replaceState({ ...(history.state || {}), flyFrom: from, cam: from }, ''); } catch (e) { /* rate limited */ }
  Object.assign(entering, { id, phase: 'fly', t0: performance.now(), pre: b.external ? null : prefetched.get(id) || prefetchBuilding(b), flownMs: null, waitedMs: null, depart: null });
  clearBuilding(); setHover(null);
  document.body.classList.add('entering'); document.body.classList.remove('panel-open');
  controls.enabled = false; creep = null;
  const ms = Math.round(Math.min(2000, Math.max(1100, 900 + 2.2 * camera.position.distanceTo(pose.eye))));
  entering.flightMs = ms;
  flyTo(pose.eye, pose.target, pose.fov, ms);
  const leave = () => {
    entering.phase = 'go';
    entering.waitedMs = creep ? Date.now() - creep.t0 : 0;
    const g = camToGeo();
    entering.depart = { cam: g, fov: camera.fov, t: Date.now() };
    go(b.external ? targetUrl(id) : targetUrl(id, { browse: true }), !b.external, creep ? { creep, fovDep: camera.fov, cam: g } : null);
  };
  const poll = () => {
    if (entering.id !== id) return;  // cancelled (page shown again from the history)
    if (tween) { setTimeout(poll, 30); return; }
    if (entering.phase === 'fly') {
      entering.phase = 'wait'; entering.flownMs = Math.round(performance.now() - entering.t0);
      if (b.external) { leave(); return; }
      creep = { t0: Date.now(), fov0: camera.fov, A: ENTRY.A, tau: ENTRY.tau };
      schedule();
    }
    if (!entering.pre || entering.pre.done || Date.now() - creep.t0 > ENTRY.maxWaitMs) { leave(); return; }
    setTimeout(poll, 30);
  };
  setTimeout(poll, ms);
  return true;
}
function noteBack(snap) {  // building page being left: its camera and picture, for a campus page that is shown again by Back
  if (campusMode || !SS) return;
  const g = camToGeo();
  if (g) try { SS.setItem('nbk-back', JSON.stringify({ t: Date.now(), cam: g, snap: snap || null, from: entry.id })); } catch (e) { /* storage full */ }
}
const campusBack = { ms: null, from: null, to: null };
function campusReturn() {  // campus page shown again by Back after entering a building: show where that building's view was, fly back out
  entering.id = null; entering.phase = null; creep = null;
  controls.enabled = true;
  document.body.classList.remove('entering');
  const st = history.state || {};
  if (!Array.isArray(st.flyFrom) || st.flyFrom.length !== 7 || !geo) return false;
  let bk = null;
  try { bk = JSON.parse(SS.getItem('nbk-back') || 'null'); } catch (e) { bk = null; }
  if (!(bk && Array.isArray(bk.cam) && Date.now() - bk.t < 8000)) bk = null;
  if (bk) {
    applyGeoCam(bk.cam);
    renderer.render(scene, camera);
    const img = bk.snap && SS.getItem('nbk-snap:' + bk.snap);
    if (img) {  // the building's last frame over this view, faded out
      const el = h('img', { id: 'handoffShot', alt: '', src: img });
      pane.prepend(el);
      requestAnimationFrame(() => requestAnimationFrame(() => { el.classList.add('gone'); setTimeout(() => el.remove(), 400); }));
    }
  }
  SS.removeItem('nbk-back');
  flyOut(st.flyFrom, bk ? 420 : 0);
  return true;
}
function flyOut(g, delay) {
  const st = history.state || {};
  campusBack.from = camToGeo(); campusBack.to = g;
  setTimeout(() => {
    const t0 = performance.now();
    flyTo(geoToScene(g[0], g[1], g[2]), geoToScene(g[3], g[4], g[5]), g[6], 1300);
    const end = () => { if (tween) { setTimeout(end, 40); return; } campusBack.ms = Math.round(performance.now() - t0); campusBack.at = camToGeo(); };
    setTimeout(end, 1300);
  }, delay || 0);
  try { history.replaceState({ ...st, flyFrom: undefined, cam: g }, ''); } catch (e) { /* rate limited */ }
}
// building page: the Campus button plays the way in backwards when this page was entered from the campus view (that page is the history
// entry behind this one): the stack closes, the camera returns to the arrival view, then Back. Otherwise: close, then the usual switch.
function leaveToCampus() {
  if (leaving) return false;
  const st = history.state || {}, arrive = Array.isArray(st.arrivalCam) && st.arrivalCam.length === 7 ? st.arrivalCam : null;
  const finish = () => {
    if (!(st.fromCampus && arrive)) { go(targetUrl('@campus', { fit: true }), true); return; }
    const eye = geoToScene(arrive[0], arrive[1], arrive[2]), tg = geoToScene(arrive[3], arrive[4], arrive[5]);
    const back = () => { leaving = true; history.back(); };
    if (camera.position.distanceTo(eye) + controls.target.distanceTo(tg) > 0.3 || Math.abs(camera.fov - arrive[6]) > 0.05) {
      flyTo(eye, tg, arrive[6], 800);
      const wait = () => { if (tween) setTimeout(wait, 30); else back(); };
      setTimeout(wait, 800);
    } else back();
  };
  if (walk.active || plan.on) { browse.hold++; if (walk.active) exitWalk(); if (plan.on) exitPlan(); browse.hold--; }
  if (browse.resume) { const r = browse.resume; browse.resume = null; enterBrowse({ saved: r.saved, level: r.level, instant: true }); }
  if (browse.active) exitBrowse({ then: finish }); else finish();
  return true;
}

// campus framing: all buildings (their footprints, as placed here) from the south, looking down ~55 deg
const campusPts = [], campusBox = new THREE.Box3();
async function campusGeometry() {
  if (!campusMode || !ctx.available) return;
  const rings = await Promise.all(registry.buildings.map(async b => {
    if (b.id === entry.id) return ctx.data.target && ctx.data.target.ring;
    const base = new URL(b.base || '', registryUrl), nd = b.context && await fetchJson(new URL(b.context, base).href, true).catch(() => null);
    if (!nd || !nd.origin || !nd.target || !nd.target.ring) return null;
    const th = (nd.rotationDeg || 0) * Math.PI / 180;
    return nd.target.ring.map(p => { const [la, lo] = sceneToLLOf(nd.origin, th, p[0], p[1]); return llToScene(la, lo); });
  }));
  for (const r of rings) if (r) for (const [x, z] of r) {
    const y = groundAt(x, z);
    campusPts.push(new THREE.Vector3(x, y, z), new THREE.Vector3(x, y + 22, z));
  }
  for (const p of campusPts) campusBox.expandByPoint(p);
  if (campusBox.isEmpty()) return;
  const c = campusBox.getCenter(new THREE.Vector3());
  ctx.centre.set(c.x, c.z);  // imagery is centred on the campus, not on the anchor
  shadowFocus = campusBox.clone().expandByScalar(5);
  fitShadow(10);
}
const CAMPUS_DIR = new THREE.Vector3(0.18, 1.35, 0.95).normalize();
function campusFit(instant) {
  if (!campusPts.length) return false;
  const c = campusBox.getCenter(new THREE.Vector3());
  c.y = campusBox.min.y + 4;
  const eye = fitEye(CAMPUS_DIR, 45, camera.aspect, 0.86, campusPts, c);
  fitName = '@campus'; userMoved = false;
  if (instant) { camera.fov = 45; camera.updateProjectionMatrix(); camera.position.copy(eye); controls.target.copy(c); controls.update(); requestRender(); }
  else flyTo(eye, c, 45, 900);
  return true;
}
if (campusMode) {
  $('statusChip').textContent = 'Campus overview · not surveyed';
  $('statusChip').title = 'Each plan-derived building is drawn as its exterior shell here; open one for floors, rooms and walk mode. Grimes is the BIM twin with its own viewer; its exterior here is a simplified context copy, placed by a fit to four surveyed wall-top corners (RTK, 4 Dec 2026; corner matches from photos, not confirmed on site).';
  $('hint').textContent = canHover ? 'click: select · double-click: open · drag: orbit · right-drag: move' : 'tap a building, then Open';
  ensureLabel(entry.id, labelAnchorOf(entry.id));
  renderCampusList();
  await campusGeometry();
}

// arrival: fade the carried picture out once this scene shows the same view with its tiles and neighbours in place
const arrival = { readyMs: null, shownMs: null, fadedMs: null, waitedMs: null };
function settleHandoff() {
  const t0 = performance.now();
  const since = () => (handoff && handoff.t ? Date.now() - handoff.t : null);
  arrival.readyMs = since();
  const done = () => {
    arrival.waitedMs = Math.round(performance.now() - t0);
    arrival.shownMs = since();
    if (creep && handoff && handoff.cam && geo) {  // the hand-over frame: this camera against the one the campus page left with
      const c = handoff.cam, now = Date.now(), el = handoff.el;
      const sc = el && el.style.transform ? parseFloat(el.style.transform.replace('scale(', '')) : null;
      arrival.camCheck = { eyeDeltaM: +camera.position.distanceTo(geoToScene(c[0], c[1], c[2])).toFixed(4), targetDeltaM: +controls.target.distanceTo(geoToScene(c[3], c[4], c[5])).toFixed(4),
        fovDepart: handoff.fovDep, fovNow: +camera.fov.toFixed(4), fovCreep: +creepFov(creep, now).toFixed(4), pictureScale: sc,
        pictureScaleFromFov: +(Math.tan(handoff.fovDep * Math.PI / 360) / Math.tan(camera.fov * Math.PI / 360)).toFixed(5), sinceDepartMs: now - handoff.t };
    }
    if (handoff && handoff.el) { handoff.el.classList.add('gone'); setTimeout(() => { handoff.el.remove(); arrival.fadedMs = since(); }, 400); }
    document.body.classList.remove('handoff', 'fly', 'fly-slow');
    const after = handoff && handoff.el ? 380 : 0;
    if (fitAfterArrival) setTimeout(() => { if (campusMode) campusFit(false); else applyPreset(presets['photo-2'] ? 'photo-2' : 'top'); }, after);
    setTimeout(() => {
      if (creep && !campusMode) {  // hand-over done: from here the building page moves the camera itself
        creep = null; controls.enabled = true;
        try { history.replaceState({ ...(history.state || {}), fromCampus: true, arrivalCam: camToGeo() }, ''); } catch (e) { /* rate limited */ }
      }
      if (campusMode && flyBack) flyOut(flyBack, 0);
      if (browseWanted !== undefined && !walk.active && !plan.on) enterBrowse({ level: browseWanted ?? undefined });
      arrival.doneMs = since();
    }, after);
  };
  if (!handoff || !handoff.el) { done(); return; }
  const check = () => {
    const tilesOk = !ctx.group.visible || (ctx.started && ctx.tilesLoaded + ctx.tilesFailed >= 0.92 * ctx.tilesTotal);
    if ((tilesOk && nbShells.done && edgesReady && lidar.status !== 'loading' && lidar.status !== 'not started' && lt.status !== 'loading' && lt.status !== 'not started' && (lt.shellsCulled || lt.status !== 'loaded') && lmSettled()) || performance.now() - t0 > 4000) { requestRender(); setTimeout(done, aoActive() ? 260 : 60); }
    else setTimeout(check, 50);
  };
  check();
}

// ---- ready ------------------------------------------------------------------------------------------------
loadingEl.style.display = 'none';
const readyAtMs = Math.round(performance.now());
$('ctxOn').addEventListener('change', () => setContext($('ctxOn').checked));
$('terrOn').addEventListener('change', () => setTerrain($('terrOn').checked));
$('groundStyle').addEventListener('change', () => setGroundStyle($('groundStyle').value));
$('edgesOn').addEventListener('change', () => setEdges($('edgesOn').checked));
$('aoOn').addEventListener('change', () => setAO($('aoOn').checked));
$('shadowsOn').addEventListener('change', () => setShadows($('shadowsOn').checked));
if (isPhone) { $('aoOn').disabled = true; $('aoOn').title = 'Ambient occlusion is off on phones'; }
applyVisibility();
if (!camRestored) { if (!(campusMode && campusFit(true))) applyPreset(presets['photo-2'] ? 'photo-2' : 'top', true); }
requestRender();
buildEdges();  // time-sliced; edge lines appear a moment after the first frame
setTimeout(() => loadNeighbourShells().catch(e => console.info('neighbour shells not loaded:', e && e.message)), 0);  // after the first frame
setTimeout(() => loadLidarBuildings().catch(e => { lidar.status = 'failed'; console.info('campus lidar buildings not loaded:', e && e.message); }).then(() => findWanted()), 0);
setTimeout(() => loadLidarTrees().catch(e => { lt.status = 'failed'; console.info('lidar trees not loaded:', e && e.message); }), 0);
setTimeout(() => { if (!pn.built) buildPlaceNames(); }, 0);  // names of places now; landmark names join when the models are placed
$('placeNamesOn').addEventListener('change', () => { pn.on = $('placeNamesOn').checked; requestRender(); });
$('bldgNamesOn').addEventListener('change', () => { bn.on = $('bldgNamesOn').checked; requestRender(); });
// campus view: find a building by name, other / former names or abbreviation (names file; the registry buildings by their names) and
// fly to it; its name label is shown first while it is the focus. Building pages keep the room search.
function findBuildings(qs) {
  const q = normName(qs);
  if (q.length < 2) return [];
  const out = [], score = (s, k) => { const t = normName(s); if (!t) return 9; if (t === q) return k; if (t.startsWith(q)) return k + 1; if ((' ' + t).includes(' ' + q)) return k + 2; return t.includes(q) ? k + 3 : 9; };
  for (const b of registry.buildings) { const s = score(b.name, 0); if (s < 9) out.push({ s, reg: b.id, name: b.name, sub: b.external ? 'BIM twin' : 'plan model' }); }
  const shownIds = new Set(lidar.shown.map(b => b.id));
  if (lidar.names) for (const [id, r] of Object.entries(lidar.names)) {
    if (!shownIds.has(id) || !nameOf(id)) continue;
    let best = 9, via = null;
    for (const [list, k, lab] of [[[r.name, r.shortName], 0, null], [[r.abbreviation], 0, null], [r.altNames || [], 1, 'also'], [r.oldNames || [], 1, 'formerly']])
      for (const s of list) { const v = score(s, k); if (v < best) { best = v; via = lab ? `${lab} ${s}` : null; } }
    if (best < 9) out.push({ s: best, id, name: r.name, sub: [via, r.abbreviation && !via ? r.abbreviation : null, r.yearBuilt ? 'built ' + r.yearBuilt : null].filter(Boolean).join(' · ') });
  }
  if (en.on && en.list) for (const r of en.list) {
    if (!r.no3d || !hasEnergyLocation(r) || !en.feed?.buildings[r.id]) continue;  // only places the energy feed reports
    const s = Math.min(score(r.name, 0), score(r.id, 1));
    if (s < 9) out.push({s, energyId: r.id, name: r.name, sub: 'Approximate location'});
  }
  return out.sort((a, b) => a.s - b.s || a.name.length - b.name.length).slice(0, 8);
}
function flyToLidar(id) {
  const b = lidar.shown.find(x => x.id === id);
  if (!b) return;
  const c = new THREE.Vector3((b.box[0] + b.box[1]) / 2, (b.baseY + b.topY) / 2, (b.box[2] + b.box[3]) / 2), s = Math.max(b.box[1] - b.box[0], b.box[3] - b.box[2], b.topY - b.baseY);
  const dir = camera.position.clone().sub(controls.target);
  dir.y = Math.max(dir.y, 0.9 * Math.hypot(dir.x, dir.z));
  dir.normalize();
  bn.focus = id;
  flyTo(c.clone().addScaledVector(dir, Math.max(110, 2.4 * s)), c);
}
function pickBuilding(r) {
  if (r.energyId) { energyFocus(r.energyId, true); return; }
  if (r.reg) selectBuilding(r.reg, { fly: true }); else { flyToLidar(r.id); if (energyOfLidar) energyOfLidar(r.id); }
  if (innerWidth <= 820) document.body.classList.remove('panel-open');
}
// ?find=<building name> (campus view): the campus search with that text, best match opened as a click on the result does, once the
// names are in (they come with the lidar buildings). ?sel=, ?b= and a restored ?cam= win; no match: the default view stays.
function findWanted() {
  const qs = params.get('find');
  if (!campusMode || !qs || camRestored || params.get('sel') || params.get('bldg') || extWanted) return;
  const r = findBuildings(qs)[0];
  if (!r) { console.info('find: no building matches', qs); return; }
  if (r.reg && r.reg !== entry.id && !nbShells.list.some(x => x.id === r.reg && x.status === 'loaded')) { pendingSelect = r.reg; return; }  // opens when its shell arrives
  pickBuilding(r);
}
if (campusMode) searchList($('bq'), $('bresults'), {
  find: findBuildings, pick: pickBuilding,
  row: r => h('div', { class: 'res' }, h('b', { text: r.name }), h('small', { text: r.sub || '' })),
  empty: q => normName(q).length < 2 ? null : lidar.names ? 'No building of that name' : 'Building names not loaded',
  onEscape: () => { bn.focus = null; requestRender(); }
});
// ---- campus energy layer (campus view only) -----------------------------------------------------------------------------------------
// Latest electricity demand per building from the BMO feed on the machine-owned data branch (read only): the same files and the same
// reading rules as the retired ArcGIS map (campus-energy.js, with the rules shared through twin/element-cards.js). One HTML pin per building of
// campus-energy-buildings.json that is drawn here, on its roof: colour = the old map's three classes, grey = no reading in the last
// 24 h; ring = the five largest readings. On with ?layer=energy (the old map's address forwards here with it) or the panel switch;
// ?bldg=<energy id> opens that building's card. While it is off, the three files are read once, only when a card of a metered building
// opens (a click, the search, the bar's picker); while on, they are read again every 10 min. The small building list
// (campus-energy-buildings.json) is read once after the first frames in every campus view: it maps a clicked building to its feed id.
const en = { on: false, status: 'off', list: null, byId: new Map(), byReg: new Map(), byOsm: new Map(), E: null, feed: null, hist: null, base: null,
  pins: new Map(), loadedAt: null, histAt: null, histError: false, poll: 0, focusWanted: campusMode ? params.get('bldg') : null, top: [] };
const regUrl = k => registry[k] ? new URL(registry[k], registryUrl).href : null;
const dashUrl = id => { const u = regUrl('energyDashboardUrl'); return u ? u + (id ? '?b=' + encodeURIComponent(id) : '') : null; };
// The dashboard link of a building, with this view (from + cam) so the dashboard's "3D campus" tab comes back to it
function dashLink(id) {
  const u = dashUrl(id), g = id && campusMode ? camToGeo() : null;
  if (!u || !g) return u;
  const url = new URL(u);
  url.searchParams.set('from', id);
  url.searchParams.set('cam', fmtCam(g));
  return url.href;
}
function noteDashLeave(id) {  // Back from the dashboard returns to this building and view
  const cam = campusMode && id ? camToGeo() : null;
  if (!cam) return;
  const here = new URL(location.href);
  here.searchParams.set('bldg', id);
  here.searchParams.set('cam', fmtCam(cam));
  history.replaceState({...history.state, cam}, '', here);
}
function dashAnchor(a) {  // a link to the dashboard: carries the chosen building (cur) and this view, read when the link is used
  const upd = () => { const u = dashLink(cur.id); if (u) a.href = u; };
  for (const ev of ['pointerdown', 'focus', 'mouseenter', 'contextmenu']) a.addEventListener(ev, upd);
  a.addEventListener('click', e => { upd(); if (a.target !== '_blank' && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.button) noteDashLeave(cur.id); });
  return a;
}
// The building chosen last in 3D (a plan building or Grimes, a lidar roof, a pin, a search result, the bar's picker): the bar shows it and
// every dashboard link of this page (bar tab, panel link, card link) carries it, read when the link is used. id = its id in
// campus-energy-buildings.json (the dashboard's ?b), or null for a building that is not on that list: the link then opens the dashboard
// without a building, and the dashboard says that it shows its default building. Closing a card keeps the choice; nothing else falls
// back to an earlier building, so a dashboard of one building is never reached from a click on another.
function sharedParent(id) {
  return id==='obrien' ? 'hesse' : id==='pimentel' ? 'latimer' : id;
}
const cur = { id: null, name: null, seq: 0 };
function setCur(id, name) {
  if (!en.feed?.buildings?.[id]) id = sharedParent(id);
  cur.id = id || null; cur.name = name || (id && en.byId.get(id) ? en.byId.get(id).name : null); cur.seq++;
  if (siteBar) siteBar.setCurrent(cur.id);
  const tip = cur.id ? 'Energy dashboard: ' + (cur.name || cur.id) + (en.feed && !en.feed.buildings[cur.id] ? ' (not in the energy feed: the dashboard says so)' : '')
    : cur.name ? cur.name + ' is not on the energy building list: the dashboard opens on its default building' : 'Energy dashboard (no building chosen: it opens on its default building)';
  const tab = document.querySelector('#siteBar .sb-tab[data-tab="dash"]');
  if (tab) tab.title = tip;
  if ($('enDash')) $('enDash').title = tip;
}
function energyListLoad() {  // campus-energy-buildings.json (22 kB), once: energy id <-> registry building / lidar building
  if (!en.listP) en.listP = (async () => {
    const j = registry.campusEnergyBuildings ? await fetchJsonOrNull(regUrl('campusEnergyBuildings')) : null;
    if (!j) en.listP = null;  // not read: the next call tries again
    if (en.list && !j) return;
    en.list = j && Array.isArray(j.buildings) ? j.buildings : [];
    if (!en.list.some(r=>r.id==='koshland')) en.list.push({
      id:'koshland', name:'Koshland Hall', osm:'w24024682', onFeedRoster:true
    });
    for (const r of en.list) { en.byId.set(r.id, r); if (r.reg) en.byReg.set(r.reg, r); if (r.osm) en.byOsm.set(r.osm, r); }
    if (cur.id && !cur.name) setCur(cur.id);
  })();
  return en.listP;
}
const idleThen = (f, ms) => window.requestIdleCallback ? requestIdleCallback(() => f(), { timeout: ms }) : setTimeout(f, Math.min(ms, 300));
// The three files are read while the layer is on, or while an open card still waits for its first reading (feed-refresh.js: one read at a
// time, growing waits after a failure, nothing while the tab is hidden).
const energyCardOpen = () => { const c = $('right'); return c.classList.contains('show') && !!(c.dataset.energy || (c.dataset.building && en.byReg.has(c.dataset.building))); };
const energyFeed = feedPoller({ load: energyRead, wanted: () => en.on || (!en.feed && energyCardOpen()) });
const energyLoad = () => energyFeed.run();
const energyEnsure = () => { if (!en.feed) energyFeed.ensure(); };  // a card wants a reading: the files once
function noteReg(reg) {  // a plan building's (or Grimes') card opened
  const b = regById.get(reg), seq = cur.seq + 1;
  setCur(en.byReg.has(reg) ? en.byReg.get(reg).id : null, b ? b.name : reg);
  if (!en.list) energyListLoad().then(() => { if (cur.seq === seq) { setCur(en.byReg.has(reg) ? en.byReg.get(reg).id : null, b ? b.name : reg); energyCardRefresh(); } });
}
function noteOsm(osm) {  // a lidar building (click or search) that is not on the energy list: no card, and the card of another one closes
  const card = $('right');
  if (card.classList.contains('show')) { if (bsel.id) clearBuilding(); else { card.classList.remove('show'); delete card.dataset.energy; requestRender(); } }
  const nm = lidar.names ? nameOf(osm) : null;
  setCur(null, nm ? nm.name : (lidar.shown.find(x => x.id === osm) || {}).name || 'This building');
}
noteBuilding = o => { if (o.reg) noteReg(o.reg); };
const hasHistory = h => !!h && typeof h === 'object' && Object.values(h).some(Array.isArray);
async function energyRead() {  // resolves true when both the readings and the history were read
  en.status = 'loading'; energyPanel();
  let ok = false;
  try {
    if (!en.E) en.E = await import('./campus-energy.js');
    await energyListLoad();
    const get = f => fetchJsonOrNull(en.E.ENERGY_DATA_BASE + f + '?t=' + Date.now());
    const [feed, hist, base] = await Promise.all([get('campus_energy.json'), get('campus_energy_history.json'), get('energy_baseline.json')]);
    en.histError = !hasHistory(hist);
    if (!en.histError) { en.hist = hist; en.histAt = Date.now(); }  // a failed read keeps the last good history; the card and the panel say from when
    if (feed && feed.buildings) {
      en.feed = feed; en.base = base || en.base; en.loadedAt = Date.now(); en.error = false; ok = !en.histError && !!en.listP;
      if (siteBar) siteBar.setBuildings(Object.entries(feed.buildings).map(([id, b]) => ({ id, name: (b && b.name) || id })));
    } else en.error = true;  // a failed refresh keeps the readings already shown, with their own times
    if (lens && en.feed) { $('timeLens').hidden = false; lens.update(frames(en.feed, en.hist, Date.now())); }
  } catch (e) { console.info('energy layer not loaded:', e && e.message); en.error = true; }
  en.status = en.feed ? 'loaded' : 'failed';
  energyAdopt(); energyPins(); energyPanel(); energyCardRefresh(); energyAnchorsPoll();
  return ok;
}
function histNote() {  // said wherever the history is drawn after its last refresh failed
  if (!en.histError) return null;
  return en.histAt ? 'History refresh failed · shown as read at ' + en.E.ptParts(en.histAt).hhmm + ' PT (' + en.E.ageText(Date.now() - en.histAt) + ')' : 'The history file could not be read just now.';
}
function energyAdopt() {  // (idempotent) feed buildings missing from the old map list: match by exact current name in the 3D name table
  if (!en.feed || !lidar.names) return;
  for (const [id, f] of Object.entries(en.feed.buildings)) {
    if (en.byId.has(id) || !f || !f.name) continue;
    const want = normName(f.name), hits = Object.keys(lidar.names).filter(k => { const r = nameOf(k); return r && normName(r.name) === want; });
    if (hits.length !== 1) continue;  // none or ambiguous: stays "not listed"
    const r = { id, name: f.name, onFeedRoster: true, osm: hits[0], match: 'feed name -> ' + nameOf(hits[0]).name + ' (exact name, added in the viewer)' };
    en.list.push(r); en.byId.set(id, r); en.byOsm.set(r.osm, r);
  }
}
function hasEnergyLocation(r) {
  return Number.isFinite(r.lat) && Number.isFinite(r.lng);
}
function energyAnchor(r) {
  if (r.no3d && geo && hasEnergyLocation(r)) {
    const [x,z] = llToSceneOf(geo.origin, geo.rot, r.lat, r.lng);
    return new THREE.Vector3(x, groundAt(x,z) + 1, z);
  }
  if (r.reg) {
    const bb = buildingBox(r.reg);
    if (!bb) return null;
    const c = bb.getCenter(new THREE.Vector3()); c.y = bb.max.y + 1; return c;
  }
  if (!r.osm || lidar.status !== 'loaded') return null;
  const b = lidar.shown.find(x => x.id === r.osm);
  if (!b) return null;
  let top = b.topY;
  for (const m of lm.list) if (m.status === 'loaded' && m.replaces.includes(r.osm)) top = Math.max(top, m.topY);
  return new THREE.Vector3(b.centre[0], top + 1, b.centre[1]);
}
function energyRow(id) { return en.E && en.feed ? en.E.energyCard(id, en.feed, en.hist, en.base, Date.now(), en.byId.get(id) && en.byId.get(id).onFeedRoster) : null; }
// What a pin needs (class, stale, latest reading): the same rules as energyRow (readingState, rowClass = energyCard's class) without the
// card's 24 h history series, which a pin does not show (it parsed every history timestamp of every building at each refresh)
function energyPinRow(id, now) {
  if (replay) {
    const kw=replay.rows.get(id)?.kw;
    return {cls:en.E.kwClass(kw),stale:kw==null,rs:{kw,value:kw==null?'—':en.E.fmtKw(kw),text:replay.label}};
  }
  if (!en.E || !en.feed) return null;
  if (!en.E.rowClass) return energyRow(id);  // an older cached campus-energy.js
  const live = en.feed.buildings[id], cls = en.E.rowClass(live, now);
  return { cls, stale: cls === 'na', rs: en.E.readingState(live ? live.kw : null, live ? live.timestamp : null, now) };
}
function energyPins() {  // create / recolour the pins; anchors are filled in as the buildings arrive
  if (!en.list || !en.E) return;
  const camp = en.feed ? summary() : null;
  en.top = camp ? camp.top.map(t => t.id) : [];
  const now = Date.now();
  for (const r of en.list) {
    if (!en.feed?.buildings[r.id]) {  // pins only for feed buildings (not-drawn ones at their approximate location)
      const P0 = en.pins.get(r.id); if (P0) P0.inFeed = false; continue; }
    let P = en.pins.get(r.id);
    if (!P) {
      const el = h('div', { class: 'epin', role: 'button', tabindex: '0', 'data-id': r.id });
      el.append(h('span', {class: 'pin-count', 'aria-hidden': 'true'}));
      el.dataset.name = r.name;
      const activate = () => {
        if (P.members.length) openPinGroup([r.id, ...P.members]);
        else energyFocus(r.id, false);
      };
      el.addEventListener('click', ev => { ev.stopPropagation(); activate(); });
      el.addEventListener('keydown', ev => {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); activate(); }
      });
      el.style.display = 'none';
      labelBox.append(el);
      P = { el, anchor: null, shown: false, members: [], label: '' };
      en.pins.set(r.id, P);
    }
    P.inFeed = true;
    const c = energyPinRow(r.id, now);
    P.el.className = 'epin ' + (r.no3d ? 'approx ' : '') + (c ? c.cls : 'na') + (en.top.includes(r.id) && c && !c.stale ? ' top' : '');
    P.label = (en.E.scopeLabel(r.id)||r.name) + (r.no3d ? ' · Approximate location' : '') + ' · ' + (!c ? 'loading' : c.stale ? (c.rs.kw != null ? 'no live reading (last ' + c.rs.value + ' kW, ' + c.rs.text.replace(/^LATEST · /, '') + ')' : 'no reading') : c.rs.value + ' kW · ' + c.rs.text);
    P.el.title = P.label;
    P.el.setAttribute('aria-label', P.label);
  }
  requestRender();
}
function energyAnchorsPoll() {  // lidar buildings, landmarks and shells arrive after the first frame: fill / raise the anchors until all settled
  clearTimeout(en.poll);
  if (!en.list) return;
  if (en.feed && lidar.names && !en.adopted) { en.adopted = true; const n = en.list.length; energyAdopt(); if (en.list.length !== n) { energyPins(); energyPanel(); } }
  let missing = 0;
  for (const [id, P] of en.pins) { P.anchor = energyAnchor(en.byId.get(id)); if (!P.anchor) missing++; }
  if (en.focusWanted && !['loading', 'not started'].includes(lidar.status)) { const id = en.focusWanted; en.focusWanted = null; energyFocus(id, !(camRestored && params.has('cam'))); }
  requestRender();
  const settled = !['loading', 'not started'].includes(lidar.status) && lmSettled() && nbShells.done;
  if (!settled || (missing && performance.now() < 60000)) en.poll = setTimeout(energyAnchorsPoll, 1000);
  en.unplaced = missing;
}
const _ep = new THREE.Vector3();
energyPlace = taken => {  // Keep the selected pin first. Other visible anchors can share its picker.
  const show = en.on && en.pins.size && !walk.active && !plan.on && !browse.active;
  const w = pane.clientWidth, hh = pane.clientHeight, R = isPhone ? 8 : 7, items = [], placed = [];
  const card = $('right'), open = card.classList.contains('show') ? (card.dataset.energy || (card.dataset.building && en.byReg.get(card.dataset.building) || {}).id) : null;
  const hide = P => {
    if (!P.shown) return;
    P.el.style.display = 'none';
    P.el.classList.remove('sel');
    P.shown = false;
  };
  for (const [id, P] of en.pins) {
    if (!show || !P.anchor || !P.inFeed) { hide(P); continue; }
    _ep.copy(P.anchor).project(camera);
    if (_ep.z > 1 || Math.abs(_ep.x) > 1.02 || Math.abs(_ep.y) > 1.02) { hide(P); continue; }
    items.push({ id, P, x: (_ep.x + 1) / 2 * w, y: (1 - _ep.y) / 2 * hh, d: camera.position.distanceTo(P.anchor) });
  }
  items.sort((a, b) => Number(b.id === open) - Number(a.id === open) || a.d - b.d);
  const clusters = new Map();
  for (const it of items) {
    const { x, P } = it;
    let y = it.y;
    for (let k = 0; k < 3 && taken; k++) {
      const c = taken.find(q => x + R > q[0] && x - R < q[2] && y + R > q[1] && y - R < q[3]);
      if (!c) break;
      y = c[3] + R + 1;
    }
    y = Math.max(R, Math.min(hh - R, y));
    const overlap = placed.find(q => Math.abs(q.x - x) < 2 * R + 2 && Math.abs(q.y - y) < 2 * R + 2);
    if (overlap) {
      hide(P);
      clusters.get(overlap.pin).push(it.id);
      continue;
    }
    placed.push({x,y,pin:P});
    clusters.set(P, []);
    if (!P.shown) { P.el.style.display = ''; P.shown = true; }
    P.el.classList.toggle('sel', it.id === open);
    P.el.style.transform = `translate(${(x - R).toFixed(1)}px, ${(y - R).toFixed(1)}px)`;
  }
  for (const [pin, members] of clusters) {
    pin.members = members;
    const count = members.length ? '+' + members.length : '';
    if (pin.el.firstChild.textContent !== count) pin.el.firstChild.textContent = count;
    const label = pin.label + (count ? ' · Choose from ' + (members.length + 1) + ' buildings' : '');
    if (pin.el.title !== label) { pin.el.title = label; pin.el.setAttribute('aria-label', label); }
  }
};
function openPinGroup(ids) {
  const dialog = $('pin-group');
  $('pin-options').replaceChildren(...ids.map(id => h('button', {type:'button', text:en.byId.get(id).name,
    onclick: () => { dialog.close(); energyFocus(id, false); requestRender(); }
  })));
  dialog.showModal();
}
// the building of a click on a lidar roof / landmark (registry shells keep their own card): a building of the energy list opens its
// energy card, with the layer on or off; any other named lidar building becomes the chosen building without a card
energyPickAt = (cx, cy) => {
  if (!campusMode || !ctx.group.visible || !lidar.group.visible || walk.active) return null;
  const r = canvas.getBoundingClientRect();
  mouse.set((cx - r.left) / r.width * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const pool = [...lidar.meshes, ...lm.meshes];
  nbShells.group.traverse(o => { if (o.isMesh) pool.push(o); });
  for (const rr of records) if (rr.mesh.visible) pool.push(rr.mesh);
  const hit = ray.intersectObjects(pool, false)[0];
  if (!hit) return null;
  let osm = null;
  if (hit.object.userData.lidar) { const b = lidarBuildingAt(hit); osm = b && b.id; }
  else if (hit.object.userData.landmark) { const m = lm.list.find(x => x.slug === hit.object.userData.landmark); osm = m && m.replaces.find(i => en.byOsm.has(i)); }
  if (hit.object.userData.landmark && !osm) { const m = lm.list.find(x => x.slug === hit.object.userData.landmark); osm = m && m.replaces[0]; }
  if (!osm) return null;
  if (!en.list) { energyListLoad().then(() => energyOfLidar(osm)); return null; }  // list not in yet (first second): opens when it is
  const row = en.byOsm.get(osm);
  if (!row) { noteOsm(osm); return null; }
  showEnergyCard(row.id);
  return '@energy:' + row.id;
};
energyOfLidar = osm => energyListLoad().then(() => { if (en.byOsm.has(osm)) showEnergyCard(en.byOsm.get(osm).id); else noteOsm(osm); });
// energyEnsure only after the card is up: a read that has to wait for its next try is timed for an open card only
energyBlockFor = reg => { if (!campusMode || !en.byReg.has(reg)) return null; queueMicrotask(energyEnsure); return energyBlock(en.byReg.get(reg).id); };
function energyFocus(id, fly) {
  const r = en.byId.get(id);
  if (r && r.reg) {
    if (!fly || r.reg === entry.id || shellRec(r.reg)) selectBuilding(r.reg, { fly }); else pendingSelect = r.reg;
  } else {
    if (fly && r && r.osm && lidar.shown.some(b => b.id === r.osm)) flyToLidar(r.osm);
    if (fly && r?.no3d) {
      const anchor = energyAnchor(r);
      if (anchor) flyTo(anchor.clone().add(new THREE.Vector3(0, 170, 110)), anchor);
    }
    showEnergyCard(id);
  }
  requestRender();
  if (innerWidth <= 820) document.body.classList.remove('panel-open');
}
function energyBlock(id) {  // the energy part of a card: latest kW, reading time, against typical, 24 h line, links
  const E = en.E, box = h('div', { class: 'ecard' });
  if (!E || !en.feed) {
    box.append(h('div', { class: 'sub', text: 'Electricity · ' + (E ? E.ENERGY_SOURCE : 'BMO feed') }));
    box.append(h('div', { class: 'enote', text: en.status === 'failed' ? 'The energy feed could not be read just now. No reading is shown.' : 'Reading the energy feed…' })); return box;
  }
  if (!en.feed.buildings[id]) id=sharedParent(id);
  if (replay) {
    const row=replay.rows.get(id), shared=E.scopeLabel(id);
    box.append(h('div',{class:'sub',text:'Replay · '+replay.label+' · 15 min'}));
    if(shared) box.append(h('div',{class:'scope-flag',text:'Shared meter · '+shared}));
    box.append(h('strong',{text:row?E.fmtKw(row.kw)+' kW':'No observation in this interval'}));
    box.append(h('button',{class:'mini',text:'Return to latest',onclick:()=>lens.reset()}));
    return box;
  }
  const r = en.byId.get(id), c = energyRow(id), live = en.feed.buildings[id];
  // latest reading: the same markup and words as the energy dashboard (campus-energy.js readingBlockHtml, plan-models/site-bar.css)
  box.insertAdjacentHTML('beforeend', E.readingBlockHtml(c, live, c.inFeed && dashUrl(id) ? { href: dashLink(id), text: 'Open in dashboard' } : null));
  const jump = box.querySelector('a.ejump');
  if (jump) {
    const updateLink = () => { jump.href = dashLink(id); };
    for (const event of ['focus','pointerdown','contextmenu','click']) jump.addEventListener(event, updateLink);
    jump.addEventListener('click', () => noteDashLeave(id));
  }
  if (c.pts) {
    const a = c.pts[0], z = c.pts[c.pts.length - 1], lab = p => { const q = E.ptParts(p.x); return q.day.slice(5) + ' ' + q.hhmm; };
    const sp = h('div', { class: 'espark' });
    sp.append(h('div', { class: 'esh' }, h('span', { text: (c.span || 'Recent readings') + ' (PT)' }), h('span', { text: 'peak ' + Math.round(c.peak) + ' kW' })));
    const svg = h('div', { class: 'esvg' }); svg.innerHTML = E.sparkSvg(c.pts, E.ENERGY_CLASSES.find(x => x.k === (c.cls === 'na' ? 'na' : c.cls)).col, 280, 40);  // numbers only
    sp.append(svg, h('div', { class: 'esa' }, h('span', { text: lab(a) }), h('span', { text: lab(z) + ' latest' })));
    box.append(sp);
  } else if (c.inFeed && en.histAt) box.append(h('div', { class: 'enote', text: 'Fewer than three readings in the last 24 h of the history file: no line drawn.' }));
  if (c.inFeed && en.histError) box.append(h('div', { class: 'enote', text: histNote() }));
  if (c.meters && !c.stale) box.append(h('div', { class: 'enote', text: 'Sum of meters ' + c.meters + (c.scope ? ' · ' + c.scope : '') }));
  const links = h('div', { class: 'elinks' });
  if (r && r.berkeleyUrl) links.append(h('a', { href: r.berkeleyUrl, target: '_blank', rel: 'noopener', text: 'berkeley.edu' }));
  if (links.childNodes.length) box.append(links);
  return box;
}
function showEnergyCard(id) {
  const r = en.byId.get(id);
  if (r && r.reg) { selectBuilding(r.reg); return; }
  if (bsel.id) clearBuilding();
  const name = r ? r.name : (en.feed && en.feed.buildings[id] && en.feed.buildings[id].name) || id, nm = r && r.osm ? nameOf(r.osm) : null;
  const close = () => { const card = $('right'); card.classList.remove('show'); delete card.dataset.energy; requestRender(); };
  setCard('energy', id, [
    h('div', { class: 'chdr' }, h('div', { class: 'bcard-name', text: name }), h('button', { type: 'button', title: 'Close (Esc)', 'aria-label': 'Close', text: '✕', onclick: close })),
    h('div', { class: 'bcard-line', text: !r ? 'Not in the campus building list · not drawn here' : r.no3d ? (r.dept ? r.dept + ' · ' : '') + 'Approximate location · No linked 3D model'
      : (r.dept ? r.dept + ' · ' : '') + (nm && normName(nm.name) !== normName(r.name) ? 'drawn here as ' + nm.name + ', ' : '')
        + (lm.list.some(m => m.status === 'loaded' && m.replaces.includes(r.osm)) ? 'exterior from lidar and photos, not surveyed' : 'lidar roof shape, not surveyed') }),
    energyBlock(id)]);
  setCur(id, name);
  energyEnsure();
  requestRender();
}
function energyCardRefresh() {  // the open card with the readings of now (every minute, every replay step, after each read)
  const card = $('right');
  if (!card.classList.contains('show')) return;
  if (card.dataset.energy) showEnergyCard(card.dataset.energy);
  else if (card.dataset.building && bsel.id === card.dataset.building) showBuildingCard(bsel.id);
}
let replay=null;
function summary(){
  if(!replay) return en.E.campusNow(en.feed,Date.now());
  const top=[...replay.rows].map(([id,r])=>({id,kw:r.kw,name:en.feed.buildings[id].name}))
    .filter(x=>x.kw>0).sort((a,b)=>b.kw-a.kw).slice(0,5);
  return {top,totalKw:replay.total,reporting:replay.rows.size,listed:Object.keys(en.feed.buildings).length};
}
const lens=campusMode ? timeline($('timeLens'), frame=>{
  replay=frame;
  const badge=$('replayBadge');
  badge.hidden=!frame;
  badge.textContent=frame?'Replay · '+frame.label+'   ×':'';
  badge.onclick=()=>lens.reset();
  energyPins(); energyPanel(); energyCardRefresh(); requestRender();
}) : null;
function energyPanel() {  // switch, legend, "Campus right now", top users, notes
  const body = $('energyBody');
  if (!body) return;
  body.hidden = !en.on;
  $('energyOn').checked = en.on;
  if ($('energyChip')) $('energyChip').setAttribute('aria-pressed', String(en.on));
  const dash = dashUrl(null);
  $('enDash').hidden = !dash; if (dash) $('enDash').href = dashLink(cur.id);
  if (!en.on) return;
  const E = en.E;
  $('enLegend').replaceChildren(...(E ? E.ENERGY_CLASSES : []).map(k => h('span', { class: 'el' }, h('i', { class: 'edot ' + k.k }), k.label + (k.range ? ' ' + k.range : ''))),
    E ? h('span', { class: 'el' }, h('i', { class: 'edot ring' }), 'Outer ring: five largest readings') : '',
    h('span', { class:'el' }, h('i', {class:'edot approx'}), 'Hollow pin: approximate location'));
  const now = $('enNow'), top = $('enTop');
  if (!en.feed) { now.replaceChildren(h('div', { class: 'enote', text: en.status === 'failed' ? 'The energy feed could not be read just now. No readings are shown.' : 'Reading the energy feed…' })); top.replaceChildren(); return; }
  const c=summary(), time=t=>E.ptParts(t).hhmm;
  const range=replay?replay.label+' · 15 min':c.reporting?time(c.oldest)+'–'+time(c.newest)+' PT · ≤45 min':'No current readings';
  now.replaceChildren(h('div',{class:'enh',text:replay?'Recorded demand':'Reporting meters · latest sum'}),
    h('div',{class:'enbig'},h('b',{text:c.totalKw==null?'—':c.totalKw.toLocaleString('en-US',{maximumFractionDigits:1})}),' kW'),
    h('div',{class:'enote',text:c.reporting+' / '+c.listed+' feed entries · '+range}),
    h('div',{class:'v2bar'},h('i',{style:'width:'+100*c.reporting/Math.max(1,c.listed)+'%'})));
  if(en.error) now.append(h('div',{class:'scope-flag',text:'Refresh failed · previous snapshot'}));
  if(en.histError) now.append(h('div',{class:'enote',text:histNote()}));
  updateChildren(top, [h('div', { class:'enh', text:'Highest demand · kW' }), ...c.top.map((t, i) => {
    const r = en.byId.get(t.id), cr = energyPinRow(t.id, Date.now());
    return h('button', { type:'button', class:'etop', 'data-key':t.id, onclick: () => energyFocus(t.id, true) },
      h('span', { class: 'n', text: (i + 1) + '.' }), h('i', { class: 'edot ' + (cr ? cr.cls : 'na') }), h('span', { class: 'nm', text: E.scopeLabel(t.id) || t.name }),
      h('span', { class: 'kw', text: (cr && !cr.stale ? cr.rs.value : '—') + ' kW' }), r && r.no3d ? h('small', { text: 'Approx. location' }) : !r ? h('small', { text: 'not listed' }) : null);
  })]);
  const drawn = [...en.pins].filter(([id,P]) => P.anchor && P.inFeed && !en.byId.get(id).no3d).length, feedIds = Object.keys(en.feed.buildings);
  const notDrawn = feedIds.filter(id => !en.byId.has(id) || en.byId.get(id).no3d || !(en.pins.get(id) && en.pins.get(id).anchor)).map(id => (en.byId.get(id) || en.feed.buildings[id]).name || id);
  const legacy = regUrl('legacyMapUrl');
  updateChildren($('enNote'), [
    h('div', { text: 'Source: ' + E.ENERGY_SOURCE + ' (campus_energy.json, campus_energy_history.json, energy_baseline.json on the data branch, read when the layer is on and every 10 minutes while this tab is visible). ' + E.ENERGY_SOURCE_NOTE }),
    h('div', { text: 'Pins: ' + drawn + ' feed buildings on their roofs here, matched through the old campus map list (lidar roof shape or plan model, not surveyed). Feed buildings without a linked roof: ' + (notDrawn.join(', ') || 'none') + '. Where coordinates are available, a hollow pin shows the approximate location.' }),
    h('div', { text: 'A reading older than 24 h is grey: "No live reading". "Typical" is the hour-of-week median of the baseline file, as on the old map. Latest sum includes only non-partial entries up to 45 min old. Pins may show older values. Replay uses the last archived reading per entry per 15-minute interval. Gaps are never filled.' }),
    h('div', { text: 'Meter topology, forecast, water and steam, LEED and LCA panels: ' }, dash ? dashAnchor(h('a', { href: dashLink(cur.id), target: '_blank', rel: 'noopener', text: 'energy dashboard' })) : null, legacy ? ' · ' : null, legacy ? h('a', { href: legacy, target: '_blank', rel: 'noopener', text: 'legacy 2D map' }) : null)]);
}
function energySet(on, boot) {
  if (!campusMode) return;
  en.on = !!on;
  if(!en.on) lens?.reset();
  // on at page load (?layer=energy, ?bldg=): the files are read when the main thread is first idle, after the campus geometry has started
  if (en.on) { if (!en.feed) { if (boot) idleThen(energyFeed.arm, 1500); else energyLoad(); } else { energyPins(); energyAnchorsPoll(); energyFeed.arm(); } }
  else { const card = $('right'); if (card.dataset.energy) { card.classList.remove('show'); delete card.dataset.energy; } }
  energyPanel(); energyCardRefresh();
  try { const u = new URL(location.href); if (en.on) u.searchParams.set('layer', 'energy'); else u.searchParams.delete('layer'); history.replaceState(history.state, '', u); } catch (e) { /* rate limited */ }
  requestRender();
}
// shared top bar (site-bar.js): tabs carry the building (dashboard ?b=, here ?layer=energy&bldg=); its picker opens a building's energy card
if (siteBar) {
  const grimes = regById.get('grimes');
  siteBar.configure({
    href: tab => tab === 'dash' ? dashLink(cur.id) || undefined  // the chosen building (cur), also when the bar's list has no row for it
      : tab === 'grimes' && grimes && grimes.viewerUrl ? new URL(grimes.viewerUrl, registryUrl).href : undefined,
    beforeLeave: tab => { if (tab === 'dash') noteDashLeave(cur.id); },
    onPick: id => {
      if (!campusMode) { location.assign(new URL('../campus-twin/?layer=energy&bldg=' + encodeURIComponent(id), registryUrl).href); return; }
      if (en.feed) { if (!en.on) energySet(true); energyFocus(id, true); }
      else { en.focusWanted = id; if (!en.on) energySet(true); }
    }
  });
}
if (campusMode) setCur(en.focusWanted); else noteReg(entry.id);
if ($('enDash')) dashAnchor($('enDash'));
if (campusMode) setTimeout(() => idleThen(energyListLoad, 1500), 900);  // after the first frames: the map of clicked buildings to feed ids
if (campusMode && $('energyOn')) {
  $('overview').onclick=()=>{
    if(!geo) return;
    const [x,z]=llToSceneOf(geo.origin,geo.rot,37.8721,-122.259);
    const target=new THREE.Vector3(x,groundAt(x,z),z);
    fitName=null; userMoved=true;
    flyTo(target.clone().add(new THREE.Vector3(40,1030,510).multiplyScalar(Math.min(1.28,Math.max(1,1.25/camera.aspect)))),target,50);
    document.body.classList.remove('panel-open');
  };
  $('core').onclick=()=>{campusFit(false);document.body.classList.remove('panel-open')};
  $('sunMode').onchange=e=>{
    const [x,y,z,color]=({day:[.45,1,.75,0xfff1dc],warm:[-1,.54,.42,0xffc18b],cool:[1,.68,.35,0xd4eaff]})[e.target.value];
    SUN_DIR.set(x,y,z).normalize(); sun.color.setHex(color); fitShadow(10); requestRender();
  };
  let previous;
  $('eco').onchange=e=>{
    rs.eco=e.target.checked;
    if(rs.eco) previous={ao:rs.ao,shadows:rs.shadows};
    setAO(!rs.eco && previous.ao); setShadows(!rs.eco && previous.shadows);
    resize(); requestRender();
  };
  const age=()=>{if(en.on && en.feed && !replay && !document.hidden){energyPins();energyPanel();energyCardRefresh()}};
  setInterval(age,60000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){age();energyFeed.arm()}});  // back in view: ages now, files if due
  $('energyOn').addEventListener('change', () => energySet($('energyOn').checked));
  if ($('energyChip')) { $('energyChip').hidden = false; $('energyChip').addEventListener('click', () => energySet(!en.on)); }
  energySet(params.get('layer') === 'energy' || !!en.focusWanted, true);
}
$('czOn').addEventListener('change', () => setConstruction($('czOn').checked));
setTimeout(() => czStart().catch(e => { cz.status = 'failed'; console.info('construction zones not checked:', e && e.message); }), 1200);  // after the first frames; never blocks
// ?browse=1 (or ?browse=L3: that level in focus) opens Look inside once the page has settled (after the carried picture has faded)
const browseWanted = campusMode || params.get('walk') || params.has('plan') || !params.has('browse') ? undefined
  : (/^(1|true|)$/i.test(params.get('browse')) ? null : normLevel(params.get('browse')));
if (!campusMode) {
  const wp = params.get('walk');  // ?walk=L3 opens straight into walk mode on that level
  const wf = wp == null ? null : floors.includes(wp) ? wp : floors.includes('L' + wp) ? 'L' + wp : null;
  if (wf) enterWalk(wf);
  else if (params.has('plan')) enterPlan(normLevel(params.get('plan')) ?? undefined);  // ?plan=L2 (or ?plan=2, ?plan=1: soloed / main level) opens the drawing
}
// During the existing campus handoff, compile the actual clipped materials
// before the opening animation. Keep the visible model untouched.
function prepareInterior() {
  browseInit();
  preparedBands = makeBands();
  const samples = new THREE.Group(), seen = new Set();
  for (const r of records) {
    const lv = browse.levels.get(r.floor);
    if (!lv || r.ext) continue;
    for (const m of Array.isArray(r.mesh.material) ? r.mesh.material : [r.mesh.material]) {
      const material = levelMat(lv, m, r);
      if (seen.has(material)) continue;
      seen.add(material);
      samples.add(new THREE.Mesh(r.mesh.geometry, material));
    }
  }
  // compile() queues GPU work synchronously. Do not poll materials which
  // may already have been disposed if the user closed the floor view.
  const previous = renderer.getRenderTarget(), planes = renderer.clippingPlanes;
  const empty = new THREE.Scene(), clear = renderer.autoClear;
  const warm = (objects, cuts) => {
    // Three r169 uses the current clipping count for compile(), and only
    // applies local planes at draw time. Set the count with an empty pass.
    renderer.clippingPlanes = cuts;
    renderer.render(empty, camera);
    renderer.compile(objects, camera, scene);
  };
  try {
    renderer.autoClear = false;
    const normal = new THREE.Plane();
    for (const target of aoActive() ? [previous, getComposer().readBuffer] : [previous]) {
      renderer.setRenderTarget(target);
      warm(samples, [normal]);
      warm(preparedBands.root, [normal, normal]);
      warm(gltf.scene, planes);
    }
  } finally {
    renderer.clippingPlanes = planes;
    renderer.setRenderTarget(previous);
    renderer.autoClear = clear;
    renderer.shadowMap.needsUpdate = true;
  }
}
if (handoff && browseWanted !== undefined && floors.length) {
  try { prepareInterior(); } catch (e) { console.info('Interior warmup skipped', e); }
}
if (preparingDetail) { preparingDetail = false; requestRender(); }
settleHandoff();

// ---- opt-in feasibility test: Grimes as a Gaussian splat model in the campus view ---------------------------------------------------
// ?view=campus&gs=grimes[&gsl=lite|mid|full] (default lite). Without the flag nothing below runs: frame() only finds gsTick null and
// aoActive() gsNoAO false. Test data: the 29 Nov 2026 Insta360 X5 walk, an INTERIOR capture (cells index on the same-origin
// /grimes-walk/ site; 105 cells, one level of all of them in one GaussianSplats3D 0.4.7 DropInViewer, the build scan-splat.html uses).
// Near-only: fetched when the camera comes within GS_NEAR_M of the Grimes shell box (or Grimes is selected), hidden beyond GS_FAR_M and
// disposed after GS_UNLOAD_MS far away. While the splats show, the grimes-exterior shell is hidden (the capture is the inside) and AO
// is off (the AO normal pass and the output tone mapping would draw the splats wrongly). Placement chain (provisional, not surveyed):
// scan frame = Grimes BIM viewer frame (identity registration of the 29 Nov capture, twin/hosted-captures.js)
// -> APS master frame of grimes-exterior.glb: m = rotY(pi) (v - EQUIP_OFFSET), the inverse of grimes-bim-viewer.html's placement
// -> campus scene through the shell's own wrapper matrix (context.json origin + rotationDeg, terrain dy).
if (campusMode && params.get('gs') === 'grimes') {
  const GS_LIB = 'https://cdn.jsdelivr.net/npm/@mkkellogg/gaussian-splats-3d@0.4.7/build/gaussian-splats-3d.module.js';
  const GS_INDEX = '/grimes-walk/work/gaussian-building/2026-11-29/cells/20261203T124018/index.json';
  const GS_NEAR_M = 130, GS_FAR_M = 190, GS_UNLOAD_MS = 8000;
  const EQ = [-35.28, -97.16, 28.60];  // grimes-bim-viewer.html EQUIP_OFFSET (viewer = rotY(pi) master + EQ)
  const level = ['lite', 'mid', 'full'].includes(params.get('gsl')) ? params.get('gsl') : 'lite';
  const gs = { level, state: 'idle', shown: false, splats: 0, cells: 0, bytes: 0, tTrigger: null, tLoaded: null, tFirstFrame: null,
    loads: 0, unloads: 0, error: null, distM: null, farSince: null, dv: null, sortWatch: 0 };
  const note = h('div', { style: 'position:absolute;left:8px;bottom:8px;z-index:5;max-width:min(92%,460px);padding:5px 9px;border-radius:8px;'
    + 'background:rgba(10,15,26,.82);border:1px solid rgba(251,191,36,.45);color:#fde68a;font:11px/1.35 system-ui,Arial,sans-serif;pointer-events:none' });
  pane.append(note);
  const say = () => {
    const what = gs.state === 'shown' ? `${gs.splats.toLocaleString('en-US')} splats in ${gs.cells} cells, ${(gs.bytes / 1e6).toFixed(1)} MB`
      : gs.state === 'loading' ? 'loading…' : gs.state === 'error' ? 'failed: ' + gs.error : gs.state === 'hidden' ? 'loaded, hidden (camera far)' : 'waits until the camera is near Grimes';
    note.textContent = `Gaussian test · Grimes · ${level} · ${what} · interior test capture (29 Nov 2026), provisional placement, not surveyed`;
  };
  say();
  const grimesRec = () => nbShells.list.find(s => s.id === 'grimes' && s.status === 'loaded');
  const toMaster = new THREE.Matrix4().set(-1, 0, 0, EQ[0], 0, 1, 0, -EQ[1], 0, 0, -1, EQ[2], 0, 0, 0, 1);
  let GS = null;
  async function load(rec) {
    gs.state = 'loading'; gs.tTrigger = performance.now(); gs.tLoaded = gs.tFirstFrame = null; gs.loads++; say();
    try {
      GS = GS || await import(GS_LIB);
      const indexUrl = new URL(GS_INDEX, location.href);
      const index = await fetchJson(indexUrl);
      if (!index || index.layout !== 'cells' || index.frame !== 'scan-y-up-metres' || !Array.isArray(index.cells)) throw new Error('unsupported index');
      const picks = index.cells.map(c => c.levels.find(l => l.name === level)).filter(Boolean);
      const dv = new GS.DropInViewer({ sharedMemoryForWorkers: false, gpuAcceleratedSort: false, integerBasedSort: false, halfPrecisionCovariancesOnGPU: true,
        sphericalHarmonicsDegree: 0, inMemoryCompressionLevel: 1, freeIntermediateSplatData: true, dynamicScene: false,
        sceneRevealMode: GS.SceneRevealMode.Instant, sceneFadeInRateMultiplier: 1 / .003, logLevel: GS.LogLevel.None });
      gs.dv = dv;
      await dv.addSplatScenes(picks.map(l => ({ path: new URL(l.file, indexUrl).href, splatAlphaRemovalThreshold: 1 })), false);
      if (gs.dv !== dv) return;
      rec.wrap.updateMatrixWorld(true);
      dv.matrixAutoUpdate = false;
      dv.matrix.copy(rec.wrap.matrixWorld).multiply(toMaster);
      dv.updateMatrixWorld(true);
      dv.name = 'gaussian-test:grimes';
      scene.add(dv);
      gs.cells = picks.length; gs.splats = picks.reduce((s, l) => s + l.splatCount, 0); gs.bytes = picks.reduce((s, l) => s + l.bytes, 0);
      gs.tLoaded = performance.now(); gs.state = 'hidden';
      apply(rec);
    } catch (e) { gs.state = 'error'; gs.error = (e && e.message) || String(e); console.warn('Gaussian test:', e); say(); }
  }
  function apply(rec) {
    const on = gs.near && !!gs.dv && gs.state !== 'loading' && gs.state !== 'error';
    if (gs.dv) gs.dv.visible = on;
    if (on !== gs.shown) {
      gs.shown = on; gsNoAO = on; rec.wrap.visible = !on;
      if (gs.state !== 'error') gs.state = on ? 'shown' : (gs.dv ? 'hidden' : 'idle');
      shadowDirty();
    }
    say(); requestRender();
  }
  async function unload(rec) {
    const dv = gs.dv; gs.dv = null; gs.unloads++;
    if (!dv) return;
    scene.remove(dv); gs.state = 'idle'; gs.shown = false; gsNoAO = false; rec.wrap.visible = true;
    try { await dv.dispose(); } catch (e) { console.info('Gaussian test: dispose', e && e.message); }
    say(); requestRender();
  }
  const box = new THREE.Box3();
  gsTick = () => {
    const rec = grimesRec();
    if (!rec) return;
    box.copy(rec.bbox);
    gs.distM = +box.distanceToPoint(camera.position).toFixed(1);
    const near = bsel.id === 'grimes' || gs.distM < (gs.near ? GS_FAR_M : GS_NEAR_M);
    const now = performance.now();
    if (near !== gs.near) { gs.near = near; gs.farSince = near ? null : now; if (near && !gs.dv && gs.state !== 'loading') load(rec); else apply(rec); }
    if (!near && gs.dv && gs.farSince != null && now - gs.farSince > GS_UNLOAD_MS) unload(rec);
    if (gs.shown && gs.tFirstFrame == null && gs.dv.viewer.splatRenderCount > 0) gs.tFirstFrame = now;
    // the depth sort runs in a worker: draw once more when it lands (the loop otherwise sleeps with a stale order)
    if (gs.shown && !gs.sortWatch) {
      const v = gs.dv.viewer;
      let n = 0;
      const watch = () => { if (!gs.dv || gs.dv.viewer !== v) { gs.sortWatch = 0; return; } if (v.sortRunning && n++ < 600) { gs.sortWatch = requestAnimationFrame(watch); return; } gs.sortWatch = 0; if (n > 0) requestRender(); };
      gs.sortWatch = requestAnimationFrame(watch);
    }
  };
  // far-away unload also when the camera rests (gsTick only runs on drawn frames)
  setInterval(() => { const rec = grimesRec(); if (rec && !gs.near && gs.dv && gs.farSince != null && performance.now() - gs.farSince > GS_UNLOAD_MS) unload(rec); }, 1000);
  window.gsTest = { get state() { return { level, state: gs.state, shown: gs.shown, near: gs.near, distM: gs.distM, splats: gs.splats, cells: gs.cells, MB: +(gs.bytes / 1e6).toFixed(1),
    loads: gs.loads, unloads: gs.unloads, error: gs.error, loadMs: gs.tLoaded && gs.tTrigger ? Math.round(gs.tLoaded - gs.tTrigger) : null,
    firstFrameMs: gs.tFirstFrame && gs.tTrigger ? Math.round(gs.tFirstFrame - gs.tTrigger) : null, renderCount: gs.dv ? gs.dv.viewer.splatRenderCount : 0,
    matrix: gs.dv ? gs.dv.matrix.toArray().map(x => +x.toFixed(4)) : null }; },
    nearM: GS_NEAR_M, farM: GS_FAR_M };
  requestRender();
}

window.viewerState = {
  get building() { return campusMode ? null : entry.id; },
  get mode() { return campusMode ? 'campus' : 'building'; },
  get anchor() { return entry.id; },
  get buildingSelected() { return bsel.id; },
  get buildingHover() { return bsel.hover; },
  get lidarHover() { return lidarHover; },
  get nameFocus() { return bn.focus; },  // building shown first by the campus search / ?find=
  get labels() { return [...labels].map(([id, L]) => ({ id, shown: L.el.style.display !== 'none', rect: L.el.getBoundingClientRect().toJSON() })); },
  get geoCam() { return camToGeo(); },
  get camRestored() { return camRestored; },
  get arrival() { return { ...arrival, from: handoff ? handoff.from : null, picture: !!(handoff && handoff.shown) }; },
  get campusInfo() { return campusInfo; },
  get meshCount() { return meshCount; },
  get matched() { return matched; },
  get elementCount() { return Object.values(elements).filter(e => !NON_GEOMETRY.has(e.class)).length; },
  get floors() { return floors.slice(); },
  get visibleFloors() { return floors.filter(f => floorOn.get(f)); },
  get visibleMeshes() { return records.filter(r => r.mesh.visible).length; },
  get selected() { return selectedId; },
  get routeCount() { return routeLines; },
  get shell() { return shellOn; },
  get context() { return { on: ctx.available && ctx.on, available: ctx.available, terrain: terr.available && terr.on, terrainAvailable: terr.available, terrainY0: terr.available ? terr.y0 : null, tilesLoaded: ctx.tilesLoaded, tilesTotal: ctx.tilesTotal, tilesFailed: ctx.tilesFailed, groundStyle: ctx.groundStyle, groundDrawn: drawing(), trees: ctx.trees || 0, neighbours: ctx.neighbours, autoOff: ctx.autoOff }; },
  get render() { return { ao: aoActive(), edges: rs.edges, shadows: rs.shadows, phone: isPhone, edgesReady }; },
  get _debug() { return { lidar, lidarBuildingAt, lt, gm, gmU, llToScene, gltfScene: gltf.scene, scene, camera, planCam, controls, nbShells, renderer, ctx, imgU, terr, terrSurf, terrRaw, ground, THREE, sun, skyTex, edgesGeometry, get composer() { return composer; }, get gtao() { return gtao; }, requestRender }; },
  get readyAtMs() { return readyAtMs; },
  get construction() { return { on: cz.on, status: cz.status, source: cz.source, checkedAt: cz.checkedAt && cz.checkedAt.toISOString(), zones: cz.zones.length, lines: cz.lines.length, buildings: [...cz.buildings], tinted: cz.tinted, repainted: cz.repainted || 0, labels: cz.labels.length, labelsShown: cz.labels.filter(l => l.shown).length, req: cz.req, outlineSegments: cz.group.children[1] ? cz.group.children[1].geometry.attributes.position.count / 2 : 0, note: $('czNote').textContent }; },
  get roofs() { return lidar.roofStats || null; },
  get detail() { return { ground: ctx.groundData ? (ctx.groundData.detail ? 'campus-detail-ground' : ctx.groundData.kind || ctx.groundData.building || 'ground.json') : null,
    trees: { status: lt.status, cache: lt.cache || null, on: ltOn(), visible: lt.group.visible && ctx.group.visible, inFile: lt.inFile, shown: lt.shown, dropped: lt.dropped, chunks: lt.chunks, meshes: lt.meshes.length, triangles: lt.triangles, faded: lt.faded, lodHiddenTrunkMeshes: lt.lodHidden, lodNearMeshes: lt.lodNear, trianglesByLod: { ...lt.tris }, ms: { ...lt.ms }, atMs: lt.atMs },
    landmarks: { status: lm.status, placed: lm.placed, list: lm.list.map(r => ({ slug: r.slug, status: r.status, triangles: r.triangles, dist: r.dist, feet: r.feet, baseY: r.baseY, topY: r.topY })), ms: { ...lm.ms }, atMs: lm.atMs },
    colours: lidar.colourSource, hiddenLidar: [...lidar.hidden], placeNames: { on: pn.on, items: pn.items.length, shown: pn.shown || 0 },
    settled: !['loading', 'not started'].includes(lt.status) && lmSettled() }; },
  get lidar() { return { status: lidar.status, on: lidarOn(), visible: lidar.group.visible && ctx.group.visible, counts: { ...lidar.counts }, ms: { ...lidar.ms }, atMs: lidar.atMs,
    photo: lidar.photo ? { z: lidar.photo.z, tiles: lidar.photo.tiles, loaded: lidar.photo.loaded, failed: lidar.photo.failed, px: lidar.photo.px } : null, edges: !!(lidar.edges && lidar.edges.visible) }; },
  get neighbourShells() { return nbShells.list.map(s => ({ id: s.id, status: s.status, distM: s.distM, dyM: s.dyM, meshes: s.meshes || 0, ms: s.ms, atMs: s.atMs, rotDeg: s.rotDeg, offset: s.offset, hides: s.hides })); },
  get section() { return sectionOn ? clipPlane.constant : null; },
  get glbMB() { return +fmtMB(glbBytes); },
  get chip() { return $('statusChip').textContent; },
  get plan() { return { on: plan.on, level: plan.on ? plan.level : null, cutY: plan.on ? plan.cutY : null, cutM: PLAN_CUT_M, view: plan.on ? { cx: plan.cx, cz: plan.cz, half: plan.half, fitHalf: plan.fitHalf } : null, labels: plan.labels.length, labelsShown: plan.on ? (plan.labelsShown || 0) : 0 }; },
  get walk() { return { active: walk.active, floor: walk.active ? walk.floor : null, pos: [walk.x, walk.y, walk.z], yaw: walk.yaw, room: walk.room }; },
  get browse() { return { on: browse.on, active: browse.active, closing: browse.closing, level: browse.level, spread: +browse.spread.toFixed(4), touring: browse.touring, paused: browse.paused,
    animating: !!browse.anim, shell: +browse.shell.toFixed(4), elev: browse.elev, yaw: browse.yaw || 0, drifting: !!browse.drift, resumePending: !!browse.resume, gaps: browse.gaps || null, storeyH: browse.storeyH,
    sink: massSink.uSinkK.value, footprintCut: holeActive() && holeU.uHoleBox.value.z > 0,
    clearance: Number.isFinite(browse.siteTop) ? browse.levels.get(floors[0]).slabLo + browse.levels.get(floors[0]).off - browse.siteTop : null,
    bands: browse.bands ? browse.bands.slots.reduce((n, sl) => n + sl.meshes.length, 0) : 0, lid: +browse.lid.toFixed(3),
    offsets: browse.levels ? Object.fromEntries([...browse.levels].map(([f, lv]) => [f, +lv.movers.reduce((m, x) => Math.max(m, Math.abs(x.o.matrixWorld.elements[13] - (x.o.parent ? x.o.parent.matrixWorld.elements[13] : 0) - x.base.elements[13])), 0).toFixed(4)])) : {} }; },
  get energy() { return { on: en.on, status: en.status, listed: en.list ? en.list.length : 0, pins: [...en.pins.values()].filter(P => P.inFeed).length, placed: [...en.pins.values()].filter(P => P.anchor && P.inFeed).length, shown: [...en.pins.values()].filter(P => P.shown).length, top: en.top.slice(), loadedAt: en.loadedAt, generatedAt: en.feed ? en.feed.generated_at : null }; },
  get frames() { return frameCount; },
  get entering() { return { ...entering, pre: entering.pre ? { files: entering.pre.files, bytes: entering.pre.bytes, done: entering.pre.done, ms: entering.pre.ms } : null, creep: creep ? { ...creep } : null, back: { ...campusBack } }; },
  api: { select: id => select(id, { reveal: true, fly: true }), soloFloor, showAllFloors, search: q => search(q).map(r => r.id), pickAt, applyPreset, clearSelection,
    setClassOn: (c, on) => { classOn.set(c, on); applyVisibility(); }, setShell: on => { shellOn = on; applyVisibility(); },
    setContext, setTerrain, setGroundStyle, setEdges, setAO, setShadows, enterWalk, exitWalk, enterPlan, exitPlan, setPlanLevel, walkTo, walkStep, walkFloor, walkTap,
    enterBrowse, exitBrowse, focusLevel, stepLevel, startTour, stopTour, pauseTour, leaveToCampus, enterFromCampus,
    selectBuilding, clearBuilding, openBuilding, hoverAt, energySet, energyFocus, energyCardModel: id => energyRow(id), campusFit, targetUrl, flyToBuilding,
    buildingScreenPos: id => { const bb = buildingBox(id); if (!bb) return null; const c = bb.getCenter(new THREE.Vector3()); c.y = bb.min.y + 0.6 * (bb.max.y - bb.min.y); c.project(camera); const r = canvas.getBoundingClientRect(); return c.z < 1 ? [r.left + (c.x + 1) / 2 * r.width, r.top + (1 - c.y) / 2 * r.height] : null; }, walkLook: (yaw, pitch) => { walk.yaw = yaw; walk.pitch = pitch ?? walk.pitch; applyWalkCamera(); requestRender(); } }
};
