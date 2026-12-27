/* twin/frame-queue.mjs: a BIM layer is unpacked a few ms per frame in the Overlay, and at once elsewhere (no browser needed). */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createFrameQueue, spreadLoading} from '../twin/frame-queue.mjs';

function clock() { const c = {t: 0, frames: 0}; return {c, now: () => c.t, frame: async () => { c.frames++; c.t += 10; }}; }
test('jobs run in order, at most the budget per frame', async () => {
  const {c, now, frame} = clock(), done = [], q = createFrameQueue({budget: () => 6, now, frame});
  const all = await Promise.all(Array.from({length: 10}, (_, i) => q(() => { c.t += 2; done.push([i, c.frames]); return i * i; })));
  assert.deepEqual(all, Array.from({length: 10}, (_, i) => i * i)); assert.deepEqual(done.map(d => d[0]), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const per = done.reduce((m, [, f]) => { m[f] = (m[f] || 0) + 1; return m; }, {}); assert.deepEqual(Object.values(per), [3, 3, 3, 1]);
});
test('not in the Overlay: no waiting for frames; switching over empties the queue', async () => {
  const {c, now, frame} = clock(); let on = false; const q = createFrameQueue({active: () => on, budget: () => 1, now, frame});
  await Promise.all([1, 2, 3].map(() => q(() => { c.t += 5; }))); assert.equal(c.frames, 0);
  on = true; const jobs = [1, 2, 3, 4, 5].map(i => q(() => { c.t += 5; if (i === 2) on = false; })); await Promise.all(jobs); assert.equal(c.frames, 2);
});
test('a job that fails rejects its own promise and the rest go on', async () => {
  const {now, frame} = clock(), q = createFrameQueue({now, frame});
  const r = await Promise.allSettled([q(() => { throw Error('one'); }), q(async () => { throw Error('two'); }), q(() => 3)]);
  assert.deepEqual(r.map(x => x.status), ['rejected', 'rejected', 'fulfilled']); assert.equal(await q(() => 4), 4, 'usable again');
});
test('loader hooks: parts and worker answers take their turn; a worker is wrapped once', async () => {
  const order = [], queue = job => { order.push('turn'); return Promise.resolve(job()); }, answers = [], worker = {onmessage(e) { answers.push([this === worker, e]); }};
  let plugin; const draco = {_getWorker(id) { assert.equal(this, draco); return Promise.resolve(worker); }};
  spreadLoading({register: f => { plugin = f({loadMesh: i => 'mesh' + i, loadNode: i => 'node' + i}); }}, draco, queue);
  assert.equal(await plugin.loadMesh(3), 'mesh3'); assert.equal(await plugin.loadNode(4), 'node4');
  await draco._getWorker(1); await draco._getWorker(2); worker.onmessage('x'); assert.deepEqual(answers, [[true, 'x']]); assert.equal(order.length, 3);
});
test('the BIM page uses it, only in the Overlay', () => {
  const page = fs.readFileSync(new URL('../scan-bim.html', import.meta.url), 'utf8');
  assert.match(page, /spreadLoading\(loader, draco, createFrameQueue\(\{ active: \(\) => overlayOn,/);
  assert.match(fs.readFileSync(new URL('../viewer-src/bim-explorer/render-tier.mjs', import.meta.url), 'utf8'), /if \(due\(\)\) await rest\(\);/);
});
