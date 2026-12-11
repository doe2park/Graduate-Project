/* LOCAL CAPTURES for the headset page (2026-12-01; reader shared since 2026-12-11). The same ignored file, schema and gates as
   the LOCAL CAPTURES block of scan-compare.html; both read it with the generic reader of twin/hosted-captures.js
   (tests/xr-local-captures.test.cjs runs both on the same inputs): capture-local/local-captures.json lists captures that
   exist only on the owner's machine. scan-xr.html loads THIS FILE only on localhost / 127.0.0.1 and only when ?capture= names
   an unpublished date; other hosts never request it or the local file. Paths must stay under capture-local/ or work/
   (ignored, never deployed). */
(function (root, factory) {
  const core = typeof module === 'object' && module && module.exports ? require('./hosted-captures.js') : root.HostedCaptures;
  const api = factory(core);
  if (typeof module === 'object' && module && module.exports) module.exports = api; else root.LocalCaptures = api;
})(typeof self !== 'undefined' ? self : this, function (H) {
const LOCAL_CAPTURES_CONFIG='capture-local/local-captures.json',LOCAL_HOSTS=['localhost','127.0.0.1'];
function localCapturePath(p){return typeof p==='string'&&/^(capture-local|work)\/[\w.\/-]+\.json$/.test(p)&&!p.includes('..')&&!p.includes('//')?p:null;}
function normalizeLocalCaptures(cfg,published){return H.normalizeCaptures(cfg,published,localCapturePath);}
function localCaptureSelection(search,host,captures,published){if(!LOCAL_HOSTS.includes(host))return null;const s=H.listedCaptureSelection(search,captures,published);return s&&{...s,local:true};}
/* --- headset page only (scan-xr.html) --- */
/* Should the page even look for a local capture? Only on localhost, only for an unpublished, well-formed ?capture= date. */
function localCaptureWanted(host,search,published){const d=new URLSearchParams(search).get('capture');return LOCAL_HOSTS.includes(host)&&!!d&&!(published||[]).includes(d)&&/^\d{4}-\d{2}-\d{2}$/.test(d);}
/* A selection -> the capture config shape of twin/xr-core.js captureConfig (date, label, provisional, photo, registration,
   alignmentText) plus local:true and the notice. The Gaussian is not offered in the headset page (local scenes need the
   cells viewer); MR uses the photo only as its desktop stand-in background. */
function xrCaptureConfig(sel){
 if(!sel||!sel.local)return null;
 return {date:sel.date,label:sel.short+' · LOCAL · '+sel.floorName,provisional:true,local:true,floor:sel.floors,floorKeys:sel.floorKeys.slice(),floorNames:{...sel.floorNames},
  photo:sel.photo,registration:sel.registration,notice:sel.notice,start:sel.start,
  alignmentText:'LOCAL capture · PROVISIONAL placement (not surveyed)'};
}
return {LOCAL_CAPTURES_CONFIG,LOCAL_HOSTS,localCapturePath,normalizeLocalCaptures,localCaptureSelection,localCaptureWanted,xrCaptureConfig};
});
