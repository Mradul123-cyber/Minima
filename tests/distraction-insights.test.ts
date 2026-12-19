import assert from 'node:assert/strict';
import {test} from 'node:test';
import {summarizeDistractions,type DistractionSegment} from '../src/core/distraction-insights';

const minute=60_000;
const base=Date.parse('2026-12-18T09:00:00Z');
const row=(start:number,end:number,resource:Partial<DistractionSegment>={}):DistractionSegment=>({
  date:'2026-12-18',kind:'site',target:'example.edu',startAt:base+start*minute,endAt:base+end*minute,...resource,
});

function withZone(zone:string,fn:()=>void){
  const current=process.env.TZ;
  try{process.env.TZ=zone;fn();}
  finally{if(current===undefined)delete process.env.TZ;else process.env.TZ=current;}
}

test('empty, inverted or implausible durations do not produce distractions',()=>{
  assert.deepEqual(summarizeDistractions([row(0,0),row(5,4),row(0,NaN),row(0,7*24*60)]),
    {totalMs:0,timesDistracted:0,longestMs:0});
});

test('adjacent and overlapping intervals stay one run across platforms; gaps reset',()=>withZone('UTC',()=>{
  const app={kind:'app' as const,target:'electron.exe',appKey:'app-one',appLabel:'One'};
  const segments=[row(50,63,app),row(17,22,app),row(2,10,app),row(0,4),row(10,14,app)];
  assert.deepEqual(summarizeDistractions(segments),{
    totalMs:32*minute,timesDistracted:3,longestMs:14*minute,
    mostDistracting:app,peakHour:9,
  });
  assert.equal(segments[0]?.startAt,base+50*minute,'Input order must not be changed');
}));

test('duplicate rows count once per resource and distinct app keys are not combined',()=>withZone('UTC',()=>{
  const appOne={kind:'app' as const,target:'electron.exe',appKey:'first',appLabel:'First'};
  const appTwo={...appOne,appKey:'second',appLabel:'Second'};
  const segments=[row(0,6,appOne),row(0,6,appOne),row(1,10,appTwo)];
  const data=summarizeDistractions(segments);
  assert.equal(data.totalMs,10*minute);
  assert.equal(data.timesDistracted,1);
  assert.deepEqual(data.mostDistracting,appTwo);
}));

test('local midnight boundaries do not split a continuous run and equal peak hours choose the earlier one',()=>withZone('Asia/Kathmandu',()=>{
  const midnight=Date.parse('2026-12-19T00:00:00+05:45');
  const segments=[row(0,0,{startAt:midnight-3*minute,endAt:midnight}),
    row(0,0,{date:'2026-12-19',startAt:midnight,endAt:midnight+3*minute})];
  assert.deepEqual(summarizeDistractions(segments),{
    totalMs:6*minute,timesDistracted:1,longestMs:6*minute,
    mostDistracting:{kind:'site',target:'example.edu'},peakHour:0,
  });
}));

test('splits peak at a real local hour in a 45-minute offset timezone',()=>withZone('Asia/Kathmandu',()=>{
  const anchor=Date.parse('2026-12-18T09:55:00+05:45');
  const segment=row(0,0,{startAt:anchor,endAt:anchor+12*minute});
  assert.equal(summarizeDistractions([segment]).peakHour,10);
}));

test('elapsed time and both occurrences of a repeated hour survive a DST fallback',()=>withZone('America/New_York',()=>{
  const startAt=Date.parse('2026-11-01T01:40:00-04:00');
  const endAt=Date.parse('2026-11-01T02:05:00-05:00');
  const summary=summarizeDistractions([row(0,0,{startAt,endAt})]);
  assert.equal(summary.totalMs,85*minute);
  assert.equal(summary.peakHour,1);
}));
