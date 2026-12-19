// Base layer (scan-splat.html ?base=1), off the main thread. Input {urls, keep, file}: file = {url, count, ranges, sha} of a
// base made in advance (twin/build-base.mjs) is read as it is; without one, or if it cannot be read, the lightest level
// of every cell (urls) is fetched and merged here, as before. Output: the decoded arrays of twin/base-core.mjs plus
// source ('file' | 'merge') and ranges[i] = [first, end) of cell i's splats (the page leaves out cells it draws in detail).
import { Matrix4, Vector3, Quaternion, Vector4 } from 'https://cdn.jsdelivr.net/npm/three@0.169.0/build/three.module.js';
import { SplatBuffer, SplatParser } from './vendor/gaussian-splats-3d-0.4.7.mjs';
import { mergeCells, decodeBase } from './base-core.mjs';

const lib = {SplatBuffer, SplatParser, Matrix4, Vector3, Quaternion, Vector4};

async function readFile(file) {
  const r = await fetch(file.url);
  if (!r.ok) throw Error('base file ' + r.status);
  const bytes = await r.arrayBuffer();
  if (file.sha && self.crypto?.subtle) {   // not on plain http other than localhost: then the count check below is all there is
    const hex = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
    if (hex !== file.sha) throw Error('base file is not the one base.json describes');
  }
  const buffer = new SplatBuffer(bytes);
  if (buffer.getSplatCount() !== file.count) throw Error('base file does not match its description');
  return decodeBase(buffer, file.ranges, lib);
}

async function merge(urls, keep) {
  const files = new Array(urls.length);
  let next = 0;
  await Promise.all(Array.from({length: 6}, async () => {
    while (next < urls.length) {
      const i = next++, r = await fetch(urls[i]);
      if (!r.ok) throw Error('base cell ' + r.status);
      files[i] = await r.arrayBuffer();
    }
  }));
  const {buffer, ranges} = mergeCells(files, keep, lib);
  return decodeBase(buffer, ranges, lib);
}

self.onmessage = async ({data: {urls, keep, file}}) => {
  try {
    let out = null, source = 'merge', fileError = null;
    if (file) try { out = await readFile(file); source = 'file'; } catch (error) { fileError = String(error); }
    if (!out) out = await merge(urls, keep);
    self.postMessage({...out, source, fileError}, [out.bytes, out.cov.buffer, out.centers.buffer, out.rgba.buffer]);
  } catch (error) {
    self.postMessage({error: String(error)});
  }
};
