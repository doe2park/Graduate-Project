const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const SCANS={skip:!require('node:fs').existsSync(require('node:path').join(__dirname,'../scan-assets'))&&'scan-assets/ not in this checkout (served from grimes-scans / grimes-scan-media)'};
const src=fs.readFileSync(require('node:path').join(__dirname,'../scan-compare.html'),'utf8');
function select(q){const block=src.match(/\/\* CAPTURE SELECTION \*\/([\s\S]*?)\/\* END CAPTURE SELECTION \*\//);assert.ok(block,'dated capture selection exists');const c={URLSearchParams};vm.createContext(c);vm.runInContext(block[1],c);return c.captureSelection(q)}
test('latest capture selects its own photos, mesh and provisional registration',()=>{const c=select('');assert.equal(c.date,'2026-10-18');assert.match(c.photo,/2026-10-18/);assert.match(c.registration,/2026-10-18/);assert.match(c.mesh,/capture=2026-10-18/);assert.equal(c.provisional,true)});
test('old capture remains available with original registration',()=>{const c=select('?capture=2026-05-06');assert.equal(c.photo,'scan-assets/panoramas/manifest.json');assert.equal(c.registration,'alignment-analysis/accepted-registration.json');assert.equal(c.provisional,false)});
test('Gaussian experiment cannot be presented as September reconstruction',()=>{const c=select('?mode=splat&capture=2026-09-17');assert.equal(c.date,'2026-09-17');assert.equal(c.gaussian,null);assert.equal(c.display,'photo');assert.equal(c.splatRefused,true)});
test('unrecognized capture values cannot inject asset paths',()=>{assert.equal(select('?capture=https://evil.invalid/x').date,'2026-10-18')});
test('Oct 18 capture selects its own photos and provisional registration; May and Sep unchanged',()=>{const c=select('?capture=2026-10-18');assert.equal(c.date,'2026-10-18');assert.equal(c.photo,'scan-assets/captures/2026-10-18/panoramas/manifest.json');assert.equal(c.registration,'scan-assets/captures/2026-10-18/registration.json');assert.equal(c.provisional,true);assert.equal(select('?capture=2026-09-17').photo,'scan-assets/captures/2026-09-17/panoramas/manifest.json');assert.equal(select('?capture=2026-05-06').provisional,false)});
test('Oct 18 Gaussian is its own zone index, never the May scene',()=>{const c=select('?mode=splat&capture=2026-10-18');assert.equal(c.date,'2026-10-18');assert.equal(c.display,'splat');assert.equal(c.gaussian.kind,'zones');assert.equal(c.gaussian.path,'scan-assets/gaussian/2026-10-18/zones/index.json');assert.doesNotMatch(c.gaussian.path,/2026-05-06/)});
test('capture picker lists every selectable date, Oct and Sep labelled provisional',()=>{const opts=[...src.match(/<select id="captureDate"[^>]*>([\s\S]*?)<\/select>/)[1].matchAll(/<option value="([^"]+)">([^<]+)<\/option>/g)].map(m=>[m[1],m[2]]);assert.deepEqual(opts.map(o=>o[0]),['2026-10-18','2026-09-17','2026-05-06']);for(const [d,l] of opts){assert.equal(select('?capture='+d).date,d);if(d!=='2026-05-06')assert.match(l,/Provisional/)}});
test('every provisional capture package exists with project-frame-provisional status',SCANS,()=>{const fsp=require('node:path');for(const d of ['2026-09-17','2026-10-18']){const c=select('?capture='+d),r=JSON.parse(fs.readFileSync(fsp.join(__dirname,'..',c.registration),'utf8')),m=JSON.parse(fs.readFileSync(fsp.join(__dirname,'..',c.photo),'utf8'));assert.equal(r.status,'project-frame-provisional');assert.equal(m.captureDate,d);assert.equal(m.exportedStations,m.stations.length)}});

/* capture-aware Gaussian (2026-10-19) */
function block(){const m=src.match(/\/\* CAPTURE SELECTION \*\/([\s\S]*?)\/\* END CAPTURE SELECTION \*\//);const c={URLSearchParams};vm.createContext(c);vm.runInContext(m[1]+';this.gaussianOptionLabel=gaussianOptionLabel;this.gaussianZoneSummary=gaussianZoneSummary;',c);return c}
test('old ?mode=splat links without a capture still open the May Gaussian; May keeps its single public manifest',()=>{
 for(const q of ['?mode=splat','?mode=splat&capture=bogus']){const c=select(q);assert.equal(c.date,'2026-05-06');assert.equal(c.display,'splat');assert.equal(c.gaussian.kind,'manifest');assert.equal(c.gaussian.path,'scan-assets/gaussian/2026-05-06/viewer.json');assert.equal(c.provisional,false)}
 const may=select('?mode=splat&capture=2026-05-06');assert.equal(may.display,'splat');assert.equal(may.registration,'alignment-analysis/accepted-registration.json')});
test('photo stays the default display for every date; no Gaussian is chosen unless asked',()=>{
 assert.equal(select('').date,'2026-10-18');for(const d of ['2026-05-06','2026-09-17','2026-10-18']){const c=select('?capture='+d);assert.equal(c.display,'photo');assert.equal(c.splatRefused,false)}
 assert.equal(select('?capture=2026-09-17&mode=photo').gaussian,null)});
test('Gaussian option label names the capture and stays experimental; Sep says it has none',()=>{const c=block();
 assert.equal(c.gaussianOptionLabel(select('?capture=2026-09-17')),'Gaussian · no Gaussian for this capture');
 assert.match(c.gaussianOptionLabel(select('?capture=2026-10-18')),/^Gaussian · Oct 18 zones \(experimental\)$/);
 assert.match(c.gaussianOptionLabel(select('?capture=2026-05-06')),/^Gaussian · May 6 \(experimental\)$/)});
test('zone index summary lists only trained zones and refuses non-experimental or malformed indexes',()=>{const c=block();
 const ok={schema:1,frame:'scan-y-up-metres',status:'experimental-trained',zones:[{id:'l1-a',name:'Zone A',manifest:'l1-a/viewer.json'}]};
 const s=c.gaussianZoneSummary(ok);assert.equal(s.zones.length,1);assert.match(s.note,/only Zone A trained/);assert.match(s.note,/other areas have no Gaussian/);
 assert.match(c.gaussianZoneSummary({...ok,zones:[...ok.zones,{id:'l1-b',name:'Zone B',manifest:'l1-b/viewer.json'}]}).note,/2 zones trained: Zone A, Zone B/);
 for(const bad of [null,{...ok,schema:2},{...ok,frame:'bim'},{...ok,zones:[]},{...ok,status:'surveyed'},{...ok,zones:[{id:'x'}]}])assert.throws(()=>c.gaussianZoneSummary(bad))});
test('the local Oct 18 zone package (if present) matches the publish format and the viewer rules',()=>{
 const p=require('node:path'),dir=p.join(__dirname,'../scan-assets/gaussian/2026-10-18/zones');if(!fs.existsSync(p.join(dir,'index.json')))return;
 const idx=JSON.parse(fs.readFileSync(p.join(dir,'index.json'),'utf8')),c=block();
 assert.equal(idx.schema,1);assert.equal(idx.capture,'2026-10-18');assert.equal(idx.status,'experimental-trained');assert.equal(idx.alignment,'project-frame-provisional');assert.match(idx.scope,/not surveyed/);
 c.gaussianZoneSummary(idx);
 for(const z of idx.zones){const m=JSON.parse(fs.readFileSync(p.join(dir,z.manifest),'utf8'));assert.equal(m.status,'experimental-trained');assert.equal(m.frame,'scan-y-up-metres');assert.equal(m.capture,'2026-10-18');
  for(const f of [m.file,m.mobileFile])assert.ok(fs.statSync(p.join(dir,p.dirname(z.manifest),f)).size>0,f)}});
test('date switches carry a Gaussian request and the viewpoint; mode switches keep the date',()=>{
 assert.match(src,/capturePicker\.onchange=\(\)=>navigateCapture\(capturePicker\.value,mode\.value==='splat'\|\|capture\.splatRefused\?'splat':'photo'\)/);
 assert.match(src,/mode\.onchange=\(\)=>navigateCapture\(capture\.date,mode\.value\)/);
 assert.doesNotMatch(src,/mode\.value==='splat'\?'2026-05-06'/);
 assert.match(src,/u\.searchParams\.set\('at',encodeAt\(p\)\)/)});

/* Oct 18 Gaussian zones A, C, D published 2026-11-05 (zone B stays local): every host gets the same zones */
function hostBlock(){const m=src.match(/\/\* CAPTURE SELECTION \*\/([\s\S]*?)\/\* END CAPTURE SELECTION \*\//);const c={URLSearchParams};vm.createContext(c);vm.runInContext(m[1]+';this.captureForHost=captureForHost;this.gaussianOptionLabel=gaussianOptionLabel;',c);return c}
test('Oct 18 Gaussian zones are offered on every host; May and Sep unchanged',()=>{const c=hostBlock();
 for(const host of ['doe2park.github.io','pages.emu','localhost','127.0.0.1','']){
  const s=c.captureForHost(c.captureSelection('?capture=2026-10-18&mode=splat'),host);assert.equal(s.display,'splat');assert.equal(s.gaussian.path,'scan-assets/gaussian/2026-10-18/zones/index.json');assert.equal(s.gaussianLocalOnly,undefined);
  const p=c.captureForHost(c.captureSelection('?capture=2026-10-18'),host);assert.equal(p.display,'photo');assert.equal(p.photo,'scan-assets/captures/2026-10-18/panoramas/manifest.json');
  const may=c.captureForHost(c.captureSelection('?mode=splat&capture=2026-05-06'),host);assert.equal(may.display,'splat');assert.equal(may.gaussian.path,'scan-assets/gaussian/2026-05-06/viewer.json');
  assert.equal(c.captureForHost(c.captureSelection('?capture=2026-09-17'),host).gaussian,null)}
 assert.match(src,/const capture=captureForHost\(captureSelection\(location\.search\),location\.hostname\)/)});
test('published Oct 18 zone index leaves out zone B (seated people)',()=>{const p=require('node:path'),f=p.join(__dirname,'../scan-assets/gaussian/2026-10-18/zones/index.json');if(!fs.existsSync(f))return;
 const idx=JSON.parse(fs.readFileSync(f,'utf8'));assert.deepEqual(idx.zones.map(z=>z.id),['l1-a','l1-c','l1-d']);assert.match(idx.privacy,/Zone B is not published/);assert.doesNotMatch(idx.privacy,/fully anonymi[sz]ed/)});
test('the published Oct 18 package records the manual review and approval, never "fully anonymised"',SCANS,()=>{const p=require('node:path'),d=p.join(__dirname,'../scan-assets/captures/2026-10-18');
 const m=JSON.parse(fs.readFileSync(p.join(d,'panoramas/manifest.json'),'utf8')),pr=JSON.parse(fs.readFileSync(p.join(d,'provenance.json'),'utf8')).privacy;
 assert.match(m.privacy,/manual contact-sheet review/);assert.match(m.privacy,/2026-10-28/);assert.match(m.privacy,/not a claim of full anonymisation/);assert.doesNotMatch(m.privacy,/review required before publishing/);
 assert.equal(pr.manualReview.status,'done');assert.equal(pr.manualReview.publishApproved,'2026-10-28');assert.match(pr.manualReview.method,/automatic blur \+ manual contact-sheet review/);
 assert.doesNotMatch(JSON.stringify(pr)+m.privacy,/fully anonymi[sz]ed/i)});

/* Oct 18 Level 2 / Level 3 published (2026-10-28): off localhost ?floors=L2 / L3 open the published per-floor packages with the
   Oct 18 provisional registration; floors=all and the Oct 18 Gaussian stay local; captureSelection itself is unchanged */
function floorHostBlock(){const a=src.match(/\/\* CAPTURE SELECTION \*\/([\s\S]*?)\/\* END CAPTURE SELECTION \*\//),b=src.match(/\/\* MULTI-FLOOR PREVIEW[\s\S]*?\*\/([\s\S]*?)\/\* END MULTI-FLOOR PREVIEW \*\//);const c={URLSearchParams};vm.createContext(c);vm.runInContext(a[1]+b[1]+';this.captureForHost=captureForHost;this.multiFloorSelection=multiFloorSelection;this.captureForFloors=captureForFloors;',c);return c}
test('public hosts: ?capture=2026-10-18&floors=L2|L3 open the published floor packages, photos only, Oct 18 registration',()=>{const c=floorHostBlock(),p=require('node:path');
 for(const host of ['doe2park.github.io','pages.emu','localhost.test'])for(const f of ['L2','L3'])for(const extra of ['','&mode=splat','&view=overlay']){
  const q='?capture=2026-10-18&floors='+f+extra,host0=c.captureForHost(c.captureSelection(q),host),fl=c.multiFloorSelection(q,host,host0),cap=c.captureForFloors(host0,fl);
  assert.equal(cap.splatRefused,extra==='&mode=splat');assert.equal(cap.gaussianLevel1Only,true);
  assert.equal(cap.date,'2026-10-18');assert.equal(cap.gaussian,null);assert.equal(cap.display,'photo');assert.equal(cap.registration,'scan-assets/captures/2026-10-18/registration.json');
  assert.equal(fl.photo,'scan-assets/captures/2026-10-18/floors/'+f+'/panoramas/manifest.json');assert.equal(fl.floors,f);
  if(SCANS.skip)continue;   // the package file itself is checked only where scan-assets/ is on disk
  const m=JSON.parse(fs.readFileSync(p.join(__dirname,'..',fl.photo),'utf8'));assert.equal(m.level,f);assert.equal(m.status,'published-provisional');assert.equal(m.exportedStations,m.stations.length)}
 for(const host of ['doe2park.github.io','pages.emu']){assert.equal(c.multiFloorSelection('?capture=2026-10-18&floors=all',host,c.captureSelection('?capture=2026-10-18')),null);
  assert.equal(c.multiFloorSelection('?capture=2026-09-17&floors=L2',host,c.captureSelection('?capture=2026-09-17')),null)}
 {const l1=c.captureSelection('?capture=2026-10-18&mode=splat');assert.equal(c.captureForFloors(l1,null),l1);assert.equal(c.captureForFloors(l1,{floors:'all'}),l1);}
 assert.match(src,/Object\.assign\(capture,captureForFloors\(capture,floorsPreview\),\{photo:floorsPreview\.photo\}\)/);
 assert.equal(c.captureSelection('?capture=2026-10-18&floors=L3').photo,'scan-assets/captures/2026-10-18/panoramas/manifest.json','captureSelection ignores floors')});
test('the published floor packages record the privacy method and owner approval, never "fully anonymised", and an honest placement',SCANS,()=>{const p=require('node:path');
 for(const f of ['L2','L3']){const d=p.join(__dirname,'../scan-assets/captures/2026-10-18/floors',f),m=JSON.parse(fs.readFileSync(p.join(d,'panoramas/manifest.json'),'utf8')),pr=JSON.parse(fs.readFileSync(p.join(d,'provenance.json'),'utf8'));
  assert.match(m.privacy,/^automatic blur \(strict\) \+ manual blur boxes after manual review of every image; publishing approved by the owner on 2026-10-28; not a claim of full anonymisation/);
  assert.equal(pr.privacy.manualReview.status,'done');assert.equal(pr.privacy.manualReview.publishApproved,'2026-10-28');assert.equal(pr.sourceVideo,'VID_20261018_153400_00_477.insv');
  assert.equal(pr.placementCupixFree,false);assert.match(m.placement,/fitted by frame number to the Cupix-placed stations/);assert.match(m.alignment,/provisional, not surveyed/);
  assert.doesNotMatch(JSON.stringify(pr)+JSON.stringify(m),/fully anonymi[sz]ed|\/Users\/|raw477-blurred\//i)}});
