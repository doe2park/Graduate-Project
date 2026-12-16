// Campus energy layer for the campus view (viewer.js loads it with import() in ?view=campus only). Data and wording, no three.js.
// The energy dashboard (../campus-energy-dashboard.html) imports it too, for the shared reading block and the kW colour classes.
// The MAP DATA HELPERS block below is a verbatim copy of the one in legacy/grimes-campus-map-arcgis.html: the 3D card reads a building
// exactly as the retired map did (Pacific timestamps, LIVE / LATEST ladder, "No reading in this window"). tests/campus-map-honesty.test.cjs
// checks that both copies are identical and unit-tests them.
// Data: the machine-owned `data` branch, read only (campus_energy.json, campus_energy_history.json, energy_baseline.json).
/* MAP DATA HELPERS */
/* Pure functions, unit-tested by tests/campus-map-honesty.test.cjs.
   Vocabulary (AGENTS.md data-honesty ladder): LIVE (finite value, <=45 min old) ·
   LATEST · HH:MM · Nh ago (older, neutral grey, Pacific) · "—" + "No reading in this window".
   BMO timestamps are naive America/Los_Angeles wall time. Nothing here assumes sample spacing. */
var LIVE_MAX_MS=45*60000;
var HOME_KW=1.25; // rough continuous demand of an average US home (~11 MWh/yr, EIA RECS); illustrative only
var PT_ZONE='America/Los_Angeles';
function escHtml(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function bmoTimestamp(raw){
  var text=String(raw||'').trim();
  if(/Z$|[+-]\d{2}:?\d{2}$/.test(text))return Date.parse(text);
  var m=text.match(/^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)(?::(\d\d))?$/);
  if(!m)return NaN;
  var target=Date.UTC(+m[1],+m[2]-1,+m[3],+m[4],+m[5],+(m[6]||0));
  var fmt=new Intl.DateTimeFormat('en-US',{timeZone:PT_ZONE,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  function wall(at){var p={};fmt.formatToParts(at).forEach(function(x){p[x.type]=x.value});return Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second)}
  var at=target;
  for(var i=0;i<3;i++)at+=target-wall(at);
  // A naive reading inside a DST fold cannot say which occurrence was measured.
  if(wall(at)!==target||wall(at-3600000)===target||wall(at+3600000)===target)return NaN;
  return at;
}
function ptParts(ms){
  var fmt=new Intl.DateTimeFormat('en-US',{timeZone:PT_ZONE,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',weekday:'short',hourCycle:'h23'});
  var p={};fmt.formatToParts(ms).forEach(function(x){p[x.type]=x.value});
  var dow=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].indexOf(p.weekday);
  return {hour:+p.hour,dow:dow,hhmm:p.hour+':'+p.minute,day:p.year+'-'+p.month+'-'+p.day};
}
function baselineKey(ms){var p=ptParts(ms);return {wdayMon0:p.dow,hr:p.hour}}
function ageText(ms){
  if(ms<45000)return 'just now';
  if(ms<3600000)return Math.max(1,Math.round(ms/60000))+' min ago';
  if(ms<86400000)return Math.floor(ms/3600000)+'h ago';
  return Math.floor(ms/86400000)+'d ago';
}
function fmtKw(v){return v>=100?Math.round(v).toLocaleString('en-US'):v.toFixed(1)}
function readingState(kw,ts,now){
  if(typeof kw!=='number'||!isFinite(kw))return {state:'missing',kw:null,at:null,badge:'NO READING',text:'No reading in this window',value:'—'};
  var at=bmoTimestamp(ts);
  if(!isFinite(at)||at>now+300000)return {state:'unknown',kw:kw,at:null,badge:'LATEST',text:'LATEST · time unknown',value:fmtKw(kw)};
  var age=Math.max(0,now-at);
  if(age<=LIVE_MAX_MS)return {state:'live',kw:kw,at:at,ageMs:age,badge:'LIVE',text:'LIVE · BMO',value:fmtKw(kw)};
  return {state:'latest',kw:kw,at:at,ageMs:age,badge:'LATEST',text:'LATEST · '+ptParts(at).hhmm+' · '+ageText(age),value:fmtKw(kw)};
}
function timedSeries(history,now){
  var seen={},out=[];
  (Array.isArray(history)?history:[]).forEach(function(p){
    if(!p||typeof p.kw!=='number'||!isFinite(p.kw))return;
    var x=bmoTimestamp(p.ts);
    if(!isFinite(x)||x>now+300000||seen[x])return;
    seen[x]=1;out.push({x:x,kw:p.kw,ts:p.ts});
  });
  return out.sort(function(a,b){return a.x-b.x});
}
function spanLabel(points){
  if(!points||points.length<2)return null;
  var span=points[points.length-1].x-points[0].x;
  if(span<=0)return null;
  if(span<5400000)return 'last '+Math.round(span/60000)+' min';
  if(span<172800000)return 'last '+(Math.round(span/360000)/10)+' h';
  return 'last '+Math.round(span/86400000)+' d';
}
function durText(ms){
  if(ms<5400000)return Math.round(ms/60000)+' m';
  if(ms<172800000)return (Math.round(ms/360000)/10)+' h';
  return (Math.round(ms/8640000)/10)+' d';
}
function seriesStats(points){
  if(!points||!points.length)return null;
  var n=points.length,sum=0,peak=-Infinity,min=Infinity;
  points.forEach(function(p){sum+=p.kw;if(p.kw>peak)peak=p.kw;if(p.kw<min)min=p.kw});
  var avg=sum/n,sq=0;points.forEach(function(p){sq+=(p.kw-avg)*(p.kw-avg)});
  return {avg:avg,sigma:Math.sqrt(sq/n),peak:peak,min:min,n:n};
}
// Forecast is offered only when recent samples really are ~15 min apart and the last one is fresh.
function forecastStepMs(points,now){
  if(!points||points.length<4)return null;
  var tail=points.slice(-4),gaps=[];
  for(var i=1;i<tail.length;i++)gaps.push(tail[i].x-tail[i-1].x);
  gaps.sort(function(a,b){return a-b});
  var med=gaps[1]; // median of the three most recent gaps
  if(med<600000||med>1200000)return null;
  if(now-tail[3].x>LIVE_MAX_MS)return null;
  return Math.round(med/60000)*60000;
}
function meterIdList(m){return String(m==null?'':m).split('+').map(function(s){return s.trim()}).filter(Boolean)}
// Names follow bmo_fetch.py METERS; no end-use claims beyond what the logger names.
var METER_NAMES={'3':'Roof Electric · 480V 3-phase','76':'480/277V Electric','77':'208/120V Electric','250':'Condensate & Water'};
function meterName(id){return METER_NAMES[id]||('Meter '+id)}
function meterTopology(meter,configured){
  var active=meterIdList(meter),ids=(Array.isArray(configured)?configured.map(String):[]);
  active.forEach(function(id){if(ids.indexOf(id)<0)ids.push(id)});
  return ids.map(function(id){return {id:id,label:meterName(id),active:active.indexOf(id)>=0}});
}
function homesEquivalent(kw){return (typeof kw==='number'&&isFinite(kw))?Math.max(1,Math.round(kw/HOME_KW)):null}
function dailyAtCurrentText(kw){return (typeof kw==='number'&&isFinite(kw))?'At current demand, 24 h ≈ '+Math.round(kw*24).toLocaleString('en-US')+' kWh':null}
// Typical-for-this-hour comparison. Buckets are Pacific date+hour; only buildings present both
// now and in history are compared, and a bucket counts only if it covers every one of them.
function moodCompare(hist,cur,nowMs){
  if(!hist||!cur||!isFinite(nowMs))return null;
  var ids=Object.keys(cur).filter(function(id){return cur[id]&&typeof cur[id].kw==='number'&&isFinite(cur[id].kw)&&Array.isArray(hist[id])});
  if(!ids.length)return null;
  var ref=ptParts(nowMs),buckets={};
  ids.forEach(function(id){
    var per={};
    hist[id].forEach(function(p){
      if(!p||typeof p.kw!=='number'||!isFinite(p.kw))return;
      var x=bmoTimestamp(p.ts);if(!isFinite(x))return;
      var q=ptParts(x);
      if(q.hour!==ref.hour||q.dow!==ref.dow||q.day===ref.day)return;
      (per[q.day]=per[q.day]||[]).push(p.kw);
    });
    Object.keys(per).forEach(function(day){
      var a=per[day];(buckets[day]=buckets[day]||{})[id]=a.reduce(function(s,v){return s+v},0)/a.length;
    });
  });
  var sums=[];
  Object.keys(buckets).forEach(function(day){
    var b=buckets[day];
    if(ids.every(function(id){return b[id]!==undefined}))sums.push(ids.reduce(function(s,id){return s+b[id]},0));
  });
  if(sums.length<3)return null;
  var typical=sums.reduce(function(s,v){return s+v},0)/sums.length;
  var current=ids.reduce(function(s,id){return s+cur[id].kw},0);
  return {n:sums.length,typical:typical,current:current,buildings:ids.length,pct:typical>0?(current-typical)/typical*100:0,hour:ref.hour,dow:ref.dow};
}
/* END MAP DATA HELPERS */

/* ENERGY LAYER (tests/campus-map-honesty.test.cjs runs this block too) */
var ENERGY_DATA_BASE='https://raw.githubusercontent.com/doe2park/Graduate-Project/data/data/';
var ENERGY_SOURCE='UC Berkeley BMO feed (legacy)';
var ENERGY_SOURCE_NOTE='Scheduled collection from the campus metering portal, not a direct BAS connection.';
// The old map legend's three classes; a reading older than STALE_MS is drawn grey and the card says "No live reading".
var STALE_MS=24*3600000;
var ENERGY_CLASSES=[
  {k:'lo',label:'Low',range:'< 100 kW',col:'#34d399'},
  {k:'mid',label:'Medium',range:'100–300 kW',col:'#FDB515'},
  {k:'hi',label:'High',range:'> 300 kW',col:'#f87171'},
  {k:'na',label:'No recent reading',range:'',col:'#787878'}];
function kwClass(kw){if(typeof kw!=='number'||!isFinite(kw))return 'na';return kw<100?'lo':kw<=300?'mid':'hi'}
// Same lookup as the map's window.getBaseline: hour-of-week median, Pacific weekday and hour of the reading itself.
function baselineAt(doc,id,ms){
  var b=doc&&doc.buildings&&doc.buildings[id];
  if(!b||!Array.isArray(b.baseline168)||b.baseline168.length!==168||!isFinite(ms))return null;
  var bk=baselineKey(ms),mean=b.baseline168[bk.wdayMon0*24+bk.hr];
  if(typeof mean!=='number'||!isFinite(mean))return null;
  var n=+b.n_hours||0;
  return {mean:mean,n:n,tier:n>=672?1:n>=168?2:3};
}
// The map's Public "vs typical" sentence, word for word.
function vsTypical(kw,atMs,doc,id){
  if(typeof kw!=='number'||!isFinite(kw))return null;
  var bl=baselineAt(doc,id,atMs);
  if(!bl||!(bl.mean>0))return null;
  var pct=(kw-bl.mean)/bl.mean*100,bk=baselineKey(atMs);
  var dayLbl=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'][bk.wdayMon0],hrLbl=(bk.hr%12||12)+(bk.hr<12?' AM':' PM');
  var r={pct:pct,typicalKw:bl.mean,tier:bl.tier,tierNote:bl.tier===1?'':bl.tier===2?'broad estimate':'rough estimate'};
  if(Math.abs(pct)<8){r.dir='flat';r.sym='≈';r.summary='right around what\'s usual for a '+dayLbl+' '+hrLbl}
  else if(pct>0){r.dir='up';r.sym='+'+Math.round(pct)+'%';r.summary='above what\'s typical for a '+dayLbl+' '+hrLbl}
  else{r.dir='down';r.sym=Math.round(pct)+'%';r.summary='below what\'s typical for a '+dayLbl+' '+hrLbl}
  return r;
}
// Readings of the 24 h before the latest one (history file), by real time; null when fewer than three.
function last24h(history,now){
  var pts=timedSeries(history,now);
  if(!pts.length)return null;
  var t1=pts[pts.length-1].x,out=pts.filter(function(p){return p.x>=t1-24*3600000});
  return out.length>2?out:null;
}
// Sparkline as SVG markup built from numbers only (x by real time).
function sparkSvg(pts,col,w,h){
  if(!pts||pts.length<3)return '';
  var lo=Infinity,hi=-Infinity;pts.forEach(function(p){if(p.kw<lo)lo=p.kw;if(p.kw>hi)hi=p.kw});
  var r=hi-lo||1,t0=pts[0].x,span=(pts[pts.length-1].x-t0)||1;
  var xy=pts.map(function(p){return ((p.x-t0)/span*w).toFixed(1)+','+(h-2-(p.kw-lo)/r*(h-4)).toFixed(1)}).join(' ');
  var last=xy.split(' ').pop().split(',');
  return '<svg viewBox="0 0 '+w+' '+h+'" preserveAspectRatio="none" aria-hidden="true"><polyline points="'+xy+'" fill="none" stroke="'+col+'" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/><circle cx="'+last[0]+'" cy="'+last[1]+'" r="2.2" fill="'+col+'"/></svg>';
}
// Everything the 3D card shows for one feed building. feed = campus_energy.json, hist = campus_energy_history.json, base = energy_baseline.json.
function energyCard(id,feed,hist,base,now,onRoster){
  var live=feed&&feed.buildings&&feed.buildings[id]||null;
  var rs=readingState(live?live.kw:null,live?live.timestamp:null,now);
  var stale=rs.state==='missing'||rs.state==='unknown'||!(rs.ageMs<=STALE_MS);
  var pts=last24h(hist&&hist[id],now),peak=null;
  if(pts)pts.forEach(function(p){if(peak===null||p.kw>peak)peak=p.kw});
  var cmp=!stale&&rs.at?vsTypical(rs.kw,rs.at,base,id):null;
  var meters=live?meterTopology(live.meter,live.meters_configured):[],on=meters.filter(function(m){return m.active});
  return {id:id,name:live&&live.name||null,inFeed:!!live,onRoster:!!onRoster,rs:rs,stale:stale,cls:stale?'na':kwClass(rs.kw),
    observed:rs.at?ptParts(rs.at):null,typical:cmp,pts:pts,span:spanLabel(pts),peak:peak,
    meters:on.map(function(m){return 'M'+m.id}).join(' + ')||null,partial:meters.length>on.length&&on.length>0,
    absent:!live?(onRoster?'This building is on the BMO feed list, but the latest pull has no reading for it.':'This building is not metered in the live feed.'):null};
}
// Feed rows are meter scopes, not necessarily individual buildings.
const sharedScopes = {
  hesse: "Hesse + O’Brien", latimer: "Latimer + Pimentel",
  boalt: "Boalt + Simon", mlk: "ML King + Eshleman + 2401 Bancroft"
};
function scopeLabel(id){ return Object.hasOwn(sharedScopes,id) ? sharedScopes[id] : ''; }
function campusNow(feed,now){
  const b=feed?.buildings||{}, rows=[];
  for(const [id,x] of Object.entries(b)){
    if(!x || x.partial) continue;
    const rs=readingState(x.kw,x.timestamp,now);
    if(rs.state==='live') rows.push({id,name:scopeLabel(id)||x.name||id,kw:x.kw,at:rs.at});
  }
  const times=rows.map(r=>r.at), oldest=rows.length?Math.min(...times):null;
  const totalKw=rows.length?rows.reduce((sum,r)=>sum+r.kw,0):null;
  return {totalKw,reporting:rows.length,listed:Object.keys(b).length,oldest,
    newest:rows.length?Math.max(...times):null,
    rs:rows.length?readingState(totalKw,new Date(oldest).toISOString(),now):null,
    top:rows.filter(r=>r.kw>0).sort((a,b)=>b.kw-a.kw).slice(0,5),generatedAt:feed?.generated_at||null};
}
/* END ENERGY LAYER */

/* READING BLOCK (tests/campus-map-honesty.test.cjs runs this block too)
   The "latest reading" block, word for word the same on the 3D card and on the energy dashboard: both pages build it here from
   energyCard() and show it with plan-models/site-bar.css (.ereading). live = the building's row of campus_energy.json;
   link = {href, text} for the jump to the other page, or null. Markup is escaped text and class names only. */
function readingBlockHtml(c,live,link,dashboard=false){
  var out='<div class="ereading"><div class="sub">Electricity · '+escHtml(ENERGY_SOURCE)+'</div>';
  var when=c.observed?c.observed.day+' '+c.observed.hhmm+' PT':null;
  const shared=scopeLabel(c.id);
  if(shared) out+='<div class="scope-flag">Shared meter · '+escHtml(shared)+' · group total only</div>';
  const channels=(live?.electricity_channels||[]).filter(x=>Number.isFinite(x.kw));
  if(live?.partial) return out+'<div class="scope-flag">Partial meter coverage · excluded from total</div>';
  if(c.stale && channels.length){
    out+='<div class="scope-flag">'+channels.length+' separate electric channels · total unavailable</div>';
    out+='<div class="enote">'+(dashboard?'See individual readings below.':'Open the dashboard for individual readings.')+'</div>';
  }else if(c.rs.state==='unknown') out+='<div class="enote">Reading time unknown · excluded from total</div>';
  else if(!c.stale){

    var k=ENERGY_CLASSES.filter(function(x){return x.k===c.cls})[0];
    out+='<div class="ehero"><i class="edot '+c.cls+'"></i><b>'+escHtml(c.rs.value)+'</b><span class="eunit">kW</span><span class="ebadge '+c.rs.state+'">'+escHtml(c.rs.badge)+'</span><span class="ecls">'+escHtml(k.label+' · '+k.range)+'</span></div>';
    out+='<div class="pt"><span class="k">Reading time</span><span class="v">'+escHtml([when,c.rs.ageMs!=null?ageText(c.rs.ageMs):null].filter(Boolean).join(' · ')||'time unknown')+'</span></div>';
    if(c.typical)out+='<div class="etyp '+c.typical.dir+'"><b>'+escHtml(c.typical.sym)+'</b><span>'+escHtml(c.typical.summary+' (typical ≈ '+fmtKw(c.typical.typicalKw)+' kW)')+'</span>'+(c.typical.tierNote?'<em>'+escHtml(c.typical.tierNote)+'</em>':'')+'</div>';
    else out+='<div class="enote">No typical value for this hour in the baseline file.</div>';
  }else{
    out+='<div class="ehero na"><i class="edot na"></i><b>—</b><span class="eunit">No live reading</span></div>';
    if(c.inFeed&&c.rs.kw!=null)out+='<div class="enote">'+escHtml('Last reading '+c.rs.value+' kW'+(when?' at '+when:'')+(c.rs.ageMs!=null?' ('+ageText(c.rs.ageMs)+')':'')+': older than 24 h, so it is not shown as current.')+'</div>';
    else out+='<div class="enote">'+escHtml(c.absent||'No reading in this window.')+'</div>';
  }
  if(link&&link.href)out+='<a class="ejump" href="'+escHtml(link.href)+'">'+escHtml(link.text)+' →</a>';
  return out+'</div>';
}
// Class of a feed row for colouring (pins, dashboard bars and dots): the energyCard rule, grey when missing, of unknown time or older than 24 h.
function rowClass(row,now){
  var rs=readingState(row?row.kw:null,row?row.timestamp:null,now);
  return rs.state==='missing'||rs.state==='unknown'||!(rs.ageMs<=STALE_MS)?'na':kwClass(rs.kw);
}
/* END READING BLOCK */
export { escHtml, bmoTimestamp, ptParts, ageText, fmtKw, readingState, timedSeries, spanLabel, meterTopology, homesEquivalent,
  ENERGY_DATA_BASE, ENERGY_SOURCE, ENERGY_SOURCE_NOTE, STALE_MS, ENERGY_CLASSES, kwClass, baselineAt, vsTypical, last24h, sparkSvg, energyCard, campusNow,
  readingBlockHtml, rowClass, scopeLabel };
