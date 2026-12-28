import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {elementEvidence, observationErrors, observationsFor, observationSummary, BASIS} from '../twin/element-evidence.mjs';
import {applyElementQuality} from '../twin/element-quality.mjs';

const json = path => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8'));
const doc = observations => ({_schema: 'element-observations/1', observations});
const entry = (more = {}) => ({element: {id: '7', layer: 'duct'}, date: '2027-01-15', method: 'site', finding: 'present', ...more});
const by = rows => Object.fromEntries(rows.map(row => [row.aspect, row]));

test('without any entry everything is design information, unchecked', () => {
  const rows = by(elementEvidence({id: '7', layer: 'duct', info: {levelSource: 'revit'}}));
  assert.equal(rows.exists.basis, 'design'); assert.match(rows.exists.note, /not checked/);
  assert.equal(rows.position.basis, 'design'); assert.match(rows.position.note, /not surveyed/);
  assert.equal(rows.operation.basis, 'none');
});

test('a check counts only for its own element and layer, newest first', () => {
  const d = doc([entry({date: '2026-12-01', finding: 'absent'}), entry()]);
  assert.match(by(elementEvidence({id: 7, layer: 'duct', info: {}, observations: d})).exists.note, /^present \(2027-01-15\); 1 earlier$/);
  assert.equal(observationsFor(d, 'fire', '7').length, 0);
  assert.equal(observationsFor(d, 'duct', '8').length, 0);
});

test('a correction appended on the same day wins, and a missing element is not called seen', () => {
  const photo = {captureDate: '2026-11-29', stationIndex: 0};
  const rows = by(elementEvidence({id: '7', layer: 'duct', info: {}, observations: doc([entry(), entry({method: 'photo', photo, finding: 'absent'})])}));
  assert.match(rows.exists.note, /^not there/); assert.equal(BASIS[rows.exists.basis], 'checked in a photo');
});

test('a photo check confirms presence, never the position', () => {
  const d = doc([entry({method: 'photo', photo: {captureDate: '2026-11-29', stationIndex: 56}})]);
  const rows = by(elementEvidence({id: '7', layer: 'duct', info: {}, observations: d}));
  assert.equal(rows.exists.basis, 'photo'); assert.match(rows.exists.note, /station 57/);
  assert.equal(rows.position.basis, 'design'); assert.match(rows.position.note, /not surveyed/);
});

test('incomplete entries are refused and counted', () => {
  const bad = [entry({date: '2027-02-30'}), entry({method: 'photo'}), entry({method: 'document'}), entry({finding: 'ok'}), entry({element: {id: '7'}}), null];
  for (const e of bad) assert.notEqual(observationErrors(e).length, 0, JSON.stringify(e));
  assert.deepEqual(observationSummary(doc([...bad, entry()])), {elements: 1, photo: 0, site: 1, document: 0, rejected: 6});
  assert.equal(observationSummary({_schema: 'other', observations: [entry()]}).elements, 0);
});

test('quality flags, recovery, adjustments and feeds reach their own line only', () => {
  const rows = by(elementEvidence({id: '7', layer: 'duct', info: {quality: ['noGeometry', 'storey'], levelSource: 'revit'},
    adjustment: {translation: [0.1, 0, 0], yawDegrees: 0}, feed: {ref: 'bmo:meter:77:kw', evidence: 'panel schedule E-601'}}));
  assert.equal(rows.shape.basis, 'none'); assert.match(rows.level.note, /corrected/);
  assert.equal(rows.position.basis, 'manual'); assert.equal(rows.operation.note, 'panel schedule E-601');
  assert.equal(rows.exists.basis, 'design');
  assert.equal(by(elementEvidence({id: '7', layer: 'duct', info: {}, adjustment: {translation: [0, 0, 0], yawDegrees: 0}})).position.basis, 'design');
  assert.match(by(elementEvidence({id: '7', layer: 'duct', info: {recovery: 'MD02'}})).shape.note, /recovered/);
});

test('the published record is valid and every element of the model has a recorded level source', () => {
  const observations = json('buildings/grimes/element-observations.json');
  const overlay = json('buildings/grimes/element-quality.json');
  assert.equal(observations._schema, 'element-observations/1');
  assert.equal(observationSummary(observations).rejected, 0);
  let count = 0; const missing = [];
  const ids = {};
  for (const [layer, source] of Object.entries(overlay.sources)) {
    const meta = json(source.sidecar).elements;
    ids[layer] = new Set(Object.keys(meta));
    applyElementQuality(meta, overlay, layer, {keepHidden: true});
    for (const [id, info] of Object.entries(meta)) {
      count++;
      for (const row of elementEvidence({id, layer, info, observations})) {
        assert.ok(BASIS[row.basis], row.basis);
        if (row.aspect === 'level' && row.basis === 'none') missing.push(layer + ':' + id);
      }
    }
  }
  assert.equal(count, overlay.summary.elements);
  assert.deepEqual(missing, []);
  for (const {element} of observations.observations) assert.ok(ids[element.layer]?.has(element.id), 'unknown element ' + element.layer + ':' + element.id);
});
