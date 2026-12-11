/* Local-only captures in the headset page scan-xr.html (2026-12-01; hosted captures 2026-12-11 at the end): the same ignored capture-local/local-captures.json and the
   same gates as scan-compare.html. twin/local-captures.js is loaded, and the file read, only on localhost / 127.0.0.1 for an
   unpublished ?capture= date; every other visitor gets the page exactly as before. */
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const ROOT=path.join(__dirname,'..'),xr=fs.readFileSync(path.join(ROOT,'scan-xr.html'),'utf8'),cmp=fs.readFileSync(path.join(ROOT,'scan-compare.html'),'utf8');
const LC=require('../twin/local-captures.js');
const PUBLISHED=['2026-05-06','2026-09-17','2026-10-18'];
const floor=k=>({name:'Level '+k,photo:'capture-local/grimes-'+k+'-2026-11-29-x5-dense/panoramas/manifest.json',registration:'capture-local/grimes-'+k+'-2026-11-29-x5-dense/registration.json'});
const CFG={schema:'grimes-local-captures/1',captures:[{date:'2026-11-29',label:'Nov 29, 2026 · LOCAL · provisional',short:'Nov 29',notice:'local only; never publish; automatic blur only, not reviewed',defaultFloor:'L1',
 floors:{L1:floor('L1'),HALL:{...floor('HALL'),name:'Level 1 · lecture hall'},B1:floor('B1')},gaussian:{path:'work/gaussian-building/2026-11-29/cells/x/index.json',fallback:'work/gaussian-building/2026-11-29/index.json'}}]};

function compareBlock(){const c=cmp.match(/\/\* LOCAL CAPTURES[\s\S]*?\*\/([\s\S]*?)\/\* END LOCAL CAPTURES \*\//);assert.ok(c);const ctx={URLSearchParams,Object,HostedCaptures:require('../twin/hosted-captures.js')};vm.createContext(ctx);
 vm.runInContext(c[1]+';this.normalizeLocalCaptures=normalizeLocalCaptures;this.localCaptureSelection=localCaptureSelection;this.localCapturePath=localCapturePath;',ctx);return ctx;}
function xrBlock(env={}){const c=xr.match(/\/\* LOCAL CAPTURES \(2026-12-01\)[\s\S]*?\*\/([\s\S]*?)\/\* END LOCAL CAPTURES \*\//);assert.ok(c,'scan-xr.html has a LOCAL CAPTURES block');
 const ctx={URLSearchParams,Object,X:{captureConfig:d=>({date:d,label:'published '+d}),CAPTURE_ORDER:PUBLISHED},state:{hiRes:false},hostedCfg:()=>null,location:{search:''},...env};vm.createContext(ctx);
 vm.runInContext(c[1].replace(/^let localCap=null;/m,'var localCap=null;')+';this.localCaptureRequested=localCaptureRequested;this.captureCfg=captureCfg;this.photoDir=photoDir;this.XR_LOCAL_HOSTS=XR_LOCAL_HOSTS;this.setLocal=v=>{localCap=v};',ctx);return ctx;}

test('twin/local-captures.js behaves exactly like the LOCAL CAPTURES block of scan-compare.html (no drift)',()=>{const c=compareBlock();
 const bad=p=>({...CFG,captures:[{...CFG.captures[0],floors:{L1:{...floor('L1'),photo:p}}}]});
 const cfgs=[CFG,null,{...CFG,schema:'x'},bad('https://evil.invalid/m.json'),bad('capture-local/../x.json'),{...CFG,captures:[{...CFG.captures[0],date:'2026-10-18'}]}];
 for(const cfg of cfgs){const a=JSON.stringify(LC.normalizeLocalCaptures(cfg,PUBLISHED)),b=JSON.stringify(c.normalizeLocalCaptures(cfg,PUBLISHED));assert.equal(a,b);}
 const caps=LC.normalizeLocalCaptures(CFG,PUBLISHED);
 for(const host of ['localhost','127.0.0.1','doe2park.github.io','localhost.test','example.org',''])
  for(const q of ['?capture=2026-11-29','?capture=2026-11-29&floors=HALL','?capture=2026-11-29&floors=nope&mode=splat','?capture=2026-11-29&mode=splat&gaussian=zones','?capture=2026-10-18','?capture=2026-12-24',''])
   assert.equal(JSON.stringify(LC.localCaptureSelection(q,host,caps,PUBLISHED)),JSON.stringify(c.localCaptureSelection(q,host,caps,PUBLISHED)),host+q);
 assert.deepEqual(LC.LOCAL_HOSTS,['localhost','127.0.0.1']);assert.equal(LC.LOCAL_CAPTURES_CONFIG,'capture-local/local-captures.json');
 assert.match(cmp,/const LOCAL_CAPTURES_CONFIG='capture-local\/local-captures\.json',LOCAL_HOSTS=\['localhost','127\.0\.0\.1'\];/)});

test('scan-xr: only localhost with an unpublished, well-formed ?capture= date even looks for a local capture',()=>{const c=xrBlock();
 assert.deepEqual([...c.XR_LOCAL_HOSTS],['localhost','127.0.0.1']);
 for(const host of ['doe2park.github.io','pages.emu','localhost.test','example.org','','192.168.1.20'])for(const q of ['?capture=2026-11-29','?capture=2026-11-29&floors=HALL','?capture=2026-11-29&mode=ar'])
  assert.equal(c.localCaptureRequested(host,q,PUBLISHED),false,host+q);
 for(const host of ['localhost','127.0.0.1']){assert.equal(c.localCaptureRequested(host,'?capture=2026-11-29',PUBLISHED),true);
  for(const q of ['','?capture=','?capture=2026-05-06','?capture=2026-10-18&floors=HALL','?capture=../x','?capture=2026-11-29-x5'])assert.equal(c.localCaptureRequested(host,q,PUBLISHED),false,host+q);}});

test('scan-xr: no static reference to the local module or file; both are requested only from the gated reader',()=>{
 assert.doesNotMatch(xr,/<script[^>]+local-captures\.js/,'no static script tag');
 assert.equal((xr.match(/src='twin\/local-captures\.js/g)||[]).length,1,'one dynamic load');assert.equal((xr.match(/src=["']?twin\/local-captures/g)||[]).length,1);
 assert.match(xr,/async function readLocalCapture\(\)\{\n if\(!localCaptureRequested\(location\.hostname,location\.search,X\.CAPTURE_ORDER\)\)return null;/);
 assert.equal((xr.match(/LOCAL_CAPTURES_CONFIG/g)||[]).length,1,'the file is fetched in one place');
 assert.equal((xr.match(/readLocalCapture\(\)/g)||[]).length,2,'declared once, called once (boot)');
 assert.doesNotMatch(xr,/2026-11-29|capture-local\//,'the page names no local date or path')});

test('scan-xr: published captures keep their config, photo size and MR backdrop label',()=>{const c=xrBlock();
 assert.deepEqual({...c.captureCfg('2026-05-06')},{date:'2026-05-06',label:'published 2026-05-06'});
 assert.equal(c.photoDir({date:'2026-05-06'}),'mobile/');c.state.hiRes=true;assert.equal(c.photoDir({date:'2026-05-06'}),'');
 assert.match(xr,/const bdName=\(\)=>localCap&&BD\.date===localCap\.date\?localCap\.label\+' \(local\)':'May 6';/);
 assert.match(xr,/BD_LABEL='Desktop preview: '\+bdName\(\)\+' photo as background · in Quest the real room shows instead'/);
 assert.match(xr,/tex=await texLoader\.loadAsync\(new URL\(\(BD\.cfg\?\.local&&!BD\.cfg\.mobile\?'':'mobile\/'\)\+st\.file,BD\.url\)\.href\)/)});

test('scan-xr: a local capture opens its floor package, labelled LOCAL / provisional',()=>{const c=xrBlock(),caps=LC.normalizeLocalCaptures(CFG,PUBLISHED);
 for(const host of ['localhost','127.0.0.1']){
  const hall=LC.xrCaptureConfig(LC.localCaptureSelection('?capture=2026-11-29&floors=HALL',host,caps,PUBLISHED));
  assert.equal(hall.date,'2026-11-29');assert.equal(hall.photo,floor('HALL').photo);assert.equal(hall.registration,floor('HALL').registration);
  assert.equal(hall.provisional,true);assert.equal(hall.local,true);assert.match(hall.label,/LOCAL/);assert.match(hall.label,/lecture hall/);
  assert.match(hall.alignmentText,/LOCAL/);assert.match(hall.alignmentText,/PROVISIONAL/);assert.doesNotMatch(hall.alignmentText,/never publish|not reviewed/);
  assert.equal(LC.xrCaptureConfig(LC.localCaptureSelection('?capture=2026-11-29',host,caps,PUBLISHED)).photo,floor('L1').photo,'default floor');
  c.setLocal(hall);assert.equal(c.captureCfg('2026-11-29').photo,floor('HALL').photo);assert.equal(c.captureCfg('2026-05-06').label,'published 2026-05-06');
  c.state.hiRes=false;assert.equal(c.photoDir({...hall,mobile:false}),'','no mobile/ photos: the full-size photo on every device');assert.equal(c.photoDir({...hall,mobile:true}),'mobile/');}
 for(const host of ['doe2park.github.io','example.org'])assert.equal(LC.xrCaptureConfig(LC.localCaptureSelection('?capture=2026-11-29',host,caps,PUBLISHED)),null);
 assert.equal(LC.xrCaptureConfig(null),null);
 for(const h of ['localhost','example.org'])for(const q of ['?capture=2026-11-29','?capture=2026-05-06'])assert.equal(LC.localCaptureWanted(h,q,PUBLISHED),h==='localhost'&&q==='?capture=2026-11-29')});

test('scan-xr wiring: the local capture joins the capture list, the boot date, loadCapture and the MR stand-in background',()=>{
 assert.match(xr,/localCap=await readLocalCapture\(\);if\(localCap\)\{BD\.date=localCap\.date;/);
 assert.ok(xr.indexOf('localCap=await readLocalCapture()')<xr.indexOf('if(MODE_AR){await bootMR();return;}'),'resolved before MR boots');
 assert.match(xr,/let date=localCap\?localCap\.date:/);
 assert.match(xr,/if\(localCap\)\{availableCaptures=\[localCap\.date,\.\.\.availableCaptures\];/);
 assert.match(xr,/const epoch=\+\+captureEpoch,cfg=captureCfg\(date\);/);assert.match(xr,/async function mrBackdropManifest\(\)\{const cfg=captureCfg\(BD\.date\),/);
 assert.match(xr,/const photoURL=s=>new URL\(photoDir\(capture\)\+s\.file,manifestURL\)\.href;/)});

test('the owner\'s local file (if present): the lecture-hall package has a 2K mobile/ photo for every station',()=>{const f=path.join(ROOT,'capture-local/local-captures.json');if(!fs.existsSync(f))return;
 const caps=LC.normalizeLocalCaptures(JSON.parse(fs.readFileSync(f,'utf8')),PUBLISHED),e=caps.find(c=>c.floors.HALL);if(!e)return;
 const m=path.join(ROOT,e.floors.HALL.photo),dir=path.dirname(m),man=JSON.parse(fs.readFileSync(m,'utf8'));if(!fs.existsSync(path.join(dir,'mobile')))return;
 for(const s of man.stations)assert.ok(fs.existsSync(path.join(dir,'mobile',s.file)),s.file)});

/* HOSTED CAPTURES in the headset page (2026-12-11): the same twin/hosted-captures.js list as scan-compare.html, every host */
const HC=require('../twin/hosted-captures.js');
function hostedBlock(search){const c=xr.match(/\/\* HOSTED CAPTURES \(2026-12-11\)[\s\S]*?\*\/([\s\S]*?)\/\* END HOSTED CAPTURES \*\//);assert.ok(c,'scan-xr.html has a HOSTED CAPTURES block');
 const ctx={URLSearchParams,Object,HostedCaptures:HC,X:{CAPTURE_ORDER:PUBLISHED},location:{search}};vm.createContext(ctx);
 vm.runInContext(c[1]+';this.hostedCfg=hostedCfg;this.hostedListed=hostedListed;this.nextListed=nextListed;this.hostedXR=hostedXR;',ctx);return ctx;}

test('scan-xr loads the shared hosted list statically (every host) and names no 29 Nov path itself',()=>{
 assert.match(xr,/<script src="twin\/scan-assets\.js"><\/script><script src="twin\/hosted-captures\.js\?v=1"><\/script>/);
 assert.doesNotMatch(xr,/grimes-photos-1129|2026-11-29/)});

test('scan-xr hosted config: 29 Nov floors, provisional label, lobby start on Level 1, mobile photos',()=>{const c=hostedBlock('?capture=2026-11-29');
 const l1=c.hostedCfg('2026-11-29','?capture=2026-11-29');assert.equal(l1.photo,'/grimes-photos-1129-a/L1/panoramas/manifest.json');assert.equal(l1.registration,'/grimes-photos-1129-a/L1/registration.json');
 assert.equal(l1.provisional,true);assert.equal(l1.hosted,true);assert.match(l1.alignmentText,/PROVISIONAL/);assert.doesNotMatch(l1.label+l1.alignmentText,/LOCAL|never|review/);
 assert.equal(l1.start.station,'002_f005016');assert.equal(l1.short,'Nov 29');assert.match(xr,/\$\('capture'\)\.add\(new Option\(c\.short\+' · provisional',c\.date\)\);/);assert.equal(l1.local,undefined);
 const l2=c.hostedCfg('2026-11-29','?capture=2026-11-29&floors=L2');assert.equal(l2.photo,'/grimes-photos-1129-b/L2/panoramas/manifest.json');assert.equal(l2.start,null,'another floor opens at its own default station');
 assert.equal(c.hostedCfg('2026-11-29','?capture=2026-10-18&floors=L2').floor,'L1','a ?floors= meant for another date is ignored');
 for(const d of [...PUBLISHED,'2026-12-24',null])assert.equal(c.hostedCfg(d,'?capture=2026-11-29'),null,String(d));
 const lc=vm.createContext({state:{hiRes:false}});vm.runInContext("var photoDir=c=>state.hiRes||(c?.local&&!c.mobile)?'':'mobile/';",lc);assert.equal(lc.photoDir(l1),'mobile/','hosted packages have the 2K mobile/ photos')});

test('scan-xr hosted listing follows the headset rule for provisional captures; the capture button cycles every listed date',()=>{
 assert.equal(hostedBlock('').hostedListed(new URLSearchParams('')).length,0,'not listed by default (provisional)');
 assert.equal(hostedBlock('?captures=all').hostedListed(new URLSearchParams('?captures=all')).length,1);
 const c=hostedBlock('?capture=2026-11-29');assert.deepEqual(c.hostedListed(new URLSearchParams('?capture=2026-11-29')).map(x=>x.date),['2026-11-29']);
 const list=['2026-05-06','2026-10-18','2026-11-29'];assert.equal(c.nextListed('2026-10-18',list),'2026-11-29');assert.equal(c.nextListed('2026-11-29',list),'2026-05-06');
 assert.equal(c.nextListed('2026-05-06',null),'2026-09-17','no list: the built-in order');
 assert.match(xr,/const captureCfg=d=>localCap&&d===localCap\.date\?\{\.\.\.localCap\}:hostedCfg\(d,location\.search\)\|\|X\.captureConfig\(d\);/);
 assert.match(xr,/let date=localCap\?localCap\.date:hostedCfg\(q\.get\('capture'\),location\.search\)\?q\.get\('capture'\):/);
 assert.match(xr,/const nx=nextListed\(capture\.date,availableCaptures\);/);
 assert.match(xr,/const st=capture\.start&&capture\.start\.station===s\.id\?capture\.start\.pose:null;/)});
