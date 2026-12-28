/* twin/placements.js — reads buildings/grimes/placements.json, the one definition of where each capture is placed on the BIM
   (2026-12-28). Used by scan-compare.html, scan-xr.html and registration-workbench.html; scripts use scripts/placements.py.
   Pages keep naming a capture's registration file (it is recorded in drafts and evidence). registration(path, fetchJson)
   returns the placement the definition holds for that file; a file it does not list (the owner's local captures, workbench
   candidates) is read as before. When the definition cannot be read the call fails: the published copies are not used
   in its place, because they can be older. No DOM, no Three.js. Browser global Placements; CommonJS for the tests. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.Placements = api;
})(typeof globalThis !== 'undefined' ? globalThis : self, function () {
'use strict';
const SCHEMA = 'grimes-placements/1', PATH = 'buildings/grimes/placements.json';
const CAPTURE_STATUSES = ['surveyed', 'geometry-registered', 'project-frame-provisional'];
const finite3 = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);

/* The entry that holds the numbers: the entry itself, or the one it borrows from (one step only). */
function holder(doc, entry) {
  if (entry.sameAs === undefined) return entry;
  if ('translation' in entry || 'rotationYDegrees' in entry) throw new Error('Placement ' + entry.id + ' has sameAs and its own numbers');
  const h = doc.captures.find(e => e.id === entry.sameAs);
  if (!h || h.sameAs !== undefined) throw new Error('Placement ' + entry.id + ' borrows from an unknown entry');
  return h;
}
function validate(doc) {
  if (!doc || doc.schema !== SCHEMA || !Array.isArray(doc.captures) || !doc.captures.length) throw new Error('Unsupported placement definition');
  const ids = new Set(), paths = new Set();
  for (const e of doc.captures) {
    const h = holder(doc, e);
    if (!e.id || ids.has(e.id)) throw new Error('Placement ids must be unique');
    ids.add(e.id);
    if (!CAPTURE_STATUSES.includes(e.status) || typeof e.source !== 'string' || !e.source) throw new Error('Placement ' + e.id + ' needs a status and a source');
    if (!Number.isFinite(h.rotationYDegrees) || !finite3(h.translation) || h.scale !== 1) throw new Error('Placement ' + e.id + ' needs a finite yaw, a translation and scale 1');
    if (!Array.isArray(e.files) || !e.files.length) throw new Error('Placement ' + e.id + ' names no registration file');
    for (const f of e.files) {
      if (paths.has(f.path)) throw new Error('Registration file listed twice: ' + f.path);
      paths.add(f.path);
    }
  }
  return doc;
}
/* Registration object ({rotationYDegrees, translation, scale, status, captureDate, source}) for a listed file, else null. */
function forFile(doc, path) {
  const e = doc.captures.find(x => x.files.some(f => f.path === path));
  if (!e) return null;
  const h = holder(doc, e);
  return {rotationYDegrees: h.rotationYDegrees, translation: h.translation.slice(), scale: 1, status: e.status, captureDate: e.capture, source: e.source};
}
let loaded = null;   /* one read per page; a failed read is tried again */
async function registration(path, fetchJson) {
  if (!loaded) { loaded = Promise.resolve(fetchJson(PATH)).then(validate); loaded.catch(() => { loaded = null; }); }
  return forFile(await loaded, path) || fetchJson(path);
}
return {SCHEMA, PATH, CAPTURE_STATUSES, validate, forFile, registration};
});
