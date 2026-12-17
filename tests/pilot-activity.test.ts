import assert from 'node:assert/strict';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { activityMonitoring,activitySiteMatches,decideActivity,DEFAULT_ACTIVITY_SETTINGS } from '../src/core/pilot-activity';
import type { ActivitySettings,ActivityStatus } from '../src/core/pilot-activity';
import { createPilotActivityStore } from '../src/desktop/pilot-activity-store';

const M = 60_000;
const first = new Date(2026, 11, 17, 10, 0, 0).getTime();
const ruleSet: ActivitySettings['rules'] = [
  {id:'editor',kind:'app',target:'notes.exe',classification:'productive',restriction:'none'},
  {id:'default-youtube',kind:'site',target:'youtube.com',classification:'neutral',restriction:'allow'},
  {id:'shorts',kind:'site',target:'youtube.com/shorts',classification:'distracting',restriction:'restrict'},
  {id:'lecture',kind:'site',target:'youtube.com/lecture',classification:'productive',restriction:'allow'},
];
function enabled(extra?: Partial<ActivitySettings>): ActivitySettings {
  return {
    ...DEFAULT_ACTIVITY_SETTINGS, mode:'continuous', intervention:'focused', rules:ruleSet, dailyGoalMinutes:30,
    permissions:{ applications:true,browser:true,restrictions:true,reminders:true,personalization:false,shareSummary:false }, ...extra,
  };
}

test('monitoring defaults off; schedules include only granted days including overnight', () => {
  assert.equal(activityMonitoring(DEFAULT_ACTIVITY_SETTINGS,first,null),false);
  const night = new Date(2026,11,17,23,45).getTime();
  const settings = enabled({ mode:'scheduled', schedules:[{days:[new Date(night).getDay()], startMinute:23*60,endMinute:75}] });
  assert.equal(activityMonitoring(settings,night,null),true);
  assert.equal(activityMonitoring(settings,night + M*60,null),true);
  assert.equal(activityMonitoring(settings,night + M*90,null),false);
  assert.equal(activityMonitoring({...settings,permissions:DEFAULT_ACTIVITY_SETTINGS.permissions},night,null),false);
  assert.equal(activityMonitoring({...settings,mode:'study-only'},night,null),false);
});

test('classification uses path boundaries and explicit permissions; private, idle and uncertain never trigger restrictions', () => {
  const settings = enabled();
  const status: ActivityStatus = {
    monitoring:true,focus:{id:'test',startedAt:first,plannedUntil:first+M*15,endedAt:null,endReason:null,studyMs:0,interruptionCount:0},
    breakUntil:null,overrideUntil:null,
  };
  const act = (path: string) => decideActivity(settings,{kind:'site',at:first+20,target:'https://youtube.com'+path},status);
  assert.equal(act('/lecture/topic').classification,'productive');
  assert.equal(act('/shorts/1?token=private').action,'block');
  assert.equal(act('/shortstop').classification,'neutral');
  assert.equal(activitySiteMatches('tube.com','https://youtube.com/shorts'),false);
  assert.equal(decideActivity(settings,{kind:'idle',at:first},status).action,'none');
  assert.equal(decideActivity(settings,{kind:'app',target:'game.exe',at:first},status).classification,'uncertain');
  assert.equal(decideActivity(settings,{kind:'site',target:'youtube.com/shorts',private:true,at:first},status).record,false);
  assert.equal(decideActivity({...settings,permissions:{...settings.permissions,browser:false}},
    {kind:'site',target:'youtube.com/shorts',at:first},status).record,false);
  assert.equal(decideActivity({...settings,permissions:{...settings.permissions,restrictions:false}},
    {kind:'site',target:'youtube.com/shorts',at:first},status).action,'remind');
  assert.equal(decideActivity({...settings,permissions:{...settings.permissions,restrictions:false}},
    {kind:'site',target:'youtube.com/shorts',at:first+10},status,first).action,'none');
});

test('accurate activity durations, switches and interruption metrics; never persists website URLs', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const store = createPilotActivityStore(db);
    assert.equal(store.observe({at:first,kind:'app',target:'notes.exe'}).record,false);
    store.setSettings(enabled(),first);
    store.startFocus(20,first);
    store.observe({at:first,kind:'app',target:'C:\\Apps\\Notes.exe'});
    store.observe({at:first+500,kind:'app',target:'notes.exe'});
    store.observe({at:first+2000,kind:'site',target:'https://youtube.com/shorts/secret-id?token=abc#secret-fragment',app:'chrome.exe'});
    store.observe({at:first+4000,kind:'idle'});
    store.observe({at:first+5500,kind:'site',target:'https://youtube.com/shorts/private',private:true});
    store.observe({at:first+7000,kind:'unknown'});
    const a = store.analytics(first+8000);
    assert.equal(a.today.productiveMs,2000);
    assert.equal(a.today.distractingMs,2000);
    assert.equal(a.today.observedMs,4000);
    assert.equal(a.today.idleMs,1500);
    assert.equal(a.today.studyMs,8000);
    assert.equal(a.today.switches,1);
    assert.equal(a.today.interruptions,1);
    assert.equal(a.usage.find(s=>s.kind==='site')?.target,'youtube.com');
    assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM pilot_activity_usage').all()),/private|secret|abc|https/);
    assert.equal(store.summary('today',first+8000),undefined);
    const settings = store.getSettings();
    store.setSettings({...settings,permissions:{...settings.permissions,personalization:true,shareSummary:true}},first+8000);
    assert.equal(store.summary('week',first+8000)?.period,'week');
    assert.doesNotMatch(JSON.stringify(store.summary('week',first+8000)),/youtube|notes.exe/);
  } finally { db.close(); }
});

test('breaks and focused override suppress restrictions while strict keeps an independent emergency exit', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const store = createPilotActivityStore(db);
    store.setSettings(enabled(),first);
    store.startFocus(4,first);
    const shorts = (at: number) => store.observe({kind:'site',target:'youtube.com/shorts/a',at}).action;
    assert.equal(shorts(first),'block');
    assert.equal(store.override(1,first+1000).overrideUntil,first+61_000);
    assert.equal(shorts(first+2000),'none');
    store.flush(first+30_000);
    assert.equal(shorts(first+61_000),'block');
    store.startBreak(1,first+62_000);
    assert.equal(shorts(first+63_000),'none');
    const settings = store.getSettings();
    store.setSettings({...settings,intervention:'strict'},first+64_000);
    assert.equal(store.override(1,first+65_000).overrideUntil,null);
    store.endBreak(first+66_000);
    assert.equal(shorts(first+66_000),'block');
    const ended = store.endFocus('emergency',first+67_000);
    assert.equal(ended.focus,null);
    assert.notEqual(shorts(first+68_000),'block');
    const data = store.analytics(first+68_000);
    assert.equal(data.focusSessions[0]?.endReason,'emergency');
    assert.equal(data.today.studyMs,63_000);
  } finally { db.close(); }
});

test('preferences persist; exclusions remove matching history and no restriction resumes after restart', () => {
  const temp = mkdtempSync(join(tmpdir(),'minima-activity-test-'));
  const path = join(temp,'activity.sqlite');
  try {
    let db = new DatabaseSync(path), store = createPilotActivityStore(db);
    store.setSettings(enabled({retentionDays:2}),first);
    store.startFocus(20,first);
    store.observe({kind:'app',target:'notes.exe',at:first});
    store.observe({kind:'site',target:'youtube.com/shorts/a',app:'chrome.exe',at:first+1000});
    store.flush(first+4000);
    db.close();
    db = new DatabaseSync(path);
    try {
      store = createPilotActivityStore(db);
      const at = first+5000;
      assert.equal(store.status(at).focus,null);
      assert.equal(store.analytics(at).focusSessions[0]?.studyMs,4000);
      assert.equal(store.analytics(at).focusSessions[0]?.endReason,'stopped');
      const settings = store.getSettings();
      assert.equal(settings.retentionDays,2);
      store.setSettings({...settings,excludeSites:['youtube.com/shorts']},at);
      assert.equal(store.analytics(at).usage.some(u=>u.kind==='site'),false);
      assert.equal(store.observe({kind:'site',target:'youtube.com/shorts/a',at}).record,false);
      store.flush(first+M*60*24*4);
      assert.equal(store.analytics(first+M*60*24*4).usage.length,0);
      assert.equal(store.clear(first+M*60*24*4).focus,null);
      assert.equal(store.getSettings().mode,'continuous');
    } finally { db.close(); }
  } finally { rmSync(temp,{recursive:true,force:true}); }
});
