// Local V2 server with twin/, viewer-src/bim-explorer/, buildings/grimes/, interior/ and data/.
// Run with VIEWER_BASE_URL and optionally PLAYWRIGHT_MODULE and BROWSER_CHANNEL.
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const base = new URL(process.env.VIEWER_BASE_URL);
assert.ok(['localhost','127.0.0.1'].includes(base.hostname));

async function run() {
  const browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL || undefined});
  try {
    const page = await browser.newPage({viewport:{width:1126,height:698}, deviceScaleFactor:1.5});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('response', r => {
      // The campus map queries optional OSM features before leaving for Grimes.
      if (r.status() >= 400 && new URL(r.url()).hostname === 'overpass-api.de') {
        console.warn('Campus Overpass request failed', r.status());
        return;
      }
      if (r.status() >= 400 && !r.url().includes('/capture-local/')) errors.push(r.status()+' '+r.url());
    });
    await page.addInitScript(() => {
      window.contextLost = false;
      document.addEventListener('webglcontextlost', () => { window.contextLost = true; }, true);
    });
    page.setDefaultTimeout(120000);
    await page.goto(new URL('/plan-models/index.html?layer=energy&view=campus',base).href,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(() => window.viewerState?._debug.nbShells.done);
    await page.evaluate(() => viewerState.api.enterFromCampus('grimes'));
    await page.waitForURL(u => u.origin===locationOrigin && u.pathname.endsWith('/scan-compare.html'),{waitUntil:'domcontentloaded'});
    await page.waitForFunction(() => [...document.querySelectorAll('iframe')].some(f => f.contentWindow?.splatInspection));
    const scan = page.frames().find(f=>f.url().includes('scan-splat.html'));
    const bim = page.frames().find(f=>f.url().includes('scan-bim.html'));
    await scan.waitForFunction(() => {
      const s = splatInspection();
      return s.state==='error' || (s.count>2500000 && s.zone.resident>45);
    });
    const before = await scan.evaluate(() => splatInspection());
    console.log('scan', before.state, before.count, before.zone?.resident, before.error);
    assert.equal(before.state,'ready');
    assert.ok(before.zone.decoded > 0 && !before.zone.decoderFailed, 'background decoder active');
    const rows = await scan.evaluate(() => Object.keys(splatInspection().zone.levels).map(id =>
      splatCellViewer(id).splatMesh.splatDataTextures.centerColors?.size?.y));
    assert.ok(rows.some(h=>h>0 && h<1024), 'small tiles must not allocate the old 1024-row minimum');
    await bim.waitForFunction(() => window.overlayInspection?.().on && Object.values(overlayInspection().layers).some(l=>l.loaded && l.visible));
    if (process.env.GRIMES_WALK === '1') {
      await scan.waitForFunction(()=>splatInspection().count>2980000);
      await scan.evaluate(()=>{
        window.focus();
        const walk = window.walkSample = {frames:[], zones:new Set(), start:splatInspection().camera.position};
        let last = performance.now();
        function sample(){
          const now = performance.now();
          walk.frames.push(now-last);
          last=now;
          walk.zones.add(splatInspection().zone.views.active);
          walk.raf=requestAnimationFrame(sample);
        }
        walk.raf=requestAnimationFrame(sample);
      });
      for (const [key,ms] of [['KeyW',18000],['KeyS',6000]]) {
        await page.keyboard.down(key);
        try { await page.waitForTimeout(ms); } finally { await page.keyboard.up(key); }
      }
      const report=await scan.evaluate(()=>{
        const {frames,zones,start,raf}=window.walkSample;
        cancelAnimationFrame(raf);
        frames.sort((a,b)=>a-b);
        return {frames:frames.length, zones:[...zones], start, end:splatInspection().camera.position,
          p95:frames[Math.floor(frames.length*.95)], worst:frames.at(-1), over100ms:frames.filter(d=>d>100).length};
      });
      console.log('Continuous walk',report);
      assert.ok(report.zones.includes('l1-c') && report.zones.includes('l1-b'));
      assert.notDeepEqual(report.start,report.end);
    }
    await page.mouse.move(480,380);
    await page.mouse.down();
    await page.mouse.move(620,400,{steps:12});
    await page.mouse.up();
    await page.waitForTimeout(3500);
    const after = await scan.evaluate(() => splatInspection());
    assert.notDeepEqual(after.camera.quaternion,before.camera.quaternion);
    assert.equal(after.state,'ready');
    for (const f of [scan,bim]) assert.equal(await f.evaluate(()=>window.contextLost),false);
    console.log('rotated', after.count, await bim.evaluate(()=>overlayInspection().layers), errors);
    if (process.env.GRIMES_SCREENSHOT) await page.screenshot({path:process.env.GRIMES_SCREENSHOT});
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
}
const locationOrigin = base.origin;
run().catch(e=>{console.error(e);process.exitCode=1});
