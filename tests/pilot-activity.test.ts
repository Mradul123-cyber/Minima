import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ACTIVITY_RETENTION_DAYS,DEFAULT_ACTIVITY_SETTINGS,activityMonitoring,decideActivity,migrateActivitySettings } from '../src/core/pilot-activity';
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
const video=(at:number,id='AbcDef12345',classification:ActivityObservation['classification']='distracting'):ActivityObservation=>({at,kind:'site',app:'chrome.exe',target:'youtube.com/watch',resourceKey:'youtube:'+id,classification});
const appEvent=(at:number):ActivityObservation=>({at,kind:'app',target:'sample.exe'});
const active={monitoring:true,overrideUntil:null};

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
  assert.equal(decideActivity(settings,video(first),{monitoring:false,overrideUntil:null}).record,false);
});

test('reminders wait 2 minutes, repeat every 10, and do not interrupt blocks',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const store=createPilotActivityStore(db);store.setSettings(fixture(),first);
    assert.equal(store.observe(appEvent(first)).action,'none');
    for(let i=1;i<4;i++)assert.equal(store.reassess(first+i*30_000)?.verdict.action,'none');
    assert.equal(store.reassess(first+2*M)?.verdict.action,'remind');
    for(let i=5;i<24;i++)assert.equal(store.reassess(first+i*30_000)?.verdict.action,'none');
    assert.equal(store.reassess(first+12*M)?.verdict.action,'remind');
    store.setSettings(fixture({blocking:true}),first+12*M);
    assert.equal(store.observe(appEvent(first+12*M+1)).action,'block');
  }finally{db.close();}
});

test('temporary overrides apply to exact video, are capped, expire and are not persisted',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const store=createPilotActivityStore(db);store.setSettings(fixture({blocking:true}),first);
    const original=video(first);assert.equal(store.observe(original).action,'block');
    assert.equal(store.allow(original,31,first),false);
    assert.equal(store.allow(original,5,first),true);
    assert.equal(store.check(video(first+M)).action,'none');
    assert.equal(store.check(video(first+M,'XyzDef12345')).action,'block');
    assert.equal(store.check({...appEvent(first+M)}).action,'block');
    assert.equal(store.check(video(first+5*M)).action,'block');
    const next=createPilotActivityStore(db);assert.equal(next.check(video(first+M)).action,'block');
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
    assert.equal(store.summary('today',now+5000),undefined);
    store.clear(now+5000);
    assert.equal(store.analytics(now+5000).today.observedMs,0);
    assert.equal(store.correction(original.resourceKey!),undefined);
  }finally{db.close();}
});

test('only known study tools are attributed as productive',()=>{
  const settings=fixture();
  assert.equal(decideActivity(settings,{at:first,kind:'app',target:'Anki.exe'},active).classification,'productive');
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
