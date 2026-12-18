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
    // Centres and base colours too (2026-12-18): filling them one splat at a time was about half of the main-thread
    // stall when a cell joins the scene. minAlpha must equal the viewer's splatAlphaRemovalThreshold for the copy to be used.
    const minAlpha = 1;
    const centers = new Float32Array(3 * n);
    const rgba = new Uint8Array(4 * n);
    buffer.fillSplatCenterArray(centers, transform, 0, n - 1, 0);
    buffer.fillSplatColorArray(rgba, minAlpha, 0, n - 1, 0);
    self.postMessage({bytes, cov, colors, sh, compression, centers, rgba, minAlpha}, [bytes, cov.buffer, colors.buffer, centers.buffer, rgba.buffer]);
  } catch (error) {
    self.postMessage({error: String(error)});
  }
};
