/* twin/front-composer.mjs: draw order, shader patches, mask points and the wiring in scan-splat.html (no browser needed). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {REST, MOVING, reverseInto, patchFragment, patchVertex, cutOf, maskPoints, createFrontComposer} from '../twin/front-composer.mjs';
const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const page = read('scan-splat.html');

test('indexes are turned round over the drawn part only', () => {
  assert.deepEqual([...reverseInto(new Uint32Array(5), Uint32Array.of(9, 8, 7, 6, 5), 3)], [7, 8, 9, 0, 0]);
});
/* what the patched shaders and blend mode compute, against painting far to near */
test('near to far with the "under" operator equals far to near', () => {
  const splats = Array.from({length: 40}, (_, i) => ({a: (i * 37 % 90 + 5) / 100, c: (i * 53 % 100) / 100})), back = .1;
  let far = back; for (const s of splats) far = s.c * s.a + far * (1 - s.a);                 // splats[0] is the farthest
  let c = 0, A = 0; for (const s of [...splats].reverse()) { c += (1 - A) * s.a * s.c; A += (1 - A) * s.a; }
  assert.ok(Math.abs(c + (1 - A) * back - far) < 1e-12);
});
test('the trimmed square ends where a splat adds less than the given step', () => {
  assert.equal(cutOf(1, 1e-9), 1, 'nothing is cut without a trim');
  for (const alpha of [1, .3, .05]) { const r2 = 8 * cutOf(alpha, .5) ** 2; assert.ok(255 * alpha * Math.exp(-r2 / 2) >= .5 - 1e-9 && r2 <= 8); }
  assert.equal(cutOf(.001, .5), 0, 'a splat that never reaches the step is dropped');
});
test('mask passes come after the given shares and never after the last cell', () => {
  assert.deepEqual(maskPoints([10, 10, 10, 10, 10], [.3, .6]), [1, 2]);
  assert.deepEqual(maskPoints([100, 1, 1], [.3, .6, .9]), [0], 'one pass for several shares passed at once');
  assert.deepEqual(maskPoints([5]), []); assert.deepEqual(maskPoints([]), []);
});
test('the patches fit the shaders of the vendored library, and refuse any other', () => {
  const lib = read('twin/vendor/gaussian-splats-3d-0.4.7.mjs');
  for (const text of ['gl_FragColor = vec4(color.rgb, opacity);', 'vPosition *= sqrt8;', 'vec2 ndcOffset = vec2(vPosition.x', 'vec4 viewCenter = transformModelViewMatrix * vec4(splatCenter, 1.0);'])
    assert.ok(lib.includes(text), text);
  const v = 'void main () { vec4 viewCenter = transformModelViewMatrix * vec4(splatCenter, 1.0); vec2 ndcOffset = vec2(vPosition.x); vPosition *= sqrt8; }', f = 'void main () { gl_FragColor = vec4(color.rgb, opacity); }';
  assert.match(patchVertex(v), /basisVector1 \*= cut/); assert.match(patchFragment(f), /\* opacity, opacity\)/);
  assert.equal(patchVertex('void main () {}'), null); assert.equal(patchFragment('void main () {}'), null); assert.equal(patchFragment(f + f), null);
});
/* 2026-12-28: a cell loaded while the camera rests was sorted by the library before prepare(); its first picture was wrong */
test('prepare turns round the order the library already sorted, and every later one', () => {
  const T = new Proxy({}, {get: (_, k) => typeof k === 'string' && /^[A-Z].*[a-z]/.test(k) ? class { constructor(o) { Object.assign(this, o); } setAttribute() { return this; } copy() { return this; } dispose() {} } : k});
  const composer = createFrontComposer(T, {capabilities: {isWebGL2: true}, extensions: {has: () => true}});
  const index = {array: Uint32Array.of(4, 3, 2, 1, 0, 0), needsUpdate: false}, handed = [];
  const mesh = {geometry: {instanceCount: 5, attributes: {splatIndex: index}}, updateRenderIndexes(a, n) { handed.push([...a.subarray(0, n)]); },
    material: {uniforms: {}, vertexShader: 'void main () { vec4 viewCenter = transformModelViewMatrix * vec4(splatCenter, 1.0); vec2 ndcOffset = vec2(vPosition.x); vPosition *= sqrt8; }', fragmentShader: 'void main () { gl_FragColor = vec4(color.rgb, opacity); }'}};
  const viewer = {splatMesh: mesh};
  assert.equal(composer.prepare(viewer), true);
  assert.deepEqual([...index.array], [0, 1, 2, 3, 4, 0]); assert.equal(index.needsUpdate, true);
  mesh.updateRenderIndexes(Uint32Array.of(7, 8, 9), 3); assert.deepEqual(handed, [[9, 8, 7]]);
  assert.equal(composer.prepare(viewer), true); assert.deepEqual([...index.array], [0, 1, 2, 3, 4, 0], 'only once');
  assert.equal(composer.prepare({splatMesh: {material: {vertexShader: 'x', fragmentShader: 'y'}, geometry: {attributes: {}}}}), false);
});
test('no composer without half float targets: 8 bits per channel came out darker and grainy', () => {
  assert.equal(createFrontComposer({}, {capabilities: {isWebGL2: true}, extensions: {has: () => false}}), null);
  assert.match(read('twin/front-composer.mjs'), /type: THREE\.HalfFloatType/);
});
test('scan-splat: rest is drawn at full size with the finer limits, the old order stays available', () => {
  assert.ok(REST.trim < MOVING.trim && REST.done > MOVING.done);
  assert.match(page, /framedParam\('front'\)!=='0'&&\(!mobile\|\|framedParam\('front'\)==='1'\)/);
  assert.match(page, /moving\?frontModes\.MOVING:frontModes\.REST\),scale:moving\?AQ\.applied:1/);
  assert.match(page, /draw=cellDirty\|\|\(!!front&&drawnMoving&&t0-cellMoved>=CELL_STILL\)/, 'one full picture when the camera comes to rest');
  assert.match(page, /q\.z\.toFixed\(3\)\},\$\{q\.w\.toFixed\(3\)\}`;if\(k!==cellPose\)/, 'turning from 90 to 270 degrees is a move');
});
test('a lost download does not switch the cell decoder off', () => {
  const body = page.slice(page.indexOf('async function buildStaticCell'), page.indexOf('const buffer=new GS.SplatBuffer(data.bytes)'));
  assert.ok(body.indexOf('await fetch(src)') < body.indexOf('try{if(!data){data=await decodeCell'), 'the download is outside the decoder\'s try');
  assert.match(body, /decoder=null;decoderFailed=\+\+decoderErrors>=DECODER_TRIES/);
});
