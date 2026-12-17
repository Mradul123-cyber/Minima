import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron} from 'playwright';

// Run from the repo root after npm run build. This fixture never reads the real profile.
const profile=await mkdtemp(join(tmpdir(),'minima-activity-render-'));
let electron;
try {
  electron=await _electron.launch({args:['.','--user-data-dir='+profile],
    env:{...process.env,MINIMA_TEST_PROFILE:profile,TTS_CACHE_ROUTER_API_KEY:''},timeout:25_000});
  assert.equal(await electron.evaluate(({app})=>app.getPath('userData')),profile);
  await electron.evaluate(({session})=>{
    for (const surface of [session.defaultSession,session.fromPartition('minima-ask-dot')]) {
      surface.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(_details,done)=>done({cancel:true}));
    }
    globalThis.fetch=async()=>{throw new Error('Network disabled during isolated activity test.');};
  });
  const page=await electron.firstWindow();
  page.setDefaultTimeout(10_000);
  await page.getByRole('textbox',{name:'Question',exact:true}).waitFor();
  const base=await page.evaluate(()=>window.minimaAskDot.Activity());
  assert.ok(base);
  assert.equal(base.sensorOn,false);
  assert.equal(base.settings.enabled,false);
  // Exercise the real current IPC/storage save, not the fixture's handler.
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const settingsView=page.locator('.studio-settings');
  await settingsView.getByRole('button',{name:'Focus',exact:true}).click();
  const reminder=settingsView.getByRole('switch',{name:'Distraction reminders',exact:true});
  await reminder.waitFor();
  assert.equal(await reminder.isChecked(),false);
  for (const enabled of [true,false]) {
    await reminder.click();
    await page.waitForFunction(async expected=>{
      const activity=await window.minimaAskDot.Activity();
      return activity.settings.reminders===expected&&!activity.settings.enabled&&!activity.sensorOn;
    },enabled);
    await reminder.and(page.locator('input:not(:disabled)')).waitFor();
    assert.equal(await reminder.isChecked(),enabled);
    assert.equal(await settingsView.getByText(/could not save/i).count(),0);
  }
  await settingsView.getByRole('button',{name:'Return to board',exact:true}).click();
  const minute=60_000,d0='2026-02-03',d1='2026-02-04';
  const baseDay={idleMs:0,switches:0,neutralMs:0,uncertainMs:0,studyMs:0,interruptions:0};
  const past={...baseDay,date:d0,observedMs:2*minute,productiveMs:2*minute,distractingMs:0};
  const today={...baseDay,date:d1,observedMs:3*minute,productiveMs:2*minute,distractingMs:minute};
  const usage=[{kind:'site',target:'fixture.example',classification:'distracting',durationMs:minute}];
  const oldSettings={mode:'disabled',intervention:'passive',
    permissions:{applications:false,browser:false,restrictions:false,reminders:false,personalization:false,shareSummary:false},
    schedules:[],rules:[],excludeApps:[],excludeSites:[],retentionDays:14,focusMinutes:25,breakMinutes:5,reminderCooldownMinutes:10,dailyGoalMinutes:0};
  const old={...base,settings:oldSettings,analytics:{today,week:[past,today],usage}};
  const fresh={...base,analytics:{...old.analytics,days:[past,today],usageByDay:{[d1]:usage}}};
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  for (const [legacy,snapshot] of [[false,fresh],[true,old]]) {
    await electron.evaluate(({ipcMain},fixture)=>{
      // Only substitute the reporting response in this disposable child process.
      ipcMain.removeHandler('ask-dot:activity');
      ipcMain.handle('ask-dot:activity',()=>fixture);
    },snapshot);
    await page.reload();
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    const studio=page.locator('.studio-settings');
    await studio.getByRole('button',{name:'Activity',exact:true}).click();
    const chart=studio.getByRole('region',{name:'Recorded activity chart'});
    await chart.waitFor();
    assert.equal(await chart.getByLabel('Recorded productive time').textContent(),'4m');
    const month=studio.getByRole('button',{name:'Month',exact:true});
    if(legacy) {
      await studio.getByText(/running with an older activity service/i).waitFor();
      assert.equal(await month.isDisabled(),true);
      assert.equal(await studio.getByText('fixture.example',{exact:true}).count(),0);
      await studio.getByRole('button',{name:'Focus',exact:true}).click();
      await studio.getByText(/connected to an older Minima process/i).waitFor();
      assert.equal(await studio.getByRole('switch',{name:'Activity monitoring',exact:true}).count(),0);
      assert.equal(await studio.getByRole('switch',{name:'Distraction reminders',exact:true}).count(),0);
      assert.equal(await studio.getByRole('switch',{name:'Block distractions',exact:true}).count(),0);
      await studio.getByRole('button',{name:'Privacy & permissions',exact:true}).click();
      await studio.getByText(/connected to an older Minima process/i).waitFor();
      for (const [role,name] of [['switch','App activity permission'],['switch','Website activity permission'],
        ['combobox','Share activity with Dot'],['button','Revoke all activity access']]) {
        assert.equal(await studio.getByRole(role,{name,exact:true}).count(),0);
      }
    } else {
      await studio.getByText('fixture.example',{exact:true}).waitFor();
      await month.click();
      await studio.getByText('Last 30 days',{exact:true}).waitFor();
      await studio.getByRole('button',{name:'Day',exact:true}).click();
      await studio.getByRole('button',{name:'Previous day'}).click();
      assert.equal(await studio.getByText('fixture.example',{exact:true}).count(),0);
    }
    await studio.getByRole('button',{name:'Return to board',exact:true}).click();
    await page.getByRole('textbox',{name:'Question',exact:true}).waitFor();
  }
  assert.deepEqual(errors,[]);
  console.log('Native Activity, Focus and Privacy passed for current and legacy IPC. Reminder saves verified; monitoring stayed off.');
} finally {
  await electron?.close();
  await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
