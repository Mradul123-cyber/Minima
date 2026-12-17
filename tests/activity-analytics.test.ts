import assert from 'node:assert/strict';
import test from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import StudioActivityReport from '../src/renderer/StudioActivityReport';
import type {ActivitySnapshot} from '../src/core/pilot-activity-bridge';
import {deriveActivityReport,normalizeActivityReport} from '../src/core/activity-analytics';
import type {ActivityDay,ActivityUsage} from '../src/core/pilot-activity';
const minute=60_000;
const stamp=(i:number)=>new Date(Date.UTC(2026,0,1+i,12)).toISOString().slice(0,10);
function day(i:number,productive:number,distracting:number):ActivityDay {
  return {date:stamp(i),productiveMs:productive*minute,distractingMs:distracting*minute,
    observedMs:(productive+distracting)*minute,neutralMs:0,uncertainMs:0,idleMs:0,
    switches:productive+distracting>0?2:0,studyMs:0,interruptions:0} as ActivityDay;
}
const days=Array.from({length:60},(_,i)=>day(i,i<30?1:3,1));
const usageByDay:Record<string,ActivityUsage[]>={
  [stamp(29)]:[{kind:'site',target:'outside.example',classification:'distracting',durationMs:minute}],
  [stamp(30)]:[{kind:'site',target:'only-month.example',classification:'productive',durationMs:2*minute}],
  [stamp(53)]:[{kind:'site',target:'only-week.example',classification:'productive',durationMs:minute}],
  [stamp(58)]:[{kind:'app',target:'notes.exe',classification:'productive',durationMs:minute}],
  [stamp(59)]:[{kind:'app',target:'notes.exe',classification:'productive',durationMs:minute},
    {kind:'app',target:'notes.exe',classification:'distracting',durationMs:minute}],
};
const data={days,usageByDay,dailyGoalMs:10*minute};
test('day analytics select exact date and never borrow usage from other days',()=>{
  const dayReport=deriveActivityReport(data,'day',stamp(58));
  assert.deepEqual(dayReport.selected.map(d=>d.date),[stamp(58)]);
  assert.equal(dayReport.usage.length,1);
  assert.equal(dayReport.usage[0]?.target,'notes.exe');
  assert.equal(dayReport.usage[0]?.distractingMs,0);
  assert.equal(dayReport.goalMs,10*minute);
  assert.equal(dayReport.totals.switches,2);
  assert.equal(dayReport.totals.productiveMs,3*minute);
  assert.equal(deriveActivityReport(data,'day').usage[0]?.distractingMs,minute);
});
test('week and month consistently apply their boundaries to all totals, usage and daily goal',()=>{
  const week=deriveActivityReport(data,'week');
  assert.equal(week.selected.length,7);
  assert.equal(week.goalMs,70*minute);
  assert.equal(week.totals.productiveMs,21*minute);
  assert.equal(week.totals.switches,14);
  assert.deepEqual(week.usage.map(item=>item.target),['notes.exe','only-week.example']);
  assert.equal(week.usage[0]?.durationMs,3*minute);
  assert.equal(week.usage[0]?.productiveMs,2*minute);
  const month=deriveActivityReport(data,'month');
  assert.equal(month.selected.length,30);
  assert.equal(month.goalMs,300*minute);
  assert.equal(month.totals.distractingMs,30*minute);
  assert.equal(month.productiveShareChange,25);
  assert.deepEqual(month.usage.map(item=>item.target),['notes.exe','only-month.example','only-week.example']);
});
test('trends report insufficient comparable data instead of assuming zeros',()=>{
  const blank=deriveActivityReport({days:Array.from({length:14},(_,i)=>day(i,0,0)),usageByDay:{},dailyGoalMs:0},'week');
  assert.equal(blank.productiveShare,null);
  assert.equal(blank.productiveShareChange,null);
  assert.equal(blank.goalMs,0);
  const oneSide=deriveActivityReport({days:Array.from({length:14},(_,i)=>day(i,i===13?5:0,0)),usageByDay:{},dailyGoalMs:0},'week');
  assert.equal(oneSide.productiveShare,100);
  assert.equal(oneSide.observedDays,1);
  assert.equal(oneSide.previousObservedDays,0);
  assert.equal(oneSide.productiveShareChange,null);
});

const renderReport = (analytics:unknown) => renderToStaticMarkup(createElement(StudioActivityReport,{
  snapshot:{analytics,sensorOn:false,settings:{dailyGoalMinutes:10}} as ActivitySnapshot,
  busy:false,editGoal:async()=>false,
}));

test('the populated Activity report renders distinct resources and real totals', () => {
  const markup=renderReport({...data,today:days.at(-1),week:days.slice(-7)});
  assert.match(markup,/Last 7 days/);
  assert.match(markup,/21m/);
  assert.match(markup,/notes\.exe/);
  assert.match(markup,/only-week\.example/);
  assert.doesNotMatch(markup,/outside\.example|older activity service/);
});

test('the populated legacy report renders without guessing date-level usage or a complete month', () => {
  const legacy={today:days.at(-1),week:days.slice(-7),usage:usageByDay[stamp(59)]};
  const markup=renderReport(legacy);
  assert.match(markup,/Available activity history/);
  assert.match(markup,/running with an older activity service/);
  assert.match(markup,/disabled="">Month/);
  assert.match(markup,/21m/);
  assert.doesNotMatch(markup,/notes\.exe|Last 30 days/);
  const normalized=normalizeActivityReport(legacy,undefined);
  assert.deepEqual(deriveActivityReport(normalized,'day',stamp(58)).usage,[]);
});

test('an invalid legacy or partially restored record neither crashes nor corrupts good data', () => {
  const partial={days:[null,{...day(57,2,1),date:'2026-02-30'},day(59,3,1)],today:day(59,3,1),
    usageByDay:{[stamp(59)]:[null,{target:{},durationMs:2},{...usageByDay[stamp(59)]![0],classification:'other'},...usageByDay[stamp(59)]!]}};
  const markup=renderReport(partial);
  assert.match(markup,/notes\.exe/);
  assert.doesNotMatch(markup,/NaN|Invalid Date/);
  assert.equal(normalizeActivityReport(partial,'bad').days.length,1);
});