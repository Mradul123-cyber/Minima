export type DistractionSegment = {
  date:string;
  kind:'app'|'site';
  target:string;
  appKey?:string;
  appLabel?:string;
  startAt:number;
  endAt:number;
};

type DistractionResource = Pick<DistractionSegment,'kind'|'target'|'appKey'|'appLabel'>;
export type DistractionInsights = {
  totalMs:number;
  mostDistracting?:DistractionResource;
  timesDistracted:number;
  longestMs:number;
  peakHour?:number;
};

const minuteMs=60_000;
const hourMs=60*minuteMs;
type Span={startAt:number;endAt:number};

function validSpan({startAt,endAt}:Span){
  return Number.isSafeInteger(startAt)&&Number.isSafeInteger(endAt)&&startAt<endAt
    &&Math.abs(startAt)<=8.64e15&&Math.abs(endAt)<=8.64e15
    // Stored rows are split at local midnight. Even a timezone change must not
    // let a malformed individual row stretch the hour-bucket scan indefinitely.
    &&endAt-startAt<=48*hourMs;
}

function nextOffsetChange(start:number,end:number,offset:number):number{
  if(new Date(end).getTimezoneOffset()===offset)return end;
  let low=start, high=end;
  while(high-low>1){
    const middle=low+Math.floor((high-low)/2);
    if(new Date(middle).getTimezoneOffset()===offset)low=middle;
    else high=middle;
  }
  return high;
}

function addLocalHourTime(buckets:number[],span:Span){
  for(let cursor=span.startAt;cursor<span.endAt;){
    const clock=new Date(cursor);
    const nextHour=cursor+hourMs-clock.getMinutes()*minuteMs-clock.getSeconds()*1000-clock.getMilliseconds();
    const end=nextOffsetChange(cursor,Math.min(nextHour,span.endAt),clock.getTimezoneOffset());
    const hour=clock.getHours();
    buckets[hour]=(buckets[hour]??0)+end-cursor;
    cursor=end;
  }
}

const resourceId=(row:DistractionSegment)=>row.kind+'\0'+(row.kind==='app'&&row.appKey?row.appKey:row.target);
const asResource=({kind,target,appKey,appLabel}:DistractionSegment):DistractionResource=>({
  kind,target,...(kind==='app'&&appKey&&{appKey}),...(kind==='app'&&appLabel&&{appLabel}),
});

export function summarizeDistractions(segments:readonly DistractionSegment[]):DistractionInsights{
  const ordered=segments.filter(validSpan).sort((a,b)=>a.startAt-b.startAt||a.endAt-b.endAt
    ||resourceId(a).localeCompare(resourceId(b))||a.target.localeCompare(b.target)
    ||(a.appLabel??'').localeCompare(b.appLabel??''));
  const result:DistractionInsights={totalMs:0,timesDistracted:0,longestMs:0};
  const hours=Array<number>(24).fill(0);
  const platforms=new Map<string,{resource:DistractionResource;lastRowEnd:number;last:Span;elapsed:number}>();
  let run:Span|undefined;

  function closeRun(span:Span){
    const duration=span.endAt-span.startAt;
    result.totalMs+=duration;
    result.timesDistracted++;
    result.longestMs=Math.max(result.longestMs,duration);
    addLocalHourTime(hours,span);
  }

  for(const row of ordered){
    const {startAt,endAt}=row;
    if(run&&startAt<=run.endAt)run.endAt=Math.max(run.endAt,endAt);
    else{
      if(run)closeRun(run);
      run={startAt,endAt};
    }

    const key=resourceId(row);
    const platform=platforms.get(key);
    if(!platform){platforms.set(key,{resource:asResource(row),lastRowEnd:endAt,last:{startAt,endAt},elapsed:0});continue;}
    if(endAt>=platform.lastRowEnd){
      platform.resource=asResource(row);
      platform.lastRowEnd=endAt;
    }
    if(startAt<=platform.last.endAt)platform.last.endAt=Math.max(platform.last.endAt,endAt);
    else{
      platform.elapsed+=platform.last.endAt-platform.last.startAt;
      platform.last={startAt,endAt};
    }
  }
  if(run)closeRun(run);

  let mostMs=0;
  // Equal platform totals keep the earliest observed platform.
  for(const {resource,last,elapsed} of platforms.values()){
    const time=elapsed+last.endAt-last.startAt;
    if(time>mostMs){mostMs=time;result.mostDistracting=resource;}
  }
  let peakMs=0;
  for(let hour=0;hour<24;hour++){
    const time=hours[hour]??0;
    if(time>peakMs){peakMs=time;result.peakHour=hour;}
  }
  return result;
}
