/* Base layer trial of scan-splat.html (?base=1): the whole building's lightest level stays in one viewer under the cells. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const decode=fs.readFileSync(path.join(__dirname,'../twin/cell-decode.mjs'),'utf8');
const src=fs.readFileSync(path.join(__dirname,'../scan-splat.html'),'utf8'),worker=fs.readFileSync(path.join(__dirname,'../twin/base-merge.mjs'),'utf8');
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
test('the base is drawn first and a failure leaves the cells as they were',()=>{
 assert.match(src,/renderer\.clear\(\);if\(baseLayer&&baseShown\)baseLayer\.viewer\.render\(\);/);
 assert.match(src,/baseState='failed';baseError=/);
 assert.match(src,/const planUnits=baseLayer\?baseUnits:units,budget=baseLayer\?Math\.max\(0,cellBudget-baseLayer\.count\):cellBudget;/);});
test('the merge worker keeps each cell as one run of indexes and reports the runs',()=>{
 assert.match(worker,/generateFromUncompressedSplatArrays\(parts, 1, 1, new Vector3\(\)\)/);
 assert.match(worker,/if \(col\.w < 1\) continue;/);assert.match(worker,/if \(n !== kept\) throw Error/);assert.match(worker,/ranges\}/);});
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
 assert.match(src,/if\(!work\.load\|\|cellLoading\|\|baseBuilding\|\|now-cellLastLoad<CELL_GAP\)return;/);
 assert.match(decode,/if \(pack === false\) \{/);});
