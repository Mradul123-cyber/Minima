import assert from 'node:assert/strict';
import test from 'node:test';
import {buildWritingPlan,createWritingClock,inkProgress,inkTimeline,inkWeight} from '../src/core/natural-writing';
import {readBoardReply,PILOT_RESPONSE} from '../src/core/ask-dot-board';

test('writing follows cue references, fills unmapped slots and respects authored windows',()=>{
  const spans=buildWritingPlan(['title','block-0','block-1','notes'],[
    {say:'First',reveal:['block-0']},{say:'Next',reveal:['block-1']},{say:'Finish'},
  ],{v:1,actions:[{id:'block-1',k:'write',c:1,at:200,to:600}]});
  assert.equal(spans.get('title')?.cue,0);
  assert.equal(spans.get('block-0')?.cue,0);
  assert.deepEqual(spans.get('block-1'),{cue:1,from:.2,to:.6});
  assert.equal(spans.get('notes')?.cue,2);
  assert.equal(inkProgress(spans.get('block-1'),0,1),0);
  assert.ok(Math.abs(inkProgress(spans.get('block-1'),1,.4)-.5)<1e-9);
  assert.equal(inkProgress(spans.get('block-1'),2,0),1);
});
test('ink timing has punctuation pauses and complete equation units, not character steps',()=>{
  assert.ok(inkWeight('really.').pause>inkWeight('really').pause);
  assert.ok(inkWeight('wide').stroke>inkWeight('ill').stroke);
  const values=inkTimeline([{text:'Think:'},{text:'equation',atomic:true},{text:'then'}]);
  assert.equal(values[0]?.from,0);
  assert.ok(values[1]!.from>values[0]!.to&&values[2]!.from>values[1]!.to);
  assert.equal(values.at(-1)!.to,1);
});
test('buffering, duration refinement and replay do not move the current ink backward',()=>{
  const clock=createWritingClock();const positions:ReturnType<typeof clock.read>[]=[];
  const off=clock.subscribe(()=>positions.push(clock.read()));
  clock.publish(0,.2);clock.publish(0,.2);clock.publish(0,.18);
  clock.publish(0,.8);clock.publish(1,.05);off();clock.publish(1,.7);
  assert.deepEqual(positions,[{cue:0,progress:.2},{cue:0,progress:.8},{cue:1,progress:.05}]);
  assert.deepEqual(createWritingClock().read(),{cue:-1,progress:0});
});
test('complete derivation rows and safe handwriting marks stay on the validated board',()=>{
  const reply=PILOT_RESPONSE+JSON.stringify({title:'Derive',blocks:[{type:'math',latex:'x=2',steps:['2x=4','x=2']}],
    d:{v:1,visuals:[{id:'canvas',k:'svg',alt:'Arrow annotation',nodes:[{id:'arrow',k:'ink',at:[30,30],text:'direction',mark:'arrow'}]}]}});
  const parsed=readBoardReply(reply);
  assert.ok('card' in parsed&&parsed.card.blocks[0]?.type==='math');
  assert.deepEqual(parsed.card.blocks[0].steps,['2x=4','x=2']);
  assert.equal(parsed.card.dynamic?.visuals?.[0]?.k,'svg');
});