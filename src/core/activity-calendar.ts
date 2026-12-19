export type CalendarRange = 'day'|'week'|'month';
export type ActivityGoalChange = {date:string;minutes:number};

const datePattern=/^\d{4}-\d{2}-\d{2}$/;
const yearInRange=(year:number)=>Number.isInteger(year)&&year>=1&&year<=9999;

function dateKey(year:number,month:number,day:number):string{
  if(!yearInRange(year)||!Number.isInteger(month)||!Number.isInteger(day))throw new RangeError('Invalid calendar date');
  return String(year).padStart(4,'0')+'-'+String(month).padStart(2,'0')+'-'+String(day).padStart(2,'0');
}

function parseCivilDate(key:string):Date|undefined{
  if(typeof key!=='string'||!datePattern.test(key))return;
  const year=Number(key.slice(0,4)),month=Number(key.slice(5,7)),day=Number(key.slice(8,10));
  if(!yearInRange(year)||month<1||month>12||day<1||day>31)return;
  // setUTCFullYear avoids Date.UTC's special 1900–1999 mapping for years 0–99.
  const date=new Date(0);
  date.setUTCFullYear(year,month-1,day);
  if(date.getUTCFullYear()!==year||date.getUTCMonth()!==month-1||date.getUTCDate()!==day)return;
  return date;
}

function civilDate(key:string):Date{
  const date=parseCivilDate(key);
  if(!date)throw new RangeError('Invalid calendar date key');
  return date;
}

function utcKey(date:Date):string{
  return dateKey(date.getUTCFullYear(),date.getUTCMonth()+1,date.getUTCDate());
}

function validStep(step:number):void{
  if(!Number.isSafeInteger(step))throw new RangeError('Calendar steps must be integers');
}

export function activityDateKey(at:number|Date):string{
  const date=typeof at==='number'?new Date(at):at;
  return dateKey(date.getFullYear(),date.getMonth()+1,date.getDate());
}

export function addCalendarDays(key:string,days:number):string{
  validStep(days);
  const date=civilDate(key);
  date.setUTCDate(date.getUTCDate()+days);
  return utcKey(date);
}

export function activityPeriodKey(range:CalendarRange,anchor:string):string{
  const date=civilDate(anchor);
  switch(range){
    case 'day':return utcKey(date);
    case 'week':date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7);break;
    case 'month':date.setUTCDate(1);break;
    default:throw new RangeError('Invalid calendar period');
  }
  return utcKey(date);
}

export function calendarDates(range:CalendarRange,anchor:string):string[]{
  const start=activityPeriodKey(range,anchor);
  if(range==='day')return [start];
  if(range==='week')return Array.from({length:7},(_,i)=>addCalendarDays(start,i));
  const end=civilDate(start);
  end.setUTCMonth(end.getUTCMonth()+1,0);
  return Array.from({length:end.getUTCDate()},(_,i)=>addCalendarDays(start,i));
}

export function shiftCalendarPeriod(range:CalendarRange,anchor:string,step:number):string{
  validStep(step);
  const start=activityPeriodKey(range,anchor);
  if(range==='day')return addCalendarDays(start,step);
  if(range==='week')return addCalendarDays(start,step*7);
  const month=civilDate(start);
  month.setUTCMonth(month.getUTCMonth()+step,1);
  return utcKey(month);
}

export function calendarGoalMinutes(keys:readonly string[],changes:readonly ActivityGoalChange[]):number{
  const days=[...new Set(keys)].sort();
  const effective=new Map<string,number>();
  for(const {date,minutes} of changes){
    if(parseCivilDate(date)&&Number.isInteger(minutes)&&minutes>=0&&minutes<=1440)effective.set(date,minutes);
  }
  const timeline=[...effective].sort(([a],[b])=>a<b?-1:a>b?1:0);
  let index=0, minutes=0, total=0;
  for(const day of days){
    civilDate(day);
    while(index<timeline.length){
      const change=timeline[index];
      if(!change||change[0]>day)break;
      minutes=change[1];
      index++;
    }
    total+=minutes;
  }
  return total;
}
