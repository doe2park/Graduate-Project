/* Guards of the viewer pages, run from the page source without a browser: who may drive the compare view, what happens when the
   graphics context is lost, and that a headset session that fails to start is ended and a failed frame does not stop the loop. */
const {test} = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const {miniDocument} = require('./fixtures/mini-dom.cjs');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const xr = read('scan-xr.html');

for (const page of ['grimes-bim-viewer.html', 'scan-bim.html']) test(page + ': only cupix.works and its subdomains may send camera messages', () => {
  const src = read(page).match(/window\.addEventListener\('message', \(e\) => \{\n  let host = '';[\s\S]*?\n\}\);/)[0];
  const seen = origin => {
    const ctx = {URL, msgCount: 0, document: {getElementById: () => ({})}, findTm: () => null, window: {addEventListener: (_, f) => { ctx.on = f; }}};
    vm.runInNewContext(src, ctx); ctx.on({origin, data: {}}); return ctx.msgCount;
  };
  for (const ok of ['https://herrero.cupix.works', 'https://cupix.works', 'https://a.b.CUPIX.works']) assert.equal(seen(ok), 1, ok);
  for (const bad of ['https://evilcupix.works', 'https://cupix.works.evil.com', 'https://cupix-works.com', 'null', '']) assert.equal(seen(bad), 0, bad);
});

function lossSetup(opts = {}) {
  const doc = globalThis.document = miniDocument(), host = doc.createElement('div'), canvas = doc.createElement('canvas'); let reloads = 0;
  doc.body.append(host); host.append(canvas);
  require('../twin/context-loss.js').watch(canvas, {host, reload: () => reloads++, ...opts});
  return {host, canvas, box: () => host.querySelector('#contextLoss'), reloads: () => reloads};
}
test('lost graphics context: a message with a reload button, updated when the context is back, never two of them', () => {
  const s = lossSetup();
  assert.ok(s.canvas.dispatch('webglcontextlost').defaultPrevented, 'the browser may restore the context');
  assert.equal(s.box().getAttribute('role'), 'alert'); assert.match(s.box().textContent, /stopped.*Reload/);
  s.canvas.dispatch('webglcontextrestored'); assert.match(s.box().textContent, /available again/);
  s.canvas.dispatch('webglcontextlost'); assert.equal(s.host.querySelectorAll('#contextLoss').length, 1); assert.match(s.box().textContent, /stopped/);
  s.box().querySelector('button').click(); assert.equal(s.reloads(), 1);
});
test('a context the page gave back itself shows nothing; clean-up errors do not hide the message', () => {
  const quiet = lossSetup({expected: () => true}); quiet.canvas.dispatch('webglcontextlost'); assert.equal(quiet.box(), null);
  const warn = console.warn; console.warn = () => {};
  try { const s = lossSetup({onLost() { throw new Error('x'); }}); s.canvas.dispatch('webglcontextlost'); assert.ok(s.box()); } finally { console.warn = warn; }
});
test('the campus viewer, the Grimes viewer and the headset page watch their canvas', () => {
  /* Each page's own watch(...) call is run against a canvas that then loses its context. */
  const calls = {'plan-models/viewer.js': /(?:globalThis\.)?ContextLoss\.watch\(canvas,[^\n]*\);/, 'grimes-bim-viewer.html': /ContextLoss\.watch\(renderer\.domElement[^\n]*\);/, 'scan-xr.html': /ContextLoss\.watch\(cvs,[^\n]*\);/};
  for (const [page, re] of Object.entries(calls)) {
    const m = read(page).match(re); assert.ok(m, page);
    const doc = globalThis.document = miniDocument(), pane = doc.createElement('div'), canvas = doc.createElement('canvas'); let ended = 0; doc.body.append(pane); pane.append(canvas);
    new Function('ContextLoss', 'document', 'pane', 'canvas', 'cvs', 'renderer', 'released', 'status', 'xrSession', m[0])(require('../twin/context-loss.js'), doc, pane, canvas, canvas, {domElement: canvas}, false, () => {}, {end: async () => { ended++; }});
    canvas.dispatch('webglcontextlost');
    assert.ok(doc.querySelector('#contextLoss'), page);
    if (page === 'scan-xr.html') assert.equal(ended, 1, 'the black headset session is ended');
  }
});

/* scan-xr.html: the two start buttons, run with a fake WebXR device */
function startHarness(which, {setSession = async () => {}, setFoveation = () => {}, request} = {}) {
  const ended = [], said = [], session = {listeners: {}, addEventListener(t, f) { this.listeners[t] = f; }, end: async () => { ended.push(1); session.listeners.end?.(); }};
  const line = re => (xr.match(re) || [''])[0];
  const src = [line(/async function openXrSession\([\s\S]*?\n return session;\}/), line(/async function dropXrSession\([^\n]*/), 'let xrSession=null;',
    which === 'vr' ? xr.match(/\$\('enterVR'\)\.onclick=async\(\)=>\{[\s\S]*?\n\}catch\(e\)[^\n]*/)[0] : xr.match(/const startMR=async\(\)=>\{[\s\S]*?\n\}catch\(e\)[^\n]*/)[0],
    `return {start:${which === 'vr' ? "$('enterVR').onclick" : 'startMR'},session:()=>xrSession};`].join('\n');
  const any = () => new Proxy(function () {}, {get: (t, k) => k === Symbol.toPrimitive ? () => 0 : k === Symbol.iterator ? function* () {} : any(), apply: () => undefined, set: () => true});
  const btn = {}, nav = {xr: {requestSession: request || (async () => session)}}, renderer = {xr: {setFramebufferScaleFactor() {}, setReferenceSpaceType() {}, setSession, setFoveation}, setSize() {}};
  const env = {$: () => btn, navigator: nav, renderer, status: t => said.push(t), console: {error() {}}, P: {}, mr: {area: {}}, MR_SESSION_INIT: {}, mrOnSessionEnd() {}, controllers: [], gauss: {}, yaw: 0, pendingPlace: 0, deskAim: null, innerWidth: 1, innerHeight: 1, VR_LABEL: 'VR'};
  for (const n of ['rig', 'camera', 'hideCard', 'setMenu', 'hideAim', 'coneFromView', 'toast', 'setHover', 'U', 'setDesktopLook', 'tag', 'placeRig', 'setT', 'invalidate', 'mrOnSessionStart']) env[n] = any();
  return {...new Function(...Object.keys(env), src)(...Object.values(env)), ended, said};
}
for (const which of ['vr', 'mr']) {
  test(which + ': a session that cannot be set up is ended, reported, and can be started again', async () => {
    let fail = true;
    const h = startHarness(which, {setSession: async () => { if (fail) throw new Error('no layer'); }});
    await h.start();
    assert.equal(h.ended.length, 1); assert.equal(h.session(), null); assert.match(h.said.at(-1), /Could not start (VR|MR): no layer/);
    fail = false; await h.start(); assert.ok(h.session()); assert.equal(h.ended.length, 1, 'a good session stays');
  });
  test(which + ': an error right after the session was set up also ends it; a refused request does not', async () => {
    const h = startHarness(which, {setFoveation() { throw new Error('late'); }});
    await h.start(); assert.equal(h.ended.length, 1); assert.equal(h.session(), null);
    const r = startHarness(which, {request: async () => { throw new Error('denied'); }});
    await r.start(); assert.equal(r.ended.length, 0); assert.match(r.said.at(-1), /denied/);
  });
}
test('scan-xr: a frame that fails to draw is reported once and the loop goes on', () => {
  let loop = null, bad = true, draws = 0; const said = [];
  const a = xr.indexOf('let xrFrameErrors=0'), b = xr.indexOf('/* Frame guard (X.frameGuardStep)'), c = xr.indexOf('renderer.setAnimationLoop('), d = xr.indexOf('/* Outside XR the page renders on demand');
  const env = {renderer: {xr: {isPresenting: true}, info: {render: {}}, setAnimationLoop: f => { loop = f; }, render() { draws++; if (bad) throw new Error('lost buffer'); }}, status: t => said.push(t), console: {error() {}}, performance,
    guardFrame() {}, MODE_AR: false, pendingPlace: 0, xrInput() {}, sensorsTick() {}, ASK: null, stepFade: () => false, gaussBusy: () => false, needsRender: true, scene: {}, camera: {}, renderCount: 0, lastInfo: null, gauss: {}};
  const get = new Function(...Object.keys(env), xr.slice(a, b) + xr.slice(c, d) + ';return ()=>({n:xrFrameErrors,last:lastXrFrameError});')(...Object.values(env));
  assert.doesNotThrow(() => { loop(1); loop(2); });
  bad = false; loop(3);
  assert.equal(draws, 3); assert.deepEqual(get(), {n: 2, last: 'lost buffer'}); assert.equal(said.length, 1);
});
