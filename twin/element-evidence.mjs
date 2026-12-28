/* twin/element-evidence.mjs — one answer to "how do we know this?" for a BIM element.

   Five files already hold a part of the answer (sidecar, element-quality, as-built adjustments, element feeds, and now
   element-observations.json for site or photo checks). This reads them together and returns one line per aspect, each
   with its basis. It never upgrades a claim: without an explicit entry an element is design information, unchecked.
   No DOM, no network: the page passes the documents in. Rules: docs/ELEMENT_EVIDENCE.md. */

export const OBSERVATIONS_PATH = 'buildings/grimes/element-observations.json';
const SCHEMA = 'element-observations/1';

export const BASIS = {
  design: 'design model',
  derived: 'computed from the model',
  manual: 'manual, not surveyed',
  photo: 'checked in a photo',
  site: 'checked on site',
  document: 'checked in a document',
  linked: 'sensor link recorded',
  none: 'no evidence',
};
export const METHODS = ['photo', 'site', 'document'];
export const FINDINGS = {
  present: 'present',
  absent: 'not there',
  different: 'there, but different from the model',
  moved: 'there, but in another place',
};

const text = value => typeof value === 'string' && value.trim() !== '';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
function realDay(value) {
  if (!text(value) || !DAY.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/* Returns a list of problems; empty means usable. A photo check must name the photo, a document check the document. */
export function observationErrors(entry) {
  if (!entry || typeof entry !== 'object') return ['not an object'];
  const errors = [];
  if (!text(entry.element?.id) || !text(entry.element?.layer)) errors.push('element.id and element.layer are required text');
  if (!realDay(entry.date)) errors.push('date must be a real YYYY-MM-DD');
  if (!METHODS.includes(entry.method)) errors.push('method must be ' + METHODS.join(', '));
  if (!Object.prototype.hasOwnProperty.call(FINDINGS, entry.finding)) errors.push('finding must be ' + Object.keys(FINDINGS).join(', '));
  if (entry.method === 'photo' && !(realDay(entry.photo?.captureDate) && Number.isInteger(entry.photo?.stationIndex) && entry.photo.stationIndex >= 0))
    errors.push('a photo check needs photo.captureDate and photo.stationIndex');
  if (entry.method === 'document' && !text(entry.document)) errors.push('a document check needs document');
  return errors;
}

const indexed = new WeakMap();
const NO_OBSERVATIONS = new Map();
function observationIndex(doc) {
  if (!doc || doc._schema !== SCHEMA || !Array.isArray(doc.observations)) return NO_OBSERVATIONS;
  if (indexed.has(doc)) return indexed.get(doc);
  const map = new Map();
  for (const entry of doc.observations) {
    if (observationErrors(entry).length) continue;
    const key = entry.element.layer + ':' + entry.element.id;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(entry);
  }
  /* Newest first; of two checks on one day the later line in the file wins, so a correction is appended. */
  for (const list of map.values()) list.reverse().sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
  indexed.set(doc, map);
  return map;
}
export function observationsFor(doc, layer, id) { return observationIndex(doc).get(layer + ':' + id) || []; }

function observationNote(entry) {
  const where = entry.method === 'photo' ? `, photo of ${entry.photo.captureDate}, station ${entry.photo.stationIndex + 1}`
    : entry.method === 'document' ? `, ${entry.document}` : '';
  return `${FINDINGS[entry.finding]} (${entry.date}${where})`;
}

const LEVEL = {
  revit: ['design', 'level of the Revit element'],
  'source-file': ['derived', 'from the source file name'],
  'source-file-alias': ['derived', 'from the source file name'],
  geometry: ['derived', 'inferred from the height of the shape'],
};

/* One row per aspect: {aspect, basis, note}. `info` is the sidecar record after applyElementQuality(). */
export function elementEvidence({id, layer, info, observations, adjustment, feed} = {}) {
  const quality = Array.isArray(info?.quality) ? info.quality : [];
  const seen = observationsFor(observations, layer, String(id));
  const rows = [];
  const row = (aspect, basis, note = '') => rows.push({aspect, basis, note});

  if (seen.length) row('exists', seen[0].method, observationNote(seen[0]) + (seen.length > 1 ? `; ${seen.length - 1} earlier` : ''));
  else row('exists', 'design', 'not checked in the building');

  if (quality.includes('noGeometry')) row('shape', 'none', 'no drawable geometry in the source');
  else row('shape', 'design', info?.recovery ? 'recovered from the archived source model' : 'as exported from the source model');

  /* An adjustment that moves nothing says nothing about the place. */
  const moved = Array.isArray(adjustment?.translation) && adjustment.translation.length === 3 && adjustment.translation.every(Number.isFinite)
    && (adjustment.translation.some(v => v !== 0) || Boolean(adjustment.yawDegrees));
  if (moved) row('position', 'manual', 'moved by eye to match a photo');
  else row('position', 'design', seen[0]?.finding === 'moved' ? 'the last check found it in another place' : 'not surveyed');

  const [levelBasis, levelNote] = LEVEL[info?.levelSource] || ['none', 'source of the level not recorded'];
  if (quality.includes('storey')) row('level', 'derived', 'corrected: the label disagreed with the shape');
  else row('level', levelBasis, levelNote);

  if (feed) row('operation', 'linked', text(feed.evidence) ? feed.evidence : 'explicit entry, evidence not stated');
  else row('operation', 'none', 'no sensor linked to this element');
  return rows;
}

/* Counts for a report: how many elements have at least one accepted check, by method of the latest one. */
export function observationSummary(doc) {
  const out = {elements: 0, photo: 0, site: 0, document: 0, rejected: 0};
  for (const list of observationIndex(doc).values()) { out.elements++; out[list[0].method]++; }
  if (Array.isArray(doc?.observations)) out.rejected = doc.observations.filter(entry => observationErrors(entry).length).length;
  return out;
}
