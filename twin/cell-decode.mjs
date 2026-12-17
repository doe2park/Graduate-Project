// Static KSplat cells use an identity transform. Run the same pinned library
// conversions as the renderer, transferring the results without a second copy.
import { Matrix4 } from 'https://cdn.jsdelivr.net/npm/three@0.169.0/build/three.module.js';
import { SplatBuffer } from './vendor/gaussian-splats-3d-0.4.7.mjs';

self.onmessage = async ({data: {blob, degree}}) => {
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
    self.postMessage({bytes, cov, colors, sh, compression}, [bytes, cov.buffer, colors.buffer]);
  } catch (error) {
    self.postMessage({error: String(error)});
  }
};
