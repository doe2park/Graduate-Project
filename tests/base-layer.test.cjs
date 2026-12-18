/* Base layer trial of scan-splat.html (?base=1): the whole building's lightest level stays in one viewer under the cells. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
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
