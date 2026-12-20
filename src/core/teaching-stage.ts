import {readDynamicTeaching,type Drawing,type DrawingNode,type DynamicTeaching,type DynamicTeachingAction,type TeachingScene} from './dynamic-teaching';
import type {BoardCard} from './ask-dot-board';
import {buildWritingPlan,createWritingClock,type WritingCue} from './natural-writing';

export function prepareWriting(card:BoardCard,cues:readonly WritingCue[],dynamic?:DynamicTeaching){
  const ids=['title',...card.blocks.map((_,i)=>'block-'+i),...(card.notes?.length?['notes']:[])];
  const spans=buildWritingPlan(ids,cues,dynamic);
  for(const [i,scene] of (dynamic?.scenes??[]).entries()){
    const end=dynamic?.scenes?.[i+1]?.c??cues.length;
    const keys=scene.blocks.map(n=>'block-'+n);
    const local=buildWritingPlan(['title',...keys],cues.slice(scene.c,end));
    for(const key of ['title',...keys]){
      const span=local.get(key);
      if(!span)continue;
      if(key==='title')spans.set('heading-'+i,{...span,cue:scene.c});
      else if(!dynamic?.actions?.some(a=>a.id===key&&(a.k==='show'||a.k==='write')))
        spans.set(key,{...span,cue:span.cue+scene.c});
    }
  }
  return {clock:createWritingClock(),spans,dynamic,cues};
}

export function scenesFor(card:BoardCard,plan?:DynamicTeaching):TeachingScene[]{
  const blocks=card.blocks.map((_,i)=>i);
  const authored=plan?.scenes;
  if(!authored)return [{c:0,blocks}];
  const unused=blocks.filter(i=>!authored.some(s=>s.blocks.includes(i)));
  return authored.map((s,i)=>i===authored.length-1?{...s,blocks:[...s.blocks,...unused]}:s);
}

export const unit=(x:number)=>Math.min(1,Math.max(0,x));
export const smooth=(x:number)=>x*x*(3-2*x);

// Scene intervals are half-open. Clear the previous scene at the cue boundary
// and ease in the new one without ever compositing two sets of board text.
export function sceneEntryOpacity(time:number,start:number,end:number,reduced=false){
  if(time<start||time>=end)return undefined;
  if(reduced||start===0)return 1;
  return smooth(unit((time-start)/.024));
}

type Track=ReturnType<typeof compileTrack>;
export function compileTrack(plan:DynamicTeaching,id:string){
  const actions=(plan.actions??[]).filter(a=>a.id===id).sort((a,b)=>a.c-b.c||a.at-b.at);
  const first=actions.find(a=>a.k==='show'||a.k==='write'||a.k==='hide');
  const hidden=plan.hidden?.includes(id)||first?.k==='show'||first?.k==='write';
  return {actions,hidden};
}

// Absolute evaluation, including backwards seeks. Translations and rotations
// accumulate, scale composes multiplicatively. Focus is temporary.
export function sampleTrack(track:Track,time:number,reduced=false){
  let opacity=track.hidden?0:1,ink=track.hidden?0:1,x=0,y=0,angle=0,scale=1,focus=0;
  for(const a of track.actions){
    const t=(time-a.c)*1000;
    if(t<a.at)break;
    const end=a.to??Math.min(1000,a.at+(a.k==='write'?230:a.k==='focus'?320:60));
    const p=end===a.at?1:unit((t-a.at)/(end-a.at));
    const eased=reduced?1:smooth(p);
    switch(a.k){
      case 'write': ink=reduced?1:p;opacity=1;break;
      case 'show': opacity=eased;ink=1;break;
      case 'hide': opacity=1-eased;break;
      case 'move': x+=a.by[0]*eased;y+=a.by[1]*eased;break;
      case 'transform':
        angle+=(typeof a.rotate==='number'?a.rotate:0)*eased;
        scale=Math.min(8,Math.max(.05,scale*(1+((a.scale??1)-1)*eased)));
        break;
      case 'focus': focus=p===1?0:reduced?1:smooth(unit(Math.min(p,1-p)*6));break;
    }
  }
  return {opacity,ink,x,y,angle,scale,focus};
}

export function timingWarnings(actions:readonly DynamicTeachingAction[]){
  const warnings=new Set<string>();
  const until=new Map<string,number>();
  for(const a of [...actions].sort((a,b)=>a.c-b.c||a.at-b.at)){
    const channel=['write','hide','show'].includes(a.k)?'visibility':a.k;
    const key=a.id+'-'+channel;
    if((until.get(key)??0)>a.c*1000+a.at)warnings.add('overlapping-actions');
    if(a.to!==undefined&&a.to-a.at<12&&!(a.c===0&&a.at===0&&a.k==='move'))warnings.add('short-action');
    until.set(key,a.c*1000+(a.to??a.at));
  }
  return [...warnings];
}

// Storage is supplied by the trusted host. No implicit model writes or external
// resolution. Revalidate both ways, and never bind imported node IDs to actions.
export function componentLibrary(storage:Pick<Storage,'getItem'|'setItem'>){
  const address=(key:string,rev:number)=>/^[a-z][a-z0-9_-]{0,23}$/.test(key)&&Number.isInteger(rev)&&rev>=1&&rev<=9999
    ?'minima.science.v1.'+key+'.'+rev:undefined;
  function validate(value:unknown){
    const drawing=readDynamicTeaching({v:1,visuals:[value]},{blocks:0,cues:0,visual:false,notes:false})?.visuals?.[0];
    if(drawing?.k==='svg')return drawing;
  }
  return {
    save(key:string,rev:number,value:Drawing){
      const name=address(key,rev),drawing=validate(value);
      if(!name||!drawing)return false;
      try{
        if(storage.getItem(name)!==null)return false;
        storage.setItem(name,JSON.stringify(drawing));
        return true;
      }catch{return false;}
    },
    get(key:string,rev:number,tone?:Extract<DrawingNode,{k:'sphere'}>['tone']):Drawing|undefined{
      const name=address(key,rev);
      if(!name)return;
      try{
        const source=storage.getItem(name);
        if(!source||source.length>6000)return;
        const drawing=validate(JSON.parse(source));
        if(!drawing||!tone)return drawing;
        return {...drawing,nodes:drawing.nodes.map(n=>n.k==='group'
          ?{...n,nodes:n.nodes.map(p=>({...p,tone}))}:{...n,tone})};
      }catch{return;}
    }
  };
}
