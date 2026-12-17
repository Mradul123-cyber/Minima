import Markdown from 'react-markdown';
import { PilotGraph } from './AskDotGraph';
import { PilotMolecule } from './AskDotMolecule';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { readBoardReply } from '../core/ask-dot-board';
import type { BoardCard } from '../core/ask-dot-board';
import 'katex/dist/katex.min.css';

export function MinimaMark() {
  return <svg viewBox="0 0 35 26" className="mp-mark" aria-hidden="true">
    <path d="M2 22C6 16 9 6 11 4C12 3 10 13 10 20C10 23 12 19 14 16L23 3C24 2 21 10 20 17C18 28 27 18 32 13" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M29 4l1.5 3.5L34 9l-3.5 1.3L29 14l-1.3-3.7L24 9l3.7-1.5Z" fill="currentColor"/>
  </svg>;
}

function Copy({text}: {text: string}) {
  return <Markdown skipHtml disallowedElements={['img', 'a']} unwrapDisallowed
    remarkPlugins={[remarkMath]} rehypePlugins={[[rehypeKatex, { trust: false, strict: 'ignore', maxExpand: 120, maxSize: 12 }]]}>
    {text}
  </Markdown>;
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

export type BoardPresentation = { revealed?: ReadonlySet<string>; highlighted?: ReadonlySet<string>; scene?: number };
export function PilotReply({reply,presentation}: {reply: string; presentation?: BoardPresentation}) {
  const result = readBoardReply(reply);
  function shown(key:string) { return !presentation?.revealed || presentation.revealed.has(key); }
  function cue(key:string) { return presentation?.highlighted?.has(key) ? ' mp-voice-highlight' : ''; }
  if ('text' in result) return <section className="mp-answer" aria-label="Minima reply">
    <div className="mp-mentor"><MinimaMark/>Minima</div>
    <div className={'mp-copy'+cue('block-0')}><Copy text={result.text}/></div>
  </section>;
  const { card }=result;
  const scene = presentation?.scene === undefined ? undefined : card.scenes?.[presentation.scene];
  const visual = scene ?? (card.interactive || card.diagram ? card : card.scenes?.[0]);
  const showVisual = shown('visual') && Boolean(visual?.interactive || visual?.diagram);
  return <section className="mp-answer" aria-label="Minima reply">
    <div className="mp-mentor"><MinimaMark/>Minima</div>
    <div className={'mp-lesson' + (showVisual ? ' has-diagram' : '')}>
      <div>
        {shown('title') && <div className={'mp-cue-item'+cue('title')}>{card.kicker && <div className="mp-kicker">{card.kicker}</div>}
          <h1>{card.title}{card.accent && <> <em>{card.accent}</em></>}</h1></div>}
        <div className="mp-copy">{card.blocks.map((b,i) => shown('block-'+i) && <div key={i} className={'mp-cue-item'+cue('block-'+i)}>
          {b.type === 'prose' ? <Copy text={b.text}/> : <div className="mp-equation">
            <Copy text={'$$\n' + b.latex + '\n$$'}/>{b.caption && <em>{b.caption}</em>}
          </div>}
        </div>)}</div>
      </div>
      {showVisual && <div className={'mp-cue-item'+cue('visual')} key={presentation?.scene ?? -1}>
        {visual?.interactive?.kind === 'graph' ? <PilotGraph model={visual.interactive}/>
          : visual?.interactive?.kind === 'molecule' ? <PilotMolecule model={visual.interactive}/>
          : visual?.diagram && <Diagram model={visual.diagram}/>}
      </div>}
    </div>
    {!!card.notes?.length && shown('notes') && <div className={'mp-notes mp-cue-item'+cue('notes')}>
      {card.notes.map((n,i) => <section key={i} data-tone={n.tone}><div>
        <div className="mp-kicker">{n.title}</div><Copy text={n.text}/>
      </div></section>)}
    </div>}
  </section>;
}