/* Loads the photos and fits them (twin/photo-pose.mjs) beside the page. In: {id, load: url} or {id, fit: {view, photo: {url,
   position, sphere}, start}}. Out: {id, bitmap} (transferred), {id, pose, score}, or {id, error}. */
import {fitPhoto} from './photo-pose.mjs';
const grays = new Map(), KEEP = 6, WIDTH = 2048;
async function read(url) {
  const r = await fetch(url); if (!r.ok) throw Error('photo ' + r.status);
  const bitmap = await createImageBitmap(await r.blob()), c = new OffscreenCanvas(WIDTH, WIDTH/2), x = c.getContext('2d', {willReadFrequently: true});
  x.drawImage(bitmap, 0, 0, WIDTH, WIDTH/2);
  const d = x.getImageData(0, 0, WIDTH, WIDTH/2).data, gray = new Float32Array(WIDTH*WIDTH/2);
  for (let i = 0; i < gray.length; i++) gray[i] = d[i*4]*.299+d[i*4+1]*.587+d[i*4+2]*.114;
  grays.delete(url); grays.set(url, gray); if (grays.size > KEEP) grays.delete(grays.keys().next().value);
  return bitmap;
}
onmessage = async ({data: {id, load, fit}}) => {
  try {
    if (load) { const bitmap = await read(load); postMessage({id, bitmap}, [bitmap]); return; }
    if (!grays.has(fit.photo.url)) (await read(fit.photo.url)).close();
    postMessage({id, ...fitPhoto(fit.view, {...fit.photo, w: WIDTH, h: WIDTH/2, gray: grays.get(fit.photo.url)}, fit.start, fit.levels)});
  } catch (e) { postMessage({id, error: String(e?.message || e)}); }
};
