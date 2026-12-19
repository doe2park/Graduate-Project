// Makes the base layer of a cells index in advance, so the page does not merge 100+ files on every visit:
//   node twin/build-base.mjs <cells index.json URL or path> <output folder> [device budgets, default 3000000,1000000]
// Writes base.json and one base-<count>.ksplat per budget; publish them in the folder of index.json. The page
// (scan-splat.html ?base=1) uses them only if they match the index (twin/base-core.mjs pickBase), else merges as before.
// The merge is the page's own (twin/base-core.mjs), with the page's own library, fetched as the page fetches it.
import { register } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { createHash } from 'node:crypto';

register('data:text/javascript,' + encodeURIComponent(`
export function resolve(s, c, next) { return /^https:/.test(s) ? {url: s, shortCircuit: true} : /^https:/.test(c.parentURL || '') ? {url: new URL(s, c.parentURL).href, shortCircuit: true} : next(s, c); }
export async function load(url, c, next) { if (!/^https:/.test(url)) return next(url, c); const r = await fetch(url); if (!r.ok) throw Error(url + ' ' + r.status); return {format: 'module', source: await r.text(), shortCircuit: true}; }
`));

const BASE_SHARE = .5;   // as in scan-splat.html
const [source, out, budgetsArg] = process.argv.slice(2);
if (!source || !out) { console.error('usage: node twin/build-base.mjs <index.json URL or path> <output folder> [budgets]'); process.exit(2); }
const budgets = (budgetsArg || '3000000,1000000').split(',').map(Number);
const indexURL = /^https?:/.test(source) ? new URL(source) : pathToFileURL(path.resolve(source));
const read = async url => url.protocol === 'file:' ? (await readFile(url)).buffer : await (async r => { if (!r.ok) throw Error(url + ' ' + r.status); return r.arrayBuffer(); })(await fetch(url));

const THREE = await import('https://cdn.jsdelivr.net/npm/three@0.169.0/build/three.module.js');
const GS = await import('./vendor/gaussian-splats-3d-0.4.7.mjs');
const {mergeCells, pickBase} = await import('./base-core.mjs');
const lib = {SplatBuffer: GS.SplatBuffer, SplatParser: GS.SplatParser, Matrix4: THREE.Matrix4, Vector3: THREE.Vector3, Quaternion: THREE.Quaternion, Vector4: THREE.Vector4};

const index = JSON.parse(Buffer.from(await read(indexURL)).toString('utf8'));
if (index.schema !== 1 || index.layout !== 'cells') throw Error('not a cells index');
const low = index.cells.map(c => [...c.levels].sort((a, b) => b.splatCount - a.splatCount).at(-1));   // the page's order: heaviest first, the last is the lightest
const total = low.reduce((n, l) => n + l.splatCount, 0);
const files = [];
for (let i = 0; i < low.length; i += 6) files.push(...await Promise.all(low.slice(i, i + 6).map(l => read(new URL(l.file, indexURL)))));
const sha = b => createHash('sha256').update(Buffer.from(b)).digest('hex'), hashes = files.map(sha);
low.forEach((l, i) => { if (typeof l.sha256 === 'string' && l.sha256 !== hashes[i]) throw Error('the index names another file than ' + l.file); });
await mkdir(out, {recursive: true});
const info = {schema: 1, note: 'Base layer made in advance by twin/build-base.mjs from the lightest level of every cell of index.json; ranges[i] = [first, end) of cell i; cells[i] = [id, Gaussians, SHA-256 of the cell file it was made from].',
  made: new Date().toISOString(), cells: index.cells.map((c, i) => [c.id, low[i].splatCount, hashes[i]]), variants: []};
const seen = new Set();
for (const budget of budgets) {
  const keep = Math.min(1, BASE_SHARE * budget / total);
  if (seen.has(keep)) continue;
  seen.add(keep);
  const {buffer, ranges} = mergeCells(files.map(f => f.slice(0)), keep, lib), count = buffer.getSplatCount(), sha256 = sha(buffer.bufferData), file = `base-${count}-${sha256.slice(0, 12)}.ksplat`;   // the name changes with the content: no stale cached copy
  await writeFile(path.join(out, file), Buffer.from(buffer.bufferData));
  info.variants.push({budget, keep, count, file, bytes: buffer.bufferData.byteLength, sha256, ranges});
  console.log(file, count, 'splats', (buffer.bufferData.byteLength / 1e6).toFixed(1), 'MB', 'keep', keep);
}
await writeFile(path.join(out, 'base.json'), JSON.stringify(info));
const cells = index.cells.map((c, i) => ({id: c.id, levels: [{count: low[i].splatCount, sha: low[i].sha256 || null}]}));
for (const v of info.variants) if (!pickBase(info, cells, v.keep, 'http://localhost/base.json')) throw Error('the page would not accept ' + v.file);
console.log('base.json', info.variants.length, 'variant(s) for', index.cells.length, 'cells,', total, 'splats at the lightest level');
