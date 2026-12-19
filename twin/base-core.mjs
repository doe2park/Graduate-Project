// Base layer (scan-splat.html ?base=1): the lightest level of every cell as one splat buffer, one run of indexes per cell.
// Used by the page's worker (twin/base-merge.mjs: in the browser, when no file made in advance fits) and by
// twin/build-base.mjs (once, when the data is built; the result is published beside the cells index as base.json).
// lib = {SplatBuffer, SplatParser, Matrix4, Vector3, Quaternion, Vector4} so that both can pass their own copies.

/* keep < 1 thins the result evenly for small budgets (phones) and enlarges what is kept to cover. */
export function mergeCells(files, keep, lib) {
  const {SplatBuffer, SplatParser, Vector3, Quaternion, Vector4} = lib;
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
  if (buffer.getSplatCount() !== kept) throw Error('base merge dropped splats');
  return {buffer, ranges};
}

/* The decoded arrays the page builds a viewer from (the same as twin/cell-decode.mjs posts for a cell). */
export function decodeBase(buffer, ranges, lib) {
  const n = buffer.getSplatCount(), transform = new lib.Matrix4(), bytes = buffer.bufferData, minAlpha = 1;
  const compression = Math.max(1, buffer.compressionLevel);
  const cov = new Float32Array(6 * n), colors = new Uint16Array(0), centers = new Float32Array(3 * n), rgba = new Uint8Array(4 * n);
  buffer.fillSplatCovarianceArray(cov, transform, 0, n - 1, 0, 1);
  buffer.fillSplatCenterArray(centers, transform, 0, n - 1, 0);
  buffer.fillSplatColorArray(rgba, minAlpha, 0, n - 1, 0);
  return {bytes, cov, colors, sh: 0, compression, centers, rgba, minAlpha, ranges};
}

/* A file made in advance is used only if it is this index's cells in this order, from these lightest levels, thinned
   as this device needs. Returns the variant {url, count, ranges, sha} or null (then the page merges in the browser). */
export function pickBase(info, cells, keep, infoURL) {
  if (!info || info.schema !== 1 || !Array.isArray(info.cells) || !Array.isArray(info.variants) || info.cells.length !== cells.length) return null;
  for (let i = 0; i < cells.length; i++) {
    const c = info.cells[i], low = cells[i].levels[cells[i].levels.length - 1];
    if (!Array.isArray(c) || c[0] !== cells[i].id || c[1] !== low.count) return null;
    if (low.sha && c[2] !== low.sha) return null;   // the index names its files' SHA-256: the base must be made from those very files
  }
  for (const v of info.variants) {
    if (!v || typeof v.file !== 'string' || !/^[\w.-]+\.ksplat$/.test(v.file) || !(v.keep > 0 && v.keep <= 1) || !(Math.abs(v.keep - keep) <= 1e-9) || !Number.isSafeInteger(v.count) || v.count < 1) continue;
    const r = v.ranges;
    if (!Array.isArray(r) || r.length !== cells.length) continue;
    let at = 0, ok = true;
    for (let i = 0; i < r.length; i++) {   // one run per cell, joined, and no longer than the cell it is made from
      const p = r[i];
      if (!Array.isArray(p) || p[0] !== at || !Number.isSafeInteger(p[1]) || p[1] < at || p[1] - at > info.cells[i][1]) { ok = false; break; }
      at = p[1];
    }
    if (!ok || at !== v.count) continue;
    return {url: new URL(v.file, infoURL).href, count: v.count, ranges: r, sha: typeof v.sha256 === 'string' ? v.sha256 : null};
  }
  return null;
}
