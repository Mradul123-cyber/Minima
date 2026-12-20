import {useLayoutEffect,useRef} from 'react';
import type {Root,Parent,Element,Text,RootContent} from 'hast';
import {inkProgress,inkTimeline} from '../core/natural-writing';
import type {InkSpan,WritingClock} from '../core/natural-writing';
import type {DynamicTeaching} from '../core/dynamic-teaching';
import {compileTrack,sampleTrack,smooth,sceneEntryOpacity} from '../core/teaching-stage';
import {checkLayout} from './teaching-checks';
import './natural-writing.css';

const classes=(node:Element)=>Array.isArray(node.properties.className)?node.properties.className:[];
const atomic=(node:Element)=>classes(node).some(k=>k==='katex'||k==='katex-display')||['svg','math','pre','code','img','table'].includes(node.tagName);
const pieces=(s:string)=>s.match(/\s+|\S+/gu)??[];
export function rehypeWriting(){
  return (tree:Root)=>{
    const walk=(parent:Parent)=>{
      parent.children=parent.children.flatMap<RootContent>(n=>{
        if(n.type==='text')return pieces(n.value).map((value):Element|Text=>/^\s/u.test(value)?{type:'text',value}:{
          type:'element',tagName:'span',properties:{dataInk:'word'},children:[{type:'text',value}],
        });
        if(n.type==='element'){
          if(atomic(n))n.properties.dataInk='atomic';
          else walk(n);
        }
        return [n];
      }) as typeof parent.children;
    };
    walk(tree);
  };
}
export function InkWords({text}:{text:string}){
  return <>{pieces(text).map((word,i)=>/^\s/u.test(word)?word:<span key={i} data-ink="word">{word}</span>)}</>;
}

export type WritingView={clock:WritingClock;spans:ReadonlyMap<string,InkSpan>;dynamic?:DynamicTeaching;cues?:readonly {highlight?:readonly string[]}[]};
const clamp=(x:number)=>Math.min(1,Math.max(0,x));
function paintWord(node:HTMLElement, progress:number, atomic:boolean){
  const state=progress<=0?'hidden':progress>=1?'dry':'wet';
  if(node.dataset.inkState!==state)node.dataset.inkState=state;
  if(state==='wet'){
    const smooth=progress*progress*(3-2*progress);
    if(atomic)node.style.setProperty('--ink-opacity',smooth.toFixed(3));
    else {
      const sweep=.7*progress+.3*smooth;
      node.style.setProperty('--ink-edge',(94-85*sweep).toFixed(2)+'%');
    }
  }
}
export function useWritingBoard(writing:WritingView|undefined, scene:number|undefined) {
  const ref=useRef<HTMLElement>(null);
  useLayoutEffect(()=>{
    const root=ref.current;
    if(!root||!writing)return;
    const reduce=window.matchMedia('(prefers-reduced-motion: reduce)');
    const lerp=(p:number,a:number,b:number)=>a===b?Number(p>=b):clamp((p-a)/(b-a));
    const groups=Array.from(root.querySelectorAll<HTMLElement>('[data-ink-target]')).map(el=>{
      const words=Array.from(el.querySelectorAll<HTMLElement>('[data-ink]')).filter(n=>!n.parentElement?.closest('[data-ink]'));
      const targets=words.length?words:[el];
      const parts=targets.map(node=>({text:node.getAttribute('data-ink')==='atomic'?'equation':node.textContent??'',atomic:node===el||node.dataset.ink==='atomic'}));
      return {el,targets,parts,windows:inkTimeline(parts)};
    });
    const marks=Array.from(root.querySelectorAll<SVGElement>('[data-writing-mark]')).map(group=>{
      const strokes=Array.from(group.querySelectorAll<SVGPathElement>('[data-stroke]'));
      const lengths=strokes.map(path=>{try{return Math.max(1,path.getTotalLength());}catch{return 1;}});
      const total=lengths.reduce((x,y)=>x+y,0)+Math.max(0,strokes.length-1)*2;
      let cursor=0;
      return {group,strokes,windows:lengths.map(len=>{const a=cursor;cursor+=len+2;return {from:a/total,to:(a+len)/total};})};
    });
    const pages=[...root.querySelectorAll<HTMLElement>('[data-page-start]')];
    const layers=[...root.querySelectorAll<HTMLElement>('[data-direction]')].map(el=>{
      const id=el.dataset.direction!;
      return {el,id,track:compileTrack(writing.dynamic??{v:1},id)};
    });
    const last=new WeakMap<HTMLElement|SVGElement,number>();
    const observer=new ResizeObserver(()=>checkLayout(root));
    observer.observe(root);
    let scheduled=0;
    const paint=()=>{
      scheduled=0;
      const {cue,progress}=writing.clock.read();
      const simple=reduce.matches||Boolean(root.closest('[data-motion=off]'));
      const time=Math.max(0,cue+progress);
      for(const el of pages){
        const a=Number(el.dataset.pageStart),b=Number(el.dataset.pageEnd);
        const alpha=sceneEntryOpacity(time,a,b,simple);
        const active=alpha!==undefined;
        const value=alpha??-1;
        if(last.get(el)===value)continue;
        last.set(el,value);
        // Repeated illustrations stay visible while the replacement text fades in.
        const keepFigure=el.dataset.keepFigure==='true';
        el.style.opacity=String(active&&keepFigure?1:alpha??0);
        el.style.setProperty('--scene-entry-opacity',String(keepFigure?alpha??0:1));
        el.style.visibility=active?'visible':'hidden';
        el.setAttribute('aria-hidden',String(!active));
      }
      for(const {el,id,track} of layers){
        const state=sampleTrack(track,time,simple);
        if(track.actions.length||track.hidden)el.style.opacity=String(state.opacity);
        const focus=state.focus>0||Boolean(writing.cues?.[cue]?.highlight?.includes(id));
        el.classList.toggle('mp-directed-focus',focus);
      }
      for(const {el,targets,parts,windows} of groups){
        const span=writing.spans.get(el.dataset.inkTarget??'');
        const id=el.dataset.inkTarget;
        const p=id==='title'||id==='heading-0'?1:inkProgress(span,cue,progress);
        const value=simple?Number(p>0):p;
        if(last.get(el)===value)continue;
        last.set(el,value);
        el.dataset.inkWait=p===0?'true':'false';
        for(let i=0;i<targets.length;i++){
          const w=windows[i]!;
          const target=targets[i]!,position=lerp(value,w.from,w.to);
          if(target!==el&&last.get(target)===position)continue;
          last.set(target,position);
          paintWord(target,position,Boolean(parts[i]?.atomic));
        }
      }
      for(const {group,strokes,windows} of marks){
        const p=inkProgress(writing.spans.get(group.dataset.writingMark??''),cue,progress);
        const value=simple?Number(p>0):p;
        if(last.get(group)===value)continue;
        last.set(group,value);
        group.style.opacity=p>0?'1':'0';
        strokes.forEach((path,i)=>{
          const w=windows[i]!;
          const v=lerp(value,w.from,w.to);
          path.style.strokeDasharray=v===1?'':'1 1';
          path.style.strokeDashoffset=String(1-(.6*v+.4*smooth(v)));
          path.style.opacity=v>0?'1':'0';
        });
      }
    };
    const enqueue=()=>{if(!scheduled)scheduled=requestAnimationFrame(paint);};
    paint();
    const off=writing.clock.subscribe(enqueue);
    reduce.addEventListener('change',enqueue);
    return ()=>{
      observer.disconnect();
      for(const el of pages){el.style.removeProperty('opacity');el.style.removeProperty('visibility');el.style.removeProperty('--scene-entry-opacity');el.removeAttribute('aria-hidden');}
      for(const {el} of layers){el.style.removeProperty('opacity');el.classList.remove('mp-directed-focus');}
      off();reduce.removeEventListener('change',enqueue);
      if(scheduled)cancelAnimationFrame(scheduled);
      for(const {el,targets} of groups){
        delete el.dataset.inkWait;
        for(const node of targets){delete node.dataset.inkState;node.style.removeProperty('--ink-edge');node.style.removeProperty('--ink-opacity');}
      }
      for(const {group,strokes} of marks){
        group.style.removeProperty('opacity');
        for(const stroke of strokes){stroke.style.removeProperty('stroke-dasharray');stroke.style.removeProperty('stroke-dashoffset');stroke.style.removeProperty('opacity');}
      }
    };
  },[writing,scene]);
  return ref;
}
