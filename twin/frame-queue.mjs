/* twin/frame-queue.mjs — spreads the unpacking of a BIM layer over many frames (2026-12-28).

   A Grimes layer has thousands of parts. GLTFLoader asks for all of them in one go (0.3-0.5 s without a picture) and then the
   Draco workers answer with thousands of messages, which the browser puts before its frames: one picture every 100 ms for
   another half second. In the Overlay somebody is walking through the scan meanwhile. Here every part and every answer waits
   for its turn, and a frame gives them at most `budget()` ms. While `active()` is false everything runs at once, as before. */
export function createFrameQueue({ active = () => true, budget = () => 6, now = () => performance.now(), frame = nextFrame } = {}) {
  const jobs = []; let at = 0, running = false;
  async function drain() {
    running = true;
    while (at < jobs.length) {
      await frame();
      const from = now();
      while (at < jobs.length && (!active() || now() - from < budget())) { const job = jobs[at]; jobs[at++] = undefined; job(); await null; }
    }
    jobs.length = at = 0; running = false;
  }
  /* runs job() in its turn; the promise takes over its result */
  return job => {
    if (!running && !active()) return Promise.resolve().then(job);
    return new Promise((resolve, reject) => { jobs.push(() => { try { resolve(job()); } catch (e) { reject(e); } }); if (!running) drain(); });
  };
}
/* after the next picture; 60 ms at most, for a pane that gets no frames */
export function nextFrame() {
  return new Promise(resolve => {
    if (typeof requestAnimationFrame !== 'function' || document.hidden) { setTimeout(resolve, 0); return; }
    const late = setTimeout(resolve, 60); requestAnimationFrame(() => { clearTimeout(late); setTimeout(resolve, 0); });
  });
}
/* GLTFLoader (three r169): nodes and meshes in turn. DRACOLoader: its workers' answers in turn. */
export function spreadLoading(loader, draco, queue) {
  loader.register(parser => ({ name: 'frame-queue', loadNode: index => queue(() => parser.loadNode(index)), loadMesh: index => queue(() => parser.loadMesh(index)) }));
  const getWorker = draco._getWorker;
  if (typeof getWorker !== 'function') return;
  draco._getWorker = function (...args) {
    return getWorker.apply(this, args).then(worker => {
      if (!worker.inTurn) { const answer = worker.onmessage; worker.inTurn = true; worker.onmessage = e => { queue(() => answer.call(worker, e)); }; }
      return worker;
    });
  };
}
