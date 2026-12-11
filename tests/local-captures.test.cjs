/* Listed captures in scan-compare.html. Local (2026-12-01): a capture listed in the ignored capture-local/local-captures.json
   joins the page on localhost only; other hosts never request the file and never see the capture. Hosted (2026-12-10): the
   page's HOSTED_CAPTURES list (same schema) is published on every host; its files live on sibling Pages sites of the origin. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../scan-compare.html'),'utf8');
function blocks(){
 const a=src.match(/\/\* CAPTURE SELECTION \*\/([\s\S]*?)\/\* END CAPTURE SELECTION \*\//),b=src.match(/\/\* MULTI-FLOOR PREVIEW[\s\S]*?\*\/([\s\S]*?)\/\* END MULTI-FLOOR PREVIEW \*\//),c=src.match(/\/\* LOCAL CAPTURES[\s\S]*?\*\/([\s\S]*?)\/\* END LOCAL CAPTURES \*\//);
 assert.ok(a&&b&&c,'capture, multi-floor and local-capture blocks exist');
 const ctx={URLSearchParams,Object,HostedCaptures:require('../twin/hosted-captures.js')};vm.createContext(ctx);
 vm.runInContext(a[1]+b[1]+c[1]+';this.normalizeLocalCaptures=normalizeLocalCaptures;this.localCaptureSelection=localCaptureSelection;this.captureForFloors=captureForFloors;this.gaussianZoneSummary=gaussianZoneSummary;this.gaussianOptionLabel=gaussianOptionLabel;this.CAPTURE_SHORT=CAPTURE_SHORT;this.LOCAL_HOSTS=LOCAL_HOSTS;this.LOCAL_CAPTURES_CONFIG=LOCAL_CAPTURES_CONFIG;this.HOSTED_CAPTURES=HOSTED_CAPTURES;this.HOSTED_PREFIXES=HOSTED_PREFIXES;this.normalizeHostedCaptures=normalizeHostedCaptures;this.hostedCaptureSelection=hostedCaptureSelection;this.hostedCapturePath=hostedCapturePath;this.localCapturePath=localCapturePath;',ctx);
 return ctx;
}
const PUBLISHED=['2026-05-06','2026-09-17','2026-10-18'];
const floor=k=>({name:'Level '+k,photo:'capture-local/grimes-'+k+'-2026-11-29-x5-dense/panoramas/manifest.json',registration:'capture-local/grimes-'+k+'-2026-11-29-x5-dense/registration.json'});
const CFG={schema:'grimes-local-captures/1',captures:[{date:'2026-11-29',label:'Nov 29, 2026 · LOCAL · provisional',short:'Nov 29',notice:'local only; automatic blur only, not reviewed',defaultFloor:'L1',
 floors:{L1:floor('L1'),L3:floor('L3'),B1:floor('B1')},gaussian:{path:'work/gaussian-building/2026-11-29/cells/x/index.json',fallback:'work/gaussian-building/2026-11-29/index.json'}}]};

test('public hosts never get a local capture, whatever the query says',()=>{const c=blocks(),caps=c.normalizeLocalCaptures(CFG,PUBLISHED);
 for(const host of ['doe2park.github.io','pages.emu','localhost.test','example.org',''])for(const q of ['?capture=2026-11-29','?capture=2026-11-29&mode=splat','?capture=2026-11-29&floors=L3'])
  assert.equal(c.localCaptureSelection(q,host,caps,PUBLISHED),null,host+q);
 assert.deepEqual([...c.LOCAL_HOSTS],['localhost','127.0.0.1']);assert.equal(c.LOCAL_CAPTURES_CONFIG,'capture-local/local-captures.json')});

test('the local file is requested only on localhost, and the sync read only for an unpublished ?capture=',()=>{
 assert.match(src,/function readLocalCaptures\(host,search,published\)\{const d=new URLSearchParams\(search\)\.get\('capture'\);if\(!LOCAL_HOSTS\.includes\(host\)\|\|!d\|\|\(published\|\|\[\]\)\.includes\(d\)/);
 assert.match(src,/if\(LOCAL_HOSTS\.includes\(location\.hostname\)&&!configCapture\)fetch\(LOCAL_CAPTURES_CONFIG/);
 assert.equal((src.match(/LOCAL_CAPTURES_CONFIG/g)||[]).length,3,'declared once, read in two gated places');
 assert.doesNotMatch(src,/2026-11-29|grimes-photos-1129/,'the 29 Nov date and paths live in twin/hosted-captures.js, not in the page');
 assert.match(src,/<script src="twin\/hosted-captures\.js\?v=1"><\/script>/)});

test('localhost: the listed capture opens its floor package with its identity registration, provisional and local',()=>{const c=blocks(),caps=c.normalizeLocalCaptures(CFG,PUBLISHED);
 for(const host of ['localhost','127.0.0.1']){
  const s=c.localCaptureSelection('?capture=2026-11-29',host,caps,PUBLISHED);
  assert.equal(s.date,'2026-11-29');assert.equal(s.floors,'L1');assert.equal(s.photo,floor('L1').photo);assert.equal(s.registration,floor('L1').registration);
  assert.equal(s.provisional,true);assert.equal(s.local,true);assert.equal(s.display,'photo');assert.equal(s.splatRefused,false);assert.equal(s.gaussianFloors,'all');
  const l3=c.localCaptureSelection('?capture=2026-11-29&floors=L3&mode=splat',host,caps,PUBLISHED);assert.equal(l3.photo,floor('L3').photo);assert.equal(l3.display,'splat');
  assert.equal(l3.gaussian.path,'work/gaussian-building/2026-11-29/cells/x/index.json');assert.equal(l3.gaussianFallback.path,'work/gaussian-building/2026-11-29/index.json');
  assert.equal(c.localCaptureSelection('?capture=2026-11-29&floors=nope',host,caps,PUBLISHED).floors,'L1','unknown floor -> default floor');
  const z=c.localCaptureSelection('?capture=2026-11-29&mode=splat&gaussian=zones',host,caps,PUBLISHED);assert.equal(z.gaussian.path,'work/gaussian-building/2026-11-29/index.json');assert.equal(z.gaussianFallback,null);
  assert.equal(c.localCaptureSelection('?capture=2026-12-24',host,caps,PUBLISHED),null,'dates not in the file stay unknown');
  for(const d of PUBLISHED)assert.equal(c.localCaptureSelection('?capture='+d,host,caps,PUBLISHED),null,'published captures are never overridden')}});

test('the whole-building Gaussian is kept on upper floors (unlike the Level 1-only Oct 18 zones)',()=>{const c=blocks(),caps=c.normalizeLocalCaptures(CFG,PUBLISHED);
 const s=c.localCaptureSelection('?capture=2026-11-29&floors=L3&mode=splat','localhost',caps,PUBLISHED);
 assert.equal(c.captureForFloors(s,{floors:'L3'}),s);
 const oct={date:'2026-10-18',gaussian:{kind:'zones',path:'x'},display:'splat'};assert.equal(c.captureForFloors(oct,{floors:'L3'}).gaussian,null)});

test('the local file cannot point outside capture-local/ or work/, nor shadow a published date',()=>{const c=blocks();
 const bad=p=>({...CFG,captures:[{...CFG.captures[0],floors:{L1:{...floor('L1'),photo:p}}}]});
 for(const p of ['https://evil.invalid/m.json','//evil.invalid/m.json','scan-assets/captures/2026-10-18/panoramas/manifest.json','capture-local/../secret.json','work/x.txt','/capture-local/a.json'])
  assert.equal(c.normalizeLocalCaptures(bad(p),PUBLISHED).length,0,p);
 assert.equal(c.normalizeLocalCaptures({...CFG,captures:[{...CFG.captures[0],date:'2026-10-18'}]},PUBLISHED).length,0);
 assert.equal(c.normalizeLocalCaptures({...CFG,schema:'other'},PUBLISHED).length,0);assert.deepEqual([...c.normalizeLocalCaptures(null,PUBLISHED)],[]);
 const g=c.normalizeLocalCaptures({...CFG,captures:[{...CFG.captures[0],gaussian:{path:'https://evil.invalid/i.json'}}]},PUBLISHED)[0];assert.equal(g.gaussian,null)});

test('cells index summary and the local Gaussian label stay experimental',()=>{const c=blocks();
 const cells={schema:1,layout:'cells',frame:'scan-y-up-metres',status:'experimental-trained',cells:[{id:'a~0',zone:'a',levels:[{}]},{id:'a~1',zone:'a',levels:[{}]},{id:'b~0',zone:'b',levels:[{}]}]};
 const s=c.gaussianZoneSummary(cells);assert.equal(s.cells,3);assert.match(s.note,/^3 cells from 2 zone models/);
 for(const bad of [{...cells,status:'surveyed'},{...cells,frame:'bim'},{...cells,cells:[]},{...cells,cells:[{id:'x'}]}])assert.throws(()=>c.gaussianZoneSummary(bad));
 c.CAPTURE_SHORT['2026-11-29']='Nov 29';assert.equal(c.gaussianOptionLabel({date:'2026-11-29',local:true,gaussian:{kind:'zones',path:'x'}}),'Gaussian · Nov 29 (local, experimental)');
 assert.equal(c.gaussianOptionLabel({date:'2026-10-18',gaussian:{kind:'zones',path:'x'}}),'Gaussian · Oct 18 zones (experimental)')});

test('the page labels a local capture in the status line and hides the QR code (it would point at the public site)',()=>{
 assert.match(src,/capture\.local\?\['Local capture',n\]/);
 assert.match(src,/if\(configCapture\)\{[\s\S]{0,1800}if\(loc\)addEventListener\('DOMContentLoaded',\(\)=>\{const b=document\.getElementById\('spotQr'\);if\(b\)b\.hidden=true/)});

test('the owner\'s local file (if present) validates and lists only unpublished dates with existing packages',()=>{const f=path.join(__dirname,'../capture-local/local-captures.json');if(!fs.existsSync(f))return;
 const c=blocks(),cfg=JSON.parse(fs.readFileSync(f,'utf8')),caps=c.normalizeLocalCaptures(cfg,PUBLISHED);assert.equal(caps.length,cfg.captures.length);
 for(const e of caps){assert.ok(e.notice.length>0);
  for(const fl of Object.values(e.floors)){const r=JSON.parse(fs.readFileSync(path.join(__dirname,'..',fl.registration),'utf8'));assert.equal(r.status,'project-frame-provisional');assert.ok(fs.existsSync(path.join(__dirname,'..',fl.photo)),fl.photo)}}});

/* HOSTED CAPTURES (2026-12-10) */
const HOSTS=['doe2park.github.io','localhost','127.0.0.1','example.org'];
test('the hosted list validates: 29 Nov with five floors and the Gaussian, every path on an allowed sibling site',()=>{const c=blocks(),caps=c.normalizeHostedCaptures(c.HOSTED_CAPTURES,PUBLISHED);
 assert.equal(caps.length,c.HOSTED_CAPTURES.captures.length);assert.equal(caps.length,1);const e=caps[0];
 assert.equal(e.date,'2026-11-29');assert.equal(e.short,'Nov 29');assert.equal(e.defaultFloor,'L1');assert.deepEqual(Object.keys(e.floors),['L1','HALL','L2','L3','B1']);
 assert.equal(e.gaussian.path,'/grimes-walk/work/gaussian-building/2026-11-29/cells/20261203T124018/index.json');assert.equal(e.gaussianFallback,null);
 for(const f of Object.values(e.floors))for(const p of [f.photo,f.registration])assert.ok(c.HOSTED_PREFIXES.some(x=>p.startsWith(x))&&!p.startsWith('/grimes-walk/'),p);
 assert.deepEqual([...c.HOSTED_PREFIXES],['/grimes-photos-1129-a/','/grimes-photos-1129-b/','/grimes-photos-1129-c/','/grimes-walk/'])});

test('the hosted notice states facts only: the walk, the camera, provisional placement, experimental Gaussian',()=>{const c=blocks(),e=c.normalizeHostedCaptures(c.HOSTED_CAPTURES,PUBLISHED)[0];
 assert.match(e.notice,/29 Nov 2026/);assert.match(e.notice,/Insta360 X5/);assert.match(e.notice,/provisional, not surveyed/);assert.match(e.notice,/experimental/);
 assert.equal(e.notice,c.HOSTED_CAPTURES.captures[0].notice,'not cut by the 600-character limit');assert.match(e.label,/Provisional/);
 for(const bad of [/never publish/i,/not reviewed/i,/blur/i,/privacy/i,/local/i])assert.doesNotMatch(e.notice+e.label,bad);
 assert.doesNotMatch(src,/never publish\b/i);assert.doesNotMatch(src,/not reviewed/);assert.doesNotMatch(src,/privacy review pending/)});

test('every host: ?capture=2026-11-29 opens the hosted floor package, provisional; floors, mode=splat and floors=all',()=>{const c=blocks(),caps=c.normalizeHostedCaptures(c.HOSTED_CAPTURES,PUBLISHED);
 for(const host of HOSTS){
  const s=c.hostedCaptureSelection('?view=overlay&capture=2026-11-29',caps,PUBLISHED);
  assert.equal(s.date,'2026-11-29',host);assert.equal(s.floors,'L1');assert.equal(s.photo,'/grimes-photos-1129-a/L1/panoramas/manifest.json');assert.equal(s.registration,'/grimes-photos-1129-a/L1/registration.json');
  assert.equal(s.hosted,true);assert.equal(s.local,undefined);assert.equal(s.provisional,true);assert.equal(s.display,'photo');assert.equal(s.splatRefused,false);assert.equal(s.gaussianFloors,'all');
  for(const [k,site] of [['HALL','c'],['L2','b'],['L3','c'],['B1','b']])assert.equal(c.hostedCaptureSelection('?capture=2026-11-29&floors='+k,caps,PUBLISHED).photo,'/grimes-photos-1129-'+site+'/'+k+'/panoramas/manifest.json');
  const sp=c.hostedCaptureSelection('?view=overlay&capture=2026-11-29&mode=splat&floors=all&style=lens',caps,PUBLISHED);
  assert.equal(sp.display,'splat');assert.equal(sp.floors,'L1','floors=all keeps the default floor\'s photos and registration');assert.match(sp.gaussian.path,/^\/grimes-walk\//);
  assert.equal(c.captureForFloors(sp,{floors:'L3'}),sp,'the whole-walk Gaussian stays on upper floors');
  c.CAPTURE_SHORT['2026-11-29']=sp.short;assert.equal(c.gaussianOptionLabel({date:'2026-11-29',hosted:true,gaussian:sp.gaussian}),'Gaussian · Nov 29 (experimental)')}});

test('hosted captures never replace a built-in date or an unknown one',()=>{const c=blocks(),caps=c.normalizeHostedCaptures(c.HOSTED_CAPTURES,PUBLISHED);
 for(const q of ['','?capture=2026-10-18','?capture=2026-05-06&mode=splat','?capture=2026-09-17','?mode=splat','?capture=2026-11-30','?capture=https://evil.invalid/x'])assert.equal(c.hostedCaptureSelection(q,caps,PUBLISHED),null,q);
 assert.equal(c.normalizeHostedCaptures({...c.HOSTED_CAPTURES,captures:[{...c.HOSTED_CAPTURES.captures[0],date:'2026-10-18'}]},PUBLISHED).length,0)});

test('hosted paths: exactly the sibling-site prefixes; local paths: still only capture-local/ or work/',()=>{const c=blocks();
 for(const p of ['/grimes-photos-1129-a/L1/panoramas/manifest.json','/grimes-photos-1129-b/B1/registration.json','/grimes-photos-1129-c/HALL/panoramas/manifest.json','/grimes-walk/work/gaussian-building/2026-11-29/cells/x/index.json'])
  {assert.equal(c.hostedCapturePath(p),p);assert.equal(c.localCapturePath(p),null,p)}
 for(const p of ['https://evil.invalid/m.json','//evil.invalid/m.json','/grimes-photos-1129-a/../Graduate-Project/x.json','/grimes-photos-1129-a//x.json','/grimes-photos-1129-d/L1/m.json','/grimes-walkx/m.json','/grimes-walk-views/m.json',
  '/Graduate-Project/scan-assets/m.json','grimes-photos-1129-a/L1/m.json','/grimes-walk/x.txt','capture-local/grimes-L1/m.json','work/x.json',null,42])
  assert.equal(c.hostedCapturePath(p),null,String(p));
 const bad=p=>({...c.HOSTED_CAPTURES,captures:[{...c.HOSTED_CAPTURES.captures[0],floors:{L1:{name:'Level 1',photo:p,registration:'/grimes-photos-1129-a/L1/registration.json'}}}]});
 assert.equal(c.normalizeHostedCaptures(bad('capture-local/grimes-L1-2026-11-29-x5-dense/panoramas/manifest.json'),PUBLISHED).length,0);
 assert.equal(c.normalizeLocalCaptures(c.HOSTED_CAPTURES,PUBLISHED).length,0,'the local reader refuses hosted paths')});

test('wiring: hosted options join the picker newest first on every host; the probe uses the listed capture\'s own manifest; localhost local file first',()=>{
 assert.match(src,/for\(const c of hostedCaptures\)capturePicker\.add\(new Option\(c\.label,c\.date\),\[\.\.\.capturePicker\.options\]\.find\(o=>o\.value<c\.date\)\|\|null\);/);
 assert.match(src,/const configCapture=localCaptureSelection\([^;]*\)\|\|hostedCaptureSelection\(location\.search,hostedCaptures,Object\.keys\(CAPTURE_SHORT\)\);/);
 assert.match(src,/function captureAvailable\(date\)\{return fetch\(scanAssetURL\(capturePhotoManifest\(date\)\)/);
 assert.match(src,/n\.textContent=loc\?'LOCAL · provisional, not surveyed':'Insta360 X5 walk · provisional, not surveyed'/);
 assert.match(src,/if\(!o\)capturePicker\.add\(new Option\(c\.label,c\.date\),0\);else\{o\.textContent=c\.label;o\.dataset\.local='1';\}/);
 assert.match(src,/captureAvailable\(o\.value\)\.then\(ok=>\{if\(ok\|\|o\.dataset\.local\)return;/)});

/* optional: GRIMES_PHOTO_SITES=<folder holding grimes-photos-1129-a|b|c> checks the built sites against the hosted list */
test('built photo sites (if GRIMES_PHOTO_SITES is set) hold every hosted floor package',()=>{const root=process.env.GRIMES_PHOTO_SITES;if(!root)return;const c=blocks();
 for(const f of Object.values(c.normalizeHostedCaptures(c.HOSTED_CAPTURES,PUBLISHED)[0].floors)){
  const m=JSON.parse(fs.readFileSync(path.join(root,f.photo),'utf8')),r=JSON.parse(fs.readFileSync(path.join(root,f.registration),'utf8'));
  assert.equal(m.schema,'grimes-captured-panoramas/1');assert.equal(m.status,'published');assert.equal(m.privacy,undefined);assert.equal(m.exportedStations,m.stations.length);assert.equal(r.status,'project-frame-provisional');
  const dir=path.dirname(path.join(root,f.photo));for(const s of m.stations){assert.ok(fs.statSync(path.join(dir,s.file)).size>0,s.file);assert.ok(fs.statSync(path.join(dir,'mobile',s.file)).size>0,'mobile/'+s.file)}
  assert.ok(fs.existsSync(path.join(root,f.photo.split('/')[1],'.nojekyll')))}});

/* START (2026-12-11): the 29 Nov capture opens in the Level 1 lobby, not the lecture hall */
const HC=require('../twin/hosted-captures.js');
test('the hosted 29 Nov start is the Level 1 lobby station, used only on its floor and only without ?at=',()=>{
 const e=HC.normalizeHostedCaptures(HC.HOSTED_CAPTURES,PUBLISHED)[0];
 assert.equal(e.start.floor,'L1');assert.equal(e.start.station,'002_f005016');assert.equal(e.start.pose.fov,65);
 const [x,y,z]=e.start.pose.position;assert.ok(y>6.8&&y<7.8,'eye height on Level 1');assert.ok(x>-5&&x<15&&z>-8&&z<6,'lobby / atrium, not the lecture hall (x about -21)');
 assert.ok(Math.abs(Math.hypot(...e.start.pose.quaternion)-1)<1e-6);
 for(const q of ['?capture=2026-11-29','?capture=2026-11-29&mode=splat&floors=all&style=lens','?capture=2026-11-29&floors=L1'])assert.deepEqual(HC.hostedCaptureSelection(q,[e],PUBLISHED).start,e.start,q);
 for(const q of ['?capture=2026-11-29&floors=L3','?capture=2026-11-29&floors=HALL'])assert.equal(HC.hostedCaptureSelection(q,[e],PUBLISHED).start,null,q);
 assert.match(src,/if\(!carryPose&&configCapture\?\.start\)carryPose=\{\.\.\.configCapture\.start\.pose\};/);
 assert.ok(src.indexOf('const configCapture=')<src.indexOf('if(!carryPose&&configCapture?.start)'))});

test('a start must be a finite pose on one of the capture\'s floors',()=>{const f={L1:{}};
 for(const bad of [null,{floor:'L9',pose:{position:[0,0,0],quaternion:[0,0,0,1],fov:65}},{floor:'L1',pose:{position:[0,NaN,0],quaternion:[0,0,0,1],fov:65}},{floor:'L1',pose:{position:[0,0,0],quaternion:[0,0,0,0],fov:65}},{floor:'L1',pose:{position:[0,0,0],quaternion:[0,0,0,1],fov:200}}])
  assert.equal(HC.validStart(bad,f),null,JSON.stringify(bad));
 assert.deepEqual(HC.validStart({floor:'L1',pose:{position:[1,2,3],quaternion:[0,0,0,2],fov:60}},f).pose.quaternion,[0,0,0,1])});

test('the scan-compare block and twin/hosted-captures.js are the same reader (no copy to drift)',()=>{const c=blocks();
 assert.equal(c.normalizeHostedCaptures,HC.normalizeHostedCaptures);assert.equal(c.HOSTED_CAPTURES,HC.HOSTED_CAPTURES);
 assert.doesNotMatch(src,/function normalizeCaptures|function listedCaptureSelection|function hostedCapturePath/)});

/* ROUTE (2026-12-11): built sites (if GRIMES_PHOTO_SITES is set) carry a walkable route and the lobby default station */
test('built photo sites (if GRIMES_PHOTO_SITES is set): every station has walk links, symmetric, honest kinds; L1 opens in the lobby',()=>{const root=process.env.GRIMES_PHOTO_SITES;if(!root)return;
 const e=HC.normalizeHostedCaptures(HC.HOSTED_CAPTURES,PUBLISHED)[0];
 for(const [k,f] of Object.entries(e.floors)){const m=JSON.parse(fs.readFileSync(path.join(root,f.photo),'utf8')),st=m.stations;
  assert.match(m.navigation,/link-bim-clear/);assert.equal(m.route.builder,'work/public-photos/photo_routes.py');
  for(const [i,s] of st.entries()){assert.ok(s.neighbors.length>0,k+' '+s.id+' has no neighbour');
   for(const j of s.neighbors){assert.ok(st[j].neighbors.includes(i),'symmetric');const kind=s.edgeKinds[String(j)],d=Math.hypot(...[0,1,2].map(a=>st[j].position[a]-s.position[a]));
    assert.ok(['route','stairs','link-bim-clear'].includes(kind),kind);assert.ok(d<=(kind==='link-bim-clear'?1.0:1.5)+1e-9,k+' '+kind+' '+d.toFixed(2));
    if(kind==='link-bim-clear')assert.ok(s.level!=='stairs'&&st[j].level!=='stairs')}
   for(const j of s.stairs||[])assert.equal(s.edgeKinds[String(j)],'stairs')}}
 const l1=JSON.parse(fs.readFileSync(path.join(root,e.floors.L1.photo),'utf8'));assert.equal(l1.defaultStation,e.start.station);
 const s0=l1.stations.find(s=>s.id===e.start.station);assert.ok(Math.hypot(...[0,1,2].map(a=>s0.position[a]-e.start.pose.position[a]))<0.01,'the start pose stands on the default station')});
