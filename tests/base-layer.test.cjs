/* Base layer trial of scan-splat.html (?base=1): the whole building's lightest level stays in one viewer under the cells. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const decode=fs.readFileSync(path.join(__dirname,'../twin/cell-decode.mjs'),'utf8');
const src=fs.readFileSync(path.join(__dirname,'../scan-splat.html'),'utf8'),worker=fs.readFileSync(path.join(__dirname,'../twin/base-merge.mjs'),'utf8'),core=fs.readFileSync(path.join(__dirname,'../twin/base-core.mjs'),'utf8');
function logic(){const m=src.match(/\/\* CELL LOGIC[\s\S]*?\*\/([\s\S]*?)\/\* END CELL LOGIC \*\//);assert.ok(m);const c={Math,Number,Array,Set,Map,URL,Object};vm.createContext(c);
 vm.runInContext(m[1]+';this.f={planCells,nextCellWork,CELL_RANGES};',c);return c.f}
const unit=(id,x,full=300000)=>({id,zone:'a',name:id,stations:[[x,0,1.5]],levels:[{name:'full',count:full},{name:'mid',count:Math.round(full*.4)},{name:'lite',count:Math.round(full*.12)}]});
const free=u=>({...u,levels:u.levels.map((l,i,a)=>i===a.length-1?{...l,count:0}:l)});   /* as baseUnits in the page */

test('the base layer is off unless asked for, and the switch is read from the framing page too',()=>{
 assert.match(src,/const BASE_ON=!!cellIndex&&\(baseParam==='1'\|\|baseParam==='calm'\),BASE_CALM=baseParam==='calm'/);
 assert.match(src,/const calmMove=!!baseLayer&&BASE_CALM&&now-cellMoved<CELL_STILL,held=\[\];/);
 assert.match(src,/if\(calmMove\)for\(const u of units\)if\(!u\.view\|\|\(u\.zone!==activeZone&&u\.zone!==soonZone&&u\.zone!==pendingZone&&u\.zone!==nextZone\)\)skip\.add\(u\.id\);/);
 assert.match(src,/const baseParam=params\.get\('base'\)\?\?\(\(\)=>\{try\{return parent!==window\?new URLSearchParams\(parent\.location\.search\)\.get\('base'\):null;\}catch\{return null;\}\}\)\(\);/);
 assert.match(src,/claim\(\);if\(BASE_ON\)loadBase\(\);/);});
test('with the base in, the lightest level costs nothing and the detail budget is what the base leaves',()=>{const {planCells}=logic();
 const cells=[0,5,10,15,20,25].map((x,i)=>unit('a~'+i,x)),base=cells.reduce((n,c)=>n+c.levels[2].count,0),budget=1000000;
 const plain=planCells(cells,0,0,1.5,budget),withBase=planCells(cells.map(free),0,0,1.5,budget-base);
 const cost=(plan,list)=>[...plan].reduce((n,[id,l])=>n+list.find(c=>c.id===id).levels[l].count,0);
 assert.ok(cost(withBase,cells.map(free))+base<=budget,'base plus detail stays within the device budget');
 assert.ok(cost(plain,cells)<=budget);
 assert.equal(withBase.get('a~0'),0,'the nearest cell still gets full detail');});
test('a cell planned at its lightest level gets no viewer of its own once the base is in',()=>{const {planCells,nextCellWork}=logic();
 const cells=[0,5,10,15,20,25].map((x,i)=>unit('a~'+i,x)).map(free),plan=planCells(cells,0,0,1.5,400000);
 for(const [id,l] of plan)if(l===2)plan.delete(id);   /* as cellTick does */
 const resident=new Map([['a~5',2]]),work=nextCellWork(cells,plan,resident,0,0,1.5);
 assert.ok([...plan.values()].every(l=>l<2));assert.ok(work.release.includes('a~5'),'a light cell left over from before the base is released');
 assert.ok(work.load&&plan.get(work.load.id)<2);});
test('the base is drawn under every cell and a failure leaves the cells as they were',()=>{
 assert.match(src,/const drawn=\[\];if\(baseLayer&&baseShown\)drawn\.push\(baseLayer\.viewer\);[^\n]*\n  for\(const id of order\)/,'the base comes before every cell');
 assert.match(src,/front\.draw\(drawn\.reverse\(\)/,'near to far: the base is then the last');assert.match(src,/renderer\.clear\(\);for\(const v of drawn\)v\.render\(\);/,'far to near: the base is the first');
 assert.match(src,/baseState='failed';baseError=/);
 assert.match(src,/const planUnits=baseLayer\?baseUnits:units,budget=baseLayer\?Math\.max\(0,cellBudget-baseLayer\.count\):cellBudget;/);});
test('the merge worker keeps each cell as one run of indexes and reports the runs',()=>{
 assert.match(core,/generateFromUncompressedSplatArrays\(parts, 1, 1, new Vector3\(\)\)/);
 assert.match(core,/if \(col\.w < 1\) continue;/);assert.match(core,/if \(buffer\.getSplatCount\(\) !== kept\) throw Error/);assert.match(core,/ranges\};/);
 assert.match(worker,/import \{ mergeCells, decodeBase \} from '\.\/base-core\.mjs';/);});
test('calm: while moving only the views of the camera zone and the zone being entered are loaded',()=>{const {planCells,nextCellWork}=logic();
 const cells=[0,5].map((x,i)=>unit('a~'+i,x)),view=(id,zone,x)=>({...unit(id,x),zone,view:true,levels:[{name:'full',count:100000}]}),units=[...cells,view('a~v0','a',1),view('b~v0','b',2)];
 const plan=planCells(units,0,0,1.5,2000000),skip=new Set();for(const u of units)if(!u.view||u.zone!=='a')skip.add(u.id);
 assert.equal(nextCellWork(units,plan,new Map(),0,0,1.5,skip).load.id,'a~v0');
 assert.equal(nextCellWork(units,plan,new Map([['a~v0',0]]),0,0,1.5,skip).load,null,'nothing else is built until the camera rests');});
test('texture layouts packed by the worker carry the same bits as the library loops',()=>{
 /* the worker's two loops, run here on a tiny cell, against the library's definitions (rgbaArrayToInteger, uintEncodedFloat, pairs of 16-bit values padded to 8) */
 const m=decode.match(/const packed = new Uint32Array[\s\S]*?cov\[c \+ 5\]; \}/);assert.ok(m,'packing block exists');
 const n=3,centers=new Float32Array([1.5,-2.25,3,0,1e-3,-7,4,5,6]),rgba=new Uint8Array([1,2,3,255,10,20,30,128,200,100,50,1]),cov=new Float32Array(18).map((_,i)=>1000+i*37);
 const out=new Function('n','centers','rgba','cov',m[0]+';return {packed,cov8};')(n,centers,rgba,cov);
 const f=new Float32Array(1),u=new Int32Array(f.buffer),ref=new Uint32Array(4*n);
 for(let i=0;i<n;i++){ref[4*i]=rgba[4*i]+(rgba[4*i+1]<<8)+(rgba[4*i+2]<<16)+(rgba[4*i+3]<<24);for(let k=0;k<3;k++){f[0]=centers[3*i+k];ref[4*i+1+k]=u[0];}}
 assert.deepEqual([...out.packed],[...ref]);
 const lib=new Uint32Array(4*n),dv=new DataView(lib.buffer);let o=0,c=0;for(let t=0;t<=6*n-1;t+=2){dv.setUint16(2*o,cov[t],true);dv.setUint16(2*o+2,cov[t+1],true);o+=2;c++;if(c>=3){o+=2;c=0;}}
 assert.deepEqual([...out.cov8],[...new Uint16Array(lib.buffer)]);});
test('the packed copy is used only for the cell being built, and the picture is kept as the library draws it',()=>{
 assert.match(src,/if\(p&&from===0&&to===p\.n-1&&out\.length>=4\*p\.n\)\{out\.set\(p\.packed\);/);
 assert.match(src,/u\.set\(p\.cov8\);u\.fill\(0,8\*p\.n-6,8\*p\.n-2\);/);
 assert.match(src,/finally\{if\(packing===pack\)packing=null;/);});
test('the base is not built while a cell is, and no cell build starts during it',()=>{
 assert.match(src,/while\(cellLoading\)await new Promise\(r=>setTimeout\(r,50\)\);\n   let n;baseBuilding=true;try\{n=await buildStaticCell\(v,\{sh:0\},null,null,data\);\}finally\{baseBuilding=false;\}/);
 assert.match(src,/CELL_GAP\)return;\n  if\(baseBuilding\)return;/);
 assert.match(decode,/if \(pack === false\) \{/);});
test('a base made in advance is used only when it is this index, these lightest levels and this device\'s share',async()=>{
 const {pickBase}=await import(require('node:url').pathToFileURL(path.join(__dirname,'../twin/base-core.mjs')).href);
 const cells=[{id:'a~0',levels:[{count:900},{count:100}]},{id:'a~1',levels:[{count:800},{count:50}]}];
 const info=()=>({schema:1,cells:[['a~0',100],['a~1',50]],variants:[{keep:1,count:140,file:'base-140.ksplat',ranges:[[0,95],[95,140]]},{keep:.4,count:60,file:'base-60.ksplat',ranges:[[0,40],[40,60]]}]});
 const u='https://example.org/cells/x/base.json';
 assert.deepEqual(pickBase(info(),cells,1,u),{url:'https://example.org/cells/x/base-140.ksplat',count:140,ranges:[[0,95],[95,140]],sha:null});
 assert.equal(pickBase(info(),cells,.4,u).count,60,'the thinned file for a smaller budget');
 assert.equal(pickBase(info(),cells,.7,u),null,'no file thinned like this: merge in the browser');
 let i=info();i.cells[1][1]=51;assert.equal(pickBase(i,cells,1,u),null,'made from other cell files');
 i=info();i.cells.reverse();assert.equal(pickBase(i,cells,1,u),null,'another cell order');
 i=info();i.variants[0].ranges=[[0,95],[96,140]];assert.equal(pickBase(i,cells,1,u),null,'runs must join');
 i=info();i.variants[0].count=141;assert.equal(pickBase(i,cells,1,u),null,'runs must add up to the file');
 i=info();i.variants[0].file='../other/base.ksplat';assert.equal(pickBase(i,cells,1,u),null,'only a file beside base.json');
 /* Codex review 2026-12-19: a missing keep compared as NaN and passed; a run could be longer than its cell */
 i=info();delete i.variants[0].keep;assert.equal(pickBase(i,cells,1,u),null,'keep must be a number');i=info();i.variants[0].keep='x';assert.equal(pickBase(i,cells,1,u),null);
 assert.equal(pickBase(info(),cells,NaN,u),null);
 i=info();i.variants[0].ranges=[[0,101],[101,140]];assert.equal(pickBase(i,cells,1,u),null,'a run is never longer than its cell');
 const hashed=cells.map((c,k)=>({...c,levels:c.levels.map((l,j)=>j?{...l,sha:'h'+k}:l)}));
 assert.equal(pickBase(info(),hashed,1,u),null,'the index names file hashes: a base without them is not used');
 i=info();i.cells[0][2]='h0';i.cells[1][2]='h1';i.variants[0].sha256='abc';assert.equal(pickBase(i,hashed,1,u).sha,'abc');
 i.cells[1][2]='other';assert.equal(pickBase(i,hashed,1,u),null,'made from another file with the same number of Gaussians');
 assert.match(worker,/if \(hex !== file\.sha\) throw Error/);assert.match(src,/sha:typeof l\.sha256==='string'\?l\.sha256:null/);
 assert.equal(pickBase(null,cells,1,u),null);assert.equal(pickBase({schema:2},cells,1,u),null);});
test('the page asks for the file first, the worker falls back to merging, and ?basefile=0 never asks',()=>{
 assert.match(src,/if\(BASE_FILE!=='0'\)try\{const u=new URL\(BASE_FILE\|\|'base\.json',BASE_FILE\?location\.href:cellIndexHref\);/);
 assert.match(src,/if\(ScanAssets\.trusted\(u,location\.origin\)\)\{const r=await fetch\(u\);/);
 assert.match(src,/w\.postMessage\(\{urls:low\.map\(l=>l\.url\),keep,file\}\);/);
 assert.match(worker,/if \(file\) try \{ out = await readFile\(file\); source = 'file'; \} catch \(error\) \{ fileError = String\(error\); \}\n    if \(!out\) out = await merge\(urls, keep\);/);
 assert.match(worker,/if \(buffer\.getSplatCount\(\) !== file\.count\) throw Error/);});
test('walking with the base: the wait between builds follows the frames',()=>{
 const m=src.match(/\/\* CELL LOGIC[\s\S]*?\*\/([\s\S]*?)\/\* END CELL LOGIC \*\//),c={Math};vm.createContext(c);vm.runInContext(m[1]+';this.f={paceStep,PACE};',c);const {paceStep,PACE}=c.f;
 let p={wait:PACE.start,run:0};for(let i=0;i<PACE.run;i++)p=paceStep(p,16.7);assert.equal(p.wait,320,'a run of smooth frames shortens the wait');
 for(let i=0;i<2000;i++)p=paceStep(p,16.7);assert.equal(p.wait,PACE.min,'never below the floor');
 p=paceStep(p,80);assert.equal(p.wait,2*PACE.min,'a slow frame doubles it');for(let i=0;i<20;i++)p=paceStep(p,80);assert.equal(p.wait,PACE.max,'never above the ceiling');
 let q={wait:400,run:19,frame:16.7};q=paceStep(q,30);assert.equal(q.wait,400);assert.equal(q.run,0,'a middling frame breaks the run');
 assert.deepEqual({...paceStep({wait:400,run:5},5000)},{wait:400,run:5},'a hidden page is not a slow device');assert.deepEqual({...paceStep({wait:400,run:5},NaN)},{wait:400,run:5});
 /* a 30 Hz display: its normal 33 ms frame is smooth, and only a frame over 100 ms is slow (Codex review 2026-12-19) */
 let h={wait:400,run:0,frame:0};for(let i=0;i<200;i++)h=paceStep(h,33.3);assert.equal(h.wait,PACE.min,'at 30 Hz the wait still comes down');h=paceStep(h,80);assert.equal(h.wait,PACE.min,'80 ms is not slow at 30 Hz');h=paceStep(h,120);assert.equal(h.wait,2*PACE.min);
 let f={wait:400,run:0,frame:0};for(let i=0;i<300;i++)f=paceStep(f,i%2?8:25.4);assert.ok(Math.abs(f.frame-16.7)<1.5,'uneven frames average to the usual one');f=paceStep(f,200);assert.ok(Math.abs(f.frame-16.7)<1.5,'a long frame does not move it');
 let g={wait:400,run:0,frame:0};for(let i=0;i<300;i++)g=paceStep(g,11.1);assert.ok(Math.abs(g.frame-11.1)<.1,'a 90 Hz display is found');
 assert.match(src,/if\(basePaceAt&&n-cellMoved<CELL_STILL\)basePace=paceStep\(basePace,n-basePaceAt\);/,'stepped only while moving');
 assert.match(src,/if\(baseLayer&&cellLastLoad-cellMoved>=CELL_STILL\)\{cellLastLoad-=CELL_GAP;lastZoneCheck=-1e9;\}/,'at rest the next build is planned on the next frame');
 assert.match(src,/now-cellLastLoad<\(baseLayer&&!BASE_CALM\?BASE_WAIT\|\|basePace\.wait:CELL_WAIT\)\)return;/);
});
test('stay: the camera keeps within reach of the photographed path, slides along its edge and can always come back',()=>{
 const m=src.match(/\/\* CELL LOGIC[\s\S]*?\*\/([\s\S]*?)\/\* END CELL LOGIC \*\//),c={Math,Number,Array,Set,Map,URL,Object};vm.createContext(c);vm.runInContext(m[1]+';this.f={stayStep,stationGap,stayHeight,STAY_DEFAULT,STAY_BAND};',c);const {stayStep,stationGap,stayHeight,STAY_DEFAULT,STAY_BAND}=c.f;
 /* a corridor along x at height 1.5, then a stair rising from x=20: stations are [x, z, height], the camera is [x, height, z] */
 const cells=[{stations:[...Array.from({length:21},(_,i)=>[i,0,1.5]),...Array.from({length:20},(_,i)=>[20+.3*(i+1),0,1.5+.17*(i+1)])]}],L=3;
 assert.equal(STAY_DEFAULT,1.2);assert.ok(Math.abs(stationGap(cells,5,1.5,1.5,L)-.5)<1e-9,'half the sideways reach');
 assert.deepEqual([...stayStep(cells,[5,1.5,0],[.1,0,0],L)],[.1,0,0],'along the path: free');
 {const s=stayStep(cells,[5,1.5,2.95],[.1,0,.1],L);assert.ok(s[0]>.03&&s[2]<=.05&&2.95+s[2]<=3+1e-9,'at the edge the camera slides along it: '+[...s]);}
 {let p=[2,1.5,2.9];for(let i=0;i<300;i++){const s=stayStep(cells,p,[.03,0,.03],L);p=[p[0]+s[0],p[1]+s[1],p[2]+s[2]];}assert.ok(p[0]>8&&p[2]<=3+1e-9,'walking diagonally into the edge still makes way along the path: '+p);}
 assert.deepEqual([...stayStep(cells,[5,1.5,3],[0,0,.1],L)],[0,0,0],'at the edge, straight out: stopped');
 {const g=stayStep(cells,[5,1.5,2.95],[0,0,.1],L);assert.ok(2.95+g[2]<=3+1e-9,'never past the edge');}
 assert.deepEqual([...stayStep(cells,[5,1.5+STAY_BAND-.01,0],[.1,.1,0],L)].map(v=>+v.toFixed(9)),[.1,0,0],'no flying up between floors, and height does not use up the sideways room');
 assert.deepEqual([...stayStep(cells,[5,1.5+STAY_BAND-.01,2],[0,0,.5],L)],[0,0,.5],'at the top of the height band the camera still walks sideways');
 assert.deepEqual([...stayStep(cells,[5,1.5,8],[0,0,-.1],L)],[0,0,-.1],'a camera already outside may come nearer');
 assert.deepEqual([...stayStep(cells,[5,1.5,8],[0,0,.1],L)],[0,0,0],'but not go further');
 /* walking up the stair: each step is allowed and the height follows the nearest station */
 let p=[19,1.5,0];for(let i=0;i<400;i++){const s=stayStep(cells,p,[.02,0,0],L);assert.equal(s[0],.02);const h=stayHeight(cells,p[0]+s[0],p[1],p[2]);let dy=0;if(Math.abs(h-p[1])>STAY_BAND/2)dy=Math.sign(h-p[1])*Math.min(Math.abs(h-p[1]),.025);p=[p[0]+s[0],p[1]+dy,p[2]];}
 assert.ok(p[0]>26&&Math.abs(p[1]-(1.5+.17*20))<=STAY_BAND,'the camera reached the top of the stair at about its height: '+p);
 assert.equal(stayHeight(cells,5,9,0),null,'stations of another floor are not followed');
 assert.match(src,/STAY=!cellIndex\|\|stayParam===null\|\|stayParam==='0'\?0:/,'off unless asked for');
 assert.match(src,/if\(STAY\)\{const c=camera\.position,s=stayStep\(cellIndex\.cells,\[c\.x,c\.y,c\.z\],\[move\.x,move\.y,move\.z\],STAY\);/);});

test('away: off the photographed path the BIM model is shown, with two thresholds so the border does not flicker',()=>{
 const m=src.match(/\/\* CELL LOGIC[\s\S]*?\*\/([\s\S]*?)\/\* END CELL LOGIC \*\//),c={Math,Number,Array,Set,Map,URL,Object};vm.createContext(c);vm.runInContext(m[1]+';this.f={awayNext,stationGap,AWAY_SIDE,AWAY_BAND,AWAY_BACK}',c);
 const {awayNext,stationGap,AWAY_SIDE,AWAY_BAND,AWAY_BACK}=c.f,cells=[{stations:Array.from({length:21},(_,i)=>[i*.5,0,1.5])}],gap=(x,y,z)=>stationGap(cells,x,y,z,AWAY_SIDE,AWAY_BAND);
 assert.ok(AWAY_BACK<1,'coming back needs to be nearer than going away');
 assert.equal(awayNext(false,gap(5,1.5,0)),false,'on the path: Gaussian');
 assert.equal(awayNext(false,gap(5,1.5,AWAY_SIDE-.1)),false,'a few steps to the side: still Gaussian');
 assert.equal(awayNext(false,gap(5,1.5,AWAY_SIDE+.1)),true,'further to the side: BIM');
 assert.equal(awayNext(false,gap(5,1.5+AWAY_BAND+.1,0)),true,'between floors: BIM');
 assert.equal(awayNext(true,gap(5,1.5,AWAY_SIDE-.1)),true,'just inside the border it stays BIM');
 assert.equal(awayNext(true,gap(5,1.5,AWAY_SIDE*AWAY_BACK-.1)),false,'well inside: Gaussian again');
 const page=fs.readFileSync(path.join(__dirname,'../scan-compare.html'),'utf8'),bim=fs.readFileSync(path.join(__dirname,'../scan-bim.html'),'utf8');
 assert.match(src,/const AWAY=!!cellIndex&&framedParam\('away'\)==='1'/,'off unless asked for');
 assert.match(src,/send\(\{type:'grimes-scan-away',on\}\)/);
 assert.match(src,/html\.away canvas\{opacity:/,'only the picture fades; labels and buttons stay');
 assert.match(page,/d\?\.type==='grimes-scan-away'&&pane==='scan'&&typeof d\.on==='boolean'/,'only the scan pane may switch it');
 assert.match(page,/on=!!on&&mode\.value==='splat'/,'only for the Gaussian scan');
 assert.match(page,/enabled:view==='overlay'&&!awayOn/,'while away the BIM pane shows the whole model, not only the services');
 assert.match(bim,/d\?\.type==='grimes-under'/);});
