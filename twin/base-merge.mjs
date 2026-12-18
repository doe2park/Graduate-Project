// Base layer trial (2026-12-18, scan-splat.html ?base=1). Merges the lightest level of every cell into one splat buffer,
// off the main thread, so the whole building can stay resident in a single viewer (as the one-file May 6 capture does).
// Input {urls, keep}: keep < 1 thins the result evenly for small budgets (phones) and enlarges what is kept to cover.
// Output: the same decoded arrays as cell-decode.mjs, so the page builds it through the same path as a cell, and
// ranges[i] = [first, end) of cell i's splats in the merged order (the page leaves out cells it draws in detail).
import { Matrix4, Vector3, Quaternion, Vector4 } from 'https://cdn.jsdelivr.net/npm/three@0.169.0/build/three.module.js';
import { SplatBuffer, SplatParser } from './vendor/gaussian-splats-3d-0.4.7.mjs';

self.onmessage = async ({data: {urls, keep}}) => {
  try {
    const files = new Array(urls.length);
    let next = 0;
    await Promise.all(Array.from({length: 6}, async () => {
      while (next < urls.length) {
        const i = next++, r = await fetch(urls[i]);
        if (!r.ok) throw Error('base cell ' + r.status);
        files[i] = await r.arrayBuffer();
      }
    }));
    const Splats = SplatParser.parseStandardSplatToUncompressedSplatArray(new ArrayBuffer(0)).constructor;   // the library's own array type (not exported)
    const parts = [];
    const grow = keep < 1 ? Math.min(1.6, 1 / Math.sqrt(keep)) : 1;
    const c = new Vector3(), s = new Vector3(), q = new Quaternion(), col = new Vector4();
    let acc = 0, kept = 0;
    const ranges = [];
    for (let f = 0; f < files.length; f++) {
      const b = new SplatBuffer(files[f]), m = b.getSplatCount();
      files[f] = null;
      const first = kept, part = new Splats(0);
      for (let i = 0; i < m; i++) {
        acc += keep;
        if (acc < 1) continue;
        acc -= 1;
        b.getSplatColor(i, col);
        if (col.w < 1) continue;   // the generator drops these; skip them here so the ranges stay exact
        b.getSplatCenter(i, c); b.getSplatScaleAndRotation(i, s, q);
        part.addSplatFromComonents(c.x, c.y, c.z, s.x * grow, s.y * grow, s.z * grow, q.w, q.x, q.y, q.z, col.x, col.y, col.z, col.w);
        kept++;
      }
      parts.push(part);
      ranges.push([first, kept]);
    }
    // One section per cell: the library reorders splats inside a section but writes the sections in the order given,
    // so each cell stays one run of indexes.
    const buffer = SplatBuffer.generateFromUncompressedSplatArrays(parts, 1, 1, new Vector3());
    parts.length = 0;
    const n = buffer.getSplatCount(), transform = new Matrix4(), bytes = buffer.bufferData, minAlpha = 1;
    const compression = Math.max(1, buffer.compressionLevel);
    const cov = new Float32Array(6 * n), colors = new Uint16Array(0), centers = new Float32Array(3 * n), rgba = new Uint8Array(4 * n);
    buffer.fillSplatCovarianceArray(cov, transform, 0, n - 1, 0, 1);
    buffer.fillSplatCenterArray(centers, transform, 0, n - 1, 0);
    buffer.fillSplatColorArray(rgba, minAlpha, 0, n - 1, 0);
    if (n !== kept) throw Error('base merge dropped splats');
    self.postMessage({bytes, cov, colors, sh: 0, compression, centers, rgba, minAlpha, ranges}, [bytes, cov.buffer, centers.buffer, rgba.buffer]);
  } catch (error) {
    self.postMessage({error: String(error)});
  }
};
