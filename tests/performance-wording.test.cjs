// Wording honesty checks for grimes-performance.html (no browser needed).
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('fs'),path=require('path');
const source=fs.readFileSync(process.env.PERF||path.join(__dirname,'../grimes-performance.html'),'utf8');
test('no unevidenced "revenue-grade" claim',()=>{assert.doesNotMatch(source,/revenue-grade/i);assert.match(source,/utility meter counters/)});
test('no "recomputed every 15 minutes" cadence claim (scheduler fires every few hours)',()=>{assert.doesNotMatch(source,/recomputed (from the meter archive )?every 15 minutes/i);assert.doesNotMatch(source,/next 15-minute run/i);assert.match(source,/Recomputed when new meter data arrives/)});

// ── the page run against a series, with a stub DOM ──
const vm=require('node:vm');
const days=(from,n)=>Array.from({length:n},(_,i)=>new Date(Date.parse(from+'T00:00:00Z')+i*864e5).toISOString().slice(0,10));
function series(over={}){
  const daily=days('2026-04-11',260).map((d,i)=>({d,t:1800+i%7*20,m3:470,m76:760,m77:570+i%7*20,we:i%7===0,pk:150,tc:12+i%9}));
  const months=[...new Set(daily.map(r=>r.d.slice(0,7)))].map(m=>({m,avg:1800}));
  return {daily,monthly:months,period:{start:'2026-04-11',end:'2026-12-26',days:260},annualized_mwh:658,avg_daily_kwh:1804,design_daily_kwh:2259,baseline_daily_kwh:4113,
    eui_actual:9.1,eui_design:11.43,peak_measured_kw:269.3,peak_measured_date:'2026-10-06',peak_design_kw:568.2,peak_design_when:'Dec 4, 07:00 (TMY3)',peak_baseline_kw:null,
    weekday_avg_kwh:1971,weekend_avg_kwh:1394,temp_fit:{slope_kwh_per_degc:15.5,intercept:1573,r2:0.016,n:260},avoided_vs_baseline:{mwh_yr:843,usd_yr:126418,tco2_yr:177},
    model_shares:{hvac:.558,lighting:.153,plug_it:.183,swh_other:.106},generated_at:'2026-12-27 16:16 UTC',...over};
}
async function render(mv){
  const els={},node=()=>({style:{},dataset:{},innerHTML:'',textContent:'',setAttribute(){},addEventListener(){},querySelector:()=>node(),querySelectorAll:()=>[]});
  const ctx={document:{getElementById:id=>els[id]||(els[id]=node()),documentElement:{}},getComputedStyle:()=>({getPropertyValue:()=>'#fff'}),fetch:async()=>({ok:true,json:async()=>mv}),
    Blob:class{},URL:{createObjectURL:()=>'blob:x'},matchMedia:()=>({addEventListener(){}}),MutationObserver:class{observe(){}},console,Date,Math,Number,String,Array,Set,Object,Error};
  vm.runInNewContext(source.match(/<script>([\s\S]*?)<\/script>/)[1],ctx);
  await new Promise(r=>setTimeout(r,20));
  return {els,html:Object.values(els).map(e=>e.innerHTML).join('\n'),text:Object.values(els).map(e=>e.textContent+' '+e.innerHTML).join('\n')};
}
test('dates, months and shares come from the series, not from the page text',async()=>{
  assert.doesNotMatch(source,/April.August only|33%|eQuest/);assert.match(source,/IES VE/);
  const {els}=await render(series());
  assert.match(els.cavPeriod.textContent,/2026-04-11 to 2026-12-26, 260 complete days; no data for Jan, Feb, Mar\./);
  assert.match(els.splitBox.innerHTML,/Meter 77 · 208\/120 V 3\d%/);assert.match(els.splitBox.innerHTML,/Plug \+ IT 18%/);
  assert.match(els.lede.innerHTML,/2026-04-11 → 2026-12-26 \(260 days\)/);
});
test('the measured peak stands against the coincident design peak only',async()=>{
  const {els}=await render(series());
  assert.match(els.tPkS.textContent,/design model 568 kW \(coincident/);assert.doesNotMatch(els.tPkS.textContent,/baseline|855|947| 0 kW/);
});
test('the difference from the code model is not called avoided or saved',async()=>{
  const {els,text}=await render(series());
  assert.doesNotMatch(source,/avoided (cost|vs|co)/i);assert.match(els.tAv.innerHTML,/843 <small>MWh\/yr less/);assert.match(els.tAvS.textContent,/unadjusted/);
  assert.doesNotMatch(text,/occupancy-driven/);
  const more=await render(series({avoided_vs_baseline:{mwh_yr:-50,usd_yr:-7500,tco2_yr:-10.5}}));assert.match(more.els.tAv.innerHTML,/50 <small>MWh\/yr more/);
});
test('feeder names claim no verified end use, and an older series still renders',async()=>{
  assert.doesNotMatch(source,/HVAC \+ lighting\b(?! on)|Meter 7[67] · (HVAC|plug)/);assert.match(source,/is not verified/);
  const {els}=await render(series({model_shares:undefined,peak_design_when:undefined}));
  assert.match(els.tAnn.innerHTML,/658/);assert.doesNotMatch(els.splitBox.innerHTML,/Modeled end uses/);
});
test('strings of the feed are escaped before they reach innerHTML',async()=>{
  const bad='<img src=x onerror=alert(1)>',mv=series();mv.daily[5].d+=bad;mv.daily[5].tc=bad;mv.monthly[1].m+=bad;mv.period.end=bad;mv.eui_actual=bad;mv.annualized_mwh=bad;
  const {html,els}=await render(mv);assert.ok(els.dtable.innerHTML.includes('&lt;img'));assert.doesNotMatch(html,/<img/);
});
