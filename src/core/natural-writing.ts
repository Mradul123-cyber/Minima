import type { DynamicTeaching } from './dynamic-teaching';

export type WritingCue = {say:string;reveal?:readonly string[];highlight?:readonly string[]};
export type InkSpan = {cue:number;from:number;to:number};

export function buildWritingPlan(ids:readonly string[],cues:readonly WritingCue[],dynamic?:DynamicTeaching){
  const spans=new Map<string,InkSpan>();
  if(!cues.length)return spans;
  const explicit=new Map<string,InkSpan>();
  for(const a of dynamic?.actions??[]){
    if((a.k==='write'||a.k==='show')&&!explicit.has(a.id))
      explicit.set(a.id,{cue:a.c,from:a.at/1000,to:(a.to??Math.min(1000,a.at+(a.k==='write'?230:60)))/1000});
  }
  const assigned=ids.map((id,i)=>{
    const first=cues.findIndex(c=>c.reveal?.includes(id));
    const hinted=cues.findIndex(c=>c.highlight?.includes(id));
    const cue=id==='title'?0:id==='notes'?cues.length-1:Math.min(cues.length-1,Math.floor(Math.max(0,i-1)*cues.length/Math.max(1,ids.length-1)));
    return {id,cue:first>=0?first:hinted>=0?hinted:cue};
  });
  for(let i=0;i<cues.length;i++){
    const group=assigned.filter(x=>x.cue===i&&!explicit.has(x.id));
    const title=group.find(x=>x.id==='title');
    if(title)spans.set(title.id,{cue:i,from:.002,to:.06});
    const body=group.filter(x=>x.id!=='title');
    let at=title ? .068 : .02;
    const width=(.925-at)/Math.max(1,body.length);
    for(const x of body){
      spans.set(x.id,{cue:i,from:at,to:at+width*.96});
      at+=width;
    }
  }
  for(const [key,span] of explicit)spans.set(key,span);
  return spans;
}

const clamp=(v:number)=>Math.max(0,Math.min(1,v));
export function inkProgress(span:InkSpan|undefined,cue:number,progress:number) {
  if(!span||cue>span.cue)return 1;
  if(cue<span.cue)return 0;
  return span.to===span.from ? Number(progress>=span.from) : clamp((progress-span.from)/(span.to-span.from));
}
export function inkWeight(text:string, atomic=false){
  let length=0;
  for(const char of text)length+=/[ilI1.,!']/u.test(char)?.5:/[mwMW@]/u.test(char)?1.4:1;
  const end=text.trim();
  return {stroke:atomic?3:1+Math.pow(length,.82),pause:/[.!?।]$/u.test(end)?2:/[,;:]$/u.test(end)?1.1:.08};
}
export function inkTimeline(parts:readonly {text:string;atomic?:boolean}[]){
  const weights=parts.map(p=>inkWeight(p.text,p.atomic));
  const total=weights.reduce((n,w,i)=>n+w.stroke+(i+1<weights.length?w.pause:0),0);
  let at=0;
  return weights.map(w=>{ const b=at; at+=w.stroke+w.pause;return {from:b/total,to:(b+w.stroke)/total}; });
}

export type WritingFrame={cue:number;progress:number};
export function createWritingClock(){
  let frame:WritingFrame={cue:-1,progress:0};
  const listeners=new Set<()=>void>();
  return {
    read:()=>frame,
    subscribe(listener:()=>void){listeners.add(listener);return ()=>{listeners.delete(listener);};},
    publish(cue:number,progress:number){
      if(!Number.isFinite(progress)||cue<frame.cue)return;
      const next=clamp(progress);
      if(cue===frame.cue&&next<=frame.progress)return;
      frame={cue,progress:next};
      for(const listener of listeners)listener();
    }
  };
}
export type WritingClock=ReturnType<typeof createWritingClock>;