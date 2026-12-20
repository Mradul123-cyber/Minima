import assert from 'node:assert/strict';
import test from 'node:test';
import { backupActivitySchema } from '../src/core/studio-backup';

test('legacy encrypted backup preferences migrate without enabling tracking or activity sharing', () => {
  const old={
    mode:'continuous',intervention:'strict',
    permissions:{applications:true,browser:true,restrictions:true,reminders:true,personalization:true,shareSummary:true},
    schedules:[],rules:[{id:'video',kind:'site',target:'youtube.com',classification:'distracting',restriction:'restrict'}],
    excludeApps:['notepad.exe'],excludeSites:['example.com'],retentionDays:30,focusMinutes:25,breakMinutes:5,
    reminderCooldownMinutes:10,dailyGoalMinutes:45,
  };
  const migrated=backupActivitySchema.parse(old);
  assert.equal(migrated?.enabled,false);
  assert.equal(migrated?.blocking,false);
  assert.equal(migrated?.reminders,false);
  assert.deepEqual(migrated?.permissions,{applications:false,browser:false,sharing:'ask'});
  assert.equal(migrated?.rules[0]?.mode,'always');
  assert.deepEqual(migrated?.excludeApps,old.excludeApps);
  assert.deepEqual(migrated?.excludeSites,old.excludeSites);
  assert.equal(migrated?.dailyGoalMinutes,45);
  assert.equal(backupActivitySchema.safeParse({...old,permissions:{browser:true}}).success,false);
});