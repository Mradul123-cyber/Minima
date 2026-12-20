import Markdown from 'react-markdown';
import {useLayoutEffect,useMemo,useRef} from 'react';
import {InkWords,rehypeWriting,useWritingBoard} from './NaturalWriting';
import {ScienceFigure,writtenEquation} from './ScienceFigure';
import {scenesFor,componentLibrary} from '../core/teaching-stage';
import type {DynamicTeaching} from '../core/dynamic-teaching';
import './teaching-stage.css';
import type {WritingView} from './NaturalWriting';
import { PilotGraph } from './AskDotGraph';
import { PilotMolecule } from './AskDotMolecule';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { readBoardReply } from '../core/ask-dot-board';
import type { BoardCard } from '../core/ask-dot-board';
import 'katex/dist/katex.min.css';

import { MinimaMark } from './MinimaMark';
export { MinimaMark };

function Copy({text}: {text: string}) {
  return <Markdown skipHtml disallowedElements={['img', 'a']} unwrapDisallowed
    remarkPlugins={[remarkMath]} rehypePlugins={[[rehypeKatex, { trust: false, strict: 'ignore', maxExpand: 120, maxSize: 12 }],rehypeWriting]}>
    {text}
  </Markdown>;
}

function FitMath({latex}:{latex:string}){
  const frame=useRef<HTMLDivElement>(null), content=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const box=frame.current!, row=content.current!;
    let scale=1;
    const fit=()=>{
      if(!box.clientWidth)return;
      const natural=row.getBoundingClientRect().width/scale;
      if(!natural)return;
      const next=Math.max(.72,Math.min(1,(box.clientWidth-2)/natural));
      if(Math.abs(scale-next)>.002){scale=next;row.style.setProperty("zoom",String(scale));}
    };
    const observer=new ResizeObserver(fit);
    observer.observe(box);observer.observe(row);fit();
    return ()=>{observer.disconnect();row.style.removeProperty("zoom");};
  },[latex]);
  return <div ref={frame} className="mp-fit-math" data-ink="atomic"><div ref={content}><Copy text={'$$\n'+latex+'\n$$'}/></div></div>;
}

function Diagram({model}: {model: NonNullable<BoardCard['diagram']>}) {
  const color = (tone: string) => 'var(--mp-' + tone + ')';
  return <figure className="mp-diagram"><svg viewBox="0 0 480 300" role="img" aria-label={model.alt}>
    {model.grid && <path className="mp-grid" d="M40 30H440M40 70H440M40 110H440M40 150H440M40 190H440M40 230H440M40 270H440M40 30V270M90 30V270M140 30V270M190 30V270M240 30V270M290 30V270M340 30V270M390 30V270M440 30V270"/>}
    {model.shapes.map((s, i) => {
      const stroke = color(s.tone);
      if (s.kind === 'label') return <text key={i} x={s.at[0]} y={s.at[1]} fill={stroke}>{s.text}</text>;
      if (s.kind === 'circle') return <circle key={i} cx={s.center[0]} cy={s.center[1]} r={s.r} stroke={stroke} fill={s.filled ? stroke : 'none'}/>;
      const common = { stroke, strokeDasharray: s.dashed ? '7 6' : undefined, strokeLinecap: 'round' as const };
      return s.kind === 'line' ? <line key={i} x1={s.from[0]} y1={s.from[1]} x2={s.to[0]} y2={s.to[1]} {...common}/>
        : <path key={i} d={s.d} fill="none" {...common}/>;
    })}
  </svg>{model.caption && <figcaption>{model.caption}</figcaption>}</figure>;
}

export type BoardPresentation = { revealed?: ReadonlySet<string>; highlighted?: ReadonlySet<string>; scene?: number; writing?:WritingView };
function DirectedBoard({card,plan,writing}:{card:BoardCard;plan:DynamicTeaching;writing?:WritingView}){
  const ref=useWritingBoard(writing,undefined);
  const pages=useMemo(()=>scenesFor(card,plan),[card,plan]);
  const art=useMemo(()=>plan.visuals?.flatMap(v=>{
    if(v.k==='svg')return [{drawing:v,imported:false}];
    if(v.k==='ref')try{
      const drawing=componentLibrary(localStorage).get(v.key,v.rev,v.tone);
      if(drawing)return [{drawing:{...drawing,id:v.id,alt:v.alt},imported:true}];
    }catch{/* Storage unavailable. Keep the ordinary board. */}
    return [];
  })??[],[plan]);
  return <section ref={ref} aria-label="Minima reply" className={'mp-answer mp-directed'+(writing?' mp-writing':'')}>
    {pages.map((page,index)=>{
      const drawings=page.figure?art.filter(v=>v.drawing.id===page.figure):art;
      const end=pages[index+1]?.c??(card.teaching?.length??0)+1;
      const fallback=card.scenes?.[index]??card;
      const showBase=!drawings.length&&(fallback.diagram||fallback.interactive);
      const title=page.title??card.title,accent=page.accent??(page.title?undefined:card.accent);
      const heading=plan.scenes?'heading-'+index:'title';
      return <article key={index} data-page-start={page.c} data-page-end={end} data-layout={page.layout??'right'}
        data-keep-figure={Boolean(drawings.length&&page.figure&&page.figure===pages[index-1]?.figure&&
          (page.layout??'right')===(pages[index-1]?.layout??'right'))}
        className={'mp-lesson'+(showBase||drawings.length?' has-diagram':'')}>
        <div className="mp-script">
          <div data-direction="title" data-ink-target={heading}>
            {card.kicker&&<div className="mp-kicker"><InkWords text={card.kicker}/></div>}
            <h1><InkWords text={title}/>{accent&&<> <em><InkWords text={accent}/></em></>}</h1>
          </div>
          <div className="mp-copy">{page.blocks.map(i=>{
            const b=card.blocks[i]!,id='block-'+i;
            const pen=b.type==='math'&&!b.steps?writtenEquation(b.latex,id):undefined;
            return <div key={i} data-direction={id} data-ink-target={pen?undefined:id}
              className={b.type==='prose'&&b.text.endsWith('?')?'mp-question':''}>
              {b.type==='prose'?<Copy text={b.text}/>:<div className="mp-equation">
                {pen??(b.steps?<div className="mp-equation-steps">{b.steps.map((step,j)=>
                  <FitMath key={j} latex={step}/>)}</div>
                  :<FitMath latex={b.latex}/>)}
                {b.caption&&<em data-ink-target={pen?id:undefined}><InkWords text={b.caption}/></em>}
              </div>}
            </div>;
          })}</div>
          {index===pages.length-1&&!!card.notes?.length&&<aside className="mp-takeaway" data-direction="notes" data-ink-target="notes">
            {card.notes.map((n,i)=><div key={i}><strong><InkWords text={n.title}/></strong> <Copy text={n.text}/></div>)}
          </aside>}
        </div>
        {!!(drawings.length||showBase)&&<div className="mp-illustration" data-direction="visual">
          {drawings.map(({drawing,imported})=><ScienceFigure key={drawing.id} drawing={drawing} plan={plan}
            imported={imported} writing={writing} end={end-.00001}/>)}
          {showBase&&(fallback.interactive?.kind==='graph'?<PilotGraph model={fallback.interactive}/>:
            fallback.interactive?.kind==='molecule'?<PilotMolecule model={fallback.interactive}/>:
            fallback.diagram&&<Diagram model={fallback.diagram}/>)}
        </div>}
      </article>;
    })}
  </section>;
}

export function PilotReply({reply,presentation}: {reply: string; presentation?: BoardPresentation}) {
  const result = useMemo(()=>readBoardReply(reply),[reply]);
  const writing=presentation?.writing;
  const viewRef=useWritingBoard(writing,presentation?.scene);
  function shown(key:string) { return !presentation?.revealed || presentation.revealed.has(key); }
  function cue(key:string) { return presentation?.highlighted?.has(key) ? ' mp-voice-highlight' : ''; }
  if ('text' in result) return <section className="mp-answer" aria-label="Minima reply">
    <div className="mp-mentor"><MinimaMark/>Minima</div>
    <div className={'mp-copy'+cue('block-0')}><Copy text={result.text}/></div>
  </section>;
  const { card }=result;
  const scene = presentation?.scene === undefined ? undefined : card.scenes?.[presentation.scene];
  const visual = scene ?? (card.interactive || card.diagram ? card : card.scenes?.[0]);
  const notes=card.notes??[];
  const plan=writing?writing.dynamic:card.dynamic;
  if(plan&&(plan.scenes||plan.visuals?.some(v=>v.k!=='3d')))return <DirectedBoard card={card} plan={plan} writing={writing}/>;
  const hasVisual=Boolean(visual?.interactive||visual?.diagram);
  const keepVisual = hasVisual&&(Boolean(writing)||shown('visual'));
  return <section ref={viewRef} className={'mp-answer mp-responsive-reply'+(writing?' mp-writing':'')} aria-label="Minima reply">
    <div className="mp-mentor"><MinimaMark/>Minima</div>
    <div className={'mp-lesson'+(keepVisual?' has-diagram':'')}>
      <div>
        {(writing||shown('title')) && <div data-ink-target="title" className={'mp-cue-item'+cue('title')}>
          {card.kicker && <div className="mp-kicker"><InkWords text={card.kicker}/></div>}
          <h1><InkWords text={card.title}/>{card.accent && <> <em><InkWords text={card.accent}/></em></>}</h1></div>}
        <div className="mp-copy">{card.blocks.map((b,i) => (writing||shown('block-'+i)) && <div data-ink-target={'block-'+i} key={i} className={'mp-cue-item'+cue('block-'+i)}>
          {b.type === 'prose' ? <Copy text={b.text}/> : <div className="mp-equation">
            {b.steps ? <div className="mp-equation-steps">{b.steps.map((step,i)=><FitMath key={i} latex={step}/>)}</div>
              : (card.teaching&&writtenEquation(b.latex,'block-'+i))||<FitMath latex={b.latex}/>}
            {b.caption && <em><InkWords text={b.caption}/></em>}
          </div>}
        </div>)}</div>
      </div>
      {keepVisual && <div className={'mp-writing-visual mp-cue-item has-legacy'+cue('visual')}>
        {keepVisual && <div data-legacy-visual={shown('visual')?'shown':'hidden'} key={presentation?.scene ?? -1}>
          {visual?.interactive?.kind === 'graph' ? <PilotGraph model={visual.interactive}/>
          : visual?.interactive?.kind === 'molecule' ? <PilotMolecule model={visual.interactive}/>
          : visual?.diagram && <Diagram model={visual.diagram}/>}
        </div>}
      </div>}
    </div>
    {!!notes.length && (writing||shown('notes')) && <div data-ink-target="notes" className={'mp-notes mp-cue-item'+cue('notes')}>
      {notes.map((n,i) => <section key={i} data-tone={n.tone}><div>
        <div className="mp-kicker"><InkWords text={n.title}/></div><Copy text={n.text}/>
      </div></section>)}
    </div>}
  </section>;
}
