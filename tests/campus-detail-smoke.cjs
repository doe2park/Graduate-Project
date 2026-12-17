// Run against a locally served checkout, with playwright or PLAYWRIGHT_MODULE pointing to playwright-core.
// Example: VIEWER_BASE_URL=http://127.0.0.1:8000 node tests/campus-detail-smoke.cjs
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const url = new URL('/plan-models/index.html', process.env.VIEWER_BASE_URL);
assert.ok(['localhost', '127.0.0.1'].includes(url.hostname));

async function run() {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 564, height: 820 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(60000);
    const ids = process.argv.slice(2);
    for (const id of ids.length ? ids : ['davis', 'soda', 'hesse', 'obrien', 'mclaughlin']) {
      url.search = new URLSearchParams({ b: id, browse: '1' });
      await page.goto(url.href, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.viewerState?.browse.on &&
        !viewerState.browse.animating && viewerState.detail.settled);
      const state = await page.evaluate(() => {
        const v = viewerState;
        const first = v.browse;
        v.api.focusLevel('L2', { instant: true });
        const second = v.browse;
        v.api.exitBrowse({ instant: true });
        return { first, second, closed: v.browse, terrain: v.context.terrain, trees: v.detail.trees.shown };
      });
      assert.ok(state.terrain && state.trees > 0, id);
      assert.equal(state.second.level, 'L2');
      for (const phase of [state.first, state.second]) {
        assert.equal(phase.sink, 0, id);
        assert.ok(phase.clearance >= 0.249, id);
        assert.equal(phase.footprintCut, false, id);
      }
      assert.equal(state.closed.active, false);
      assert.equal(state.closed.footprintCut, true);
      assert.deepEqual(errors, []);
      console.log(id, 'OK', state.first.clearance, state.trees);
    }
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
