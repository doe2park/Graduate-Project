// One set of reading rules (twin/element-cards.js): the 3D energy layer, the element cards and the dashboard must answer alike,
// and the retired map's frozen helper copy must not disagree with them.
const {test} = require('node:test'); const assert = require('node:assert/strict'); const fs = require('fs'), vm = require('vm'), path = require('path');
const root = path.join(__dirname, '..'), read = p => fs.readFileSync(path.join(root, p), 'utf8');
const between = (s, a, b) => { const i = s.indexOf(a), j = s.indexOf(b, i); assert.ok(i >= 0 && j > i, a); return s.slice(i, j); };
const shared = read('twin/element-cards.js'), energy = read('plan-models/campus-energy.js'), dash = read('campus-energy-dashboard.html');
const run = (...src) => { const c = {Intl, Date, console}; vm.createContext(c); vm.runInContext(src.join('\n'), c); return c; };
const cards = require('../twin/element-cards.js');
const model = dash.match(/<script id="energy-model">([\s\S]*?)<\/script>/)[1];
const layer = run(shared, between(energy, '/* MAP DATA HELPERS */', '/* END MAP DATA HELPERS */'), between(energy, '/* ENERGY LAYER', '/* END ENERGY LAYER */'), between(energy, '/* READING BLOCK', '/* END READING BLOCK */'));
const board = run(shared, model);
const legacy = run(between(read('legacy/grimes-campus-map-arcgis.html'), '/* MAP DATA HELPERS */', '/* END MAP DATA HELPERS */'));
const NOW = Date.parse('2026-12-10T20:00:00Z'); // 12:00 PST

const TABLE = [ // value, timestamp, state, text
  [46, '2026-12-10 11:45:00', 'live', 'LIVE · BMO'],
  [0, '2026-12-10 11:15:00', 'live', 'LIVE · BMO'],                         // exactly 45 min; 0 is a value
  [46, '2026-12-10 11:14:59', 'latest', 'LATEST · 11:14 · 45 min ago'],
  [46, '2026-12-10 12:05:00', 'live', 'LIVE · BMO'],                        // 5 min of clock drift
  [46, '2026-12-10 12:05:01', 'unknown', 'LATEST · time unknown'],
  [46, '2026-12-10 20:00:00', 'unknown', 'LATEST · time unknown'],          // UTC written as Pacific
  [46, '2026-12-09 12:00:00', 'latest', 'LATEST · 12:00 · 1d ago'],
  [46, '2026-12-08 13:00:00', 'latest', 'LATEST · 13:00 · 1d ago'],
  [46, '2026-11-01 01:30:00', 'unknown', 'LATEST · time unknown'],          // DST fold
  [46, '2026-03-08 02:30:00', 'unknown', 'LATEST · time unknown'],          // DST gap
  [46, '2026-02-30 12:00:00', 'unknown', 'LATEST · time unknown'],
  [46, null, 'unknown', 'LATEST · time unknown'],
  [null, '2026-12-10 11:45:00', 'missing', 'No reading in this window'],
  [NaN, '2026-12-10 11:45:00', 'missing', 'No reading in this window'],
];
test('every page gives a reading the same status', () => {
  for (const [kw, ts, state, text] of TABLE) {
    const why = kw + ' @ ' + ts, s = cards.readingStatus(kw, ts, NOW), old = legacy.readingState(kw, ts, NOW);
    assert.equal(s.state, state, why); assert.equal(s.text, text, why);
    const e = layer.readingState(kw, ts, NOW); assert.equal(e.state, state, why); assert.equal(e.text, text, why);
    const d = board.freshness({kw, timestamp: ts}, NOW); assert.equal(d.state, state, why); assert.equal(d.className === 'live', state === 'live', why);
    assert.equal(d.label.startsWith('LIVE'), state === 'live', why);
    if (ts !== '2026-02-30 12:00:00') { assert.equal(old.state, state, why); assert.equal(old.text, text, why); } // the retired map rolls 30 Feb over to 2 Mar
  }
});
test('every page reads a timestamp as the same instant', () => {
  const stamps = TABLE.map(r => r[1]).concat(['2026-07-01 00:00:00', '2026-11-01 00:59:59', '2026-11-01 02:00:00', '2026-03-08 01:59:59', '2026-03-08 03:00:00', '2026-12-10T20:00:00Z', 'bad', '']);
  for (const ts of stamps) {
    const at = cards.bmoTimestamp(ts), other = board.observedTime(ts);
    assert.ok(Object.is(layer.bmoTimestamp(ts), at), ts); assert.ok(Object.is(other === null ? NaN : other, at), ts);
    if (ts !== '2026-02-30 12:00:00') assert.ok(Object.is(legacy.bmoTimestamp(ts), at), ts);
  }
});
test('no page keeps a parser, age text or LIVE limit of its own', () => {
  for (const [name, src] of [['campus-energy.js', energy], ['dashboard', dash]]) {
    assert.doesNotMatch(src, /function (bmoTimestamp|ageText)\(/, name); assert.doesNotMatch(src, /45\s*\*\s*(60000|60\s*\*\s*1000)/, name);
  }
  assert.match(energy, /^import '\.\.\/twin\/element-cards\.js';$/m);
  assert.ok(dash.indexOf('<script src="twin/element-cards.js">') < dash.indexOf('<script id="energy-model">'));
});

test('a partial, part-of-building or flat-zero row does not stand for the building; an old feed row does', () => {
  const ok = {kw: 10}, rows = {partial: {kw: 10, partial: true}, scope: {kw: 10, scope_complete: false}, flat: {kw: 0, suspect: {type: 'flat_zero', since: '2026-12-01 00:00:00'}}, none: {kw: null}};
  assert.equal(cards.countsAsBuilding(ok), true); assert.equal(cards.countsAsBuilding({kw: 0}), true); assert.equal(cards.countsAsBuilding(null), false);
  for (const [k, r] of Object.entries(rows)) assert.equal(cards.countsAsBuilding(r), false, k);
  assert.equal(cards.scopeText(ok), '');
  assert.equal(cards.scopeText({kw: 53.3, partial: true, meter: '76', meters_reporting: ['76'], meters_missing: ['3', '77']}), 'Partial: meter 76 only, no reading from 3, 77');
  const feed = {buildings: Object.fromEntries(Object.entries({ok, ...rows}).map(([k, r]) => [k, {name: k, timestamp: '2026-12-10 11:45:00', ...r}]))};
  const now = layer.campusNow(feed, NOW); assert.equal(now.totalKw, 10);
  const card = layer.energyCard('partial', feed, {}, {buildings: {partial: {baseline168: new Array(168).fill(50), n_hours: 900}}}, NOW, true);
  assert.equal(card.typical, null, 'no comparison of part of a building with the whole'); assert.equal(card.cls, 'na');
  const html = layer.readingBlockHtml(card, feed.buildings.partial); assert.match(html, />10\.0</); assert.match(html, /excluded from the campus total/);
});
test('a holiday is compared with an ordinary day and says so', () => {
  const base = {special_days: {'2026-12-10': 'Test day'}, buildings: {x: {baseline168: new Array(168).fill(50), n_hours: 900}}};
  const card = layer.energyCard('x', {buildings: {x: {name: 'X', kw: 40, timestamp: '2026-12-10 11:45:00', meter: '3'}}}, {}, base, NOW, true);
  assert.equal(card.typical.tierNote, 'Test day: compared with an ordinary day');
});

test('stored rows collapse to one per slot: the complete sum, then the row nearest the mark', () => {
  const x = s => cards.bmoTimestamp('2026-11-09 ' + s), kw = rows => cards.oneRowPerSlot(rows.map(([t, kw]) => ({x: x(t), kw}))).map(p => p.kw);
  assert.deepEqual(kw([['14:00:00', 53.3], ['14:00:01', 169.3]]), [169.3]);          // Grimes: a partial sum, then the building
  assert.deepEqual(kw([['14:00:00', 100], ['14:07:00', 140], ['14:15:00', 110]]), [100, 110]);
  assert.deepEqual(kw([['13:59:30', 100]]), [100]);
  const p = board.series([{ts: '2026-11-09 14:00:00', kw: 53.3}, {ts: '2026-11-09 14:00:01', kw: 169.3}]); assert.equal(p.length, 1); assert.equal(p[0].kw, 169.3);
});
test('rows of another logger or a wrong clock are left out with a reason', () => {
  const reg = {buildings: {hesse: {periods: [{valid_from: '2026-09-01 00:00:00', valid_to: '2026-10-23 17:30:00'}, {valid_from: '2026-10-23 17:30:00', valid_to: null}]}, wheeler: {periods: [{valid_from: null, valid_to: null}]}},
    excluded_periods: [{buildings: 'all', from: '2026-11-03 07:15:00', to: '2026-11-08 17:15:00', reason: 'wrong clock'}, {buildings: ['hesse'], from: '2026-12-01 00:00:00', to: null, reason: 'partial sums'}]};
  const why = (id, ts, o) => cards.excludedReason(reg, id, ts, o);
  assert.match(why('hesse', '2026-10-20 10:00:00', {repaired: true}), /another logger/); assert.equal(why('wheeler', '2026-10-20 10:00:00'), null);
  assert.equal(why('wheeler', '2026-11-05 10:00:00'), 'wrong clock'); assert.equal(why('wheeler', '2026-11-05 10:00:00', {repaired: true}), null);
  assert.equal(why('hesse', '2026-12-02 10:00:00'), 'partial sums'); assert.equal(why('hesse', '2026-12-28 10:00:00', {completeFrom: '2026-12-27 00:00:00'}), null);
  assert.equal(why('hesse', '2026-10-01 10:00:00') !== null, true); assert.equal(cards.excludedReason(null, 'hesse', '2026-10-01 10:00:00'), null);
  const u = board.usableRows([{ts: '2026-11-05 10:00:00', kw: 1}, {ts: '2026-11-09 10:00:00', kw: 2}], 'wheeler', reg, null);
  assert.equal(u.rows.length, 1); assert.deepEqual({...u.out}, {'wrong clock': 1});
});
test('the published registry leaves the current readings in and the pre-change Hesse rows out', () => {
  const reg = JSON.parse(read('data/meter_registry.json'));
  assert.match(cards.excludedReason(reg, 'hesse', '2026-10-20 10:00:00', {repaired: true}), /another logger/);
  for (const id of ['hesse', 'grimes', 'wheeler']) assert.equal(cards.excludedReason(reg, id, '2026-12-26 12:00:00', {repaired: true}), null, id);
});

test('dashboard: a partial building is listed, not ranked, and markup in the feed stays text', () => {
  const ui = dash.match(/<script>\nconst DATA_URL[\s\S]*?<\/script>/)[0].replace(/^<script>/, '').replace(/<\/script>$/, '').replace('load();setInterval(load,60000);', '');
  const elements = {}, charts = []; const element = id => elements[id] ??= {innerHTML: '', textContent: '', value: '', style: {}, addEventListener() {}, insertAdjacentHTML(_, v) { this.innerHTML += v; }, getContext() { return {}; }};
  const ctx = {Intl, Date, console, Chart: class { static defaults = {font: {}}; static register() {} constructor(el, cfg) { charts.push(cfg); } destroy() {} }, document: {getElementById: element, querySelectorAll: () => []}};
  vm.createContext(ctx); vm.runInContext([shared, model, ui].join('\n'), ctx);
  vm.runInContext("data={buildings:{a:{name:'Whole',kw:50,timestamp:'2026-12-10 11:45:00',meter:'3'},b:{name:'<img src=x>',kw:500,partial:true,meters_missing:['<b>'],meters_reporting:['76'],meter:'76',timestamp:'2026-12-10 11:45:00'}}};renderCampus();renderInventory()", ctx);
  assert.match(elements['ranking-scope'].textContent, /Not ranked.*<img src=x>/);
  const ranked = JSON.stringify(charts.map(c => c.data.labels)); assert.match(ranked, /Whole/); assert.doesNotMatch(ranked, /img src/);
  const markup = Object.values(elements).map(e => e.innerHTML).join(''); assert.doesNotMatch(markup, /<img src=x>|<b>/); assert.match(markup, /not in campus total or Top 10/);
});
test('water panel: feed strings are escaped and a missing hour draws nothing', async () => {
  const at = dash.indexOf("(()=>{const panel=document.getElementById('water-panel')"), src = dash.slice(at, dash.indexOf('</script>', at)), el = {};
  const bad = '<img src=x>', usage = {today_gal: 10, night_gal_today: 0, hourly_gal: [{t: '2026-12-10 ' + bad, gal: 5}, {t: bad + bad, gal: null}], counters: [{t: '2026-12-10 ' + bad}]};
  const ctx = {Intl, Date, console, fetch: async () => ({ok: true, json: async () => ({water: {usage}})}), document: {getElementById: id => el[id] ??= {innerHTML: '', textContent: '', setAttribute() {}}}, setInterval() {}};
  vm.createContext(ctx); vm.runInContext(shared + '\n' + src, ctx); await new Promise(r => setTimeout(r, 20));
  const markup = el['water-tiles'].innerHTML + el['water-bars'].innerHTML;
  assert.match(markup, /&lt;img/); assert.doesNotMatch(markup, /<img|NaN/);
});
