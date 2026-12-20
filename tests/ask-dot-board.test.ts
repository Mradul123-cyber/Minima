import assert from 'node:assert/strict';
import test from 'node:test';
import { pilotRequest, PILOT_RESPONSE, readBoardReply } from '../src/core/ask-dot-board';

const model = {title: 'Derivative', blocks: [{type: 'math', latex: "f'(a)=0"}, {type: 'prose', text: 'A smooth extremum.'}],
  diagram: {alt: 'Curve and tangent', shapes: [{kind:'path',d:'M0 1Q20 200 300 5',tone:'mint'}]}};
test('board questions retain only a bounded context excerpt and exact question', () => {
  const request = pilotRequest('Check 0 < a & b > 0', 'x'.repeat(999));
  assert.ok(request?.startsWith('MINIMA_BOARD_REQUEST_V1'));
  const value = JSON.parse(request?.split('\n').at(-1) ?? '');
  assert.equal(value.question, 'Check 0 < a & b > 0');
  assert.equal(value.context.length, 330);
  assert.equal(pilotRequest('x'.repeat(1251)), undefined);
});
test('recognizes validated board JSON and leaves non-board replies as plain content', () => {
  assert.deepEqual(readBoardReply(PILOT_RESPONSE+JSON.stringify(model)), {card:model});
  assert.deepEqual(readBoardReply('ordinary &amp; plain'), {text:'ordinary & plain'});
});
test('rejects remote SVG, unsafe paths and arbitrary properties, preserving only prose', () => {
  for (const shape of [{kind:'script',text:'bad'}, {kind:'path',d:'M0 0<img>',tone:'mint'},
    {kind:'line',from:[0,0],to:[9000,15], tone:'ink'}, {kind:'path',d:'M0 1Z',tone:'mint', onload:'bad'}]) {
    assert.deepEqual(readBoardReply(PILOT_RESPONSE + JSON.stringify({...model,diagram:{alt:'no',shapes:[shape]}})), {text:'A smooth extremum.'});
  }
  assert.match('text' in readBoardReply(PILOT_RESPONSE + '!') ? 'text' : '', /text/);
});
test('recognizes Slack normalized single-line fences without treating ordinary code as board data', () => {
  const fence = String.fromCharCode(96).repeat(3);
  const wire = PILOT_RESPONSE.trimEnd() + ' ' + JSON.stringify(model);
  assert.deepEqual(readBoardReply(fence+' '+wire+' '+fence), {card:model});
  assert.deepEqual(readBoardReply(fence+'json\n'+PILOT_RESPONSE+JSON.stringify(model)+'\n'+fence), {card:model});
  assert.deepEqual(readBoardReply(fence+' marked text '+fence), {text:fence+' marked text '+fence});
  assert.deepEqual(readBoardReply(PILOT_RESPONSE.trimEnd()+'OTHER {}'), {text:PILOT_RESPONSE.trimEnd()+'OTHER {}'});
});

test('accepts bounded graph and molecule requests as data, not executable code', () => {
  const graph = { kind:'graph', alt:'Parabola', coefficients:[0,0,1], domain:[-2,2], cursor:1, showTangent:true };
  const molecule = {kind:'molecule',alt:'Metal and ligand',atoms:[{label:'Co',at:[0,0,0],tone:'gold'},{label:'Cl',at:[0,0,2]}],bonds:[[0,1]]};
  for (const interactive of [graph, molecule]) assert.deepEqual(readBoardReply(PILOT_RESPONSE+JSON.stringify({...model,interactive})), {card:{...model,interactive}});
  for (const interactive of [
    {...graph,domain:[2,-2]}, {...graph,cursor:4}, {...graph,onload:'code'}, {...graph,coefficients:[0,0,0,0,0,1]},
    {...molecule,bonds:[[0,2]]}, {...molecule,bonds:[[0,1],[1,0]]}, {...molecule,bonds:[[1,1]]},
    {...molecule,atoms:[{label:'Co',at:[0,0,0]},{label:'Cl',at:[0,0,0]}]},
    {kind:'runtime',javascript:'ignored'},
  ]) assert.deepEqual(readBoardReply(PILOT_RESPONSE+JSON.stringify({...model,interactive})), {card:model});
});

test('accepts bounded teaching cues and preserves the visual answer when a cue is invalid', () => {
  const teaching = [{say:'Listen to the explanation.',reveal:['block-0'],highlight:['block-0'],scene:0}];
  const scenes = [{diagram:model.diagram}];
  assert.deepEqual(readBoardReply(PILOT_RESPONSE + JSON.stringify({...model,teaching,scenes})), {card:{...model,teaching,scenes}});
  for (const bad of [
    [{say:'Never execute code.',reveal:{target:'window.location'}}],
    [{say:'Never advance unbounded.',scene:999}],
    [{say:'No scripts.',script:'javascript'}],
  ]) assert.deepEqual(readBoardReply(PILOT_RESPONSE + JSON.stringify({...model,teaching:bad})),{card:model});
});
test('recovers a missing typed-block brace, a separate cue array and an omitted note tone together', () => {
  const raw=PILOT_RESPONSE+[
    '{"title":"Hydrogen bonding","blocks":[{"type":"prose","text":"An attraction."},"type":"math","latex":"D-H"}],',
    '"notes":[{"title":"Remember","text":"Find the acceptor."}]}',
  ].join('')+'\n[{"say":"एक attraction देखो।","reveal":["block-0"]},{"say":"अब notation देखो।","reveal":["block-1"]}]';
  assert.deepEqual(readBoardReply(raw),{card:{
    title:'Hydrogen bonding',blocks:[{type:'prose',text:'An attraction.'},{type:'math',latex:'D-H'}],
    notes:[{title:'Remember',text:'Find the acceptor.',tone:'mint'}],
    teaching:[{say:'एक attraction देखो।',reveal:['block-0']},{say:'अब notation देखो।',reveal:['block-1']}],
  }});
});

test('recovery still rejects unsafe artwork and rejects unusable appended narration', () => {
  const raw=PILOT_RESPONSE+'{"title":"Hydrogen bonding","blocks":[{"type":"prose","text":"Safe statement."}]}';
  const issues:unknown[]=[];
  assert.deepEqual(readBoardReply(raw+'\n[{"say":"Not a valid cue.","reveal":"document.body"}]',v=>issues.push(v)),{
    card:{title:'Hydrogen bonding',blocks:[{type:'prose',text:'Safe statement.'}]},
  });
  assert.equal(issues.length,1);
  const bad=PILOT_RESPONSE+'{"title":"Example","blocks":[{"type":"prose","text":"Safe statement."}],"diagram":{"alt":"No","shapes":[{"kind":"script","text":"unsafe"}]}}\n[{"say":"Safe source."}]';
  assert.deepEqual(readBoardReply(bad),{text:'Safe statement.'});
});

test('permits extra JSON indentation but still enforces raw and compact board limits', () => {
  const pretty=PILOT_RESPONSE + JSON.stringify(model,null,100).replaceAll('          ',' '.repeat(160));
  assert.ok(pretty.length>4000 && pretty.length<16000);
  assert.deepEqual(readBoardReply(pretty),{card:model});
  const large=PILOT_RESPONSE+JSON.stringify({...model,blocks:Array.from({length:6},()=>({type:'prose',text:'x'.repeat(800)}))});
  assert.match((readBoardReply(large) as {text:string}).text,/exceeded the size limit/);
  assert.match((readBoardReply(PILOT_RESPONSE+' '.repeat(16001)+JSON.stringify(model)) as {text:string}).text,/exceeded the size limit/);
});
