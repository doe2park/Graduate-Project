/* The building chosen in the 3D campus travels to the energy dashboard (bug: a click on another building, then the dashboard, showed
   Grimes). Runs the "chosen building" block of plan-models/viewer.js in a vm sandbox, checks that every dashboard link of the 3D page reads
   it, and that the dashboard says when it shows its default building. No browser needed. */
const {test} = require('node:test'); const assert = require('node:assert/strict');
const fs = require('fs'), vm = require('vm'), path = require('path');
const root = path.join(__dirname, '..');
const js = fs.readFileSync(path.join(process.env.PLAN_MODELS || path.join(root, 'plan-models'), 'viewer.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'campus-energy-dashboard.html'), 'utf8');
function slice(src, start, end) {
  const a = src.indexOf(start); assert.ok(a >= 0, 'marker missing: ' + start);
  const b = src.indexOf(end, a); assert.ok(b > a, 'end marker missing: ' + end);
  return src.slice(a, b);
}
const LIST = [{id: 'davis', reg: 'davis', name: 'Davis Hall'}, {id: 'etch', osm: 'w24024292', name: 'Etcheverry Hall'}, {id: 'cory', osm: 'r18935', name: 'Cory Hall'},
  {id: 'grimes', reg: 'grimes', name: 'Grimes Engineering Center'}];
function viewer() {
  const els = new Map(), el = id => { if (!els.has(id)) els.set(id, {id, title: '', href: '', classList: {contains: () => false, remove() {}}, dataset: {}, addEventListener() {}}); return els.get(id); };
  const bar = {cur: null, setCurrent(id) { this.cur = id; }};
  const ctx = {URL, Map, Set, Promise, console, setTimeout, $: el, document: {querySelector: () => el('dashTab')},
    registry: {energyDashboardUrl: '../campus-energy-dashboard.html', campusEnergyBuildings: 'campus-energy-buildings.json'},
    registryUrl: 'https://doe2park.github.io/Graduate-Project/plan-models/buildings.json', campusMode: true,
    camToGeo: () => [37.87, -122.25, 140, 37.871, -122.251, 100, 45], fmtCam: g => g.join(','), history: {state: null, replaceState() {}}, location: {href: 'https://x.test/'},
    siteBar: bar, regById: new Map([['davis', {name: 'Davis Hall'}], ['grimes', {name: 'Grimes Engineering Center'}]]),
    lidar: {names: {}, shown: [{id: 'w777', name: 'McCone Hall'}]}, nameOf: id => ({w777: {name: 'McCone Hall'}})[id] || null,
    fetchJsonOrNull: async () => ({buildings: LIST}), feedPoller: () => ({run() {}, ensure() {}, arm() {}}), energyRead() {}, energyCardRefresh() {}, bsel: {id: null}, clearBuilding() {}, requestRender() {}, window: {}};
  vm.createContext(ctx);
  vm.runInContext('let noteBuilding = null; const en = { list: null, byId: new Map(), byReg: new Map(), byOsm: new Map(), feed: null, status: "off" };\n'
    + slice(js, 'const regUrl = ', 'const hasHistory = ') + '\nthis.api = { cur, setCur, energyListLoad, noteReg, noteOsm, dashLink, noteBuilding: () => noteBuilding };', ctx);
  return {ctx, bar, el, api: ctx.api};
}
const b = href => href && new URL(href).searchParams.get('b');

test('a plan building chosen in 3D is the building of the dashboard link', async () => {
  const v = viewer(); await v.api.energyListLoad();
  v.api.noteBuilding()({reg: 'davis'});
  assert.equal(v.bar.cur, 'davis');
  assert.equal(b(v.api.dashLink(v.api.cur.id)), 'davis');
  assert.match(v.el('dashTab').title, /Davis Hall/);
});
test('a lidar building with a feed id carries its id; another building chosen later replaces it, never Grimes by default', async () => {
  const v = viewer(); await v.api.energyListLoad();
  v.api.setCur('etch', 'Etcheverry Hall');
  assert.equal(b(v.api.dashLink(v.api.cur.id)), 'etch');
  v.api.noteOsm('w777');  // McCone: not on the energy list
  assert.equal(v.api.cur.id, null);
  assert.equal(b(v.api.dashLink(v.api.cur.id)), null, 'no stale building and no building pretended');
  assert.match(v.el('dashTab').title, /McCone Hall is not on the energy building list/);
  assert.equal(v.bar.cur, null);
});
test('a plan building clicked before the list is in is mapped once it arrives', async () => {
  const v = viewer();
  v.api.noteReg('davis');
  assert.equal(v.api.cur.id, null);
  await v.api.energyListLoad(); await new Promise(r => setTimeout(r, 0));
  assert.equal(v.api.cur.id, 'davis');
});
test('bar tab, panel link and the notes link all read the chosen building when used', () => {
  assert.match(js, /href: tab => tab === 'dash' \? dashLink\(cur\.id\)/);
  assert.match(js, /beforeLeave: tab => \{ if \(tab === 'dash'\) noteDashLeave\(cur\.id\); \}/);
  assert.match(js, /\$\('enDash'\)\.href = dashLink\(cur\.id\)/);
  assert.match(js, /dashAnchor\(\$\('enDash'\)\)/);
  assert.match(js, /dashAnchor\(h\('a', \{ href: dashLink\(cur\.id\)/);
  assert.doesNotMatch(js, /\$\('enDash'\)\.href = dash;/, 'the panel link must not be the building-less dashboard address');
  assert.match(js, /if \(noteBuilding\) noteBuilding\(\{ reg: id \}\);/, 'a plan building card tells the bar');
  assert.match(js, /setCur\(id, name\);\n  energyEnsure\(\);/, 'an energy card tells the bar');
  assert.doesNotMatch(js, /energyPickAt = \(cx, cy\) => \{\n  if \(!en\.on/, 'a lidar roof click works with the energy layer off');
});
// ---- dashboard: the default building is labelled as the default
function dashboard(search) {
  const elements = {}; const element = id => elements[id] ??= ({id, innerHTML: '', textContent: '', value: '', hidden: true, href: 'https://example.test/source', addEventListener() {}, insertAdjacentHTML(_, v) { this.innerHTML += v; }});
  const source = fs.readFileSync(path.join(root, 'twin/element-cards.js'), 'utf8') + '\n' + html.match(/<script id="energy-model">([\s\S]*?)<\/script>/)[1];
  const ui = html.match(/<script>\nconst DATA_URL[\s\S]*?<\/script>/)[0].replace(/^<script>/, '').replace(/<\/script>$/, '').replace('load();setInterval(load,60000);', '');
  const ctx = {Intl, Date, URL, URLSearchParams, document: {getElementById: element, querySelectorAll: () => []}, location: {search, href: 'https://x.test/campus-energy-dashboard.html' + search}, history: {state: null, replaceState() {}}};
  vm.createContext(ctx); vm.runInContext(source + ui, ctx);
  // what load() does with a published snapshot
  vm.runInContext("data={buildings:{grimes:{name:'Grimes Engineering Center',kw:116.8,timestamp:'2026-10-12 20:15:01',meter:'3'},etch:{name:'Etcheverry Hall',kw:299,timestamp:'2026-10-12 20:15:01',meter:'5'}}};hist={};"
    + "if(!Object.hasOwn(data.buildings,selected)){selected='grimes';showingDefault=true};campusNames.set('evans','Evans Hall');defaultNote();", ctx);
  return {ctx, note: element('default-note')};
}
test('dashboard: ?b of a feed building shows it, without a default note', () => {
  const d = dashboard('?b=etch');
  assert.equal(vm.runInContext('selected', d.ctx), 'etch'); assert.equal(d.note.hidden, true);
});
test('dashboard: no ?b, or one without a feed row, says it shows the default building', () => {
  const none = dashboard('');
  assert.equal(none.note.hidden, false); assert.match(none.note.textContent, /No building was chosen, so this page shows Grimes Engineering Center, its default building/);
  const evans = dashboard('?b=evans');
  assert.equal(vm.runInContext('selected', evans.ctx), 'grimes'); assert.equal(evans.note.hidden, false);
  assert.match(evans.note.textContent, /^Evans Hall has no row in the energy feed \(campus_energy\.json\), so this page shows Grimes Engineering Center, its default building, instead/);
  vm.runInContext("chooseBuilding('etch')", evans.ctx);
  assert.equal(evans.note.hidden, true, 'a building chosen on the page clears the note');
});
