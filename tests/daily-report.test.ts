
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {createDailyReports,dailyReportPrompt,normalizeReportReply,reportSchedule} from '../src/desktop/daily-report';

const when=(day:number,hour:number,minutes=0)=>new Date(2026,11,day,hour,minutes).getTime();
const activity={observedMinutes:12,productiveMinutes:9,distractingMinutes:2,uncertainMinutes:1};
const reply='MINIMA_BOARD_V1\n'+JSON.stringify({title:'A useful study day',blocks:[{type:'prose',text:'About nine productive minutes were recorded.'}]});

test('report schedule uses the most recent local slot and its preceding calendar day',()=>{
  const before=reportSchedule(when(18,6,59),7), due=reportSchedule(when(18,7),7);
  assert.equal(before.report.date,'2026-12-16');
  assert.equal(before.next,when(18,7));
  assert.equal(due.report.date,'2026-12-17');
  assert.equal(due.report.start,when(17,0));
  assert.equal(due.report.end,when(18,0));
  assert.equal(due.next,when(19,7));
  assert.equal(reportSchedule(when(18,13),13).report.date,'2026-12-17');
  assert.equal(reportSchedule(when(18,5),5).report.date,'2026-12-17');
});

test('honors consent and hourly slots, catches up after close, survives restart, and isolates owners',async()=>{
  const temp=tmpdir(),dir=mkdtempSync(join(temp,'minima-report-core-')),path=join(dir,'daily.sqlite');
  let clock=when(17,15),owner='owner-A',sent:string[]=[],slices:Array<[string,string,number,number]>=[];
  let connected=true;
  const options={
    path,now:()=>clock,owner:()=>owner,
    load:(owner:string,date:string,start:number,end:number)=>{slices.push([owner,date,start,end]);return {activity,updates:[]};},
    canGenerate:()=>connected,
    async connection(){if(!connected)return;return {owner,isCurrent:()=>true,async verify(){},async send(prompt:string){sent.push(prompt);return reply;}};},
  };
  let reports=createDailyReports(options);
  try{
    await reports.kick();assert.equal(slices.length,0);
    assert.equal(reports.snapshot().enabled,false);
    assert.equal(reports.snapshot().hour,7);
    for(const hour of [4,14,5.5,'7',null])assert.throws(()=>reports.setHour(hour));
    reports.setHour(9);reports.setEnabled(true);
    await reports.kick();
    assert.equal(sent.length,1);
    assert.equal(reports.snapshot().selected?.status,'ready');
    reports.close();reports=createDailyReports(options);
    clock=when(18,8,30);await reports.kick();
    assert.equal(sent.length,1);
    clock=when(18,9);await Promise.all([reports.kick(),reports.kick()]);
    assert.deepEqual(slices.at(-1),['owner-A','2026-12-17',when(17,0),when(18,0)]);
    assert.equal(sent.length,2);
    reports.close();reports=createDailyReports(options);
    clock=when(19,11);connected=false;
    await reports.kick();assert.equal(sent.length,2);
    connected=true;await reports.kick(true);assert.equal(sent.length,3);
    assert.equal(reports.snapshot('2026-12-17').selected?.reply,reply);
    assert.deepEqual(reports.snapshot().dates,['2026-12-18','2026-12-17','2026-12-16']);
    reports.setEnabled(false);clock=when(20,11);await reports.kick(true);
    assert.equal(sent.length,3);
    assert.equal(reports.snapshot('2026-12-18').selected?.status,'ready');
    owner='owner-B';assert.deepEqual(reports.snapshot().dates,[]);
    assert.equal(reports.snapshot().enabled,false);
  }finally{reports.close();if(dirname(dir)===temp)rmSync(dir,{recursive:true,force:true});}
});

test('an interrupted or rejected send does not get reposted for the same date',async()=>{
  let sent=0;
  const reports=createDailyReports({path:':memory:',owner:()=> 'A',now:()=>when(18,12),
    load:()=>({activity,updates:[]}),canGenerate:()=>true,
    connection:async()=>({owner:'A',isCurrent:()=>true,verify:async()=>{},send:async()=>{sent++;throw Error('delivery uncertain');}})});
  try{
    reports.setEnabled(true);await reports.kick(true);await reports.kick(true);
    assert.equal(sent,1);assert.equal(reports.snapshot().selected?.status,'failed');
  }finally{reports.close();}
});

test('new opt-in before the scheduled hour does not backfill an earlier slot',async()=>{
  let loads=0;
  const reports=createDailyReports({path:':memory:',owner:()=> 'A',now:()=>when(18,6),
    load:()=>{loads++;return {updates:[]};},canGenerate:()=>false,connection:async()=>undefined});
  try{reports.setEnabled(true);await reports.kick(true);assert.equal(loads,0);}
  finally{reports.close();}
});

test('the report payload omits arbitrary data and accepts only supported board responses',()=>{
  const padded={...activity,url:'https://private.example',users:['private']};
  const prompt=dailyReportPrompt('2026-12-17',{activity:padded,updates:Array.from({length:40},()=>({category:'Recall gaps',summary:'P'.repeat(400),change:'updated',rawObservation:'PRIVATE'}))});
  assert.ok(prompt.length<=2000);
  assert.doesNotMatch(prompt,/private\.example|rawObservation|PRIVATE/);
  assert.match(prompt,/"moreUpdates":true/);
  assert.equal(normalizeReportReply('I will do that.'),undefined);
  assert.equal(normalizeReportReply(reply),reply);
});
