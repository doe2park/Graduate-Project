import test from 'node:test';
import assert from 'node:assert/strict';
import {campusNow, energyCard, readingBlockHtml,scopeLabel} from '../plan-models/campus-energy.js';
import {frames} from '../plan-models/time-lens.js';
const now=Date.parse('2026-12-16T14:34:00Z');
const row=(kw,timestamp='2026-12-16 06:30:00')=>({kw,timestamp});
test('One fresh reading does not make an older or partial reading current',()=>{
 const c=campusNow({buildings:{a:row(17),b:row(700,'2026-12-15 06:00:00'),p:{...row(500),partial:true},u:row(30,'?'),z:row(0),f:row(44,'2026-12-16 10:00:00')}},now);
 assert.equal(c.totalKw,17);assert.equal(c.reporting,2);assert.equal(c.listed,6);assert.deepEqual(c.top.map(t=>t.id),['a']);
});
test('No usable readings is different from zero demand',()=>{
 assert.equal(campusNow({buildings:{a:row(null)}},now).totalKw,null);
 assert.equal(campusNow({buildings:{a:row(0)}},now).totalKw,0);
});
test('Replay keeps only the last observation in each quarter and preserves gaps',()=>{
 const feed={buildings:{a:{},b:{}}}, h={a:[{kw:9,ts:'2026-12-16 06:00:01'},{kw:11,ts:'2026-12-16 06:00:13'},{kw:77,ts:'2026-12-16 06:35:00'}],b:[{kw:0,ts:'2026-12-16 06:30:00'}]};
 const d=frames(feed,h,now);assert.equal(d.length,96);
 assert.deepEqual(d.slice(-3).map(f=>f.total),[11,null,0]);assert.equal(d.at(-1).rows.has('a'),false);
 assert.deepEqual(frames(feed,{},now),[]);
});
test('Shared scopes are labeled once, channel-only entries never become a sum',()=>{
 const b={hesse:row(75),soda:{...row(null),electricity_channels:[{kw:19},{kw:78}]}};
 const html=id=>readingBlockHtml(energyCard(id,{buildings:b},{},{},now,true),b[id],null,true);
 assert.match(html('hesse'),/Shared meter.*O’Brien/);assert.equal(scopeLabel('pimentel'),'');
 assert.match(html('soda'),/2 separate electric channels/);assert.doesNotMatch(html('soda'),/Open the dashboard|97 kW/);
 assert.equal(campusNow({buildings:b},now).totalKw,75);
});
