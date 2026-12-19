import { checkedActivityFavicon } from '../src/desktop/activity-favicon';
import { windowsActivityKey } from '../src/desktop/activity-app-key';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ACTIVITY_RETENTION_DAYS,DEFAULT_ACTIVITY_SETTINGS,activityListConflict,activityMonitoring,decideActivity,migrateActivitySettings } from '../src/core/pilot-activity';
import type { ActivityObservation,ActivitySettings } from '../src/core/pilot-activity';
import { createPilotActivityStore } from '../src/desktop/pilot-activity-store';

const M=60_000;
const first=new Date(2026,11,17,11).getTime();
const fixture=(patch:Partial<ActivitySettings>={}):ActivitySettings=>({...DEFAULT_ACTIVITY_SETTINGS,enabled:true,reminders:true,
  permissions:{applications:true,browser:true,sharing:'ask'},
  rules:[
    {id:'youtube',kind:'site',target:'youtube.com',mode:'smart'},
    {id:'app',kind:'app',target:'C:\\Games\\sample.exe',mode:'always'},
    {id:'site',kind:'site',target:'example.org',mode:'always'},
  ],...patch});
const video=(at:number,id='AbcDef12345',classification:ActivityObservation['classification']='distracting'):ActivityObservation=>({at,kind:'site',app:'chrome.exe',target:'youtube.com/watch',resourceKey:'youtube:'+id,classification,canBlockSite:true});
const appEvent=(at:number):ActivityObservation=>({at,kind:'app',target:'sample.exe'});
const active={monitoring:true};

test('Focus and Never track reject new overlaps in both directions, but permit moves',()=>{
  const before=fixture();
  assert.match(activityListConflict(before,{...before,excludeSites:['https://www.youtube.com/watch']})??'',/Remove youtube.com from Manage distractions/);
  assert.match(activityListConflict({...before,strictBlock:true},{...before,strictBlock:true,excludeSites:['HTTPS://WWW.YOUTUBE.COM/watch']})??'',/Turn off Strict block first/);
  assert.match(activityListConflict(before,{...before,excludeApps:['SAMPLE.EXE']})??'',/Remove sample.exe from Manage distractions/);
  const excluded={...before,rules:[],excludeApps:['C:\\Games\\sample.exe'],excludeSites:['youtube.com']};
  assert.match(activityListConflict(excluded,{...excluded,rules:[before.rules[0]!]})??'',/Remove youtube.com from Never track/);
  assert.match(activityListConflict(excluded,{...excluded,rules:[before.rules[1]!]})??'',/Remove sample.exe from Never track/);
  assert.equal(activityListConflict(excluded,{...excluded,excludeSites:[],rules:[before.rules[0]!]}),undefined);
  const legacy={...before,excludeSites:['youtube.com']};
  assert.equal(activityListConflict(legacy,{...legacy,reminders:false}),undefined);
  assert.equal(activityListConflict(before,{...before,excludeSites:['notyoutube.com','music.youtube.com']}),undefined);
});

test('safe defaults and migration keep old lists without activating collection',()=>{
  assert.equal(activityMonitoring(DEFAULT_ACTIVITY_SETTINGS),false);
  assert.deepEqual(DEFAULT_ACTIVITY_SETTINGS.permissions,{applications:false,browser:false,sharing:'ask'});
  const migrated=migrateActivitySettings({mode:'continuous',intervention:'strict',rules:[{id:'site',kind:'site',target:'example.org',classification:'distracting',restriction:'restrict'}],
    excludeApps:['secret.exe'],excludeSites:['private.example'],dailyGoalMinutes:30});
  assert.equal(activityMonitoring(migrated),false);
  assert.equal(migrated.blocking,false);
  assert.equal(migrated.reminders,false);
  assert.equal(migrated.dailyGoalMinutes,30);
  assert.deepEqual(migrated.excludeApps,['secret.exe']);
  assert.deepEqual(migrated.rules,[{id:'site',kind:'site',target:'example.org',mode:'always'}]);
});

test('confident immediate blocks, educational and uncertain exemption, Never track priority',()=>{
  const settings=fixture({blocking:true});
  assert.equal(decideActivity(settings,video(first),active).action,'block');
  assert.equal(decideActivity(settings,video(first,undefined,'productive'),active).action,'none');
  assert.equal(decideActivity(settings,video(first,undefined,'uncertain'),active).action,'none');
  assert.equal(decideActivity(settings,{...video(first),private:true},active).record,false);
  assert.equal(decideActivity({...settings,excludeSites:['youtube.com']},video(first),active).record,false);
  assert.equal(decideActivity({...settings,excludeApps:['chrome.exe']},video(first),active).record,false);
  assert.equal(decideActivity(settings,{at:first,kind:'idle'},active).action,'none');
  assert.equal(decideActivity(settings,video(first),{monitoring:false}).record,false);
});

test('reminders count down two minutes after each ten-second alarm and do not interrupt blocks',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const store=createPilotActivityStore(db);store.setSettings(fixture(),first);
    assert.equal(store.observe(appEvent(first)).action,'none');
    assert.equal(store.reminderClock(first)?.deadline,first+2*M);
    for(let i=1;i<4;i++)assert.equal(store.reassess(first+i*30_000)?.verdict.action,'none');
    assert.equal(store.reassess(first+2*M)?.verdict.action,'remind');
    const alarmEnds=first+2*M+10_000, next=alarmEnds+2*M;
    assert.equal(store.reminderClock(first+2*M)?.alarmUntil,alarmEnds);
    assert.equal(store.reminderClock(first+2*M)?.deadline,next);
    assert.equal(store.reminderClock(alarmEnds)?.alarmUntil,undefined);
    for(let at=first+2*M+1000;at<next;at+=1000)assert.equal(store.reassess(at)?.verdict.action,'none');
    assert.equal(store.reassess(next)?.verdict.action,'remind');
    assert.equal(store.reminderClock(next)?.deadline,next+10_000+2*M);
    store.setSettings(fixture({blocking:true}),next);
    assert.equal(store.observe(appEvent(next+1)).action,'block');
  }finally{db.close();}
});

test('strict daily clock follows both apps and websites while reminders are hidden',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const store=createPilotActivityStore(db);
    store.setSettings(fixture({strictBlock:true,blocking:false,reminders:true}),first);
    const initial=video(first);
    assert.deepEqual(store.dailyClock(initial,store.observe(initial)),{mode:'daily',since:first,deadline:first+30*M,interval:30*M,sound:false});
    for(let i=1;i<=3;i++)assert.equal(store.observe(video(first+i*M)).action,'none');
    assert.equal(store.reminderClock(first+3*M),undefined);
    const idle:ActivityObservation={at:first+3*M,kind:'idle'};
    assert.equal(store.dailyClock(idle,store.observe(idle)),undefined);
    for(let i=4;i<=8;i++)store.observe({...idle,at:first+i*M});
    const next={...video(first+8*M),target:'example.org/home'};
    assert.equal(store.dailyClock(next,store.observe(next))?.deadline,first+35*M);
    for(let i=9;i<=12;i++){
      const app=appEvent(first+i*M);
      const verdict=store.observe(app);
      assert.equal(verdict.action,'none');
      assert.equal(store.dailyClock(app,verdict)?.deadline,first+35*M);
    }
    assert.equal(store.reminderClock(first+12*M),undefined);
    store.setSettings(fixture({strictBlock:true,blocking:true,reminders:true}),first+12*M);
    assert.equal(store.observe(appEvent(first+12*M)).action,'block');
  }finally{db.close();}
});

test('immediate blocking takes priority and time on the block screen does not spend the budget',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const store=createPilotActivityStore(db);
    store.setSettings(fixture({strictBlock:true,blocking:true}),first);
    assert.equal(store.observe(video(first)).reason,'confident-distraction');
    assert.equal(store.observe(video(first+M)).reason,'confident-distraction');
    assert.equal(store.strictRemaining(first+M),30*M);
    assert.equal(store.check(appEvent(first+M)).action,'block');
    assert.equal('allow' in store,false);
  }finally{db.close();}
});

test('strict mode shares thirty minutes across apps and sites and resets at midnight',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const at=new Date(2026,11,17,23,25).getTime();
    const site=(at:number):ActivityObservation=>({at,kind:'site',target:'example.org/home',canBlockSite:true});
    let store=createPilotActivityStore(db);
    store.setSettings(fixture({strictBlock:true,blocking:false,reminders:false}),at);
    assert.equal(store.observe(appEvent(at)).action,'none');
    for(let i=1;i<=11;i++)store.observe(appEvent(at+i*M));
    assert.equal(store.observe(video(at+12*M)).action,'none');
    for(let i=13;i<30;i++)assert.equal(store.observe(video(at+i*M)).action,'none');
    const end=at+30*M;
    assert.equal(store.observe(video(end)).reason,'daily-limit');
    assert.equal(store.strictRemaining(end),0);
    assert.equal(store.check(appEvent(end)).reason,'daily-limit');
    assert.equal(store.check({...appEvent(end),canBlockApp:false}).action,'none');
    assert.equal(store.check(video(end,'AbcDef12345','productive')).action,'none');
    store.clear(end);
    store=createPilotActivityStore(db);
    assert.equal(store.observe(site(end+M)).reason,'daily-limit');
    assert.equal(store.observe(site(at+35*M)).action,'none');
    assert.equal(store.check(appEvent(at+35*M)).action,'none');
    assert.equal(store.strictRemaining(at+35*M),30*M);
  }finally{db.close();}
});


test('correction and aggregate preserve only allowed data; exclusion does not erase history',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const now=Date.now()-10_000, store=createPilotActivityStore(db);store.setSettings(fixture(),now);
    const original=video(now);
    store.observe(original);store.flush(now+1000);
    assert.equal(store.correct(original,'productive',now+1000),true);
    assert.equal(store.correction(original.resourceKey!), 'educational');
    const raw=db.prepare('SELECT key FROM pilot_activity_corrections').get();
    assert.match(String(raw?.key),/^[a-f0-9]{64}$/);
    assert.ok(!JSON.stringify(raw).includes('AbcDef12345'));
    store.flush(now+3000);
    const before=store.analytics(now+3000);
    assert.equal(before.today.observedMs,3000);
    assert.equal(before.today.productiveMs,2000);
    assert.equal(before.days.length,ACTIVITY_RETENTION_DAYS);
    assert.equal(before.usageByDay[before.today.date]?.[0]?.target,'youtube.com');
    store.setSettings(fixture({excludeSites:['youtube.com'],permissions:{applications:true,browser:true,sharing:'never'}}),now+3000);
    assert.equal(store.observe(video(now+4000)).record,false);
    assert.equal(store.analytics(now+5000).today.observedMs,3000);
    assert.equal(store.dailyReportData(before.today.date,now+5000),undefined);
    store.clear(now+5000);
    assert.equal(store.analytics(now+5000).today.observedMs,0);
    assert.equal(store.correction(original.resourceKey!),undefined);
  }finally{db.close();}
});

test('only known study tools are attributed as productive',()=>{
  const settings=fixture();
  assert.equal(decideActivity(settings,{at:first,kind:'app',target:'Anki.exe'},active).classification,'uncertain');
  assert.equal(decideActivity(settings,{at:first,kind:'app',target:'Anki.exe',catalogId:'anki'},active).classification,'productive');
  assert.equal(decideActivity(settings,{at:first,kind:'site',target:'desmos.com/calculator'},active).classification,'productive');
  assert.equal(decideActivity(settings,{at:first,kind:'site',target:'notdesmos.com/calculator'},active).classification,'uncertain');
});

test('legacy allow rules are archived, not silently mapped to never-track',()=>{
  const db=new DatabaseSync(':memory:');
  try {
    const data={mode:'continuous',intervention:'focused',rules:[{id:'keep',kind:'site',target:'allowed.test',classification:'neutral',restriction:'allow'}],excludeApps:[],excludeSites:[]};
    db.exec('CREATE TABLE pilot_activity_settings (id INTEGER PRIMARY KEY,body TEXT NOT NULL)');
    db.prepare('INSERT INTO pilot_activity_settings VALUES(1,?)').run(JSON.stringify(data));
    const store=createPilotActivityStore(db);
    assert.equal(store.getSettings().enabled,false);
    assert.deepEqual(store.getSettings().excludeSites,[]);
    assert.deepEqual(store.getSettings().rules,[]);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM pilot_activity_legacy_settings').get()?.n,0);
    store.setSettings(store.getSettings(),first);
    assert.deepEqual(JSON.parse(String(db.prepare('SELECT body FROM pilot_activity_legacy_settings WHERE id=1').get()?.body)),data);
  }finally{db.close();}
});

test('fixed retention skips first legacy migration, then prunes even when monitoring is off',()=>{
  const db=new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE pilot_activity_settings (id INTEGER PRIMARY KEY,body TEXT NOT NULL)');
    db.prepare('INSERT INTO pilot_activity_settings VALUES(1,?)').run(JSON.stringify({mode:'continuous',rules:[],excludeApps:[],excludeSites:[]}));
    const migration=createPilotActivityStore(db);
    db.prepare("INSERT INTO pilot_activity_usage (date,kind,target,source_app,classification,start_at,end_at) VALUES('2020-01-01','app','example.exe','','uncertain',1,2)").run();
    assert.equal(migration.status(first).monitoring,false);
    assert.equal(db.prepare('SELECT count(*) AS n FROM pilot_activity_usage').get()?.n,1);
    const later=createPilotActivityStore(db);
    assert.equal(later.status(first).monitoring,false);
    assert.equal(db.prepare('SELECT count(*) AS n FROM pilot_activity_usage').get()?.n,0);
  }finally{db.close();}
});

test('native icons are PNG-only, visible only for logged resources, and clear with history',()=>{
  const db=new DatabaseSync(':memory:');
  const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2kEwAAAAASUVORK5CYII=';
  try{
    const store=createPilotActivityStore(db);
    store.setSettings(fixture(),first);
    store.saveAppIcon('sample.exe',png,first);
    assert.deepEqual(store.appIcons(),{});
    store.observe(appEvent(first));
    store.flush(first+M);
    assert.deepEqual(store.appIcons(),{'sample.exe':png});
    store.flush(first+(ACTIVITY_RETENTION_DAYS+1)*24*60*M);
    assert.equal(store.appIcon('sample.exe'),undefined);
    store.saveAppIcon('sample.exe',png,first+(ACTIVITY_RETENTION_DAYS+1)*24*60*M);
    store.clear(first+(ACTIVITY_RETENTION_DAYS+1)*24*60*M);
    assert.equal(store.appIcon('sample.exe'),undefined);
  }finally{db.close();}
});
test('Windows app IDs separate apps sharing a host and preserve earlier basename-only data',()=>{
  const one=windowsActivityKey('Company.One','C:\\Host\\electron.exe')!;
  const two=windowsActivityKey('Company.Two','C:\\Host\\electron.exe')!;
  assert.notEqual(one,two);
  assert.equal(one,windowsActivityKey('company.one','D:\\Updated\\electron.exe'));
  assert.notEqual(windowsActivityKey(undefined,'C:\\First\\electron.exe'),windowsActivityKey(undefined,'C:\\Other\\electron.exe'));
  const db=new DatabaseSync(':memory:');
  try{
    // Legacy schema without the two new identity columns.
    db.exec("CREATE TABLE pilot_activity_usage (id INTEGER PRIMARY KEY,date TEXT NOT NULL,kind TEXT NOT NULL,target TEXT NOT NULL,source_app TEXT NOT NULL,classification TEXT NOT NULL,start_at INTEGER NOT NULL,end_at INTEGER NOT NULL)");
    const day='2026-12-17';
    db.prepare("INSERT INTO pilot_activity_usage(date,kind,target,source_app,classification,start_at,end_at) VALUES (?,'app','electron.exe','','neutral',?,?)").run(day,first-M,first);
    const store=createPilotActivityStore(db);
    store.setSettings(fixture(),first);
    for(const [appKey,appLabel,at] of [[one,'One',first],[two,'Two',first+M]] as const){
      assert.equal(store.observe({at,kind:'app',target:'electron.exe',appKey,appLabel}).record,true);
    }
    store.flush(first+2*M);
    const rows=store.analytics(first+2*M).usageByDay[day]!;
    assert.equal(rows.length,3);
    assert.equal(rows.reduce((total,row)=>total+row.durationMs,0),3*M);
    assert.deepEqual(rows.filter(row=>row.appKey).map(row=>row.appLabel).sort(),['One','Two']);
    assert.equal(rows.filter(row=>!row.appKey).length,1);
    store.setSettings(fixture({excludeApps:['electron.exe']}),first+2*M);
    assert.equal(store.observe({at:first+2*M,kind:'app',target:'electron.exe',appKey:one}).record,false);
  }finally{db.close();}
});
test('site favicons are bounded PNGs, appear only with local usage, and clear with history',()=>{
  const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2kEwAAAAASUVORK5CYII=';
  const image=checkedActivityFavicon(png);
  assert.ok(image);
  const hostile=Buffer.from(image.bytes);
  hostile.writeUInt32BE(4096,16);
  assert.equal(checkedActivityFavicon('data:image/png;base64,'+hostile.toString('base64')),undefined);
  assert.equal(checkedActivityFavicon('https://example.org/favicon.ico'),undefined);
  const db=new DatabaseSync(':memory:');
  try{
    const store=createPilotActivityStore(db);
    store.setSettings(fixture(),first);
    assert.equal(store.saveFavicon('example.org',png,first),true);
    assert.equal(store.saveFavicon('example.org/private',png,first),false);
    assert.deepEqual(store.siteIcons(),{});
    store.observe({at:first,kind:'site',target:'example.org',app:'chrome.exe'});
    store.flush(first+M);
    assert.deepEqual(store.siteIcons(),{'example.org':png});
    assert.equal(store.wantsFavicon('example.org',first+M),false);
    store.clear(first+2*M);
    assert.deepEqual(store.siteIcons(),{});
    assert.equal(store.wantsFavicon('example.org',first+2*M),true);
  }finally{db.close();}
});
test('Activity details group desktop and web, join distractor switches, and respect period boundaries',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const store=createPilotActivityStore(db);
    const at=new Date(2026,11,18,14,0,0).getTime();
    const prior=at-8*24*60*M;
    const day='2026-12-18', oldDay='2026-12-10';
    store.setSettings(fixture({rules:[
      {id:'chat-desktop',kind:'app',target:'chatgpt.exe',mode:'always'},
      {id:'chat-web',kind:'site',target:'chatgpt.com',mode:'always'},
    ]}),prior);
    const app=(at:number):ActivityObservation=>({at,kind:'app',target:'chatgpt.exe'});
    const web=(at:number):ActivityObservation=>({at,kind:'site',app:'chrome.exe',target:'chatgpt.com'});
    store.observe(web(prior));
    store.observe({at:prior+10_000,kind:'idle'});
    store.observe(app(at));
    store.observe(web(at+20_000));
    store.observe({at:at+50_000,kind:'idle'});
    store.observe(app(at+60_000));
    store.observe({at:at+80_000,kind:'app',target:'notepad.exe'});
    const result=store.analytics(at+100_000).periodDetails!;
    const current=result.byDay[day]!;
    assert.equal(current.distractions.timesDistracted,2);
    assert.equal(current.distractions.totalMs,70_000);
    assert.equal(current.distractions.longestMs,50_000);
    assert.equal(current.distractions.peakHour,14);
    assert.deepEqual(current.topDistractions?.map(group=>[group.name,group.distractingMs]),[['ChatGPT',70_000]]);
    assert.equal(current.usageGroups[0]?.name,'ChatGPT');
    assert.equal(current.usageGroups[0]?.durationMs,70_000);
    assert.deepEqual(current.usageGroups[0]?.sources.map(s=>[s.kind,s.durationMs]),[['app',40_000],['site',30_000]]);
    assert.equal(result.byDay[oldDay]?.distractions.totalMs,10_000);
    assert.equal(result.week.distractions.totalMs,70_000);
    assert.equal(result.month.distractions.totalMs,80_000);
    assert.equal(result.week.topDistractions?.[0]?.distractingMs,70_000);
    assert.equal(result.month.topDistractions?.[0]?.distractingMs,80_000);
    assert.equal(result.month.distractions.timesDistracted,3);
  }finally{db.close();}
});test('Calendar analytics uses actual period starts and marks missing versus idle-only days',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const store=createPilotActivityStore(db);
    const sunday=new Date(2026,10,29,12).getTime(), monday=new Date(2026,10,30,12).getTime();
    const wednesday=new Date(2026,11,2,12).getTime();
    store.setSettings(fixture(),sunday);
    store.observe({at:sunday,kind:'app',target:'notepad.exe'});store.observe({at:sunday+M,kind:'unknown'});
    store.observe({at:monday,kind:'app',target:'notepad.exe'});store.observe({at:monday+M,kind:'unknown'});
    store.observe({at:wednesday,kind:'idle'});store.flush(wednesday+M);
    const report=store.analytics(wednesday+M);
    assert.equal(report.calendar?.earliestDate,'2026-11-29');
    assert.deepEqual(report.week.map(day=>[day.date,day.recorded]),[['2026-11-30',true],['2026-12-01',false],['2026-12-02',true]]);
    assert.equal(report.today.idleMs,M);
    assert.equal(report.calendar?.weeks['2026-11-23']?.usageGroups[0]?.durationMs,M);
    assert.equal(report.calendar?.weeks['2026-11-30']?.usageGroups[0]?.durationMs,M);
    assert.equal(report.calendar?.months['2026-11-01']?.usageGroups[0]?.durationMs,2*M);
    assert.deepEqual(report.periodDetails?.month.usageGroups,[]);
    assert.equal(store.dailyReportData('2026-12-01',wednesday+M),undefined);
    assert.equal(store.dailyReportData('2026-11-29',wednesday+M),undefined); // Dates beyond the most recently due slot are not eligible.
    assert.deepEqual(store.dailyReportData('2026-11-30',monday+24*60*M),{
      observedMinutes:1,productiveMinutes:0,distractingMinutes:0,uncertainMinutes:1,
    });
    assert.equal(store.dailyReportData('2026-12-02',wednesday+24*60*M),undefined); // Idle-only day.
  }finally{db.close();}
});

test('Daily goal history survives reopening, supports same-day change and turning off, and does not backfill legacy dates',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    let store=createPilotActivityStore(db);
    db.prepare('INSERT INTO pilot_activity_settings VALUES(1,?)').run(JSON.stringify(fixture({dailyGoalMinutes:45})));
    store=createPilotActivityStore(db);
    const at=(day:number)=>new Date(2026,11,day,12).getTime();
    assert.deepEqual(store.analytics(at(14)).calendar?.goalChanges,[{date:'2026-12-14',minutes:45}]);
    store.setSettings(fixture({dailyGoalMinutes:60}),at(16));
    store.setSettings(fixture({dailyGoalMinutes:30}),at(16)+M);
    store.setSettings(fixture({dailyGoalMinutes:0}),at(18));
    store=createPilotActivityStore(db);
    const intended=store.getSettings();
    store.replaceSettingsWithoutPruning(fixture({dailyGoalMinutes:100}));
    store.replaceSettingsWithoutPruning(intended);
    assert.deepEqual(store.analytics(at(19)).calendar?.goalChanges,[
      {date:'2026-12-14',minutes:45},{date:'2026-12-16',minutes:30},{date:'2026-12-18',minutes:0},
    ]);
  }finally{db.close();}
});

test('website monitoring still reminds at two minutes when blocking has no site permission',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const store=createPilotActivityStore(db);
    store.setSettings(fixture({blocking:true,rules:[{id:'discord',kind:'site',target:'discord.com',mode:'always'}]}),first);
    const visit:ActivityObservation={at:first,kind:'site',app:'chrome.exe',target:'discord.com/watch',canBlockSite:false};
    assert.deepEqual(store.observe(visit),{record:true,classification:'distracting',ruleId:'discord',action:'none',reason:'observed'});
    for(let i=1;i<4;i++)assert.equal(store.reassess(first+i*30_000)?.verdict.action,'none');
    assert.equal(store.reassess(first+2*M)?.verdict.action,'remind');
    assert.equal(store.reassess(first+2*M+1000)?.verdict.action,'none');
    assert.equal(store.observe({...visit,at:first+2*M+2000,canBlockSite:true}).action,'block');
    assert.equal(store.observe({...visit,at:first+2*M+3000}).action,'none');
    assert.equal(decideActivity(fixture({blocking:true,reminders:false,rules:[{id:'discord',kind:'site',target:'discord.com',mode:'always'}]}),
      {...visit,at:first+3*M},active,{distractedSince:first}).action,'none');
  }finally{db.close();}
});
test('the distraction clock follows the existing reminder schedule without enabling sound',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const store=createPilotActivityStore(db);
    store.setSettings(fixture(),first);
    store.observe(appEvent(first));
    assert.deepEqual(store.reminderClock(first),{since:first,deadline:first+2*M,interval:2*M,sound:false});
    store.reassess(first+M);store.reassess(first+2*M);
    assert.deepEqual(store.reminderClock(first+2*M),{since:first+2*M+10_000,deadline:first+4*M+10_000,interval:2*M,sound:false,alarmUntil:first+2*M+10_000});
    store.observe({at:first+2*M+1,kind:'idle'});
    assert.equal(store.reminderClock(first+2*M+1),undefined);
    store.setSettings(fixture({clockSound:true}),first+2*M+2);
    store.observe(video(first+2*M+3));
    assert.equal(store.reminderClock(first+2*M+3)?.sound,true);
    store.setSettings(fixture({clockSound:true,blocking:true}),first+2*M+4);
    store.observe(video(first+2*M+5));
    assert.equal(store.reminderClock(first+2*M+5),undefined);
    store.setSettings(fixture({clockSound:true,excludeSites:['youtube.com']}),first+2*M+6);
    store.observe(video(first+2*M+7));
    assert.equal(store.reminderClock(first+2*M+7),undefined);
  }finally{db.close();}
});
