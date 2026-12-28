/* buildings/grimes/placements.json is the only place a viewer takes a capture placement from (docs/PLACEMENTS.md).
   Fails when a capture table, a copy in this checkout or a viewer disagrees with it. The published copies on the scan
   sites are compared by: python scripts/placements.py --fetch */
const {test} = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const P = require('../twin/placements.js'), RC = require('../registration-core.js'), X = require('../twin/xr-core.js'), HC = require('../twin/hosted-captures.js');
const ROOT = path.join(__dirname, '..'), read = p => fs.readFileSync(path.join(ROOT, p), 'utf8'), json = p => JSON.parse(read(p));
const doc = P.validate(json(P.PATH));
const compare = read('scan-compare.html'), xr = read('scan-xr.html'), bench = read('registration-workbench.html');
const PROVISIONAL = 'project-frame-provisional';
const clone = v => JSON.parse(JSON.stringify(v));
/* a page context around twin/placements.js: fetchJson from a table, with a log of what was asked for */
function page(files) {
  const asked = [], c = {};
  vm.createContext(c); vm.runInContext(read('twin/placements.js'), c);
  return {api: c.Placements, asked, get: p => { asked.push(p); return p in files ? Promise.resolve(clone(files[p])) : Promise.reject(new Error(p + ' 404')); }};
}

test('every capture table points at a listed file with the same date and the same provisional label', () => {
  const rows = Object.values(X.CAPTURES).map(c => ['xr-core', c.date, c.registration, c.provisional]);
  const select = vm.runInNewContext(compare.match(/function captureSelection\(search\)\{[\s\S]*?\n\}/)[0] + ';captureSelection', {URLSearchParams});
  for (const d of ['2026-05-06', '2026-09-17', '2026-10-18']) { const c = select('?capture=' + d); rows.push(['scan-compare', c.date, c.registration, c.provisional]); }
  for (const c of HC.HOSTED_CAPTURES.captures) for (const f of Object.values(c.floors)) rows.push(['hosted-captures', c.date, f.registration, true]);
  for (const m of bench.matchAll(/'(\d{4}-\d{2}-\d{2})':\{baseline:'([^']+)'/g)) rows.push(['workbench', m[1], m[2], m[1] !== '2026-05-06']);
  assert.equal(rows.length, 3 + 3 + 5 + 2);
  for (const [who, date, file, provisional] of rows) {
    const r = P.forFile(doc, file); assert.ok(r, who + ': ' + file + ' is not in ' + P.PATH);
    assert.equal(r.captureDate, date, who); assert.equal(r.status === PROVISIONAL, provisional, who + ' ' + date);
  }
  const used = new Set(rows.map(r => r[2]));
  for (const e of doc.captures) for (const f of e.files) assert.ok(used.has(f.path), f.path + ' is listed but no viewer names it');
});

test('copies in this checkout agree, and place every point exactly where the file did', () => {
  let n = 0;
  for (const e of doc.captures) for (const f of e.files) {
    if (f.path.startsWith('/') || !fs.existsSync(path.join(ROOT, f.path))) continue;
    const was = json(f.path), now = P.forFile(doc, f.path); n++;
    for (const p of [[0, 0, 0], [31.7, 6.4, -12.3], [-20, 15.2, 44]]) { assert.deepEqual(RC.apply(now, p), RC.apply(was, p)); assert.deepEqual(RC.invert(now, p), RC.invert(was, p)); }
    assert.deepEqual(X.bimRootTransform(now), X.bimRootTransform(was)); assert.equal(now.status, was.status);
  }
  assert.ok(n >= 1, 'the May file is in the repository');
});

test('borrowed placements follow the entry they borrow from: a survey changes one entry', () => {
  const d = clone(doc); d.captures[0].translation[0] += 1; d.captures[0].status = 'surveyed'; P.validate(d);
  const oct = P.forFile(d, 'scan-assets/captures/2026-10-18/registration.json');
  assert.equal(oct.translation[0], doc.captures[0].translation[0] + 1); assert.equal(oct.status, PROVISIONAL, 'borrowing does not make it surveyed');
  assert.deepEqual(P.forFile(d, '/grimes-photos-1129-b/L2/registration.json').translation, [0, 0, 0]);
});

test('listed files come from the definition, others are read, and a missing definition is an error', async () => {
  const local = {rotationYDegrees: 3, translation: [1, 2, 3], scale: 1, status: PROVISIONAL}, mine = 'capture-local/x/registration.json';
  const a = page({[P.PATH]: doc, [mine]: local});
  assert.deepEqual(clone(await a.api.registration('alignment-analysis/accepted-registration.json', a.get)).translation, doc.captures[0].translation);
  assert.deepEqual(clone(await a.api.registration(mine, a.get)), local);
  assert.deepEqual(a.asked, [P.PATH, mine], 'the definition is read once');
  const b = page({'alignment-analysis/accepted-registration.json': local});
  await assert.rejects(b.api.registration('alignment-analysis/accepted-registration.json', b.get), /placements\.json 404/);
  await assert.rejects(b.api.registration('alignment-analysis/accepted-registration.json', b.get)); assert.equal(b.asked.length, 2, 'a failed read is tried again');
});

test('a broken definition is refused', () => {
  for (const [why, f] of [['status', d => { d.captures[0].status = 'good'; }], ['number', d => { d.captures[0].translation = [1, 2]; }], ['scale', d => { d.captures[3].scale = .98; }],
    ['both', d => { d.captures[1].rotationYDegrees = 0; }], ['unknown', d => { d.captures[1].sameAs = 'x'; }], ['chain', d => { d.captures[1].sameAs = '2026-10-18'; }],
    ['twice', d => { d.captures[1].files = clone(d.captures[0].files); }], ['source', d => { delete d.captures[0].source; }]]) {
    const d = clone(doc); f(d); assert.throws(() => P.validate(d), undefined, why);
  }
});

test('viewers ask the definition and carry no capture transform of their own', () => {
  for (const [name, src, calls] of [['scan-compare', compare, 1], ['scan-xr', xr, 2], ['workbench', bench, 1]]) {
    assert.ok(src.includes(`<script src="twin/placements.js?v=${name === 'scan-xr' ? 2 : 1}"></script>`), name);   // v=2 has modelFrame
    assert.equal(src.split('Placements.registration(').length - 1, calls, name);
    assert.doesNotMatch(src, /(fetchJson|scanAssetURL)\((cfg|capture)\.(registration|baseline)\)/, name);
  }
  const pages = fs.readdirSync(ROOT).filter(f => f.endsWith('.html')).concat(fs.readdirSync(path.join(ROOT, 'twin')).filter(f => /\.m?js$/.test(f)).map(f => 'twin/' + f));
  for (const f of pages) assert.doesNotMatch(read(f), /35\.2326|25\.1068|0\.08168/, f + ' repeats the May transform');
});

test('the display offset of the standalone mesh page is the recorded one', () => {
  const o = doc.displayOffsets.find(x => x.id === 'scan-bim-standalone-mesh'), all = [...read('scan-bim.html').matchAll(/\{x:([-\d.]+),y:([-\d.]+),z:([-\d.]+),yaw:([-\d.]+)\}/g)].map(m => m.slice(1).map(Number));
  const own = all.filter(v => v.some(x => x)); assert.ok(own.length >= 2);
  for (const v of own) assert.deepEqual(v, [o.x, o.y, o.z, o.yaw]);
});

test('every copy of the model export offset is the recorded one', () => {
  const [x, y, z] = doc.modelFrame.translation, n = v => String(v).replace('.', '\\.') + '0?';
  const want = new RegExp(`${n(x)}\\s*,\\s*(?:"?y"?\\s*:\\s*)?${n(y)}\\s*,\\s*(?:"?z"?\\s*:\\s*)?${n(z)}(?!\\d)`), named = /(EQUIP_OFFSET|VIEWER_OFFSET)\s*=\s*[[({]([^\])}]*)/g;
  for (const f of doc.modelFrame.copies) {
    const s = read(f); assert.match(s, want, f);
    for (const m of s.matchAll(named)) assert.match(m[2], want, f + ' ' + m[1]);
  }
  /* a page or shared script that carries the numbers without being listed would not be compared */
  const files = fs.readdirSync(ROOT).filter(f => f.endsWith('.html')).concat(fs.readdirSync(path.join(ROOT, 'twin')).filter(f => /\.m?js$/.test(f)).map(f => 'twin/' + f));
  for (const f of files) if (!doc.modelFrame.copies.includes(f)) assert.doesNotMatch(read(f), want, f + ' carries the offset but is not listed');
});

test('the model frame is read with the same one read, and a broken one is refused', async () => {
  const a = page({[P.PATH]: doc});
  assert.deepEqual(clone(await a.api.modelFrame(a.get)), {rotationYDegrees: 180, translation: doc.modelFrame.translation, scale: 1});
  (await a.api.modelFrame(a.get)).translation[0] = 0; assert.equal((await a.api.modelFrame(a.get)).translation[0], doc.modelFrame.translation[0], 'a caller cannot change it');
  await a.api.registration('alignment-analysis/accepted-registration.json', a.get); assert.deepEqual(a.asked, [P.PATH]);
  await assert.rejects(page({}).api.modelFrame(p => Promise.reject(new Error(p + ' 404'))), /placements\.json 404/);
  for (const f of [d => { delete d.modelFrame; }, d => { d.modelFrame.translation = [1, 2]; }, d => { d.modelFrame.scale = .98; }]) { const d = clone(doc); f(d); assert.throws(() => P.validate(d), /model frame/); }
});

test('the BIM to campus link is the surveyed one the campus viewer reads', () => {
  assert.equal(doc.campus.status, 'surveyed'); assert.equal(doc.campus.definedIn, 'plan-models/grimes/context.json');
  const c = json(doc.campus.definedIn), g = json('plan-models/buildings.json');
  assert.ok(Number.isFinite(c.origin.lat) && Number.isFinite(c.origin.lon) && Number.isFinite(c.rotationDeg)); assert.ok(c.survey.points.length >= 4 && c.survey.rmsM < .05);
  const grimes = Object.values(g).flat().find(b => b && b.id === 'grimes'); assert.equal(grimes.base + grimes.context, 'grimes/context.json');
  assert.equal(json('buildings/grimes/manifest.json').location.lat, 37.87305, 'recorded as a pin, not a placement');
});

test('the photo to Gaussian table is recorded as an unsurveyed offset on every Nov 29 floor', () => {
  const k = doc.knownOffsets[0], t = json(k.table); assert.equal(k.status, 'appearance-only'); assert.equal(t.capture, '2026-11-29'); assert.match(t.status, /not surveyed/);
  assert.deepEqual(Object.keys(k.floors).sort(), Object.keys(HC.HOSTED_CAPTURES.captures[0].floors).sort());
});
