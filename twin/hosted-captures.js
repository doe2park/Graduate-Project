/* twin/hosted-captures.js — captures beyond the built-in dates (2026-12-11), shared by scan-compare.html and scan-xr.html.
   One list schema, grimes-local-captures/1: per capture a label, short name, notice, per-floor photo manifest + registration,
   an optional Gaussian index and an optional start (floor, station, pose in the BIM viewer frame).
   - HOSTED_CAPTURES: published captures whose files live on sibling GitHub Pages sites of this origin (one Pages site must
     stay under 1 GB). Their paths must start with one of HOSTED_PREFIXES. 29 Nov 2026 Insta360 X5 walk: photos per floor on
     /grimes-photos-1129-a|b|c/ (work/public-photos/build_photo_sites.py), Gaussian cells index on /grimes-walk/ (its view
     chunks are on /grimes-walk-views/).
   - normalizeCaptures / listedCaptureSelection: the generic reader, also used for the owner's ignored local list
     (capture-local/local-captures.json, localhost only; scan-compare.html LOCAL CAPTURES block, twin/local-captures.js).
   Stations are already in the BIM viewer frame (scripts/raw360_bim.py place): each floor package has an identity
   project-frame-provisional registration.json. Browser global HostedCaptures; CommonJS for the tests. */
(function (root, factory) {
  const api = factory();
  if (root) root.HostedCaptures = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this), function () {
'use strict';
const SCHEMA = 'grimes-local-captures/1';
const HOSTED_PREFIXES = ['/grimes-photos-1129-a/', '/grimes-photos-1129-b/', '/grimes-photos-1129-c/', '/grimes-walk/'];
/* start (owner, 11 Dec 2026: start in an open space, not the lecture hall): Level 1 lobby by the atrium, at photo station
   002_f005016, eye height of that station, looking north-west at the main stair and the double-height lounge
   (candidates: work/public-photos/check/start-*.jpg). Used when no ?at= is given and the start floor is open. */
const HOSTED_CAPTURES = {schema: SCHEMA, captures: [
  {date: '2026-11-29', label: 'Nov 29, 2026 · Provisional', short: 'Nov 29', defaultFloor: 'L1',
    notice: '29 Nov 2026 walk through the Grimes Engineering Center with an Insta360 X5 (360° video): 360° photos per floor and a Gaussian model of the walk. Placement on the BIM is provisional, not surveyed. The Gaussian is an experimental appearance layer, not a measurement.',
    floors: {
      L1: {name: 'Level 1', photo: '/grimes-photos-1129-a/L1/panoramas/manifest.json', registration: '/grimes-photos-1129-a/L1/registration.json'},
      HALL: {name: 'Level 1 · lecture hall', photo: '/grimes-photos-1129-c/HALL/panoramas/manifest.json', registration: '/grimes-photos-1129-c/HALL/registration.json'},
      L2: {name: 'Level 2', photo: '/grimes-photos-1129-b/L2/panoramas/manifest.json', registration: '/grimes-photos-1129-b/L2/registration.json'},
      L3: {name: 'Level 3', photo: '/grimes-photos-1129-c/L3/panoramas/manifest.json', registration: '/grimes-photos-1129-c/L3/registration.json'},
      B1: {name: 'Basement', photo: '/grimes-photos-1129-b/B1/panoramas/manifest.json', registration: '/grimes-photos-1129-b/B1/registration.json'}},
    gaussian: {path: '/grimes-walk/work/gaussian-building/2026-11-29/cells/20261203T124018/index.json'},
    start: {floor: 'L1', station: '002_f005016', pose: {position: [6.574, 7.309, 2.3], quaternion: [0, 0.316228, 0, 0.948683], fov: 65}}}]};
function hostedCapturePath(p) { return typeof p === 'string' && HOSTED_PREFIXES.some(x => p.startsWith(x)) && /^\/[\w.\/-]+\.json$/.test(p) && !p.includes('..') && !p.includes('//') ? p : null; }
/* a start pose: finite position, unit-ish quaternion, fov 20-110; floor must be one of the capture's floors */
function validStart(s, floors) {
  if (!s || typeof s !== 'object' || typeof s.floor !== 'string' || !Object.hasOwn(floors, s.floor)) return null;
  const p = s.pose, q = p && p.quaternion, n = Array.isArray(q) && q.length === 4 && q.every(Number.isFinite) ? Math.hypot(...q) : 0;
  if (!p || !Array.isArray(p.position) || p.position.length !== 3 || !p.position.every(Number.isFinite) || !(n > 0.5) || !(p.fov >= 20 && p.fov <= 110)) return null;
  return {floor: s.floor, station: typeof s.station === 'string' ? s.station.slice(0, 60) : null,
    pose: {position: p.position.slice(), quaternion: q.map(v => v / n), fov: p.fov, zoom: 1}};
}
function normalizeCaptures(cfg, published, checkPath) {
  if (!cfg || cfg.schema !== SCHEMA || !Array.isArray(cfg.captures)) return [];
  const out = [];
  for (const c of cfg.captures) {
    if (!c || typeof c.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(c.date) || (published || []).includes(c.date) || out.some(o => o.date === c.date)) continue;
    if (typeof c.label !== 'string' || typeof c.short !== 'string' || typeof c.notice !== 'string' || !c.floors || typeof c.floors !== 'object') continue;
    const floors = {};
    for (const [k, f] of Object.entries(c.floors)) {
      if (!/^[A-Z][A-Z0-9]{0,5}$/.test(k) || !f || typeof f.name !== 'string') continue;
      const photo = checkPath(f.photo), registration = checkPath(f.registration);
      if (photo && registration) floors[k] = {name: f.name.slice(0, 60), photo, registration};
    }
    const keys = Object.keys(floors); if (!keys.length) continue;
    const g = c.gaussian && checkPath(c.gaussian.path) ? {kind: 'zones', path: c.gaussian.path} : null, fb = g && c.gaussian.fallback && checkPath(c.gaussian.fallback) ? {kind: 'zones', path: c.gaussian.fallback} : null;
    out.push({date: c.date, label: c.label.slice(0, 80), short: c.short.slice(0, 20), notice: c.notice.slice(0, 600), floors, defaultFloor: keys.includes(c.defaultFloor) ? c.defaultFloor : keys[0], gaussian: g, gaussianFallback: fb, start: validStart(c.start, floors)});
  }
  return out;
}
/* ?capture=<listed date>[&floors=<key>][&mode=splat][&gaussian=zones]: the capture overrides for a page, or null.
   start: only when the open floor is the start's floor (another floor opens at its own default station). */
function listedCaptureSelection(search, captures, published) {
  const q = new URLSearchParams(search), d = q.get('capture'); if (!d || (published || []).includes(d)) return null;
  const e = (captures || []).find(c => c.date === d); if (!e) return null;
  const fk = Object.hasOwn(e.floors, q.get('floors') || '') ? q.get('floors') : e.defaultFloor, f = e.floors[fk], wantsSplat = q.get('mode') === 'splat';
  const g = q.get('gaussian') === 'zones' && e.gaussianFallback ? e.gaussianFallback : e.gaussian;
  return {date: e.date, short: e.short, label: e.label, notice: e.notice, floors: fk, floorName: f.name, floorKeys: Object.keys(e.floors), floorNames: Object.fromEntries(Object.entries(e.floors).map(([k, v]) => [k, v.name])),
    photo: f.photo, registration: f.registration, provisional: true, gaussian: g, gaussianFallback: g === e.gaussian ? e.gaussianFallback : null, gaussianFloors: 'all',
    display: wantsSplat && g ? 'splat' : 'photo', splatRefused: wantsSplat && !g, start: e.start && e.start.floor === fk ? e.start : null};
}
function normalizeHostedCaptures(cfg, published) { return normalizeCaptures(cfg, published, hostedCapturePath); }
function hostedCaptureSelection(search, captures, published) { const s = listedCaptureSelection(search, captures, published); return s && {...s, hosted: true}; }
/* headset page (scan-xr.html): a hosted selection -> the capture config shape of twin/xr-core.js captureConfig (date, label,
   provisional, photo, registration, alignmentText) plus hosted:true, the floor, the notice and the start */
function xrCaptureConfig(sel) {
  if (!sel || !sel.hosted) return null;
  return {date: sel.date, short: sel.short, label: sel.short + ' · ' + sel.floorName, provisional: true, hosted: true, floor: sel.floors, floorKeys: sel.floorKeys.slice(), floorNames: {...sel.floorNames},
    photo: sel.photo, registration: sel.registration, notice: sel.notice, start: sel.start,
    alignmentText: 'PROVISIONAL placement (not surveyed)'};
}
return {SCHEMA, HOSTED_PREFIXES, HOSTED_CAPTURES, hostedCapturePath, validStart, normalizeCaptures, listedCaptureSelection, normalizeHostedCaptures, hostedCaptureSelection, xrCaptureConfig};
});
