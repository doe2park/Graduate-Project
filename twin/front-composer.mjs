/* twin/front-composer.mjs — draws the Gaussian cells of scan-splat.html with less fill (2026-12-28).

   The walk was smooth in a 1126 x 698 window and held 13-15 frames per second at full screen on the owner's 3840 x 2160
   display (RTX 2070). Measured at one full-screen pose, nearly all of the 58 ms per frame was fill: shading and blending
   splats over 7 million pixels, most of them behind surfaces that were already there. Three changes, none of which moves,
   drops or recolours a splat:

   1. TRIM. A splat is drawn as a square out to 2.8 sigma whatever its opacity. The part whose contribution rounds to
      nothing (below `trim` 8-bit steps) is left out: the square of a faint splat gets smaller.
   2. FRONT TO BACK. The cells are drawn nearest first with the "under" operator (C += (1-A) a c, A += (1-A) a), the same sum
      as painting far to near. A few times per frame a full-screen pass writes the near depth where A has reached `done`,
      and the depth test then rejects the splats behind it before they are shaded.
   3. MOVING SCALE. While the camera moves the caller may ask for a smaller target; it is enlarged with a Catmull-Rom filter
      onto the unchanged canvas. At rest the scale is 1.

   The target holds half floats. With 8 bits per channel, front to back lost the many contributions below half a step: the
   picture came out 8 steps darker and grainy (29.4 dB against an exact one). Against the same exact picture (half float,
   nothing trimmed or masked) the old far-to-near drawing in 8 bits has 41.6 dB, this one 49.6 dB at rest and 41.4 dB while
   moving at scale 0.6; 59 ms -> 57 ms at rest, 17 ms moving. Only the cell's own material (two shader lines, blend mode,
   one uniform) and its splatIndex order are touched. */

export const REST = Object.freeze({ trim: .5, done: .98 }), MOVING = Object.freeze({ trim: 2, done: .93 });
const OUT = 'gl_FragColor = vec4(color.rgb, opacity);', POS = 'vPosition *= sqrt8;', NDC = 'vec2 ndcOffset = vec2(vPosition.x', CENTRE = 'vec4 viewCenter = transformModelViewMatrix * vec4(splatCenter, 1.0);';
const once = (s, x) => typeof s === 'string' && s.split(x).length === 2;

/* The library hands over indexes far to near; the "under" operator needs near to far. */
export function reverseInto(out, src, n) {
  for (let i = 0, j = n - 1; j >= 0; i++, j--) out[i] = src[j];
  return out;
}
export function patchFragment(s) {
  if (!once(s, OUT) || !once(s, 'void main')) return null;
  return s.replace('void main', 'uniform float measure;\nvarying float vAway;\nvoid main')
    .replace(OUT, 'gl_FragColor = vec4((measure > 0.5 ? vec3(vAway, vAway * vAway, 1.0) : color.rgb) * opacity, opacity);');
}
/* exp(-r2/2) * alpha < trim/255 beyond r2 = 2 ln(255 alpha / trim); the square reaches r2 = 8, so its side shrinks by cut */
export function patchVertex(s) {
  if (![POS, NDC, CENTRE, 'void main'].every(x => once(s, x))) return null;
  return s.replace('void main', 'uniform float trimSteps;\nvarying float vAway;\nvoid main')
    .replace(CENTRE, CENTRE + ' vAway = -viewCenter.z;')
    .replace(NDC, `float cut = sqrt(clamp(0.25 * log(max(255.0 * vColor.a / trimSteps, 1e-6)), 0.0, 1.0));
            if (cut <= 0.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
            basisVector1 *= cut; basisVector2 *= cut;
            ${NDC}`)
    .replace(POS, 'vPosition *= sqrt8 * cut;');
}
export const cutOf = (alpha, trim) => Math.sqrt(Math.min(1, Math.max(0, .25 * Math.log(Math.max(255 * alpha / trim, 1e-6)))));
/* Draws (nearest first) after which finished pixels are masked: when the splats drawn so far pass these shares of all. */
export function maskPoints(counts, shares = [.3, .45, .6, .75, .88]) {
  const total = counts.reduce((a, b) => a + b, 0), at = [];
  let sum = 0, k = 0;
  for (let i = 0; i < counts.length - 1 && k < shares.length; i++) {
    sum += counts[i];
    if (sum < shares[k] * total) continue;
    at.push(i);
    while (k < shares.length && sum >= shares[k] * total) k++;
  }
  return at;
}

export function createFrontComposer(THREE, renderer, background = 0x101923) {
  if (!renderer.capabilities.isWebGL2 || !(renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float'))) return null;
  const size = new THREE.Vector2(), camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), old = new THREE.Color();
  const quad = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position',
    new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)));
  quad.frustumCulled = false;
  const trimSteps = { value: REST.trim }, measure = { value: 0 }, prepared = new WeakSet(), slots = new Map();   /* one target at rest, one while moving */
  const mask = new THREE.ShaderMaterial({
    uniforms: { tex: { value: null }, done: { value: REST.done } }, depthTest: true, depthFunc: THREE.AlwaysDepth, depthWrite: true,
    colorWrite: false, blending: THREE.NoBlending,
    vertexShader: 'void main(){gl_Position=vec4(position.xy,-1.0,1.0);}',
    fragmentShader: 'uniform sampler2D tex;uniform float done;void main(){if(texelFetch(tex,ivec2(gl_FragCoord.xy),0).a<done)discard;gl_FragColor=vec4(1.0);}'
  });
  const back = { value: new THREE.Vector3((background >> 16 & 255) / 255, (background >> 8 & 255) / 255, (background & 255) / 255) };
  /* What little a finished pixel lacks is more of what covers it, not the dark background (which is right for a pixel that
     nothing covers). Eased in below `done`, so there is no edge between the two. */
  const over = `uniform vec3 back;uniform float done;
    vec4 onBack(vec4 c){vec3 rest=mix(back,c.rgb/max(c.a,1e-3),smoothstep(done-0.06,done,c.a));return vec4(c.rgb+(1.0-c.a)*rest,1.0);}`;
  const flat = { depthTest: false, depthWrite: false, blending: THREE.NoBlending, vertexShader: 'void main(){gl_Position=vec4(position.xy,0.0,1.0);}' };
  const same = new THREE.ShaderMaterial({ ...flat, uniforms: { tex: { value: null }, done: mask.uniforms.done, back },
    fragmentShader: `${over}uniform sampler2D tex;void main(){gl_FragColor=onBack(texelFetch(tex,ivec2(gl_FragCoord.xy),0));}` });
  const enlarge = new THREE.ShaderMaterial({ ...flat, uniforms: { tex: { value: null }, done: mask.uniforms.done, back, canvas: { value: new THREE.Vector2() } },
    fragmentShader: `${over}uniform sampler2D tex;uniform vec2 canvas;
      void main(){vec2 n=vec2(textureSize(tex,0)),p=gl_FragCoord.xy/canvas*n,m=floor(p-0.5)+0.5,f=p-m;
        vec2 w0=f*(-0.5+f*(1.0-0.5*f)),w1=1.0+f*f*(-2.5+1.5*f),w2=f*(0.5+f*(2.0-1.5*f)),w3=f*f*(-0.5+0.5*f),w=w1+w2;
        vec2 a=(m-1.0)/n,b=(m+w2/w)/n,c=(m+2.0)/n;
        vec4 s=texture2D(tex,vec2(b.x,a.y))*w.x*w0.y+texture2D(tex,vec2(a.x,b.y))*w0.x*w.y+texture2D(tex,b)*w.x*w.y
          +texture2D(tex,vec2(c.x,b.y))*w3.x*w.y+texture2D(tex,vec2(b.x,c.y))*w.x*w3.y;
        s/=w.x*w0.y+w0.x*w.y+w.x*w.y+w3.x*w.y+w.x*w3.y;gl_FragColor=onBack(clamp(s,0.0,1.0));}` });
  function slot(key, scale) {
    renderer.getDrawingBufferSize(size);
    const w = Math.max(1, Math.round(size.x * scale)), h = Math.max(1, Math.round(size.y * scale));
    let s = slots.get(key);
    if (s && s.target.width === w && s.target.height === h) return s;
    s?.target.dispose(); s?.copy.dispose();
    const filter = scale < 1 ? THREE.LinearFilter : THREE.NearestFilter;
    const target = new THREE.WebGLRenderTarget(w, h, { format: THREE.RGBAFormat, type: THREE.HalfFloatType, minFilter: filter, magFilter: filter, generateMipmaps: false, depthBuffer: true, stencilBuffer: false });
    const copy = new THREE.FramebufferTexture(w, h);
    copy.type = THREE.HalfFloatType; copy.minFilter = copy.magFilter = THREE.NearestFilter; copy.generateMipmaps = false;
    slots.set(key, s = { target, copy });
    return s;
  }
  const full = material => { quad.material = material; renderer.render(quad, camera); };
  /* Once per viewer, after its splats are in and before its shader is compiled. False: this library build is not the one
     the patches were written for, and the caller keeps drawing far to near. */
  function prepare(viewer) {
    if (prepared.has(viewer)) return true;
    const mesh = viewer.splatMesh, m = mesh?.material, vertex = patchVertex(m?.vertexShader), fragment = patchFragment(m?.fragmentShader);
    if (!vertex || !fragment || !mesh.geometry?.attributes?.splatIndex) return false;
    m.vertexShader = vertex; m.fragmentShader = fragment; m.uniforms.trimSteps = trimSteps; m.uniforms.measure = measure;
    m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation;
    m.blendSrc = m.blendSrcAlpha = THREE.OneMinusDstAlphaFactor; m.blendDst = m.blendDstAlpha = THREE.OneFactor;
    m.needsUpdate = true;
    /* The library sorted this viewer once while loading, far to near, and sorts again only after the camera has moved:
       turn that first order round too, or a cell loaded at rest is drawn back to front of its neighbours. */
    const index = mesh.geometry.attributes.splatIndex, loaded = Math.min(mesh.geometry.instanceCount || 0, index.array.length);
    if (loaded > 0) { index.array.subarray(0, loaded).reverse(); index.needsUpdate = true; }
    const update = mesh.updateRenderIndexes;
    let order = null;
    mesh.updateRenderIndexes = function (indexes, n) {
      if (!order || order.length !== indexes.length) order = new Uint32Array(indexes.length);
      return update.call(this, reverseInto(order, indexes, Math.min(n, indexes.length)), n);
    };
    prepared.add(viewer);
    return true;
  }
  /* run f with the cells' own target bound (a program is compiled for the target it will draw into) */
  function inTarget(f) {
    const was = renderer.getRenderTarget();
    renderer.setRenderTarget(slot('rest', 1).target);
    try { return f(); } finally { renderer.setRenderTarget(was); }
  }
  function fill(viewers, s, trim, done) {
    const auto = renderer.autoClear, alpha = renderer.getClearAlpha();
    const at = new Set(maskPoints(viewers.map(v => v.splatMesh?.geometry?.instanceCount || 0)));
    trimSteps.value = trim; mask.uniforms.done.value = done; mask.uniforms.tex.value = s.copy;
    renderer.getClearColor(old);
    renderer.autoClear = false;
    renderer.setRenderTarget(s.target);
    renderer.setClearColor(0x000000, 0); renderer.clear(true, true, false); renderer.setClearColor(old, alpha);
    try {
      for (let i = 0; i < viewers.length; i++) {
        viewers[i].render();
        if (at.has(i)) { renderer.copyFramebufferToTexture(s.copy); full(mask); }
      }
    } finally { renderer.setRenderTarget(null); renderer.autoClear = auto; }
  }
  /* viewers: nearest first; scale: 1 at rest, less while moving */
  function draw(viewers, { scale = 1, trim = REST.trim, done = REST.done } = {}) {
    const s = slot(scale < 1 ? 'moving' : 'rest', scale), auto = renderer.autoClear;
    fill(viewers, s, trim, done);
    const out = scale < 1 ? enlarge : same;
    out.uniforms.tex.value = s.target.texture;
    if (scale < 1) enlarge.uniforms.canvas.value.copy(renderer.getDrawingBufferSize(size));
    renderer.autoClear = false; full(out); renderer.autoClear = auto;
    return s.target.texture;
  }
  /* How far away the picture is: a texture of (sum w d, sum w d^2, sum w, sum w), d = metres along the view axis and w the
     weight each splat has in the picture. rg / a = mean and mean square: their spread tells an edge from a surface. */
  function distance(viewers, { scale = .5, trim = MOVING.trim, done = MOVING.done } = {}) {
    measure.value = 1;
    try { const s = slot('distance', scale); fill(viewers, s, trim, done); return s.target.texture; } finally { measure.value = 0; }
  }
  return { prepare, draw, distance, inTarget,
    dispose() { for (const s of slots.values()) { s.target.dispose(); s.copy.dispose(); } slots.clear(); for (const m of [mask, same, enlarge]) m.dispose(); quad.geometry.dispose(); } };
}
