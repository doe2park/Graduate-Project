/* Zone selection logic of scan-splat.html (pure functions between markers; no browser needed). */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../scan-splat.html'),'utf8');
function logic(){const m=src.match(/\/\* ZONE LOGIC \*\/([\s\S]*?)\/\* END ZONE LOGIC \*\//);assert.ok(m,'zone logic block exists');
 const c={Math,Number,Array,Set,URL};vm.createContext(c);vm.runInContext(m[1]+';this.selectZone=selectZone;this.normalizeZoneIndex=normalizeZoneIndex;this.ZONE_HYSTERESIS=ZONE_HYSTERESIS;',c);return c}
const box=(x0,z0,x1,z1)=>({min:[x0,5,z0],max:[x1,7,z1]});
const zones=[
 {id:'west',name:'West',coreBounds:box(0,0,10,10),corePositions:[[1,1],[9,9]]},
 {id:'east',name:'East',coreBounds:box(20,0,30,10),corePositions:[[21,1],[29,9]]},
 {id:'south',name:'South',coreBounds:box(0,20,30,30),corePositions:[[5,25],[25,25]]}];
test('camera inside exactly one core box selects that zone',()=>{const {selectZone}=logic();
 assert.equal(selectZone(zones,5,5),'west');assert.equal(selectZone(zones,25,5),'east');assert.equal(selectZone(zones,15,25),'south')});
test('overlapping boxes pick the zone with the nearest core station',()=>{const {selectZone}=logic();
 const z=[{id:'a',coreBounds:box(0,0,20,10),corePositions:[[2,2],[18,2]]},{id:'b',coreBounds:box(10,0,30,10),corePositions:[[12,8],[28,8]]}];
 assert.equal(selectZone(z,3,2),'a');assert.equal(selectZone(z,28,8),'b');assert.equal(selectZone(z,14,5),'b');assert.equal(selectZone(z,16,2),'a')});
test('outside every core box falls back to the nearest zone',()=>{const {selectZone}=logic();
 assert.equal(selectZone(zones,12,5),'west');assert.equal(selectZone(zones,18,5),'east');assert.equal(selectZone(zones,-50,-50),'west');assert.equal(selectZone(zones,100,100),'south')});
test('without corePositions the box distance is used',()=>{const {selectZone}=logic();
 const z=zones.map(({id,coreBounds})=>({id,coreBounds}));assert.equal(selectZone(z,5,5),'west');assert.equal(selectZone(z,17,5),'east');assert.equal(selectZone(z,15,15),'south')});
test('current zone is kept near a boundary (no flapping) but not once clearly outside',()=>{const {selectZone,ZONE_HYSTERESIS}=logic();
 assert.ok(ZONE_HYSTERESIS>0);
 assert.equal(selectZone(zones,10.5,5,'west'),'west');assert.equal(selectZone(zones,19.5,5,'west'),'east');
 assert.equal(selectZone(zones,14.9,5),'west');assert.equal(selectZone(zones,14.9,5,'east'),'east');assert.equal(selectZone(zones,14.9,5,'west'),'west');
 const near=selectZone(zones,10.6,1,'east');assert.equal(near,'west'); /* east is 10.4 m away, not kept */
 assert.equal(selectZone(zones,20.2,1,'west'),'east')});
test('with a camera height, a zone on another floor with the same footprint is not picked',()=>{const {selectZone}=logic();
 const fl=(id,y0,y1)=>({id,coreBounds:{min:[0,y0,0],max:[10,y1,10]},bounds:{min:[-3,y0,-3],max:[13,y1,13]},corePositions:[[5,5]]});
 const z=[fl('l1',7.0,7.4),fl('l2',11.3,11.7),{id:'stair',coreBounds:{min:[10,7.2,0],max:[14,11.5,4]},bounds:{min:[8,7.0,-2],max:[16,11.7,6]},corePositions:[[12,2]]}];
 assert.equal(selectZone(z,5,5,null,7.2),'l1');assert.equal(selectZone(z,5,5,null,11.5),'l2');
 assert.equal(selectZone(z,5,5,'l1',11.5),'l2','a current zone on the wrong floor is dropped');
 assert.equal(selectZone(z,12,2,null,9.4),'stair','between floors only the stair zone spans the height');
 assert.equal(selectZone(z,5,5,null,30),'l1','no zone at this height: every zone is considered, as without y');
 assert.equal(selectZone(z,5,5),'l1','without y the result is the XZ-only one')});
test('invalid input keeps the current zone',()=>{const {selectZone}=logic();
 assert.equal(selectZone([],1,1,'x'),'x');assert.equal(selectZone(null,1,1),null);assert.equal(selectZone(zones,NaN,1,'east'),'east')});
const entry=(id,extra={})=>({id,name:id.toUpperCase(),manifest:id+'/viewer.json',bounds:box(0,0,5,5),coreBounds:box(1,1,4,4),corePositions:[[2,2]],...extra});
test('zones index is validated and manifests resolve against the index URL',()=>{const {normalizeZoneIndex}=logic();
 const ok=normalizeZoneIndex({schema:1,frame:'scan-y-up-metres',capture:'2026-09-17',defaultZone:'b',zones:[entry('a'),entry('b')]},'http://localhost:8000/scan-assets/gaussian/2026-09-17/zones/index.json');
 assert.equal(ok.defaultZone,'b');assert.equal(ok.zones[0].manifestURL,'http://localhost:8000/scan-assets/gaussian/2026-09-17/zones/a/viewer.json');
 assert.equal(normalizeZoneIndex({schema:1,frame:'scan-y-up-metres',zones:[entry('a')],defaultZone:'zz'},'http://h/i.json').defaultZone,'a');
 const base='http://h/zones/index.json',good={schema:1,frame:'scan-y-up-metres',zones:[entry('a')]};
 for(const bad of [null,{...good,schema:2},{...good,frame:'other'},{...good,zones:[]},{...good,zones:[entry('a'),entry('a')]},
   {...good,zones:[entry('a',{coreBounds:{min:[0,0],max:[1,1]}})]},{...good,zones:[entry('a',{manifest:'http://evil.example/v.json'})]},{...good,zones:[entry('a',{name:3})]}])
  assert.throws(()=>normalizeZoneIndex(bad,base));
 assert.equal(normalizeZoneIndex(good,base).zones[0].corePositions.length,1)});
test('single-scene behaviour stays the default and the viewer shows a zone label',()=>{
 assert.match(src,/get\('manifest'\)\|\|'scan-assets\/gaussian\/2026-05-06\/viewer\.json'/);assert.match(src,/captureParam\)rel=`scan-assets\/gaussian\/\$\{captureParam\}\/viewer\.json`/);
 assert.match(src,/id="zoneLabel"/);assert.match(src,/Zone: \$\{z\.name\}/);
 assert.match(src,/params\.get\('zones'\)/);assert.match(src,/old\.dispose\(\)/);
 assert.match(src,/if\(!explicit&&params\.get\('manifest'\)\)return null/)});
test('zone index scope is passed through (bounded) and shown; the published Oct 18 index validates if present',()=>{const {normalizeZoneIndex}=logic();
 const idx={schema:1,frame:'scan-y-up-metres',scope:'x'.repeat(500),zones:[entry('a')]};assert.equal(normalizeZoneIndex(idx,'http://h/z/index.json').scope.length,300);
 assert.equal(normalizeZoneIndex({...idx,scope:undefined},'http://h/z/index.json').scope,'');
 assert.match(src,/if\(zoneIndex\.scope\)/);
 const f=path.join(__dirname,'../scan-assets/gaussian/2026-10-18/zones/index.json');if(!fs.existsSync(f))return;
 const n=normalizeZoneIndex(JSON.parse(fs.readFileSync(f,'utf8')),'http://127.0.0.1:8790/scan-assets/gaussian/2026-10-18/zones/index.json');
 assert.equal(n.capture,'2026-10-18');assert.ok(n.zones.some(z=>z.id==='l1-a'));assert.equal(n.zones[0].manifestURL,'http://127.0.0.1:8790/scan-assets/gaussian/2026-10-18/zones/l1-a/viewer.json');assert.match(n.scope,/not surveyed/)});
test('an index may narrow the swap hysteresis; missing or out-of-range values keep the default',()=>{const {selectZone,normalizeZoneIndex,ZONE_HYSTERESIS}=logic();
 /* 10.6 m from west's nearest core station, 10.4 m from east's: kept with the default 1.5 m, swapped with 0.1 m */
 assert.equal(selectZone(zones,14.9,5,'west'),'west');assert.equal(selectZone(zones,15.4,5,'west',undefined,.4),'east');assert.equal(selectZone(zones,14.9,5,'west',undefined,.4),'west');
 const e=id=>({id,name:id,manifest:id+'/viewer.json',coreBounds:box(0,0,1,1),bounds:box(0,0,1,1)}),idx=h=>normalizeZoneIndex({schema:1,frame:'scan-y-up-metres',zones:[e('a')],hysteresisMetres:h},'http://h/i.json').hysteresis;
 assert.equal(idx(.4),.4);for(const bad of [undefined,0,-1,99,'1',NaN])assert.equal(idx(bad),ZONE_HYSTERESIS)});
test('core stations with a height tell stacked floors apart where their height ranges overlap',()=>{const {selectZone}=logic();
 /* an atrium zone whose stairs reach up to the mezzanine, and the mezzanine zone above it: same footprint, overlapping heights */
 const hb=(y0,y1)=>({min:[0,y0,0],max:[10,y1,10]}),z=[
  {id:'atrium',name:'A',coreBounds:hb(6.4,10.4),bounds:hb(6.4,10.4),corePositions:[[5,5,7.3],[9,9,10.4]]},
  {id:'mezz',name:'M',coreBounds:hb(11.4,12.4),bounds:hb(11.4,12.4),corePositions:[[1,1,11.7],[8,2,11.7]]}];
 assert.equal(selectZone(z,5,5,null,11.7),'mezz','on the mezzanine, above an atrium station: 4.4 m of height outweighs 4 m in plan');
 assert.equal(selectZone(z,5,5,null,7.3),'atrium');
 assert.equal(selectZone(z,5,5,'atrium',11.7),'mezz','a current zone on the floor below is not kept');
 const flat=z.map(q=>({...q,corePositions:q.corePositions.map(p=>p.slice(0,2))}));
 assert.equal(selectZone(flat,5,5,null,11.7),'atrium','without heights the plan distance alone decides, as before')});
