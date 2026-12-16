// One measurement per feed scope per PT quarter-hour. Never fill a gap or
// reuse a current reading in history. UTC grid preserves DST discontinuities.
import { bmoTimestamp, ptParts } from './campus-energy.js';
const step = 900000;
export function frames(feed, history, now) {
  const clock = new Map(), bins = new Map();
  const end = Math.floor(now / step) * step;
  for (const id of Object.keys(feed?.buildings || {})) {
    if (!Array.isArray(history?.[id])) continue;
    for (const p of history[id]) {
      if (!Number.isFinite(p?.kw) || p.partial) continue;
      if (!clock.has(p.ts)) clock.set(p.ts, bmoTimestamp(p.ts));
      const at = clock.get(p.ts);
      if (!Number.isFinite(at) || at > now || at <= end - 96 * step) continue;
      const slot = Math.floor(at / step) * step;
      if (!bins.has(slot)) bins.set(slot, new Map());
      const rows = bins.get(slot);
      if (!rows.has(id) || rows.get(id).at < at) rows.set(id,{at,kw:p.kw});
    }
  }
  if (!bins.size) return [];
  return Array.from({length:96},(_,i)=>{
    const at=end-(95-i)*step, rows=bins.get(at)||new Map(), pt=ptParts(at);
    const total=rows.size?[...rows.values()].reduce((s,r)=>s+r.kw,0):null;
    return {at, label:pt.day.slice(5)+' · '+pt.hhmm+' PT',rows,total};
  });
}

export function timeline(root,onFrame) {
  const range=root.querySelector('input'), [play,latest]=root.querySelectorAll('button');
  const label=root.querySelector('output');
  let data=[], timer, current=null;
  function stop(){ clearInterval(timer); timer=null; play.textContent='Play'; }
  function draw(index){
    current=data[index]||null;
    range.value=current?index:data.length;
    label.textContent=current?'Replay · '+current.label:'Latest readings';
    range.setAttribute('aria-valuetext',label.textContent);
    latest.disabled=!current;
    onFrame(current);
  }
  range.oninput=()=>{stop();draw(+range.value)};
  latest.onclick=()=>{stop();draw(-1)};
  play.onclick=()=>{
    if(timer) return stop();
    if(!current||+range.value===data.length-1) draw(0);
    play.textContent='Pause';
    timer=setInterval(()=>{
      draw(+range.value+1);
      if(+range.value===data.length-1) stop();
    },750);
  };
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()});
  return {
    update(list){
      data=list;
      range.max=list.length;
      range.disabled=play.disabled=!list.length;
      const index=list.findIndex(d=>d.at===current?.at);
      if(index<0)stop();
      draw(index);
      if(!list.length) label.textContent='No recent history';
    },
    reset(){stop();draw(-1)}
  };
}
