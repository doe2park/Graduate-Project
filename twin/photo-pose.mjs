/* twin/photo-pose.mjs — lines a published 360° photo up with the Gaussian picture on screen (2026-12-28). No DOM, no three.js.

   The photos and the Gaussian model of the 29 Nov 2026 walk come from the same frames, but not from the same placement: see
   scripts/pair_photo_stations.py, whose table says where each photo stands in the model, to a few centimetres and tenths of a
   degree. That is still several pixels, so before a photo lends its detail to the picture, its position (3) and rotation (3)
   are fitted here: the view and its distances say which point every
   pixel shows, the photo is looked up in the direction of that point, and Gauss-Newton moves the photo until the locally
   normalised brightness of both agrees. This only decides where a photo is sampled; nothing is written back anywhere. */

const mul = (a, b) => [a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1], a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0], a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3], a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]];
export function matrixOf([x, y, z, w]) {   // row-major 3 x 3
  const n = Math.hypot(x, y, z, w) || 1; x /= n; y /= n; z /= n; w /= n;
  return [1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w), 2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w), 2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)];
}
const times = (a, b) => { const o = []; for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o.push(a[r*3]*b[c] + a[r*3+1]*b[c+3] + a[r*3+2]*b[c+6]); return o; };
/* photo sphere -> world: stationOrientation of scan-photo.html (axis * e57 * axis^-1 * half turn) */
export function sphereMatrix(e57) { const h = Math.SQRT1_2; return matrixOf(mul(mul(mul([-h, 0, 0, h], e57), [h, 0, 0, h]), [0, 1, 0, 0])); }
export function turned(rotation, sphere) {   // small rotation vector (radians, world axes) applied to the photo
  const a = Math.hypot(...rotation), s = a > 1e-9 ? Math.sin(a/2)/a : .5; return times(matrixOf([rotation[0]*s, rotation[1]*s, rotation[2]*s, Math.cos(a/2)]), sphere);
}
/* the photos to use at a camera position: the two nearest, not from the same spot */
export function nearestPhotos(position, photos, reach = 1.5) {
  const by = photos.map((p, i) => [Math.hypot(p[0]-position[0], p[1]-position[1], p[2]-position[2]), i]).filter(x => x[0] <= reach).sort((a, b) => a[0]-b[0]);
  if (!by.length) return null;
  const a = photos[by[0][1]], other = by.slice(1).find(([, i]) => { const b = photos[i], d = Math.hypot(a[0]-b[0], a[1]-b[1], a[2]-b[2]); return d > .12 && d < 1.6; });
  return other ? [by[0][1], other[1]] : null;
}

function box(src, w, h, r, out, tmp) {   // running mean over 2r+1, both ways, edges repeated
  const n = 1/(2*r+1);
  for (let y = 0; y < h; y++) { const o = y*w; let s = src[o]*(r+1); for (let i = 1; i <= r; i++) s += src[o+Math.min(i, w-1)];
    for (let x = 0; x < w; x++) { tmp[o+x] = s*n; s += src[o+Math.min(x+r+1, w-1)] - src[o+Math.max(x-r, 0)]; } }
  for (let x = 0; x < w; x++) { let s = tmp[x]*(r+1); for (let i = 1; i <= r; i++) s += tmp[Math.min(i, h-1)*w+x];
    for (let y = 0; y < h; y++) { out[y*w+x] = s*n; s += tmp[Math.min(y+r+1, h-1)*w+x] - tmp[Math.max(y-r, 0)*w+x]; } }
}
/* band pass, divided by its local strength (a faint band, such as the noise on a bare wall, stays faint: +16) */
function detail(img, w, h, B) {
  const {a, b, c, t} = B, n = w*h, out = new Float32Array(n);
  box(img, w, h, 1, a, t); box(img, w, h, 3, b, t); box(b, w, h, 3, c, t);
  for (let i = 0; i < n; i++) { out[i] = a[i]-c[i]; b[i] = out[i]*out[i]; }
  box(b, w, h, 7, a, t); for (let i = 0; i < n; i++) out[i] /= Math.sqrt(a[i]+16);
  return out;
}
function halve(img, w, h) {
  const W = w>>1, H = h>>1, o = new Float32Array(W*H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = 2*y*w+2*x; o[y*W+x] = (img[i]+img[i+1]+img[i+w]+img[i+w+1])/4; }
  return {data: o, w: W, h: H};
}
const PRIOR = [.03, .03, .03, .025, .025, .025];
const HOLD = .03;
export function solve6(A, b) {   // Gaussian elimination, 6 x 6
  const m = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < 6; c++) {
    let p = c; for (let r = c+1; r < 6; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    if (!(Math.abs(m[p][c]) > 1e-9)) return null; [m[c], m[p]] = [m[p], m[c]];
    for (let r = 0; r < 6; r++) if (r !== c) { const f = m[r][c]/m[c][c]; for (let k = c; k < 7; k++) m[r][k] -= f*m[c][k]; }
  }
  return m.map((r, i) => r[6]/r[i]);
}
/* view: {w, h, gray, distance (metres along the view axis, 0 = nothing there), position, matrix (camera -> world, row-major),
   tanY}; photo: {w, h, gray, position, sphere}; start: [dx, dy, dz, rx, ry, rz]. Returns {pose, score}: score = correlation of
   the two at the finest step, over the pixels that have a distance. */
export function fitPhoto(view, photo, start = [0, 0, 0, 0, 0, 0], levels = [2, 1, 0], most = 8) {
  const pyramid = [{data: view.gray, w: view.w, h: view.h}], photos = [{data: photo.gray, w: photo.w, h: photo.h}];
  for (let l = 1; l <= Math.max(...levels); l++) { const p = pyramid[l-1], q = photos[l-1]; pyramid.push(halve(p.data, p.w, p.h)); photos.push(halve(q.data, q.w, q.h)); }
  let pose = start.slice(), score = 0;
  for (const level of levels) {
    const {data, w, h} = pyramid[level], pano = photos[level], n = w*h, s = 1<<level, B = {a: new Float32Array(n), b: new Float32Array(n), c: new Float32Array(n), t: new Float32Array(n)};
    const px = new Float32Array(n), py = new Float32Array(n), pz = new Float32Array(n), ok = new Uint8Array(n), m = view.matrix, tx = view.tanY*view.w/view.h;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y*w+x, d = view.distance[Math.min(view.h-1, y*s+(s>>1))*view.w+Math.min(view.w-1, x*s+(s>>1))], z = d > 0 ? d : 5;
      const a = ((x+.5)/w*2-1)*tx*z, b = (1-(y+.5)/h*2)*view.tanY*z;
      px[i] = m[0]*a+m[1]*b-m[2]*z+view.position[0]-photo.position[0]; py[i] = m[3]*a+m[4]*b-m[5]*z+view.position[1]-photo.position[1]; pz[i] = m[6]*a+m[7]*b-m[8]*z+view.position[2]-photo.position[2]; ok[i] = d > 0 ? 1 : 0;
    }
    const want = detail(data, w, h, B), img = new Float32Array(n), P = pano.data, W = pano.w, H = pano.h;
    const look = q => {
      const r = turned(q.slice(3), photo.sphere);
      for (let i = 0; i < n; i++) {
        const X = px[i]-q[0], Y = py[i]-q[1], Z = pz[i]-q[2], a = r[0]*X+r[3]*Y+r[6]*Z, b = r[1]*X+r[4]*Y+r[7]*Z, c = r[2]*X+r[5]*Y+r[8]*Z;
        let u = Math.atan2(c, a)/(2*Math.PI); u = (u-Math.floor(u))*W-.5; const v = Math.max(0, Math.min(H-1.001, Math.acos(Math.max(-1, Math.min(1, b/Math.sqrt(a*a+b*b+c*c))))/Math.PI*H-.5));
        const x0 = Math.floor(u), y0 = Math.floor(v), f = u-x0, g = v-y0, xa = (x0+W)%W, xb = (x0+1)%W, o = y0*W, e = o+W;
        img[i] = (P[o+xa]*(1-f)+P[o+xb]*f)*(1-g)+(P[e+xa]*(1-f)+P[e+xb]*f)*g;
      }
      return detail(img, w, h, B);
    };
    for (let it = 0; it < Math.min(most, level ? 8 : 5); it++) {
      const have = look(pose), J = [];
      for (let k = 0; k < 6; k++) { const q = pose.slice(), e = (k < 3 ? .01 : .002)*s; q[k] += e; const g = look(q); for (let i = 0; i < n; i++) g[i] = (g[i]-have[i])/e; J.push(g); }
      const A = Array.from({length: 6}, () => new Array(6).fill(0)), b = new Array(6).fill(0); let gg = 0, hh = 0, gh = 0, seen = 0;
      for (let i = 0; i < n; i++) { if (!ok[i]) continue; seen++; const r = want[i]-have[i], c = 1/(1+(r/.7)*(r/.7)); gg += want[i]*want[i]; hh += have[i]*have[i]; gh += want[i]*have[i];
        for (let k = 0; k < 6; k++) { const jk = J[k][i]*c; b[k] += jk*r; for (let l = k; l < 6; l++) A[k][l] += jk*J[l][i]; } }
      score = gh/Math.sqrt(gg*hh+1e-9);
      for (let k = 0; k < 6; k++) for (let l = 0; l < k; l++) A[k][l] = A[l][k];
      /* One view can hardly tell a small shift from a small turn. The coarse levels, whose blurred bands would trade one for the
         other over many centimetres, are pulled towards the known pose; the last level only takes short steps in the directions
         the view does not settle (pulled there too, it stopped 0.25 degrees short in the test room). */
      for (let k = 0; k < 6; k++) { const hold = seen*HOLD/PRIOR[k]**2; A[k][k] += hold; if (level) b[k] -= hold*pose[k]; }
      const d = solve6(A, b); if (!d || !d.every(Number.isFinite)) break;
      pose = pose.map((v, k) => v+Math.max(k < 3 ? -.15 : -.02, Math.min(k < 3 ? .15 : .02, d[k])));
      if (Math.max(...d.slice(0, 3).map(Math.abs)) < .002*s && Math.max(...d.slice(3).map(Math.abs)) < .0002*s) break;
    }
  }
  return {pose, score};
}
/* a fit that wandered off or never matched is not used */
export function acceptable({pose, score}, least = .38) { return score >= least && Math.hypot(...pose.slice(0, 3)) < .6 && Math.hypot(...pose.slice(3)) < .07; }
