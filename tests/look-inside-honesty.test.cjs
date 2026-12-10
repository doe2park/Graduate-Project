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
