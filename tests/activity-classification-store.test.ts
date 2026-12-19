
import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {createPilotActivityStore} from '../src/desktop/pilot-activity-store';
import {hostsForSiteApproval} from '../src/desktop/focus-site-permissions';
import {activityDateKey} from '../src/core/activity-calendar';
import {STRICT_SITE_BUDGET_MS} from '../src/core/pilot-activity';
const now=Date.now();
const site=(target:string,at=now,canBlockSite=true)=>({at,target,kind:'site' as const,app:'chrome.exe',canBlockSite});
test('predefined websites await browser access and then take the same policy path',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const store=createPilotActivityStore(db);
    const preset=store.pendingClassificationSites().find(rule=>rule.target==='discord.com')!;
    assert.ok(preset);
    assert.equal(store.analytics(now).today.observedMs,0);
    assert.equal(store.check(site('discord.com')).record,false);
    const base=store.getSettings();
    const allowed={...base,enabled:true,reminders:true,permissions:{...base.permissions,browser:true}};
    store.setSettings(allowed,now);
    assert.equal(store.check(site('discord.com')).classification,'uncertain');
    assert.equal(store.check(site('www.khanacademy.org')).classification,'productive');
    assert.equal(store.check(site('khanacademy.org.example.com')).classification,'uncertain');
    assert.deepEqual(hostsForSiteApproval({...allowed,rules:[preset]},[preset.id]),['discord.com','www.discord.com']);
    store.setSettings({...allowed,rules:[preset]},now);
    assert.equal(store.check(site('discord.com')).classification,'distracting');
    store.observe(site('discord.com',now,false));
    assert.equal(store.observe(site('discord.com',now+120_000,false)).action,'none'); // a sampling gap resets the timer
    store.observe(site('discord.com',now+160_000,false));
    store.observe(site('discord.com',now+200_000,false));
    assert.equal(store.observe(site('discord.com',now+240_000,false)).action,'remind');
    store.setSettings({...allowed,blocking:true,rules:[preset]},now+241_000);
    assert.equal(store.check(site('discord.com',now+241_001,true)).action,'block');
    assert.equal(store.check(site('discord.com',now+241_001,false)).action,'none');
    store.setSettings({...allowed,strictBlock:true,rules:[preset]},now+242_000);
    db.prepare('INSERT OR REPLACE INTO pilot_activity_strict_budget VALUES(?,?)').run(activityDateKey(now+242_000),STRICT_SITE_BUDGET_MS);
    assert.equal(store.check(site('discord.com',now+242_001,true)).reason,'daily-limit');
    store.setSettings({...allowed,excludeSites:['discord.com'],rules:[preset]},now+243_000);
    assert.equal(store.check(site('discord.com',now+243_001,true)).reason,'never-track');
  }finally{db.close();}
});
test('explicit choices and tombstones beat seed data after reopening; historical Neutral becomes Uncertain',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    let store=createPilotActivityStore(db);
    const base=store.getSettings();
    store.setSettings({...base,enabled:true,permissions:{...base.permissions,browser:true}},now);
    store.setClassifications([{kind:'site',target:'discord.com',classification:'removed'},
      {kind:'site',target:'khanacademy.org',classification:'uncertain'},
      {kind:'site',target:'reddit.com',classification:'productive'},
      {kind:'site',target:'example.com',classification:'distracting'}],undefined,now);
    db.prepare("INSERT INTO pilot_activity_usage(date,kind,target,source_app,classification,start_at,end_at) VALUES(?,'site','example.com','chrome.exe','neutral',?,?)")
      .run(activityDateKey(now),now-25_000,now);
    store=createPilotActivityStore(db);
    assert.equal(store.check(site('khanacademy.org')).classification,'uncertain');
    assert.equal(store.check(site('reddit.com')).classification,'productive');
    assert.equal(store.check(site('discord.com')).classification,'uncertain');
    assert.equal(store.check(site('example.com')).classification,'uncertain');
    const hosts=store.pendingClassificationSites().map(rule=>rule.target);
    for(const target of ['discord.com','reddit.com'])assert.ok(!hosts.includes(target));
    assert.ok(hosts.includes('example.com'));
    const analytics=store.analytics(now);
    assert.equal(analytics.today.observedMs,25_000);
    assert.equal(analytics.today.neutralMs,0);
    assert.equal(analytics.today.uncertainMs,25_000);
    assert.equal(analytics.usageByDay[activityDateKey(now)]?.[0]?.classification,'uncertain');
  }finally{db.close();}
});
test('the desktop classification requires an installed identity and student choice stays surface-specific',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const store=createPilotActivityStore(db);
    const settings=store.getSettings();
    store.setSettings({...settings,enabled:true,permissions:{...settings.permissions,applications:true,browser:true}},now);
    const key='win-'+'a'.repeat(32);
    const event={kind:'app' as const,target:'discord.exe',at:now,appKey:key,catalogId:'discord'};
    assert.equal(store.check({...event,catalogId:undefined}).classification,'uncertain');
    assert.equal(store.check(event).classification,'distracting');
    store.setClassifications([{kind:'app',target:'discord.exe',appKey:key,classification:'productive'}],undefined,now);
    assert.equal(store.check(event).classification,'productive');
    assert.equal(store.check(site('discord.com')).classification,'uncertain');
  }finally{db.close();}
});
