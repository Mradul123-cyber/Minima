import assert from 'node:assert/strict';
import test from 'node:test';
import {PILOT_RESPONSE, readBoardReply, teachingBoardInstructions} from '../src/core/ask-dot-board';
import {planBoardNarration} from '../src/core/pilot-narration';
import {cloudflarePayload} from '../src/desktop/cloudflare-reasoning';

const board={title:'Hydrogen bonding',blocks:[{type:'prose',text:'An attraction involving a partially positive hydrogen.'}],
  diagram:{alt:'Hydrogen bond',shapes:[{kind:'line',from:[10,10],to:[20,20],tone:'mint'}]}};
const wire=(teaching:unknown)=>PILOT_RESPONSE+JSON.stringify({...board,teaching});

test('recovers a single valid reveal reference and plays authored teaching, not board text',()=>{
  const issues: unknown[]=[];
  const result=planBoardNarration(wire([{say:'पानी में oxygen का असर देखो।',reveal:'block-0'},
    {say:'अब ये dotted line देखो।',reveal:'visual'}]),e=>issues.push(e));
  assert.equal(result.mode,'teaching');
  assert.deepEqual(result.cues.map(cue=>cue.reveal),[['block-0'],['visual']]);
  assert.equal(result.cues[0]?.say,'पानी में oxygen का असर देखो।');
  assert.deepEqual(issues,[]);
});
test('normalization does not allow unknown targets and reports only safe diagnostic fields',()=>{
  const issues: unknown[]=[];
  const payload=wire([{say:'Do not log this narration.',reveal:'unknown.private.target','secret-field':7}]);
  const result=planBoardNarration(payload,e=>issues.push(e));
  assert.equal(result.mode,'fallback');
  assert.equal(result.cues[0]?.say,'Hydrogen bonding');
  assert.deepEqual(readBoardReply(payload),{card:board});
  const log=JSON.stringify(issues);
  assert.match(log,/teaching\.0\.reveal/);
  assert.doesNotMatch(log,/Do not log|unknown\.private|secret-field/);
});
test('valid Dot-style teaching arrays are not changed, and plain board replies are labeled fallback',()=>{
  const teaching=[{say:'पानी में oxygen का असर देखो।',reveal:['title','block-0'],highlight:['block-0']}];
  assert.deepEqual(readBoardReply(wire(teaching)),{card:{...board,teaching}});
  assert.equal(planBoardNarration(PILOT_RESPONSE+JSON.stringify(board)).mode,'fallback');
});
test('Cloudflare sends the shared English board and Hinglish narration contract in one Responses payload',()=>{
  const voice={live:true,reveal:false,language:'hinglish'} as const;
  const payload=cloudflarePayload({question:'Help me learn this',history:[],useMemory:false,voice},voice);
  const instructions=payload.input[0]?.content??'';
  assert.ok(instructions.includes(teachingBoardInstructions));
  assert.match(instructions,/board text in English/);
  assert.match(instructions,/all of say in Devanagari.*transliterating English terms by sound without translating/);
  assert.match(instructions,/"reveal":\["title","block-0"\]/);
  assert.match(instructions,/Speak equations.*in words/);
  assert.match(instructions,/not one cue per board block/);
  assert.match(instructions,/A cue reveals at its start/);
  assert.equal(JSON.parse(payload.input[1]?.content??'{}').teaching.language,'hinglish');
  assert.equal(payload.stream,false);
});

test('out-of-format visual IDs in one cue do not discard the voice plan or the other reveals',()=>{
  const issues: unknown[]=[];
  const authored=[
    {say:'पानी में ऑक्सीजन देखो।',reveal:['title','block-0']},
    {say:'अब दूसरा मॉलीक्यूल देखो।',reveal:['visual','figure-1'],highlight:['picture','block-0']},
  ];
  const result=planBoardNarration(wire(authored),d=>issues.push(d));
  assert.equal(result.mode,'teaching');
  assert.equal(result.cues.length,2);
  assert.deepEqual(result.cues[1]?.reveal,['visual']);
  assert.deepEqual(result.cues[1]?.highlight,['block-0']);
  assert.deepEqual(issues,[[{path:'teaching.1.reveal.1',code:'ignored_target'},{path:'teaching.1.highlight.0',code:'ignored_target'}]]);
  assert.doesNotMatch(JSON.stringify(issues),/figure-1|picture/);
});

test('an overlong optional kicker does not hide the board or diagram or force read-aloud',()=>{
  const reply=PILOT_RESPONSE+JSON.stringify({...board,kicker:'An important intermolecular force in chemistry',
    teaching:[{say:'Notice what the dotted line connects.',reveal:['diagram'],highlight:['diagram']}]});
  assert.deepEqual(readBoardReply(reply),{card:{...board,kicker:undefined,
    teaching:[{say:'Notice what the dotted line connects.',reveal:['visual'],highlight:['visual']}]}});
  assert.equal(planBoardNarration(reply).mode,'teaching');
});
