/* Cheap lens pick of scan-bim.html (2026-12-18): the ray / bounding-sphere pre-test and its wiring. The equality of the
   hits with the three.js path is measured in the browser: window.lpPickBench(x,y,n) in the overlay BIM pane. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(require('node:path').join(__dirname,'../scan-bim.html'),'utf8');
function sphereTest(){const m=html.match(/function lpRayHitsSphere\(o,d,s,at\)\{[\s\S]*?\n\}/);assert.ok(m,'lpRayHitsSphere exists');const c={};vm.createContext(c);vm.runInContext(m[0]+';this.f=lpRayHitsSphere;',c);return c.f;}
const o={x:0,y:0,z:0},along={x:0,y:0,z:-1};

test('a ray through, beside and away from an element sphere',()=>{const hit=sphereTest();
 assert.equal(hit(o,along,[0,0,-10,1],0),true,'through the centre');
 assert.equal(hit(o,along,[.9,0,-10,1],0),true,'inside the radius');
 assert.equal(hit(o,along,[1.5,0,-10,1],0),false,'beside it');
 assert.equal(hit(o,along,[0,0,10,1],0),false,'behind the eye');
 assert.equal(hit(o,along,[0,0,.5,1],0),true,'the eye is inside the sphere');});
test('the test is conservative: a ray grazing the sphere within the 2 mm pad still counts',()=>{const hit=sphereTest();
 assert.equal(hit(o,along,[1.001,0,-5,1],0),true);assert.equal(hit(o,along,[1.01,0,-5,1],0),false);});
test('an empty element (NaN sphere from an empty vertex range) is never tested',()=>{const hit=sphereTest();
 assert.equal(hit(o,along,[NaN,NaN,NaN,NaN],0),false);});
test('spheres are read at an offset in the shared array',()=>{const hit=sphereTest();
 assert.equal(hit(o,along,[9,9,9,.1, 0,0,-3,.5],4),true);assert.equal(hit(o,along,[9,9,9,.1, 0,0,-3,.5],0),false);});
test('wiring: the lens pick takes the sphere path, the three.js path stays as ?lenspick=ref and as the comparison',()=>{
 assert.match(html,/LP=\{fast:\(new URLSearchParams\(location\.search\)\.get\('lenspick'\)\?\?/);assert.match(html,/\.get\('lenspick'\):null;\}catch\{return null;\}\}\)\(\)\)!=='ref'/,'the switch also works from the compare page address');
 assert.match(html,/if\(!st\|\|st\.kind==='whole'\|\|Array\.isArray\(m\.material\)\)\{[^\n]*\n   let h;try\{ovCullApply\(\);h=rc\.intersectObject\(m,false\)\.map\(ovCullMapHit\);\}finally\{ovCullRestore\(\);\}/,'batches without an element path keep the culled data, so a culled element cannot be hit');
 assert.match(html,/const hits=LP\.fast\?lpEquipHits\(raycaster\):lpEquipHitsRef\(raycaster\);/);
 assert.match(html,/if\(!m\.visible\|\|!layerOn\(m\)\|\|!m\.layers\.test\(rc\.layers\)\)continue;/,'hidden, filtered and fully culled batches are skipped, as before');
 assert.match(html,/if\(!keep\[i\]\|\|!lpRayHitsSphere\(o,d,s,i\*4\)\)continue;tested\+\+;g\.setDrawRange\(st\.starts\[i\],st\.counts\[i\]\);probe\.raycast\(rc,out\);/,'merged batch: only kept elements, three.js triangle test on that element range');
 assert.match(html,/out\[k\]\.object=m;out\[k\]\.instanceId=i;/,'instanced batch: original instance id');
 assert.match(html,/for\(const h of lpWallHits\(_ovRay\)\)if\(h\.distance>=OV\.OCCLUSION\.nearIgnoreM\)return h\.distance;/,'wall distance uses the wall parts');
 assert.match(html,/window\.lpPickBench=/);assert.match(html,/window\.lensPickStats=/);});
