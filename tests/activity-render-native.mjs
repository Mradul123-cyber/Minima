import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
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
  if(process.platform==='win32'&&process.env.MINIMA_VERIFY_INSTALLED_ARTWORK==='1'){
    // Seed only the disposable Activity DB. Never enable monitoring or access the real profile.
    const files=(await readdir(profile)).filter(name=>/^activity-[a-f\d]+\.sqlite$/.test(name));
    assert.equal(files.length,1);
    const db=new DatabaseSync(join(profile,files[0]));
    try {
      const t=new Date();
      const day=[t.getFullYear(),String(t.getMonth()+1).padStart(2,'0'),String(t.getDate()).padStart(2,'0')].join('-');
      const put=db.prepare("INSERT INTO pilot_activity_usage(date,kind,target,source_app,classification,start_at,end_at) VALUES(?,'app',?,'','neutral',?,?)");
      for(const name of ['chatgpt.exe','snippingtool.exe','searchhost.exe'])put.run(day,name,+t-1000,+t);
    } finally { db.close(); }
    let appIcons={};
    for(let i=0;i<26;i++){
      ({appIcons}=await page.evaluate(()=>window.minimaAskDot.Activity()));
      if(['chatgpt.exe','snippingtool.exe','searchhost.exe'].every(key=>appIcons[key]))break;
      await new Promise(resolve=>setTimeout(resolve,400));
    }
    const distinct=new Set(Object.values(appIcons));
    if(distinct.size!==3)console.log('Artwork payloads:',Object.entries(appIcons).map(([key,src])=>[key,typeof src,src?.length,createHash('sha256').update(String(src)).digest('hex').slice(0,12)]));
    assert.equal(distinct.size,3);
    console.log('Verified distinct local registered ChatGPT, Snipping Tool and Windows Search artwork.');
  }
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
  const older={...past,date:'2026-01-27'};
  const today={...baseDay,date:d1,observedMs:3*minute,productiveMs:2*minute,distractingMs:minute};
  const usage=[{kind:'site',target:'fixture.example',classification:'distracting',durationMs:minute},
    {kind:'site',target:'youtube.com',classification:'neutral',durationMs:minute},
    {kind:'app',target:'code.exe',classification:'productive',durationMs:minute},
    {kind:'app',target:'sample-editor.exe',classification:'uncertain',durationMs:minute},
    {kind:'app',target:'minima.exe',classification:'neutral',durationMs:minute},
    {kind:'app',target:'electron.exe',appLabel:'First App',appKey:'win-'+'a'.repeat(32),classification:'neutral',durationMs:minute},
    {kind:'app',target:'electron.exe',appLabel:'Second App',appKey:'win-'+'b'.repeat(32),classification:'neutral',durationMs:minute}];
  const oldSettings={mode:'disabled',intervention:'passive',
    permissions:{applications:false,browser:false,restrictions:false,reminders:false,personalization:false,shareSummary:false},
    schedules:[],rules:[],excludeApps:[],excludeSites:[],retentionDays:14,focusMinutes:25,breakMinutes:5,reminderCooldownMinutes:10,dailyGoalMinutes:0};
  const old={...base,settings:oldSettings,analytics:{today,week:[past,today],usage}};
  const original=process.platform==='win32'?await electron.evaluate(async ({app})=>{
    const native=await app.getFileIcon((process.env.SystemRoot??'C:\\Windows')+'\\explorer.exe',{size:'normal'});
    return native.resize({width:32,height:32}).toDataURL();
  }):undefined;
  if(process.platform==='win32')assert.match(original,/^data:image\/png;base64,iVBOR/);
  const totals=(durationMs,distractingMs=0)=>({durationMs,distractingMs,productiveMs:durationMs-distractingMs,neutralMs:0,uncertainMs:0});
  const groups=usage.map((item,i)=>{
    const name=({ 'fixture.example':'fixture.example', 'youtube.com':'YouTube', 'code.exe':'Visual Studio Code', 'sample-editor.exe':'Sample Editor', 'minima.exe':'Minima' })[item.target]??item.appLabel;
    return {id:'test:'+i,name,...totals(item.durationMs,item.classification==='distracting'?item.durationMs:0),
      sources:[{...item,id:'testsource:'+i,name,...totals(item.durationMs)}]};
  });
  groups.unshift({id:'chatgpt',name:'ChatGPT',...totals(2*minute),sources:[
    {id:'chat-app',kind:'app',target:'chatgpt.exe',name:'ChatGPT',...totals(minute)},
    {id:'chat-web',kind:'site',target:'chatgpt.com',name:'ChatGPT',...totals(minute)},
  ]});
  for(let i=0;i<6;i++){
    const name='Extra site '+(i+1);
    groups.push({id:'extra:'+i,name,...totals(minute/2),sources:[
      {id:'extra:'+i,kind:'site',target:'extra'+i+'.example',name,...totals(minute/2)},
    ]});
  }
  const details={usageGroups:groups,topDistractions:groups.filter(group=>group.name==='fixture.example'),distractions:{totalMs:minute,timesDistracted:1,longestMs:minute,peakHour:14,
    mostDistracting:{kind:'site',target:'fixture.example'}}};
  const emptyDetails={usageGroups:[],distractions:{totalMs:0,timesDistracted:0,longestMs:0}};
  const calendar={earliestDate:older.date,goalChanges:[{date:d1,minutes:10}],
    weeks:{'2026-01-26':emptyDetails,'2026-02-02':details},
    months:{'2026-01-01':emptyDetails,'2026-02-01':details}};
  const fresh={...base,siteIcons:{'fixture.example':original},appIcons:{'code.exe':original,['win-'+'a'.repeat(32)]:original},analytics:{...old.analytics,calendar,days:[older,past,today],usageByDay:{[d1]:usage},periodDetails:{week:details,month:details,byDay:{[d0]:emptyDetails,[d1]:details}}}};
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
    assert.equal(await studio.getByRole('heading',{name:'Productivity trends',exact:true}).count(),0);
    assert.equal(await studio.getByRole('button',{name:'Focus settings',exact:true}).count(),0);
    assert.equal(await studio.getByText('No distracting resources were recorded in this period.',{exact:true}).count(),0);
    assert.equal(await chart.getByLabel('Recorded productive time').textContent(),'4m');
    const month=studio.getByRole('button',{name:'Month',exact:true});
    const insights=studio.getByRole('heading',{name:'Distraction insights',exact:true}).locator('..');
    assert.equal(await insights.getByText('Total distracting time',{exact:true}).count(),1);
    assert.equal(await insights.getByText('App or site switches',{exact:true}).count(),0);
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
      for (const [role,name] of [['switch','App activity permission'],['button','Website activity permission'],
        ['combobox','Share activity with Dot'],['button','Revoke all activity access']]) {
        assert.equal(await studio.getByRole(role,{name,exact:true}).count(),0);
      }
    } else {
      await studio.locator('.activity-resource-group').getByText('fixture.example',{exact:true}).waitFor();
      const preview=studio.getByRole('heading',{name:'Apps & websites',exact:true}).locator('..');
      assert.equal(await preview.locator('> .activity-resource-group').count(),12);
      const more=preview.getByRole('button',{name:'More',exact:true});
      await more.click();
      const all=studio.getByRole('dialog',{name:'Apps & websites'});
      await all.getByText('Extra site 6',{exact:true}).waitFor();
      assert.equal(await all.locator('.activity-resource-group').count(),14);
      const fullBreakdown=all.getByRole('button',{name:'Breakdown for ChatGPT',exact:true});
      await fullBreakdown.click();
      assert.equal(await fullBreakdown.getAttribute('aria-expanded'),'true');
      await page.keyboard.press('Escape');
      await all.waitFor({state:'hidden'});
      assert.equal(await more.evaluate(element=>element===document.activeElement),true);
      for(const name of ['Top distractions','Times distracted','Longest distraction','Peak distraction hour']){
        await insights.getByText(name,{exact:true}).waitFor();
      }
      const top=insights.getByRole('list',{name:'Top distractions'});
      assert.equal(await top.getByRole('listitem').count(),1);
      await top.getByText('fixture.example',{exact:true}).waitFor();
      await top.getByText('1m',{exact:true}).waitFor();
      assert.equal(await top.locator('.activity-identity-icon').getAttribute('data-icon'),original?'native':'placeholder');
      const breakdown=studio.getByRole('button',{name:'Breakdown for ChatGPT',exact:true});
      assert.equal(await breakdown.getAttribute('aria-expanded'),'false');
      await breakdown.click();
      await studio.getByText('ChatGPT · Desktop',{exact:true}).waitFor();
      await studio.getByText('ChatGPT · Web',{exact:true}).waitFor();
      await breakdown.click();
      assert.equal(await breakdown.getAttribute('aria-expanded'),'false');
      const apps=studio.locator('.activity-resource-group .activity-resource-row');
      for(const [name,icon] of [['fixture.example',original?'native':'placeholder'],['YouTube','placeholder'],['Visual Studio Code',original?'native':'placeholder'],['Sample Editor','placeholder'],['Minima','minima'],['First App',original?'native':'electron'],['Second App','electron']]){
        const row=apps.filter({has:page.getByText(name,{exact:true})});
        assert.equal(await row.locator('.activity-identity-icon').getAttribute('data-icon'),icon);
      }
      if(original)assert.equal(await apps.filter({has:page.getByText('First App',{exact:true})}).locator('img').getAttribute('src'),original);
      assert.equal(await apps.getByText(/\.exe$/i).count(),0);
      const panel=studio.locator('.activity-report');
      assert.equal(await panel.getAttribute('data-calendar-start'),'2026-02-02');
      assert.equal(await panel.getAttribute('data-calendar-end'),'2026-02-08');
      assert.equal(await panel.locator('[data-day-state=future]').count(),4);
      assert.equal(await panel.locator('[data-day-state=unrecorded]').count(),1);
      await panel.getByText('50m weekly goal',{exact:true}).waitFor();
      assert.equal(await panel.getByLabel('4 percent of productive-time goal').count(),1);
      await studio.getByRole('button',{name:'Previous week',exact:true}).click();
      assert.equal(await panel.getAttribute('data-calendar-start'),'2026-01-26');
      await insights.getByText('0m',{exact:true}).waitFor();
      assert.equal(await studio.getByRole('button',{name:'Previous week',exact:true}).isDisabled(),true);
      await studio.getByRole('button',{name:'Next week',exact:true}).click();
      await month.click();
      assert.equal(await panel.getAttribute('data-calendar-start'),'2026-02-01');
      assert.equal(await panel.getAttribute('data-calendar-end'),'2026-02-28');
      assert.equal(await panel.locator('.activity-bars[data-range=month] .activity-bar-slot').count(),28);
      await panel.getByText('4h 10m monthly goal',{exact:true}).waitFor();
      await studio.getByRole('button',{name:'Previous month',exact:true}).click();
      assert.equal(await panel.getAttribute('data-calendar-start'),'2026-01-01');
      assert.equal(await panel.locator('.activity-bars[data-range=month] .activity-bar-slot').count(),31);
      await studio.getByRole('button',{name:'Next month',exact:true}).click();
      await studio.getByRole('button',{name:'Day',exact:true}).click();
      await studio.getByRole('button',{name:'Previous day'}).click();
      assert.equal(await studio.getByText('fixture.example',{exact:true}).count(),0);
      await insights.getByText('0m',{exact:true}).waitFor();
      assert.equal(await insights.locator('.activity-data-row').count(),1);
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
