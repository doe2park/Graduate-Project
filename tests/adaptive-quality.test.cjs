/* Self-adjusting quality of scan-splat.html: pure functions between the QUALITY LOGIC markers (no browser needed). */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../scan-splat.html'),'utf8');
function logic(){const m=src.match(/\/\* QUALITY LOGIC[\s\S]*?\*\/([\s\S]*?)\/\* END QUALITY LOGIC \*\//);assert.ok(m,'quality logic block exists');
 const c={Math,Number,Array};vm.createContext(c);
 vm.runInContext(m[1]+';this.f={AQ_SCALES,AQ_WINDOW,AQ_UP_WAIT,AQ_UP_MAX,AQ_BUDGET_WAIT,AQ_STALL,aqSlowMs,aqTightMs,aqMedian,aqMean,aqStart,AQ_START_PX,aqState,aqStep};',c);return c.f}
/* feed `ms` of frames at `interval`; returns the actions taken */
function run(f,q,interval,ms,clock,refresh=1000/60,cuts=0){const acts=[];for(let t=0;t<ms;t+=interval){clock.t+=interval;const a=f.aqStep(q,interval,clock.t,refresh,cuts);if(a)acts.push(a);}return acts;}

test('a steady 60 frames/s walk is left at full resolution',()=>{const f=logic(),q=f.aqState();
 assert.deepEqual(run(f,q,16.7,20000,{t:0}),[]);assert.equal(q.level,0);});
test('the slow limit follows the display and never asks for more than about 45 frames/s',()=>{const f=logic();
 assert.ok(Math.abs(f.aqSlowMs(1000/60)-23.33)<.01);assert.equal(f.aqSlowMs(1000/120),22);assert.ok(Math.abs(f.aqSlowMs(1000/30)-46.67)<.01);});
test('a slow walk steps the resolution down one level per full window, to the lowest step',()=>{const f=logic(),q=f.aqState();
 const acts=run(f,q,33.3,6000,{t:0});
 assert.deepEqual(acts,Array(f.AQ_SCALES.length-1).fill('down'));assert.equal(q.level,f.AQ_SCALES.length-1);});
test('one stalled frame (cell build) does not change the resolution',()=>{const f=logic(),q=f.aqState(),clock={t:0};
 run(f,q,16.7,2000,clock);for(const stall of [180,400,120])assert.equal(f.aqStep(q,stall,clock.t+=stall,1000/60),null);
 assert.deepEqual(run(f,q,16.7,2000,clock),[]);assert.equal(q.level,0);});
test('frames longer than the stall limit are not sampled at all',()=>{const f=logic(),q=f.aqState();
 for(let i=0;i<100;i++)assert.equal(f.aqStep(q,f.AQ_STALL+1,i*300,1000/60),null);assert.equal(q.samples.length,0);});
test('after a comfortable stretch the resolution goes one step back up, and a raise that fails doubles the wait',()=>{const f=logic(),q=f.aqState(),clock={t:0};
 run(f,q,33.3,1700,clock);const low=q.level;assert.ok(low>=1);
 const up=run(f,q,16.7,f.AQ_UP_WAIT+1500,clock);assert.deepEqual(up,['up']);assert.equal(q.level,low-1);
 assert.deepEqual(run(f,q,33.3,500,clock),['down']);   /* 13 slow frames of 24 turn the median */assert.equal(q.upWait,f.AQ_UP_WAIT*2);
 assert.deepEqual(run(f,q,16.7,f.AQ_UP_WAIT+1500,clock),[],'still waiting: the wait doubled');});
test('the wait before a raise never exceeds its cap',()=>{const f=logic(),q=f.aqState(),clock={t:0};
 q.level=1;for(let i=0;i<12;i++){q.raisedAt=clock.t;run(f,q,33.3,900,clock);q.level=1;}assert.equal(q.upWait,f.AQ_UP_MAX);});
test('frames between fast and slow hold the current step',()=>{const f=logic(),q=f.aqState(),clock={t:0};
 q.level=2;assert.deepEqual(run(f,q,21,20000,clock),[]);assert.equal(q.level,2);});
test('the splat budget is cut only at the lowest step, after a sustained slow stretch, and at most the allowed number of times',()=>{const f=logic(),q=f.aqState(),clock={t:0};
 const first=run(f,q,40,4000,clock,1000/60,2);assert.ok(!first.includes('budget'),'not before the lowest step has had its time');
 const acts=run(f,q,40,40000,clock,1000/60,2);assert.deepEqual(acts.filter(a=>a==='budget').length,2);assert.equal(q.budgetCuts,2);
 const none=f.aqState();assert.ok(!run(f,none,40,40000,{t:0},1000/60,0).includes('budget'),'no cuts where there is no budget (single-scene mode)');});
test('a 30 frames/s display cap is not mistaken for a slow device',()=>{const f=logic(),q=f.aqState();
 assert.deepEqual(run(f,q,33.3,20000,{t:0},33.3),[]);assert.equal(q.level,0);});
test('the page wires the logic in: on only where the picture at rest cannot change (front composer), ?aq=0/1 switch (also from the compare page), full resolution at rest, no budget cut unless ?aq=budget',()=>{
 assert.match(src,/AQ=\{on:aqMode==='1'\|\|aqMode==='budget'\|\|\(!!front&&aqMode!=='0'\)/,'without the front composer the canvas is only resized when the address asks for it');assert.match(src,/const aqMode=params\.get\('aq'\)\?\?\(\(\)=>\{try\{return parent!==window\?new URLSearchParams\(parent\.location\.search\)\.get\('aq'\):null;\}catch\{return null;\}\}\)\(\);/);
 assert.match(src,/cuts:aqMode==='budget'\?\(mobile\?2:3\):0\}/,'the splat budget is only cut on request');assert.match(src,/aqStep\(AQ\.q,interval,t,AQ\.refresh,cellIndex\?AQ\.cuts:0,!!front\)/);assert.match(src,/if\(!front\)renderer\.setPixelRatio\(/,'the canvas keeps its size with the front composer');assert.match(src,/scale:moving\?AQ\.applied:1\}/,'only frames drawn on the move are smaller');assert.match(src,/else if\(t-AQ\.lastMove>400\)\{\n   aqApply\(1\);/);
 assert.match(src,/window\.splatQuality=/);assert.match(src,/reduced detail while moving, to stay smooth on this device/);});
test('tight pace (front composer): every fourth frame late steps down although the median is on time',()=>{const f=logic(),q=f.aqState(),clock={t:0},acts=[];
 for(let i=0;i<60;i++){const d=i%4?16.7:33.3;const a=f.aqStep(q,d,clock.t+=d,1000/60,0,true);if(a)acts.push(a);}
 assert.equal(acts[0],'down');const m=f.aqState();for(let i=0;i<60;i++)assert.equal(f.aqStep(m,i%4?16.7:33.3,i*20,1000/60,0),null,'the plain rule sees nothing');});
test('tight pace: a steady display rate is never "slow", at 60, 120 and 30 Hz',()=>{const f=logic();
 for(const hz of [60,120,30]){const q=f.aqState();for(let i=0,t=0;i<600;i++)assert.equal(f.aqStep(q,1000/hz,t+=1000/hz,1000/hz,0,true),null);assert.equal(q.level,0);}});
test('the first moving scale follows the size of the canvas',()=>{const f=logic();
 assert.equal(f.aqStart(1.5e6),0,'a small window starts at full size');const i=f.aqStart(3840*1801);assert.ok(i>0&&3840*1801*f.AQ_SCALES[i]**2<=f.AQ_START_PX);assert.equal(f.aqStart(1e9),f.AQ_SCALES.length-1);});
