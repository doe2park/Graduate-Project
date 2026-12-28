/* twin/bim-model.js: what scan-bim.html and scan-xr.html share to load the Grimes element layers. */
const {test} = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const B = require('../twin/bim-model.js'), P = require('../twin/placements.js');
const ROOT = path.join(__dirname, '..'), read = p => fs.readFileSync(path.join(ROOT, p), 'utf8'), json = p => JSON.parse(read(p));
const bim = read('scan-bim.html'), xr = read('scan-xr.html'), definition = json(P.PATH);
const table = src => vm.runInNewContext('(' + src.match(/const LAYERS\s*=\s*(\{[\s\S]*?\n\});/)[1] + ')');

test('every layer names files in this repository, with the size the page shows', () => {
  for (const [key, L] of Object.entries(B.LAYERS)) {
    assert.ok(json(L.json).elements, key);
    const files = L.partsManifest ? json(L.partsManifest).chunks.map(c => B.partPath(c.file)) : [L.glb], mb = files.reduce((n, f) => n + fs.statSync(path.join(ROOT, f)).size, 0) / 1e6;
    assert.ok(Math.abs(mb - L.mb) < .06, `${key}: ${mb} MB, listed ${L.mb}`); assert.ok(fs.existsSync(path.join(ROOT, L.glb)), key);
  }
  for (const key of B.OVERLAY_LAYERS) assert.ok(B.LAYERS[key], key);
});

test('the copy grimes-bim-viewer.html still has names the same files and sizes', () => {
  const viewer = JSON.parse(JSON.stringify(table(read('grimes-bim-viewer.html'))));
  assert.deepEqual(Object.keys(viewer), Object.keys(B.LAYERS));
  for (const [key, {label, ...rest}] of Object.entries(viewer)) assert.deepEqual(rest, B.LAYERS[key], key);
});

test('a page gets the layers it labels, in its order, and cannot change the shared table', () => {
  const t = B.layers({fire: 'F', duct: 'D'}); assert.deepEqual(Object.keys(t), ['fire', 'duct']);
  assert.deepEqual(t.duct, {...B.LAYERS.duct, label: 'D'}); t.duct.mb = 0; assert.equal(B.LAYERS.duct.mb, 24.5);
  assert.throws(() => B.layers({roof: 'R'}), /Unknown BIM layer: roof/); assert.throws(() => B.layers({toString: 'x'}), /Unknown/);
  const labelled = src => Object.keys(vm.runInNewContext('(' + src.match(/BimModel\.layers\((\{[\s\S]*?\})\)/)[1] + ')'));
  assert.deepEqual(labelled(bim), Object.keys(B.LAYERS)); assert.deepEqual(labelled(xr).sort(), [...B.OVERLAY_LAYERS].sort());
});

test('an export is placed exactly where the pages placed it before', async () => {
  const o = {rotation: {y: 0}, position: {set(...v) { this.v = v; }}, updateMatrixWorld(force) { this.updated = force; }};
  assert.equal(B.place(o, await P.modelFrame(async () => definition)), o);
  assert.equal(o.rotation.y, Math.PI); assert.deepEqual(o.position.v, [-35.28, -97.16, 28.60]); assert.equal(o.updated, true);
});

test('one loader set-up: workers of the page, pinned decoder, decoder fetched at once', () => {
  const log = [];
  class DRACOLoader { setWorkerLimit(n) { log.push(['workers', n]); } setDecoderPath(p) { log.push(['path', p]); } preload() { log.push(['preload']); } }
  class GLTFLoader { setDRACOLoader(d) { this.draco = d; } }
  const {loader, draco} = B.createLoader({GLTFLoader, DRACOLoader}, 3);
  assert.equal(loader.draco, draco); assert.deepEqual(log, [['workers', 3], ['path', 'https://www.gstatic.com/draco/versioned/decoders/1.5.7/'], ['preload']]);
});

test('storey keys', () => {
  for (const [info, want] of [[{levelKey: 'L3', level: 'LEVEL 01'}, 'L3'], [{levelKey: 'UNKNOWN', level: 'Level 01'}, 'L1'], [{level: 'LEVEL 4'}, 'L4'], [{level: 'LOWER LEVEL'}, 'LOWER'], [{level: 'B1'}, 'LOWER'],
    [{level: 'Mezzanine'}, 'MEZZ'], [{level: 'ROOF'}, 'ROOF'], [{level: 'LEVEL 05'}, null], [{}, null]]) assert.equal(B.elementLevel(info), want, JSON.stringify(info));
});

test('card data: one read at a time, kept for 60 s, and a file that cannot be read is no reading', async () => {
  let t = 0; const asked = [], files = {[B.FEEDS_PATH]: {elements: {}}, [B.READINGS_URL]: {meters: {76: {}}}};
  const load = B.cardData(u => { asked.push(u); return u in files ? Promise.resolve(files[u]) : Promise.reject(new Error('404')); }, () => t);
  const [a, b] = await Promise.all([load(), load()]); assert.equal(a, b); assert.equal(asked.length, 2); assert.deepEqual(a.meters, {76: {}});
  t = 59999; assert.equal(await load(), a); t = 60000; delete files[B.READINGS_URL]; delete files[B.FEEDS_PATH];
  const c = await load(); assert.equal(asked.length, 4); assert.equal(c.feeds, null); assert.deepEqual(c.meters, {});
});

test('both pages load through the module and keep no copy of what it holds', () => {
  for (const [name, s] of [['scan-bim', bim], ['scan-xr', xr]]) {
    const at = f => s.indexOf(`<script src="twin/${f}"></script>`), p = at('placements.js?v=2'), b = at('bim-model.js?v=1'); assert.ok(p > 0 && b > p && s.indexOf('<script type="module">') > b, name);   // placements v=1 has no modelFrame
    assert.doesNotMatch(s, /EQUIP_OFFSET|new DRACOLoader|new GLTFLoader|setDecoderPath|function elementLevel|buildings\/grimes\/(?:grimes-|[\w-]*elements\.json)|97\.16/, name);
    assert.match(s, /Placements\.modelFrame\(fetchJson\)/, name);
    assert.doesNotMatch(s, /\.rotation\.y\s*=\s*Math\.PI;/, name + ' places an export itself');
  }
  assert.doesNotMatch(read('twin/bim-model.js'), /97\.16|35\.28/);
  assert.equal(bim.split('BimModel.place(').length - 1, 4); assert.equal(xr.split('BimModel.place(').length - 1, 1);
});
