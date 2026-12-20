import {useLayoutEffect,useRef,type ReactNode} from 'react';
import {BookOpen,Pause,Play,RotateCcw,AudioLines} from 'lucide-react';
import type {WritingView} from './NaturalWriting';
import {MinimaMark} from './MinimaMark';

export function TeachingPlayer({view,children,onStatic,onReplay,onPause,paused,speed}:{
  view:WritingView;children:ReactNode;onStatic:()=>void;onReplay:()=>void;onPause:()=>void;paused:boolean;speed:number;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const progress=useRef<HTMLProgressElement>(null);
  const total=view.cues?.length??1;
  const status=useRef<HTMLSpanElement>(null);
  useLayoutEffect(()=>{
    const modal=dialog.current!;
    modal.showModal();
    return ()=>modal.close();
  },[]);
  useLayoutEffect(()=>{
    const paint=()=>{
      const frame=view.clock.read();
      progress.current!.value=Math.max(0,frame.cue+frame.progress);
      dialog.current!.dataset.buffering=String(frame.cue<0);
      if(status.current)status.current.textContent=frame.cue<0?'Preparing narration…':'Live';
    };
    paint();
    return view.clock.subscribe(paint);
  },[view]);
  return <dialog ref={dialog} className="mp-player" aria-label="Live teaching" onCancel={onStatic}>
    <header><div><MinimaMark/>Minima</div>
      <button type="button" onClick={onStatic}><BookOpen size={17}/>Static</button>
    </header>
    <div className="mp-player-stage">{children}</div>
    <footer>
      <button type="button" onClick={onPause}>{paused?<Play size={18}/>:<Pause size={18}/>}{paused?'Resume':'Pause'}</button>
      <button type="button" onClick={onReplay} aria-label="Replay lesson"><RotateCcw size={18}/></button>
      <progress ref={progress} max={total} aria-label="Narration passages"/>
      <span><AudioLines size={18}/> <span className="mp-player-status" ref={status} role="status">Preparing narration…</span></span>
      <span>{speed}×</span>
    </footer>
  </dialog>;
}
