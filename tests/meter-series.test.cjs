/* Sum of several meters over time (twin/meter-series.js), as the Grimes viewer and the BIM pane draw it. */
const {test} = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const PAGES = ['grimes-bim-viewer.html', 'scan-bim.html'];
/* The function a page calls: its own copy when it has one, else the shared file, loaded the way the page loads it. */
function pageSeries(page) {
  const html = read(page), ctx = {console, Date, Intl, Map, Number, Math, Object, Array, String};
  vm.createContext(ctx);
  for (const m of html.matchAll(/<script src="(twin\/(?:element-cards|meter-series)\.js)[^"]*"><\/script>/g)) vm.runInContext(read(m[1]), ctx);
  const own = html.match(/function alignedMeterSeries\(meters\) \{[\s\S]*?\n\}/);
  if (own) vm.runInContext(own[0], ctx);
  const call = html.match(/drawSpark\(document\.getElementById\('twinSpark'\), ([\w.]*alignedMeterSeries)\(/)[1];
  return meters => JSON.parse(JSON.stringify(vm.runInContext(call, ctx)(meters)));
}
/* 24 h of quarter-hours; each meter is read a second or so later than the grid, as BMO does. */
const day = (kw, jitter) => ({timeseries_kw: Array.from({length: 96}, (_, i) => ({
  t: `2026-12-26 ${String(i >> 2).padStart(2, '0')}:${String(i % 4 * 15).padStart(2, '0')}:${String(jitter(i)).padStart(2, '0')}`, v: kw}))});

for (const page of PAGES) test(page + ': meters whose seconds differ are summed by quarter-hour', () => {
  const s = pageSeries(page)([day(5, () => 0), day(2, i => 1 + i % 2), day(20, () => 13)]);
  assert.equal(s.length, 96);
  assert.ok(s.every(p => p.v === 27));
  assert.equal(s[0].t, '2026-12-26T08:00:00.000Z', 'Pacific midnight');
  assert.ok(s.every((p, i) => !i || Date.parse(p.t) - Date.parse(s[i - 1].t) === 900000));
});
for (const page of PAGES) test(page + ': a slot without every meter is left out, never a partial sum', () => {
  const a = day(5, () => 0), b = day(2, () => 1), f = pageSeries(page);
  b.timeseries_kw.splice(10, 1); b.timeseries_kw[20].v = null;
  assert.equal(f([a, b]).length, 94);
  assert.ok(f([a, b]).every(p => p.v === 7));
  assert.deepEqual(f([a, {}]), []); assert.deepEqual(f([a, undefined]), []); assert.deepEqual(f([]), []);
});
test('two samples of one meter in a slot count once (the later one); unknown times are left out', () => {
  const {alignedMeterSeries} = require('../twin/meter-series.js');
  const s = alignedMeterSeries([{timeseries_kw: [{t: '2026-12-26 08:00:01', v: 4}, {t: '2026-12-26 08:14:00', v: 6}, {t: '?', v: 9}, {t: '2026-11-01 01:30:00', v: 9}]}]);
  assert.deepEqual(s.map(p => p.v), [6]);
});
