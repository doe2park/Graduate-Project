/* twin/photo-pose.mjs and the wiring of twin/photo-detail.mjs: finds a known photo pose in a made-up room (no browser needed). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {sphereMatrix, turned, matrixOf, nearestPhotos, fitPhoto, acceptable, solve6} from '../twin/photo-pose.mjs';
const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('the photo sphere has the orientation the photo page gives it', () => {
  const xr = createRequire(import.meta.url)('../twin/xr-core.js'), q = [-.0447, -.0249, .7028, .7096], want = matrixOf(xr.stationQuaternion(q));
  sphereMatrix(q).forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 1e-9));
});
test('a turn is a rotation about the world axis, after the photo\'s own', () => {
  const r = turned([0, Math.PI / 2, 0], [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  [[0, 0, 1], [0, 1, 0], [-1, 0, 0]].flat().forEach((v, i) => assert.ok(Math.abs(r[i] - v) < 1e-9));
});
test('the table places the photos of the walk in the model', () => {
  const t = JSON.parse(read('twin/photo-stations-2026-11-29.json')), v = Object.values(t.stations);
  assert.equal(t.capture, '2026-11-29'); assert.match(t.status, /not surveyed/); assert.ok(v.length > 1800);
  assert.ok(v.every(s => s.length === 6 && s.every(Number.isFinite) && s.slice(3).every(a => Math.abs(a) < .06)), 'small turns only');
  assert.ok(Object.keys(t.stations).every(k => /^00\d_f\d{6}$/.test(k)));
});
test('two different photos within reach, or none', () => {
  const P = [[0, 0, 0], [.05, 0, 0], [.4, 0, 0], [5, 0, 0]];
  assert.deepEqual(nearestPhotos([.1, 0, 0], P), [1, 2]); assert.equal(nearestPhotos([5, 0, 0], P), null, 'one photo cannot be checked'); assert.equal(nearestPhotos([20, 0, 0], P), null);
});
test('solve6 solves, and refuses a singular system', () => {
  const A = Array.from({length: 6}, (_, r) => Array.from({length: 6}, (_, c) => r === c ? 4 : 1 / (1 + r + c))), x = [1, -2, 3, 0, .5, 2];
  solve6(A, A.map(r => r.reduce((s, v, i) => s + v * x[i], 0))).forEach((v, i) => assert.ok(Math.abs(v - x[i]) < 1e-9));
  assert.equal(solve6(A.map(() => [0, 0, 0, 0, 0, 0]), x), null);
});
/* a 6 x 3 x 8 m room with a smooth random pattern on every surface */
const noise = (a, b, c) => 60 * (Math.sin(3.1 * a + 1.7 * Math.sin(2.3 * b)) + Math.sin(2.7 * b + 1.3 * Math.sin(3.7 * c + a)) + Math.sin(4.3 * c + 2.1 * Math.sin(1.9 * a))) / 3 + 128;
function hit(o, d) { let t = Infinity; for (let k = 0; k < 3; k++) { const lim = [3, 1.5, 4][k]; if (Math.abs(d[k]) > 1e-9) t = Math.min(t, ((d[k] > 0 ? lim : -lim) - o[k]) / d[k]); } return t; }
test('the fit finds a photo that is 4 cm and 1 degree off', () => {
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1], w = 224, h = 128, tanY = .6, eye = [.3, .1, .2], gray = new Float32Array(w * h), distance = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const d = [((x + .5) / w * 2 - 1) * tanY * w / h, (1 - (y + .5) / h * 2) * tanY, -1], t = hit(eye, d); distance[y * w + x] = t; gray[y * w + x] = noise(...eye.map((v, k) => v + d[k] * t)); }
  const sphere = sphereMatrix([0, 0, .1, .995]), told = [.1, 0, 0], off = [.02, -.03, .015], lean = [.012, -.01, .008], R = turned(lean, sphere), at = told.map((v, k) => v + off[k]), W = 1024, H = 512, pano = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const u = (x + .5) / W * 2 * Math.PI, v = (y + .5) / H * Math.PI, l = [Math.cos(u) * Math.sin(v), Math.cos(v), Math.sin(u) * Math.sin(v)], d = [0, 1, 2].map(r => R[r * 3] * l[0] + R[r * 3 + 1] * l[1] + R[r * 3 + 2] * l[2]), t = hit(at, d); pano[y * W + x] = noise(...at.map((v, k) => v + d[k] * t)); }
  const r = fitPhoto({w, h, gray, distance, position: eye, matrix: I, tanY}, {w: W, h: H, gray: pano, position: told, sphere});
  assert.ok(acceptable(r) && r.score > .9, 'score ' + r.score);
  /* what counts is where a point of the view lands in the photo: under 0.15 degrees, from 1 degree before */
  const err = pose => { const q = turned(pose.slice(3), sphere); let worst = 0; for (const [x, y] of [[.2, .2], [.8, .3], [.5, .5], [.3, .8], [.8, .8]]) { const d = [(x * 2 - 1) * tanY * w / h, (1 - y * 2) * tanY, -1], t = hit(eye, d), p = eye.map((v, k) => v + d[k] * t); const dir = (o, m) => { const e = p.map((v, k) => v - o[k]), n = Math.hypot(...e); return [0, 1, 2].map(c => (m[c] * e[0] + m[c + 3] * e[1] + m[c + 6] * e[2]) / n); }; const a = dir(at, R), b = dir(told.map((v, k) => v + pose[k]), q); worst = Math.max(worst, Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) * 180 / Math.PI); } return worst; };
  assert.ok(err([0, 0, 0, 0, 0, 0]) > .8); assert.ok(err(r.pose) < .15, 'left ' + err(r.pose));
});
test('a photo of another room is refused', () => {
  assert.equal(acceptable({pose: [0, 0, 0, 0, 0, 0], score: .2}), false); assert.equal(acceptable({pose: [.7, 0, 0, 0, 0, 0], score: .9}), false); assert.equal(acceptable({pose: [0, 0, 0, 0, .1, 0], score: .9}), false);
});
test('scan-splat uses it only at rest, for a listed capture, with a switch and an honest label', () => {
  const page = read('scan-splat.html'), mod = read('twin/photo-detail.mjs');
  assert.match(page, /detailOn=framedParam\('photo'\)!=='0'/); assert.match(page, /own\.endsWith\(c\.gaussian\.path\)/);
  assert.match(page, /if\(detail&&detailPose!==cellPose\)\{detail\.stop\(\)/, 'gone as soon as the camera moves');
  assert.match(page, /id="photoDetail"[^>]*Appearance only, not a measurement/);
  assert.doesNotMatch(mod, /postMessage\(\{[^}]*type/, 'nothing is sent to the other panes');
});
