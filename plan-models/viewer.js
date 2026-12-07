// Single-page viewer for plan-derived building models (Davis Hall, McLaughlin Hall). Source: work/new-building-kit/viewer (private working copy).
// Data: GLB whose node names are element ids + <id>-plan-model.elements.json sidecar + model-config.json + route.json.
// Registry: buildings.json (paths relative to that file). Adding a building = adding a registry entry.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const $ = id => document.getElementById(id);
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
const fmtM = v => (v >= 0 ? '+' : '-') + Math.abs(v).toFixed(2) + ' m';
const fmtMB = b => (b / 1048576).toFixed(1);

// ---- class vocabulary -------------------------------------------------------------------------------------
const CLASS_LABEL = {
  room: 'Rooms', space: 'Spaces (unnumbered)', circulation: 'Circulation', wall: 'Walls', door: 'Doors',
  glazing: 'Glazing (plan lines)', column: 'Columns', stair: 'Stairs (markers)', elevator: 'Elevators (markers)',
  facade: 'Facade skin', 'facade-glass': 'Facade glass (at plan glazing)', 'facade-frame': 'Facade frames', 'facade-trim': 'Facade trim',
  roof: 'Roofs', 'roof-flat': 'Flat roof areas', 'roof-equipment': 'Roof equipment', 'roof-louvres': 'Roof louvres',
  'east-front': 'East front (columns, portico)', 'facade-glass-inferred': 'Facade glass', 'arcade-inferred': 'Arcade'
};
const INTERIOR_ORDER = ['room', 'space', 'circulation', 'wall', 'door', 'glazing', 'column', 'stair', 'elevator'];
// classes whose geometry is the exterior shell (same list as tools/preview.html, plus sidecar meta.exterior.classes)
const EXTERIOR_BASE = ['facade', 'facade-glass', 'facade-glass-inferred', 'facade-frame', 'facade-trim', 'roof', 'roof-flat',
  'roof-equipment', 'roof-louvres', 'east-front', 'arcade-inferred'];
const INFERRED = new Set(['facade-glass-inferred', 'arcade-inferred']);
const NON_GEOMETRY = new Set(['storey', 'building']);
const PROVENANCE_KEYS = ['appearanceSource', 'boundarySource', 'sourceDxf', 'drawingDate', 'layer', 'sourceHandle', 'geometry', 'method'];
const SKIP_KEYS = new Set(['class', 'floor', 'storeyElevationM', 'number', 'name', 'type', 'dept', 'areaM2', 'sqftDrawing', ...PROVENANCE_KEYS]);

const loadingEl = $('loading');
function loadError(msg) {
  loadingEl.classList.add('err');
  loadingEl.querySelector('.spinner').style.display = 'none';
  loadingEl.querySelector('.msg').textContent = msg;
  $('statusChip').textContent = 'load failed';
}
const fetchJson = async (url, optional) => {
  const r = await fetch(url);
  if (!r.ok) { if (optional) return null; throw new Error(`${url}: HTTP ${r.status}`); }
  return r.json();
};

// ---- registry ---------------------------------------------------------------------------------------------
const registryUrl = new URL('buildings.json', import.meta.url);
let registry;
try { registry = await fetchJson(registryUrl); } catch (e) { loadError('Cannot read buildings.json: ' + e.message); throw e; }
const wanted = new URLSearchParams(location.search).get('b') || registry.defaultBuilding;
const entry = registry.buildings.find(b => b.id === wanted) || registry.buildings[0];
const rel = p => new URL(p, new URL(entry.base || '', registryUrl)).href;

$('backLink').href = registry.campusMapUrl ? new URL(registry.campusMapUrl, registryUrl).href : '#';
if (!registry.campusMapUrl) $('backLink').hidden = true;
for (const b of registry.buildings) {
  $('switcher').append(h('a', { class: 'tb-btn' + (b.id === entry.id ? ' active' : ''), href: '?b=' + encodeURIComponent(b.id), text: b.name }));
}
$('title').textContent = entry.name;
$('subtitle').textContent = 'plan-derived model';
document.title = entry.name + ' · plan-derived model';
$('panelToggle').addEventListener('click', () => document.body.classList.toggle('panel-open'));

// ---- renderer / scene (render on demand) ------------------------------------------------------------------
const pane = $('viewerPane');
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.NeutralToneMapping;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a0f1a);
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 3000);
const controls = new OrbitControls(camera, canvas);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 0.9));
const sun = new THREE.DirectionalLight(0xfff1dc, 2.2);
sun.position.set(80, 120, 50);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0004;
sun.shadow.radius = 3;
Object.assign(sun.shadow.camera, { left: -90, right: 90, top: 90, bottom: -90, near: 10, far: 400 });
scene.add(sun);
const fillLight = new THREE.DirectionalLight(0xc8d8ff, 0.8);
fillLight.position.set(-70, 60, -80);
scene.add(fillLight);

let needsRender = true;
const requestRender = () => { needsRender = true; schedule(); };
let rafId = 0;
function schedule() { if (!rafId) rafId = requestAnimationFrame(frame); }
let tween = null;
function frame(t) {
  rafId = 0;
  if (tween) {
    const k = Math.min(1, (t - tween.t0) / tween.dur), e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    camera.position.lerpVectors(tween.p0, tween.p1, e);
    controls.target.lerpVectors(tween.c0, tween.c1, e);
    if (tween.f1 != null) { camera.fov = tween.f0 + (tween.f1 - tween.f0) * e; camera.updateProjectionMatrix(); }
    controls.update();
    needsRender = true;
    if (k >= 1) tween = null;
  }
  if (needsRender) { needsRender = false; renderer.render(scene, camera); }
  if (tween) schedule();  // keep going only while an animation runs; otherwise the loop sleeps
}
controls.addEventListener('change', requestRender);
function resize() {
  const w = pane.clientWidth, hgt = pane.clientHeight;
  if (w < 2 || hgt < 2) return;  // zero-size guard (hidden pane, collapsed layout)
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.setSize(w, hgt, false);
  camera.aspect = w / hgt;
  camera.updateProjectionMatrix();
  requestRender();
}
new ResizeObserver(resize).observe(pane);
addEventListener('resize', resize);
resize();

function flyTo(eye, target, fov, ms = 650) {
  tween = { t0: performance.now(), dur: ms, p0: camera.position.clone(), p1: eye.clone(), c0: controls.target.clone(), c1: target.clone(), f0: camera.fov, f1: fov ?? null };
  schedule();
}

// ---- data -------------------------------------------------------------------------------------------------
$('loading').querySelector('.msg').textContent = 'Loading ' + entry.name + '...';
let sidecar, config;
try {
  sidecar = await fetchJson(rel(entry.sidecar));
  config = (await fetchJson(rel(entry.config || 'model-config.json'), true)) || (sidecar.meta && sidecar.meta.config) || {};
} catch (e) { loadError('Cannot read model data: ' + e.message); throw e; }
const elements = sidecar.elements, meta = sidecar.meta || {};
const extMeta = meta.exterior || {};
const EXTERIOR = new Set([...EXTERIOR_BASE, ...(extMeta.classes || [])]);

let glbBytes = 0;
const gltf = await new GLTFLoader().loadAsync(rel(entry.glb), ev => {
  glbBytes = ev.loaded;
  if (ev.total) { $('bar').style.width = (100 * ev.loaded / ev.total).toFixed(1) + '%'; }
  $('loadSub').textContent = ev.total ? `${fmtMB(ev.loaded)} / ${fmtMB(ev.total)} MB` : `${fmtMB(ev.loaded)} MB`;
}).catch(e => { loadError('Cannot load model: ' + e.message); throw e; });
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
  if (ext) {
    o.castShadow = true; o.receiveShadow = true;
    const m = o.material;
    if (m && !Array.isArray(m)) {
      if (m.map) m.map.anisotropy = renderer.capabilities.getMaxAnisotropy();
      if (el.class === 'facade-glass' || el.class === 'facade-glass-inferred') { m.roughness = 0.1; m.metalness = 0; m.envMapIntensity = 1.6; }
      else if (m.name === 'roof-tile') { m.roughness = 0.75; m.metalness = 0; }
      else { m.roughness = 0.95; m.metalness = 0; }
    }
  }
});
gltf.scene.updateMatrixWorld(true);
gltf.scene.traverse(o => { o.matrixAutoUpdate = false; });  // static scene: no per-frame matrix work

const box = new THREE.Box3().setFromObject(gltf.scene);
const size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
const groundY = extMeta.groundYM != null ? extMeta.groundYM : box.min.y;
const ground = new THREE.Mesh(new THREE.CircleGeometry(400, 64), new THREE.MeshStandardMaterial({ color: 0x1c2533, roughness: 1 }));
ground.rotation.x = -Math.PI / 2;
ground.position.set(0, groundY - 0.02, 0);
ground.receiveShadow = true;
scene.add(ground);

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
const exteriorClasses = [...classCount.keys()].filter(c => EXTERIOR.has(c)).sort((a, b) => (INFERRED.has(a) - INFERRED.has(b)) || a.localeCompare(b));

// ---- section clip -----------------------------------------------------------------------------------------
const clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);  // keeps y <= constant
let sectionOn = false;
const origSide = new Map();
function setSection() {
  const on = $('sectionOn').checked;
  sectionOn = on;
  $('sectionY').disabled = !on;
  clipPlane.constant = parseFloat($('sectionY').value);
  renderer.clippingPlanes = on ? [clipPlane] : [];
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
  requestRender();
}
const sy = $('sectionY');
sy.min = box.min.y.toFixed(2); sy.max = (box.max.y + 0.1).toFixed(2); sy.step = '0.05';
sy.value = Math.min(box.max.y, (floorElev.get(floors[floors.length - 1]) ?? box.max.y) + 1.5).toFixed(2);
$('sectionOn').addEventListener('change', setSection);
sy.addEventListener('input', setSection);

// ---- visibility -------------------------------------------------------------------------------------------
function visibleRec(r) {
  return (r.floor == null || floorOn.get(r.floor) !== false) && classOn.get(r.cls) !== false && (!r.ext || shellOn);
}
let routeGroup = null;
function applyVisibility() {
  for (const r of records) r.mesh.visible = visibleRec(r);
  ground.visible = shellOn;
  if (routeGroup) for (const ln of routeGroup.children) ln.visible = routeGroup.userData.on && floorOn.get(ln.userData.floor) !== false;
  syncControls();
  requestRender();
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
}
function soloFloor(f) {
  for (const g of floors) floorOn.set(g, g === f);
  applyVisibility();
}
function showAllFloors() { for (const g of floors) floorOn.set(g, true); applyVisibility(); }

// ---- left panel: levels / layers --------------------------------------------------------------------------
for (const f of [...floors].reverse()) {
  const box = h('input', { type: 'checkbox', checked: true, title: 'Show / hide this level' });
  box.addEventListener('change', () => { floorOn.set(f, box.checked); applyVisibility(); });
  const lbl = h('span', { class: 'lbl', text: f, title: 'Solo this level', style: 'cursor:pointer' });
  lbl.addEventListener('click', () => soloFloor(f));
  const solo = h('button', { class: 'mini', type: 'button', text: 'solo', onclick: () => soloFloor(f) });
  const row = h('div', { class: 'row floor' }, box, lbl, h('span', { class: 'elev', text: fmtM(floorElev.get(f)), title: 'Storey elevation relative to L1' }),
    h('span', { class: 'n', text: String(floorCount.get(f) || 0) + ' el.', style: 'flex:1' }), solo);
  $('floors').append(row);
  floorRows.set(f, { row, box });
}
$('allFloors').addEventListener('click', showAllFloors);

function classRow(c, parent) {
  const box = h('input', { type: 'checkbox', checked: true });
  box.addEventListener('change', () => { classOn.set(c, box.checked); applyVisibility(); });
  classBoxes.set(c, box);
  const label = h('label', {}, box, h('span', { class: 't', text: CLASS_LABEL[c] || c }));
  if (INFERRED.has(c)) label.append(h('span', { class: 'tag', text: 'inferred from photos', title: 'Position, count and size are inferred from public photos, not from the plans' }));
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
  $('shellLayers').append(h('div', { class: 'note' }, 'Approximated from photos and the plan outline, not measured.'));
}

// ---- camera presets ---------------------------------------------------------------------------------------
const presets = {};
for (const [k, p] of Object.entries(extMeta.cameraPresets || {})) presets[k] = { label: p.label || k, eye: p.eye, target: p.target, fov: p.fov || 50 };
const span = Math.max(size.x, size.z);
if (!presets['photo-2']) presets['photo-2'] = { label: 'aerial', eye: [centre.x - 0.5 * span, centre.y + 0.9 * span, centre.z + 1.0 * span], target: centre.toArray(), fov: 45 };
presets.top = { label: 'top view (roof)', eye: [centre.x, centre.y + span * 1.5, centre.z + 0.01], target: centre.toArray(), fov: 40 };
const presetName = { 'photo-1': 'photo view', 'photo-2': 'aerial', top: 'top' };
function applyPreset(name, instant) {
  const p = presets[name];
  if (!p) return false;
  const eye = new THREE.Vector3().fromArray(p.eye), tgt = new THREE.Vector3().fromArray(p.target);
  if (instant) { camera.fov = p.fov; camera.updateProjectionMatrix(); camera.position.copy(eye); controls.target.copy(tgt); controls.update(); requestRender(); }
  else flyTo(eye, tgt, p.fov);
  return true;
}
for (const k of Object.keys(presets)) $('presets').append(h('button', { class: 'tb-btn', type: 'button', text: presetName[k] || k, title: presets[k].label, onclick: () => applyPreset(k) }));
camera.position.copy(centre).add(new THREE.Vector3(-0.7, 0.9, 0.9).multiplyScalar(span));
controls.target.copy(centre);
controls.update();

// ---- routes -----------------------------------------------------------------------------------------------
let routeLines = 0;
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
      const y = floorElev.get(label) + 0.35;
      // route points are building-local (x = east, y = north); GLB is X east, Z = -north
      const pts = fl.route.map(p => new THREE.Vector3(p[0], y, -p[1]));
      const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: palette[floors.indexOf(label) % palette.length] }));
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
await loadRoutes();

// ---- status chip (built from the data) --------------------------------------------------------------------
function heightsText() {
  const src = meta.heightsSource || config.heightsSource || '';
  if (config.storeyElevationsM || /section drawing/i.test(src) && !/^assumed/i.test(src)) {
    const yr = (src.match(/(\d{4}) section drawing/i) || [])[1];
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
const hlMats = new Map();  // original material -> highlighted clone
const saved = new Map();   // mesh -> original material
function highlightMaterial(m) {
  if (!hlMats.has(m)) { const c = m.clone(); if (c.emissive) { c.emissive = new THREE.Color(0xFDB515); c.emissiveIntensity = 0.7; } else c.color = new THREE.Color(0xFDB515); hlMats.set(m, c); }
  return hlMats.get(m);
}
function clearSelection() {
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
  if (INFERRED.has(el.class)) badges.append(h('span', { class: 'badge inf', text: 'inferred from photos' }));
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
  if (opts.reveal) {  // search / API: make sure the element is actually visible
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
  scene.add(hlBox);
  showCard(id);
  if (opts.fly) {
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
canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', e => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
  down = null;
  pickAt(e.clientX, e.clientY);
});
function pickAt(cx, cy) {
  const r = canvas.getBoundingClientRect();
  mouse.set((cx - r.left) / r.width * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const pool = records.filter(x => x.mesh.visible).map(x => x.mesh);
  const hits = ray.intersectObjects(pool, false);
  const hit = hits.find(hh => !sectionOn || hh.point.y <= clipPlane.constant);
  if (!hit) { clearSelection(); return null; }
  const id = idOf(hit.object);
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
let lastResults = [];
function renderResults() {
  const q = $('q').value;
  const box = $('results');
  box.replaceChildren();
  lastResults = search(q);
  if (!q.trim()) return;
  if (!lastResults.length) { box.append(h('div', { class: 'none', text: 'No room matches "' + q.trim() + '"' })); return; }
  lastResults.forEach((r, i) => {
    const el = r.el;
    const label = [el.number, el.name || el.type].filter(Boolean).join(' · ');
    box.append(h('div', { class: 'res' + (i === 0 ? ' first' : ''), onclick: () => pickResult(r.id) },
      h('b', { text: label || r.id }), h('small', { text: [el.floor, el.areaM2 != null ? el.areaM2.toFixed(0) + ' m²' : null].filter(Boolean).join(' · ') })));
  });
}
function pickResult(id) {
  select(id, { reveal: true, fly: true });
  $('q').blur();
  if (innerWidth <= 820) document.body.classList.remove('panel-open');
}
$('q').addEventListener('input', renderResults);
$('q').addEventListener('keydown', e => { if (e.key === 'Enter' && lastResults[0]) pickResult(lastResults[0].id); });

// ---- ready ------------------------------------------------------------------------------------------------
loadingEl.style.display = 'none';
syncControls();
applyPreset(presets['photo-2'] ? 'photo-2' : 'top', true);
requestRender();

window.viewerState = {
  get building() { return entry.id; },
  get meshCount() { return meshCount; },
  get matched() { return matched; },
  get elementCount() { return Object.values(elements).filter(e => !NON_GEOMETRY.has(e.class)).length; },
  get floors() { return floors.slice(); },
  get visibleFloors() { return floors.filter(f => floorOn.get(f)); },
  get visibleMeshes() { return records.filter(r => r.mesh.visible).length; },
  get selected() { return selectedId; },
  get routeCount() { return routeLines; },
  get shell() { return shellOn; },
  get section() { return sectionOn ? clipPlane.constant : null; },
  get glbMB() { return +fmtMB(glbBytes); },
  get chip() { return $('statusChip').textContent; },
  api: { select: id => select(id, { reveal: true, fly: true }), soloFloor, showAllFloors, search: q => search(q).map(r => r.id), pickAt, applyPreset, clearSelection,
    setClassOn: (c, on) => { classOn.set(c, on); applyVisibility(); }, setShell: on => { shellOn = on; applyVisibility(); } }
};
