import assert from 'node:assert/strict';
import test from 'node:test';
import {PILOT_RESPONSE, readBoardReply} from '../src/core/ask-dot-board';
import {planBoardNarration} from '../src/core/pilot-narration';
import {teachingCueActions} from '../src/core/dynamic-teaching';

const base={title:'Field lines',blocks:[{type:'prose',text:'Compare the two directions.'},{type:'math',latex:'F=ma'}],
  teaching:[{say:'Watch the arrow before the equation.'},{say:'Now relate force and acceleration.'}]};
const dynamic={v:1,hidden:['arrow','block-1'],visuals:[
  {id:'panel',k:'svg',alt:'An arrow beside a handwritten label.',nodes:[
    {id:'arrow',k:'line',a:[10,10],b:[80,10]},
    {id:'note',k:'ink',at:[10,20],text:'Compare',strokes:['M0 0L1 2']},
  ]},
  {id:'space',k:'3d',alt:'A point in space.',nodes:[{id:'point',k:'sphere',at:[1,2,3],r:1}]},
  {id:'ref1',k:'ref',alt:'Optional reference asset.',key:'field-guide',rev:1},
],actions:[
  {id:'arrow',k:'show',c:0,at:200},{id:'note',k:'write',c:0,at:500,to:900},
  {id:'block-1',k:'write',c:1,at:0,to:400},{id:'point',k:'transform',c:1,at:400,to:800,rotate:[10,20,0]},
  {id:'arrow',k:'move',c:1,at:800,by:[20,10]},{id:'arrow',k:'focus',c:1,at:900}
]};
const wire=(d:unknown)=>PILOT_RESPONSE+JSON.stringify({...base,d});
test('portable dynamic instructions survive the board and narration entry points',()=>{
  const parsed=readBoardReply(wire(dynamic));
  assert.ok('card' in parsed);
  assert.deepEqual(parsed.card.dynamic,dynamic);
  const audio=planBoardNarration(wire(dynamic));
  assert.equal(audio.mode,'teaching');
  assert.deepEqual(audio.dynamic,dynamic);
  assert.deepEqual(audio.cues.map(c=>c.say),base.teaching.map(c=>c.say));
  assert.deepEqual(teachingCueActions(parsed.card.dynamic!,0,8000).map(a=>[a.startMs,a.endMs]),[[1600,1600],[4000,7200]]);
  assert.deepEqual(teachingCueActions(parsed.card.dynamic!,0,4000).map(a=>[a.startMs,a.endMs]),[[800,800],[2000,3600]]);
  assert.deepEqual(teachingCueActions(parsed.card.dynamic!,0,Number.NaN),[]);
});
test('rejects executable markup, wrong dimensions, missing targets, bad timing, unknown versions and reserved ID collisions',()=>{
  for(const bad of [
    {...dynamic,v:2}, {...dynamic,actions:[{id:'missing',k:'show',c:0,at:0}]},
    {...dynamic,actions:[{id:'arrow',k:'show',c:2,at:0}]},
    {...dynamic,actions:[{id:'arrow',k:'show',c:0,at:800,to:500}]},
    {...dynamic,actions:[{id:'arrow',k:'move',c:0,at:0,by:[1,2,3]}]},
    {...dynamic,actions:[{id:'point',k:'transform',c:0,at:0,rotate:12}]},
    {...dynamic,visuals:[{...dynamic.visuals[0],id:'block-4'}]},
    {...dynamic,visuals:[{...dynamic.visuals[0],nodes:[{id:'x',k:'path',d:'M0 0<script>'}]}]},
    {...dynamic,visuals:[{...dynamic.visuals[1],url:'https://example.org/model.glb'}]},
    {...dynamic,visuals:[{...dynamic.visuals[0],alt:'x'.repeat(4500)}]},
  ]){
    assert.deepEqual(readBoardReply(wire(bad)),readBoardReply(PILOT_RESPONSE+JSON.stringify(base)));
    assert.equal(planBoardNarration(wire(bad)).mode,'teaching');
  }
});
test('invalid narration never shifts dynamic action timing to a different passage',()=>{
  const contaminated=PILOT_RESPONSE+JSON.stringify({...base,teaching:[{say:'Valid words'},{say:'\x60hidden\x60'}],d:dynamic});
  const plan=planBoardNarration(contaminated);
  assert.equal(plan.mode,'teaching');
  assert.equal(plan.cues.length,1);
  assert.equal(plan.dynamic,undefined);
});
