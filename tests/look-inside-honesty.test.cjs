/* Look inside (plan-models viewer): the slim bar may hide the provenance line behind its "i" button, but it must never drop it.
   Static checks on the published copy (plan-models/), no browser needed. */
const {test} = require('node:test'); const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const dir = process.env.PLAN_MODELS || path.join(__dirname, '../plan-models');
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(dir, 'viewer.js'), 'utf8');

test('the bar keeps an "i" button whose pop-up holds the provenance line', () => {
  assert.match(html, /<button[^>]*id="bhInfo"[^>]*aria-label="About this view"/);
  const pop = html.match(/<div class="bh-pop" id="bhInfoPop"[^>]*>([\s\S]*?)<\/div>\s*<div class="bh-pop"/);
  assert.ok(pop, 'bhInfoPop missing');
  assert.match(pop[1], /id="bhNote"/);
});

test('the provenance line says how the view is drawn, that the model is plan-derived and not surveyed, and where heights come from', () => {
  const m = js.match(/\$\('bhNote'\)\.textContent = '([^']*)' \+ heightsText\(\);/);
  assert.ok(m, 'bhNote text assignment missing');
  assert.match(m[1], /Levels spread apart and cut for viewing/);
  assert.match(m[1], /plan-derived model, not surveyed/);
});

test('the "i" button opens the pop-up', () => {
  assert.match(js, /\$\('bhInfo'\)\.addEventListener\('click', \(\) => browsePop\('bhInfoPop'\)\)/);
});

// The calm left panel in Look inside folds sections shut and puts notes behind an "i", but provenance stays on the page.
// (Which rows carry the tag, and its words: tests/viewer-ui.test.mjs.)
test('layer rows keep their "inferred" tag, and no Look inside rule hides it', () => {
  assert.match(js, /if \(isInferred\(c\)\) label\.append\(h\('span', \{ class: 'tag'/);
  const calm = html.split('\n').filter(l => /body\.inside-rail|body\.inside-panel/.test(l)).join('\n');
  assert.ok(calm.length, 'Look inside panel rules missing');
  assert.doesNotMatch(calm, /\.tag\b/, 'a Look inside rule touches the tag');
  assert.doesNotMatch(calm, /\.fb\s+label|\.fb\s+\.row\s*\{[^}]*display\s*:\s*none/, 'a Look inside rule hides layer rows');
});

test('the shell note stays reachable: it sits in the shell section, whose header carries the "i" that shows it', () => {
  assert.match(js, /\$\('shellLayers'\)\.append\(h\('div', \{ class: 'note inf' \}, 'Approximated from photos and the plan outline, not measured\.'\)\)/);
  assert.match(html, /<div class="sec bonly fold" data-fold="shell">\s*<div class="hdr"><span>Exterior shell<\/span><span class="acts"><button class="mini fold-i"/);
  assert.match(html, /body\.inside-rail \.fold\.info-open \.fb \.note\.inf\{display:block\}/);
  assert.match(js, /insidePanel\.info\[k\] = sec\.classList\.toggle\('info-open'\)/);
});
