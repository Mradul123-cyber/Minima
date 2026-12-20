import assert from 'node:assert/strict';
import test from 'node:test';
import {readBoardReply,PILOT_RESPONSE,pilotRequest} from '../src/core/ask-dot-board';
import {readDynamicTeaching,type Drawing,type DynamicTeaching} from '../src/core/dynamic-teaching';
import {lettering} from '../src/core/pen';
import {validTeachingPath} from '../src/core/teaching-path';
import {compileTrack,sampleTrack,timingWarnings,prepareWriting,scenesFor,componentLibrary,sceneEntryOpacity} from '../src/core/teaching-stage';

const diagram:Drawing={id:'field',k:'svg',alt:'Vector projection',nodes:[
  {id:'arrow',k:'group',nodes:[{id:'v',k:'path',d:'M10 21V72L42 59',tone:'gold'}]},
  {id:'point',k:'sphere',at:[20,21],r:5},
]};
const slots={blocks:2,cues:2,visual:false,notes:false};
const plan:DynamicTeaching={v:1,visuals:[diagram],actions:[
  {id:'arrow',k:'move',c:1,by:[25,10],at:100,to:700},
  {id:'arrow',k:'show',c:0,at:400,to:600},
  {id:'arrow',k:'transform',c:1,at:100,to:700,rotate:90,scale:2},
  {id:'arrow',k:'focus',c:1,at:110,to:660},
  {id:'arrow',k:'hide',c:1,at:900,to:980},
],scenes:[{c:0,figure:'field',blocks:[0]},{c:1,figure:'field',blocks:[]}]};
const base={title:'Component',blocks:[{type:'prose' as const,text:'Direction'},{type:'math' as const,latex:'E=0'}],
  teaching:[{say:'First idea'},{say:'Second idea'}]};
test('scene transitions have exactly one active page around every cue boundary',()=>{
  for(const reduced of [false,true]){
    for(const time of [0,1.99,1.999,2,2.001,2.012,2.024,2.5]){
      const alphas=[sceneEntryOpacity(time,0,2,reduced),sceneEntryOpacity(time,2,4,reduced)];
      assert.equal(alphas.filter(value=>value!==undefined).length,1);
      assert.equal(alphas[time<2?0:1]!==undefined,true);
    }
  }
  assert.equal(sceneEntryOpacity(2,2,4),0);
  assert.ok(Math.abs(sceneEntryOpacity(2.012,2,4)!-.5)<1e-10);
  assert.equal(sceneEntryOpacity(2,2,4,true),1);
  assert.equal(sceneEntryOpacity(4,2,4),undefined);
});
test('nested drawings and scene changes are strictly validated, with all remaining copy retained',()=>{
  assert.deepEqual(readDynamicTeaching(plan,slots),plan);
  for(const scenes of [[{c:1,blocks:[]}],[{c:0,blocks:[3]}],[{c:0,blocks:[1],figure:'missing'}],[{c:0,blocks:[]},{c:0,blocks:[]}]]){
    assert.equal(readDynamicTeaching({...plan,scenes},slots),undefined);
  }
  assert.deepEqual(scenesFor(base,plan)[1]?.blocks,[1]);
  assert.equal(prepareWriting(base,base.teaching,plan).spans.get('heading-1')?.cue,1);
  assert.equal(readDynamicTeaching({...plan,visuals:[{...diagram,nodes:[...diagram.nodes,{id:'v',k:'circle',at:[1,1],r:4}]}]},slots),undefined);
});
test('media position determines motion, opacity and focus independently of playback history',()=>{
  const track=compileTrack(plan,'arrow');
  assert.equal(sampleTrack(track,.3).opacity,0);
  assert.equal(sampleTrack(track,.5).opacity,.5);
  const mid=sampleTrack(track,1.4);
  assert.ok(Math.abs(mid.x-12.5)<1e-6&&Math.abs(mid.angle-45)<1e-6&&Math.abs(mid.scale-1.5)<1e-6);
  assert.equal(mid.focus,1);
  assert.equal(sampleTrack(track,2).opacity,0);
  assert.deepEqual(sampleTrack(track,1.4),mid);
  assert.equal(sampleTrack(track,1.4,true).angle,90);
  assert.deepEqual(timingWarnings([{id:'a',k:'show',c:0,at:50,to:100},{id:'a',k:'hide',c:0,at:90,to:95}]),['overlapping-actions','short-action']);
});
test('reject partial, malformed or extreme SVG paths, preserve genuine pen trajectories',()=>{
  for(const d of ['M0 0','M4 3L','M4 3 L1','M1,,2L3 4','M1 2a2 4 0 5 0 0 5','M0 0L99999 5','M0 0l1 1<script>','M0 0L1e8 1'])assert.equal(validTeachingPath(d),false,d);
  for(const d of ['M2 2A3 2 0 1 0 5 7','M1 4v7h12.4L2-1Z','M-1 0Q.5 14 20 24'])assert.ok(validTeachingPath(d));
  for(const text of ['O^{δ−} – H^{δ+}','I=I_0\\cos^2\\theta','AgCl ⇌ Ag^+ + Cl^-','x²+π','E=mc^2']){
    const word=lettering(text,true);
    assert.ok(word&&word.strokes.every(p=>validTeachingPath(p.d)),text);
  }
  assert.equal(lettering('\\frac{1}{2}',true),undefined);
  assert.equal(lettering('\\sqrt{x}',true),undefined);
});
test('a bad sibling and its orphaned command are isolated without discarding good art or speech',()=>{
  const bad={...diagram,nodes:[...diagram.nodes,{id:'bad',k:'path',d:'M3 4L5'}]};
  const parsed=readBoardReply(PILOT_RESPONSE+JSON.stringify({...base,d:{...plan,visuals:[bad],actions:[...plan.actions!,{id:'bad',k:'write',c:0,at:0}]}}));
  assert.ok('card' in parsed);
  assert.deepEqual(parsed.card.teaching,base.teaching);
  assert.deepEqual(parsed.card.dynamic?.visuals,[diagram]);
  assert.deepEqual(parsed.card.dynamic?.actions,plan.actions);
});
test('component revisions are immutable, validated on read, and independently adaptable',()=>{
  const data=new Map<string,string>();
  const lib=componentLibrary({getItem:k=>data.get(k)??null,setItem:(k,v)=>{data.set(k,v);}});
  assert.ok(lib.save('vector',1,diagram));
  assert.equal(lib.save('vector',1,diagram),false);
  assert.equal(lib.get('vector',2),undefined);
  assert.notDeepEqual(lib.get('vector',1,'mint'),diagram);
  assert.deepEqual(lib.get('vector',1),diagram);
  data.set([...data.keys()][0]!,JSON.stringify({...diagram,script:'ignored'}));
  assert.equal(lib.get('vector',1),undefined);
  assert.equal(lib.save('https://example.org',1,diagram),false);
});
test('one live request advertises optional drawing, preserving context and voice',()=>{
  const voice={live:true,reveal:false,language:'hinglish' as const};
  const request=pilotRequest('Help','previous',voice)!;
  const body=JSON.parse(request.split('\n')[1]!);
  assert.equal(body.context,'previous');
  assert.match(body.render,/sphere/);
  assert.deepEqual(body.teaching,voice);
  assert.ok(pilotRequest('a'.repeat(1200),'b'.repeat(330),voice)!.length<=2000);
  assert.ok(!pilotRequest('Help',undefined,{...voice,reveal:true})!.includes('render'));
});
