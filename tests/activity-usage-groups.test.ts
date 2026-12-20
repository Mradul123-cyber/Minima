import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupActivityUsage, topDistractingUsage, type UsageSegment } from '../src/core/activity-usage-groups';
const row=(kind:UsageSegment['kind'],target:string,startAt:number,endAt:number,rest:Partial<UsageSegment>={}):UsageSegment=>
  ({date:'2026-12-18',kind,target,startAt,endAt,classification:'neutral',...rest});

test('exact ChatGPT aliases combine app and website without swallowing lookalikes',()=>{
  const groups=groupActivityUsage([
    row('app','chatgpt.exe',1,11,{appKey:'chatgpt'}),row('site','www.chatgpt.com',11,21),
    row('site','chat.openai.com',21,31),row('site','chatgpt.com',31,41),
    row('site','chatgpt.com.example.org',41,51),
  ]);
  assert.equal(groups.length,2);
  assert.equal(groups[0]?.name,'ChatGPT');
  assert.equal(groups[0]?.durationMs,40);
  assert.equal(groups[0]?.sources.find(s=>s.target==='chatgpt.com')?.durationMs,20);
  assert.equal(groups[0]?.sources.find(s=>s.kind==='app')?.appKey,'chatgpt');
});

test('top three use distracting time across grouped sources, not the busiest twelve',()=>{
  let t=0;
  const interval=(kind:UsageSegment['kind'],target:string,minutes:number,classification:UsageSegment['classification'])=>{
    const start=t;t+=minutes;return row(kind,target,start,t,{classification});
  };
  const groups=groupActivityUsage([
    ...Array.from({length:13},(_,i)=>interval('site','study'+i+'.example',90,'productive')),
    {...interval('app','discord.exe',4,'distracting'),appKey:'discord',catalogId:'discord'},interval('site','discord.com',5,'distracting'),
    interval('site','youtube.com',8,'distracting'),interval('site','reddit.com',7,'distracting'),
    interval('app','spotify.exe',2,'distracting'),
  ]);
  assert.deepEqual(topDistractingUsage(groups.slice(0,12)),[]);
  assert.deepEqual(topDistractingUsage(groups).map(({name,distractingMs,sources})=>[name,distractingMs,sources.length]),
    [['Discord',9,2],['YouTube',8,1],['Reddit',7,1]]);
});

test('labels do not alias distinct apps; legacy can match only a unique nonshared basename',()=>{
  const groups=groupActivityUsage([
    row('app','electron.exe',0,10),row('app','electron.exe',10,20,{appKey:'first',appLabel:'Same'}),
    row('app','electron.exe',20,30,{appKey:'second',appLabel:'Same'}),
    row('app','learn.exe',30,40,{appKey:'learn',appLabel:'School'}),row('app','learn.exe',40,50),
    row('app','work.exe',50,60,{appKey:'work1'}),row('app','work.exe',60,70,{appKey:'work2'}),row('app','work.exe',70,80),
  ]);
  assert.equal(groups.length,7);
  assert.equal(groups[0]?.name,'School');
  assert.equal(groups[0]?.durationMs,20);
  assert.equal(groups[0]?.sources.length,1);
  assert.equal(groups[0]?.sources[0]?.appKey,'learn');
  assert.equal(groups.filter(g=>g.name==='Same').length,2);
});

test('overlaps are attributed once, stable across input order and consistent with source sums',()=>{
  const rows=[
    row('app','chatgpt.exe',0,10,{classification:'distracting'}),row('site','chatgpt.com',0,6,{classification:'productive'}),
    row('site','chat.openai.com',2,12,{classification:'uncertain'}),row('app','notepad.exe',5,15),
    row('app','bad.exe',100,99),
  ];
  const groups=groupActivityUsage(rows);
  assert.deepEqual(groups,groupActivityUsage([...rows].reverse()));
  assert.equal(groups.reduce((n,g)=>n+g.durationMs,0),15);
  assert.equal(groups[0]?.productiveMs,6);
  assert.equal(groups[0]?.distractingMs,4);
  assert.equal(groups[0]?.uncertainMs,2);
  for (const g of groups) assert.equal(g.durationMs,g.sources.reduce((n,s)=>n+s.durationMs,0));
});
