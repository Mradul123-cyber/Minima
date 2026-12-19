import assert from 'node:assert/strict';
import {test} from 'node:test';
import {activityDateKey,activityPeriodKey,addCalendarDays,calendarDates,calendarGoalMinutes,shiftCalendarPeriod} from '../src/core/activity-calendar';

function withZone(zone:string,fn:()=>void){
  const previous=process.env.TZ;
  try{process.env.TZ=zone;fn();}
  finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
}

test('calendar weeks run Monday to Sunday, including future days and year rollover',()=>{
  const week=['2025-12-29','2025-12-30','2025-12-31','2026-01-01','2026-01-02','2026-01-03','2026-01-04'];
  assert.deepEqual(calendarDates('week','2026-01-01'),week);
  assert.deepEqual(calendarDates('week','2026-01-04'),week);
  assert.equal(activityPeriodKey('week','2026-01-04'),'2025-12-29');
  assert.equal(activityPeriodKey('week','2026-01-05'),'2026-01-05');
  assert.deepEqual(calendarDates('day','2026-01-01'),['2026-01-01']);
});

test('months cover their actual length, including leap days and century exceptions',()=>{
  const leap=calendarDates('month','2024-02-20');
  assert.equal(leap.length,29);
  assert.equal(leap[0],'2024-02-01');
  assert.equal(leap.at(-1),'2024-02-29');
  assert.equal(calendarDates('month','1900-02-14').length,28);
  assert.equal(calendarDates('month','2000-02-14').length,29);
  assert.equal(calendarDates('month','2026-04-08').length,30);
  assert.equal(calendarDates('month','2026-12-18').length,31);
  assert.equal(addCalendarDays('0099-12-31',1),'0100-01-01');
});

test('period shifts use first dates rather than rolling a long month day forwards',()=>{
  assert.equal(shiftCalendarPeriod('month','2024-01-31',1),'2024-02-01');
  assert.equal(shiftCalendarPeriod('month','2026-01-31',-1),'2025-12-01');
  assert.equal(shiftCalendarPeriod('month','2026-06-18',0),'2026-06-01');
  assert.equal(shiftCalendarPeriod('week','2026-01-04',1),'2026-01-05');
  assert.equal(shiftCalendarPeriod('week','2026-01-04',-1),'2025-12-22');
  assert.equal(shiftCalendarPeriod('day','2024-03-01',-1),'2024-02-29');
  assert.equal(activityPeriodKey('month','2026-01-29'),'2026-01-01');
});

test('timestamp dates use local wall time, but civil arithmetic ignores DST',()=>{
  withZone('Asia/Kathmandu',()=>{
    const stamp=Date.parse('2026-12-31T18:20:00Z');
    assert.equal(activityDateKey(stamp),'2027-01-01');
    assert.equal(activityDateKey(new Date(stamp)),'2027-01-01');
  });
  withZone('America/New_York',()=>{
    assert.equal(activityDateKey(Date.parse('2026-03-08T02:00:00Z')),'2026-03-07');
    assert.equal(addCalendarDays('2026-03-08',1),'2026-03-09');
    assert.equal(addCalendarDays('2026-11-01',1),'2026-11-02');
    assert.equal(shiftCalendarPeriod('week','2026-03-08',1),'2026-03-09');
  });
});

test('only days on or after goal activation count, including future days in the full period',()=>{
  const week=calendarDates('week','2026-12-16');
  assert.equal(calendarGoalMinutes(week,[{date:'2026-12-16',minutes:60}]),5*60);
  assert.equal(calendarGoalMinutes(week,[{date:'2026-12-09',minutes:40}]),7*40);
  assert.equal(calendarGoalMinutes(week,[{date:'2026-12-21',minutes:60}]),0);
  assert.equal(calendarGoalMinutes(week,[{date:'2026-12-16',minutes:60},{date:'2026-12-19',minutes:0}]),3*60);
  assert.equal(calendarGoalMinutes(['2026-12-16','2026-12-14','2026-12-16'],[
    {date:'2026-12-16',minutes:50},{date:'2026-12-15',minutes:15},{date:'2026-12-16',minutes:65},
  ]),65);
});

test('rejects malformed dates and steps; malformed goal rows are ignored',()=>{
  for(const key of ['2026-2-01','2026-02-29','2024-02-30','2026-00-01','0000-01-01','2026-04-31']){
    assert.throws(()=>calendarDates('day',key),RangeError);
  }
  assert.throws(()=>addCalendarDays('2024-02-20',0.5),RangeError);
  assert.throws(()=>shiftCalendarPeriod('month','2024-02-20',Infinity),RangeError);
  assert.throws(()=>activityDateKey(NaN),RangeError);
  assert.throws(()=>activityDateKey(new Date(NaN)),RangeError);
  assert.equal(calendarGoalMinutes(['2026-12-16'],[{date:'2026-02-29',minutes:60},{date:'2026-12-16',minutes:2000}]),0);
});
