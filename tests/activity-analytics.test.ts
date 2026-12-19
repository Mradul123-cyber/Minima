import assert from 'node:assert/strict';
import test from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import StudioActivityReport from '../src/renderer/StudioActivityReport';
import type {ActivitySnapshot} from '../src/core/pilot-activity-bridge';
import {deriveActivityReport,normalizeActivityReport} from '../src/core/activity-analytics';
import {groupActivityUsage,topDistractingUsage} from '../src/core/activity-usage-groups';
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
const data={days,usageByDay,dailyGoalMs:10*minute,goalChanges:[{date:stamp(0),minutes:10}]};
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
  assert.equal(month.start,'2026-03-01');
  assert.equal(month.end,'2026-03-31');
  assert.equal(month.periodLength,31);
  assert.equal(month.selected.length,1);
  assert.equal(month.slots.filter(slot=>slot.future).length,30);
  assert.equal(month.goalMs,310*minute);
  assert.equal(month.totals.distractingMs,minute);
  assert.deepEqual(month.usage.map(item=>item.target),['notes.exe']);
  assert.equal(month.previous,'2026-02-01');
  assert.equal(month.next,undefined);
  const feb=deriveActivityReport(data,'month',month.previous);
  assert.equal(feb.periodLength,28);
  assert.equal(feb.selected.length,28);
  assert.equal(feb.next,'2026-03-01');
});

const renderReport = (analytics:unknown) => renderToStaticMarkup(createElement(StudioActivityReport,{
  snapshot:{analytics,sensorOn:false,settings:{dailyGoalMinutes:10}} as ActivitySnapshot,
  busy:false,editGoal:async()=>false,
}));

test('the populated Activity report renders distinct resources and real totals', () => {
  const markup=renderReport({...data,today:days.at(-1),week:days.slice(-7),calendar:{earliestDate:stamp(0),goalChanges:data.goalChanges,weeks:{},months:{}}});
  assert.match(markup,/data-calendar-start="2026-02-23" data-calendar-end="2026-03-01"/);
  assert.match(markup,/21m/);
  assert.match(markup,/>Notes</);
  assert.match(markup,/only-week\.example/);
  assert.doesNotMatch(markup,/outside\.example|older activity service|Productivity trends|Focus settings/);
});

test('Distraction Insights shows icons and distracting times for just the selected top three',()=>{
  const groups=groupActivityUsage([
    {date:stamp(59),kind:'app',target:'discord.exe',catalogId:'discord',startAt:0,endAt:4*minute,classification:'distracting'},
    {date:stamp(59),kind:'site',target:'discord.com',startAt:4*minute,endAt:9*minute,classification:'distracting'},
    {date:stamp(59),kind:'site',target:'youtube.com',startAt:9*minute,endAt:17*minute,classification:'distracting'},
    {date:stamp(59),kind:'site',target:'reddit.com',startAt:17*minute,endAt:24*minute,classification:'distracting'},
    {date:stamp(59),kind:'app',target:'spotify.exe',startAt:24*minute,endAt:26*minute,classification:'distracting'},
  ]);
  const detail={usageGroups:groups,topDistractions:topDistractingUsage(groups),
    distractions:{totalMs:26*minute,timesDistracted:1,longestMs:26*minute}};
  const markup=renderReport({...data,today:days.at(-1),calendar:{earliestDate:stamp(0),goalChanges:[],weeks:{'2026-02-23':detail},months:{}}});
  const list=markup.match(/<ol aria-label="Top distractions">([\s\S]*?)<\/ol>/u)?.[1]??'';
  assert.equal((list.match(/<li /gu)??[]).length,3);
  assert.equal((list.match(/activity-identity-icon/gu)??[]).length,3);
  assert.match(list,/Discord[\s\S]*?>9m<[\s\S]*?YouTube[\s\S]*?>8m<[\s\S]*?Reddit[\s\S]*?>7m</u);
  assert.doesNotMatch(list,/Spotify/u);
});

test('the populated legacy report renders without guessing date-level usage or a complete month', () => {
  const legacy={today:days.at(-1),week:days.slice(-7),usage:usageByDay[stamp(59)]};
  const markup=renderReport(legacy);
  assert.match(markup,/Available activity history/);
  assert.match(markup,/running with an older activity service/);
  assert.match(markup,/disabled="">Month/);
  assert.match(markup,/21m/);
  assert.doesNotMatch(markup,/>Notes</);
  const normalized=normalizeActivityReport(legacy,undefined);
  assert.deepEqual(deriveActivityReport(normalized,'day',stamp(58)).usage,[]);
});

test('an invalid legacy or partially restored record neither crashes nor corrupts good data', () => {
  const partial={days:[null,{...day(57,2,1),date:'2026-02-30'},day(59,3,1)],today:day(59,3,1),
    usageByDay:{[stamp(59)]:[null,{target:{},durationMs:2},{...usageByDay[stamp(59)]![0],classification:'other'},...usageByDay[stamp(59)]!]}};
  const markup=renderReport(partial);
  assert.match(markup,/>Notes</);
  assert.doesNotMatch(markup,/NaN|Invalid Date/);
  assert.equal(normalizeActivityReport(partial,'bad').days.length,1);
});
test('Activity omits the redundant empty distraction line when activity is recorded',()=>{
  const markup=renderReport({days:[day(59,3,0)],today:day(59,3,0),usageByDay:{}});
  assert.match(markup,/Distraction insights/);
  assert.doesNotMatch(markup,/No distracting resources were recorded in this period\./);
});
test('first-period goals exclude pre-activation days and productive time',()=>{
  const fresh={...data,goalChanges:[{date:'2026-02-25',minutes:30}]};
  const period=deriveActivityReport(fresh,'week');
  assert.equal(period.start,'2026-02-23');
  assert.equal(period.end,'2026-03-01');
  assert.equal(period.goalMs,150*minute);
  assert.equal(period.goalProgressMs,15*minute);
  assert.equal(period.totals.productiveMs,21*minute);
  const tomorrow=deriveActivityReport(fresh,'day','2026-03-02');
  assert.equal(tomorrow.start,'2026-03-01');
  const missing=deriveActivityReport({...fresh,days:fresh.days.filter(d=>d.date!=='2026-02-24')},'week');
  assert.equal(missing.slots.find(slot=>slot.date==='2026-02-24')?.activity,undefined);
  assert.equal(missing.goalMs,150*minute);
});