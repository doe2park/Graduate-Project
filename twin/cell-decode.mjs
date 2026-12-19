// Static KSplat cells use an identity transform. Run the same pinned library
// conversions as the renderer, transferring the results without a second copy.
import { Matrix4 } from 'https://cdn.jsdelivr.net/npm/three@0.169.0/build/three.module.js';
import { SplatBuffer } from './vendor/gaussian-splats-3d-0.4.7.mjs';

self.onmessage = async ({data: {blob, degree, pack}}) => {
  try {
    const bytes = await blob.arrayBuffer();
    const buffer = new SplatBuffer(bytes);
    const n = buffer.getSplatCount();
    const transform = new Matrix4();
    const sh = Math.min(degree, buffer.getMinSphericalHarmonicsDegree());
    const compression = Math.max(1, buffer.compressionLevel);
    const cov = new Float32Array(6 * n);
    const Color = compression === 2 ? Uint8Array : Uint16Array;
    const colors = new Color((sh === 2 ? 24 : sh === 1 ? 9 : 0) * n);
    buffer.fillSplatCovarianceArray(cov, transform, 0, n - 1, 0, 1);
    if (sh) buffer.fillSphericalHarmonicsArray(colors, sh, transform, 0, n - 1, 0, compression);
    // Centres and base colours too (2026-12-18): filling them one splat at a time was about half of the main-thread
    // stall when a cell joins the scene. minAlpha must equal the viewer's splatAlphaRemovalThreshold for the copy to be used.
    const minAlpha = 1;
    const centers = new Float32Array(3 * n);
    const rgba = new Uint8Array(4 * n);
    buffer.fillSplatCenterArray(centers, transform, 0, n - 1, 0);
    buffer.fillSplatColorArray(rgba, minAlpha, 0, n - 1, 0);
    if (pack === false) {   // ?prepack=0: the page uses the library's own loops
      self.postMessage({bytes, cov, colors, sh, compression, centers, rgba, minAlpha}, [bytes, cov.buffer, colors.buffer, centers.buffer, rgba.buffer]);
      return;
    }
    // The two texture layouts the library fills one splat at a time, twice, when a cell joins (2026-12-19; about 25 ms of the
    // 40 ms a 130k cell blocked the page): [colour, x, y, z] as 32-bit words, and the six half-float covariances padded to eight.
    // Same bits as SplatMesh.updateCenterColorsPaddedData / updatePaddedCompressedCovariancesTextureData (little-endian).
    const packed = new Uint32Array(4 * n), xyz = new Uint32Array(centers.buffer), word = new Uint32Array(rgba.buffer);
    for (let i = 0, k = 0, c = 0; i < n; i++, k += 4, c += 3) { packed[k] = word[i]; packed[k + 1] = xyz[c]; packed[k + 2] = xyz[c + 1]; packed[k + 3] = xyz[c + 2]; }
    const cov8 = new Uint16Array(8 * n);
    for (let i = 0, k = 0, c = 0; i < n; i++, k += 8, c += 6) { cov8[k] = cov[c]; cov8[k + 1] = cov[c + 1]; cov8[k + 2] = cov[c + 2]; cov8[k + 3] = cov[c + 3]; cov8[k + 4] = cov[c + 4]; cov8[k + 5] = cov[c + 5]; }
    self.postMessage({bytes, cov, colors, sh, compression, centers, rgba, minAlpha, packed, cov8}, [bytes, cov.buffer, colors.buffer, centers.buffer, rgba.buffer, packed.buffer, cov8.buffer]);
  } catch (error) {
    self.postMessage({error: String(error)});
  }
};
