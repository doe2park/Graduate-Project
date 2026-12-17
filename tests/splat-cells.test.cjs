/* Cells mode of scan-splat.html: pure functions between the CELL LOGIC markers (no browser needed). */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../scan-splat.html'),'utf8');
function logic(){const m=src.match(/\/\* CELL LOGIC[\s\S]*?\*\/([\s\S]*?)\/\* END CELL LOGIC \*\//);assert.ok(m,'cell logic block exists');
 const c={Math,Number,Array,Set,Map,URL,Object};vm.createContext(c);
 vm.runInContext(m[1]+';this.f={cellDistance,normalizeCellIndex,planCells,cellDrawOrder,nextCellWork,CELL_RANGES,cellOrderDistance,occSolid,CELL_HIDDEN,cameraZone,approachZone,viewPlanDistance,fadeToward,VIEW_BONUS,VIEW_HYSTERESIS,VIEW_ACTIVE,VIEW_OWN_CELL,viewLayers,zoneFloors,splitOrder,validSplit,VIEW_FLOOR_BAND,VIEW_FLOOR_WEIGHT,zoneViewsIn,VIEW_PENDING_MS};',c);return c.f}
const lv=(full)=>[{name:'full',file:'x/full.ksplat',splatCount:full,sh:2},{name:'mid',file:'x/mid.ksplat',splatCount:Math.round(full*.4)},{name:'lite',file:'x/lite.ksplat',splatCount:Math.round(full*.12)}];
const cell=(id,x,z,h,full=300000)=>({id,zone:id.split('~')[0],name:id,stations:[[x,z,h]],levels:lv(full)});   /* raw index entry */
const ready=(id,x,z,h,full)=>{const c=cell(id,x,z,h,full);return {...c,levels:c.levels.map(l=>({name:l.name,url:l.file,count:l.splatCount,sh:l.sh||0}))};};   /* normalized */
const idx=cells=>({schema:1,layout:'cells',frame:'scan-y-up-metres',capture:'2026-11-29',cells});

test('cells index is validated, levels resolve against the index URL and sort most detailed first',()=>{const {normalizeCellIndex}=logic();
 const raw=cell('a~0',0,0,1.5);raw.levels=[...raw.levels].reverse();
 const n=normalizeCellIndex(idx([raw]),'http://h/w/cells/s/index.json');
 assert.deepEqual(n.cells[0].levels.map(l=>l.name),['full','mid','lite']);assert.equal(n.cells[0].levels[0].url,'http://h/w/cells/s/x/full.ksplat');
 assert.equal(n.cells[0].levels[0].sh,2);assert.equal(n.cells[0].levels[1].sh,0);
 const good=idx([cell('a~0',0,0,1.5)]);
 for(const bad of [null,{...good,layout:undefined},{...good,schema:2},{...good,frame:'z-up'},{...good,cells:[]},idx([cell('a',0,0,1),cell('a',1,1,1)]),
   idx([{...cell('a',0,0,1),stations:[[0,0]]}]),idx([{...cell('a',0,0,1),levels:[{name:'full',file:'http://evil.example/a.ksplat',splatCount:5}]}]),
   idx([{...cell('a',0,0,1),levels:[{name:'full',file:'a.json',splatCount:5}]}]),idx([{...cell('a',0,0,1),levels:[{name:'full',file:'a.ksplat',splatCount:0}]}])])
  assert.throws(()=>normalizeCellIndex(bad,'http://h/i.json'));
});
test('a zone index is not taken for a cells index (opt-in by content)',()=>{const {normalizeCellIndex}=logic();
 assert.throws(()=>normalizeCellIndex({schema:1,frame:'scan-y-up-metres',zones:[{id:'a'}]},'http://h/i.json'));
 assert.match(src,/if\(json\.layout==='cells'\)return \{cellIndex:normalizeCellIndex/);});
test('distance counts height double',()=>{const {cellDistance}=logic();const c=ready('a',0,0,10);
 assert.equal(cellDistance(c,3,10,4),5);assert.equal(cellDistance(c,0,11,0),2);});
test('draw order is far to near',()=>{const {cellDrawOrder}=logic();
 assert.deepEqual(cellDrawOrder([ready('a',0,0,1),ready('b',10,0,1),ready('c',4,0,1)],1,1,0),['b','c','a']);});
test('plan: nearest cell full, near cells full, farther middle, far light, out of range none (explicit ranges)',()=>{const {planCells}=logic();
 const R={near:9,mid:16,far:25,keep:3};
 const cells=[ready('here',0,0,1),ready('near',R.near-2,0,1),ready('mid',(R.near+R.mid)/2,0,1),ready('far',R.far-1,0,1),ready('gone',R.far+R.keep+5,0,1)];
 const p=planCells(cells,0,1,0,3e6,0,new Map(),R);
 assert.equal(p.get('here'),0);assert.equal(p.get('near'),0);assert.equal(p.get('mid'),1);assert.equal(p.get('far'),2);assert.equal(p.has('gone'),false);});
test('default ranges: the budget decides, nearest cells get full detail first',()=>{const {planCells}=logic();
 const cells=[0,4,8,12,16,20].map((x,i)=>ready('c'+i,x,0,1,600000));
 const p=planCells(cells,0,1,0,3e6);let used=0;for(const c of cells)used+=c.levels[p.get(c.id)].count;
 assert.ok(used<=3e6);assert.equal(p.get('c0'),0);assert.equal(p.get('c1'),0);assert.equal(p.get('c2'),0);assert.ok(p.get('c5')>0);
 for(let i=1;i<cells.length;i++)assert.ok(p.get('c'+i)>=p.get('c'+(i-1)),'detail never increases with distance');});
test('plan respects the budget: farther cells lose detail first, the nearest keeps it',()=>{const {planCells}=logic();
 const cells=[ready('a',0,0,1,2000000),ready('b',3,0,1,900000),ready('c',5,0,1,900000)];
 const p=planCells(cells,0,1,0,3e6),cnt=(c,i)=>c.levels[i].count;assert.ok(p.size===3);
 assert.equal(p.get('a'),0);assert.ok(p.get('b')<=p.get('c'));assert.ok(p.get('c')>0,'the farthest cell is not full');
 let used=0;for(const c of cells)if(p.has(c.id))used+=cnt(c,p.get(c.id));assert.ok(used<=3e6);});
test('phones: top level is the middle one and the 1 M budget holds',()=>{const {planCells}=logic();
 const cells=[ready('a',0,0,1,2000000),ready('b',3,0,1,300000),ready('c',20,0,1,300000)];
 const p=planCells(cells,0,1,0,1e6,1);assert.equal(p.get('a'),1);assert.ok(![...p.values()].includes(0));
 let used=0;for(const c of cells)if(p.has(c.id))used+=c.levels[p.get(c.id)].count;assert.ok(used<=1e6);});
test('a cap on resident cells keeps the nearest ones (phones)',()=>{const {planCells}=logic();
 const cells=[0,2,4,6,8].map((x,i)=>ready('c'+i,x,0,1,1000));
 const p=planCells(cells,0,1,0,1e6,1,new Map(),undefined,undefined,3);assert.deepEqual([...p.keys()].sort(),['c0','c1','c2']);});
test('a loaded level is kept a little beyond its range (no flapping at the edge)',()=>{const {planCells}=logic();
 const R={near:9,mid:16,far:25,keep:3},cells=[ready('here',0,0,1),ready('edge',R.near+1,0,1)];
 assert.equal(planCells(cells,0,1,0,3e6,0,new Map(),R).get('edge'),1);
 assert.equal(planCells(cells,0,1,0,3e6,0,new Map([['edge',0]]),R).get('edge'),0);
 assert.equal(planCells([ready('here',0,0,1),ready('edge',R.far+1,0,1)],0,1,0,3e6,0,new Map([['edge',2]]),R).get('edge'),2,'kept past far');});
test('next work: nearest missing or upgrade first; unplanned released; lighter-planned only offered to shrink',()=>{const {nextCellWork}=logic();
 const cells=[ready('a',0,0,1),ready('b',5,0,1),ready('c',20,0,1),ready('d',50,0,1)];
 const plan=new Map([['a',0],['b',0],['c',2]]),res=new Map([['a',0],['b',2],['c',0],['d',2]]);
 const w=nextCellWork(cells,plan,res,0,1,0);
 assert.equal(JSON.stringify(w.load),JSON.stringify({id:'b',level:0}));assert.equal(JSON.stringify(w.release),'["d"]');assert.equal(JSON.stringify(w.shrink),'["c"]');
 assert.equal(nextCellWork(cells,plan,res,0,1,0,new Set(['b'])).load,null,'a failed cell is skipped');});
test('a cell whose near stations are behind a wall is drawn before the cell the camera stands in',()=>{const {cellDrawOrder,cellOrderDistance,occSolid,CELL_HIDDEN}=logic();
 /* wall: the plane x = 1.0..1.3 (one 0.3 m box thick), y 0..3, z -3..3; grid origin (-3,0,-3), 0.3 m boxes, 20 x 10 x 20 */
 const shape=[20,10,20],bits=new Uint8Array(Math.ceil(20*10*20/8));for(let j=0;j<10;j++)for(let k=0;k<20;k++){const b=13+20*(j+10*k);bits[b>>3]|=1<<(b&7);}
 const occ={origin:[-3,0,-3],size:.3,shape,bits};assert.equal(occSolid(occ,1.1,1,0),true);assert.equal(occSolid(occ,.5,1,0),false);
 const corridor=ready('corridor',0.1,0,1.5),hall=ready('hall',1.4,0,1.5);   /* camera at x 0.85: hall station 0.55 m away but behind the wall (x 0.9-1.2), corridor 0.75 m */
 assert.ok(cellOrderDistance(hall,.85,1.5,0,occ)>=CELL_HIDDEN);assert.ok(Math.abs(cellOrderDistance(corridor,.85,1.5,0,occ)-.75)<1e-9);
 assert.deepEqual([...cellDrawOrder([corridor,hall],.85,1.5,0,occ)],['hall','corridor']);
 assert.deepEqual([...cellDrawOrder([corridor,hall],.85,1.5,0)],['corridor','hall'],'without walls the plain distance decides');
 const n=logic().normalizeCellIndex({...idx([cell('a',0,0,1)]),occupancy:{file:'occupancy.bin',origin:[0,0,0],size:.3,shape:[2,2,2]}},'http://h/c/index.json');
 assert.equal(n.occupancy.url,'http://h/c/occupancy.bin');
 assert.equal(logic().normalizeCellIndex({...idx([cell('a',0,0,1)]),occupancy:{file:'http://evil.example/o.bin',origin:[0,0,0],size:.3,shape:[2,2,2]}},'http://h/c/index.json').occupancy,null);});
test('camera-zone views: parsed only when present, marked as views',()=>{const {normalizeCellIndex}=logic();
 const base={...idx([cell('a~0',0,0,1)])};assert.equal(normalizeCellIndex(base,'http://h/c/index.json').views.length,0);
 const n=normalizeCellIndex({...base,views:[{...cell('a~v0',0,0,1),zone:'a'}]},'http://h/c/index.json');
 assert.equal(n.views.length,1);assert.equal(n.views[0].view,true);assert.equal(n.views[0].zone,'a');assert.equal(n.cells[0].view,undefined);
 assert.throws(()=>normalizeCellIndex({...base,views:[{id:'x'}]},'http://h/c/index.json'));});
test('camera zone: nearest zone, kept on a border within the hysteresis; approach zone within range',()=>{const {cameraZone,approachZone,VIEW_HYSTERESIS}=logic();
 const a=ready('a~0',0,0,1.5),b=ready('b~0',10,0,1.5),v={...ready('b~v0',0,0,1.5),zone:'b',view:true};a.zone='a';b.zone='b';
 assert.equal(cameraZone([a,b,v],1,1.5,0,null),'a','views do not decide the zone');
 assert.equal(cameraZone([a,b],5.2,1.5,0,null),'b');assert.equal(cameraZone([a,b],5+VIEW_HYSTERESIS/2-.01,1.5,0,null,'a'),'a');
 assert.equal(cameraZone([a,b],9,1.5,0,null,'a'),'b');
 assert.equal(approachZone([a,b],3,1.5,0,null,'a',8),'b');assert.equal(approachZone([a,b],1,1.5,0,null,'a',8),null);});
test('view planning distance: active zone first, approached zone after, others never; fades are rate-limited',()=>{const {viewPlanDistance,fadeToward,VIEW_BONUS,VIEW_ACTIVE,VIEW_OWN_CELL,planCells}=logic();
 const v={view:true,zone:'b'};assert.equal(viewPlanDistance({zone:'a'},5,'b',null),5);assert.equal(viewPlanDistance({zone:'b'},5,'b',null),5+VIEW_OWN_CELL,'the camera zone\'s own cells give way to its views');
 assert.equal(viewPlanDistance(v,5,'a',null,'b'),5,'the previous zone\'s views are kept until its cells are back');
 assert.equal(viewPlanDistance(v,5,'b',null),5*VIEW_ACTIVE);assert.equal(viewPlanDistance(v,5,'a','b'),5+VIEW_BONUS);assert.equal(viewPlanDistance(v,5,'a','c'),Infinity);
 assert.equal(fadeToward(0,1,.3,.6),.5);assert.equal(fadeToward(.9,1,.3,.6),1);assert.equal(fadeToward(1,0,.3,.6),.5);
 const cells=[ready('a~0',0,0,1),{...ready('b~v0',1,0,1),zone:'b',view:true}],dist=(c,x,y,z)=>viewPlanDistance(c,Math.hypot(c.stations[0][0]-x,c.stations[0][1]-z),'a',null);
 assert.equal(planCells(cells,0,1,0,3e6,0,new Map(),undefined,dist).has('b~v0'),false,'views of other zones are not loaded');});
test('view layers: camera zone views on top, its cells until they are in, other views until their cells are back',()=>{const {viewLayers}=logic();
 const u=[{id:'a~0',zone:'a'},{id:'a~v0',zone:'a',view:true},{id:'b~0',zone:'b'},{id:'b~v0',zone:'b',view:true}];
 const plan=new Map([['a~v0',0],['a~0',0],['b~0',0],['b~v0',0]]),order=['b~0','b~v0','a~0','a~v0'];
 let L=viewLayers(order,u,'a',plan,new Map([['a~0',{}],['a~v0',{opacity:.5}],['b~v0',{opacity:1}]]));
 assert.deepEqual([...L.top],['a~v0']);assert.deepEqual([...L.under],['b~0','b~v0','a~0'],'a cells while its view fades in; b view while b cells are missing');
 assert.equal(L.targets.get('a~v0'),1);assert.equal(L.targets.get('b~v0'),1);
 L=viewLayers(order,u,'a',plan,new Map([['a~0',{}],['a~v0',{opacity:1}],['b~0',{}],['b~v0',{opacity:1}]]));
 assert.deepEqual([...L.under],['b~0','b~v0']);assert.equal(L.targets.get('b~v0'),0,'b cells are back: its view fades out');
 L=viewLayers(order,u,'a',plan,new Map([['a~0',{}],['a~v0',{opacity:.4}],['b~0',{}],['b~v0',{opacity:1}]]));
 assert.equal(L.targets.get('b~v0'),1,'b cells are back but a views are not fully in: b view stays (no hole at a switch)');
 assert.match(src,/if\(prevCellsIn&&activeViewsIn\)prevZone=null/,'the previous zone\'s views stay planned until the camera zone\'s views are in');});
test('view chunks with k-d split paths: validated, drawn far side first at every split',()=>{const {normalizeCellIndex,splitOrder,viewLayers}=logic();
 const base={...idx([cell('a~0',0,0,1)])},view=(id,split)=>({...cell(id,0,0,1),zone:'a',split});
 const n=normalizeCellIndex({...base,views:[view('a~v0',[[0,2,-1]]),view('a~v1',[[0,2,1],[2,5,1]]),view('a~v2',[[0,2,1],[2,5,-1]]),view('a~v3',[[0,'2',1]]),{...cell('a~v4',0,0,1),zone:'a'}]},'http://h/c/index.json');
 assert.deepEqual(n.views.map(v=>v.split&&v.split.length),[1,2,2,null,null],'a malformed or missing path is ignored (distance order)');
 /* tree: x<2 | x>=2 -> (z<5 | z>=5) */
 const u=n.views.slice(0,3);
 assert.deepEqual([...splitOrder(u,0,0,0)],['a~v1','a~v2','a~v0'],'camera at x<2: the x>=2 side first, z>=5 before z<5 (camera z<5)');
 assert.deepEqual([...splitOrder(u,3,0,9)],['a~v0','a~v2','a~v1'],'camera in v1: v1 last');
 assert.deepEqual([...splitOrder(u,3,0,1)],['a~v0','a~v1','a~v2']);
 /* in viewLayers: only for the camera zone's views, and only when every one of them has a path */
 const plan=new Map(u.map(v=>[v.id,0])),res=new Map(u.map(v=>[v.id,{opacity:1}])),order=['a~v0','a~v1','a~v2'];
 assert.deepEqual([...viewLayers(order,u,'a',plan,res,[3,0,9]).top],['a~v0','a~v2','a~v1']);
 assert.deepEqual([...viewLayers(order,u,'a',plan,res).top],order,'without the camera: distance order as before');
 const mixed=[...u,{...n.views[4]}];plan.set('a~v4',0);res.set('a~v4',{opacity:1});
 assert.deepEqual([...viewLayers([...order,'a~v4'],mixed,'a',plan,res,[3,0,9]).top],[...order,'a~v4'],'a chunk without a path: distance order');});
test('floors: on a stair walked from both floors the camera zone changes near mid-height, with hysteresis; one floor unchanged',()=>{const {cameraZone,approachZone,zoneFloors,VIEW_FLOOR_BAND,VIEW_FLOOR_WEIGHT}=logic();
 /* lower zone: floor at 1.5 m plus stair stations up to the top (5.5 m); upper zone: floor at 6 m plus stair stations down to 2 m.
    The stair runs along x from 0 (h 1.5) to 10 (h 6); both zones have a station every metre on it. */
 const st=h=>[...Array(11)].map((_,i)=>[i,0,1.5+.45*i]).filter(p=>p[2]>=h[0]-1e-9&&p[2]<=h[1]+1e-9);
 const row=(x0,dx,h)=>[...Array(20)].map((_,i)=>[x0+dx*i,0,h]);   /* 20 floor stations: most of a zone's stations are on its floor */
 const lo={...ready('lo~0',0,0,1.5),zone:'lo',stations:row(-1,-1,1.5)},loS={...ready('lo~2',0,0,1.5),zone:'lo',stations:st([1.5,5.5])};
 const hi={...ready('hi~0',0,0,6),zone:'hi',stations:row(11,1,6)},hiS={...ready('hi~2',0,0,6),zone:'hi',stations:st([2,6])};
 const cells=[lo,loS,hi,hiS],floors=zoneFloors(cells);
 assert.equal(floors.get('lo'),1.5);assert.equal(floors.get('hi'),6);
 const walk=(xs,useFloors)=>{let z=null;const out=[];for(const x of xs){z=cameraZone(cells,x,1.5+.45*x,0,null,z,1,useFloors?floors:null);out.push(z);}return out;};
 const up=[...Array(101)].map((_,i)=>i/10),down=[...up].reverse(),first=(xs,zs,zone)=>xs[zs.indexOf(zone)];
 assert.ok(first(up,walk(up,false),'hi')>=8.5,'without floors the lower zone keeps the camera almost to the top');
 const xUp=first(up,walk(up,true),'hi'),xDown=first(down,walk(down,true),'lo'),mid=5;
 assert.ok(xUp>mid&&xUp<mid+1.5,'up: changes just above mid-height ('+xUp+')');assert.ok(xDown<mid&&xDown>mid-1.5,'down: just below ('+xDown+')');
 assert.ok(xUp-xDown>=.5,'hysteresis: no flapping at one height');
 assert.equal(approachZone(cells,4,1.5+.45*4,0,null,'lo',8,floors),'hi','the upper zone is preloaded on the stair');
 /* one floor: two zones at the same height, the camera at that height or a little off it: same choice as without floors */
 const a={...ready('a~0',0,0,1.5),zone:'a'},b={...ready('b~0',10,0,1.4),zone:'b'},fl=zoneFloors([a,b]);
 for(const [x,y] of [[2,1.5],[5.3,1.5],[7,2.3],[4.9,.8]])assert.equal(cameraZone([a,b],x,y,0,null,null,1,fl),cameraZone([a,b],x,y,0,null,null,1),x+','+y);
 assert.ok(VIEW_FLOOR_BAND>=.8&&VIEW_FLOOR_WEIGHT>=2);});
test('a zone change waits for the new zone\'s planned views, planned like the camera zone\'s meanwhile',()=>{const {zoneViewsIn,viewPlanDistance,VIEW_ACTIVE,VIEW_PENDING_MS}=logic();
 const u=[{id:'a~v0',zone:'a',view:true},{id:'b~v0',zone:'b',view:true},{id:'b~v1',zone:'b',view:true},{id:'b~0',zone:'b'}];
 const plan=new Map([['b~v0',0],['b~0',0]]);
 assert.equal(zoneViewsIn(u,'b',plan,new Map()),false);assert.equal(zoneViewsIn(u,'b',plan,new Map([['b~v0',{}]])),true,'unplanned b~v1 does not hold the change');
 assert.equal(zoneViewsIn(u,'b',new Map(),new Map()),false,'nothing planned yet: wait (one plan first)');
 assert.equal(viewPlanDistance({view:true,zone:'b'},10,'a','b',null,'b'),10*VIEW_ACTIVE);assert.equal(viewPlanDistance({zone:'b'},10,'a',null,null,'b'),10);
 assert.ok(VIEW_PENDING_MS>=1000&&VIEW_PENDING_MS<=8000);
 assert.match(src,/soonZone=pendingZone\?\?\(nextZone!==null&&zd\.get\(nextZone\)<=zd\.get\(activeZone\)\+VIEW_SOON&&Math\.abs\(cellFloors\.get\(nextZone\)-cellFloors\.get\(activeZone\)\)>VIEW_SOON_FLOOR\?nextZone:null\)/,'a zone on another floor is preloaded like the camera zone when it is nearly as near');
 assert.match(src,/if\(\(pendingPlanned&&zoneViewsIn\(units,z,lastPlan,residentCells\)\)\|\|now-pendingSince>VIEW_PENDING_MS\)/);});
test('the cells runtime keeps the existing modes intact',()=>{
 assert.match(src,/if\(!cellIndex\)viewer=makeViewer\(\)/);assert.match(src,/CELL_VIEWS=!mobile&&/);assert.match(src,/makeViewer\(lv\.sh,!!unit\.view\)/);
 assert.match(src,/layers=activeZone\?viewLayers\(/,'layers only when views exist');assert.match(src,/cameraZone\(cellIndex\.cells,p\.x,p\.y,p\.z,cellOcc,activeZone,VIEW_HYSTERESIS,cellFloors,zd\)/,'the viewer uses the floors');assert.match(src,/order=layers\?\[\.\.\.layers\.under,\.\.\.layers\.top\]:resident/);assert.match(src,/renderer\.autoClear=false/);
 assert.match(src,/:mobile\?1000000:3000000,/);assert.match(src,/phones never hold both levels/);
 const f=path.join(__dirname,'../work/gaussian-building/2026-11-29/cells');if(!fs.existsSync(f))return;
 for(const d of fs.readdirSync(f)){const p=path.join(f,d,'index.json');if(!/^\d{8}T\d{6}$/.test(d)||!fs.existsSync(p))continue;   // exported sets only
  const n=logic().normalizeCellIndex(JSON.parse(fs.readFileSync(p,'utf8')),'http://127.0.0.1:8790/work/gaussian-building/2026-11-29/cells/'+d+'/index.json');
  assert.ok(n.cells.length>1);for(const c of n.cells)assert.ok(c.levels.length===3);for(const v of n.views)assert.ok(v.view&&v.levels.length>=1);}});

/* DOWNLOAD PREFETCH (2026-12-11): the next planned cells download in parallel, builds stay one at a time */
test('next work can list the loads after the first (for download prefetch); default lists none',()=>{const {nextCellWork}=logic();
 const cells=[ready('a',0,0,1),ready('b',5,0,1),ready('c',20,0,1),ready('d',50,0,1)];
 const plan=new Map([['a',0],['b',0],['c',1],['d',2]]),res=new Map([['a',0]]);
 assert.equal(JSON.stringify(nextCellWork(cells,plan,res,0,1,0).upcoming),'[]');
 const w=nextCellWork(cells,plan,res,0,1,0,null,undefined,2);assert.equal(w.load.id,'b');assert.equal(JSON.stringify(w.upcoming),JSON.stringify([{id:'c',level:1},{id:'d',level:2}]));
 assert.equal(JSON.stringify(nextCellWork(cells,plan,res,0,1,0,new Set(['c']),undefined,2).upcoming),JSON.stringify([{id:'d',level:2}]),'a failed cell is not prefetched')});
test('prefetch wiring: desktop 3 / phones 1 downloads ahead, ?cellprefetch=0 off, one build at a time, nothing before the first cell',()=>{
 const src=require('node:fs').readFileSync(require('node:path').join(__dirname,'../scan-splat.html'),'utf8');
 assert.match(src,/const CELL_PREFETCH=params\.get\('cellprefetch'\)==='0'\?0:mobile\?1:3,cellBytes=new Map\(\);/);
 assert.match(src,/prefetchCells\(\[work\.load,\.\.\.work\.upcoming\]\);[^\n]*\n  if\(!work\.load\|\|cellLoading\|\|now-cellLastLoad<CELL_GAP\)return;/,'prefetch before the one-build gate');
 assert.match(src,/GS\.SceneFormat\.KSplat/);assert.match(src,/URL\.revokeObjectURL\(blobURL\)/);
 assert.match(src,/first=nextCellWork\(cellIndex\.cells,plan,levels,p\.x,p\.y,p\.z,null,dist\)\.load;/)});

test('four nearest stations retain the original distance ordering for short and tied lists',()=>{
 const {cellOrderDistance,occSolid,CELL_HIDDEN}=logic();
 const occ={origin:[0,0,0],size:.5,shape:[16,8,16],bits:new Uint8Array(256)};
 for(let i=0;i<occ.bits.length;i++)occ.bits[i]=(i*13)%17;
 const x=2,y=1,z=3;
 function clear([px,pz,py]){
  const dx=px-x,dy=py-y,dz=pz-z,L=Math.hypot(dx,dy,dz);
  for(let t=.25;t<L-.25;t+=.25)if(occSolid(occ,x+dx*t/L,y+dy*t/L,z+dz*t/L))return false;
  return true;
 }
 for(let n=1;n<=40;n++){
  const stations=Array.from({length:n},(_,i)=>[(i*7+n)%8,(i*3+n)%8,1+(i%2)]);
  const order=stations.map(p=>({p,d:Math.hypot(p[0]-x,p[1]-z,p[2]-y)})).sort((a,b)=>a.d-b.d);
  const seen=order.slice(0,4).find(o=>clear(o.p));
  assert.equal(cellOrderDistance({stations},x,y,z,occ,1),seen?seen.d:order[0].d+CELL_HIDDEN);
  assert.equal(cellOrderDistance({stations},x,y,z,null,1),order[0].d);
 }
});
