/* twin/context-loss.js - message and way back when the browser takes the WebGL context away (memory pressure, driver reset, sleep).
   Shared by plan-models/viewer.js, grimes-bim-viewer.html and scan-xr.html (scan-bim.html has its own message).
   Three.js uploads meshes again after a restore, but light and sky maps that were computed on the graphics card are gone, so the way back
   is a reload, not a silent half-lit redraw. preventDefault() lets the browser hand the context back, which the message then says. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  root.ContextLoss = api;
})(typeof globalThis !== 'undefined' ? globalThis : self, function () {
  /* canvas: the WebGL canvas; host: element the message is put in (positioned); expected(): the page gave the context back on purpose;
     onLost(): page-specific clean-up; reload(): default location.reload(). */
  function watch(canvas, {host, expected = () => false, onLost = () => {}, reload = () => location.reload()} = {}) {
    let box = null, text = null;
    const LOST = '3D graphics stopped: the browser took the graphics memory back. Reload to draw the view again.';
    const BACK = '3D graphics are available again. Reload to draw the view.';
    canvas.addEventListener('webglcontextlost', event => {
      event.preventDefault();
      if (expected()) return;
      if (!box) {
        box = document.createElement('div');
        box.id = 'contextLoss'; box.setAttribute('role', 'alert');
        box.style.cssText = 'position:absolute;left:12px;right:12px;top:30%;max-width:420px;margin:0 auto;z-index:500;padding:16px;border-radius:8px;border:1px solid #fdb515;background:#12283e;color:#fff;font:500 14px/1.5 system-ui,sans-serif;text-align:center';
        text = document.createElement('p'); text.style.margin = '0 0 12px';
        const button = document.createElement('button');
        button.type = 'button'; button.textContent = 'Reload this view';
        button.style.cssText = 'min-height:44px;padding:0 18px;border:0;border-radius:6px;background:#fdb515;color:#101928;font:600 14px system-ui,sans-serif;cursor:pointer';
        button.addEventListener('click', () => reload());
        box.append(text, button);
      }
      text.textContent = LOST;
      host.append(box);
      try { onLost(); } catch (e) { console.warn('after context loss:', e); }
    });
    canvas.addEventListener('webglcontextrestored', () => { if (box) text.textContent = BACK; });
  }
  return {watch};
});
