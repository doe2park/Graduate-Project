/* twin/photo-detail.mjs — real photo detail in the Gaussian picture while the camera stands still (2026-12-28).

   The Gaussian model was trained on small crops of the walk's 360° photos: signs, screens, carpet and wood grain are blurred
   in it although the published photos show them. When the camera rests within reach of the walked path, the two nearest
   photos are looked up through the model's own distances and drawn into the picture. A pixel only takes the photo when

     - the two photos, seen through that distance, show the same thing there (a wrong distance makes them disagree), and
     - the photo is not a smooth patch where the model has structure (the blurred privacy patches).

   Everywhere else, while moving, and beyond the reach of the photos the Gaussian picture stays as it is. The photo's broad
   tone follows the model, so the switch does not change the light. Appearance only: nothing is measured from it.

   The two photos are averaged: one alone brings its grain along (the walk was at night). Where the photos stand in the model
   comes from twin/photo-stations-<date>.json (scripts/pair_photo_stations.py), then each is fitted to the picture.

   Checked on eight views on four floors, the station's own photo held out and then compared with the picture: 25.3 -> 25.9 dB
   on average, better in six; structural similarity .855 -> .849; fine detail +17%. Weakest behind glass. Bare walls and badly
   modelled corners give the fit nothing to hold on to; the picture stays as it is there. */
import { nearestPhotos, sphereMatrix, turned, acceptable } from './photo-pose.mjs';

const VERTEX = 'varying vec2 at;void main(){at=position.xy*.5+.5;gl_Position=vec4(position.xy,0.0,1.0);}';
const FLOATS = 'precision highp float;varying vec2 at;';
const VIEW = `uniform vec3 eye;uniform mat3 cam;uniform vec2 tangent;uniform sampler2D near;
  vec3 pointAt(vec2 p){float q=max(texture2D(near,p).r,1e-3);return eye+cam*(vec3((p*2.0-1.0)*tangent,-1.0)/q);}`;
const PHOTO = `const float PI=3.141592653589793;
  vec3 photo(sampler2D t,vec3 p,vec3 from,mat3 turn,float lod){vec3 d=normalize((p-from)*turn);
    return textureLod(t,vec2(atan(d.z,d.x)/(2.0*PI),acos(clamp(d.y,-1.0,1.0))/PI),lod).rgb;}`;

export const LIMITS = Object.freeze({ reach: 1.5, still: 350, degree: 15, fade: 220, fitWidth: 448, fitEvery: .02 });

export function createPhotoDetail({ THREE, renderer, camera, composer, background = 0x101923, manifests, placements, skip = () => false, onChange = () => {}, workerURL = new URL('./photo-pose-worker.mjs', import.meta.url) }) {
  const scene = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)));
  quad.frustumCulled = false;
  const make = (body, uniforms) => new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, blending: THREE.NoBlending, vertexShader: VERTEX, fragmentShader: FLOATS + body,
    uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, v]) => [k, v && typeof v === 'object' && 'value' in v ? v : { value: v }])) });
  const back = new THREE.Vector3((background >> 16 & 255) / 255, (background >> 8 & 255) / 255, (background & 255) / 255);
  const shared = { eye: { value: new THREE.Vector3() }, cam: { value: new THREE.Matrix3() }, tangent: { value: new THREE.Vector2() }, near: { value: null }, rest: { value: null }, back: { value: back }, lod: { value: 0 },
    photoA: { value: null }, fromA: { value: new THREE.Vector3() }, turnA: { value: new THREE.Matrix3() }, photoB: { value: null }, fromB: { value: new THREE.Vector3() }, turnB: { value: new THREE.Matrix3() } };
  const M = {
    /* 1 / distance: averages and interpolates like the picture itself */
    inverse: make('uniform sampler2D t;void main(){vec4 c=texture2D(t,at);gl_FragColor=vec4(c.r>1e-4?c.a/c.r:1e-3,c.a,0.0,1.0);}', { t: null }),
    even: make(`uniform sampler2D t;uniform vec2 stride;void main(){float q=texture2D(t,at).r,s=0.0,n=0.0;
      for(int i=-4;i<=4;i++){float v=texture2D(t,at+stride*float(i)).r,d=(v-q)/(0.05*q),w=exp(-d*d);s+=w*v;n+=w;}gl_FragColor=vec4(s/n,texture2D(t,at).g,0.0,1.0);}`, { t: null, stride: new THREE.Vector2() }),
    look: make(VIEW + PHOTO + 'uniform sampler2D t;uniform vec3 from;uniform mat3 turn;uniform float lod;void main(){gl_FragColor=vec4(photo(t,pointAt(at),from,turn,lod),1.0);}',
      { ...pick('eye', 'cam', 'tangent', 'near', 'lod'), t: null, from: new THREE.Vector3(), turn: new THREE.Matrix3() }),
    small: make('uniform sampler2D rest;uniform vec3 back;void main(){vec4 c=texture2D(rest,at);gl_FragColor=vec4(c.rgb+(1.0-c.a)*back,1.0);}', pick('rest', 'back')),
    blur: make(`uniform sampler2D t;uniform vec2 stride;uniform float sigma;void main(){vec4 s=vec4(0.0);float n=0.0;
      for(int i=-8;i<=8;i++){float x=float(i)*0.3125,w=exp(-0.5*x*x);s+=w*texture2D(t,at+stride*x*sigma);n+=w;}gl_FragColor=s/n;}`, { t: null, stride: new THREE.Vector2(), sigma: 1 }),
    /* brightness of model, photo A, photo B (0-255) and how far A and B are apart after a small blur */
    light: make(`uniform sampler2D g,a,b;uniform vec2 px;const vec3 L=vec3(0.299,0.587,0.114);
      vec3 soft(sampler2D t){return 0.25*(texture2D(t,at+px*vec2(0.75,0.75)).rgb+texture2D(t,at+px*vec2(-0.75,0.75)).rgb+texture2D(t,at+px*vec2(0.75,-0.75)).rgb+texture2D(t,at-px*vec2(0.75,0.75)).rgb);}
      void main(){vec3 d=abs(soft(a)-soft(b));gl_FragColor=vec4(dot(texture2D(g,at).rgb,L),dot(texture2D(a,at).rgb,L),dot(texture2D(b,at).rgb,L),max(d.r,max(d.g,d.b)))*255.0;}`, { g: null, a: null, b: null, px: new THREE.Vector2() }),
    pairs: make('uniform sampler2D fine,broad;void main(){vec3 d=texture2D(fine,at).rgb-texture2D(broad,at).rgb;gl_FragColor=vec4(d.g*d.b,d.g*d.g,d.b*d.b,d.r*d.r);}', { fine: null, broad: null }),
    apart: make('uniform sampler2D g,a;void main(){gl_FragColor=vec4((texture2D(g,at).rgb-texture2D(a,at).rgb)*255.0,1.0);}', { g: null, a: null }),
    trust: make(`uniform sampler2D broad,pairs,apart,near;void main(){vec4 n=texture2D(pairs,at);vec3 e=abs(texture2D(apart,at).rgb);float far=max(e.r,max(e.g,e.b));
      float same=(n.r+8.0)/(sqrt(max(n.g*n.b,0.0))+8.0),model=sqrt(max(n.a,0.0)),real=sqrt(max(n.g,0.0));
      float w=(1.0-smoothstep(12.0,28.0,texture2D(broad,at).a))*smoothstep(0.35,0.65,same)*smoothstep(0.85,0.95,texture2D(near,at).g);
      gl_FragColor=vec4(w,smoothstep(18.0,35.0,far)*smoothstep(0.8,1.3,(model+0.5)/(real+0.5)),1.0-smoothstep(15.0,30.0,far),1.0);}`, { broad: null, pairs: null, apart: null, near: shared.near }),
    settle: make('uniform sampler2D trust,wide;void main(){vec4 t=texture2D(trust,at);gl_FragColor=vec4(t.r*(1.0-clamp(2.0*texture2D(wide,at).g,0.0,1.0)),t.b,0.0,1.0);}', { trust: null, wide: null }),
    tone: make('uniform sampler2D weight,g,a;void main(){vec4 w=texture2D(weight,at);float m=w.r*w.g+1e-3;gl_FragColor=vec4((texture2D(g,at).rgb-texture2D(a,at).rgb)*m,m);}', { weight: null, g: null, a: null }),
    show: make(VIEW + PHOTO + `uniform sampler2D rest,weight,tone,photoA,photoB;uniform vec3 back,fromA,fromB;uniform mat3 turnA,turnB;uniform float lod,fade;
      vec3 crisp(sampler2D t,vec3 p,vec3 from,mat3 turn){vec2 n=vec2(textureSize(t,0));vec3 d=normalize((p-from)*turn);vec2 q=vec2(atan(d.z,d.x)/(2.0*PI),acos(clamp(d.y,-1.0,1.0))/PI)*n;   // Catmull-Rom: the screen has 2-4 times the photo's pixels
        vec2 m=floor(q-0.5)+0.5,f=q-m,w0=f*(-0.5+f*(1.0-0.5*f)),w1=1.0+f*f*(-2.5+1.5*f),w2=f*(0.5+f*(2.0-1.5*f)),w3=f*f*(-0.5+0.5*f),w=w1+w2,a=(m-1.0)/n,b=(m+w2/w)/n,c=(m+2.0)/n;
        vec3 s=textureLod(t,vec2(b.x,a.y),0.0).rgb*w.x*w0.y+textureLod(t,vec2(a.x,b.y),0.0).rgb*w0.x*w.y+textureLod(t,b,0.0).rgb*w.x*w.y+textureLod(t,vec2(c.x,b.y),0.0).rgb*w3.x*w.y+textureLod(t,vec2(b.x,c.y),0.0).rgb*w.x*w3.y;
        vec3 near=clamp(s/(w.x*w0.y+w0.x*w.y+w.x*w.y+w3.x*w.y+w.x*w3.y),0.0,1.0);return lod>0.0?textureLod(t,q/n,lod).rgb:near;}
      void main(){vec4 c=texture2D(rest,at);vec3 g=c.rgb+(1.0-c.a)*back;float w=texture2D(weight,at).r*fade;if(w<0.004){gl_FragColor=vec4(g,1.0);return;}
        vec3 p=pointAt(at);vec4 t=texture2D(tone,at);gl_FragColor=vec4(mix(g,mix(crisp(photoA,p,fromA,turnA),crisp(photoB,p,fromB,turnB),0.5)+t.rgb/max(t.a,1e-4),w),1.0);}`,
      { ...pick('eye', 'cam', 'tangent', 'near', 'lod', 'rest', 'back', 'photoA', 'fromA', 'turnA', 'photoB', 'fromB', 'turnB'), weight: null, tone: null, fade: 1 })
  };
  function pick(...names) { return Object.fromEntries(names.map(n => [n, shared[n]])); }

  /* passes and their targets */
  const targets = new Map(), size = new THREE.Vector2();
  function target(name, w, h) {
    let t = targets.get(name);
    if (t && t.width === w && t.height === h) return t;
    t?.dispose();
    t = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false });
    targets.set(name, t); return t;
  }
  function pass(material, to, values = {}) {
    for (const [k, v] of Object.entries(values)) material.uniforms[k].value = v;
    const auto = renderer.autoClear; renderer.autoClear = false; quad.material = material;
    renderer.setRenderTarget(to); renderer.render(quad, scene); renderer.setRenderTarget(null); renderer.autoClear = auto;
    return to?.texture;
  }
  const step = new THREE.Vector2();
  function blur(name, texture, w, h, sigma) {
    pass(M.blur, target('blur' + w, w, h), { t: texture, sigma, stride: step.set(1 / w, 0) });
    return pass(M.blur, target(name, w, h), { t: targets.get('blur' + w).texture, sigma, stride: step.set(0, 1 / h) });
  }

  /* photos: textures of the last few, fits by station */
  const textures = new Map(), fits = new Map(), waiting = new Map();
  let worker = null, asked = 0, photos = null, loading = null, off = false, error = null;
  function ask(message, transfer) {
    if (!worker) { worker = new Worker(workerURL, { type: 'module' });
      worker.onmessage = ({ data }) => { const w = waiting.get(data.id); waiting.delete(data.id); if (data.error) w?.reject(Error(data.error)); else w?.resolve(data); };
      worker.onerror = e => { off = true; error = e.message || 'worker failed'; for (const w of waiting.values()) w.reject(Error(error)); waiting.clear(); }; }
    return new Promise((resolve, reject) => { waiting.set(++asked, { resolve, reject }); worker.postMessage({ id: asked, ...message }, transfer || []); });
  }
  async function list() {
    const all = [], placed = await fetch(placements).then(r => { if (!r.ok) throw Error('photo stations ' + r.status); return r.json(); }), seen = new Set();
    for (const r of await Promise.allSettled(manifests.map(async url => { const a = await fetch(url); if (!a.ok) throw Error('photo list ' + a.status); return { url, data: await a.json() }; }))) {
      if (r.status !== 'fulfilled') continue;
      for (const s of r.value.data.stations || []) if (/^[\w.-]+\.jpe?g$/i.test(s.file) && s.e57Quaternion?.length === 4 && placed.stations[s.id]?.length === 6 && !seen.has(s.id) && !skip(s)) {
        const [x, y, z, ...turn] = placed.stations[s.id]; seen.add(s.id);   // where the photo stands in the model, not where the photo page puts it
        all.push({ id: s.id, url: new URL(s.file, r.value.url).href, at: [x, y, z], sphere: turned(turn, sphereMatrix(s.e57Quaternion)) });
      }
    }
    if (!all.length) throw Error('no photo list');
    return all;
  }
  async function texture(p) {
    let e = textures.get(p.url);
    if (e) { textures.delete(p.url); textures.set(p.url, e); return e; }
    e = ask({ load: p.url }).then(({ bitmap }) => {
      const t = new THREE.Texture(bitmap); t.colorSpace = THREE.NoColorSpace; t.wrapS = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.flipY = false; t.generateMipmaps = true; t.needsUpdate = true;
      renderer.initTexture(t); bitmap.close?.(); return t;
    });
    textures.set(p.url, e); e.catch(() => textures.delete(p.url));
    while (textures.size > 4) { const [k, old] = textures.entries().next().value; textures.delete(k); old.then(t => { if (shared.photoA.value !== t && shared.photoB.value !== t) t.dispose(); }).catch(() => {}); }
    return e;
  }

  /* one resting place */
  let run = 0, state = 'idle', shownAt = 0, last = null;
  const stop = () => { run++; if (state !== 'idle') { state = 'idle'; last = null; } };
  /* the view for the fit: brightness of the picture at rest and its distances, read back small */
  function readView(distance) {
    renderer.getDrawingBufferSize(size);
    const w = LIMITS.fitWidth, h = Math.max(64, Math.round(w * size.y / size.x / 4) * 4), n = w * h, gray = new Float32Array(n), far = new Float32Array(n);
    const read = texture => { const b = new Uint16Array(n * 4); renderer.readRenderTargetPixels(texture, 0, 0, w, h, b); return b; }, f = THREE.DataUtils.fromHalfFloat;
    pass(M.small, target('fit', w, h)); blur('fitSoft', targets.get('fit').texture, w, h, .7);
    const c = read(targets.get('fitSoft')), d = (pass(M.inverse, target('fit', w, h), { t: distance }), read(targets.get('fit')));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, k = ((h - 1 - y) * w + x) * 4; gray[i] = 255 * (f(c[k]) * .299 + f(c[k + 1]) * .587 + f(c[k + 2]) * .114); const q = f(d[k]); far[i] = f(d[k + 1]) > .85 && q > .01 ? 1 / q : 0; }
    const m = camera.matrixWorld.elements;
    return { w, h, gray, distance: far, tanY: shared.tangent.value.y, position: [m[12], m[13], m[14]], matrix: [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]] };
  }
  const guess = p => { let best = 4, pose = null; for (const f of fits.values()) if (f.ok) { const d = Math.hypot(f.at[0] - p.at[0], (f.at[1] - p.at[1]) * 2, f.at[2] - p.at[2]); if (d < best) { best = d; pose = f.pose; } } return pose; };
  async function fitted(p, view) {
    const known = fits.get(p.url), start = known?.ok ? known.pose : guess(p);
    let r = await ask({ fit: { view, photo: { url: p.url, position: p.at, sphere: p.sphere }, start: start || undefined, levels: start ? [1, 0] : [2, 1, 0] } });
    if (start && !acceptable(r)) r = await ask({ fit: { view, photo: { url: p.url, position: p.at, sphere: p.sphere } } });
    const f = { ok: acceptable(r), pose: r.pose, score: r.score, at: p.at }; if (f.ok || !known) fits.set(p.url, f); return f;
  }
  function place(which, p, fit, t) {
    shared['photo' + which].value = t; shared['from' + which].value.set(p.at[0] + fit.pose[0], p.at[1] + fit.pose[1], p.at[2] + fit.pose[2]);
    shared['turn' + which].value.set(...turned(fit.pose.slice(3), p.sphere));
  }
  /* viewers: what the picture at rest was drawn from; restTexture: that picture */
  async function start(viewers, restTexture) {
    const me = ++run, again = state === 'shown'; if (!again) { state = 'working'; last = null; }   // a cell that arrived meanwhile: the old detail stays until the new one is ready
    try {
      photos ||= await (loading ||= list()); if (me !== run) return;
      const m = camera.matrixWorld.elements, pair = nearestPhotos([m[12], m[13], m[14]], photos.map(p => p.at), LIMITS.reach);
      if (!pair) { state = 'none'; return; }
      const [a, b] = pair.map(i => photos[i]), [ta, tb] = await Promise.all([texture(a), texture(b)]); if (me !== run) return;
      renderer.getDrawingBufferSize(size);
      const tan = Math.tan(camera.getEffectiveFOV() * Math.PI / 360), perDegree = size.y / camera.getEffectiveFOV();
      shared.tangent.value.set(tan * camera.aspect, tan); shared.eye.value.set(m[12], m[13], m[14]); shared.cam.value.setFromMatrix4(camera.matrixWorld);
      shared.rest.value = restTexture; shared.lod.value = Math.max(0, Math.log2(4096 / 360 / perDegree));
      const distance = composer.distance(viewers), k = Math.min(1, LIMITS.degree / perDegree), w = Math.round(size.x * k), h = Math.round(size.y * k), view = readView(distance);
      const fa = await fitted(a, view); if (me !== run) return; const fb = await fitted(b, view); if (me !== run) return;
      last = { photos: [a.id, b.id], scores: [fa.score, fb.score].map(x => +x.toFixed(3)), poses: [fa.pose, fb.pose].map(p => p.map(v => +v.toFixed(4))) };
      if (!fa.ok || !fb.ok) { state = 'none'; return; }
      /* from here to the end nothing waits: show() never sees half of an update */
      place('A', a, fa, ta); place('B', b, fb, tb);
      let q = pass(M.inverse, target('nearA', w, h), { t: distance });
      for (let i = 0; i < 2; i++) { pass(M.even, target('nearB', w, h), { t: q, stride: step.set(2 / w, 0) }); q = pass(M.even, target('nearA', w, h), { t: targets.get('nearB').texture, stride: step.set(0, 2 / h) }); }
      shared.near.value = q;
      const lod = shared.lod.value; shared.lod.value = Math.max(0, Math.log2(4096 / 360 / (perDegree * k)));
      const G = pass(M.small, target('g', w, h)), A = pass(M.look, target('a', w, h), { t: ta, from: shared.fromA.value, turn: shared.turnA.value }), B = pass(M.look, target('b', w, h), { t: tb, from: shared.fromB.value, turn: shared.turnB.value });
      shared.lod.value = lod;
      const light = pass(M.light, target('light', w, h), { g: G, a: A, b: B, px: step.set(1 / w, 1 / h) }), fine = blur('fine', light, w, h, 1.5), broad = blur('broad', light, w, h, 6);
      const pairs = blur('pairsSoft', pass(M.pairs, target('pairs', w, h), { fine, broad }), w, h, 6), apart = blur('apartSoft', pass(M.apart, target('apart', w, h), { g: G, a: A }), w, h, 8);
      const trust = pass(M.trust, target('trust', w, h), { broad, pairs, apart }), weight = blur('weight', pass(M.settle, target('settle', w, h), { trust, wide: blur('wide', trust, w, h, 8) }), w, h, 3);
      const w4 = Math.max(8, w >> 2), h4 = Math.max(8, h >> 2), tone = blur('toneSoft', pass(M.tone, target('tone', w4, h4), { weight, g: G, a: A }), w4, h4, 10);
      M.show.uniforms.weight.value = weight; M.show.uniforms.tone.value = tone;
      state = 'shown'; if (!again) shownAt = performance.now(); onChange();
    } catch (e) { if (me === run) { state = 'none'; error = String(e?.message || e); if (!photos) { loading = null; off = true; } } }
  }
  /* draws the picture with the detail; true while it is still fading in */
  function show(now = performance.now()) {
    if (state !== 'shown') return false;
    const fade = Math.min(1, (now - shownAt) / LIMITS.fade);
    pass(M.show, null, { fade: fade * fade * (3 - 2 * fade) }); return fade < 1;
  }
  return { start, stop, show, get state() { return off ? 'off' : state; }, get targets() { return targets; },
    report: () => ({ state: off ? 'off' : state, error, photos: photos?.length ?? null, fits: fits.size, ...(last || {}) }),
    dispose() { stop(); off = true; worker?.terminate(); for (const t of targets.values()) t.dispose(); targets.clear(); for (const t of textures.values()) t.then(x => x.dispose()).catch(() => {}); textures.clear(); for (const m of Object.values(M)) m.dispose(); quad.geometry.dispose(); } };
}
