import {useId,useLayoutEffect,useRef} from 'react';
import type {Drawing,DynamicTeaching,Primitive} from '../core/dynamic-teaching';
import {lettering} from '../core/pen';
import {compileTrack,sampleTrack,smooth,unit} from '../core/teaching-stage';
import type {WritingView} from './NaturalWriting';
import {checkFigure} from './teaching-checks';

const colors={
  mint:['#c3fae6','#72cfb9','#3d9a86','#296d62','#9fe9cc'],
  ink:['#fffef0','#f6ecd2','#e3c8a2','#b39577','#ffedcc'],
  muted:['#ecf7f1','#bfd9cb','#7aa799','#527c70','#9ed2bf'],
  gold:['#fff1c9','#ffcf72','#ce8c37','#925931','#ffd67d'],
  coral:['#fff0dc','#ffb49e','#d8775f','#8a4a44','#ffc2a2']
};
function Materials({prefix}:{prefix:string}){
  return <defs>
    {Object.entries(colors).map(([key,stops])=><radialGradient id={prefix+key} key={key} cx="34%" cy="27%" r="78%">
      {stops.map((color,i)=><stop key={color} offset={[0,.5,.83,.96,1][i]} stopColor={color}/>)}
    </radialGradient>)}
    <radialGradient id={prefix+'shade'}><stop stopColor="#011711" stopOpacity=".68"/><stop offset="1" stopColor="#011711" stopOpacity="0"/></radialGradient>
    <linearGradient id={prefix+'stick'} x1="0" y1="0" x2="0" y2="1">
      <stop stopColor="#82b3a9"/><stop offset=".25" stopColor="#dcfff0"/><stop offset=".82" stopColor="#698c85"/><stop offset="1" stopColor="#446b62"/>
    </linearGradient>
    <linearGradient id={prefix+'glass'}>
      <stop stopColor="currentColor" stopOpacity=".25"/><stop offset=".09" stopColor="white" stopOpacity=".08"/>
      <stop offset=".26" stopColor="currentColor" stopOpacity=".24"/><stop offset=".8" stopColor="currentColor" stopOpacity=".08"/>
      <stop offset="1" stopColor="currentColor" stopOpacity=".32"/>
    </linearGradient>
  </defs>;
}
function Stroke({d,transform}:{d:string;transform?:string}){
  return <path data-stroke="" d={d} transform={transform} pathLength={1} fill="none" stroke="currentColor"/>;
}
function Letters({run}:{run:NonNullable<ReturnType<typeof lettering>>}){
  return <g strokeWidth={2.25} transform="skewX(-6)">{run.strokes.map(({d,x,y,angle,s},i)=>
    <Stroke key={i} d={d} transform={`translate(${x} ${y}) rotate(${angle}) scale(${s})`}/>)}</g>;
}
export function writtenEquation(latex:string,target:string){
  const run=lettering(latex,true);
  if(!run)return;
  return <svg className="mp-hand-equation" role="img" aria-label={latex} data-writing-mark={target}
    viewBox={`-5 -46 ${run.width+14} 60`} preserveAspectRatio="xMinYMid meet">
    <Letters run={run}/>
  </svg>;
}
function Annotation({n}:{n:Extract<Primitive,{k:'ink'}>}){
  if(n.strokes)return <>{n.strokes.map((d,i)=><Stroke key={i} d={d}/>)}</>;
  const r=n.r??21;
  if(n.mark==='circle')return <g transform={`rotate(-14) scale(${r/30})`} strokeWidth={Math.min(5,70/r)}>
    <Stroke d="M-4 -31C-25 -32 -35 -16 -30 0C-26 46 37 36 30 -2Q28 -34 -12 -32"/>
  </g>;
  if(n.mark){
    const dx=n.end?n.end[0]-n.at[0]:72,dy=n.end?n.end[1]-n.at[1]:0;
    const w=Math.hypot(dx,dy);
    return <g transform={`rotate(${Math.atan2(dy,dx)*180/Math.PI})`}>
      <Stroke d={`M0 0Q${w*.48} ${-w*(n.mark==='arrow'?.13:.065)} ${w} 0`}/>
      {n.mark==='arrow'&&<Stroke d={`M${w-9} -9L${w} 0L${w-12} 5`}/>}
    </g>;
  }
  const run=lettering(n.text);
  return run?<g data-label="" transform={`rotate(-4) scale(${(n.size??23)/24}) translate(${-run.width/2} 9)`}><Letters run={run}/></g>
    :<text data-label="" fill="currentColor" fontSize={n.size??20} fontStyle="italic">{n.text}</text>;
}

function Shape({n,prefix}:{n:Primitive;prefix:string}){
  const fill=(key:string)=>'url(#'+prefix+key+')';
  if(n.k==='rod'||n.k==='line'){
    const [x,y]=n.a,dx=n.b[0]-x,dy=n.b[1]-y,w=Math.hypot(dx,dy);
    const r=n.k==='rod'?n.r??5:0;
    const count=Math.max(2,Math.min(36,Math.round(w/12)));
    return <g transform={`translate(${x} ${y}) rotate(${Math.atan2(dy,dx)*180/Math.PI})`}>
      {n.k==='rod'?<rect width={w} y={-r} height={2*r} rx={r*.66} fill={fill('stick')}/>:
       n.dash?<g strokeWidth={3.2}>{Array.from({length:count},(_,i)=>
        <Stroke key={i} d={`M${i*w/count} 0h${.46*w/count}`}/>)}</g>
         :<Stroke d={'M0 0H'+w}/>}
    </g>;
  }
  if(n.k==='path')return <>{n.fill&&<path d={n.d} fill={fill('glass')} data-fill=""/>}<Stroke d={n.d}/></>;
  if(n.k==='ink')return <Annotation n={n}/>;
  if(n.k==='label')return <text data-label="" fill="currentColor" fontSize={n.size??19} fontWeight="520">{n.text}</text>;
  if(n.k==='vessel'){
    const w=n.w/2,h=n.h/2,top=h-(n.level??.7)*(n.h-12)-6;
    const wall=`M${-w} ${-h}V${h-12}Q${-w} ${h+6} 0 ${h+6}T${w} ${h-12}V${-h}`;
    return <g>
      <ellipse cy={h+7} rx={w*1.27} ry="17" fill={fill('shade')}/>
      <path d={wall} fill={fill('glass')} opacity=".54"/>
      <path d={`M${-w+3} ${top}V${h-12}Q${-w+3} ${h+2} 0 ${h+2}T${w-3} ${h-12}V${top}Z`} fill={fill('glass')}/>
      <ellipse cy={top} rx={w-3} ry={7} fill="currentColor" fillOpacity=".19" stroke="currentColor" strokeOpacity=".58"/>
      <g strokeOpacity=".66"><Stroke d={wall}/></g>
      <ellipse cy={-h} rx={w+2} ry="8" fill="none" stroke="currentColor" strokeOpacity=".75"/>
      <path d={`M${-w+10} ${12-h}V${h-22}`} stroke="#fff" opacity=".25" strokeWidth={4}/>
      {Array.from({length:5},(_,i)=><path key={i} d={`M${w-4} ${h-(i+1)*n.h/6}h${i%2?-10:-16}`} stroke="currentColor" opacity=".62" strokeWidth={1.6}/>)}
    </g>;
  }
  if(n.k==='circle')return <circle r={n.r} fill={n.fill?'currentColor':'none'} stroke="currentColor" pathLength="1" data-stroke=""/>;
  const size=Math.min(41,130/Math.max(1,n.text?.length??1));
  return <g transform={'scale('+n.r/50+')'}>
    <ellipse cy="16" rx="74" ry="55" fill={fill('shade')}/>
    <circle r="50" fill={fill(n.tone??'mint')} stroke="#def5de" strokeOpacity=".5" strokeWidth="1.2"/>
    <path d="M-35 -15Q-27 -34 -4 -36" stroke="white" strokeWidth="3.3" opacity=".34" fill="none"/>
    <path d="M-29 33Q11 66 41 18" fill="none" stroke="white" opacity=".19" strokeWidth="1.7"/>
    {n.text&&<text data-fixed-label="" fontWeight="650" fill={n.tone==='ink'||n.tone==='gold'?'#453522':'#10372e'} fontSize={size}>{n.text}</text>}
  </g>;
}

function prepareStrokes(el:Element){
  const paths=[...el.querySelectorAll<SVGGeometryElement>('[data-stroke]')];
  let total=0;
  const runs=paths.map(path=>{
    let length=1;
    try{length=Math.max(1,path.getTotalLength());}catch{/* Invalid paths are flagged during inspection. */}
    const start=total;
    total+=length+2;
    return {path,length,start};
  });
  const fills=[...el.querySelectorAll<SVGElement>('[data-fill]')];
  let last=-1;
  return (value:number)=>{
    if(value===last)return;
    last=value;
    for(const {path,start,length} of runs){
      const p=unit((value*total-start)/length);
      path.style.strokeDasharray=p===1?'':'1 1';
      path.style.strokeDashoffset=String(1-(.6*p+.4*smooth(p)));
      path.style.opacity=p?'1':'0';
    }
    for(const fill of fills)fill.style.opacity=String(value);
  };
}

export function ScienceFigure({drawing,plan,writing,end,imported=false}:{drawing:Drawing;plan:DynamicTeaching;writing?:WritingView;end:number;imported?:boolean}){
  const prefix=useId(),root=useRef<SVGSVGElement>(null);
  useLayoutEffect(()=>{
    const svg=root.current;
    if(!svg)return;
    const reduce=matchMedia('(prefers-reduced-motion: reduce)');
    const measure=()=>[...svg.querySelectorAll<SVGGElement>('[data-layer]')].flatMap(el=>{
      const track=compileTrack(plan,el.dataset.layer!);
      if(!track.actions.length&&!track.hidden)return [];
      const writingAction=track.actions.some(a=>a.k==='write');
      const strokes=writingAction&&el.querySelector('[data-stroke]')?prepareStrokes(el):undefined;
      const box=track.actions.some(a=>a.k==='transform')?el.getBBox():undefined;
      const cx=box?box.x+box.width/2:0,cy=box?box.y+box.height/2:0;
      let prev='';
      return [(time:number,simple:boolean)=>{
        const {opacity,ink,x,y,angle,scale,focus}=sampleTrack(track,time,simple);
        const state=[opacity,ink,x,y,angle,scale,focus].join('/');
        if(prev===state)return;
        prev=state;
        el.style.opacity=String(opacity*(writingAction&&!strokes?ink:1));
        el.style.filter=focus?'drop-shadow(0 0 '+(4*focus)+'px color-mix(in srgb, currentColor 58%, transparent))':'';
        el.setAttribute('transform',`translate(${x+cx} ${y+cy}) rotate(${angle}) scale(${scale}) translate(${-cx} ${-cy})`);
        strokes?.(ink);
      }];
    });
    let layers=measure();
    const render=(time:number,simple=false)=>{for(const draw of layers)draw(time,simple);};
    const paint=()=>{
      const f=writing?.clock.read();
      render(f?f.cue+f.progress:end,reduce.matches||Boolean(svg.closest('[data-motion=off]')));
    };
    let lastWidth=0;
    // Dialog children mount before showModal. A transform pivot measured
    // while hidden would be (0,0), making rotations orbit the wrong point.
    const inspect=()=>{
      if(!svg.clientWidth||lastWidth===svg.clientWidth)return;
      lastWidth=svg.clientWidth;
      layers=measure();
      checkFigure(svg,plan,render,end);
      paint();
    };
    paint();
    inspect();
    let active=true;
    if(document.fonts.status==='loading')void document.fonts.ready.then(()=>{if(active){lastWidth=0;inspect();}});
    const observer=new ResizeObserver(inspect);
    observer.observe(svg);
    const off=writing?.clock.subscribe(paint);
    reduce.addEventListener('change',paint);
    return ()=>{active=false;off?.();observer.disconnect();reduce.removeEventListener('change',paint);};
  },[plan,writing,end,drawing]);
  const draw=(n:Primitive)=><g key={n.id} data-layer={imported?undefined:n.id} data-kind={n.k}
    color={'var(--mp-'+(n.tone??(n.k==='ink'?'gold':n.k==='vessel'?'mint':'ink'))+')'}>
    <g transform={'at' in n?`translate(${n.at.join(' ')})`:undefined}><Shape n={n} prefix={prefix}/></g>
  </g>;
  return <svg ref={root} className="mp-science mp-writing-marks" role="img" aria-label={drawing.alt}
    viewBox="0 0 480 300" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.25" textAnchor="middle" dominantBaseline="central">
    <Materials prefix={prefix}/>
    <g data-layer={drawing.id}>{drawing.nodes.map(n=>n.k==='group'
      ?<g key={n.id} data-layer={imported?undefined:n.id}>{n.nodes.map(draw)}</g>:draw(n))}</g>
  </svg>;
}
